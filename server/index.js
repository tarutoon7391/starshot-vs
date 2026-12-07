'use strict';
// StarShot VS サーバーの起動口（npm start）

const { createGameServer } = require('./app');

const PORT = Number(process.env.PORT) || 3000; // Railway では PORT が自動で渡される
const { httpServer, close } = createGameServer();

httpServer.listen(PORT, () => {
  console.log(`StarShot VS を起動しました： http://localhost:${PORT}`);
});

// 停止の合図が来たら、接続を閉じてから終わる
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log(`${sig} を受け取ったので終了します`);
    close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
