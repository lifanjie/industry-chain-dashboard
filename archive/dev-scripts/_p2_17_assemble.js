/* 一次性（P2 #17 第 17 步）：
 *   把 `picks_core.js` 里的**配置表 `CFG`**（344 行，②/③/③b 全为 0 的纯数据）搬成 `src/core/picks_cfg.js`。
 * 段与拆分前探针（`src/core/_presplit_probe.js`）**逐字节比对**，不一致就拒绝落盘。
 *
 * 用法：node archive/dev-scripts/_p2_17_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const SEG = [["c1", 43, 386]];

let bad = 0;
const body = SEG.map(([id, a, b]) => {
  const got = fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_17", id + ".txt"), "utf8");
  const want = probe.slice(a - 1, b).join("\n") + "\n";
  const ok = got === want;
  if (!ok) bad++;
  console.log((ok ? "✓" : "✗") + " " + id + "  " + a + "-" + b + "（" + (b - a + 1) + " 行）" + (ok ? "" : "  ← 与探针不一致！"));
  return got;
}).join("");

const HEAD = [
  "/* =============================================================================",
  " * picks_cfg.js — **每日选股的配置表 `CFG`**（P2 第 17 步从 picks_core.js 拆出，344 行）",
  " *",
  " * 内容（原样搬运，逐字节未改）：整个 `CFG` 字面量 + 同批的两条派生常量",
  " *   （`CFG.MAX2` = v2 满分 50 = W2 四项之和；`CFG.roundTripCostPct` = 往返成本 0.30%）。",
  " *",
  " * 为什么单独成模块：`node tools/picks_split_plan.js --group=CFG` 量出",
  " *   「② 需要注入的顶层函数 = **0**、③ 模块级常量 = **0**、③b 外部模块符号 = **0**」——",
  " *   它**一个外部符号都不引用**，是纯数据；却占本文件 344 行（18%）。搬它零风险，",
  " *   收益是「读代码的人不必再滚过 350 行配置才能看到第一个函数」。",
  " *",
  " * ★ 依赖方向只有一条：`picks_core.js` require 本文件。本文件**不 require 任何东西**，",
  " *   也**不被任何拆分模块 require** —— 19 个模块拿到的 `CFG` 一律是宿主**注入的对象本身**（不是拷贝）",
  " *   ⇒ 运行期改一处、全局可见，与拆分前完全同义。",
  " *   ⚠ 纪律：本文件里**不许**出现 require / 函数 / 逻辑（就地改值的两条派生赋值除外，它们与字面量同批搬来）。",
  " *   ⚠ 改这里的任何数值都要重跑 `node test/test_picks.js --fast` + 一次 `--reexport` 对照",
  " *     （口径表是「实盘与回放逐字同一套」的唯一来源）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  ""
].join("\n");

const TAIL = ["", "module.exports = { CFG };", ""].join("\n");

console.log("");
if (bad) { console.log("✗ 有 " + bad + " 段与探针不一致，拒绝落盘"); process.exit(1); }
const out = HEAD + body + TAIL;
console.log("① picks_cfg.js = " + (out.split("\n").length - 1) + " 行（搬 " + (386 - 43 + 1) + " 行）");
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }
fs.writeFileSync(path.join(ROOT, "src/core/picks_cfg.js"), out, "utf8");
console.log("✓ 已写入 src/core/picks_cfg.js");
