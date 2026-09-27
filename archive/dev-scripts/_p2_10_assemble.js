/* 一次性（P2 #10 第 10 步）：把 cut_block 切出的 14 段按源码原顺序拼成 picks_load.js（9 段，数据装载族）
 * 与 picks_gates.js（5 段，门槛层），并**自证"只搬不改"**：每段都与拆分前探针文件
 * （`src/core/_presplit_probe.js`）对应的行区间逐字节比对，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_10_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const seg = id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_10", id + ".txt"), "utf8");

/* [段文件, 原文件起行, 原文件止行] —— 顺序 = 源码顺序 */
const LOAD = [["c1", 603, 623], ["c2", 624, 635], ["c3", 636, 638], ["c4", 639, 646], ["c5", 647, 649],
  ["c6", 650, 661], ["c7", 662, 671], ["c8", 672, 674], ["c9", 675, 683]];
const GATES = [["d1", 878, 891], ["d2", 892, 904], ["d3", 905, 915], ["d4", 939, 977], ["d5", 978, 979]];

let bad = 0, moved = 0;
const bodies = list => list.map(([id, a, b]) => {
  const got = seg(id);
  const want = probe.slice(a - 1, b).join("\n") + "\n";
  const ok = got === want;
  if (!ok) bad++;
  moved += b - a + 1;
  console.log((ok ? "✓" : "✗") + " " + id + "  " + a + "-" + b + "（" + (b - a + 1) + " 行）" + (ok ? "" : "  ← 与探针不一致！"));
  return got;
}).join("");

const HEAD_LOAD = [
  "/* =============================================================================",
  " * picks_load.js — 数据/台账装载族（P2 第 10 步从 picks_core.js 拆出，81 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：`loadBars`（长/短历史 + 真实交易日历）· `loadStocks`（presets.js）·",
  " *   `loadGrades`（质量等级）· `loadFin`（财务原始记录，PIT 分级要公告日）· `loadChar`（股性）·",
  " *   `loadCyq`（筹码逐日长历史）· `loadIndex`（指数日线）· `loadSnap`（最新快照）·",
  " *   `loadFlowHist`（历史截面 → 连续资金流集合）。",
  " *",
  " * 为什么这么切：`node tools/picks_split_plan.js --group=…` 量出",
  " *   「② 需要注入的顶层函数 = **0**」（③ 的 `fs`/`path`/`freshRequire`/`BT`/`DIR` 都由本模块自己处理）。",
  " *   它们合起来的语义只有一个：**「给一个数据根，把某份生成数据读进来；缺了就降级、绝不抛」** ——",
  " *   所以 `DIR` 的语义必须跟着搬过来讲清楚：**DIR = 数据/台账目录（DATA），不是仓库根**（P4 之后）。",
  " *",
  " * ★ 依赖注入：只注入 `flowInSet`（它是 `picks_admit` 的符号，宿主已持有同名别名）——",
  " *   `loadFlowHist` 用它把逐日截面翻成\"连续净流入\"集合。**不 require 回 picks_core**（成环 + 半成品 exports）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const fs = require(\"fs\"), path = require(\"path\");",
  "/* PATH 语义：`DIR` = **数据/台账目录**（`data_root.js` 的 DATA，可被 DSH_DATA_DIR 整体重定向）。",
  " * 与 picks_core 里的 `const DIR = DATA` 同源同值 —— 这条如果写错，表现是\"功能静默降级\"：",
  " * 读的是仓库根、找不到文件、于是每个 loader 都走 catch 分支返回空（P4 之前的真实事故）。 */",
  "const DIR = require(\"../../data_root.js\").DATA;",
  "const freshRequire = require(\"../shared/fresh_require.js\").freshRequire;   /* 同进程\"先写后读\"必须走它 */",
  "const BT = require(\"./backtest_core.js\");                                  /* loadGrades 读质量等级 */",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
  "let flowInSet = null;",
  "const REQUIRED = [\"flowInSet\"];",
  "const depValue = { flowInSet: () => flowInSet };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.flowInSet) flowInSet = deps.flowInSet;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_load.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL_LOAD = ["", "module.exports = { init, loadBars, loadStocks, loadGrades, loadFin, loadChar, loadCyq, loadIndex, loadSnap, loadFlowHist };", ""].join("\n");

const HEAD_GATES = [
  "/* =============================================================================",
  " * picks_gates.js — 门槛层：硬性剔除 + **可成交性**（P2 第 10 步从 picks_core.js 拆出，79 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：`hasOHLC`（有没有开高低）· `lockedAt`（一字板：开=高=低）·",
  " *   `entryOpenAt`（次日开盘能不能买到）· `gatesOf`（硬性剔除 + 一日/中期约束，输出 failCls）·",
  " *   `passes`（兼容旧调用点）。",
  " *",
  " * 为什么这么切：这五个符号回答的是**同一个问题** ——「这只票今天到底能不能买」：",
  " *   硬性剔除（ST/退市/质量 D/科创板）与可成交性（一字板 / 次日开盘即涨停 / 成交额）必须放在一起看，",
  " *   否则又会出现\"回测里买得到、实盘里买不到\"。`--group=…` 量出「② = 0」、③ 只有 `CFG`。",
  " *",
  " * ★ 依赖注入：`CFG`（对象本身）+ `limitOf`（涨跌停幅度，它是 `picks_admit` 的符号；",
  " *   宿主已持有同名别名，所以这里按 ③b 的清单注入而不是 require 回另一个拆分模块 ——",
  " *   注入项会在 `init` 里被校验，漏了立刻抛错而不是静默用 undefined 去比大小）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
  "let CFG = null, limitOf = null;",
  "const REQUIRED = [\"CFG\", \"limitOf\"];",
  "const depValue = { CFG: () => CFG, limitOf: () => limitOf };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  if (deps.limitOf) limitOf = deps.limitOf;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_gates.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL_GATES = ["", "module.exports = { init, hasOHLC, lockedAt, entryOpenAt, gatesOf, passes };", ""].join("\n");

const outLoad = HEAD_LOAD + bodies(LOAD) + TAIL_LOAD;
const outGates = HEAD_GATES + bodies(GATES) + TAIL_GATES;
console.log("\n搬走合计 " + moved + " 行；picks_load.js = " + outLoad.split("\n").length +
  " 行，picks_gates.js = " + outGates.split("\n").length + " 行");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }
fs.writeFileSync(path.join(ROOT, "src/core/picks_load.js"), outLoad, "utf8");
fs.writeFileSync(path.join(ROOT, "src/core/picks_gates.js"), outGates, "utf8");
console.log("✓ 已写入 src/core/picks_load.js 与 src/core/picks_gates.js");
