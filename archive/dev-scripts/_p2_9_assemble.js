/* 一次性（P2 #9 第 9 步）：把 cut_block 切出的 15 段按源码原顺序拼成 picks_tools.js（6 段）
 * 与 picks_admit.js（9 段），并**自证"只搬不改"**：每段都与拆分前探针文件（`src/core/_presplit_probe.js`）
 * 对应的行区间逐字节比对，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_9_assemble.js [--write]
 *   不带 --write 时只打印自检结果与两个模块的行数（dry-run）。
 */
const fs = require("fs");
const path = require("path");
const HERE = __dirname;
const ROOT = path.resolve(HERE, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const seg = id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_9", id + ".txt"), "utf8");

/* [段文件, 原文件起行, 原文件止行] —— 顺序 = 源码顺序 */
const TOOLS = [["a1", 520, 556], ["a2", 1068, 1081], ["a3", 1546, 1565], ["a4", 2822, 2845], ["a5", 3357, 3376], ["a6", 3819, 3837]];
const ADMIT = [["b1", 687, 700], ["b2", 713, 722], ["b3", 917, 920], ["b4", 973, 1018], ["b5", 1250, 1255],
  ["b6", 1257, 1262], ["b7", 1263, 1268], ["b8", 1401, 1448], ["b9", 2769, 2770]];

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

const HEAD_TOOLS = [
  "/* =============================================================================",
  " * picks_tools.js — 运行时小工具与输出/台账文案工具（P2 第 9 步从 picks_core.js 拆出，276 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：",
  " *   `GC_STAT` / `gcPoint` / `gcStats`  主动回收点与自检（内存治理；只在带 --expose-gc 时生效）",
  " *   `gateReasonText`  「为什么它没进榜」的人话措辞（按时间尺度分组：perm/mid/data/day）",
  " *   `restampAgo`      写日志前把**派生字段** ago 按当前面板重算（date 才是绝对坐标）",
  " *   `wfStats`         滚动前进（walk-forward）的判据分量：池化均值 + 日级 t + 非重叠 t",
  " *   `verifyOut`       verify() 原始输出 → 界面用的舍入版（两榜共用，口径不会一处圆一处不圆）",
  " *   `buildText`       picks_data.js 的文件头 + 文本装载（导出文案，界面/文档都照它读口径）",
  " *",
  " * 为什么这么切：`node tools/picks_split_plan.js --group=…` 量出",
  " *   「② 需要注入的顶层函数 = **0**」、③ 模块级常量里只有 `CFG` 要注入。",
  " *   这六个符号都是**只被调用、不调用引擎**的叶子：删除它们不会牵动任何调用链，",
  " *   代价只有 CFG 一个注入项。③ 的 `statsOf`（backtest_core）与 ③b 的 `round`/`round1`",
  " *   （picks_stats）由本模块自己 require —— 与 picks_plans 同一套做法：",
  " *   **绝不 require 回 picks_core**（那会成环并静默拿到半成品 exports）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const BT = require(\"./backtest_core.js\");",
  "const Stats = require(\"./picks_stats.js\");",
  "const statsOf = BT.statsOf;",
  "const round = Stats.round, round1 = Stats.round1;   /* wfStats / verifyOut 的取整工具 */",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
  "let CFG = null;",
  "const REQUIRED = [\"CFG\"];",
  "const depValue = { CFG: () => CFG };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_tools.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL_TOOLS = ["", "module.exports = { init, gcPoint, gcStats, gateReasonText, restampAgo, wfStats, verifyOut, buildText };", ""].join("\n");

const HEAD_ADMIT = [
  "/* =============================================================================",
  " * picks_admit.js — 环节识别 / 准入 / 路由（P2 第 9 步从 picks_core.js 拆出，142 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：",
  " *   `indexPrimaryFor`  主基准选择：按池子流通市值中位数实测选 sh000300/905/852（不许写死）",
  " *   `flowInSet`        连续资金流入集合（读 history_index 的逐日截面）",
  " *   `limitOf`          涨跌停幅度（创业板 30x / 科创板 68x = 20%，其余 10%）",
  " *   `midAdmission`     中线准入四条（质量 A/B · 成交额 ≥ 2 亿 · 收盘 > MA60 · 近 5 日 ≤ +25%）",
  " *   `segFor`           逐日环节强度（带 ctx.segCache，避免每天都重算 792 只）",
  " *   `chainFamilyOf` + `SEG_FAMILY_RE`  环节 → 产业链**族名**（组合约束粒度开关 capByFamily 用）",
  " *   `suggestWeights`   建议仓位：逆波动率 + **水填充**上限 + 整数基点收敛（合计正好 100.0%）",
  " *   `autoRoute`        状态 → 规则的路由（**唯一一处定义**，scoreAt 与 shortPlan 都读它）",
  " *",
  " * 为什么这么切：`--group=…` 量出「② 需要注入的顶层函数 = **0**」（只有 `CFG` 一个注入项）；",
  " *   ③ 的 `Signals`（signals_core）、`statsOf`（backtest_core）与 `SEG_FAMILY_RE`（随",
  " *   `chainFamilyOf` 一起搬，本模块内自洽）由本模块自己 require；",
  " *   ③b 的 `maAt`/`chgNAt`/`round`/`round1`（picks_stats）与 `chainStrengthAt`（picks_screen）同理。",
  " *   **唯独不 require 回 picks_core**：那会成环且静默拿到半成品 exports。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const Signals = require(\"./signals_core.js\");",
  "const BT = require(\"./backtest_core.js\");",
  "const Stats = require(\"./picks_stats.js\");",
  "const Screen = require(\"./picks_screen.js\");",
  "const statsOf = BT.statsOf;",
  "const maAt = Stats.maAt, chgNAt = Stats.chgNAt, round = Stats.round, round1 = Stats.round1;",
  "const chainStrengthAt = Screen.chainStrengthAt;",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
  "let CFG = null;",
  "const REQUIRED = [\"CFG\"];",
  "const depValue = { CFG: () => CFG };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_admit.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL_ADMIT = ["", "module.exports = { init, indexPrimaryFor, flowInSet, limitOf, midAdmission, segFor, chainFamilyOf, suggestWeights, autoRoute };", ""].join("\n");

const outTools = HEAD_TOOLS + bodies(TOOLS) + TAIL_TOOLS;
const outAdmit = HEAD_ADMIT + bodies(ADMIT) + TAIL_ADMIT;
console.log("\n搬走合计 " + moved + " 行；picks_tools.js = " + outTools.split("\n").length + " 行，picks_admit.js = " + outAdmit.split("\n").length + " 行");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }
fs.writeFileSync(path.join(ROOT, "src/core/picks_tools.js"), outTools, "utf8");
fs.writeFileSync(path.join(ROOT, "src/core/picks_admit.js"), outAdmit, "utf8");
console.log("✓ 已写入 src/core/picks_tools.js 与 src/core/picks_admit.js");
