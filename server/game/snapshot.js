'use strict';
// クライアントへ送る状態（スナップショット）を作る。通信量をおさえるため配列でつめる

const r1 = (v) => Math.round(v * 10) / 10;

/**
 * @param match 試合
 * @param phase 部屋の段階（countdown / playing / result）
 * @param serverTime サーバーの時刻（ミリ秒）
 *
 * 形式：
 *   p  … プレイヤー（下の playerState）
 *   bu … 弾 [id, x, y, 半径, 撃った人, 種類, vx, vy, ax, key, 爆発までの残り距離(爆裂弾以外は0)]
 *   bx … 箱 [id, x, y, 1辺, vx]
 *   st … 星 [id, x, y, 持ち主, vy, 出てきた箱のid]
 *   ex … 爆発 [id, x, y, 半径, 起こした人, 残りミリ秒, 爆発した弾の key]
 * 弾・箱・星は速さもつけて送り、ブラウザが「いま」の位置へ先読みして描けるようにする。
 */
function buildSnapshot(match, phase, serverTime) {
  return {
    t: serverTime,
    ph: phase,
    p: match.players.map((p) => playerState(p, match, serverTime)),
    bu: match.bullets.map((b) => [
      b.id,
      r1(b.x),
      r1(b.y),
      b.r,
      b.owner,
      b.kind,
      r1(b.vx),
      r1(b.vy),
      b.ax,
      b.key,
      b.fuseDistance ? r1(b.fuseDistance - b.traveled) : 0,
    ]),
    bx: match.boxes.map((b) => [b.id, r1(b.x), r1(b.y), b.size, b.vx]),
    st: match.stars.map((s) => [s.id, r1(s.x), r1(s.y), s.owner, s.vy, s.box]),
    ex: match.explosions.map((e) => [e.id, r1(e.x), r1(e.y), e.r, e.owner, Math.round((e.until - match.time) * 1000), e.key]),
  };
}

/**
 * プレイヤーの状態。自分の画面での予測のやり直しに使うので、位置や時計は丸めずにそのまま送る。
 *   q / qt … 処理した最後の入力番号と、それを判定したステップのサーバー時刻（ミリ秒）。x / y はこの時刻の位置
 *   pt / sr / kr / bu / bm / af / ae / bq … shared/sim.js のプレイヤーの時計・クールダウン・ブースト・3連射の残り
 *   vx / vy … 直前の移動の速さ（相手の画面での先読み用）
 */
function playerState(p, match, serverTime) {
  return {
    c: p.char,
    s: p.stars,
    x: p.x,
    y: p.y,
    mx: p.mx,
    my: p.my,
    vx: r1(p.vx),
    vy: r1(p.vy),
    q: p.lastSeq,
    qt: r1(serverTime - (match.time - p.lastSeqTime) * 1000),
    pt: p.pt,
    sr: p.shotReadyAt,
    kr: p.skillReadyAt.slice(),
    bu: p.boostUntil,
    bm: p.boostMul,
    af: p.autoFireAt,
    ae: p.autoFireEvery,
    bq: p.burst.map((b) => [b.at, b.speed, b.radius]),
    b: p.pt < p.boostUntil ? 1 : 0,
  };
}

module.exports = { buildSnapshot };
