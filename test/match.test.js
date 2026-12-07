'use strict';
// ゲームロジック（server/game）の単体テスト

const test = require('node:test');
const assert = require('node:assert/strict');
const { Match } = require('../server/game/match');
const { spawnBox } = require('../server/game/field');
const { createRng } = require('../server/game/rng');
const { makeConfig, NO_BOXES, DT, run } = require('./helpers');

const cfg = makeConfig(NO_BOXES);
const W = cfg.field.width;
const H = cfg.field.height;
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
  const p = m.players[0];
  assert.equal(m.setInput(0, 100, 0), true);
  run(m, 0.5);
  assert.ok(Math.abs(p.x - (W / 2 + cfg.player.speed * 0.5)) < 1e-6, `x=${p.x}`);

  // 斜めでも速さは同じ
  const m2 = newMatch();
  const q = m2.players[0];
  const x0 = q.x;
  const y0 = q.y;
  m2.setInput(0, 1, 1);
  run(m2, 0.2);
  assert.ok(Math.abs(Math.hypot(q.x - x0, q.y - y0) - cfg.player.speed * 0.2) < 1e-6);
});

test('中央線を越えられない（上側プレイヤーは入力の上下が反転）', () => {
  const m = newMatch();
  m.setInput(0, 0, -1); // 画面の上＝相手のほう
  m.setInput(1, 0, -1);
  run(m, 5);
  assert.equal(m.players[0].y, H / 2 + cfg.field.centerGap);
  assert.equal(m.players[1].y, H / 2 - cfg.field.centerGap);
});

test('おかしな入力は無視する', () => {
  const m = newMatch();
  assert.equal(m.setInput(0, NaN, 0), false);
  assert.equal(m.setInput(0, Infinity, 0), false);
  assert.equal(m.setInput(0, '1', 0), false);
  assert.equal(m.setInput(5, 0, 0), false);
  for (const n of [0, 4, 1.5, '1', NaN, null]) assert.equal(m.requestSkill(0, n), false, `n=${n}`);
});

test('通常ショットはクールダウン中に撃てない', () => {
  const m = newMatch();
  assert.equal(m.requestShot(0), true);
  assert.equal(m.requestShot(0), false);
  assert.equal(m.bullets.length, 1);
  run(m, cfg.shot.cooldown + DT);
  assert.equal(m.requestShot(0), true);
  assert.equal(m.bullets.length, 2);
});

test('スキルは星の数とクールダウンをサーバーで確かめる', () => {
  const m = newMatch();
  const p = m.players[0];
  assert.equal(m.requestSkill(0, 2), false, '星0ではスキル2は使えない');
  assert.equal(m.requestSkill(0, 1), true, 'スキル1は最初から使える');
  assert.equal(m.requestSkill(0, 1), false, 'クールダウン中');
  p.stars = cfg.skills.unlockStars[1];
  assert.equal(m.requestSkill(0, 2), true);
  assert.equal(m.requestSkill(0, 3), false, '星2ではスキル3は使えない');
  p.stars = cfg.skills.unlockStars[2];
  assert.equal(m.requestSkill(0, 3), true);
  m.time += cfg.characters.curve.skills[0].cooldown;
  assert.equal(m.requestSkill(0, 1), true, 'クールダウンが終われば使える');
});

test('箱を壊すと壊した側へ星が落ち、触れると取得できる', () => {
  const m = newMatch();
  placeBox(m, W / 2);
  m.requestShot(0);
  run(m, 1);
  assert.equal(m.boxes.length, 0, '箱が壊れた');
  assert.equal(m.bullets.length, 0, '通常弾は箱に当たると消える');
  assert.equal(m.stars.length, 1);
  assert.equal(m.stars[0].owner, 0);
  assert.ok(m.stars[0].vy > 0, '下側プレイヤーの陣地（下）へ落ちる');
  run(m, 6);
  assert.equal(m.players[0].stars, 1);
  assert.equal(m.stars.length, 0);

  // 上側プレイヤーが壊すと上へ落ちる
  const m2 = newMatch();
  placeBox(m2, W / 2);
  m2.requestShot(1);
  run(m2, 1);
  assert.equal(m2.stars[0].owner, 1);
  assert.ok(m2.stars[0].vy < 0);
});

