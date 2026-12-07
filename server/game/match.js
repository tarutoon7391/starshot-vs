'use strict';
// 試合1回分の状態と、1ステップの進め方。
//
// 自機は「番号つきの入力」をブラウザから受け取り、届いた順に1つずつ処理する（shared/sim.js の stepPlayer）。
// ブラウザも同じ入力で自機を先に動かしているので、サーバーと同じ結果になる（ずれたらブラウザ側が合わせる）。
//
// 被弾の判定は「その入力の時刻」で行う（撃たれる側の画面に合わせる）：
//   入力1つ＝1ステップぶんの時間。プレイヤーごとに「どのステップまで判定したか（judged）」を持ち、
//   入力を処理するたびに次のステップとして判定する。通信のゆらぎで入力が少し遅れて届いても、
//   そのステップの弾の位置（過去 inputBurstMax ステップぶんを記録）と比べるので、
//   ブラウザの画面でよけた弾はサーバーでもよけたことになる。
//
// 速さのズル防止：入力を処理できるのは「経ったステップの数」まで（遅れて届いた分は最大 inputBurstMax 個まで追いつける）。

const sim = require('../../shared/sim');
const { circleHit } = require('./geometry');
const { spawnBullet, advanceBullet, updateBullets } = require('./bullets');
const { updateBoxes, updateStars } = require('./field');
const { resolveCollisions } = require('./collision');

const MAX_ACT = sim.ACT.ALL;

class Match {
  /**
   * @param cfg config/game.js の中身
   * @param chars [スロット0のキャラID, スロット1のキャラID]
   * @param rng 0以上1未満を返す乱数関数（テストでは種つきのものを渡す）
   */
  constructor(cfg, chars, rng = Math.random) {
    this.cfg = cfg;
    this.rng = rng;
    this.time = 0; // 試合開始からの秒数
    this.tick = 0; // 試合開始からのステップ数
    this.lastId = 0;
    this.players = [0, 1].map((slot) =>
      Object.assign(sim.createPlayer(cfg, slot, chars[slot]), {
        queue: [], // 届いたがまだ処理していない入力 [{ q, mx, my, a }]
        lastQueued: 0, // 受け取った最後の入力番号
        lastSeq: 0, // 処理した最後の入力番号（ブラウザへの返事）
        lastSeqTime: 0, // その入力を判定したステップの時刻（試合の秒）
        anchored: false, // 最初の入力が届いて、入力とステップの対応が決まったか
        judged: 0, // 被弾を判定し終えたステップ
        surplus: 0, // 入力が余り続けているステップ数（通信が速くなったときに追いつくため）
        minBacklog: Infinity, // 最近の「判定の遅れ（今のステップ − judged）」の最小値
        backlogTicks: 0, // minBacklog を測り始めてからのステップ数
        posHistory: new Map(), // 判定したステップ → [x, y]（決着の瞬間の絵に使う）
        vx: 0, // 直前の移動の速さ（相手の画面で先読みするのに使う）
        vy: 0,
      }),
    );
    this.bullets = [];
    this.boxes = [];
    this.stars = [];
    this.explosions = [];
    this.history = new Map(); // ステップ → そのステップの弾と爆発の位置 { bu, ex }
    this.boxTimer = cfg.box.firstDelay;
    this.result = null; // 決着したら { winner: 0 | 1 | -1(引き分け), hits: [{ slot, x, y }], frame }
  }

  nextId() {
    this.lastId += 1;
    return this.lastId;
  }

