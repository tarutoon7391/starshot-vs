'use strict';
// 試合1回分の状態と、1ステップの進め方。
// 入力の受け付け（移動・ショット・スキル）はここでチェックするので、クライアントの言いなりにはならない。

const { clamp } = require('./geometry');
const { createPlayer, movePlayer } = require('./player');
const { fireNormal, updateBullets } = require('./bullets');
const { updateBoxes, updateStars } = require('./field');
const { useSkill, updateSkills } = require('./skills');
const { resolveCollisions } = require('./collision');

class Match {
  /**
   * @param cfg config/game.js の中身
   * @param chars [スロット0のキャラID, スロット1のキャラID]
   * @param rng 0以上1未満を返す乱数関数（テストでは種つきのものを渡す）
   */
  constructor(cfg, chars, rng = Math.random) {
    this.cfg = cfg;
    this.rng = rng;
    this.time = 0; // 試合開始からの秒数
    this.lastId = 0;
    this.players = [createPlayer(cfg, 0, chars[0]), createPlayer(cfg, 1, chars[1])];
    this.bullets = [];
    this.boxes = [];
    this.stars = [];
    this.explosions = [];
    this.boxTimer = cfg.box.firstDelay;
    this.result = null; // 決着したら { winner: 0 | 1 | -1(引き分け), hits: [{ slot, x, y }] }
  }

  nextId() {
    this.lastId += 1;
    return this.lastId;
  }

  /**
   * 移動入力。mx, my は「その人の画面での向き」（右が+x、上＝相手のほうが-y）で、長さ1以下。
   * 上側プレイヤー（スロット1）は画面が上下反転しているので、y の符号を逆にしてサーバー座標に直す。
   */
  setInput(slot, mx, my) {
    const p = this.players[slot];
    if (!p || !Number.isFinite(mx) || !Number.isFinite(my)) return false;
    let x = clamp(mx, -1, 1);
    let y = clamp(my, -1, 1);
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    p.mx = x;
    p.my = slot === 0 ? y : -y;
    return true;
  }

  /** 通常ショット。クールダウン中なら撃たない */
  requestShot(slot) {
    const p = this.players[slot];
    if (this.result || !p || this.time < p.shotReadyAt) return false;
    p.shotReadyAt = this.time + this.cfg.shot.cooldown;
    fireNormal(this, p);
    return true;
  }

  /** スキル（n は 1〜3）。星の数が足りない・クールダウン中なら使わない */
  requestSkill(slot, n) {
    const p = this.players[slot];
    if (this.result || !p || !Number.isInteger(n) || n < 1 || n > 3) return false;
    const i = n - 1;
    if (p.stars < this.cfg.skills.unlockStars[i]) return false;
    if (this.time < p.skillReadyAt[i]) return false;
    const def = this.cfg.characters[p.char].skills[i];
    p.skillReadyAt[i] = this.time + def.cooldown;
    useSkill(this, p, i, def);
    return true;
  }

  /** dt 秒だけ進める */
  step(dt) {
    if (this.result) return;
    this.time += dt;
    for (const p of this.players) {
      movePlayer(this, p, dt);
      updateSkills(this, p);
    }
    updateBullets(this, dt);
    updateBoxes(this, dt);
    updateStars(this, dt);
    const hits = resolveCollisions(this);
    if (hits.length) this.finish(hits);
  }

  /** 決着。同じステップで2人とも当たったら引き分け */
  finish(hits) {
    const winner = hits.length >= 2 ? -1 : 1 - hits[0].slot;
    this.result = { winner, hits };
  }
}

module.exports = { Match };
