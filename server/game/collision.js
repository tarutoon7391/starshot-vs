'use strict';
// 当たり判定の処理（弾と箱・弾と相手・爆発と箱・爆発と相手）

const { circleHit, circleRectHit } = require('./geometry');
const { explode } = require('./bullets');
const { breakBox } = require('./field');

/**
 * 1ステップぶんの当たり判定をして、結果を試合に反映する。
 * 戻り値：このステップで弾（または爆発）に当たったプレイヤーの一覧 [{ slot, x, y }]
 */
function resolveCollisions(match) {
  const pr = match.cfg.player.radius;
  const hits = new Map(); // slot → 当たった位置

  const alive = [];
  for (const b of match.bullets) {
    let gone = false;

    // 弾と箱：箱は壊れて星が出る。弾はふつう消える（巨大弾は貫通）
    for (const box of match.boxes) {
      if (box.dead) continue;
      if (!circleRectHit(b.x, b.y, b.r, box.x, box.y, box.size, box.size)) continue;
      breakBox(match, box, b.owner);
      if (b.fuseDistance) {
        explode(match, b); // 爆裂弾は箱に当たった場所で爆発
        gone = true;
        break;
      }
      if (!b.pierceBoxes) {
        gone = true;
        break;
      }
    }
    if (gone) continue;

    // 弾と相手（自分の弾は自分に当たらない）
    const target = match.players[1 - b.owner];
    if (circleHit(b.x, b.y, b.r, target.x, target.y, pr)) {
      if (!hits.has(target.slot)) hits.set(target.slot, { slot: target.slot, x: target.x, y: target.y });
      if (b.fuseDistance) explode(match, b);
      continue;
    }
    alive.push(b);
  }
  match.bullets = alive;

  // 爆発と箱・相手
  for (const ex of match.explosions) {
    for (const box of match.boxes) {
      if (!box.dead && circleRectHit(ex.x, ex.y, ex.r, box.x, box.y, box.size, box.size)) breakBox(match, box, ex.owner);
    }
    const target = match.players[1 - ex.owner];
    if (circleHit(ex.x, ex.y, ex.r, target.x, target.y, pr) && !hits.has(target.slot)) {
      hits.set(target.slot, { slot: target.slot, x: target.x, y: target.y });
    }
  }
  match.boxes = match.boxes.filter((bx) => !bx.dead);

  return [...hits.values()];
}

module.exports = { resolveCollisions };
