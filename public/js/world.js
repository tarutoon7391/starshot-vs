// 描く内容を作る。
//
// 自機は予測した「いま」の位置にあるので、ほかのものも同じ「いま」にそろえて描く。
// サーバーの状態は少し前（通信の遅れぶん）のものなので、速さを使って先へ進めた位置に描く（先読み）。
//   ・弾・箱・星 … 動き方が決まっているので、ほぼそのとおりの位置になる
//   ・相手の自機 … 直前の移動の速さで先読みし、ずれは少しずつ直してなめらかにする
//
// 箱が壊れる・星が出る・爆裂弾が爆発する、もサーバーの返事を待たずにブラウザで先に見せる。
// サーバーで同じことが起きたら（箱が消えた・同じ箱から星が出た・同じ弾の爆発が来た）そちらに引きつぐ。
// predictConfirmMs たってもサーバーで箱が壊れていなければ、見間違いとして元に戻す。

const Sim = window.StarShotSim;

function rectHit(x, y, r, box) {
  const [, bx, by, size] = box;
  const h = size / 2;
  const nx = Sim.clamp(x, bx - h, bx + h);
  const ny = Sim.clamp(y, by - h, by + h);
  return (x - nx) ** 2 + (y - ny) ** 2 <= r * r;
}

export class WorldView {
  constructor(cfg) {
    this.cfg = cfg;
    // 爆裂弾の爆発の大きさ（設定の中から blastRadius を持つスキルを探す）
    this.blastDef = { blastRadius: 0, blastTime: 0 };
    for (const ch of Object.values(cfg.characters)) {
      for (const sk of ch.skills) if (sk.blastRadius) this.blastDef = sk;
    }
    this.reset();
  }

  reset() {
    this.opp = null; // 相手の表示位置
    this.oppErr = { x: 0, y: 0 }; // 相手の見た目のずれ
    this.oppSnap = null;
    this.broken = new Map(); // 先に壊して見せている箱 id → { at, idents: [箱に当たって消した弾] }
    this.localStars = new Map(); // 先に出して見せている星 箱id → { x, y, vy, owner, at }
    this.picked = new Map(); // 先に取ったように見せた星 箱id → 時刻
    this.consumed = new Map(); // 箱に当たって消えたように見せている弾 ident → 時刻
    this.blasts = new Map(); // 先に出して見せている爆発 ident → { x, y, r, owner, until }
  }

