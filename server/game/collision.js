'use strict';
// 弾・爆発と箱の当たり判定。
// 弾・爆発と自機の判定（被弾）は、入力のステップごとに match.js の judgeHits で行う

const { circleRectHit } = require('./geometry');
const { explode } = require('./bullets');
const { breakBox } = require('./field');

/** 1ステップぶんの「弾・爆発と箱」の当たり判定をして、結果を試合に反映する */
function resolveCollisions(match) {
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
    if (!gone) alive.push(b);
  }
  match.bullets = alive;

  // 爆発と箱
  for (const ex of match.explosions) {
    for (const box of match.boxes) {
      if (!box.dead && circleRectHit(ex.x, ex.y, ex.r, box.x, box.y, box.size, box.size)) breakBox(match, box, ex.owner);
    }
  }
  match.boxes = match.boxes.filter((bx) => !bx.dead);
}

module.exports = { resolveCollisions };
