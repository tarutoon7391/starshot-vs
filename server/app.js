'use strict';
// サーバー一式（Express の静的配信 + Socket.io + ゲームループ）を組み立てる。
// テストからも使えるように、listen はここではしない。

const path = require('node:path');
const http = require('node:http');
const express = require('express');
const { Server } = require('socket.io');
const defaultConfig = require('../config/game');
const { RoomManager } = require('./rooms');
const { attachSocketHandlers } = require('./socket');
const { startLoop } = require('./loop');

/**
 * @param opts.config 設定（省略時は config/game.js）
 * @param opts.rng    乱数関数（テスト用）
 */
function createGameServer(opts = {}) {
  const cfg = opts.config || defaultConfig;

  const app = express();
  app.disable('x-powered-by');
  app.get('/healthz', (req, res) => res.type('text').send('ok')); // Railway のヘルスチェック用
  app.use(express.static(path.join(__dirname, '..', 'public')));
  // サーバーとブラウザで共通の計算（自機の予測に使う）
  app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    maxHttpBufferSize: 1e4, // 1メッセージの上限（入力は小さいので十分）
    pingInterval: 10000,
    pingTimeout: 8000,
  });

  const rooms = new RoomManager(io, cfg, { rng: opts.rng });
  attachSocketHandlers(io, rooms, cfg);

  const stopLoop = startLoop({
    tickRate: cfg.net.tickRate,
    sendRate: cfg.net.sendRate,
    onTick: (dt) => rooms.tick(dt),
    onSend: () => rooms.broadcast(),
  });

  function close() {
    stopLoop();
    return new Promise((resolve) => io.close(() => resolve()));
  }

  return { app, httpServer, io, rooms, close };
}

module.exports = { createGameServer };