  /**
   * @param o.snap      最新のスナップショット
   * @param o.recvAt    それが届いた時刻
   * @param o.predictor 自機の予測（public/js/predict.js）
   * @param o.now       いまの時刻
   * @param o.frameMs   前のフレームからの時間
   * @param o.mySlot    自分のスロット
   * @returns render.js が描く形 { p, bu, bx, st, ex }
   */
  build({ snap, recvAt, predictor, now, frameMs, mySlot }) {
    if (!snap) return null;
    const cfg = this.cfg;
    const net = cfg.net;
    const pred = predictor.active ? predictor : null;
    const maxH = net.extrapolateMaxMs;

    // 描く時刻（サーバーの時刻）と、スナップショットから何ミリ秒先へ進めるか
    const target = pred && pred.lead !== null ? now + pred.lead : null;
    let hMs = 0;
    if (target !== null) hMs = target - snap.t;
    else if (snap.ph === 'playing') hMs = now - recvAt;
    const h = Sim.clamp(hMs, 0, maxH) / 1000;

    // ---- 自機と相手 ----
    const players = [];
    const meSnap = snap.p[mySlot];
    const me = pred ? pred.display(now) : { x: meSnap.x, y: meSnap.y };
    const boosting = pred ? (pred.me.pt < pred.me.boostUntil ? 1 : 0) : meSnap.b;
    players[mySlot] = { x: me.x, y: me.y, c: meSnap.c, b: boosting };

    const opSlot = 1 - mySlot;
    const os = snap.p[opSlot];
    // 相手の位置は「相手の入力を判定したステップの時刻（qt）」のもの。そこから描く時刻まで先読みする
    const ho = Sim.clamp(target !== null ? target - os.qt : hMs, 0, net.opponentExtrapolateMaxMs) / 1000;
    const bnd = Sim.playerBounds(cfg, opSlot);
    const tx = Sim.clamp(os.x + os.vx * ho, bnd.minX, bnd.maxX);
    const ty = Sim.clamp(os.y + os.vy * ho, bnd.minY, bnd.maxY);
    if (!this.opp) {
      this.oppErr = { x: 0, y: 0 };
    } else if (snap !== this.oppSnap) {
      // 新しい状態が届いて先読みの基準が変わった：表示が飛ばないよう、差を「ずれ」として持つ
      this.oppErr.x = this.opp.x - tx;
      this.oppErr.y = this.opp.y - ty;
      if (Math.hypot(this.oppErr.x, this.oppErr.y) > net.opponentSnapDistance) this.oppErr = { x: 0, y: 0 };
    }
    this.oppSnap = snap;
    const k = Math.exp(-frameMs / net.opponentSmoothMs);
    this.oppErr.x *= k;
    this.oppErr.y *= k;
    this.opp = {
      x: Sim.clamp(tx + this.oppErr.x, bnd.minX, bnd.maxX),
      y: Sim.clamp(ty + this.oppErr.y, bnd.minY, bnd.maxY),
    };
    players[opSlot] = { x: this.opp.x, y: this.opp.y, c: os.c, b: os.b };

    // ---- 箱（先に壊して見せている箱は描かない。時間切れなら元に戻す） ----
    const liveBoxes = new Set();
    let boxes = [];
    for (const [id, x, y, size, vx] of snap.bx) {
      liveBoxes.add(id);
      const bk = this.broken.get(id);
      if (bk) {
        if (now - bk.at < net.predictConfirmMs) continue;
        this.undoBreak(id, bk);
      }
      boxes.push([id, x + vx * h, y, size]);
    }
    for (const id of this.broken.keys()) if (!liveBoxes.has(id)) this.broken.delete(id); // サーバーでも壊れた

    // ---- 弾（サーバーの弾を先読み＋まだサーバーに届いていない自分の弾の予測） ----
    const bullets = []; // [ident, x, y, r, owner, kind]
    for (const [, x, y, r, owner, kind, vx, vy, ax, key, fuse] of snap.bu) {
      const ident = `${owner}:${key}`;
      if (this.consumed.has(ident)) continue;
      let t = h;
      const speed = Math.hypot(vx, vy) || 1;
      if (fuse > 0) t = Math.min(t, fuse / speed); // 爆裂弾は爆発する場所より先へは進めない
      const bx = x + vx * t + 0.5 * ax * t * t;
      const by = y + vy * t;
      if (fuse > 0 && h * speed >= fuse) {
        this.addBlast(ident, bx, by, owner, now); // 決められた距離を進んだ：爆発を先に見せる
        continue;
      }
      bullets.push([ident, bx, by, r, owner, kind]);
    }
    if (pred) {
      const fr = pred.frac(now) * pred.dt;
      for (const b of pred.bullets.values()) {
        const ident = `${mySlot}:${b.key}`;
        if (this.consumed.has(ident)) continue;
        bullets.push([ident, b.x + b.vx * fr, b.y + b.vy * fr, b.r, mySlot, b.kind]);
      }
      for (const f of pred.fused) this.addBlast(`${mySlot}:${f.key}`, f.x, f.y, mySlot, now);
      pred.fused.length = 0;
    }

    // ---- 弾と箱：当たったら箱を壊して星を出したように見せる（弾は消す。巨大弾は貫通） ----
    const shown = [];
    for (const b of bullets) {
      const [ident, x, y, r, owner, kind] = b;
      let gone = false;
      for (const box of boxes) {
        if (this.broken.has(box[0]) || !rectHit(x, y, r, box)) continue;
        this.breakBox(box, owner, now, ident);
        if (kind === 'giant') continue;
        this.consumed.set(ident, now);
        if (kind === 'bomb') this.addBlast(ident, x, y, owner, now);
        gone = true;
        break;
      }
      if (!gone) shown.push(b);
    }

    // ---- 爆発（先に出した爆発＋サーバーの爆発）。爆発に入った箱も壊す ----
    const explosions = [];
    for (const [ident, bl] of this.blasts) {
      if (now >= bl.until) this.blasts.delete(ident);
      else explosions.push([ident, bl.x, bl.y, bl.r, bl.owner]);
    }
    for (const [id, x, y, r, owner, remain, key] of snap.ex) {
      if (this.blasts.has(`${owner}:${key}`) || remain <= h * 1000) continue;
      explosions.push([id, x, y, r, owner]);
    }
    for (const [, x, y, r, owner] of explosions) {
      for (const box of boxes) if (!this.broken.has(box[0]) && rectHit(x, y, r, box)) this.breakBox(box, owner, now, null);
    }
    boxes = boxes.filter((b) => !this.broken.has(b[0]));

    // ---- 星（サーバーの星＋先に出した星。自分の星に自機が触れたら取ったように見せる） ----
    const sr = cfg.star.radius + cfg.player.radius;
    const touching = (owner, x, y) => pred && owner === mySlot && (x - me.x) ** 2 + (y - me.y) ** 2 <= sr * sr;
    for (const [box, at] of this.picked) if (now - at > net.predictConfirmMs) this.picked.delete(box);
    const stars = [];
    const serverStarBoxes = new Set();
    for (const [, x, y, owner, vy, box] of snap.st) {
      serverStarBoxes.add(box);
      const sy = y + vy * h;
      if (this.picked.has(box)) continue;
      if (touching(owner, x, sy)) {
        this.picked.set(box, now);
        continue;
      }
      stars.push([box, x, sy, owner]); // id には箱の id を使う（先に出した星から引きついでも回転がそろう）
    }
    const H = cfg.field.height;
    for (const [box, ls] of this.localStars) {
      const y = ls.y + (ls.vy * (now - ls.at)) / 1000;
      if (serverStarBoxes.has(box) || y < 0 || y > H) {
        this.localStars.delete(box); // サーバーの星に引きつぐ／端に着いた
        continue;
      }
      if (this.picked.has(box)) continue;
      if (touching(ls.owner, ls.x, y)) {
        this.picked.set(box, now);
        continue;
      }
      stars.push([box, ls.x, y, ls.owner]);
    }

    // 古い記録の片づけ
    for (const [ident, at] of this.consumed) if (now - at > 3000) this.consumed.delete(ident);

    return { p: players, bu: shown, bx: boxes, st: stars, ex: explosions };
  }

