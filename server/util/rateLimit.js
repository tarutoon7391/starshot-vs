'use strict';
// 送信回数の制限（トークンバケット）。連打ツールなどで大量に送られても、上限を超えた分は捨てる

/**
 * @param perSec 1秒間に受け付ける回数
 * @returns 受け付けてよければ true を返す関数
 */
function createRateLimiter(perSec, now = () => Date.now()) {
  let tokens = perSec;
  let last = now();
  return function allow() {
    const t = now();
    tokens = Math.min(perSec, tokens + ((t - last) / 1000) * perSec);
    last = t;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

module.exports = { createRateLimiter };