  /**
   * ブラウザから届いた入力をためる。形：[最初の入力番号, mx, my, a, mx, my, a, ...]
   *   mx, my … その人の画面での移動の向き（-1〜1）、a … ボタンのビット（shared/sim.js の ACT）
   * 形がおかしいメッセージは丸ごと捨てる。
   */
  pushInputs(slot, data) {
    const p = this.players[slot];
    if (!p || this.result || !Array.isArray(data)) return false;
    const n = (data.length - 1) / 3;
    if (!Number.isInteger(n) || n < 1 || n > this.cfg.net.maxInputsPerMessage) return false;
    const first = data[0];
    if (!Number.isSafeInteger(first) || first < 1) return false;
    for (let i = 0; i < n; i++) {
      const mx = data[1 + i * 3];
      const my = data[2 + i * 3];
      const a = data[3 + i * 3];
      if (!Number.isFinite(mx) || !Number.isFinite(my) || !Number.isInteger(a) || a < 0 || a > MAX_ACT) return false;
    }
    for (let i = 0; i < n; i++) {
      const q = first + i;
      if (q <= p.lastQueued) continue; // もう受け取った番号
      p.queue.push({ q, mx: data[1 + i * 3], my: data[2 + i * 3], a: data[3 + i * 3] });
      p.lastQueued = q;
    }
    // メモリを守るため、ためすぎたら古いものから捨てる
    this.trimQueue(p, this.cfg.net.inputBurstMax * 2);
    return true;
  }

  /** dt 秒だけ進める */
  step(dt) {
    if (this.result) return;
    this.tick += 1;
    this.time += dt;
    const judge = [[], []]; // このステップで判定するもの [{ t: ステップ, x, y }]
    for (const p of this.players) this.processInputs(p, dt, judge[p.slot]);
    updateBullets(this, dt);
    updateBoxes(this, dt);
    updateStars(this, dt);
    resolveCollisions(this); // 弾・爆発と箱
    this.recordHazards();
    const hits = this.judgeHits(judge);
    if (hits.length) this.finish(hits);
  }

  /**
   * たまった入力を処理する。処理した入力はそれぞれ「次のステップ」として被弾を判定する（judge に積む）。
   * 処理できるのは経ったステップの数まで（judged が今のステップに追いつくまで）。
   */
  processInputs(p, dt, judge) {
    const net = this.cfg.net;
    const T = this.tick;
    const x0 = p.x;
    const y0 = p.y;

    // 最初の入力が届いたステップを「その入力のステップ」とする。それより前は開始位置で判定
    if (!p.anchored && p.queue.length) {
      for (let t = p.judged + 1; t < T; t++) judge.push({ t, x: x0, y: y0 });
      p.judged = T - 1;
      p.anchored = true;
    }

    let allow = T - p.judged;
    // 入力が余り続けている（通信が前より速くなった）ときは、ときどき1つ多く処理して追いつく
    if (p.surplus >= net.catchUpTicks) {
      allow += 1;
      p.surplus = 0;
    }

    const spawned = [];
    let n = 0;
    while (p.queue.length && n < allow) {
      const inp = p.queue.shift();
      // 番号が飛んでいる（届かなかった入力がある）ときは、そのステップぶんも判定を進める（その場にいたものとする）。
      // 進めないと、判定の遅れがそのまま残ってしまう
      const gap = p.anchored && p.lastSeq ? Math.min(inp.q - p.lastSeq - 1, T - p.judged - 1) : 0;
      for (let g = 0; g < gap; g++) {
        p.judged += 1;
        judge.push({ t: p.judged, x: p.x, y: p.y });
      }
      const j = Math.min(T, p.judged + 1);
      p.judged = j;
      let idx = 0;
      sim.stepPlayer(this.cfg, p, inp, dt, (spec) => {
        spawned.push({ j, b: spawnBullet(this, p.slot, spec, inp.q * sim.KEY_STRIDE + idx) });
        idx += 1;
      });
      judge.push({ t: j, x: p.x, y: p.y });
      p.lastSeq = inp.q;
      p.lastSeqTime = this.time - (T - j) * dt;
      n += 1;
    }
    // 遅れて届いた入力で出た弾は、そのステップから飛んでいたことにして先へ進めておく（ブラウザの予測とそろえる）
    for (const s of spawned) for (let k = 0; k < T - s.j; k++) advanceBullet(this, s.b, dt);

    if (n > 0) {
      // 移動の速さは「処理した入力1つあたり」で出す（まとめて処理したステップで速く見えないように）
      p.vx = (p.x - x0) / (n * dt);
      p.vy = (p.y - y0) / (n * dt);
    }

    // 入力が長く届かない（通信が止まった・タブを隠した）ときは、待たずにその場にいたものとして判定する
    const limit = T - net.inputBurstMax;
    if (p.judged < limit) {
      for (let t = p.judged + 1; t <= limit; t++) judge.push({ t, x: p.x, y: p.y });
      p.judged = limit;
      p.vx = 0;
      p.vy = 0;
    }

    // 判定の遅れがずっと2ステップ以上ある（一度止まったあと、入力がいつも遅れて届く）ときは、
    // 1ステップぶん判定を先へ進めて遅れを縮める（その1ステップはその場にいたものとして判定）
    p.minBacklog = Math.min(p.minBacklog, T - p.judged);
    if (++p.backlogTicks >= net.backlogShrinkTicks) {
      if (p.anchored && p.minBacklog >= 2 && !p.queue.length) {
        p.judged += 1;
        judge.push({ t: p.judged, x: p.x, y: p.y });
      }
      p.minBacklog = Infinity;
      p.backlogTicks = 0;
    }

    p.surplus = p.queue.length ? p.surplus + 1 : 0;
    // 処理しきれない入力（ブラウザが速すぎるなど）は捨てて、遅れが積み重ならないようにする
    this.trimQueue(p, net.inputQueueKeep);
  }

