// サーバーとの通信（Socket.io）と、遅れ（ping）の測定

export class Net {
  constructor() {
    // io は /socket.io/socket.io.min.js が用意するグローバル関数。
    // 最初から WebSocket でつなぐ（つながらない環境では自動でポーリングに切りかえる）
    this.socket = window.io({ transports: ['websocket', 'polling'], tryAllTransports: true, reconnectionDelayMax: 3000 });
    this.maxPerMessage = 12;
    this.rtt = null; // 往復の遅れ（ミリ秒）
    this.pingTimer = 0;
  }

  on(event, fn) {
    this.socket.on(event, fn);
  }

  /** 合言葉で入室。返事 { ok, slot } / { ok:false, error } を Promise で返す */
  join(password) {
    return new Promise((resolve) => {
      this.socket.timeout(6000).emit('join', { password }, (err, res) => {
        resolve(err ? { ok: false, error: 'サーバーに接続できませんでした。少し待ってからやり直してください' } : res);
      });
    });
  }

  leave() {
    this.socket.emit('leave');
  }

  confirm(char) {
    this.socket.emit('confirm', { char });
  }

  rematch() {
    this.socket.emit('rematch');
  }

  /** 番号つきの入力をまとめて送る。形：[最初の番号, mx, my, a, mx, my, a, ...] */
  sendInputs(list) {
    for (let i = 0; i < list.length; i += this.maxPerMessage) {
      const part = list.slice(i, i + this.maxPerMessage);
      const data = [part[0].q];
      for (const p of part) data.push(p.mx, p.my, p.a);
      this.socket.emit('in', data);
    }
  }

  /** 遅れを定期的に測る（画面の表示用） */
  startPing(intervalMs) {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.ping(), intervalMs);
    this.ping();
  }

  ping() {
    if (!this.socket.connected) return;
    const t0 = performance.now();
    this.socket.timeout(5000).emit('pg', (err) => {
      if (err) return;
      const rtt = performance.now() - t0;
      this.rtt = this.rtt === null ? rtt : this.rtt * 0.7 + rtt * 0.3;
    });
  }
}
