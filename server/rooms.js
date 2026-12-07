'use strict';
// 部屋の管理：合言葉で入室 → 2人そろったらキャラ選択 → カウントダウン → 試合 → 結果 → 再戦

const { performance } = require('node:perf_hooks');
const { Match } = require('./game/match');
const { buildSnapshot } = require('./game/snapshot');

// 部屋の段階
const PHASE = {
  WAITING: 'waiting', // 1人だけ。相手を待っている
  SELECT: 'select', // キャラ選択中
  COUNTDOWN: 'countdown', // 開始前のカウントダウン
  PLAYING: 'playing', // 試合中
  RESULT: 'result', // 勝敗が決まった
};

class RoomManager {
  /**
   * @param io Socket.io のサーバー
   * @param cfg config/game.js の中身
   * @param opts.now 現在時刻（ミリ秒）を返す関数、opts.rng 乱数関数（どちらもテスト用）
   */
  constructor(io, cfg, opts = {}) {
    this.io = io;
    this.cfg = cfg;
    this.now = opts.now || (() => performance.now());
    this.rng = opts.rng || Math.random;
    this.rooms = new Map(); // 合言葉 → 部屋
    this.members = new Map(); // socket.id → { room, slot }
    this.seq = 0;
  }

  // ---------- 入退室 ----------

  /** 合言葉で入室する。戻り値はクライアントへの返事 */
  join(socket, rawPassword) {
    const max = this.cfg.room.passwordMaxLength;
    const password = typeof rawPassword === 'string' ? rawPassword.trim() : '';
    if (!password || [...password].length > max) {
      return { ok: false, error: `合言葉は1〜${max}文字で入力してください` };
    }
    this.leave(socket); // ほかの部屋にいたら抜けてから入る

    let room = this.rooms.get(password);
    if (!room) {
      room = this.createRoom(password);
      this.rooms.set(password, room);
    }
    const slot = room.sockets.indexOf(null);
    if (slot === -1) return { ok: false, error: 'この部屋は満員です。別の合言葉にしてください' };

    room.sockets[slot] = socket;
    this.members.set(socket.id, { room, slot });
    socket.join(room.key);
    if (room.sockets.every(Boolean)) this.toSelect(room);
    this.emitRoom(room);
    return { ok: true, slot };
  }

  /** 退出（切断も含む）。残った人は待機に戻る */
  leave(socket) {
    const m = this.members.get(socket.id);
    if (!m) return { ok: true };
    this.members.delete(socket.id);
    const { room, slot } = m;
    room.sockets[slot] = null;
    socket.leave(room.key);
    if (room.sockets.every((s) => !s)) {
      this.rooms.delete(room.password);
      return { ok: true };
    }
    this.resetRoom(room);
    this.emitRoom(room, 'opponent_left');
    return { ok: true };
  }

  createRoom(password) {
    this.seq += 1;
    const room = { key: `room-${this.seq}`, password, sockets: [null, null] };
    this.resetRoom(room);
    return room;
  }

  /** 部屋を「待機」の状態に戻す */
  resetRoom(room) {
    room.phase = PHASE.WAITING;
    room.chars = [null, null];
    room.confirmed = [false, false];
    room.rematch = [false, false];
    room.match = null;
    room.result = null;
    room.countdownEndsAt = 0;
  }

  /** キャラ選択へ（再戦のときは前のキャラを覚えておく） */
  toSelect(room) {
    room.phase = PHASE.SELECT;
    room.confirmed = [false, false];
    room.rematch = [false, false];
    room.match = null;
    room.result = null;
  }

  // ---------- キャラ選択・再戦 ----------

  /** キャラを決定する。2人とも決定したらカウントダウン開始 */
  confirm(socket, charId) {
    const m = this.members.get(socket.id);
    if (!m) return { ok: false };
    const { room, slot } = m;
    if (room.phase !== PHASE.SELECT || room.confirmed[slot]) return { ok: false };
    if (typeof charId !== 'string' || !Object.prototype.hasOwnProperty.call(this.cfg.characters, charId)) {
      return { ok: false, error: 'そのキャラは選べません' };
    }
    room.chars[slot] = charId;
    room.confirmed[slot] = true;
    if (room.confirmed.every(Boolean)) this.startCountdown(room);
    this.emitRoom(room);
    return { ok: true };
  }

