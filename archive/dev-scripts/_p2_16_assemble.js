/* 一次性（P2 #16 第 16 步）：
 *   把 `picks_core.js` 里最后三块**零注入面**的叶子族各拼成一个模块：
 *     · `picks_run.js`  —— 运行入口 + 台账落盘（pickBothTracks / runToday / backfill / logPath /
 *                          loadLog / saveLog / LOG_NAME），101 行；
 *     · `picks_wf.js`   —— 滚动前进（walk-forward）协议（WF_NAME / wfPath / loadWalkforward /
 *                          saveWalkforward / wfSeries / walkforward / walkforwardAll），113 行；
 *     · `picks_memo.js` —— 结果级 memo + 内存探针（MEMO / MEMO_SEP / memoCfgDigest / memoCtxSig /
 *                          memoWrap / memoStats / memoClear / memoConfig / _MT / _mt），117 行。
 * 每段都与拆分前探针（`src/core/_presplit_probe.js`）对应区间**逐字节比对**，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_16_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const seg = id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_16", id + ".txt"), "utf8");

/* [段 id, 探针起, 探针止] —— 顺序 = 模块内出现顺序（源码原顺序） */
const RUN = [["r1", 41, 41], ["r2", 708, 731], ["r3", 733, 764], ["r4", 766, 787],
  ["r5", 789, 790], ["r6", 791, 803], ["r7", 804, 810]];
const WF = [["w1", 815, 826], ["w2", 827, 827], ["w3", 828, 834], ["w4", 835, 840],
  ["w5", 842, 864], ["w6", 866, 914], ["w7", 916, 930]];
const MEMO = [["m1", 601, 634], ["m2", 635, 635], ["m3", 636, 636], ["m4", 637, 642],
  ["m5", 643, 678], ["m6", 679, 683], ["m7", 684, 686], ["m8", 687, 695],
  ["m9", 932, 933], ["m10", 934, 953]];

let bad = 0;
const parts = list => list.map(([id, a, b]) => {
  const got = seg(id);
  const want = probe.slice(a - 1, b).join("\n") + "\n";
  const ok = got === want;
  if (!ok) bad++;
  console.log((ok ? "✓" : "✗") + " " + id + "  " + a + "-" + b + "（" + (b - a + 1) + " 行）" + (ok ? "" : "  ← 与探针不一致！"));
  return got;
});

const runBody = parts(RUN).join("");
const wfBody = parts(WF).join("");
const memoBody = parts(MEMO).join("");

