/* 一次性（P2 #14 第 14 步）：把「打分与面板引擎族」八段（scoreAt / varKey / varOf / selectTop / pickDay /
 * profileOf / exitOutcome / panelDays）按源码原顺序拼成 `picks_engine.js`。
 * 每段都与拆分前探针（`src/core/_presplit_probe.js`）对应区间**逐字节比对**，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_14_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const seg = id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_14", id + ".txt"), "utf8");

const SEGS = [["k1", 666, 854], ["k2", 855, 855], ["k3", 856, 856], ["k4", 1035, 1075],
  ["k5", 1077, 1164], ["k6", 1294, 1301], ["k7", 1310, 1347], ["k8", 1349, 1490]];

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
  " * picks_engine.js — **打分与面板引擎族**：打分 / 选择 / 面板 / 口径（P2 第 14 步拆出，508 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：",
  " *   `scoreAt`      单只票的 v2 记分卡（因子贡献分解 + 各类标签，回放/实盘两口径）",
  " *   `varKey`/`varOf`  口径解析（v2 / s1 / legacy；未知一律回退 v2 并显性标注）",
  " *   `selectTop`    选择逻辑**只此一处**（分数降序 → 单一环节上限 → 取前 top；含族级上限与粘性 band）",
  " *   `pickDay`      某一天的选股（实盘与回放共用）",
  " *   `profileOf`    持有期档位表（短线/中线/自定义档的共同来源）",
  " *   `exitOutcome`  离场归因（谁在触发离场：止损/止盈/均线/到期）",
  " *   `panelDays`    逐日面板（**最重的一个**：一次调用要 5–10 份、常驻 234–273MB）",
  " *",
  " * 为什么合成一族：从「给一只票打分」到「给一段区间出面板」是同一条链的四个环节，",
  " *   共用 `CFG` 的一套口径（`VARIANTS` / `TRACKS` / `FILTER`）与 `selectTop` 这一处选择逻辑。",
  " *   `--group=…` 量出「② = **0**」——**没有一个要注入的核心函数**：",
  " *   ③b 的 15 个符号全都来自**已拆出的兄弟模块**，本模块直接 require 即可（不成环）。",
  " *",
  " * ★ 依赖注入（1 项）：只有 `CFG`（对象本身）。`Signals` / `statsOf` 与全部兄弟模块符号自己 require。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const Signals = require(\"./signals_core.js\");",
  "const BT = require(\"./backtest_core.js\");",
  "const Stats = require(\"./picks_stats.js\");",
  "const Admit = require(\"./picks_admit.js\");",
  "const Gates = require(\"./picks_gates.js\");",
  "const Screen = require(\"./picks_screen.js\");",
  "const Factors = require(\"./picks_factors.js\");",
  "const Track = require(\"./picks_track.js\");",
  "const statsOf = BT.statsOf;",
  "const lerpScore = Stats.lerpScore, round1 = Stats.round1, round2 = Stats.round2, maAt = Stats.maAt;",
  "const autoRoute = Admit.autoRoute, segFor = Admit.segFor, midAdmission = Admit.midAdmission,",
  "  suggestWeights = Admit.suggestWeights, chainFamilyOf = Admit.chainFamilyOf;",
  "const lockedAt = Gates.lockedAt, passes = Gates.passes, entryOpenAt = Gates.entryOpenAt, gatesOf = Gates.gatesOf;",
  "const residualize = Screen.residualize;",
  "const extraFactors = Factors.extraFactors;",
  "/* `trackOf` 来自 picks_track（它自己持有 CFG 的注入；宿主在本模块之前 init 它）。 */",
  "const trackOf = Track.trackOf;",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
  "let CFG = null;",
  "const REQUIRED = [\"CFG\"];",
  "const depValue = { CFG: () => CFG };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_engine.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL = ["", "module.exports = { init, scoreAt, varKey, varOf, selectTop, pickDay, profileOf, exitOutcome, panelDays };", ""].join("\n");

const out = HEAD + body + TAIL;
console.log("\n搬走合计 " + moved + " 行；picks_engine.js = " + out.split("\n").length + " 行");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }
fs.writeFileSync(path.join(ROOT, "src/core/picks_engine.js"), out, "utf8");
console.log("✓ 已写入 src/core/picks_engine.js");
