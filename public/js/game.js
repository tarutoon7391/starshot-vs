// 試合画面：1/60 秒ごとに入力を作って自機を予測し、サーバーへ送る。毎フレーム「いま」の様子を描く

import { Renderer } from './render.js';
import { Hud } from './hud.js';
import { Predictor } from './predict.js';
import { WorldView } from './world.js';

const CATCH_UP_LIMIT_MS = 200; // これ以上止まっていたら（タブを隠したなど）、その間の入力は作らない

export class GameView {
  /**
   * @param cfg 設定
   * @param net 通信（public/js/net.js）
   */
  constructor(cfg, net) {
    this.cfg = cfg;
    this.net = net;
    this.input = null; // main.js が入れる（public/js/input.js）
    this.stage = document.getElementById('stage');
    this.canvas = document.getElementById('field');
    this.cdOverlay = document.getElementById('countdown');
    this.cdNum = document.getElementById('countdown-num');
    this.renderer = new Renderer(this.canvas, cfg);
    this.hud = new Hud(cfg);
    this.predictor = new Predictor(cfg);
    this.world = new WorldView(cfg);
    this.stepMs = 1000 / cfg.net.tickRate;
    this.running = false;
    this.playing = false;
    this.mySlot = 0;
    this.snap = null;
    this.recvAt = 0;
    this.actions = 0; // 次のステップで押すボタン
    this.simTime = 0;
    this.lastFrame = 0;
    this.lastState = null;
    this.frozen = null; // 決着したら、その瞬間の絵で止める
    this.countdownEnd = 0;
    this.cdLabel = null;
    this.hits = null;
    this.hitAt = 0;
    this.frame = this.frame.bind(this);
    window.addEventListener('resize', () => this.resize());
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.stage);
    // 調べるとき用（URL に ?debug をつけたときだけ）
    if (/[?&]debug\b/.test(location.search)) window.__ssView = this;
  }

  /** 試合の表示を始める（カウントダウンが始まったとき） */
  start(mySlot, myChar) {
    this.mySlot = mySlot;
    this.snap = null;
    this.frozen = null;
    this.lastState = null;
    this.hits = null;
    this.playing = false;
    this.actions = 0;
    this.predictor.reset();
    this.world.reset();
    this.hud.setChar(myChar);
    this.resize();
    if (!this.running) {
      this.running = true;
      this.lastFrame = performance.now();
      requestAnimationFrame(this.frame);
    }
  }

  /** 試合開始（自機の予測と入力の送信を始める） */
  beginPlay() {
    if (this.playing) return;
    this.playing = true;
    this.actions = 0;
    this.simTime = performance.now();
    if (this.snap) this.predictor.start(this.mySlot, this.snap);
  }

  /** 決着。サーバーで当たった瞬間の状態で絵を止めて、当たった場所を光らせる */
  endPlay(hits) {
    this.playing = false;
    this.predictor.stop();
    const now = performance.now();
    const exact = this.world.build({
      snap: this.snap,
      recvAt: this.recvAt,
      predictor: this.predictor,
      now,
      frameMs: 0,
      mySlot: this.mySlot,
      exact: true,
    });
    this.frozen = exact || this.lastState;
    this.hits = hits;
    this.hitAt = now;
  }

  stop() {
    this.running = false;
    this.playing = false;
    this.predictor.stop();
    this.countdownEnd = 0;
    this.cdLabel = null;
    this.cdOverlay.classList.remove('show');
  }

  pushState(snap) {
    this.snap = snap;
    this.recvAt = performance.now();
    if (this.playing && !this.predictor.active) this.predictor.start(this.mySlot, snap);
    this.predictor.onSnapshot(snap);
  }

  /** ショット・スキルのボタン（次のステップの入力に入れる） */
  queueAction(bit) {
    if (this.playing) this.actions |= bit;
  }

  setCountdown(ms) {
    this.countdownEnd = performance.now() + ms;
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
    const frameMs = Math.min(100, Math.max(0, now - this.lastFrame));
    this.lastFrame = now;

    if (this.playing && this.predictor.active) this.runSteps(now);
    this.predictor.decay(frameMs);

    const state =
      this.frozen ||
      this.world.build({ snap: this.snap, recvAt: this.recvAt, predictor: this.predictor, now, frameMs, mySlot: this.mySlot });
    this.lastState = state;
    this.renderer.draw(state, { mySlot: this.mySlot, now, hits: this.hits, hitAt: this.hitAt });
    this.hud.update(this.snap, this.predictor.active ? this.predictor.me : null, this.mySlot, this.net.rtt);
    this.updateCountdown(now);
    requestAnimationFrame(this.frame);
  }

  /** 前のフレームから経った時間ぶん、1/60 秒ずつ入力を作って予測を進め、まとめて送る */
  runSteps(now) {
    if (now - this.simTime > CATCH_UP_LIMIT_MS) this.simTime = now - this.stepMs;
    const batch = [];
    while (now - this.simTime >= this.stepMs) {
      this.simTime += this.stepMs;
      const v = this.input ? this.input.vector() : { x: 0, y: 0 };
      const a = this.actions;
      this.actions = 0;
      batch.push(this.predictor.step({ mx: v.x, my: v.y, a }, this.simTime, this.world.opp));
    }
    if (batch.length) this.net.sendInputs(batch);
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
