const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* ============================================================================
 * _factor_recent.js —— 记分卡四个因子在**最近一年**还在不在设计方向上？
 *
 * 起因：_logic_verify.js 在 241 个交易日（2025-08-29 ~ 2026-08-27）的真实 pickDay 路径上量到
 *   短线 v2 的 3 日净超额 **−0.50%**、t−1 状态分档是 **放量 −1.61% / 中性 −0.34% / 缩量 −0.42%** ——
 *   与 §一百〇七（560 天面板：放量 +0.24% 净）**方向相反**。
 *   两个读数不可能都对；最可能的解释是"因子的方向在最近一年变了"。本脚本直接量它。
 *
 * 与 picks_data.ic 的区别：那份 IC 用的是**全部 560 天**的面板（含 2024–2025），
 * 而这里是**滚动分段**（每 60 个交易日一段 + 最近一年总段），能看出"哪一段开始翻"。
 *
 * 用法：node --max-old-space-size=4096 _factor_recent.js
 * ==========================================================================*/
"use strict";
const PC = require("../../src/core/picks_core.js");
const fs = require("fs");
const path = require("path");

const OUT = process.env.FR_OUT === "" ? null : (process.env.FR_OUT || path.join(path.resolve(__dirname, "../.."), "_factor_recent_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const HS = [1, 3, 5, 10, 20];
function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const s = sd(a); return (a.length > 1 && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; }
function avgRanks(vals) {
  const n = vals.length, idx = vals.map((v, i) => ({ i: i, v: v })).sort((a, b) => a.v - b.v);
  const r = new Array(n); let k = 0;
  while (k < n) { let j = k; while (j + 1 < n && idx[j + 1].v === idx[k].v) j++;
    const avg = (k + j) / 2 + 1; for (let t = k; t <= j; t++) r[idx[t].i] = avg; k = j + 1; }
  return r;
}
function rankIC(pairs) {
  const n = pairs.length; if (n < 8) return null;
  if (new Set(pairs.map(p => p[0])).size < 2) return null;
  const xr = avgRanks(pairs.map(p => p[0])), yr = avgRanks(pairs.map(p => p[1]));
  const m = (n + 1) / 2; let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xr[i] - m, dy = yr[i] - m; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}

const t0 = Date.now();
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[factor] " + ctx.error); process.exit(1); }
const cal = ctx.calendar || [];
const built = PC.panelDays(ctx, { horizons: HS });
if (built.error) { console.error("[factor] " + built.error); process.exit(1); }
const days = built.days;
console.log("=== 面板 " + days.length + " 个交易日（" + cal[days[0].i] + " ~ " + cal[days[days.length - 1].i] + "）· 池 " + ctx.stocks.length + " 只");

/* 因子表：key → {field, sign}（sign = 设计方向；aligned 才说明"它按设计在起作用"） */
const FACTORS = [
  ["①位置 61日区间位", "f_pos", -1],
  ["②趋势 20日涨幅", "f_trend", 1],
  ["②站上MA20", "f_ma20", 1],
  ["③量比", "f_vol", 1],
  ["④环节20日(LOO)", "f_chain", -1],
  ["候选·距MA60(fx_dev60)", "fx_dev60", -1],
  ["候选·环节广度", "fx_chainBreadth", 1],
  ["候选·前5日收益", "fx_rev5", -1],
  ["候选·股性30日", "fx_char30", 1]
];

/* 分段：每 60 个交易日一段（从旧到新），最后再给"最近一年"总段 */
function icOver(daysSub, field, h) {
  const per = [];
  daysSub.forEach(d => {
    const pairs = [];
    d.rows.forEach(r => { const x = r[field], y = r["f" + h];
      if (x == null || y == null || !isFinite(x) || !isFinite(y)) return; pairs.push([x, y]); });
    const ic = rankIC(pairs); if (ic != null) per.push(ic);
  });
  const no = []; for (let k = 0; k < per.length; k += h) no.push(per[k]);
  return { ic: r2(mean(per)), t: r2(tstat(per)), ti: r2(tstat(no)), nDays: per.length };
}
const SEG = 60;
const segs = [];
for (let s = 0; s < days.length; s += SEG) {
  const sub = days.slice(s, Math.min(days.length, s + SEG));
  if (sub.length < 20) continue;
  segs.push({ label: cal[sub[0].i].slice(2) + "~" + cal[sub[sub.length - 1].i].slice(2), days: sub });
}
const lastYear = { label: "最近一年", days: days.slice(-240) };

console.log("\n## 各因子 IC 的滚动分段（每段 " + SEG + " 个交易日；ic / 日t / 非重叠t）");
[["最近一年", lastYear]].concat(segs.slice(-6).map(s => [s.label, s])).forEach(x => {
  console.log("\n  【" + x[0] + "】（" + x[1].days.length + " 天）");
  console.log("    " + "因子".padEnd(24) + ["1日", "3日", "5日", "20日"].map(hh => (hh + " ic/t/i").padStart(20)).join(""));
  FACTORS.forEach(f => {
    const cells = [1, 3, 5, 20].map(h => {
      const r = icOver(x[1].days, f[1], h);
      const aligned = (r.ic == null) ? "?" : ((r.ic > 0) === (f[2] > 0) ? "✓" : "✗");
      return (String(r.ic) + " " + String(r.t) + " " + String(r.ti) + " " + aligned).padStart(20);
    });
    console.log("    " + f[0].padEnd(24) + cells.join(""));
  });
});

/* 明确回答：哪些因子在最近一年**与设计方向相反且显著** */
console.log("\n## 判定（最近一年 · 5 日 · |日t| ≥ 2 才算显著）");
FACTORS.forEach(f => {
  const r = icOver(lastYear.days, f[1], 5);
  const design = f[2] > 0 ? "越大越好" : "越小越好";
  const aligned = (r.ic == null) ? null : ((r.ic > 0) === (f[2] > 0));
  const sig = r.t != null && Math.abs(r.t) >= 2;
  console.log("  " + f[0].padEnd(24) + "设计方向「" + design + "」· 实测 IC " + String(r.ic).padStart(7) +
    "（t " + String(r.t).padStart(6) + "）→ " +
    (aligned == null ? "无样本" : (aligned ? "方向一致" : "**方向相反**")) + (sig ? " · 显著" : " · 不显著"));
});
console.log("\n  ⇒ 若某个高分权重因子落在「方向相反 · 显著」，那它在这段时间里是**减分项**；");
console.log("    而改符号属于「同段数据二次假设」（项目纪律禁止），只能登记候选 + 走查协议。");
console.log("\n=== 用时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s ===");
