'use strict';
// ブラウザの自機予測（public/js/predict.js）とサーバー（server/game/match.js）が同じ結果になるかを、
// 通信の遅れをまねて確かめる

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const sim = require('../shared/sim');
const { Match } = require('../server/game/match');
const { buildSnapshot } = require('../server/game/snapshot');
const { createRng } = require('../server/game/rng');
const { makeConfig, NO_BOXES, DT, ACT } = require('./helpers');

globalThis.window = { StarShotSim: sim };
let Predictor;
test.before(async () => {
  ({ Predictor } = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'predict.js')).href));
});

const STEP_MS = DT * 1000;

/**
 * クライアント1人（スロット0）とサーバーを tick ずつ進める。
 * 入力は upDelay ステップ後にサーバーへ、状態は downDelay ステップ後にクライアントへ届く（2ステップに1回送る）。
 * stallUntil までは入力が届かず、そのあとまとめて届く（通信が詰まったつもり）。
 */
function simulate({ ticks, script, upDelay = 5, downDelay = 5, stallFrom = -1, stallUntil = -1, setup }) {
  const cfg = makeConfig(NO_BOXES);
  const match = new Match(cfg, ['speed', 'curve'], createRng(3));
  match.players[1].x = 20; // 自分の弾が当たって試合が終わらないように、相手を端へ
  if (setup) setup(match);
  const pred = new Predictor(cfg);
  pred.start(0, buildSnapshot(match, 'playing', 0));

  const upQueue = []; // [届くtick, data]
  const downQueue = []; // [届くtick, snap]
  const maxCorr = { v: 0 };
  const predictedAt = new Map(); // key → Map(tick → [x, y])
  const serverAt = new Map();

  for (let tick = 1; tick <= ticks; tick++) {
    // --- クライアント ---
    const inp = script(tick);
    const sent = pred.step(inp, tick * STEP_MS, match.players[1]);
    let arrive = tick + upDelay;
    if (tick >= stallFrom && tick < stallUntil) arrive = stallUntil + upDelay;
    upQueue.push([arrive, [sent.q, sent.mx, sent.my, sent.a]]);
    for (const [key, b] of pred.bullets) {
      if (!predictedAt.has(key)) predictedAt.set(key, new Map());
      predictedAt.get(key).set(tick, [b.x, b.y]);
    }

    // --- サーバー ---
    while (upQueue.length && upQueue[0][0] <= tick) match.pushInputs(0, upQueue.shift()[1]);
    match.step(DT);
    assert.equal(match.result, null, '試合が終わらないこと');
    for (const b of match.bullets) {
      if (!serverAt.has(b.key)) serverAt.set(b.key, new Map());
      serverAt.get(b.key).set(tick, [b.x, b.y]);
    }
    if (tick % 2 === 0) downQueue.push([tick + downDelay, buildSnapshot(match, 'playing', tick * STEP_MS)]);

    // --- 状態が届く ---
    while (downQueue.length && downQueue[0][0] <= tick) {
      pred.onSnapshot(downQueue.shift()[1]);
      maxCorr.v = Math.max(maxCorr.v, Math.hypot(pred.corr.x, pred.corr.y));
    }
    pred.decay(STEP_MS);
  }
  return { cfg, match, pred, maxCorr: maxCorr.v, predictedAt, serverAt };
}

/** 右へ動きながらブースト → ショット → 3連射 → 左上へ → 高速弾 */
function busyScript(tick) {
  let a = 0;
  if (tick === 10) a = ACT.SKILL3;
  if (tick === 20 || tick === 21) a = ACT.SHOT;
  if (tick === 40) a = ACT.SKILL2;
  if (tick === 90) a = ACT.SKILL1 | ACT.SHOT;
  const mx = tick < 60 ? 1 : -0.6;
  const my = tick < 60 ? 0 : -0.8;
  return { mx, my, a };
}

test('遅れがあっても、予測した自機はサーバーとずれない（スキル・ブースト・3連射つき）', () => {
  const { match, pred, maxCorr, predictedAt, serverAt } = simulate({
    ticks: 150,
    script: busyScript,
    setup: (m) => {
      m.players[0].stars = 4;
    },
  });
  assert.ok(maxCorr < 1e-6, `予測のずれ ${maxCorr}`);
  // 予測した弾は、サーバーでも同じ key で出ている（数も同じ。最後のまだ届いていない入力の弾は除く）
  const done = match.players[0].lastSeq;
  const pk = [...predictedAt.keys()].filter((k) => Math.floor(k / sim.KEY_STRIDE) <= done).sort((x, y) => x - y);
  const sk = [...serverAt.keys()].sort((x, y) => x - y);
  assert.deepEqual(pk, sk);
  assert.ok(pk.length >= 1 + 3 + 3 + 2, `弾の数 ${pk.length}`); // ショット・3連射・ブースト中の自動連射・高速弾など

  // 予測した弾の位置 = サーバーで upDelay ステップ後の位置（同じ入力を処理した時点どうし）
  let compared = 0;
  for (const [key, byTick] of predictedAt) {
    for (const [tick, [x, y]] of byTick) {
      const s = serverAt.get(key)?.get(tick + 5);
      if (!s) continue;
      assert.ok(Math.abs(s[0] - x) < 1e-6 && Math.abs(s[1] - y) < 1e-6, `key=${key} tick=${tick}`);
      compared += 1;
    }
  }
  assert.ok(compared > 50, `比べた回数 ${compared}`);
});

test('入力が詰まって届いても、予測はサーバーに追いついてなめらかに合う', () => {
  const { match, pred, maxCorr } = simulate({
    ticks: 140,
    script: (tick) => ({ mx: tick < 100 ? 1 : 0, my: tick < 100 ? -0.3 : 0, a: 0 }),
    stallFrom: 30,
    stallUntil: 55, // 25ステップぶん届かない → サーバーは一部の入力を捨てる
  });
  assert.ok(maxCorr > 1, `ずれが起きている ${maxCorr}`);
  // すべて届いて止まったあとは、サーバーと同じ位置にいて、見た目のずれも消えている
  assert.ok(Math.abs(pred.me.x - match.players[0].x) < 1e-6, `${pred.me.x} / ${match.players[0].x}`);
  assert.ok(Math.abs(pred.me.y - match.players[0].y) < 1e-6);
  assert.ok(Math.hypot(pred.corr.x, pred.corr.y) < 0.5, `見た目のずれ ${pred.corr.x}, ${pred.corr.y}`);
});

test('遅れの見積もり（lead）は、入力が届いて処理されるまでの時間になる', () => {
  const { pred } = simulate({ ticks: 120, script: () => ({ mx: 0, my: 0, a: 0 }), upDelay: 6, downDelay: 3 });
  // 入力を作ってからサーバーで処理されるまで 6 ステップ
  assert.ok(Math.abs(pred.lead - 6 * STEP_MS) < 1, `lead=${pred.lead}`);
});
