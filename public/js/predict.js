// 自機の予測（クライアント側予測）と、サーバーの返事での合わせ直し。
//
// 1. 入力は 1/60 秒ごとに番号をつけ、shared/sim.js で自機をすぐ動かしてからサーバーへ送る
// 2. サーバーは「どの番号まで処理したか（q）」と、その時点の自機の状態を返してくる
// 3. 返ってきた状態から、まだ処理されていない入力をやり直して、いまの予測を作り直す
// 4. ずれた分（corr）は一気に動かさず、少しずつ縮めて見た目をなめらかにする

const Sim = window.StarShotSim;
const round2 = (v) => Math.round(v * 100) / 100;

/** スナップショットの自機の状態から、shared/sim.js のプレイヤーを作る */
function fromServer(cfg, sp, slot) {
  return Object.assign(Sim.createPlayer(cfg, slot, sp.c), {
    x: sp.x,
    y: sp.y,
    mx: sp.mx,
    my: sp.my,
    stars: sp.s,
    pt: sp.pt,
    shotReadyAt: sp.sr,
    skillReadyAt: sp.kr.slice(),
    burst: sp.bq.map(([at, speed, radius]) => ({ at, speed, radius })),
    boostUntil: sp.bu,
    boostMul: sp.bm,
    autoFireAt: sp.af,
    autoFireEvery: sp.ae,
  });
}

export class Predictor {
  constructor(cfg) {
    this.cfg = cfg;
    this.dt = 1 / cfg.net.tickRate;
    this.reset();
  }

  reset() {
    this.active = false;
    this.slot = 0;
    this.me = null; // 予測している自機
    this.seq = 0; // 最後につけた入力番号
    this.pending = []; // サーバーがまだ処理していない入力 [{ q, mx, my, a }]
    this.times = new Map(); // 入力番号 → その入力を作った時刻
    this.bullets = new Map(); // key → 予測した自分の弾（サーバーから届くまでの間だけ使う）
    this.lead = null; // 「自分の入力がサーバーで判定されるステップの時刻 − 入力を作った時刻」の見積もり（ミリ秒）
    this.corr = { x: 0, y: 0 }; // 見た目だけのずれ（少しずつ0へ戻す）
    this.delta = { x: 0, y: 0 }; // 直前の1ステップで動いた量（ステップの間をなめらかに描くため）
    this.lastStepAt = 0; // 直前のステップの時刻
    this.fused = []; // 決められた距離を進んで爆発した自分の爆裂弾 [{ key, x, y }]（world.js が爆発を出す）
  }

  /** 試合開始。最新のスナップショットから自機をもらう */
  start(slot, snap) {
    this.reset();
    this.slot = slot;
    this.me = fromServer(this.cfg, snap.p[slot], slot);
    this.active = true;
  }

  stop() {
    this.active = false;
  }

  /**
   * 1ステップ進める。
   * @param inp    { mx, my, a }（自分の画面での向き・ボタンのビット）
   * @param time   このステップの時刻（performance.now 基準）
   * @param target 相手の位置（予測したホーミング弾が追う）
   * @returns サーバーへ送る入力 { q, mx, my, a }
   */
  step(inp, time, target) {
    this.seq += 1;
    const q = this.seq;
    const input = { q, mx: round2(inp.mx), my: round2(inp.my), a: inp.a };
    const bx = this.me.x;
    const by = this.me.y;
    let idx = 0;
    Sim.stepPlayer(this.cfg, this.me, input, this.dt, (spec) => {
      const b = Sim.makeBullet(spec);
      b.key = q * Sim.KEY_STRIDE + idx;
      this.bullets.set(b.key, b);
      idx += 1;
    });
    this.delta = { x: this.me.x - bx, y: this.me.y - by };
    this.lastStepAt = time;
    // 予測した弾も同じステップで動かす（サーバーと同じ順番：弾が出る → 動く）
    for (const [key, b] of this.bullets) {
      Sim.moveBullet(b, this.dt, target);
      const end = Sim.bulletEnd(this.cfg, b);
      if (end === 'fuse') this.fused.push({ key, x: b.x, y: b.y });
      if (end) this.bullets.delete(key);
    }
    this.pending.push(input);
    this.times.set(q, time);
    return input;
  }

  /** サーバーの状態が届いたら、そこから予測を作り直す */
  onSnapshot(snap) {
    if (!this.active) return;
    const sp = snap.p[this.slot];

    // 遅れの見積もり：入力 q を作った時刻と、サーバーがそれを処理した時刻の差
    const made = this.times.get(sp.q);
    if (made !== undefined) {
      const sample = sp.qt - made;
      // 入力は1つ＝1ステップとして判定されるので、通信がゆらいでもこの値はほぼ一定。変わるのはサーバーが遅れを縮めたときだけなので早めに追う
      this.lead = this.lead === null ? sample : this.lead + (sample - this.lead) * 0.3;
    }
    for (const q of this.times.keys()) {
      if (q < sp.q) this.times.delete(q);
      else break;
    }

    // 処理済みの入力を外し、残りをやり直す（弾はもう出してあるので作らない）
    while (this.pending.length && this.pending[0].q <= sp.q) this.pending.shift();
    const before = { x: this.me.x, y: this.me.y };
    const me = fromServer(this.cfg, sp, this.slot);
    for (const inp of this.pending) Sim.stepPlayer(this.cfg, me, inp, this.dt, null);
    this.me = me;

    // ずれは見た目の上で少しずつ直す（大きすぎるときは一気に）
    this.corr.x += before.x - me.x;
    this.corr.y += before.y - me.y;
    if (Math.hypot(this.corr.x, this.corr.y) > this.cfg.net.snapDistance) {
      this.corr.x = 0;
      this.corr.y = 0;
    }

    // サーバーが処理し終えた入力で出た弾は、予測の弾をやめてサーバーの弾を使う
    // （サーバーの弾が無ければ、受け付けられなかったか、もう消えている）
    for (const key of this.bullets.keys()) {
      if (Math.floor(key / Sim.KEY_STRIDE) <= sp.q) this.bullets.delete(key);
    }
  }

  /** 見た目のずれを時間とともに縮める */
  decay(frameMs) {
    const k = Math.exp(-frameMs / this.cfg.net.correctionMs);
    this.corr.x *= k;
    this.corr.y *= k;
  }

  /** ステップの間の何割まで進んだか（0〜1） */
  frac(now) {
    return Math.min(1, Math.max(0, (now - this.lastStepAt) / (this.dt * 1000)));
  }

  /** 描く位置（予測＋見た目のずれ＋ステップの間の進み） */
  display(now) {
    const f = this.frac(now);
    return { x: this.me.x + this.corr.x + this.delta.x * f, y: this.me.y + this.corr.y + this.delta.y * f };
  }
}