  /** 入力を keep 個まで減らす。捨てた入力の動きは無かったことにし、ボタンは次の入力へ引きつぐ */
  trimQueue(p, keep) {
    while (p.queue.length > keep) {
      const old = p.queue.shift();
      if (p.queue.length) p.queue[0].a |= old.a;
      p.lastSeq = old.q;
      p.lastSeqTime = this.time;
    }
  }

  /** このステップの弾と爆発の位置を記録する（遅れて届いた入力の被弾判定に使う） */
  recordHazards() {
    this.history.set(this.tick, {
      bu: this.bullets.map((b) => [b.id, b.x, b.y, b.r, b.owner, b.kind]),
      ex: this.explosions.map((e) => [e.id, e.x, e.y, e.r, e.owner]),
    });
    const keep = this.cfg.net.inputBurstMax + 2;
    this.history.delete(this.tick - keep);
    for (const p of this.players) p.posHistory.delete(this.tick - keep);
  }

  /**
   * 被弾の判定。それぞれのプレイヤーの位置を、そのステップの相手の弾・爆発と比べる。
   * いちばん早いステップで当たった人を負けにする（同じステップで2人とも当たったら引き分け）。
   */
  judgeHits(judge) {
    const pr = this.cfg.player.radius;
    const hits = [];
    for (const slot of [0, 1]) {
      const p = this.players[slot];
      for (const { t, x, y } of judge[slot]) {
        p.posHistory.set(t, [x, y]);
        const hz = this.history.get(t);
        if (!hz) continue;
        const foe = 1 - slot;
        const hit =
          hz.bu.some(([, bx, by, br, owner]) => owner === foe && circleHit(bx, by, br, x, y, pr)) ||
          hz.ex.some(([, ex, ey, er, owner]) => owner === foe && circleHit(ex, ey, er, x, y, pr));
        if (hit) {
          hits.push({ slot, x, y, t });
          break;
        }
      }
    }
    if (!hits.length) return hits;
    const first = Math.min(...hits.map((h) => h.t));
    return hits.filter((h) => h.t === first);
  }

  /** 決着。同じステップで2人とも当たったら引き分け。当たった瞬間の絵（frame）もつける */
  finish(hits) {
    const winner = hits.length >= 2 ? -1 : 1 - hits[0].slot;
    const t = hits[0].t;
    const hz = this.history.get(t);
    const r1 = (v) => Math.round(v * 10) / 10;
    const frame = {
      p: this.players.map((p) => (p.posHistory.get(t) || [p.x, p.y]).map(r1)),
      bu: hz.bu.map(([id, x, y, r, owner, kind]) => [id, r1(x), r1(y), r, owner, kind]),
      ex: hz.ex.map(([id, x, y, r, owner]) => [id, r1(x), r1(y), r, owner]),
    };
    this.result = { winner, hits: hits.map(({ slot, x, y }) => ({ slot, x: r1(x), y: r1(y) })), frame };
  }
}

module.exports = { Match };
