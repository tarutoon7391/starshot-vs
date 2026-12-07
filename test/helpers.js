'use strict';
// テスト用の小道具（このファイル自体にはテストはない）

const baseConfig = require('../config/game');
const { ACT } = require('../shared/sim');

/** patch の中身で上書きした設定のコピーを作る */
function makeConfig(patch = {}) {
  const merge = (target, src) => {
    for (const [k, v] of Object.entries(src)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) target[k] = merge(target[k] || {}, v);
      else target[k] = v;
    }
    return target;
  };
  return merge(structuredClone(baseConfig), patch);
}

/** 箱が出てこない設定（弾の動きだけを確かめたいとき用） */
const NO_BOXES = { box: { firstDelay: 1e9 } };

const DT = 1 / 60;

/**
 * ブラウザの代わりに、毎ステップ入力を1つずつ送りながら試合を進める道具。
 *   hold(slot, mx, my) … 押しっぱなしの移動
 *   press(slot, bits)  … 次のステップだけボタンを押す（ACT のビット）
 *   mute(slot, on)     … 入力を送らない（通信が止まったつもり）
 *   step() / run(sec)
 */
function driver(match) {
  const st = [0, 1].map(() => ({ mx: 0, my: 0, a: 0, q: 0, muted: false }));
  const d = {
    st,
    hold(slot, mx, my) {
      st[slot].mx = mx;
      st[slot].my = my;
      return d;
    },
    press(slot, bits) {
      st[slot].a |= bits;
      return d;
    },
    mute(slot, on = true) {
      st[slot].muted = on;
      return d;
    },
    /** 入力を1つ作る（送るかどうかは呼び出し側） */
    make(slot) {
      const s = st[slot];
      s.q += 1;
      const inp = { q: s.q, mx: s.mx, my: s.my, a: s.a };
      s.a = 0;
      return inp;
    },
    step() {
      for (const slot of [0, 1]) {
        if (st[slot].muted) continue;
        const inp = d.make(slot);
        match.pushInputs(slot, [inp.q, inp.mx, inp.my, inp.a]);
      }
      match.step(DT);
      return d;
    },
    run(sec) {
      const n = Math.round(sec / DT);
      for (let i = 0; i < n && !match.result; i++) d.step();
      return d;
    },
  };
  return d;
}

module.exports = { makeConfig, NO_BOXES, DT, driver, ACT };
