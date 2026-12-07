'use strict';
// Socket.io のイベント受付。回数制限とエラー処理をしてから部屋管理（rooms.js）へ渡す

const { performance } = require('node:perf_hooks');
const { createRateLimiter } = require('./util/rateLimit');

/**
 * クライアント → サーバーのイベント
 *   join    { password }  … 合言葉で入室（返事 { ok, slot } / { ok:false, error }）
 *   leave                 … 退出
 *   confirm { char }      … キャラ決定
 *   rematch               … もう一度
 *   in      [最初の番号, mx, my, a, ...] … 番号つきの入力（移動の向き＋ボタン。server/game/match.js 参照）
 *   pg                    … 遅れ（ping）を測る（返事 { t: サーバー時刻 }）
 * サーバー → クライアントのイベント
 *   hello { config }      … 接続直後に設定を送る
 *   room  { phase, you, players, countdownMs, result, notice }
 *   state スナップショット（server/game/snapshot.js 参照）
 */
function attachSocketHandlers(io, rooms, cfg) {
  io.on('connection', (socket) => {
    const allow = createRateLimiter(cfg.net.maxMessagesPerSec);
    socket.emit('hello', { config: cfg });

    const handle = (event, fn) => {
      socket.on(event, (...args) => {
        const ack = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        if (!allow()) {
          if (ack) ack({ ok: false, error: '送信が多すぎます。少し待ってからやり直してください' });
          return;
        }
        try {
          const res = fn(args[0]);
          if (ack) ack(res || { ok: true });
        } catch (err) {
          console.error(`[${event}] 処理中にエラー:`, err);
          if (ack) ack({ ok: false, error: 'サーバーでエラーが起きました' });
        }
      });
    };

    const field = (d, key) => (d && typeof d === 'object' ? d[key] : undefined);
    handle('join', (d) => rooms.join(socket, field(d, 'password')));
    handle('leave', () => rooms.leave(socket));
    handle('confirm', (d) => rooms.confirm(socket, field(d, 'char')));
    handle('rematch', () => rooms.rematch(socket));
    handle('in', (d) => rooms.inputs(socket, d));
    handle('pg', () => ({ ok: true, t: Math.round(performance.now()) }));

    socket.on('disconnect', () => rooms.leave(socket));
  });
}

module.exports = { attachSocketHandlers };
