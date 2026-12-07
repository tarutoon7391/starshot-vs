'use strict';
// ゲームロジック（server/game と shared/sim.js）の単体テスト

const test = require('node:test');
const assert = require('node:assert/strict');
const { Match } = require('../server/game/match');
const { spawnBox } = require('../server/game/field');
const { spawnBullet } = require('../server/game/bullets');
const { createRng } = require('../server/game/rng');
const { makeConfig, NO_BOXES, DT, driver, ACT } = require('./helpers');

const cfg = makeConfig(NO_BOXES);
const W = cfg.field.width;
const H = cfg.field.height;
const S1 = ACT.SKILL1;
const S2 = ACT.SKILL2;
const S3 = ACT.SKILL3;
const newMatch = (chars = ['curve', 'curve'], c = cfg) => new Match(c, chars, createRng(1));

/** 中央に止まった箱を置く */
function placeBox(m, x, y = H / 2) {
  const b = spawnBox(m);
  b.x = x;
  b.y = y;
  b.vx = 0;
  return b;
}

test('移動速度はサーバーが決める（大きな入力を送っても速くならない）', () => {
  const m = newMatch();
  const d = driver(m).hold(0, 100, 0);
  d.run(0.5);
  assert.ok(Math.abs(m.players[0].x - (W / 2 + cfg.player.speed * 0.5)) < 1e-6, `x=${m.players[0].x}`);

  // 斜めでも速さは同じ
  const m2 = newMatch();
  const q = m2.players[0];
  const x0 = q.x;
  const y0 = q.y;
  driver(m2).hold(0, 1, 1).run(0.2);
  assert.ok(Math.abs(Math.hypot(q.x - x0, q.y - y0) - cfg.player.speed * 0.2) < 1e-6);
});

test('入力をまとめて大量に送っても、時間以上には進めない（速さのズル防止）', () => {
  const m = newMatch();
  const p = m.players[0];
  const x0 = p.x;
  // 1秒ぶん（60個）の「右へ」を一度に送る
  for (let q = 1; q <= 60; q += 12) {
    const data = [q];
    for (let i = 0; i < 12; i++) data.push(1, 0, 0);
    m.pushInputs(0, data);
  }
  m.step(DT);
  assert.ok(p.x - x0 <= cfg.player.speed * DT + 1e-9, `1ステップで ${p.x - x0} 動いた`);
  for (let i = 0; i < 59; i++) m.step(DT);
  assert.ok(p.x - x0 <= cfg.player.speed * 1.0 + 1e-9, `1秒で ${p.x - x0} 動いた`);
  assert.equal(p.lastSeq, 60, '捨てた入力も「処理済み」として返事する');
});

test('少し遅れてまとめて届いた入力は、その場で追いつく', () => {
  const m = newMatch();
  const d = driver(m);
  d.run(10 * DT); // 止まったまま入力を送る（入力とステップの対応が決まる）
  const p = m.players[0];
  d.hold(0, 1, 0).mute(0);
  const late = [];
  for (let i = 0; i < 5; i++) {
    late.push(d.make(0)); // 作ったが、5ステップのあいだ届かない
    d.step();
  }
  assert.equal(p.x, W / 2);
  // 遅れていた5つ＋今回の1つが一度に届く
  const data = [late[0].q];
  for (const l of late) data.push(l.mx, l.my, l.a);
  m.pushInputs(0, data);
  d.mute(0, false).step();
  assert.ok(Math.abs(p.x - (W / 2 + cfg.player.speed * 6 * DT)) < 1e-6, `x=${p.x}`);
  assert.equal(p.lastSeq, 16);
  assert.equal(p.judged, m.tick, '判定も今のステップまで追いついた');
  assert.ok(Math.abs(p.vx - cfg.player.speed) < 1e-6, `まとめて処理しても速さは1入力あたりで出す vx=${p.vx}`);
});

test('中央線を越えられない（上側プレイヤーは入力の上下が反転）', () => {
  const m = newMatch();
  driver(m).hold(0, 0, -1).hold(1, 0, -1).run(5); // どちらも画面の上＝相手のほう
  assert.equal(m.players[0].y, H / 2 + cfg.field.centerGap);
  assert.equal(m.players[1].y, H / 2 - cfg.field.centerGap);
});

