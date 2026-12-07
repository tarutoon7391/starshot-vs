'use strict';
// テスト用の小道具（このファイル自体にはテストはない）

const baseConfig = require('../config/game');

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

/** sec 秒ぶん進める（決着したらそこで止める） */
function run(match, sec) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n && !match.result; i++) match.step(DT);
}

module.exports = { makeConfig, NO_BOXES, DT, run };
