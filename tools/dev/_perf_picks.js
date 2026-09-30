/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--fast","--help","-h"]; const _g = require("../../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/dev/_perf_picks.js [--fast]"); if (_g.exit !== null) process.exit(_g.exit);
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* _perf_picks.js — picks_core 重函数**逐个实测**耗时（开发期工具，`_` 前缀 = 不进部署包）
 *
 * 为什么要有它：改码慢的归因不能靠猜。roadmap §四十四 记过一次"把 20 分钟归因给 freshRequire"
 * 的错判；本脚本把"到底哪一步慢"变成可复现的一行命令。
 *
 * 用法：
 *   node _perf_picks.js                # 全量（约 7 分钟：含 shortPlan/promotionCheck）
 *   node _perf_picks.js --fast         # 只测便宜的（跳过 shortPlan/midPlan/promotionCheck/walkforward*）
 *   node _perf_picks.js shortPlan      # 只测名字里含该子串的项
 *
 * 判读：`heap+` 是**未强制 GC** 的增量，只能当量级看（真实常驻远小于它）；
 *       要看常驻就把本脚本用 `node --expose-gc` 跑，再在测点前后 gc()。
 */
"use strict";
const path = require("path");
const DIR = path.resolve(__dirname, "../..");
const PC = require(path.join(DIR, "src", "core", "picks_core.js"));

const args = process.argv.slice(2);
const FAST = args.includes("--fast");
const FILTER = args.find(a => !a.startsWith("--"));
const HEAVY = ["shortPlan", "midPlan", "promotionCheck", "walkforward", "factorIC", "screenPortfolio", "capPlan"];

const rows = [];
function T(label, fn) {
  if (FILTER && label.indexOf(FILTER) < 0) return null;
  if (FAST && HEAVY.some(h => label.indexOf(h) >= 0)) { console.log("  (--fast 跳过) " + label); return null; }
  const m0 = process.memoryUsage().heapUsed;
  const t0 = Date.now();
  let err = null, out = null;
  try { out = fn(); } catch (e) { err = e.message; }
  const ms = Date.now() - t0;
  const dm = (process.memoryUsage().heapUsed - m0) / 1048576;
  rows.push({ label, ms });
  console.log(String(ms).padStart(8) + " ms  heap+" + dm.toFixed(0).padStart(6) + "MB  " + label + (err ? "  !! " + err : ""));
  return out;
}

console.log("PID " + process.pid + "  node " + process.version + "  " + (FAST ? "(--fast)" : "(全量)"));
const ctx = T("buildCtx", () => PC.buildCtx(DATA, {}));
console.log("ctx: stocks=" + (ctx.stocks || []).length + " n=" + ctx.n);
T("panelDays({})", () => PC.panelDays(ctx, {}));
T("panelDays(horizons 1/3/5/10/20)", () => PC.panelDays(ctx, { horizons: [1, 3, 5, 10, 20] }));
const ic = T("factorIC(horizons 1/3/5/10/20)", () => PC.factorIC(ctx, { horizons: [1, 3, 5, 10, 20] }));
const sc = ic ? T("screenIC", () => PC.screenIC(ic, { cost: 0.3 })) : null;
T("panelReport({})", () => PC.panelReport(ctx, {}));
T("panelReport(horizons 1/3)", () => PC.panelReport(ctx, { horizons: [1, 3] }));
T("screenPortfolio(horizons 1/3)", () => PC.screenPortfolio(ctx, { horizons: [1, 3] }));
T("compositeIC(3 keys)", () => PC.compositeIC(ctx, { horizons: [1], keys: ["x_amt5_20", "x_amp1", "x_rng20"] }));
T("promotionCheck", () => PC.promotionCheck(ctx, {}));
T("stickyPlan", () => PC.stickyPlan(ctx, {}));
T("stickyPlan(7 bands)", () => PC.stickyPlan(ctx, { sweepBands: [10, 15, 20, 30, 50, 80, 120] }));
T("capPlan", () => PC.capPlan(ctx, {}));
T("capPlan(mid)", () => PC.capPlan(ctx, { track: "mid" }));
T("shortPlan", () => PC.shortPlan(ctx, {}));
T("midPlan", () => PC.midPlan(ctx, {}));
T("walkforward", () => PC.walkforward(ctx, {}));
T("walkforwardAll", () => PC.walkforwardAll(ctx, {}));
if (ic && sc) T("charCheck(用现成 ic/sc)", () => PC.charCheck(ctx, { mainH: 3 }, ic, sc, { picks: PC.pickDay(ctx, ctx.n - 1, { live: true, top: 10 }).map(p => p.code) }));
T("pickDay(末日 top10)", () => PC.pickDay(ctx, ctx.n - 1, { live: true, top: 10 }));

const total = rows.reduce((a, r) => a + r.ms, 0);
console.log("\n===== 合计 " + (total / 1000).toFixed(1) + " 秒（" + rows.length + " 项）=====");
rows.slice().sort((a, b) => b.ms - a.ms).forEach(r => console.log(String(r.ms).padStart(8) + " ms  " +
  (100 * r.ms / total).toFixed(1).padStart(5) + "%  " + r.label));
if (typeof PC.freshCacheStats === "function") console.log("\nfreshCacheStats: " + JSON.stringify(PC.freshCacheStats()));