test('形のおかしい入力は丸ごと捨てる', () => {
  const m = newMatch();
  const bad = [
    'abc',
    [1, 0],
    [1, NaN, 0, 0],
    [1, Infinity, 0, 0],
    [1, '1', 0, 0],
    [1, 0, 0, 16],
    [1, 0, 0, -1],
    [1, 0, 0, 0.5],
    [0, 0, 0, 0],
    [1.5, 0, 0, 0],
    [1, ...Array(13 * 3).fill(0)],
  ];
  for (const data of bad) assert.equal(m.pushInputs(0, data), false, JSON.stringify(data));
  assert.equal(m.pushInputs(5, [1, 0, 0, 0]), false);
  assert.equal(m.players[0].queue.length, 0);
  // 同じ番号は2回受け付けない
  assert.equal(m.pushInputs(0, [1, 1, 0, 0]), true);
  m.pushInputs(0, [1, 1, 0, 0]);
  assert.equal(m.players[0].queue.length, 1);
});

test('通常ショットはクールダウン中に撃てない', () => {
  const m = newMatch();
  const d = driver(m);
  d.press(0, ACT.SHOT).step().press(0, ACT.SHOT).step();
  assert.equal(m.bullets.length, 1);
  d.run(cfg.shot.cooldown);
  d.press(0, ACT.SHOT).step();
  assert.equal(m.bullets.length, 2);
});

test('スキルは星の数とクールダウンをサーバーで確かめる', () => {
  const m = newMatch();
  const p = m.players[0];
  const d = driver(m);
  d.press(0, S2).step();
  assert.equal(m.bullets.length, 0, '星0ではスキル2は使えない');
  d.press(0, S1).step();
  assert.equal(m.bullets.length, 1, 'スキル1は最初から使える');
  d.press(0, S1).step();
  assert.equal(m.bullets.length, 1, 'クールダウン中');
  p.stars = cfg.skills.unlockStars[1];
  d.press(0, S2).step();
  assert.equal(m.bullets.length, 3, '2連カーブ');
  d.press(0, S3).step();
  assert.equal(m.bullets.length, 3, '星2ではスキル3は使えない');
  p.stars = cfg.skills.unlockStars[2];
  d.press(0, S3).step();
  assert.equal(m.bullets.length, 4);
});

test('処理しきれずに捨てた入力のボタンは、次の入力へ引きつがれる', () => {
  const m = newMatch();
  // 10ステップぶんの入力が一度に届く（処理できるのは1つ。残りは2つまで残して捨てる）
  const data = [1];
  for (let i = 0; i < 10; i++) data.push(0, 0, i === 1 ? ACT.SHOT : 0);
  m.pushInputs(0, data);
  for (let i = 0; i < 5; i++) m.step(DT);
  assert.equal(m.bullets.length, 1, 'ショットは捨てられていない');
});

/** スロット1の弾を、スロット0の自機の真上 dy の所から真下へ飛ばす */
function aimAt(m, dy) {
  const p = m.players[0];
  return spawnBullet(m, 1, { kind: 'normal', x: p.x, y: p.y - dy, vx: 0, vy: cfg.shot.speed, r: cfg.shot.radius }, 999);
}

test('被弾は入力のステップで判定する：画面でよけた弾は、入力が遅れて届いても当たらない', () => {
  // 止まっていたら当たる弾であることを確かめる
  const still = newMatch();
  const ds = driver(still);
  ds.run(10 * DT);
  aimAt(still, 60);
  ds.run(0.5);
  assert.ok(still.result, '止まっていたら当たる');

  // 同じ弾を右へよける。ただし、よける入力は9ステップのあいだ届かず、あとでまとめて届く
  const m = newMatch();
  const d = driver(m);
  d.run(10 * DT);
  aimAt(m, 60);
  d.hold(0, 1, 0).mute(0);
  const late = [];
  for (let i = 0; i < 9; i++) {
    late.push(d.make(0));
    d.step();
  }
  assert.equal(m.result, null, '入力が届くまでは判定を待つ');
  const data = [late[0].q];
  for (const l of late) data.push(l.mx, l.my, l.a);
  m.pushInputs(0, data);
  d.mute(0, false).run(0.5);
  assert.equal(m.result, null, 'よけた入力のステップどうしで比べるので当たらない');
});