test('取らないまま画面の端に着いた星は消える', () => {
  const m = newMatch();
  const p = m.players[0];
  p.x = 40;
  placeBox(m, 40);
  m.requestShot(0);
  run(m, 1);
  p.x = 300; // 星の通り道からどく
  assert.equal(m.stars.length, 1);
  run(m, 8);
  assert.equal(m.stars.length, 0);
  assert.equal(p.stars, 0);
});

test('相手に1発当てたら勝ち', () => {
  const m = newMatch();
  m.requestShot(0);
  run(m, 3);
  assert.ok(m.result);
  assert.equal(m.result.winner, 0);
  assert.equal(m.result.hits[0].slot, 1);
  assert.equal(m.requestShot(1), false, '決着後は撃てない');
});

test('同じ瞬間に当たったら引き分け', () => {
  const m = newMatch();
  m.requestShot(0);
  m.requestShot(1);
  run(m, 3);
  assert.equal(m.result.winner, -1);
  assert.equal(m.result.hits.length, 2);
});

test('カーブ型：カーブ弾は外へふくらんでから曲がる／2連カーブは左右へ', () => {
  const m = newMatch();
  m.requestSkill(0, 1); // 止まっている・相手は真上 → +x 側へ曲がる
  const b = m.bullets[0];
  run(m, 0.25);
  assert.ok(b.x < W / 2, `最初は反対側へ x=${b.x}`);
  run(m, 0.95);
  assert.ok(b.x > W / 2, `あとで曲がってくる x=${b.x}`);

  const m2 = newMatch();
  m2.players[0].stars = 2;
  m2.requestSkill(0, 2);
  assert.equal(m2.bullets.length, 2);
  assert.equal(Math.sign(m2.bullets[0].ax), -Math.sign(m2.bullets[1].ax));
});

test('カーブ型：ホーミング弾は相手のほうへ向きを変える', () => {
  const m = newMatch();
  m.players[0].stars = 4;
  m.players[1].x = 320;
  m.requestSkill(0, 3);
  const b = m.bullets[0];
  run(m, 1);
  assert.ok(b.x > W / 2 + 10, `x=${b.x}`);
});

test('ヘビー型：爆裂弾は一定距離で爆発し、範囲内の相手に当たる', () => {
  const m = newMatch(['heavy', 'heavy']);
  m.players[0].stars = 2;
  m.players[1].x = W / 2 + 40; // 弾そのものは当たらない位置
  m.players[1].y = 140;
  m.requestSkill(0, 2);
  run(m, 3);
  assert.ok(m.result);
  assert.equal(m.result.winner, 0);
});

test('ヘビー型：巨大弾は箱を壊しながら進む', () => {
  const m = newMatch(['heavy', 'heavy']);
  m.players[0].stars = 4;
  placeBox(m, W / 2);
  m.requestSkill(0, 3);
  assert.equal(m.bullets[0].r, 90);
  run(m, 0.6);
  assert.equal(m.boxes.length, 0);
  assert.equal(m.bullets.length, 1, '巨大弾は残っている');
  assert.equal(m.stars.length, 1);
});

test('スピード型：3連射とブースト（移動速度アップ＋自動連射）', () => {
  const m = newMatch(['speed', 'speed']);
  m.players[0].stars = 4;
  m.requestSkill(0, 2);
  run(m, 0.3);
  assert.equal(m.bullets.length, 3);

  const m2 = newMatch(['speed', 'speed']);
  const p = m2.players[0];
  p.stars = 4;
  m2.requestSkill(0, 3);
  m2.setInput(0, 1, 0);
  run(m2, 0.25);
  const boost = cfg.characters.speed.skills[2];
  assert.ok(Math.abs(p.x - (W / 2 + cfg.player.speed * boost.speedMul * 0.25)) < 1e-6, `x=${p.x}`);
  assert.ok(m2.bullets.length >= 2, `自動連射 ${m2.bullets.length}発`);
});

test('箱は一定間隔で出て、画面外に出たら消える', () => {
  const c = makeConfig();
  const m = new Match(c, ['curve', 'curve'], createRng(7));
  run(m, c.box.firstDelay + 0.01);
  assert.equal(m.boxes.length, 1);
  run(m, c.box.interval);
  assert.equal(m.boxes.length, 2);
  const crossSec = (W + c.box.size) / c.box.speed;
  const before = m.lastId;
  run(m, crossSec + 0.1);
  // 最初の2つは画面を横切り終わって消えている
  assert.ok(m.boxes.every((b) => b.id > 2), JSON.stringify(m.boxes.map((b) => b.id)));
  assert.ok(m.lastId > before);
});
