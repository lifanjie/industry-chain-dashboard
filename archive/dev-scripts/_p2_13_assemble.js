/* 一次性（P2 #13 第 13 步）：把「作战板方案族」五段（shortPlan / fmtPctAny / REAL_MID_SORT / midPlan /
 * boardsPlan）按源码原顺序拼成 `picks_boards.js`。
 * 每段都与拆分前探针（`src/core/_presplit_probe.js`）对应区间**逐字节比对**，不一致就拒绝落盘。
 *
 * ★ 本模块是本轮**唯一需要"两阶段注入"给函数声明本身**的模块：宿主的
 *   `shortPlan = memoWrap("shortPlan", shortPlan)` 是**重新赋值声明**，而 boardsPlan 内部也调 shortPlan
 *   ⇒ 必须提供一个模块内可赋值的入口（`setShortPlan`），让宿主在 memo 接线后把包装版交回来。
 *
 * 用法：node archive/dev-scripts/_p2_13_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const seg = id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_13", id + ".txt"), "utf8");

const SEGS = [["h1", 1899, 2069], ["h2", 2070, 2070], ["h3", 2189, 2228], ["h4", 2229, 2317], ["h5", 2319, 2398]];

let bad = 0, moved = 0;
const body = SEGS.map(([id, a, b]) => {
  const got = seg(id);
  const want = probe.slice(a - 1, b).join("\n") + "\n";
  const ok = got === want;
  if (!ok) bad++;
  moved += b - a + 1;
  console.log((ok ? "✓" : "✗") + " " + id + "  " + a + "-" + b + "（" + (b - a + 1) + " 行）" + (ok ? "" : "  ← 与探针不一致！"));
  return got;
}).join("");

const HEAD = [
  "/* =============================================================================",
  " * picks_boards.js — **作战板方案族**：短线板 / 中线板 / 两板对照（P2 第 13 步拆出，340 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：",
  " *   `shortPlan`    「只做短线」作战板（成本纪律 + 变体实测对照 + 按既定判据的结论）",
  " *   `fmtPctAny`    超额百分比措辞（本族与 walkforward 共用，宿主留同名别名）",
  " *   `REAL_MID_SORT` 中线独立排序的真实路径 A/B 记录（**唯一记录处**，界面与文档都读它）",
  " *   `midPlan`      中线作战板（结构同短线、证据等级完全不同 —— 板子必须写「证据不足」）",
  " *   `boardsPlan`   两板对照 + 多尺度路由表（期限 × 状态两个维度）",
  " *",
  " * 为什么合成一族：三块板共用**同一套判据与成本口径**（`MC` 门槛表、`profileOf` 的持有期档位、",
  " * 同一批 auto 面板）—— 拆开就会出现「短线板说转正、中线板照抄短线判据去否它」的分叉（历史真发生过）。",
  " * `--group=…` 量出「② = 2」：`panelReport`（引擎面板）与 `profileOf`（口径表）；",
  " * ③ 的 `MC`（picks_ledger）与 ③b 的 `round1`（picks_stats）/`autoRoute`（picks_admit）/",
  " * `topGradeOf`+`buildLedger`（picks_ledger）由本模块自己 require；`DIR` = 数据根。",
  " *",
  " * ★★ **两阶段注入（本模块特有）**：宿主在 EOF 附近把 `panelReport` 与 `shortPlan` 都换成 `memoWrap` 包装版，",
  " *   而本模块内部的 `boardsPlan → shortPlan`、`shortPlan/midPlan → panelReport` 在拆分前**也走包装版**",
  " *   （因为那是「重新赋值函数声明」）。所以宿主必须**在 memo 接线之后再 init 一次**，",
  " *   把 `{panelReport, shortPlan}` 交回来 —— 少这一步就会让方案之间的调用绕过结果级缓存",
  " *   （第 8 步踩过的同一类坑；`shortPlan` 是顶层 function 声明 ⇒ 模块内可赋值）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const Stats = require(\"./picks_stats.js\");",
  "const Ledger = require(\"./picks_ledger.js\");",
  "const Admit = require(\"./picks_admit.js\");",
  "const round1 = Stats.round1;",
  "const MC = Ledger.MC, topGradeOf = Ledger.topGradeOf, buildLedger = Ledger.buildLedger;",
  "const autoRoute = Admit.autoRoute;   /* 纯函数（不读注入的 CFG），兄弟模块直接 require */",
  "/* `DIR` = **数据/台账目录**（data_root 的 DATA）：本族要读 walkforward.json 之类的台账。 */",
  "const DIR = require(\"../../data_root.js\").DATA;",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。",
  " * `panelReport` 与 `shortPlan` 都要**注入两次**（memo 接线前后各一次，见文件头的 ★★）。 */",
  "let CFG = null, panelReport = null, profileOf = null;",
  "const REQUIRED = [\"CFG\", \"panelReport\", \"profileOf\"];",
  "const depValue = { CFG: () => CFG, panelReport: () => panelReport, profileOf: () => profileOf };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  if (deps.panelReport) panelReport = deps.panelReport;",
  "  if (deps.profileOf) profileOf = deps.profileOf;",
  "  if (deps.shortPlan) setShortPlan(deps.shortPlan);   /* ← memo 接线后的包装版（可选，见下） */",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_boards.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init；memo 接线后还要补注 panelReport 与 shortPlan）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL = [
  "",
  "/* ★ 把宿主的**包装版** shortPlan 接回来：`shortPlan` 是顶层 function 声明（绑定可写），",
  " *  于是模块内部的 `boardsPlan → shortPlan` 也能吃到结果级缓存 —— 与拆分前「重新赋值函数声明」逐字等价。",
  " *  返回当前生效的那个（供自检/测试读）。 */",
  "function setShortPlan(fn) { if (typeof fn === \"function\") shortPlan = fn; return shortPlan; }",
  "",
  "module.exports = { init, setShortPlan, shortPlan, fmtPctAny, REAL_MID_SORT, midPlan, boardsPlan };",
  ""
].join("\n");

const out = HEAD + body + TAIL;
console.log("\n搬走合计 " + moved + " 行；picks_boards.js = " + out.split("\n").length + " 行");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }
fs.writeFileSync(path.join(ROOT, "src/core/picks_boards.js"), out, "utf8");
console.log("✓ 已写入 src/core/picks_boards.js");