test('入力が届かないプレイヤーも、待ちすぎずにその場の位置で判定する（無敵にならない）', () => {
  const m = newMatch();
  const d = driver(m);
  d.run(10 * DT);
  d.mute(0); // ここから入力を送らない
  aimAt(m, 60);
  d.run(1);
  assert.ok(m.result, '当たる');
  assert.equal(m.result.winner, 1);
  // 判定を待つのは inputBurstMax ステップまで
  assert.ok(m.tick - m.players[0].judged <= cfg.net.inputBurstMax);
});

test('一度止まって判定が遅れたままになっても、少しずつ今に追いつく', () => {
  const m = newMatch();
  const d = driver(m).hold(0, 0.1, 0); // 壁に着かない速さ
  d.run(10 * DT);
  // 15ステップぶんブラウザが止まり（タブを隠したなど）、そのあいだ入力は作られない。番号は続きから
  d.mute(0).run(15 * DT);
  d.mute(0, false);
  const p = m.players[0];
  d.step();
  assert.ok(m.tick - p.judged >= 9, `止まった直後は遅れている ${m.tick - p.judged}`);
  d.run(3);
  assert.ok(m.tick - p.judged <= 1, `3秒後には追いついている ${m.tick - p.judged}`);
  assert.ok(Math.abs(p.vx - cfg.player.speed * 0.1) < 1e-6, `動きは止まっていない vx=${p.vx}`);
});

test('届かなかった入力（番号の飛び）があっても、判定の遅れは残らない', () => {
  const m = newMatch();
  const d = driver(m).hold(0, 0.1, 0);
  d.run(10 * DT);
  // 5つの入力が途中で失われた（番号は使われたが届かない）
  d.mute(0);
  for (let i = 0; i < 5; i++) {
    d.make(0);
    d.step();
  }
  d.mute(0, false);
  const p = m.players[0];
  d.step();
  assert.ok(m.tick - p.judged <= 1, `すぐ今に戻る ${m.tick - p.judged}`);
  d.run(0.5);
  assert.ok(m.tick - p.judged <= 1);
  assert.ok(Math.abs(p.vx - cfg.player.speed * 0.1) < 1e-6, `動きは止まっていない vx=${p.vx}`);
});

test('決着したら、当たった瞬間の位置（frame）を返す', () => {
  const m = newMatch();
  const d = driver(m);
  d.run(10 * DT);
  aimAt(m, 60);
  d.run(0.5);
  const { frame, hits } = m.result;
  assert.equal(hits[0].slot, 0);
  assert.deepEqual(frame.p[0], [hits[0].x, hits[0].y]);
  const b = frame.bu.find((x) => x[4] === 1);
  assert.ok(b, 'その瞬間の相手の弾がある');
  const dist = Math.hypot(b[1] - frame.p[0][0], b[2] - frame.p[0][1]);
  assert.ok(dist <= cfg.player.radius + b[3] + 0.2, `弾が自機に重なっている dist=${dist}`);
});

test('箱を壊すと壊した側へ星が落ち、触れると取得できる', () => {
  const m = newMatch();
  placeBox(m, W / 2);
  const d = driver(m);
  d.press(0, ACT.SHOT).run(1);
  assert.equal(m.boxes.length, 0, '箱が壊れた');
  assert.equal(m.bullets.length, 0, '通常弾は箱に当たると消える');
  assert.equal(m.stars.length, 1);
  assert.equal(m.stars[0].owner, 0);
  assert.ok(m.stars[0].vy > 0, '下側プレイヤーの陣地（下）へ落ちる');
  d.run(6);
  assert.equal(m.players[0].stars, 1);
  assert.equal(m.stars.length, 0);

  // 上側プレイヤーが壊すと上へ落ちる
  const m2 = newMatch();
  placeBox(m2, W / 2);
  driver(m2).press(1, ACT.SHOT).run(1);
  assert.equal(m2.stars[0].owner, 1);
  assert.ok(m2.stars[0].vy < 0);
});

test('取らないまま画面の端に着いた星は消える', () => {
  const m = newMatch();
  const p = m.players[0];
  p.x = 40;
  placeBox(m, 40);
  const d = driver(m);
  d.press(0, ACT.SHOT).run(1);
  p.x = 300; // 星の通り道からどく
  assert.equal(m.stars.length, 1);
  d.run(8);
  assert.equal(m.stars.length, 0);
  assert.equal(p.stars, 0);
});

