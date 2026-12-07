'use strict';

/**
 * StarShot VS 調整用の値
 *
 * ゲームバランスを変えたいときは、基本的にこのファイルだけを直せばよい。
 * - 距離の単位は px（サーバー上の座標。実際の画面の大きさとは関係ない）
 * - 時間の単位は秒、速さの単位は px/秒
 * - このファイルの中身はそのままクライアントにも送られる（秘密の値は書かないこと）
 */
module.exports = {
  // ---- 通信・ループ ----
  net: {
    tickRate: 60, // サーバーが1秒間に計算する回数（ブラウザの先読みも同じ間隔で進める）
    sendRate: 30, // サーバーが1秒間に状態を送る回数（20〜30を想定）
    maxMessagesPerSec: 150, // 1人が1秒間に送れるメッセージ数の上限（超えた分は捨てる）
    maxInputsPerMessage: 12, // 1回のメッセージに入れられる入力の数
    inputBurstMax: 10, // 遅れてまとめて届いた入力を、1回の計算で最大何ステップぶん処理するか（これ以上は速さのズルになるので処理しない）
    inputQueueKeep: 8, // 処理を待てる入力の数（通信のゆらぎで早く届いた分。超えた古い入力は動きを捨てる。ボタンは次へ引きつぐ）
    catchUpTicks: 30, // 入力が余り続けたら、このステップ数ごとに1つ多く処理して追いつく（通信が速くなったとき用）
    backlogShrinkTicks: 15, // 判定の遅れがこのステップ数のあいだずっと2以上なら、1ステップ縮める（止まったあとに戻すため）
    predictConfirmMs: 600, // ブラウザが先に壊した箱がこの時間たってもサーバーで壊れていなければ、元に戻す（ミリ秒）
    extrapolateMaxMs: 500, // 弾・箱・星・爆発を「いま」の位置へ先読みして描く時間の上限（ミリ秒）。決まった動きなので長めでもずれない
    opponentExtrapolateMaxMs: 250, // 相手の自機を先読みする時間の上限（ミリ秒）。向きを変えると外れるので短め
    correctionMs: 80, // 自機の予測がずれたとき、なめらかに直すのにかける時間（ミリ秒）
    snapDistance: 60, // これ以上ずれたら、なめらかにせず一気に直す距離
    opponentSmoothMs: 60, // 相手の自機の表示をなめらかにする時間（ミリ秒）
    opponentSnapDistance: 150, // 相手の表示がこれ以上ずれたら一気に直す距離（動き出しの先読みでは 60px ほど飛ぶので大きめ）
    pingIntervalMs: 2000, // 遅れ（ping）を測る間隔（ミリ秒）
  },

  // ---- 部屋 ----
  room: {
    passwordMaxLength: 16, // 合言葉の最大文字数
    countdownSec: 3, // 試合開始前のカウントダウン秒数
  },

  // ---- フィールド（縦長） ----
  field: {
    width: 360,
    height: 640,
    centerGap: 40, // 中央線から自機の中心までの最小距離（箱が流れる帯に入れないようにする）
  },

  // ---- 自機 ----
  player: {
    radius: 14, // 当たり判定の半径
    speed: 210, // 移動の速さ
    startOffsetY: 80, // 自陣の端から開始位置までの距離
  },

  // ---- 通常ショット ----
  shot: {
    cooldown: 0.35, // 次に撃てるまでの時間
    speed: 440,
    radius: 5,
  },

  // ---- 箱 ----
  box: {
    firstDelay: 1.0, // 試合開始から最初の箱が出るまでの時間
    interval: 2.0, // 箱が出る間隔
    speed: 70, // 左右に流れる速さ
    size: 28, // 1辺の長さ
    yJitter: 10, // 中央線からの上下のずれ幅（±）
  },

  // ---- 星 ----
  star: {
    fallSpeed: 50, // 壊した側の陣地へ落ちていく速さ
    radius: 10, // 取得判定の半径
  },

  // ---- スキル共通 ----
  skills: {
    unlockStars: [0, 2, 4], // スキル1・2・3の解放に必要な星の数
  },

  // ---- キャラ ----
  // skills は [スキル1, スキル2, スキル3]。
  // name＝表示名、desc＝説明、cooldown＝クールダウン秒。そのほかはスキルごとの値。
  characters: {
    curve: {
      label: 'A',
      name: 'カーブ型',
      shape: 'circle',
      color: '#4fd1ff',
      skills: [
        {
          name: 'カーブ弾',
          desc: '外側へふくらんでから曲がる弾。左右に動きながら撃つとその向きへ曲がる',
          cooldown: 2.5,
          speed: 340,
          radius: 6,
          sideSpeed: 180, // 最初に外側へ出る横の速さ
          sideAccel: 360, // 曲がる強さ（横方向の加速度）
        },
        {
          name: '2連カーブ',
          desc: '左右に曲がるカーブ弾を2発同時に撃つ',
          cooldown: 4.5,
          speed: 340,
          radius: 6,
          sideSpeed: 180,
          sideAccel: 360,
        },
        {
          name: 'ホーミング弾',
          desc: '相手をゆっくり追いかける弱めの誘導弾',
          cooldown: 7.0,
          speed: 200,
          radius: 7,
          turnRate: 1.6, // 1秒間に向きを変えられる角度（ラジアン）
          life: 4.0, // 消えるまでの時間
        },
      ],
    },
    heavy: {
      label: 'B',
      name: 'ヘビー型',
      shape: 'square',
      color: '#ffa94d',
      skills: [
        {
          name: '大玉',
          desc: '大きくて遅い弾',
          cooldown: 2.5,
          speed: 190,
          radius: 16,
        },
        {
          name: '爆裂弾',
          desc: '箱に当たるか一定の距離を進むと、その場で小さく爆発する',
          cooldown: 4.5,
          speed: 260,
          radius: 8,
          fuseDistance: 400, // 爆発するまでに進む距離
          blastRadius: 48, // 爆発の半径
          blastTime: 0.35, // 爆発が残る時間
        },
        {
          name: '巨大弾',
          desc: '画面の横幅の半分ほどある巨大な弾。箱を壊しながら進む',
          cooldown: 8.0,
          speed: 110,
          radius: 90, // 直径180＝横幅360の半分
          pierceBoxes: true, // 箱に当たっても消えない
        },
      ],
    },
    speed: {
      label: 'C',
      name: 'スピード型',
      shape: 'triangle',
      color: '#7cff9b',
      skills: [
        {
          name: '高速弾',
          desc: 'とても速い弾',
          cooldown: 2.0,
          speed: 800,
          radius: 4,
        },
        {
          name: '3連射',
          desc: '弾を3発すばやく連続で撃つ',
          cooldown: 4.0,
          count: 3,
          interval: 0.09, // 1発ごとの間隔
          speed: 520,
          radius: 5,
        },
        {
          name: 'ブースト',
          desc: '少しの間だけ移動が速くなり、通常弾を自動で連射する',
          cooldown: 9.0,
          duration: 3.0, // 効果時間
          speedMul: 1.6, // 移動速度の倍率
          fireInterval: 0.12, // 自動連射の間隔
        },
      ],
    },
  },
};
