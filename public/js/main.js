// StarShot VS クライアントの入口：サーバーからの知らせに合わせて画面を切りかえる

import { Net } from './net.js';
import { Screens } from './screens.js';
import { GameView } from './game.js';
import { Input } from './input.js';

const $ = (sel) => document.querySelector(sel);

const net = new Net();
const screens = new Screens();

let cfg = null; // サーバーから届く設定（config/game.js）
let view = null;
let input = null;
let mySlot = 0; // 0＝サーバー座標の下側、1＝上側（画面ではどちらも下に表示）
let myChar = null; // 選んでいるキャラ
let password = '';
let phase = null; // 部屋の段階
let resultTimer = 0;

// ---------- 接続・設定 ----------
net.on('hello', ({ config }) => {
  if (cfg) return; // 再接続のときは作り直さない
  cfg = config;
  screens.applyConfig(cfg, pickChar);
  view = new GameView(cfg);
  input = new Input({
    onMove: (x, y) => net.sendInput(x, y),
    onShot: () => net.shot(),
    onSkill: (n) => net.skill(n),
    onModeChange: (mode) => {
      view.hud.setMode(mode);
      view.resize();
    },
  });
  view.hud.setMode(input.mode);
});

net.on('disconnect', () => {
  if (!phase) return;
  backToLobby('サーバーとの接続が切れました。もう一度入室してください');
});

net.on('state', (snap) => {
  if (view) view.pushState(snap);
});

// ---------- 部屋の段階が変わったとき ----------
net.on('room', (room) => {
  if (!cfg) return;
  mySlot = room.you;
  const prev = phase;
  phase = room.phase;

  switch (room.phase) {
    case 'waiting':
      stopGame();
      screens.setWaiting(password, room.notice === 'opponent_left' ? '相手が退出しました。次の相手を待っています' : '');
      screens.show('waiting');
      break;

    case 'select':
      stopGame();
      if (prev !== 'select') screens.resetSelect(myChar);
      screens.renderSelectStatus(room, mySlot, myChar);
      screens.show('select');
      break;

    case 'countdown':
      if (prev !== 'countdown') {
        stopGame();
        net.resetInput();
        view.start(mySlot, room.players[mySlot].char || myChar);
        input.setEnabled(true);
      }
      view.setCountdown(room.countdownMs);
      screens.show('game');
      break;

    case 'playing':
      screens.show('game');
      break;

    case 'result':
      input.setEnabled(false);
      if (prev !== 'result') {
        view.showHits(room.result.hits);
        screens.setResult(room.result, mySlot);
        clearTimeout(resultTimer);
        // 当たった瞬間が画面に出るのを少し待ってから結果を出す
        resultTimer = setTimeout(() => screens.showResult(), cfg.net.interpDelayMs + 600);
      }
      screens.setRematchStatus(room, mySlot);
      break;

    default:
      break;
  }
});

function stopGame() {
  clearTimeout(resultTimer);
  screens.hideResult();
  if (view) view.stop();
  if (input) input.setEnabled(false);
}

function backToLobby(message) {
  stopGame();
  phase = null;
  screens.lobbyMessage(message || '');
  screens.show('lobby');
}

// ---------- ロビー ----------
$('#join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('#password').value.trim();
  if (!pw) {
    screens.lobbyMessage('合言葉を入力してください');
    return;
  }
  if (!cfg) {
    screens.lobbyMessage('サーバーに接続しています。少し待ってからもう一度押してください');
    return;
  }
  const btn = $('#join-btn');
  btn.disabled = true;
  screens.lobbyMessage('');
  password = pw;
  const res = await net.join(pw);
  btn.disabled = false;
  if (!res || !res.ok) {
    screens.lobbyMessage((res && res.error) || '入室できませんでした');
    return;
  }
  $('#password').blur();
  // 画面は 'room' の知らせで切りかわる
});

// ---------- キャラ選択 ----------
function pickChar(id) {
  if ($('#char-cards').classList.contains('locked')) return;
  myChar = id;
  screens.markSelected(id);
  $('#confirm-btn').disabled = false;
}

$('#confirm-btn').addEventListener('click', () => {
  if (!myChar) return;
  net.confirm(myChar);
  $('#confirm-btn').disabled = true;
});

// ---------- 結果 ----------
$('#rematch-btn').addEventListener('click', () => {
  net.rematch();
  $('#rematch-btn').disabled = true;
});

// ---------- 退出 ----------
document.querySelectorAll('[data-action="leave"]').forEach((b) =>
  b.addEventListener('click', () => {
    net.leave();
    backToLobby('');
  }),
);
