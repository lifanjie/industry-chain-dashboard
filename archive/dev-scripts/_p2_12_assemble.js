/* 一次性（P2 #12 第 12 步）：把「轨道读数族」七段（trackOf / listFieldOf / listDays / streaks / verify /
 * trackMetaOf / trackPack）按源码原顺序拼成 `picks_track.js`。
 * 每段都与拆分前探针（`src/core/_presplit_probe.js`）对应区间**逐字节比对**，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_12_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const seg = id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_12", id + ".txt"), "utf8");

const SEGS = [["g1", 832, 841], ["g2", 842, 842], ["g3", 1256, 1272], ["g4", 1274, 1319],
  ["g5", 1321, 1391], ["g6", 2753, 2769], ["g7", 2770, 2817]];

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
  " * picks_track.js — **轨道读数族**：轨道解析 + 连榜 + 前瞻验证 + 单轨完整读数（P2 第 12 步拆出，210 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：",
  " *   `trackOf` / `listFieldOf`   轨道解析（缺省 short；未知 track 名回退并显性标 fallback）",
  " *   `listDays`                  **可测量**日志日筛选（老日志缺 `picksMid` 字段：既不算入选也不算缺席）",
  " *   `streaks`                   连榜（含缺日、gaps、flowDays/bfDays 与 missedDays 如实上报）",
  " *   `verify`                    连榜档位 × 前瞻收益的验证（分桶 + 显著性判据）",
  " *   `trackMetaOf`               轨道元信息（前端表头照它写，不许前端自己拼一套口径）",
  " *   `trackPack`                 单条轨道的**完整读数**：连榜表 / 今日清单 / 组合 / 可测量天数",
  " *",
  " * 为什么合成一族：这七个符号共同构成「**这份名单连续几天在榜、它的前瞻收益到底算什么**」这条链 ——",
  " *   连榜语义（缺日怎么算）、可测量天数、验证分桶必须**同一套口径**，拆到两个模块就会各自漂移。",
  " * `--group=…` 量出「② = 1」（`profileOf`，本模块只借它取持有期档位）；③ 的 `statsOf`/`maeOf`/`verdict`",
  " * 与 ③b 的 `round`/`verifyOut` 由本模块自己 require。",
  " *",
  " * ★ 依赖注入（2 项）：`CFG`（对象本身）· `profileOf`（引擎的口径表，留在 core）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const BT = require(\"./backtest_core.js\");",
  "const Stats = require(\"./picks_stats.js\");",
  "const Tools = require(\"./picks_tools.js\");",
  "const statsOf = BT.statsOf, maeOf = BT.maeOf, verdict = BT.verdict;",
  "const round = Stats.round;",
  "const verifyOut = Tools.verifyOut;   /* 验证输出 → 界面用的舍入版（模块间直接 require，不成环） */",
  "",
  "/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */",
  "let CFG = null, profileOf = null;",
  "const REQUIRED = [\"CFG\", \"profileOf\"];",
  "const depValue = { CFG: () => CFG, profileOf: () => profileOf };",
  "function init(deps) {",
  "  deps = deps || {};",
  "  if (deps.CFG) CFG = deps.CFG;",
  "  if (deps.profileOf) profileOf = deps.profileOf;",
  "  const missing = REQUIRED.filter(k => depValue[k]() == null);",
  "  if (missing.length) throw new Error(\"picks_track.init 缺少依赖：\" + missing.join(\", \") +",
  "    \"（宿主应在 require 后立刻 init）\");",
  "  return module.exports;",
  "}",
  "",
  ""
].join("\n");

const TAIL = ["", "module.exports = { init, trackOf, listFieldOf, listDays, streaks, verify, trackMetaOf, trackPack };", ""].join("\n");

const out = HEAD + body + TAIL;
console.log("\n搬走合计 " + moved + " 行；picks_track.js = " + out.split("\n").length + " 行");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }
fs.writeFileSync(path.join(ROOT, "src/core/picks_track.js"), out, "utf8");
console.log("✓ 已写入 src/core/picks_track.js");