test('相手に1発当てたら勝ち', () => {
  const m = newMatch();
  driver(m).press(0, ACT.SHOT).run(3);
  assert.ok(m.result);
  assert.equal(m.result.winner, 0);
  assert.equal(m.result.hits[0].slot, 1);
  assert.equal(m.pushInputs(1, [999, 0, 0, ACT.SHOT]), false, '決着後は受け付けない');
});

test('同じ瞬間に当たったら引き分け', () => {
  const m = newMatch();
  driver(m).press(0, ACT.SHOT).press(1, ACT.SHOT).run(3);
  assert.equal(m.result.winner, -1);
  assert.equal(m.result.hits.length, 2);
});

test('カーブ型：カーブ弾は外へふくらんでから曲がる／2連カーブは左右へ', () => {
  const m = newMatch();
  const d = driver(m);
  d.press(0, S1).step(); // 止まっている・画面の中央 → +x 側へ曲がる
  const b = m.bullets[0];
  d.run(0.25);
  assert.ok(b.x < W / 2, `最初は反対側へ x=${b.x}`);
  d.run(0.95);
  assert.ok(b.x > W / 2, `あとで曲がってくる x=${b.x}`);

  const m2 = newMatch();
  m2.players[0].stars = 2;
  driver(m2).press(0, S2).step();
  assert.equal(m2.bullets.length, 2);
  assert.equal(Math.sign(m2.bullets[0].ax), -Math.sign(m2.bullets[1].ax));
});

test('カーブ型：ホーミング弾は相手のほうへ向きを変える', () => {
  const m = newMatch();
  m.players[0].stars = 4;
  m.players[1].x = 320;
  const d = driver(m);
  d.press(0, S3).step();
  const b = m.bullets[0];
  d.run(1);
  assert.ok(b.x > W / 2 + 10, `x=${b.x}`);
});

test('ヘビー型：爆裂弾は一定距離で爆発し、範囲内の相手に当たる', () => {
  const m = newMatch(['heavy', 'heavy']);
  m.players[0].stars = 2;
  m.players[1].x = W / 2 + 40; // 弾そのものは当たらない位置
  m.players[1].y = 140;
  driver(m).press(0, S2).run(3);
  assert.ok(m.result);
  assert.equal(m.result.winner, 0);
});

test('ヘビー型：巨大弾は箱を壊しながら進む', () => {
  const m = newMatch(['heavy', 'heavy']);
  m.players[0].stars = 4;
  placeBox(m, W / 2);
  const d = driver(m);
  d.press(0, S3).step();
  assert.equal(m.bullets[0].r, 90);
  d.run(0.6);
  assert.equal(m.boxes.length, 0);
  assert.equal(m.bullets.length, 1, '巨大弾は残っている');
  assert.equal(m.stars.length, 1);
});

test('スピード型：3連射とブースト（移動速度アップ＋自動連射）', () => {
  const m = newMatch(['speed', 'speed']);
  m.players[0].stars = 4;
  driver(m).press(0, S2).run(0.3);
  assert.equal(m.bullets.length, 3);

  const m2 = newMatch(['speed', 'speed']);
  const p = m2.players[0];
  p.stars = 4;
  const d = driver(m2).hold(0, 1, 0);
  d.press(0, S3).run(0.25);
  const boost = cfg.characters.speed.skills[2];
  assert.ok(Math.abs(p.x - (W / 2 + cfg.player.speed * boost.speedMul * 0.25)) < 1e-6, `x=${p.x}`);
  assert.ok(m2.bullets.length >= 2, `自動連射 ${m2.bullets.length}発`);
});

test('箱は一定間隔で出て、画面外に出たら消える', () => {
  const c = makeConfig();
  const m = new Match(c, ['curve', 'curve'], createRng(7));
  const d = driver(m);
  d.run(c.box.firstDelay + 0.01);
  assert.equal(m.boxes.length, 1);
  d.run(c.box.interval);
  assert.equal(m.boxes.length, 2);
  d.run((W + c.box.size) / c.box.speed + 0.1);
  // 最初の2つは画面を横切り終わって消えている
  const firstIds = new Set([1, 2]);
  assert.ok(m.boxes.every((b) => !firstIds.has(b.id)), JSON.stringify(m.boxes.map((b) => b.id)));
});
