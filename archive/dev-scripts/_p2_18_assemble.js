/* 一次性（P2 #18 第 18 步）：
 *   把 `picks_core.js` 的**总装层**三段（`buildPack` 372 · `exportData` 14 · `doneDay`+`refresh` 32）
 *   按源码原顺序拼成 `src/core/picks_build.js`。
 *   require 片段由 `_p2_18_deps.js`（词法判据：剥注释 + 剥字符串 + 值位置）生成，不手抄。
 *   每段与拆分前探针（`src/core/_presplit_probe.js`）**逐字节比对**，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_18_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const SEG = [["d1", 311, 682], ["d2", 683, 696], ["d3", 698, 729]];

let bad = 0;
const body = SEG.map(([id, a, b]) => {
  const got = fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_18", id + ".txt"), "utf8");
  const want = probe.slice(a - 1, b).join("\n") + "\n";
  const ok = got === want;
  if (!ok) bad++;
  console.log((ok ? "✓" : "✗") + " " + id + "  " + a + "-" + b + "（" + (b - a + 1) + " 行）" + (ok ? "" : "  ← 与探针不一致！"));
  return got;
}).join("");

/* require 片段：由 _p2_18_deps.js 生成；CFG 走注入（与另外 20 个模块同一套），所以滤掉那一行 */
const gen = fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_18/requires.js"), "utf8")
  .split("\n").filter(l => l.indexOf('require("./picks_cfg.js")') < 0).join("\n").replace(/\n+$/, "");

const HEAD = [
  "/* =============================================================================",
  " * picks_build.js — **总装层**：把「日志 + ctx」装配成数据包，并负责写盘与收盘后自动跑",
  " *                  （P2 第 18 步从 picks_core.js 拆出，418 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：",
  " *   `buildPack(log, ctx, opts)`  唯一的「数据包装配」函数（372 行）：逐日证据 → tracks/boards/ic/leftside…",
  " *   `exportData(dir, opts)`      把 buildPack 的结果经 `buildText` 写成 `picks_data.js`",
  " *   `doneDay` + `refresh(dir, opts)`  收盘后自动跑（server.js 调用；守卫与 history_export.refresh 同款）",
  " *",
  " * 为什么合成一族：这三件事是**一条流水线**的三个位置 —— 装配 → 写盘 → 定时触发；",
  " *   `refresh` 内部就调 `exportData`，`exportData` 内部就调 `buildPack`。",
  " * `--group=…` 的 ③b 报了 **79** 个符号，但那是**注释里提到也算**（buildPack 的注释里写着",
  " *   backfill()/pickDay/runToday…）。本模块的 require 表由 `archive/dev-scripts/_p2_18_deps.js`",
  " *   用**词法判据**（剥注释 + 剥字符串 + 只认「值位置」）重算 ⇒ **36 个符号 / 17 个模块**。",
  " *",
  " * ★★ 依赖注入（5 项，**两阶段注入的第 4 个应用点**）：`CFG` + 四个**被 `memoWrap` 重新赋值**的函数",
  " *   （`panelReport` / `factorIC` / `screenPortfolio` / `shortPlan`）。它们是本模块最重的输入：",
  " *   `buildPack` 一次要调 panelReport×3 + shortPlan + midPlan + … —— 拿到**未包装**的那份就等于",
  " *   把结果级缓存整块绕开（数字仍对，但 `test_picks` 会从 ~11 分钟涨回 ~19 分钟，",
  " *   且 `memoStats().hits` 不再增长）。宿主在 memo 接线**之后**再 init 一次（见 picks_core 的接线处）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const fs = require(\"fs\"), path = require(\"path\");",
  "/* `DIR` = 数据/台账目录（不是仓库根）；`OUT_NAME` 随本模块一起搬来（原文只被 exportData 用），",
  " * 宿主仍按同名别名转发 ⇒ 导出名不变。 */",
  "const DIR = require(\"../../data_root.js\").DATA;",
  "const TZ = require(\"../shared/tz.js\");",
  "const OUT_NAME = \"picks_data.js\";",
  "",
  "/* ── 兄弟模块（③b 的全部符号，词法判据后只剩这些；**绝不 require 回 picks_core**）── */",
  gen,
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
  "let CFG = null, panelReport = null, factorIC = null, screenPortfolio = null, shortPlan = null;",
  "const REQUIRED = [\"CFG\", \"panelReport\", \"factorIC\", \"screenPortfolio\", \"shortPlan\"];",
  "const depValue = { CFG: () => CFG, panelReport: () => panelReport, factorIC: () => factorIC,",
  "  screenPortfolio: () => screenPortfolio, shortPlan: () => shortPlan };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  if (deps.panelReport) panelReport = deps.panelReport;",
  "  if (deps.factorIC) factorIC = deps.factorIC;",
  "  if (deps.screenPortfolio) screenPortfolio = deps.screenPortfolio;",
  "  if (deps.shortPlan) shortPlan = deps.shortPlan;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_build.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init；memo 接线后还要补注四个被包装的函数）\");",
  "  return module.exports;",
  "}",
  "",
  "/* 只读探针（给烟测/守卫用）：证明**两阶段注入真的生效** —— 里面的四个函数必须是宿主在 memo",
  " * 接线**之后**交回来的**包装版**（`!== picks_panel/picks_factors/picks_boards` 里那个原件）。",
  " * 与 picks_panel 的 `injected()` 同一套做法：这种「绑定对不对」的问题只能靠探针，不能靠感觉。 */",
  "function injected() {",
  "  return { CFG: CFG, panelReport: panelReport, factorIC: factorIC,",
  "    screenPortfolio: screenPortfolio, shortPlan: shortPlan };",
  "}",
  ""
].join("\n");

const TAIL = ["", "module.exports = { init, injected, OUT_NAME, buildPack, exportData, refresh };", ""].join("\n");

console.log("");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
const out = HEAD + body + TAIL;
console.log("① picks_build.js = " + (out.split("\n").length - 1) + " 行（搬 " + SEG.reduce((s, x) => s + x[2] - x[1] + 1, 0) + " 行）");
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }
fs.writeFileSync(path.join(ROOT, "src/core/picks_build.js"), out, "utf8");
console.log("✓ 已写入 src/core/picks_build.js");
