// Canvas への描画。
// サーバー座標をそのまま使い、上側プレイヤー（スロット1）のときだけ上下反転して描く。
// これでどちらのプレイヤーにも「自分が下・相手が上」に見える。

const COLOR = {
  mine: '#6fe0ff', // 自分の弾・自分の印
  enemy: '#ff5c7a', // 相手の弾・相手の印
  star: '#ffd84d',
  box: 'rgba(155, 123, 255, 0.85)',
  boxEdge: '#e0d6ff',
  line: 'rgba(255, 255, 255, 0.3)',
  myHalf: 'rgba(111, 224, 255, 0.05)',
  lane: 'rgba(255, 255, 255, 0.025)',
  bomb: '#ffb13d',
};

/**
 * 自機を図形で描く（circle / square / triangle）。facing は弾が進む y の向き。
 * ring（印の色）を渡したとき（試合中）は、当たり判定の円（半径 r）を半透明の円と輪で見せ、図形はその中に収める。
 * 弾がこの輪に触れたら当たり。ring が無いとき（キャラ選択のアイコン）は図形を大きく描く。
 */
export function drawShip(ctx, shape, x, y, r, facing, fill, ring) {
  ctx.save();
  ctx.translate(x, y);
  if (ring) {
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  const k = ring ? 0.72 : 1; // 当たり判定の円の中に収める
  ctx.fillStyle = fill;
  ctx.beginPath();
  if (shape === 'square') {
    const s = r * 0.92 * k;
    ctx.rect(-s, -s, s * 2, s * 2);
  } else if (shape === 'triangle') {
    const t = ring ? 0.7 : 1; // 三角は角が外へ出やすいので、さらに小さめ（角が円の内側に入る大きさ）
    ctx.moveTo(0, facing * r * 1.3 * t);
    ctx.lineTo(r * 1.1 * t, -facing * r * 0.85 * t);
    ctx.lineTo(-r * 1.1 * t, -facing * r * 0.85 * t);
    ctx.closePath();
  } else {
    ctx.arc(0, 0, r * k, 0, Math.PI * 2);
  }
  ctx.fill();
  // 砲口（向きがわかるように）
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.beginPath();
  ctx.arc(0, facing * r * 0.45 * k, r * 0.24 * k, 0, Math.PI * 2);
  ctx.fill();
  if (ring) {
    // 当たり判定の円のふち（線の外側がちょうど半径 r）
    ctx.strokeStyle = ring;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function starPath(ctx, x, y, r, rot) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 ? r * 0.45 : r;
    const a = rot + (i * Math.PI) / 5 - Math.PI / 2;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

/** 背景の星（飾り。ゲームには関係ない） */
function makeBackgroundStars(w, h) {
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  return Array.from({ length: 70 }, () => ({
    x: rnd() * w,
    y: rnd() * h,
    s: 0.6 + rnd() * 1.4,
    a: 0.25 + rnd() * 0.5,
    tw: 0.5 + rnd() * 2,
    ph: rnd() * 6.28,
  }));
}

export class Renderer {
  constructor(canvas, cfg) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cfg = cfg;
    this.scale = 1;
    this.dpr = 1;
    this.bg = makeBackgroundStars(cfg.field.width, cfg.field.height);
  }

  /** 画面上の大きさ（CSS px）を決める */
  resize(cssW, cssH) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.scale = cssW / this.cfg.field.width;
  }

  /**
   * @param state 描く状態（public/js/world.js が作る。まだ無ければ null）
   * @param view  { mySlot, now, hits, hitAt }
   */
  draw(state, view) {
    const { ctx, cfg } = this;
    const W = cfg.field.width;
    const H = cfg.field.height;
    const k = this.scale * this.dpr;
    const my = view.mySlot;
    const flip = my === 1;

    // 背景（画面の座標）
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const g = ctx.createLinearGradient(0, 0, 0, this.canvas.height);
    g.addColorStop(0, '#0b0f28');
    g.addColorStop(1, '#070b1c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.fillStyle = '#fff';
    for (const s of this.bg) {
      ctx.globalAlpha = s.a * (0.6 + 0.4 * Math.sin((view.now / 1000) * s.tw + s.ph));
      ctx.fillRect(s.x, s.y, s.s, s.s);
    }
    ctx.globalAlpha = 1;

    // ここからサーバー座標（スロット1は上下反転）
    ctx.setTransform(k, 0, 0, flip ? -k : k, 0, flip ? H * k : 0);

    // 自陣・箱の流れる帯・中央線
    ctx.fillStyle = COLOR.myHalf;
    if (my === 0) ctx.fillRect(0, H / 2, W, H / 2);
    else ctx.fillRect(0, 0, W, H / 2);
    const gap = cfg.field.centerGap;
    ctx.fillStyle = COLOR.lane;
    ctx.fillRect(0, H / 2 - gap, W, gap * 2);
    ctx.strokeStyle = COLOR.line;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!state) return;

    this.drawStars(state.st, my, view.now);
    this.drawBoxes(state.bx);
    this.drawExplosions(state.ex, my);
    this.drawBullets(state.bu, my);
    this.drawPlayers(state.p, my, view.now);
    if (view.hits && view.now >= view.hitAt) this.drawHits(view.hits, view.now - view.hitAt);
  }

  drawStars(list, my, now) {
    const { ctx } = this;
    const r = this.cfg.star.radius;
    for (const [id, x, y, owner] of list) {
      ctx.globalAlpha = owner === my ? 1 : 0.5;
      ctx.fillStyle = 'rgba(255, 216, 77, 0.25)';
      circle(ctx, x, y, r * 1.5);
      ctx.fill();
      ctx.fillStyle = COLOR.star;
      starPath(ctx, x, y, r, now / 500 + id);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawBoxes(list) {
    const { ctx } = this;
    for (const [, x, y, size] of list) {
      const h = size / 2;
      ctx.fillStyle = COLOR.box;
      ctx.fillRect(x - h, y - h, size, size);
      ctx.strokeStyle = COLOR.boxEdge;
      ctx.lineWidth = 2;
      ctx.strokeRect(x - h + 1, y - h + 1, size - 2, size - 2);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - h + 4, y - h + 4);
      ctx.lineTo(x + h - 4, y + h - 4);
      ctx.moveTo(x + h - 4, y - h + 4);
      ctx.lineTo(x - h + 4, y + h - 4);
      ctx.stroke();
    }
  }

  drawExplosions(list, my) {
    const { ctx } = this;
    for (const [, x, y, r, owner] of list) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255, 240, 180, 0.95)');
      g.addColorStop(0.5, 'rgba(255, 150, 60, 0.6)');
      g.addColorStop(1, 'rgba(255, 80, 40, 0)');
      ctx.fillStyle = g;
      circle(ctx, x, y, r);
      ctx.fill();
      ctx.strokeStyle = owner === my ? COLOR.mine : COLOR.enemy;
      ctx.lineWidth = 1.5;
      circle(ctx, x, y, r);
      ctx.stroke();
    }
  }

  drawBullets(list, my) {
    const { ctx } = this;
    for (const [, x, y, r, owner, kind] of list) {
      const col = owner === my ? COLOR.mine : COLOR.enemy;
      if (kind === 'giant') {
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = col;
        circle(ctx, x, y, r);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        circle(ctx, x, y, r - 1.5);
        ctx.stroke();
        continue;
      }
      // 外側のぼかし → 本体 → 中心の白
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = col;
      circle(ctx, x, y, r * 1.9);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = kind === 'bomb' ? COLOR.bomb : col;
      circle(ctx, x, y, r);
      ctx.fill();
      if (kind === 'homing' || kind === 'bomb') {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.2;
        circle(ctx, x, y, r + 3);
        ctx.stroke();
      }
      ctx.fillStyle = '#fff';
      circle(ctx, x, y, r * 0.45);
      ctx.fill();
    }
  }

  drawPlayers(list, my, now) {
    const { ctx, cfg } = this;
    const r = cfg.player.radius;
    list.forEach((p, i) => {
      const ch = cfg.characters[p.c];
      if (!ch) return;
      const facing = i === 0 ? -1 : 1;
      if (p.b) {
        // ブースト中のしるし
        ctx.strokeStyle = ch.color;
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 5]);
        ctx.lineDashOffset = -now / 30;
        circle(ctx, p.x, p.y, r + 11);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
      drawShip(ctx, ch.shape, p.x, p.y, r, facing, ch.color, i === my ? COLOR.mine : COLOR.enemy);
    });
  }

  /** 当たった場所に広がる輪 */
  drawHits(hits, elapsed) {
    const { ctx } = this;
    const t = Math.min(1, elapsed / 800);
    for (const h of hits) {
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = '#fff';
      circle(ctx, h.x, h.y, 10 + 20 * t);
      ctx.fill();
      ctx.strokeStyle = COLOR.star;
      ctx.lineWidth = 3;
      circle(ctx, h.x, h.y, 16 + 70 * t);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}
