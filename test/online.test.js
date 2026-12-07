'use strict';
// サーバーを実際に起動し、Socket.io のクライアント2つで通しの流れを確かめる

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connectClient } = require('socket.io-client');
const { createGameServer } = require('../server/app');
const { performance } = require('node:perf_hooks');
const { makeConfig, ACT } = require('./helpers');

/** 条件に合うイベントが来るまで待つ（先に待ち始めてから操作すること） */
function waitFor(socket, event, pred = () => true, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`${event} が ${timeout}ms 以内に届かなかった`));
    }, timeout);
    function handler(data) {
      if (!pred(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    }
    socket.on(event, handler);
  });
}

async function startServer(t, patch) {
  const cfg = makeConfig({ box: { firstDelay: 1e9 }, room: { countdownSec: 0.3 }, ...patch });
  const srv = createGameServer({ config: cfg });
  await new Promise((r) => srv.httpServer.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.httpServer.address().port}`;
  const clients = [];
  t.after(async () => {
    clients.forEach((c) => c.close());
    await srv.close();
  });
  const connect = () => {
    const c = connectClient(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    clients.push(c);
    return c;
  };
  return { cfg, connect };
}

/** 2人を同じ部屋に入れてキャラを決め、試合開始まで進める */
async function startMatch(connect, chars = ['speed', 'heavy']) {
  const a = connect();
  const b = connect();
  const resA = await a.emitWithAck('join', { password: 'ほし123' });
  const aSelect = waitFor(a, 'room', (r) => r.phase === 'select');
  const resB = await b.emitWithAck('join', { password: 'ほし123' });
  await aSelect;
  const aPlaying = waitFor(a, 'room', (r) => r.phase === 'playing');
  const bPlaying = waitFor(b, 'room', (r) => r.phase === 'playing');
  a.emit('confirm', { char: chars[0] });
  b.emit('confirm', { char: chars[1] });
  await Promise.all([aPlaying, bPlaying]);
  return { a, b, resA, resB };
}

test('入室 → キャラ選択 → 対戦 → 勝敗 → もう一度 → 相手の退出', async (t) => {
  const { connect } = await startServer(t);

  const a = connect();
  const hello = await waitFor(a, 'hello');
  assert.ok(hello.config.characters.curve, '接続すると設定が届く');

  // 合言葉のチェック
  assert.equal((await a.emitWithAck('join', { password: '   ' })).ok, false);
  assert.equal((await a.emitWithAck('join', { password: 'x'.repeat(17) })).ok, false);

  const aWaiting = waitFor(a, 'room', (r) => r.phase === 'waiting');
  assert.deepEqual(await a.emitWithAck('join', { password: 'ほし123' }), { ok: true, slot: 0 });
  assert.equal((await aWaiting).you, 0);

  const b = connect();
  const aSelect = waitFor(a, 'room', (r) => r.phase === 'select');
  const bSelect = waitFor(b, 'room', (r) => r.phase === 'select');
  assert.deepEqual(await b.emitWithAck('join', { password: 'ほし123' }), { ok: true, slot: 1 });
  const [ra, rb] = await Promise.all([aSelect, bSelect]);
  assert.equal(ra.you, 0);
  assert.equal(rb.you, 1);

  // 3人目は入れない
  const c = connect();
  const resC = await c.emitWithAck('join', { password: 'ほし123' });
  assert.equal(resC.ok, false);
  assert.match(resC.error, /満員/);

  // 存在しないキャラは選べない
  assert.equal((await a.emitWithAck('confirm', { char: 'zzz' })).ok, false);

  // 相手が先に決めても、キャラ選択中は相手のキャラは見えない（カウントダウンで見える）
  const bSeesA = waitFor(b, 'room', (r) => r.players[0].confirmed);
  const countdown = waitFor(b, 'room', (r) => r.phase === 'countdown');
  const playing = waitFor(a, 'room', (r) => r.phase === 'playing');
  a.emit('confirm', { char: 'speed' });
  const seen = await bSeesA;
  assert.equal(seen.players[0].char, null, '選択中は相手のキャラを隠す');
  b.emit('confirm', { char: 'heavy' });
  const cd = await countdown;
  assert.deepEqual(
    cd.players.map((p) => p.char),
    ['speed', 'heavy'],
    'カウントダウンで両方のキャラが見える',
  );
  await playing;

  // 遅れ（ping）を測れる
  const pong = await a.emitWithAck('pg');
  assert.equal(pong.ok, true);
  assert.equal(typeof pong.t, 'number');

  // a が撃つ（番号つきの入力にショットのボタンを入れる）→ b は動かないので a の勝ち
  const sawBullet = waitFor(a, 'state', (s) => s.bu.length > 0);
  const result = waitFor(b, 'room', (r) => r.phase === 'result');
  a.emit('in', [1, 0, 0, ACT.SHOT]);
  const firstBullet = await sawBullet;
  assert.equal(firstBullet.p[0].q, 1, '処理した入力の番号が返ってくる');
  assert.equal(firstBullet.bu[0][9], 1 * 8, '弾には予測と照らし合わせるための key がつく');
  const r = await result;
  assert.equal(r.result.winner, 0);
  assert.equal(r.you, 1);

  // もう一度 → キャラ選択に戻る
  const aWaitsB = waitFor(a, 'room', (x) => x.phase === 'result' && x.players[0].rematch);
  a.emit('rematch');
  await aWaitsB;
  const backToSelect = waitFor(a, 'room', (x) => x.phase === 'select');
  b.emit('rematch');
  await backToSelect;

  // b が切断 → a は待機に戻り、知らせが届く
  const left = waitFor(a, 'room', (x) => x.phase === 'waiting' && x.notice === 'opponent_left');
  b.close();
  await left;
});

test('連打・速すぎる移動・解放前のスキルはサーバーで止める', async (t) => {
  const { cfg, connect } = await startServer(t);
  const { a } = await startMatch(connect, ['curve', 'curve']);

  const states = [];
  a.on('state', (s) => states.push(s));
  const startX = cfg.field.width / 2;
  const t0 = performance.now();

  // 形が違う入力（丸ごと無視される）
  a.emit('in', { mx: 1000, my: 0 });
  a.emit('in', [1, 'fast', 0, 0]);
  a.emit('in', [1, 1, 0, 99]);
  // 4秒ぶん（240個）の「大きすぎる右入力＋ショット連打＋星が足りないスキル2・3」を一度に送る
  const bits = ACT.SHOT | ACT.SKILL2 | ACT.SKILL3;
  for (let q = 1; q <= 240; q += 12) {
    const data = [q];
    for (let i = 0; i < 12; i++) data.push(1000, 0, bits);
    a.emit('in', data);
  }

  await new Promise((r) => setTimeout(r, 250));
  const elapsed = (performance.now() - t0) / 1000;
  const last = states[states.length - 1];
  assert.ok(last, '状態が届いている');
  const maxBullets = Math.max(...states.map((s) => s.bu.length));
  assert.equal(maxBullets, 1, '連打しても通常弾は1発だけ');
  assert.ok(last.bu.every((b) => b[5] === 'normal'), 'スキルの弾は出ていない');
  assert.equal(last.p[0].q, 240, '処理しきれない入力は捨てて、最後の番号まで返事する');

  // 経った時間ぶん（＋遅れて届いた入力を追いつかせる分）しか動けない。制限が無ければ画面の端まで動く
  const moved = last.p[0].x - startX;
  const limit = cfg.player.speed * (elapsed + (cfg.net.inputBurstMax + 1) / cfg.net.tickRate);
  assert.ok(moved > 0, '右へ動いている');
  assert.ok(moved <= limit, `動きすぎ: ${moved} > ${limit}`);
  assert.ok(limit < cfg.field.width / 2 - cfg.player.radius, 'このテストで速さのズルを見分けられる');
});

test('カウントダウン中の入力は受け付けない', async (t) => {
  const { cfg, connect } = await startServer(t, { room: { countdownSec: 0.5 } });
  const a = connect();
  const b = connect();
  await a.emitWithAck('join', { password: 'cd' });
  const sel = waitFor(a, 'room', (r) => r.phase === 'select');
  await b.emitWithAck('join', { password: 'cd' });
  await sel;
  const cd = waitFor(a, 'room', (r) => r.phase === 'countdown');
  const playing = waitFor(a, 'room', (r) => r.phase === 'playing');
  a.emit('confirm', { char: 'curve' });
  b.emit('confirm', { char: 'curve' });
  await cd;
  a.emit('in', [1, 1, 0, ACT.SHOT]);
  await playing;
  const s = await waitFor(a, 'state');
  assert.equal(s.p[0].q, 0);
  assert.equal(s.p[0].x, cfg.field.width / 2);
  assert.equal(s.bu.length, 0);
});
