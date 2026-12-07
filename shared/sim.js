/*
 * サーバーとブラウザの両方で使う計算：自機の1ステップ（入力1つぶん）・スキルで出る弾・弾の動き。
 *
 * 同じ入力からサーバーとブラウザで同じ結果になるので、ブラウザは自機と自分の弾を
 * サーバーの返事を待たずに先に動かせる（予測）。ずれたときはサーバーの値に合わせ直す。
 *
 * Node では require('../shared/sim')、ブラウザでは <script src="/shared/sim.js"> で読み、
 * window.StarShotSim として使う。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StarShotSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 入力の「ボタン」ビット（1ステップの入力に a として入れる） */
  const ACT = { SHOT: 1, SKILL1: 2, SKILL2: 4, SKILL3: 8, ALL: 15 };

  /** 1ステップで出る弾の最大数（弾のキー＝入力番号×KEY_STRIDE＋その中の何発目か） */
  const KEY_STRIDE = 8;

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  // ---------- 自機 ----------

  /**
   * 自機を作る。スロット0はサーバー座標の下側（上へ撃つ）、スロット1は上側（下へ撃つ）。
   * pt は「このプレイヤーの入力を処理した合計時間」。クールダウンやブーストはこの時計で測るので、
   * サーバーとブラウザで同じ入力を同じ順に処理すれば、同じタイミングになる。
   */
  function createPlayer(cfg, slot, char) {
    const { width, height } = cfg.field;
    return {
      slot,
      char,
      x: width / 2,
      y: slot === 0 ? height - cfg.player.startOffsetY : cfg.player.startOffsetY,
      facing: slot === 0 ? -1 : 1, // 弾が進む y の向き
      mx: 0, // 移動の向き（サーバー座標・長さ1以下）
      my: 0,
      stars: 0,
      pt: 0,
      shotReadyAt: 0,
      skillReadyAt: [0, 0, 0],
      burst: [], // 3連射の残り [{ at, speed, radius }]
      boostUntil: 0,
      boostMul: 1,
      autoFireAt: 0,
      autoFireEvery: 0,
    };
  }

  /** 自機が動ける範囲（自陣の中だけ。中央の帯には入れない） */
  function playerBounds(cfg, slot) {
    const { width, height, centerGap } = cfg.field;
    const r = cfg.player.radius;
    const mid = height / 2;
    return slot === 0
      ? { minX: r, maxX: width - r, minY: mid + centerGap, maxY: height - r }
      : { minX: r, maxX: width - r, minY: r, maxY: mid - centerGap };
  }

  /**
   * 入力（その人の画面での向き。右が+x、上＝相手のほうが-y）を長さ1以下にして、サーバー座標の向きに直す。
   * 上側プレイヤーは画面が上下反転しているので y の符号を逆にする。
   */
  function inputToWorld(slot, mx, my) {
    let x = clamp(mx, -1, 1);
    let y = clamp(my, -1, 1);
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y: slot === 0 ? y : -y };
  }

  function canSkill(cfg, p, n) {
    return p.stars >= cfg.skills.unlockStars[n - 1] && p.pt >= p.skillReadyAt[n - 1];
  }

  // ---------- 弾の形（spec） ----------

  function muzzle(cfg, p, r) {
    return { x: p.x, y: p.y + p.facing * (cfg.player.radius + r) };
  }

  function straight(cfg, p, kind, speed, r, extra) {
    const m = muzzle(cfg, p, r);
    return Object.assign({ kind, x: m.x, y: m.y, vx: 0, vy: p.facing * speed, r, ax: 0 }, extra);
  }

  /** カーブ弾。最初は side の反対へふくらみ、だんだん side 側へ曲がる */
  function curve(cfg, p, d, side) {
    const m = muzzle(cfg, p, d.radius);
    return { kind: 'curve', x: m.x, y: m.y, vx: -side * d.sideSpeed, vy: p.facing * d.speed, r: d.radius, ax: side * d.sideAccel };
  }

  /** カーブ弾の曲がる向き：左右に動いていればその向き、止まっていれば画面の中央のほう */
  function curveSide(cfg, p) {
    if (p.mx > 0.2) return 1;
    if (p.mx < -0.2) return -1;
    return p.x <= cfg.field.width / 2 ? 1 : -1;
  }

  // キャラID → [スキル1, スキル2, スキル3]。弾を出すときは emit(spec) を呼ぶ
  const SKILLS = {
    curve: [
      (cfg, p, d, emit) => emit(curve(cfg, p, d, curveSide(cfg, p))),
      (cfg, p, d, emit) => {
        emit(curve(cfg, p, d, -1));
        emit(curve(cfg, p, d, 1));
      },
      (cfg, p, d, emit) =>
        emit(straight(cfg, p, 'homing', d.speed, d.radius, { homing: true, speed: d.speed, turnRate: d.turnRate, life: d.life })),
    ],
    heavy: [
      (cfg, p, d, emit) => emit(straight(cfg, p, 'big', d.speed, d.radius)),
      (cfg, p, d, emit) =>
        emit(
          straight(cfg, p, 'bomb', d.speed, d.radius, {
            fuseDistance: d.fuseDistance,
            blastRadius: d.blastRadius,
            blastTime: d.blastTime,
          }),
        ),
      (cfg, p, d, emit) => emit(straight(cfg, p, 'giant', d.speed, d.radius, { pierceBoxes: !!d.pierceBoxes })),
    ],
    speed: [
      (cfg, p, d, emit) => emit(straight(cfg, p, 'fast', d.speed, d.radius)),
      (cfg, p, d) => {
        for (let i = 0; i < d.count; i++) p.burst.push({ at: p.pt + i * d.interval, speed: d.speed, radius: d.radius });
      },
      (cfg, p, d) => {
        p.boostUntil = p.pt + d.duration;
        p.boostMul = d.speedMul;
        p.autoFireEvery = d.fireInterval;
        p.autoFireAt = p.pt;
      },
    ],
  };

  // ---------- 1ステップ ----------

  /**
   * 入力1つぶん（dt 秒）進める。
   * 順番：向きを決める → ショット → スキル1〜3 → 移動 → 時計を進める → 3連射の続き → ブースト中の自動連射
   * @param inp  { mx, my, a }  a は ACT のビット
   * @param emit (spec) => void 弾が出るときに呼ぶ。null なら弾は作らない（予測のやり直し用）
   */
  function stepPlayer(cfg, p, inp, dt, emit) {
    const out = emit || function () {};
    const v = inputToWorld(p.slot, inp.mx, inp.my);
    p.mx = v.x;
    p.my = v.y;

    if (inp.a & ACT.SHOT && p.pt >= p.shotReadyAt) {
      p.shotReadyAt = p.pt + cfg.shot.cooldown;
      out(straight(cfg, p, 'normal', cfg.shot.speed, cfg.shot.radius));
    }
    for (let n = 1; n <= 3; n++) {
      if (!(inp.a & (ACT.SHOT << n)) || !canSkill(cfg, p, n)) continue;
      const def = cfg.characters[p.char].skills[n - 1];
      p.skillReadyAt[n - 1] = p.pt + def.cooldown;
      SKILLS[p.char][n - 1](cfg, p, def, out);
    }

    const speed = cfg.player.speed * (p.pt < p.boostUntil ? p.boostMul : 1);
    const b = playerBounds(cfg, p.slot);
    p.x = clamp(p.x + p.mx * speed * dt, b.minX, b.maxX);
    p.y = clamp(p.y + p.my * speed * dt, b.minY, b.maxY);
    p.pt += dt;

    while (p.burst.length && p.burst[0].at <= p.pt) {
      const s = p.burst.shift();
      out(straight(cfg, p, 'rapid', s.speed, s.radius));
    }
    if (p.pt < p.boostUntil && p.pt >= p.autoFireAt) {
      out(straight(cfg, p, 'normal', cfg.shot.speed, cfg.shot.radius));
      p.autoFireAt = p.pt + p.autoFireEvery;
    }
  }

  // ---------- 弾の動き ----------

  /** spec から動かせる弾を作る */
  function makeBullet(spec) {
    return Object.assign({ ax: 0, age: 0, traveled: 0 }, spec);
  }

  /** 弾を dt 秒動かす。target はホーミング弾が追いかける位置 */
  function moveBullet(b, dt, target) {
    b.age += dt;
    if (b.homing && target) {
      const cur = Math.atan2(b.vy, b.vx);
      const want = Math.atan2(target.y - b.y, target.x - b.x);
      const maxTurn = b.turnRate * dt;
      const a = cur + clamp(wrapAngle(want - cur), -maxTurn, maxTurn);
      b.vx = Math.cos(a) * b.speed;
      b.vy = Math.sin(a) * b.speed;
    }
    if (b.ax) b.vx += b.ax * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.traveled += Math.hypot(b.vx, b.vy) * dt;
  }

  /** 弾が消えるか：'life'（寿命）/ 'fuse'（爆発する距離）/ 'out'（画面外）/ null（まだ飛ぶ） */
  function bulletEnd(cfg, b) {
    if (b.life && b.age >= b.life) return 'life';
    if (b.fuseDistance && b.traveled >= b.fuseDistance) return 'fuse';
    const { width, height } = cfg.field;
    if (b.x < -b.r || b.x > width + b.r || b.y < -b.r || b.y > height + b.r) return 'out';
    return null;
  }

  return {
    ACT,
    KEY_STRIDE,
    clamp,
    createPlayer,
    playerBounds,
    inputToWorld,
    canSkill,
    stepPlayer,
    makeBullet,
    moveBullet,
    bulletEnd,
  };
});
