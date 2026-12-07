// 試合画面：スナップショットを受け取り、補間して毎フレーム描く。カウントダウン表示もここ

import { Renderer } from './render.js';
import { SnapshotBuffer } from './interp.js';
import { Hud } from './hud.js';

export class GameView {
  constructor(cfg) {
    this.cfg = cfg;
    this.stage = document.getElementById('stage');
    this.canvas = document.getElementById('field');
    this.cdOverlay = document.getElementById('countdown');
    this.cdNum = document.getElementById('countdown-num');
    this.renderer = new Renderer(this.canvas, cfg);
    this.buffer = new SnapshotBuffer(cfg.net.interpDelayMs);
    this.hud = new Hud(cfg);
    this.running = false;
    this.mySlot = 0;
    this.countdownEnd = 0;
    this.cdLabel = null;
    this.hits = null;
    this.hitAt = 0;
    this.frame = this.frame.bind(this);
    window.addEventListener('resize', () => this.resize());
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.stage);
  }

  /** 試合の表示を始める（カウントダウンが始まったとき） */
  start(mySlot, myChar) {
    this.mySlot = mySlot;
    this.buffer.clear();
    this.hits = null;
    this.hud.setChar(myChar);
    this.resize();
    if (!this.running) {
      this.running = true;
      requestAnimationFrame(this.frame);
    }
  }

  stop() {
    this.running = false;
    this.countdownEnd = 0;
    this.cdLabel = null;
    this.cdOverlay.classList.remove('show');
  }

  pushState(snap) {
    this.buffer.push(snap);
  }

  setCountdown(ms) {
    this.countdownEnd = performance.now() + ms;
  }

  /** 当たった場所の演出（補間の遅れぶんだけ後に出す） */
  showHits(hits) {
    this.hits = hits;
    this.hitAt = performance.now() + this.cfg.net.interpDelayMs;
  }

  /** 縦長のフィールドを画面に収める。タッチ操作のときは上に寄せ、下をボタン用に空ける */
  resize() {
    const { width: W, height: H } = this.cfg.field;
    const aw = this.stage.clientWidth;
    const ah = this.stage.clientHeight;
    if (!aw || !ah) return;
    const scale = Math.min(aw / W, ah / H);
    const cw = Math.floor(W * scale);
    const ch = Math.floor(H * scale);
    const touch = document.body.classList.contains('mode-touch');
    this.canvas.style.left = `${Math.floor((aw - cw) / 2)}px`;
    this.canvas.style.top = `${touch ? 0 : Math.floor((ah - ch) / 2)}px`;
    this.renderer.resize(cw, ch);
  }

  frame(now) {
    if (!this.running) return;
    this.renderer.draw(this.buffer.sample(now), { mySlot: this.mySlot, now, hits: this.hits, hitAt: this.hitAt });
    this.hud.update(this.buffer.latest(), this.mySlot);
    this.updateCountdown(now);
    requestAnimationFrame(this.frame);
  }

  updateCountdown(now) {
    const remain = this.countdownEnd - now;
    let label = null;
    if (this.countdownEnd && remain > 0) label = String(Math.ceil(remain / 1000));
    else if (this.countdownEnd && remain > -700) label = 'START!';
    if (label === this.cdLabel) return;
    this.cdLabel = label;
    if (!label) {
      this.cdOverlay.classList.remove('show');
      return;
    }
    this.cdNum.textContent = label;
    this.cdNum.classList.remove('pop');
    void this.cdNum.offsetWidth; // アニメーションをやり直す
    this.cdNum.classList.add('pop');
    this.cdOverlay.classList.add('show');
  }
}
