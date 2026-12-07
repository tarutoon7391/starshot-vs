'use strict';
// 試合1回分の状態と、1ステップの進め方。
//
// 自機は「番号つきの入力」をブラウザから受け取り、届いた順に1つずつ処理する（shared/sim.js の stepPlayer）。
// ブラウザも同じ入力で自機を先に動かしているので、サーバーと同じ結果になる（ずれたらブラウザ側が合わせる）。
// 速さのズル防止：入力を処理できるのは平均して1ステップに1つまで（遅れて届いた分だけ少しまとめて処理できる）。

const sim = require('../../shared/sim');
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
    this.lastId = 0;
    this.players = [0, 1].map((slot) =>
      Object.assign(sim.createPlayer(cfg, slot, chars[slot]), {
        queue: [], // 届いたがまだ処理していない入力 [{ q, mx, my, a }]
        budget: 0, // いま処理してよい入力の数（1ステップごとに1増える）
        lastQueued: 0, // 受け取った最後の入力番号
        lastSeq: 0, // 処理した最後の入力番号（ブラウザへの返事）
        lastSeqTime: 0, // それを処理した時刻（試合の秒）
        vx: 0, // 直前の移動の速さ（相手の画面で先読みするのに使う）
        vy: 0,
        idleTicks: 0,
      }),
    );
    this.bullets = [];
    this.boxes = [];
    this.stars = [];
    this.explosions = [];
    this.boxTimer = cfg.box.firstDelay;
    this.result = null; // 決着したら { winner: 0 | 1 | -1(引き分け), hits: [{ slot, x, y }] }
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
    this.time += dt;
    for (const p of this.players) this.processInputs(p, dt);
    updateBullets(this, dt);
    updateBoxes(this, dt);
    updateStars(this, dt);
    const hits = resolveCollisions(this);
    if (hits.length) this.finish(hits);
  }

  /** たまった入力を処理する（1ステップに平均1つまで） */
  processInputs(p, dt) {
    const net = this.cfg.net;
    p.budget = Math.min(p.budget + 1, net.inputBurstMax);
    const spawned = [];
    const x0 = p.x;
    const y0 = p.y;
    let n = 0;
    while (p.queue.length && p.budget >= 1) {
      const inp = p.queue.shift();
      p.budget -= 1;
      let idx = 0;
      const step = n;
      sim.stepPlayer(this.cfg, p, inp, dt, (spec) => {
        spawned.push({ step, b: spawnBullet(this, p.slot, spec, inp.q * sim.KEY_STRIDE + idx) });
        idx += 1;
      });
      p.lastSeq = inp.q;
      p.lastSeqTime = this.time;
      n += 1;
    }
    // 遅れて届いた入力をまとめて処理したときは、先の入力で出た弾をそのぶん先へ進めておく（ブラウザの予測とそろえる）
    for (const s of spawned) for (let k = s.step + 1; k < n; k++) advanceBullet(this, s.b, dt);

    if (n > 0) {
      // 移動の速さは「処理した入力1つあたり」で出す（まとめて処理したステップで速く見えないように）
      p.vx = (p.x - x0) / (n * dt);
      p.vy = (p.y - y0) / (n * dt);
      p.idleTicks = 0;
    } else if (++p.idleTicks > net.inputBurstMax) {
      p.vx = 0; // しばらく入力が届いていない（通信が止まった・タブを隠した）＝止まっている
      p.vy = 0;
    }
    // ブラウザが速すぎる・大きく遅れたなどで処理しきれない入力は捨てて、遅れが積み重ならないようにする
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

  /** 決着。同じステップで2人とも当たったら引き分け */
  finish(hits) {
    const winner = hits.length >= 2 ? -1 : 1 - hits[0].slot;
    this.result = { winner, hits };
  }
}

module.exports = { Match };
