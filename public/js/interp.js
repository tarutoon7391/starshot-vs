// スナップショットの補間。
// サーバー時刻を推定して「少し前（interpDelayMs）」の時刻の状態を、前後2つのスナップショットから計算する。

const lerp = (a, b, t) => a + (b - a) * t;

/** id つきの配列 [id, x, y, ...] を位置だけ補間する。前に無かったものはそのまま、後で消えたものは描かない */
function blendList(la, lb, t) {
  const prev = new Map();
  for (const e of la) prev.set(e[0], e);
  return lb.map((e) => {
    const o = prev.get(e[0]);
    if (!o) return e;
    const r = e.slice();
    r[1] = lerp(o[1], e[1], t);
    r[2] = lerp(o[2], e[2], t);
    return r;
  });
}

function blend(a, b, t) {
  return {
    t: lerp(a.t, b.t, t),
    ph: b.ph,
    p: b.p.map((pb, i) => {
      const pa = a.p[i];
      return pa ? { ...pb, x: lerp(pa.x, pb.x, t), y: lerp(pa.y, pb.y, t) } : pb;
    }),
    bu: blendList(a.bu, b.bu, t),
    bx: blendList(a.bx, b.bx, t),
    st: blendList(a.st, b.st, t),
    ex: b.ex,
  };
}

export class SnapshotBuffer {
  constructor(delayMs) {
    this.delay = delayMs;
    this.clear();
  }

  clear() {
    this.snaps = [];
    this.offset = null; // サーバー時刻 − 自分の時刻 の推定値
  }

  push(snap) {
    // 一番早く届いたもの（遅れが小さいもの）を基準にして、ゆっくり追いかける
    const sample = snap.t - performance.now();
    if (this.offset === null || sample > this.offset) this.offset = sample;
    else this.offset += (sample - this.offset) * 0.02;

    const last = this.snaps[this.snaps.length - 1];
    if (last && snap.t <= last.t) {
      if (snap.t === last.t) this.snaps[this.snaps.length - 1] = snap; // 同じ時刻なら新しいほうで上書き
      return;
    }
    this.snaps.push(snap);
    while (this.snaps.length > 2 && this.snaps[1].t < snap.t - 1000) this.snaps.shift(); // 1秒より前は捨てる
  }

  /** 最新のスナップショット（HUD の表示用） */
  latest() {
    return this.snaps[this.snaps.length - 1] || null;
  }

  /** now（performance.now）の時点で描くべき状態 */
  sample(now) {
    const n = this.snaps.length;
    if (!n) return null;
    const rt = now + this.offset - this.delay;
    if (rt <= this.snaps[0].t) return this.snaps[0];
    if (rt >= this.snaps[n - 1].t) return this.snaps[n - 1];
    let i = n - 2;
    while (i > 0 && this.snaps[i].t > rt) i--;
    const a = this.snaps[i];
    const b = this.snaps[i + 1];
    return blend(a, b, (rt - a.t) / (b.t - a.t));
  }
}
