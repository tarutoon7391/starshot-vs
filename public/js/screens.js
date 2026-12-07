// 画面（ロビー・遊び方・相手待ち・キャラ選択・結果）の切りかえと中身の表示

import { drawShip } from './render.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export class Screens {
  constructor() {
    this.current = 'lobby';
    this.cfg = null;
    document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => this.show(b.dataset.goto)));
  }

  /** 画面を切りかえる（CSS でフェード） */
  show(name) {
    if (name === this.current) return;
    $(`#screen-${this.current}`).classList.remove('active');
    $(`#screen-${name}`).classList.add('active');
    this.current = name;
  }

  lobbyMessage(text) {
    $('#lobby-msg').textContent = text || '';
  }

  setWaiting(password, notice) {
    $('#waiting-room').textContent = password;
    $('#waiting-msg').textContent = notice || '';
  }

  /** 設定を受け取ったら、説明の数字とキャラのカードを用意する */
  applyConfig(cfg, onPick) {
    this.cfg = cfg;
    const set = (key, v) => document.querySelectorAll(`[data-cfg="${key}"]`).forEach((el) => (el.textContent = v));
    set('unlock2', cfg.skills.unlockStars[1]);
    set('unlock3', cfg.skills.unlockStars[2]);

    const wrap = $('#char-cards');
    wrap.innerHTML = '';
    for (const [id, ch] of Object.entries(cfg.characters)) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'card';
      card.dataset.char = id;
      card.style.setProperty('--c', ch.color);
      card.innerHTML =
        `<canvas width="96" height="96"></canvas>` +
        `<div class="card-title"><span class="card-label">${esc(ch.label)}</span>${esc(ch.name)}</div>` +
        `<ul class="card-skills">${ch.skills.map((s) => `<li>${esc(s.name)}</li>`).join('')}</ul>`;
      const ctx = card.querySelector('canvas').getContext('2d');
      ctx.scale(2, 2);
      drawShip(ctx, ch.shape, 24, 26, 14, -1, ch.color, null);
      card.addEventListener('click', () => onPick(id));
      wrap.appendChild(card);
    }
    this.renderDetail(null);
  }

  /** キャラ選択画面の初期化（再戦のときは前のキャラを選んだ状態にする） */
  resetSelect(charId) {
    $('#char-cards').classList.remove('locked');
    this.markSelected(charId);
  }

  markSelected(charId) {
    document.querySelectorAll('.card').forEach((c) => c.classList.toggle('selected', c.dataset.char === charId));
    this.renderDetail(charId);
  }

  renderDetail(charId) {
    const el = $('#char-detail');
    const cfg = this.cfg;
    if (!charId || !cfg) {
      el.innerHTML = '<p class="placeholder">キャラを選んでください</p>';
      return;
    }
    const ch = cfg.characters[charId];
    el.innerHTML =
      `<h3>${esc(ch.label)} ${esc(ch.name)}</h3>` +
      ch.skills
        .map((s, i) => {
          const need = cfg.skills.unlockStars[i];
          return (
            `<div class="skill-row"><span class="skill-no">S${i + 1}</span>` +
            `<div class="skill-head">${esc(s.name)}<small>CT ${s.cooldown}秒</small>` +
            `<small class="need">${need ? `★${need}で解放` : '最初から'}</small></div>` +
            `<div class="skill-desc">${esc(s.desc)}</div></div>`
          );
        })
        .join('');
  }

  /** 決定ボタンと「相手：〜」の表示 */
  renderSelectStatus(room, mySlot, myChar) {
    const me = room.players[mySlot];
    const op = room.players[1 - mySlot];
    const status = $('#select-status');
    let text;
    if (me.confirmed) text = op.confirmed ? 'まもなく開始…' : '決定しました。相手を待っています…';
    else text = op.confirmed ? '相手は決定しました。キャラを選んで「決定」' : '相手：選択中…';
    status.textContent = text;
    status.classList.toggle('ready', op.confirmed);
    $('#char-cards').classList.toggle('locked', me.confirmed);
    const btn = $('#confirm-btn');
    btn.disabled = me.confirmed || !myChar;
    btn.textContent = me.confirmed ? '決定済み' : '決定';
  }

  // ---------- 結果 ----------

  setResult(result, mySlot) {
    const panel = $('#result .result');
    const kind = result.winner === -1 ? 'draw' : result.winner === mySlot ? 'win' : 'lose';
    panel.classList.remove('win', 'lose', 'draw');
    panel.classList.add(kind);
    $('#result-title').textContent = { win: '勝ち！', lose: '負け…', draw: '引き分け' }[kind];
  }

  setRematchStatus(room, mySlot) {
    const me = room.players[mySlot];
    const op = room.players[1 - mySlot];
    let text = '';
    if (me.rematch) text = '相手を待っています…';
    else if (op.rematch) text = '相手はもう一度遊びたいようです';
    $('#result-sub').textContent = text;
    $('#rematch-btn').disabled = me.rematch;
  }

  showResult() {
    $('#result').classList.add('show');
  }

  hideResult() {
    $('#result').classList.remove('show');
  }
}
