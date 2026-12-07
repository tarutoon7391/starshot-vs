// サーバーとの通信（Socket.io）。移動入力は変わったときだけ、最大で1秒に30回まで送る

const INPUT_INTERVAL_MS = 1000 / 30;

export class Net {
  constructor() {
    // io は /socket.io/socket.io.min.js が用意するグローバル関数
    this.socket = window.io({ reconnectionDelayMax: 3000 });
    this.pendingInput = null;
    this.lastInput = null;
    this.lastInputAt = 0;
    this.inputTimer = 0;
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

  shot() {
    this.socket.emit('shot');
  }

  skill(n) {
    this.socket.emit('skill', { n });
  }

  /** 移動入力（自分の画面での向き。上が -y）。送りすぎないよう間引く */
  sendInput(mx, my) {
    this.pendingInput = { mx: Math.round(mx * 100) / 100, my: Math.round(my * 100) / 100 };
    if (this.inputTimer) return;
    const wait = this.lastInputAt + INPUT_INTERVAL_MS - performance.now();
    if (wait > 0) {
      this.inputTimer = setTimeout(() => {
        this.inputTimer = 0;
        this.flushInput();
      }, wait);
    } else {
      this.flushInput();
    }
  }

  flushInput() {
    const v = this.pendingInput;
    if (!v) return;
    this.pendingInput = null;
    if (this.lastInput && v.mx === this.lastInput.mx && v.my === this.lastInput.my) return;
    this.socket.emit('input', v);
    this.lastInput = v;
    this.lastInputAt = performance.now();
  }

  /** 新しい試合の前に呼ぶ（同じ入力でも必ず1回は送り直すため） */
  resetInput() {
    this.lastInput = null;
  }
}
