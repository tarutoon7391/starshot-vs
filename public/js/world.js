// 描く内容を作る。
//
// 自機は予測した「いま」の位置にあるので、ほかのものも同じ「いま」にそろえて描く。
// サーバーの状態は少し前（通信の遅れぶん）のものなので、速さを使って先へ進めた位置に描く（先読み）。
//   ・弾・箱・星 … 動き方が決まっているので、ほぼそのとおりの位置になる
//   ・相手の自機 … 直前の移動の速さで先読みし、ずれは少しずつ直してなめらかにする

const Sim = window.StarShotSim;

function hitsBox(x, y, r, boxes) {
  for (const [, bx, by, size] of boxes) {
    const h = size / 2;
    const nx = Sim.clamp(x, bx - h, bx + h);
    const ny = Sim.clamp(y, by - h, by + h);
    if ((x - nx) ** 2 + (y - ny) ** 2 <= r * r) return true;
  }
  return false;
}

export class WorldView {
  constructor(cfg) {
    this.cfg = cfg;
    this.reset();
  }

  reset() {
    this.opp = null; // 相手の表示位置
    this.oppErr = { x: 0, y: 0 }; // 相手の見た目のずれ
    this.oppSnap = null;
  }

  /**
   * @param o.snap      最新のスナップショット
   * @param o.recvAt    それが届いた時刻
   * @param o.predictor 自機の予測（public/js/predict.js）
   * @param o.now       いまの時刻
   * @param o.frameMs   前のフレームからの時間
   * @param o.mySlot    自分のスロット
   * @param o.exact     true なら先読みせず、サーバーの状態をそのまま描く（決着した瞬間の絵）
   * @returns render.js が描く形 { p, bu, bx, st, ex }
   */
  build({ snap, recvAt, predictor, now, frameMs, mySlot, exact = false }) {
    if (!snap) return null;
    const cfg = this.cfg;
    const pred = predictor.active && !exact ? predictor : null;

    // 何ミリ秒先へ進めて描くか
    let hMs = 0;
    if (exact) hMs = 0;
    else if (pred && pred.lead !== null) hMs = now + pred.lead - snap.t;
    else if (snap.ph === 'playing') hMs = now - recvAt;
    const h = Sim.clamp(hMs, 0, cfg.net.extrapolateMaxMs) / 1000;

    // ---- 自機と相手 ----
    const players = [];
    const meSnap = snap.p[mySlot];
    const me = pred ? pred.display() : { x: meSnap.x, y: meSnap.y };
    const boosting = pred ? (pred.me.pt < pred.me.boostUntil ? 1 : 0) : meSnap.b;
    players[mySlot] = { x: me.x, y: me.y, c: meSnap.c, b: boosting };

    const opSlot = 1 - mySlot;
    const os = snap.p[opSlot];
    const bnd = Sim.playerBounds(cfg, opSlot);
    const tx = Sim.clamp(os.x + os.vx * h, bnd.minX, bnd.maxX);
    const ty = Sim.clamp(os.y + os.vy * h, bnd.minY, bnd.maxY);
    if (!this.opp || exact) {
      this.oppErr = { x: 0, y: 0 };
    } else if (snap !== this.oppSnap) {
      // 新しい状態が届いて先読みの基準が変わった：表示が飛ばないよう、差を「ずれ」として持つ
      this.oppErr.x = this.opp.x - tx;
      this.oppErr.y = this.opp.y - ty;
      if (Math.hypot(this.oppErr.x, this.oppErr.y) > cfg.net.snapDistance) this.oppErr = { x: 0, y: 0 };
    }
    this.oppSnap = snap;
    const k = Math.exp(-frameMs / cfg.net.opponentSmoothMs);
    this.oppErr.x *= k;
    this.oppErr.y *= k;
    this.opp = {
      x: Sim.clamp(tx + this.oppErr.x, bnd.minX, bnd.maxX),
      y: Sim.clamp(ty + this.oppErr.y, bnd.minY, bnd.maxY),
    };
    players[opSlot] = { x: this.opp.x, y: this.opp.y, c: os.c, b: os.b };

    // ---- 箱 ----
    const boxes = snap.bx.map(([id, x, y, size, vx]) => [id, x + vx * h, y, size]);

    // ---- 弾（サーバーの弾を先読み＋まだサーバーに届いていない自分の弾の予測） ----
    const bullets = [];
    for (const [id, x, y, r, owner, kind, vx, vy, ax, , fuse] of snap.bu) {
      let t = h;
      if (fuse > 0) t = Math.min(t, fuse / (Math.hypot(vx, vy) || 1)); // 爆裂弾は爆発する場所より先へは進めない
      const bx = x + vx * t + 0.5 * ax * t * t;
      const by = y + vy * t;
      if (kind !== 'giant' && hitsBox(bx, by, r, boxes)) continue; // 箱に当たる弾は、そこで消えたように見せる
      bullets.push([id, bx, by, r, owner, kind]);
    }
    if (pred) {
      for (const b of pred.bullets.values()) {
        if (b.kind !== 'giant' && hitsBox(b.x, b.y, b.r, boxes)) continue;
        bullets.push([`p${b.key}`, b.x, b.y, b.r, mySlot, b.kind]);
      }
    }

    // ---- 星（自分の星に自機が触れていたら、取ったように見せる） ----
    const sr = cfg.star.radius + cfg.player.radius;
    const stars = [];
    for (const [id, x, y, owner, vy] of snap.st) {
      const sy = y + vy * h;
      if (pred && owner === mySlot && (x - me.x) ** 2 + (sy - me.y) ** 2 <= sr * sr) continue;
      stars.push([id, x, sy, owner]);
    }

    // ---- 爆発 ----
    const explosions = snap.ex.filter((e) => e[5] > h * 1000).map((e) => e.slice(0, 5));

    return { p: players, bu: bullets, bx: boxes, st: stars, ex: explosions };
  }
}
