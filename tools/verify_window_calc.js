/* verify_window_calc.js — 任务3：按 hold 期限拆报告非重叠窗口数，测算还差多少交易日
 * 只读；不改任何生产代码。 */
"use strict";
const PC = require("../src/core/picks_core.js");

const dataDir = require("../data_root.js").DATA;
const ctx = PC.buildCtx(dataDir);
if (ctx.error) { console.log("ERROR buildCtx:", ctx.error); process.exit(1); }
const log = PC.loadLog();
if (!log || !log.days || !log.days.length) { console.log("ERROR: picks_log.json 不可读或为空"); process.exit(1); }

const tracks = [
  { key: "short", label: "短线榜", field: "picks", profile: "short" },
  { key: "mid",   label: "中线榜", field: "picksMid", profile: "swing" }
];

console.log("# Verify E2→E3 窗口测算\n");
console.log("- 日志天数:", log.days.length);
console.log("- 面板 K 线根数:", ctx.n);
console.log("- MC.gates.indepWindows =", PC.MC.gates.indepWindows);
console.log("");

tracks.forEach(trk => {
  const prof = PC.profileOf({ profile: trk.profile });
  const hs = prof.horizons;
  console.log("## " + trk.label + "（profile=" + prof.key + ", horizons=[" + hs.join(",") + "], mainH=" + prof.mainH + "）");
  
  const v = PC.verify(log.days, ctx, { horizons: hs, listField: trk.field });
  if (!v) { console.log("  verify 返回空\n"); return; }
  
  console.log("  样本统计:");
  console.log("    日志日数:", v.sample.days);
  console.log("    成熟样本数:", v.sample.matured);
  console.log("    待成熟样本数:", v.sample.pending);
  console.log("    最大期限(" + hs[hs.length-1] + "日)成熟交易日数:", v.sample.maturedDays);
  console.log("");
  
  console.log("  | 期限h | 成熟交易日数 | 非重叠窗口数(=交易日/h) | 距12还差窗口 | 距12还差交易日 |");
  console.log("  |-------|-------------|---------------------|-------------|--------------|");
  const TARGET = PC.MC.gates.indepWindows; // 12
  hs.forEach(h => {
    const matureDays = (v.sample.maturedDaysByH || {})[h] || 0;
    const windows = Math.floor(matureDays / h);
    const gapWin = Math.max(0, TARGET - windows);
    const gapDays = gapWin * h;
    console.log("  | " + String(h).padStart(5) + " | " + String(matureDays).padStart(11) + " | " + String(windows).padStart(19) + " | " + String(gapWin).padStart(11) + " | " + String(gapDays).padStart(12) + " |");
  });
  console.log("");
  
  // 按 bucket 报方向
  console.log("  各 bucket 超额均值（%）:");
  const buckets = ["1", "2", "3", "4+"];
  console.log("  | bucket | " + hs.map(h => "h"+h).join(" | ") + " |");
  console.log("  |--------|" + hs.map(() => "------").join("|") + "|");
  buckets.forEach(b => {
    const row = hs.map(h => {
      const cell = (v.buckets[b] || {})[h];
      if (!cell || cell.n === 0) return "n/a";
      return (cell.mean != null ? cell.mean.toFixed(2) : "?") + "(n=" + cell.n + ")";
    });
    console.log("  | " + b.padEnd(6) + " | " + row.join(" | ") + " |");
  });
  console.log("");
});

console.log("## 结论");
console.log("- 非重叠窗口数 = floor(成熟交易日数 / h)");
console.log("- G3 门槛要求 ≥12 个非重叠窗口");
console.log("- 短线 h=1 档最容易达标（1 交易日 = 1 窗口）；h=20 档最难（需 240 个成熟交易日）");
console.log("- 中线因准入更严，候选更少，成熟交易日数通常少于短线");
console.log("- 「还差多少交易日」= max(0, 12 - 当前窗口数) × h");
