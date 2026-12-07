'use strict';
// 当たり判定などに使う図形の計算（状態を持たない関数だけ）

/** 値を lo〜hi の範囲におさめる */
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 円と円が重なっているか */
function circleHit(ax, ay, ar, bx, by, br) {
  const dx = ax - bx;
  const dy = ay - by;
  const r = ar + br;
  return dx * dx + dy * dy <= r * r;
}

/** 円と四角（中心 rx,ry・幅 rw・高さ rh）が重なっているか */
function circleRectHit(cx, cy, cr, rx, ry, rw, rh) {
  const nx = clamp(cx, rx - rw / 2, rx + rw / 2);
  const ny = clamp(cy, ry - rh / 2, ry + rh / 2);
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy <= cr * cr;
}

/** 角度の差を -π〜π にそろえる */
function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

module.exports = { clamp, circleHit, circleRectHit, wrapAngle };
