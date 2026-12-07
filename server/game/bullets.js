'use strict';
// 弾の追加・移動・爆発。弾の形と動き方そのものは shared/sim.js（ブラウザの予測と共通）

const sim = require('../../shared/sim');

/**
 * spec（shared/sim.js が作る弾の形）から弾を追加する。
 * key は「入力番号×8＋何発目か」。ブラウザが予測した弾と同じ key になるので、差しかえに使う。
 */
function spawnBullet(match, owner, spec, key) {
  const b = sim.makeBullet(spec);
  b.id = match.nextId();
  b.owner = owner;
  b.key = key;
  match.bullets.push(b);
  return b;
}

/** 爆発を起こす（弾は呼び出し側で消す） */
function explode(match, b) {
  match.explosions.push({
    id: match.nextId(),
    owner: b.owner,
    key: b.key, // どの弾の爆発か（ブラウザが先に出した爆発と照らし合わせる）
    x: b.x,
    y: b.y,
    r: b.blastRadius,
    until: match.time + b.blastTime,
  });
}

/** 弾を1つだけ dt 秒進める（ホーミング弾は相手を追う） */
function advanceBullet(match, b, dt) {
  sim.moveBullet(b, dt, match.players[1 - b.owner]);
}

/** すべての弾を動かし、寿命・爆発する距離・画面外で消す。爆発の残り時間も進める */
function updateBullets(match, dt) {
  const alive = [];
  for (const b of match.bullets) {
    advanceBullet(match, b, dt);
    const end = sim.bulletEnd(match.cfg, b);
    if (end === 'fuse') explode(match, b); // 決められた距離を進んだら、その場で爆発
    if (!end) alive.push(b);
  }
  match.bullets = alive;
  match.explosions = match.explosions.filter((e) => match.time < e.until);
}

module.exports = { spawnBullet, explode, advanceBullet, updateBullets };