  /** 箱を先に壊して見せ、壊した人のほうへ落ちる星を出す */
  breakBox(box, owner, now, ident) {
    const [id, x, y] = box;
    if (!this.broken.has(id)) {
      this.broken.set(id, { at: now, idents: [] });
      const fall = this.cfg.star.fallSpeed;
      if (!this.localStars.has(id)) this.localStars.set(id, { x, y, vy: owner === 0 ? fall : -fall, owner, at: now });
    }
    if (ident) this.broken.get(id).idents.push(ident);
  }

  /** 見間違いだった（サーバーでは壊れていない）：箱と弾を元に戻し、先に出した星を消す */
  undoBreak(id, bk) {
    this.broken.delete(id);
    for (const ident of bk.idents) this.consumed.delete(ident);
    this.localStars.delete(id);
  }

  addBlast(ident, x, y, owner, now) {
    if (this.blasts.has(ident)) return;
    this.consumed.set(ident, now);
    const d = this.blastDef;
    this.blasts.set(ident, { x, y, r: d.blastRadius, owner, until: now + d.blastTime * 1000 });
  }

  /**
   * 決着した瞬間の絵（先読みせず、サーバーの記録そのまま）。
   * @param frame サーバーが返す当たった瞬間の位置 { p: [[x, y], [x, y]], bu, ex }（無ければスナップショットのまま）
   */
  buildExact(snap, frame) {
    if (!snap) return null;
    const p = snap.p.map((sp, i) => ({ x: frame ? frame.p[i][0] : sp.x, y: frame ? frame.p[i][1] : sp.y, c: sp.c, b: sp.b }));
    return {
      p,
      bu: frame ? frame.bu : snap.bu.map((b) => b.slice(0, 6)),
      bx: snap.bx.map((b) => b.slice(0, 4)),
      st: snap.st.map(([, x, y, owner, , box]) => [box, x, y, owner]),
      ex: frame ? frame.ex : snap.ex.map((e) => e.slice(0, 5)),
    };
  }
}
