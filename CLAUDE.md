# 给后续开发者（包括 Claude）的约定

- 用中文交流和写界面文案。先读 HANDOFF.md（项目来龙去脉、待修问题和操作方法），再读 PROGRESS.md 和 TODO.md。用户说“继续”时，先看 HANDOFF.md 的“两个版本”，再从 TODO.md 往下做。
- 不得用预设动画代替物理。实验只能写初始条件，不能写结果。近似必须在界面和 README 中说明，不得声称是广义相对论求解器。
- 摄像头只能由用户点击开启，画面不得离开本机。核心功能必须离线可用，不引入 CDN。
- 增强显示只能改变显示半径，不能改变物理量。
- 修改 `src/physics` 后运行 `npm test`；修改渲染后用 `tools/shot.mjs` 截图检查。

命令：`npm run dev`、`npm test`、`npm run build`、`npm run dist:win`。`tools/pack.sh 输出.zip` 打源码包，`tools/preview.sh` 生成手机预览版。

截图：`CHROME=<chromium 路径> node tools/shot.mjs 脚本.mjs 'http://127.0.0.1:5173/?q=low' 1280x720`。网址参数：`q` 画质，`exp` 实验，`galaxy` 星系，`tour` 导览，`focus` 天体编号。页面上有 `window.lab`、`window.ui`、`window.setUI` 供测试使用。

易错点：
- three.js 的 `#include` 必须独占一行；自定义 `PI` 会与 `<common>` 冲突。
- 结构变化（碰撞、瓦解）之前先调用 `syncParticles()`，否则粒子会用到过期的数组。
- 换场景时先 `engine.clearFrame()`，否则相机会读到不存在的天体。
- 加入新天体后，物理线程要过一两帧才返回它，不能立刻判定它不存在。
- 桌面版自动测帧率：设 `COSMOSLAB_BENCH=输出文件夹` 后 `npm run desktop`，写入 bench.json 和截图后退出。
