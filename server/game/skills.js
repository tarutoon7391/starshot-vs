'use strict';
// キャラごとのスキルの中身。使用条件（星の数・クールダウン）のチェックは match.js で行う

const bullets = require('./bullets');

/** カーブ弾の曲がる向き：左右に動いていればその向き、止まっていれば相手のいる側 */
function curveSide(match, p) {
  if (p.mx > 0.2) return 1;
  if (p.mx < -0.2) return -1;
  const op = match.players[1 - p.slot];
  return op.x >= p.x ? 1 : -1;
}

// キャラID → [スキル1, スキル2, スキル3] の処理
const HANDLERS = {
  curve: [
    // カーブ弾
    (m, p, d) => bullets.fireCurve(m, p, d, curveSide(m, p)),
    // 左右に曲がる2連カーブ
    (m, p, d) => {
      bullets.fireCurve(m, p, d, -1);
      bullets.fireCurve(m, p, d, 1);
    },
    // 弱めのホーミング弾
    (m, p, d) => bullets.fireHoming(m, p, d),
  ],
  heavy: [
    // 大きくて遅い弾
    (m, p, d) => bullets.fireStraight(m, p, 'big', d.speed, d.radius),
    // 着弾した場所で小さく爆発
    (m, p, d) =>
      bullets.fireStraight(m, p, 'bomb', d.speed, d.radius, {
        fuseDistance: d.fuseDistance,
        blastRadius: d.blastRadius,
        blastTime: d.blastTime,
      }),
    // 画面の横幅の半分くらいある巨大弾
    (m, p, d) => bullets.fireStraight(m, p, 'giant', d.speed, d.radius, { pierceBoxes: !!d.pierceBoxes }),
  ],
  speed: [
    // 高速弾
    (m, p, d) => bullets.fireStraight(m, p, 'fast', d.speed, d.radius),
    // 3連射（1発目はすぐ、残りは少しずつ遅らせて撃つ）
    (m, p, d) => {
      for (let i = 0; i < d.count; i++) p.burst.push({ at: m.time + i * d.interval, speed: d.speed, radius: d.radius });
    },
    // 短時間だけ移動速度アップ＋自動連射
    (m, p, d) => {
      p.boostUntil = m.time + d.duration;
      p.boostMul = d.speedMul;
      p.autoFireEvery = d.fireInterval;
      p.autoFireAt = m.time;
    },
  ],
};

/** スキルを発動する（index は 0〜2） */
function useSkill(match, p, index, def) {
  HANDLERS[p.char][index](match, p, def);
}

/** 毎ステップの処理：連射の予約とブースト中の自動連射 */
function updateSkills(match, p) {
  while (p.burst.length && p.burst[0].at <= match.time) {
    const s = p.burst.shift();
    bullets.fireStraight(match, p, 'rapid', s.speed, s.radius);
  }
  if (match.time < p.boostUntil && match.time >= p.autoFireAt) {
    bullets.fireNormal(match, p);
    p.autoFireAt = match.time + p.autoFireEvery;
  }
}

module.exports = { HANDLERS, useSkill, updateSkills };