const HEAD = {
  "picks_run.js": [
    "/* =============================================================================",
    " * picks_run.js — **运行入口 + 台账落盘**（P2 第 16 步从 picks_core.js 拆出，101 行）",
    " *",
    " * 内容（原样搬运，逐字节未改）：",
    " *   `pickBothTracks`  **一日两榜的唯一入口**（短线 / 中线）：实盘与回放都走它；",
    " *   `runToday`        当天实盘记录（覆盖率 / 规则指纹 / 双榜字段 + capFam）；",
    " *   `backfill`        回放最近 N 日（`bf:true`，与实盘同一套 pickBothTracks）；",
    " *   `logPath` / `loadLog` / `saveLog`  台账读写：并集合并 · 损坏留证后重建 · 写前重算派生字段；",
    " *   `LOG_NAME`        台账文件名（`picks_log.json`，宿主仍按同名导出）。",
    " *",
    " * 为什么合成一族：这四件事就是同一条链的四个位置 —— **「跑一天 → 变成一条记录 → 并进台账」**；",
    " *   台账是被写入方、runToday/backfill 是写入者、pickBothTracks 是它们**共用**的记分入口。",
    " *   最危险的分法正是「实盘一套、回放一套」（v1 三套记分卡的老毛病，本文件注释里点名过）。",
    " * `--group=…` 量出「② 需要注入的顶层函数 = **0**」，③ 里 fs/path/TZ/DIR 由本模块自己处理。",
    " * ③b 的三项也自己 require：`mergeDays`（picks_log）· `restampAgo`（picks_tools）· `pickDay`（picks_engine）",
    " *   —— **绝不 require 回 picks_core**（成环并静默拿到半成品 exports）。",
    " * ==========================================================================*/",
    "\"use strict\";",
    "const fs = require(\"fs\"), path = require(\"path\");",
    "/* DIR 的语义 = **数据/台账目录**（`data_root.js` 的 DATA，DSH_DATA_DIR 可整体重定向），不是仓库根。",
    " * 写错的表现是「静默降级」：台账写到仓库根、读取方在 data/ 找不到（P4 之前的真实事故）。 */",
    "const DIR = require(\"../../data_root.js\").DATA;",
    "const TZ = require(\"../shared/tz.js\");",
    "const PicksLog = require(\"./picks_log.js\");",
    "const Tools = require(\"./picks_tools.js\");",
    "const Engine = require(\"./picks_engine.js\");",
    "const mergeDays = PicksLog.mergeDays, restampAgo = Tools.restampAgo, pickDay = Engine.pickDay;",
    "",
    "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
    "let CFG = null;",
    "const REQUIRED = [\"CFG\"];",
    "const depValue = { CFG: () => CFG };",
    "function init(deps) {",
    "  deps = deps || {};",
    "  if (deps.CFG) CFG = deps.CFG;",
    "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
    "  if (missing.length) throw new Error(\"picks_run.init 缺少依赖：\" + missing.join(\", \") +",
    "    \"（宿主应在 require 后立刻 init）\");",
    "  return module.exports;",
    "}",
    ""
  ].join("\n"),
  "picks_wf.js": [
    "/* =============================================================================",
    " * picks_wf.js — **滚动前进（walk-forward）协议**（P2 第 16 步从 picks_core.js 拆出，113 行）",
    " *",
    " * 内容（原样搬运，逐字节未改）：`WF_NAME` · `wfPath` · `loadWalkforward` · `saveWalkforward` ·",
    " *   `wfSeries`（逐日「新进组」池内超额序列）· `walkforward`（单候选评估）· `walkforwardAll`（多候选）。",
    " *",
    " * 为什么合成一族：文件头那段「预注册 + 滚动」协议就是这几个函数**合起来的语义** ——",
    " *   规则在 frozenAt 冻结，此后只在新样本上复核；序列（wfSeries）、判据（walkforward）、",
    " *   多候选遍历（walkforwardAll）与落盘（load/save）任何一块单独搬走，读起来都不再是那份协议。",
    " * 两条自我约束（注释里原文保留）：① 判定用**非重叠 t**；② 只评估、不自动改 CFG.variant。",
    " * `--group=…` 量出「② = 0」；③ 的 fs/path/TZ/DIR 自取，③b 也自取：",
    " *   `panelDays`/`profileOf`/`selectTop`（picks_engine）· `wfStats`（picks_tools）· `fmtPctAny`（picks_boards）。",
    " * ==========================================================================*/",
    "\"use strict\";",
    "const fs = require(\"fs\"), path = require(\"path\");",
    "const DIR = require(\"../../data_root.js\").DATA;   /* 数据/台账目录（WF_NAME 与台账同根） */",
    "const TZ = require(\"../shared/tz.js\");",
    "const Engine = require(\"./picks_engine.js\");",
    "const Tools = require(\"./picks_tools.js\");",
    "const Boards = require(\"./picks_boards.js\");",
    "const panelDays = Engine.panelDays, profileOf = Engine.profileOf, selectTop = Engine.selectTop;",
    "const wfStats = Tools.wfStats, fmtPctAny = Boards.fmtPctAny;",
    "",
    "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
    "let CFG = null;",
    "const REQUIRED = [\"CFG\"];",
    "const depValue = { CFG: () => CFG };",
    "function init(deps) {",
    "  deps = deps || {};",
    "  if (deps.CFG) CFG = deps.CFG;",
    "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
    "  if (missing.length) throw new Error(\"picks_wf.init 缺少依赖：\" + missing.join(\", \") +",
    "    \"（宿主应在 require 后立刻 init）\");",
    "  return module.exports;",
    "}",
    ""
  ].join("\n"),
  "picks_memo.js": [
    "/* =============================================================================",
    " * picks_memo.js — **结果级 memo + 内存探针**（P2 第 16 步从 picks_core.js 拆出，117 行）",
    " *",
    " * 内容（原样搬运，逐字节未改）：`MEMO`（缓存本体与计数）· `MEMO_SEP` · `memoCfgDigest` ·",
    " *   `memoCtxSig`（**只认 buildCtx 产出的 ctx**）· `memoWrap`（包装器）·",
    " *   `memoStats` / `memoClear` / `memoConfig`（自检与开关）· `_MT` / `_mt`（`PICKS_MEMTRACE=1` 内存探针）。",
    " *",
    " * 为什么合成一族：`memoWrap` 的键就是「数据指纹 + ctx 签名 + CFG 摘要 + 规范化 opts」，",
    " *   而 `_mt` 量的正是**同一个 MEMO 与同一份面板缓存**（它报「memo N 条≈M MB」）——",
    " *   拆开就要把 MEMO 私有状态导出给另一处读，正是「两份状态、改一边另一边不生效」的起点。",
    " * ⚠ 宿主 `picks_core.js` **仍然**在 memo 接线处做 `panelReport = memoWrap(\"panelReport\", panelReport)`：",
    " *   键名与「重新赋值函数声明」的语义一个都没变（`memoWrap`、`_mt` 都按同名别名转发）。",
    " * `--group=…` 量出「② = 0」；③ 的 CFG 注入、FR 自取（`fresh_require.js`）。",
    " * ==========================================================================*/",
    "\"use strict\";",
    "const FR = require(\"../shared/fresh_require.js\");   /* memoCtxSig 的数据指纹（sha1：size+mtime+ctime+头尾 64B） */",
    "",
    "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。",
    " * ⚠ `CFG` 是**对象本身**：`memoCfgDigest()` 每次调用都重新 JSON.stringify 它 ——",
    " *   测试里翻开关（variant / capByFamily / profile）必须让旧结果失效，所以不能缓存摘要。 */",
    "let CFG = null;",
    "const REQUIRED = [\"CFG\"];",
    "const depValue = { CFG: () => CFG };",
    "function init(deps) {",
    "  deps = deps || {};",
    "  if (deps.CFG) CFG = deps.CFG;",
    "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
    "  if (missing.length) throw new Error(\"picks_memo.init 缺少依赖：\" + missing.join(\", \") +",
    "    \"（宿主应在 require 后立刻 init）\");",
    "  return module.exports;",
    "}",
    ""
  ].join("\n")
};

