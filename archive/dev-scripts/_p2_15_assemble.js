/* 一次性（P2 #15 第 15 步）：
 *   ① 把「面板与检验族」七段（SPLIT_H / SPLIT_DEFS / SPLIT_GROUPS / winNetOf / panelReport /
 *      screenPortfolio / promotionCheck）按源码原顺序拼成 `picks_panel.js`；
 *   ② 把 `buildCtx` **并进同族的** `picks_load.js`（装载族 + ctx 装配 —— 它调用的就是那 9 个 loader）。
 * 每段都与拆分前探针（`src/core/_presplit_probe.js`）对应区间**逐字节比对**，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_15_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const seg = id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_15", id + ".txt"), "utf8");

const PANEL = [["p7", 960, 980], ["p6", 981, 981], ["p5", 982, 982], ["p4", 986, 990],
  ["p3", 992, 1411], ["p2", 1530, 1606], ["p1", 1608, 1744]];
const LOAD = [["q1", 690, 854]];

let bad = 0;
const parts = list => list.map(([id, a, b]) => {
  const got = seg(id);
  const want = probe.slice(a - 1, b).join("\n") + "\n";
  const ok = got === want;
  if (!ok) bad++;
  console.log((ok ? "✓" : "✗") + " " + id + "  " + a + "-" + b + "（" + (b - a + 1) + " 行）" + (ok ? "" : "  ← 与探针不一致！"));
  return got;
});

const panelBody = parts(PANEL).join("");
const buildCtxBody = parts(LOAD)[0];

const HEAD = [
  "/* =============================================================================",
  " * picks_panel.js — **面板与检验族**：两假设拆分面板 / 组合筛查 / 晋级检验（P2 第 15 步拆出，662 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：",
  " *   `SPLIT_H` / `SPLIT_DEFS` / `SPLIT_GROUPS`  两假设拆分面板的期限、榜单与分组定义（**唯一来源**）",
  " *   `winNetOf`     净胜率（扣往返成本后的胜率）",
  " *   `panelReport`  两假设拆分面板（新进 vs 持续；mean/exc/resid 三种统计）—— 结果级 memo 的目标之一",
  " *   `screenPortfolio`  组合筛查（把候选池按门槛与正交化筛一遍）",
  " *   `promotionCheck`   晋级检验（过四关 ≠ 能用：先切分后选因子）",
  " *",
  " * 为什么合成一族：三块读数共用**同一套面板口径**（`SPLIT_*` 定义、`panelDays` 的面板、`profileOf` 的期限档），",
  " *   而「晋级检验」就是「在这个面板上再切一刀」 —— 拆开必然漂移（v1 三套记分卡的老毛病）。",
  " * `--group=…` 量出「② = **0**」（依赖全来自兄弟模块），注入项只有两项。",
  " *",
  " * ★ 依赖注入（2 项）：`CFG`（对象本身）· **`factorIC`**（`picks_factors` 的符号，但宿主在 EOF 处把它",
  " *   换成了 `memoWrap` 包装版 ⇒ `promotionCheck` 内部的调用**必须**走包装版，所以宿主要在 memo 接线后",
  " *   **再 init 一次**）。这是「两阶段注入」的第三个应用点（前两个见 §五·5.2 与 §十）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const BT = require(\"./backtest_core.js\");",
  "const Stats = require(\"./picks_stats.js\");",
  "const Engine = require(\"./picks_engine.js\");",
  "const Factors = require(\"./picks_factors.js\");",
  "const Screen = require(\"./picks_screen.js\");",
  "const Admit = require(\"./picks_admit.js\");",
  "const statsOf = BT.statsOf, verdict = BT.verdict;",
  "const round = Stats.round, round1 = Stats.round1, volumeStates = Stats.volumeStates, avgRanks = Stats.avgRanks;",
  "const panelDays = Engine.panelDays, profileOf = Engine.profileOf, selectTop = Engine.selectTop, varKey = Engine.varKey;",
  "const IC_FACTORS = Factors.IC_FACTORS;",
  "const screenIC = Screen.screenIC;",
  "const indexPrimaryFor = Admit.indexPrimaryFor;",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。",
  " * `factorIC` 要**注入两次**（memo 接线前后各一次，见文件头）。 */",
  "let CFG = null, factorIC = null;",
  "const REQUIRED = [\"CFG\", \"factorIC\"];",
  "const depValue = { CFG: () => CFG, factorIC: () => factorIC };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  if (deps.factorIC) factorIC = deps.factorIC;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_panel.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init；memo 接线后还要补注 factorIC）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL = ["", "module.exports = { init, SPLIT_H, SPLIT_DEFS, SPLIT_GROUPS, winNetOf, panelReport, screenPortfolio, promotionCheck };", ""].join("\n");

console.log("");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
const out = HEAD + panelBody + TAIL;
console.log("① picks_panel.js = " + out.split("\n").length + " 行（搬 " + PANEL.reduce((s, x) => s + x[2] - x[1] + 1, 0) + " 行）");
console.log("② buildCtx 并入 picks_load.js：" + buildCtxBody.split("\n").length + " 行");
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }

fs.writeFileSync(path.join(ROOT, "src/core/picks_panel.js"), out, "utf8");

/* 把 buildCtx 插进 picks_load.js（在 module.exports 之前），并加进导出面 */
const plPath = path.join(ROOT, "src/core/picks_load.js");
let pl = fs.readFileSync(plPath, "utf8");
if (pl.indexOf("function buildCtx(") >= 0) { console.log("⚠ picks_load.js 里已有 buildCtx，跳过插入"); }
else {
  const anchor = "module.exports = { init, loadBars, loadStocks, loadGrades, loadFin, loadChar, loadCyq, loadIndex, loadSnap, loadFlowHist };";
  if (pl.indexOf(anchor) < 0) { console.log("✗ 找不到 picks_load.js 的导出锚点，未改"); process.exit(1); }
  pl = pl.replace(anchor,
    buildCtxBody.trimEnd() + "\n\n" +
    "module.exports = { init, loadBars, loadStocks, loadGrades, loadFin, loadChar, loadCyq, loadIndex, loadSnap, loadFlowHist, buildCtx };");
  fs.writeFileSync(plPath, pl, "utf8");
}
console.log("✓ 已写入 src/core/picks_panel.js 与更新 src/core/picks_load.js（" + fs.readFileSync(plPath, "utf8").split("\n").length + " 行）");
