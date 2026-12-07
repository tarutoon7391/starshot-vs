// 入力（キーボードとタッチ）。最後に使ったほうへ自動で切りかえる。
// 移動は「自分の画面での向き」（右が+x、上が-y）でハンドラへ渡す。

const MOVE_KEYS = {
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};
const SHOT_KEYS = new Set(['Space', 'KeyJ']);
const SKILL_KEYS = { KeyK: 1, KeyL: 2, Semicolon: 3 };

const STICK_RADIUS = 52; // スティックを倒しきる距離（CSS px）
const DEAD_ZONE = 0.12; // これより小さい倒し方は0とみなす

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const isTextInput = (t) => t && t.closest && t.closest('input, textarea');

export class Input {
  /**
   * @param h.onMove (x, y) => void   移動の向き（長さ1以下）
   * @param h.onShot () => void
   * @param h.onSkill (n) => void      n は 1〜3
   * @param h.onModeChange ('key' | 'touch') => void
   */
  constructor(h) {
    this.h = h;
    this.enabled = false;
    this.keys = new Set(); // 押されている移動キー（無効中も覚えておく）
    this.stick = { id: null, x: 0, y: 0, ox: 0, oy: 0 };
    this.mode = null;
    this.zone = document.getElementById('stick-zone');
    this.base = document.getElementById('stick-base');
    this.knob = document.getElementById('stick-knob');

    this.setMode(window.matchMedia('(pointer: coarse)').matches ? 'touch' : 'key');
    this.bindKeyboard();
    this.bindStick();
    this.bindButtons();
    this.bindGuards();
  }

  /** 試合中（カウントダウン中を含む）だけ有効にする */
  setEnabled(on) {
    this.enabled = on;
    if (on) {
      // 決定ボタンなどにフォーカスが残っていると Space で押されてしまうので外す
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      this.emitMove();
    } else {
      this.releaseStick();
    }
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    document.body.classList.toggle('mode-touch', mode === 'touch');
    document.body.classList.toggle('mode-key', mode === 'key');
    if (this.h.onModeChange) this.h.onModeChange(mode);
  }

  /** キーとスティックを合わせた移動の向き */
  vector() {
    let x = 0;
    let y = 0;
    for (const code of this.keys) {
      x += MOVE_KEYS[code][0];
      y += MOVE_KEYS[code][1];
    }
    x = clamp(x, -1, 1) + this.stick.x;
    y = clamp(y, -1, 1) + this.stick.y;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  emitMove() {
    if (!this.enabled) return;
    const v = this.vector();
    this.h.onMove(v.x, v.y);
  }

  // ---------- キーボード ----------
  bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (isTextInput(e.target)) return;
      const code = e.code;
      if (MOVE_KEYS[code]) {
        e.preventDefault();
        if (!this.keys.has(code)) {
          this.keys.add(code);
          this.emitMove();
        }
        this.setMode('key');
        return;
      }
      if (!this.enabled) return;
      if (SHOT_KEYS.has(code)) {
        e.preventDefault();
        if (!e.repeat) this.h.onShot(); // 押しっぱなしでは連射しない
        this.setMode('key');
        return;
      }
      const n = SKILL_KEYS[code] || (e.key === ';' ? 3 : 0);
      if (n) {
        e.preventDefault();
        if (!e.repeat) this.h.onSkill(n);
        this.setMode('key');
      }
    });
    window.addEventListener('keyup', (e) => {
      if (MOVE_KEYS[e.code]) {
        this.keys.delete(e.code);
        this.emitMove();
      }
      if (this.enabled && SHOT_KEYS.has(e.code)) e.preventDefault();
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.releaseStick();
      this.emitMove();
    });
  }

  // ---------- 仮想スティック（左下） ----------
  bindStick() {
    const z = this.zone;
    z.addEventListener('pointerdown', (e) => {
      if (this.stick.id !== null) return;
      e.preventDefault();
      this.stick.id = e.pointerId;
      try {
        z.setPointerCapture(e.pointerId);
      } catch {
        /* 取れなくても動く */
      }
      this.stick.ox = e.clientX;
      this.stick.oy = e.clientY;
      // 触れた場所にスティックの土台を出す
      const r = z.getBoundingClientRect();
      const half = this.base.offsetWidth / 2;
      this.base.style.left = `${e.clientX - r.left - half}px`;
      this.base.style.top = `${e.clientY - r.top - half}px`;
      this.base.style.bottom = 'auto';
      this.base.classList.add('active');
      this.moveStick(e.clientX, e.clientY);
    });
    z.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stick.id) return;
      e.preventDefault();
      this.moveStick(e.clientX, e.clientY);
    });
    const end = (e) => {
      if (e.pointerId === this.stick.id) this.releaseStick();
    };
    z.addEventListener('pointerup', end);
    z.addEventListener('pointercancel', end);
    z.addEventListener('lostpointercapture', end);
  }

  moveStick(cx, cy) {
    let dx = (cx - this.stick.ox) / STICK_RADIUS;
    let dy = (cy - this.stick.oy) / STICK_RADIUS;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    this.knob.style.transform = `translate(${dx * STICK_RADIUS * 0.75}px, ${dy * STICK_RADIUS * 0.75}px)`;
    if (Math.hypot(dx, dy) < DEAD_ZONE) {
      dx = 0;
      dy = 0;
    }
    this.stick.x = dx;
    this.stick.y = dy;
    this.emitMove();
  }

  releaseStick() {
    this.stick.id = null;
    this.stick.x = 0;
    this.stick.y = 0;
    this.knob.style.transform = '';
    this.base.classList.remove('active');
    this.base.style.left = '';
    this.base.style.top = '';
    this.base.style.bottom = '';
    this.emitMove();
  }

  // ---------- ショット・スキルのボタン（右下） ----------
  bindButtons() {
    document.querySelectorAll('#action-buttons .act').forEach((el) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.classList.add('pressed');
        if (!this.enabled) return;
        if (el.id === 'btn-shot') this.h.onShot();
        else this.h.onSkill(Number(el.dataset.skill));
      });
      const up = () => el.classList.remove('pressed');
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
    });
  }

  // ---------- 切りかえ・スクロール/ズーム防止 ----------
  bindGuards() {
    // 指で触ったらタッチ操作へ（キーを押したらキー操作へ戻る）
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch' || e.pointerType === 'pen') this.setMode('touch');
      },
      true,
    );
    // スクロール・ピンチ・ダブルタップでの拡大・長押しメニューを止める
    document.addEventListener(
      'touchmove',
      (e) => {
        if (!isTextInput(e.target)) e.preventDefault();
      },
      { passive: false },
    );
    document.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length > 1 && !isTextInput(e.target)) e.preventDefault();
      },
      { passive: false },
    );
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) {
      document.addEventListener(t, (e) => e.preventDefault());
    }
    document.addEventListener('dblclick', (e) => e.preventDefault());
    document.addEventListener('contextmenu', (e) => {
      if (!isTextInput(e.target)) e.preventDefault();
    });
  }
}
