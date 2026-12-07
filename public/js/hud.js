// 上部の HUD（星の数・スキルのクールダウン）と、スマホ用ボタンの状態表示。
// 同じ内容を何度も書きかえないよう、前回の値を覚えておく。

export class Hud {
  constructor(cfg) {
    this.cfg = cfg;
    this.myStars = document.getElementById('hud-my-stars');
    this.opStars = document.getElementById('hud-op-stars');
    this.chips = [1, 2, 3].map((n) => document.querySelector(`.chip[data-skill="${n}"]`));
    this.buttons = [1, 2, 3].map((n) => document.querySelector(`.act.skill[data-skill="${n}"]`));
    this.shotBtn = document.getElementById('btn-shot');
    this.ping = document.getElementById('hud-ping');
    this.memo = new WeakMap();
    this.char = null;
  }

  /** 自分のキャラが決まったら、ボタンにスキル名を出す */
  setChar(charId) {
    this.char = charId;
    const ch = this.cfg.characters[charId];
    if (!ch) return;
    this.buttons.forEach((b, i) => {
      b.querySelector('.act-name').textContent = ch.skills[i].name;
    });
    this.chips.forEach((c, i) => {
      c.title = ch.skills[i].name;
    });
  }

  /** キー操作なら K/L/; 、タッチ操作なら 1/2/3 を出す */
  setMode(mode) {
    for (const c of this.chips) {
      const key = c.querySelector('.chip-key');
      key.textContent = mode === 'touch' ? key.dataset.touch : key.dataset.key;
    }
  }

  setText(el, text) {
    const m = this.memoOf(el);
    if (m.text !== text) {
      el.textContent = text;
      m.text = text;
    }
  }

  memoOf(el) {
    let m = this.memo.get(el);
    if (!m) {
      m = {};
      this.memo.set(el, m);
    }
    return m;
  }

  /** state: ready / cooling / locked、ratio: クールダウンの残り（0〜1） */
  apply(el, state, text, ratio) {
    const m = this.memoOf(el);
    if (m.state !== state) {
      el.classList.remove('ready', 'cooling', 'locked');
      el.classList.add(state);
      m.state = state;
    }
    const val = el.querySelector('.chip-val, .act-val');
    if (val) this.setText(val, text);
    const p = Math.round(ratio * 40) / 40;
    if (m.p !== p) {
      el.style.setProperty('--p', p);
      m.p = p;
    }
  }

  /**
   * @param snap   最新のスナップショット（星の数）
   * @param pred   予測している自機（クールダウンはこちらを使うので、押した瞬間に変わる）。無ければ snap の値
   * @param mySlot 自分のスロット
   * @param rtt    往復の遅れ（ミリ秒）
   */
  update(snap, pred, mySlot, rtt) {
    this.updatePing(rtt);
    if (!snap) return;
    const sp = snap.p[mySlot];
    const op = snap.p[1 - mySlot];
    if (!sp || !op) return;
    this.setText(this.myStars, `★${sp.s}`);
    this.setText(this.opStars, `★${op.s}`);

    const ch = this.cfg.characters[sp.c];
    if (!ch) return;
    const pt = pred ? pred.pt : sp.pt;
    const skillReadyAt = pred ? pred.skillReadyAt : sp.kr;
    const shotRemain = Math.max(0, (pred ? pred.shotReadyAt : sp.sr) - pt);
    for (let i = 0; i < 3; i++) {
      const need = this.cfg.skills.unlockStars[i];
      const remain = Math.max(0, skillReadyAt[i] - pt);
      let state = 'ready';
      let text = 'OK';
      let ratio = 0;
      if (sp.s < need) {
        state = 'locked'; // まだ使えない：必要な星の数を出す
        text = `★${need}`;
      } else if (remain > 0) {
        state = 'cooling';
        text = remain.toFixed(1);
        ratio = Math.min(1, remain / ch.skills[i].cooldown);
      }
      this.apply(this.chips[i], state, text, ratio);
      this.apply(this.buttons[i], state, state === 'ready' ? '' : text, ratio);
    }
    this.apply(this.shotBtn, shotRemain > 0 ? 'cooling' : 'ready', '', Math.min(1, shotRemain / this.cfg.shot.cooldown));
  }

  /** 遅れの表示（100ms 未満は緑、200ms 未満は黄、それ以上は赤） */
  updatePing(rtt) {
    const el = this.ping;
    if (!el) return;
    if (rtt === null || rtt === undefined) {
      this.setText(el, '');
      return;
    }
    const ms = Math.round(rtt);
    this.setText(el, `${ms}ms`);
    const level = ms < 100 ? 'good' : ms < 200 ? 'fair' : 'bad';
    const m = this.memoOf(el);
    if (m.level !== level) {
      el.classList.remove('good', 'fair', 'bad');
      el.classList.add(level);
      m.level = level;
    }
  }
}
