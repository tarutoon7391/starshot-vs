'use strict';
// 自機（プレイヤー）の生成と移動

const { clamp } = require('./geometry');

/**
 * 自機を作る。
 * スロット0はサーバー座標の下側（上へ撃つ）、スロット1は上側（下へ撃つ）。
 * どちらのプレイヤーも、自分の画面では自分が下に表示される（クライアントで上下反転）。
 */
function createPlayer(cfg, slot, char) {
  const { width, height } = cfg.field;
  return {
    slot,
    char,
    x: width / 2,
    y: slot === 0 ? height - cfg.player.startOffsetY : cfg.player.startOffsetY,
    facing: slot === 0 ? -1 : 1, // 弾が進む y の向き
    mx: 0, // 移動入力（サーバー座標の向き・長さ1以下）
    my: 0,
    stars: 0, // 取った星の数
    shotReadyAt: 0, // 通常ショットが撃てるようになる時刻
    skillReadyAt: [0, 0, 0], // スキル1〜3が使えるようになる時刻
    burst: [], // 連射の予約（3連射用）
    boostUntil: 0, // ブーストが切れる時刻
    boostMul: 1,
    autoFireAt: 0, // ブースト中に次の自動連射をする時刻
    autoFireEvery: 0,
  };
}

/** 自機が動ける範囲（自陣の中だけ。中央線の近くには入れない） */
function playerBounds(cfg, slot) {
  const { width, height, centerGap } = cfg.field;
  const r = cfg.player.radius;
  const mid = height / 2;
  return slot === 0
    ? { minX: r, maxX: width - r, minY: mid + centerGap, maxY: height - r }
    : { minX: r, maxX: width - r, minY: r, maxY: mid - centerGap };
}

/** 入力に合わせて動かす。速さはサーバーが決めるので、入力の大きさで速くはならない */
function movePlayer(match, p, dt) {
  const cfg = match.cfg;
  const speed = cfg.player.speed * (match.time < p.boostUntil ? p.boostMul : 1);
  const b = playerBounds(cfg, p.slot);
  p.x = clamp(p.x + p.mx * speed * dt, b.minX, b.maxX);
  p.y = clamp(p.y + p.my * speed * dt, b.minY, b.maxY);
}

module.exports = { createPlayer, playerBounds, movePlayer };
