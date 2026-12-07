'use strict';
// 弾の生成と移動（まっすぐ・カーブ・ホーミング・爆発）

const { wrapAngle, clamp } = require('./geometry');

/** 弾を1つ作って試合に追加する */
function spawnBullet(match, owner, kind, x, y, vx, vy, r, extra) {
  const b = {
    id: match.nextId(),
    owner, // 撃ったプレイヤーのスロット
    kind, // 見た目の種類（クライアントの描き分けに使う）
    x,
    y,
    vx,
    vy,
    r,
    ax: 0, // 横方向の加速度（カーブ弾）
    traveled: 0, // 進んだ距離（爆裂弾）
    age: 0,
    ...extra,
  };
  match.bullets.push(b);
  return b;
}

/** 発射位置（自機の前） */
function muzzle(match, p, r) {
  return { x: p.x, y: p.y + p.facing * (match.cfg.player.radius + r) };
}

/** 相手に向かってまっすぐ飛ぶ弾 */
function fireStraight(match, p, kind, speed, r, extra) {
  const m = muzzle(match, p, r);
  return spawnBullet(match, p.slot, kind, m.x, m.y, 0, p.facing * speed, r, extra);
}

/** 通常ショット */
function fireNormal(match, p) {
  const s = match.cfg.shot;
  return fireStraight(match, p, 'normal', s.speed, s.radius);
}

/**
 * カーブ弾。side（+1 か -1）の向きへ曲がる。
 * 最初は反対側へふくらみ、だんだん side 側へ曲がっていく。
 */
function fireCurve(match, p, def, side) {
  const m = muzzle(match, p, def.radius);
  return spawnBullet(match, p.slot, 'curve', m.x, m.y, -side * def.sideSpeed, p.facing * def.speed, def.radius, {
    ax: side * def.sideAccel,
  });
}

/** ホーミング弾（相手の方へ少しずつ向きを変える） */
function fireHoming(match, p, def) {
  return fireStraight(match, p, 'homing', def.speed, def.radius, {
    homing: true,
    speed: def.speed,
    turnRate: def.turnRate,
    life: def.life,
  });
}

/** 爆発を起こす（弾は呼び出し側で消す） */
function explode(match, b) {
  match.explosions.push({
    id: match.nextId(),
    owner: b.owner,
    x: b.x,
    y: b.y,
    r: b.blastRadius,
    until: match.time + b.blastTime,
  });
}

/** ホーミング弾の向きを相手へ寄せる */
function steer(match, b, dt) {
  const target = match.players[1 - b.owner];
  const cur = Math.atan2(b.vy, b.vx);
  const want = Math.atan2(target.y - b.y, target.x - b.x);
  const maxTurn = b.turnRate * dt;
  const a = cur + clamp(wrapAngle(want - cur), -maxTurn, maxTurn);
  b.vx = Math.cos(a) * b.speed;
  b.vy = Math.sin(a) * b.speed;
}

/** すべての弾を動かし、寿命・導火線・画面外で消す。爆発の残り時間も進める */
function updateBullets(match, dt) {
  const { width, height } = match.cfg.field;
  const alive = [];
  for (const b of match.bullets) {
    b.age += dt;
    if (b.homing) steer(match, b, dt);
    if (b.ax) b.vx += b.ax * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.traveled += Math.hypot(b.vx, b.vy) * dt;

    if (b.life && b.age >= b.life) continue; // 寿命切れ
    if (b.fuseDistance && b.traveled >= b.fuseDistance) {
      explode(match, b); // 決められた距離を進んだら、その場で爆発
      continue;
    }
    if (b.x < -b.r || b.x > width + b.r || b.y < -b.r || b.y > height + b.r) continue; // 画面外
    alive.push(b);
  }
  match.bullets = alive;
  match.explosions = match.explosions.filter((e) => match.time < e.until);
}

module.exports = { spawnBullet, fireStraight, fireNormal, fireCurve, fireHoming, explode, updateBullets };