const TAIL = {
  "picks_run.js": "\nmodule.exports = { init, LOG_NAME, logPath, loadLog, saveLog, pickBothTracks, runToday, backfill };\n",
  "picks_wf.js": "\nmodule.exports = { init, WF_NAME, wfPath, loadWalkforward, saveWalkforward, wfSeries, walkforward, walkforwardAll };\n",
  "picks_memo.js": "\nmodule.exports = { init, MEMO, MEMO_SEP, memoCfgDigest, memoCtxSig, memoWrap, memoStats, memoClear, memoConfig, _MT, _mt };\n"
};

console.log("");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }

const outs = { "picks_run.js": runBody, "picks_wf.js": wfBody, "picks_memo.js": memoBody };
const files = {};
let total = 0;
Object.keys(outs).forEach(f => {
  files[f] = HEAD[f] + outs[f] + TAIL[f];
  const n = files[f].split("\n").length - 1;
  total += n;
  console.log("① " + f + " = " + n + " 行");
});
console.log("③ 三块合计搬走 " + (total) + " 行（含各模块头与注入/导出骨架）");
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }

Object.keys(files).forEach(f => fs.writeFileSync(path.join(ROOT, "src/core", f), files[f], "utf8"));
console.log("✓ 已写入 " + Object.keys(files).map(f => "src/core/" + f).join("、"));
