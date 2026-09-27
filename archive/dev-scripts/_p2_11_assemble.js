/* 一次性（P2 #11 第 11 步）：把「环境层」六段拼成 `picks_env.js`，并把 `round2` 并入同族的 `picks_stats.js`。
 *   ① 把 `round2` 并进**同族**的 `picks_stats.js`（取整工具族：round/round1/round2）；
 *   ② 把「环境层」六段（marketRegime / breadthAt / sizeBandsOf / diffSmallBig / INDEX_NAME / indexContextAt）
 *      拼成 `picks_env.js`。
 * 每段都与拆分前探针（`src/core/_presplit_probe.js`）对应区间**逐字节比对**，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_11_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const seg = id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_11", id + ".txt"), "utf8");

let bad = 0, moved = 0;
const grab = (id, a, b) => {
  const got = seg(id);
  const want = probe.slice(a - 1, b).join("\n") + "\n";
  const ok = got === want;
  if (!ok) bad++;
  moved += b - a + 1;
  console.log((ok ? "✓" : "✗") + " " + id + "  " + a + "-" + b + "（" + (b - a + 1) + " 行）" + (ok ? "" : "  ← 与探针不一致！"));
  return got;
};

const ROUND2 = grab("e1", 818, 818);
const ENV = [grab("f1", 2024, 2116), grab("f2", 2118, 2212), grab("f3", 2214, 2226),
  grab("f4", 2227, 2227), grab("f5", 2229, 2232), grab("f6", 2233, 2265)].join("");

const HEAD_ENV = [
  "/* =============================================================================",
  " * picks_env.js — **环境层**：大盘量能状态 / 当日宽度方向 / 指数口径交叉核对（P2 第 11 步拆出，240 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：",
  " *   `marketRegime`   大盘量能状态（近5日均量/前5日均量 → 缩量/放量/中性）+ 面板区间覆盖与可回测前提",
  " *   `breadthAt`      当日 A 股宽度（涨/跌家数、中位涨跌、下跌占比）→ 一句话方向判定（**选股之前先看它**）",
  " *   `sizeBandsOf` / `diffSmallBig`  市值分档与「小盘 − 大盘」读数",
  " *   `INDEX_NAME` / `indexContextAt`  指数口径与市值风格的交叉核对（冲突时显示「未定」）",
  " *",
  " * 为什么合成一族：它们回答的是**同一个问题** —— 「今天该不该出手」（量能/宽度/风格），",
  " * 而不是「买谁」。这一层错了，后面所有\"超额\"都会把\"跌得少\"讲成\"选股有效\"（roadmap §一百六十三·A 的实测）。",
  " * `--group=…` 量出「② = 2」：`buildCtx`（引擎）与 `round2`（取整）—— 后者本轮已并进 `picks_stats.js`，",
  " * 所以真正要注入的是 `buildCtx` 与三个**宿主别名**（`breadthVerdict`/`styleVerdict`/`limitOf`）。",
  " *",
  " * ★ 依赖注入（5 项）：`CFG` · `buildCtx`（本模块要自己建 ctx 兜底）· `breadthVerdict`/`styleVerdict`",
  " *   （来自 picks_regime，宿主已持有同名别名）· `limitOf`（来自 picks_admit，同上）。",
  " *   ③b 里 `round`/`round1`/`round2`（picks_stats）由本模块自己 require。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const fs = require(\"fs\"), path = require(\"path\");",
  "const Stats = require(\"./picks_stats.js\");",
  "const round = Stats.round, round1 = Stats.round1, round2 = Stats.round2;",
  "/* `DIR` = **数据/台账目录**（`data_root.js` 的 DATA，可被 DSH_DATA_DIR 重定向）—— `marketRegime` 要读",
  " * `data/history/*.json` 的成交额存档；写成仓库根就会静默读不到（P4 之前的真实事故）。 */",
  "const DIR = require(\"../../data_root.js\").DATA;",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
  "let CFG = null, buildCtx = null, breadthVerdict = null, styleVerdict = null, limitOf = null;",
  "const REQUIRED = [\"CFG\", \"buildCtx\", \"breadthVerdict\", \"styleVerdict\", \"limitOf\"];",
  "const depValue = { CFG: () => CFG, buildCtx: () => buildCtx, breadthVerdict: () => breadthVerdict,",
  "  styleVerdict: () => styleVerdict, limitOf: () => limitOf };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  if (deps.buildCtx) buildCtx = deps.buildCtx;",
  "  if (deps.breadthVerdict) breadthVerdict = deps.breadthVerdict;",
  "  if (deps.styleVerdict) styleVerdict = deps.styleVerdict;",
  "  if (deps.limitOf) limitOf = deps.limitOf;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_env.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL_ENV = ["", "module.exports = { init, marketRegime, breadthAt, sizeBandsOf, diffSmallBig, INDEX_NAME, indexContextAt };", ""].join("\n");

console.log("\n搬走合计 " + moved + " 行");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }

/* ① picks_env.js */
fs.writeFileSync(path.join(ROOT, "src/core/picks_env.js"), HEAD_ENV + ENV + TAIL_ENV, "utf8");

/* ② 把 round2 并进 picks_stats.js（取整工具族）：插在 round1 之后，并加进 exports */
const psPath = path.join(ROOT, "src/core/picks_stats.js");
let ps = fs.readFileSync(psPath, "utf8");
if (ps.indexOf("function round2") >= 0) { console.log("⚠ picks_stats.js 里已有 round2，跳过插入"); }
else {
  const anchor = 'function round1(v) { return round(v, 2); }';
  if (ps.indexOf(anchor) < 0) { console.log("✗ 找不到 round1 锚点，picks_stats.js 未改"); process.exit(1); }
  ps = ps.replace(anchor, anchor + "\n" + ROUND2.trimEnd());
  ps = ps.replace("module.exports = { fitOLS, volumeStates, lerpScore, maAt, chgNAt, rankIC, avgRanks, round, round1 };",
    "module.exports = { fitOLS, volumeStates, lerpScore, maAt, chgNAt, rankIC, avgRanks, round, round1, round2 };");
  fs.writeFileSync(psPath, ps, "utf8");
}
console.log("✓ 已写入 src/core/picks_env.js（" + (HEAD_ENV + ENV + TAIL_ENV).split("\n").length + " 行）");
console.log("✓ 已把 round2 并进 src/core/picks_stats.js（" + fs.readFileSync(psPath, "utf8").split("\n").length + " 行）");
