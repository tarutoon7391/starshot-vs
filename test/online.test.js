'use strict';
// サーバーを実際に起動し、Socket.io のクライアント2つで通しの流れを確かめる

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connectClient } = require('socket.io-client');
const { createGameServer } = require('../server/app');
const { makeConfig } = require('./helpers');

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

  // a が撃つ → b は動かないので a の勝ち
  const sawBullet = waitFor(a, 'state', (s) => s.bu.length > 0);
  const result = waitFor(b, 'room', (r) => r.phase === 'result');
  a.emit('shot');
  await sawBullet;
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

  a.emit('input', { mx: 1000, my: 0 }); // 大きすぎる入力
  a.emit('input', { mx: 'fast', my: 0 }); // 形が違う入力（無視される）
  for (let i = 0; i < 10; i++) a.emit('shot'); // 連打
  a.emit('skill', { n: 3 }); // 星が足りない
  a.emit('skill', { n: 2 }); // 星が足りない

  await new Promise((r) => setTimeout(r, 250));
  const last = states[states.length - 1];
  assert.ok(last, '状態が届いている');
  const maxBullets = Math.max(...states.map((s) => s.bu.length));
  assert.equal(maxBullets, 1, '連打しても通常弾は1発だけ');
  assert.ok(last.bu.every((b) => b[5] === 'normal'), 'スキルの弾は出ていない');

  // 0.25秒弱で動ける距離（＋送信間隔ぶんの余裕）を超えていない
  const moved = last.p[0].x - startX;
  assert.ok(moved > 0, '右へ動いている');
  assert.ok(moved <= cfg.player.speed * 0.35, `動きすぎ: ${moved}`);
});