  startCountdown(room) {
    room.phase = PHASE.COUNTDOWN;
    room.match = new Match(this.cfg, room.chars, this.rng);
    room.countdownEndsAt = this.now() + this.cfg.room.countdownSec * 1000;
    this.sendState(room);
  }

  /** 「もう一度」。2人とも押したらキャラ選択に戻る */
  rematch(socket) {
    const m = this.members.get(socket.id);
    if (!m || m.room.phase !== PHASE.RESULT) return { ok: false };
    m.room.rematch[m.slot] = true;
    if (m.room.rematch.every(Boolean)) this.toSelect(m.room);
    this.emitRoom(m.room);
    return { ok: true };
  }

  // ---------- 試合中の入力（中身のチェックは Match が行う） ----------

  /** 試合中（またはカウントダウン中）の部屋と自分のスロットを返す */
  matchOf(socket, allowCountdown) {
    const m = this.members.get(socket.id);
    if (!m || !m.room.match) return null;
    const ph = m.room.phase;
    if (ph === PHASE.PLAYING || (allowCountdown && ph === PHASE.COUNTDOWN)) return { match: m.room.match, slot: m.slot };
    return null;
  }

  /** 移動入力（カウントダウン中も受け付けて、開始の瞬間から動けるようにする） */
  input(socket, data) {
    const g = this.matchOf(socket, true);
    if (!g || !data || typeof data !== 'object') return;
    if (typeof data.mx !== 'number' || typeof data.my !== 'number') return;
    g.match.setInput(g.slot, data.mx, data.my);
  }

  shot(socket) {
    const g = this.matchOf(socket, false);
    if (g) g.match.requestShot(g.slot);
  }

  skill(socket, n) {
    const g = this.matchOf(socket, false);
    if (g) g.match.requestSkill(g.slot, n);
  }

  // ---------- ループから呼ばれる ----------

  /** 1ステップ進める（60Hz） */
  tick(dt) {
    const now = this.now();
    for (const room of this.rooms.values()) {
      if (room.phase === PHASE.COUNTDOWN && now >= room.countdownEndsAt) {
        room.phase = PHASE.PLAYING;
        this.emitRoom(room);
      }
      if (room.phase !== PHASE.PLAYING) continue;
      room.match.step(dt);
      if (room.match.result) {
        room.phase = PHASE.RESULT;
        room.result = room.match.result;
        this.sendState(room); // 決着した瞬間の状態も送っておく
        this.emitRoom(room);
      }
    }
  }

  /** 状態を送る（20〜30Hz） */
  broadcast() {
    for (const room of this.rooms.values()) {
      if (room.phase === PHASE.COUNTDOWN || room.phase === PHASE.PLAYING) this.sendState(room);
    }
  }

  sendState(room) {
    this.io.to(room.key).emit('state', buildSnapshot(room.match, room.phase, Math.round(this.now())));
  }

  /** 部屋の様子を2人に知らせる。you はその人のスロット（0＝下側、1＝上側） */
  emitRoom(room, notice) {
    const base = {
      phase: room.phase,
      players: room.sockets.map((s, i) => ({
        present: !!s,
        confirmed: room.confirmed[i],
        rematch: room.rematch[i],
        char: room.chars[i],
      })),
      countdownMs: room.phase === PHASE.COUNTDOWN ? Math.max(0, Math.round(room.countdownEndsAt - this.now())) : 0,
      result: room.phase === PHASE.RESULT ? room.result : null,
      notice: notice || null,
    };
    room.sockets.forEach((s, i) => {
      if (!s) return;
      // キャラ選択中は相手のキャラを見せない（後出しで有利にならないように）
      const players = base.players.map((p, j) => (j !== i && base.phase === PHASE.SELECT ? { ...p, char: null } : p));
      s.emit('room', { ...base, players, you: i });
    });
  }
}

module.exports = { RoomManager, PHASE };
