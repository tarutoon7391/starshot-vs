'use strict';
// 箱と星（出現・移動・消滅・取得）

const { circleHit } = require('./geometry');

/** 箱を1つ出す。画面の左右どちらかの外から、中央線のあたりを横切る */
function spawnBox(match) {
  const { box, field } = match.cfg;
  const fromLeft = match.rng() < 0.5;
  const half = box.size / 2;
  const b = {
    id: match.nextId(),
    x: fromLeft ? -half : field.width + half,
    y: field.height / 2 + (match.rng() * 2 - 1) * box.yJitter,
    vx: fromLeft ? box.speed : -box.speed,
    size: box.size,
    dead: false,
  };
  match.boxes.push(b);
  return b;
}

/** 箱を壊す。壊した側（owner）の陣地へ向かって星が1つ落ちはじめる */
function breakBox(match, box, owner) {
  if (box.dead) return;
  box.dead = true;
  const { star } = match.cfg;
  match.stars.push({
    id: match.nextId(),
    owner,
    box: box.id, // どの箱から出た星か（ブラウザが先に出した星と照らし合わせる）
    x: box.x,
    y: box.y,
    vy: owner === 0 ? star.fallSpeed : -star.fallSpeed, // スロット0は下側、スロット1は上側の陣地
    r: star.radius,
  });
}

/** 箱の出現と移動。画面外に出たものは消す */
function updateBoxes(match, dt) {
  const { box, field } = match.cfg;
  match.boxTimer -= dt;
  while (match.boxTimer <= 0) {
    spawnBox(match);
    match.boxTimer += Math.max(0.1, box.interval);
  }
  match.boxes = match.boxes.filter((b) => {
    if (b.dead) return false;
    b.x += b.vx * dt;
    const half = b.size / 2;
    return b.vx > 0 ? b.x - half < field.width : b.x + half > 0;
  });
}

/** 星の移動と取得。取らないまま画面の端に着いたら消える */
function updateStars(match, dt) {
  const { height } = match.cfg.field;
  const pr = match.cfg.player.radius;
  match.stars = match.stars.filter((s) => {
    s.y += s.vy * dt;
    const owner = match.players[s.owner];
    if (circleHit(s.x, s.y, s.r, owner.x, owner.y, pr)) {
      owner.stars += 1;
      return false;
    }
    return s.vy > 0 ? s.y < height : s.y > 0;
  });
}

module.exports = { spawnBox, breakBox, updateBoxes, updateStars };
