'use strict';
// クライアントへ送る状態（スナップショット）を作る。通信量をおさえるため配列でつめる

const r1 = (v) => Math.round(v * 10) / 10;
const remain = (readyAt, now) => r1(Math.max(0, readyAt - now));

/**
 * @param match 試合
 * @param phase 部屋の段階（countdown / playing / result）
 * @param serverTime サーバーの時刻（ミリ秒）。クライアントの補間に使う
 *
 * 形式：
 *   p  … プレイヤー [{ x, y, c:キャラ, s:星, sc:ショットの残りCT, k:[スキル1〜3の残りCT], b:ブースト中なら1 }]
 *   bu … 弾 [id, x, y, 半径, 撃った人のスロット, 種類]
 *   bx … 箱 [id, x, y, 1辺]
 *   st … 星 [id, x, y, 持ち主のスロット]
 *   ex … 爆発 [id, x, y, 半径, 起こした人のスロット]
 */
function buildSnapshot(match, phase, serverTime) {
  const t = match.time;
  return {
    t: serverTime,
    ph: phase,
    p: match.players.map((p) => ({
      x: r1(p.x),
      y: r1(p.y),
      c: p.char,
      s: p.stars,
      sc: remain(p.shotReadyAt, t),
      k: p.skillReadyAt.map((a) => remain(a, t)),
      b: t < p.boostUntil ? 1 : 0,
    })),
    bu: match.bullets.map((b) => [b.id, r1(b.x), r1(b.y), b.r, b.owner, b.kind]),
    bx: match.boxes.map((b) => [b.id, r1(b.x), r1(b.y), b.size]),
    st: match.stars.map((s) => [s.id, r1(s.x), r1(s.y), s.owner]),
    ex: match.explosions.map((e) => [e.id, r1(e.x), r1(e.y), e.r, e.owner]),
  };
}

module.exports = { buildSnapshot };
