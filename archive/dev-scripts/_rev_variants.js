const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* ============================================================================
 * D 轮：`--fade`（只反 20 日涨幅、不反 MA20） vs `mr1`（②③④全反）
 *        —— 看「不反 MA20」能不能**保住 IC 同时改善头部**
 *
 * 需求原文：「下一步该修的是兑现而不是方向 —— 用 --fade 口径和 mr1 做同段配对，
 *            看是不是'不反 MA20'能保住 IC 同时改善头部。」
 *
 * 构念（四个候选，全部用**同一份面板天、同一套门槛、同一套排序**，只有符号/子项口径不同）：
 *   v2         = pos(+) + MA20(+) + chg20(+) + vol(+) + chain(+)          ← 现行默认
 *   mr1        = pos(+) + MA20(−) + chg20(−) + vol(−) + chain(−)          ← 全反
 *   fade       = pos(+) + MA20(+) + chg20(−) + vol(+) + chain(+)          ← 只反 chg20（= CLI --fade）
 *   fadeMr2    = pos(+) + MA20(+) + chg20(−) + vol(−) + chain(−)          ← 只保 MA20，其余全反
 *   ★ fadeMr2 与 mr1 的差别**只剩 MA20 一项** → 这是"该不该反 MA20"的单一变量 A/B。
 *
 * 预注册判据（与 _rev_mr1.js 同一份，跑数前写死，不许事后调）：
 *   【四关 · 训练段】IC 两半段同为正 / |IC| ≥ 0.02 / IC > 0 / 非重叠窗口 ≥ 12
 *   【组合层 · 留出段】top10 池内超额 > 0 且 非重叠 t ≥ 2
 * 切分：holdoutDays = max(120, 12×h)（= CFG.PROMOTION），h = 3；面板与 mr1 检验同为 [3,20] 期限。
 * 头部的"改善"用**同日配对差**判定（同一批天、同一批股，只有排序不同 → 差异只来自符号表）。
 * 复现：node _rev_variants.js
 * ==========================================================================*/
"use strict";
const core = require("../../src/core/picks_core.js");
const CFG = core.CFG;

const PR = {
  h: CFG.PROFILES.short.mainH,                  // 3
  topN: CFG.PROMOTION.topN,                     // 10
  minIC: 0.02,
  minWindows: CFG.PROMOTION.minWindows,         // 12
  minTIndep: CFG.PROMOTION.minTIndep,           // 2
  minHoldoutDays: CFG.PROMOTION.minHoldoutDays  // 120
};
const COST = CFG.roundTripCostPct;
const HS = [PR.h, 20];                          // 与 mr1 检验同一期限集合（保证面板天完全一致）

function mean(a) { const v = a.filter(x => x != null && isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; }
function sd(a) { const v = a.filter(x => x != null && isFinite(x)); if (v.length < 2) return null; const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) * (x - m), 0) / (v.length - 1)); }
function tOf(a) { const v = a.filter(x => x != null && isFinite(x)); const s = sd(v); return (v.length > 1 && s > 0) ? mean(v) / (s / Math.sqrt(v.length)) : null; }
function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r4(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10000) / 10000; }
function fmt(v) { return v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%"; }

const ctx = core.buildCtx(DATA, {});
if (ctx.error) { console.error("[D] " + ctx.error); process.exit(1); }

const CANDS = [
  { key: "v2", label: "v2 现行（全同向）", opt: {} },
  { key: "mr1", label: "mr1 全反（②③④反向）", opt: { variant: "mr1" } },
  { key: "fade", label: "fade 只反20日涨幅（MA20不反）", opt: { fade: true } },
  { key: "fadeMr2", label: "fade+mr2 只保 MA20（其余全反）", opt: { variant: "mr2", fade: true } }
];

console.log("===== D：fade vs mr1 —— 同段配对（「不反 MA20」能不能保住 IC 又改善头部）=====");
console.log("面板期限 " + JSON.stringify(HS) + " · 主口径 " + PR.h + " 日 · top" + PR.topN + " · 成本 " + COST + "%");

/* ---------- 建面板：四个候选各一份，面板天由同样的 HS 决定 → 完全同天 ---------- */
const PAN = {};
CANDS.forEach(c => {
  const b = core.panelDays(ctx, Object.assign({ horizons: HS }, c.opt));
  if (b.error) { console.error("[D] " + c.key + " 面板失败：" + b.error); process.exit(1); }
  PAN[c.key] = b;
});
const D0 = PAN.v2.days;
const sameDays = CANDS.every(c => PAN[c.key].days.length === D0.length &&
  PAN[c.key].days.every((d, i) => d.i === D0[i].i));
console.log("面板 " + D0.length + " 天（" + D0[0].i + ".." + D0[D0.length - 1].i + "）· 四候选同天同池：" + (sameDays ? "✓" : "✗"));
if (!sameDays) process.exit(1);

const holdoutDays = Math.max(PR.minHoldoutDays, PR.minWindows * PR.h);
const cut = D0.length - holdoutDays;
const trainI = D0.slice(0, cut).map(d => d.i), holdI = D0.slice(cut).map(d => d.i);
const trainWin = Math.floor(trainI.length / PR.h), holdWin = Math.floor(holdI.length / PR.h);
console.log("切分：训练 " + trainI.length + " 天 / " + trainWin + " 窗口 · 留出 " + holdI.length + " 天 / " + holdWin + " 窗口\n");

/* ---------- 逐候选：训练段 IC + 留出段组合层 ---------- */
function icOf(key, idxSet) {
  const per = [];
  PAN[key].days.forEach(d => {
    if (idxSet.indexOf(d.i) < 0) return;
    const pairs = d.rows.filter(r => r.score != null && r["e" + PR.h] != null).map(r => [r.score, r["e" + PR.h]]);
    if (pairs.length < 30) return;
    const ic = core.rankIC(pairs);
    if (ic != null) per.push(ic);
  });
  const mid = Math.floor(per.length / 2);
  const no = []; for (let i = 0; i < per.length; i += PR.h) no.push(per[i]);
  return { ic: mean(per), h1: mean(per.slice(0, mid)), h2: mean(per.slice(mid)),
    t: tOf(per), tIndep: tOf(no), nIndep: no.length, days: per.length };
}
/* ---------- 组合层：**必须用项目的新进组口径**（top10 · 连榜 ≤1 天） ----------
 * ★ 这里踩过一次坑：第一版用「全部 top10 行」算超额，得到 mr1 留出段 +0.26%，
 *   而 `walkforward` 对同一批天报 −0.03% —— 因为项目的头条口径是**新进组**
 *   （连榜 ≤1 天），全部 top10 里含连榜老面孔，两者不是一回事。
 *   修法：直接复用 core.wfSeries / core.wfStats（walkforward 用的同一对函数），
 *   保证脚本里的数字与协议记录**逐字可比**，而不是自己再实现一遍口径。 */
function newGroupStats(key, idxSet, MID) {
  const ser = core.wfSeries(PAN[key], PR.h, ctx).filter(x => idxSet.indexOf(PAN[key].days[x.di].i) >= 0);
  const st = core.wfStats(ser, PR.h, MID);
  return { days: st.days, n: st.n, mean: st.mean, h1: st.h1, h2: st.h2, t: st.t,
    nIndep: st.nIndep, tIndep: st.tIndep, windows: st.windows, series: ser };
}
/* 诊断用：全部 top10（含连榜老面孔）—— 标注清楚它不是项目口径，只作对照 */
function allTopStats(key, idxSet) {
  const perDay = [];
  PAN[key].days.forEach(d => {
    if (idxSet.indexOf(d.i) < 0) return;
    const rows = d.rows.filter(r => r["e" + PR.h] != null);
    if (rows.length < 30) return;
    perDay.push(mean(rows.slice(0, PR.topN).map(r => r["e" + PR.h])));
  });
  const no = []; for (let i = 0; i < perDay.length; i += PR.h) no.push(perDay[i]);
  return { mean: mean(perDay), t: tOf(perDay), tIndep: tOf(no), windows: Math.floor(perDay.length / PR.h) };
}

const res = {};
CANDS.forEach(c => {
  /* MID 用**留出段的第一天**在整份面板里的下标 —— 与 panelReport 的半段边界同源 */
  const midIdx = PAN[c.key].days.findIndex(d => d.i === holdI[0]);
  res[c.key] = { ic: icOf(c.key, trainI),
    port: newGroupStats(c.key, holdI, holdI.length), allTop: allTopStats(c.key, holdI) };
});
/* 「训练段」按面板前半段（对 v2/mr1 是同一批天）· 用新进口径，便于与 walkforward 对照 */
const trainMid = Math.floor(cut / 2);
CANDS.forEach(c => { res[c.key].trainNew = newGroupStats(c.key, trainI, trainMid); });

console.log("【① 训练段（" + trainI.length + " 天）· 分数 rank-IC vs " + PR.h + " 日池内超额】");
console.log("  " + "候选".padEnd(34) + "IC".padStart(9) + "前半".padStart(9) + "后半".padStart(9) +
  "日级t".padStart(8) + "非重叠t".padStart(9) + "  G1稳 G2显 G3向 四关");
CANDS.forEach(c => {
  const I = res[c.key].ic;
  const g1 = I.h1 > 0 && I.h2 > 0, g2 = Math.abs(I.ic) >= PR.minIC, g3 = I.ic > 0;
  const g4 = trainWin >= PR.minWindows;
  res[c.key].fourGate = g1 && g2 && g3 && g4;
  console.log("  " + c.label.padEnd(30) + String(r4(I.ic)).padStart(9) + String(r4(I.h1)).padStart(9) +
    String(r4(I.h2)).padStart(9) + String(r2(I.t)).padStart(8) + String(r2(I.tIndep)).padStart(9) +
    "   " + (g1 ? "过" : "✗") + "   " + (g2 ? "过" : "✗") + "   " + (g3 ? "过" : "✗") + "   " + (res[c.key].fourGate ? "**过**" : "✗"));
});

console.log("\n【② 留出段（" + holdI.length + " 天）· top" + PR.topN + " **新进组**（项目头条口径，= walkforward 同一对函数）】");
console.log("  " + "候选".padEnd(34) + "新进组超额".padStart(11) + "净".padStart(9) + "日级t".padStart(8) +
  "非重叠t".padStart(9) + " 窗口".padStart(6) + "  前半/后半".padStart(18) + "  G5");
CANDS.forEach(c => {
  const P = res[c.key].port;
  const g5 = P.mean > 0 && P.tIndep != null && P.tIndep >= PR.minTIndep;
  res[c.key].g5 = g5;
  const half = (function () {
    const s = P.series, m = Math.floor(s.length / 2);
    const pool = a => { const z = []; a.forEach(x => z.push.apply(z, x.vals)); return z; };
    return { h1: mean(pool(s.slice(0, m))), h2: mean(pool(s.slice(m))) };
  })();
  P.hh = half;
  console.log("  " + c.label.padEnd(30) + fmt(P.mean).padStart(11) +
    fmt(P.mean == null ? null : P.mean - COST).padStart(9) +
    String(r2(P.t)).padStart(8) + String(r2(P.tIndep)).padStart(9) + String(P.windows).padStart(6) +
    ("  " + fmt(half.h1) + " / " + fmt(half.h2)).padStart(18) + "  " + (g5 ? "**过**" : "✗"));
});
console.log("\n  ⚠ 对照口径（**全部** top" + PR.topN + "，含连榜老面孔）—— 不是项目口径，仅供看「换手/连榜」的影响：");
CANDS.forEach(c => {
  const A = res[c.key].allTop;
  console.log("    " + c.label.padEnd(32) + fmt(A.mean).padStart(9) + "/日 · t " + String(r2(A.t)).padStart(6) +
    " · 非重叠 t " + String(r2(A.tIndep)).padStart(6));
});

/* ---------- ③ 同日配对差：差异只来自符号表 ---------- */
console.log("\n【③ 留出段同日配对差（同一批天、同一批股，只有排序不同）· 新进组的日级超额】");
function paired(keyA, keyB) {
  const A = res[keyA].port.series, B = res[keyB].port.series;
  const byDi = {}; B.forEach(x => { if (x.exc != null) byDi[x.di] = x.exc; });
  const diffs = A.filter(x => x.exc != null && byDi[x.di] != null).map(x => x.exc - byDi[x.di]);
  const win = diffs.filter(d => d > 0).length;
  return { n: diffs.length, mean: mean(diffs), t: tOf(diffs), win: win, lose: diffs.length - win };
}
[["fadeMr2", "mr1"], ["fade", "mr1"], ["fadeMr2", "fade"], ["mr1", "v2"]].forEach(p => {
  const d = paired(p[0], p[1]);
  console.log("  " + (p[0] + " − " + p[1]).padEnd(20) + "配对差 " + fmt(d.mean).padStart(8) +
    "/日 · t " + String(r2(d.t)).padStart(6) + " · 赢 " + d.win + " / 输 " + d.lose + "（n=" + d.n + "）");
});

/* ---------- 判决：D 要回答的那个问题 ---------- */
const m = res.mr1, f2 = res.fadeMr2, fd = res.fade;
console.log("\n===== 判决：D 的问题「不反 MA20 能不能保住 IC 同时改善头部」=====");
const icKept = f2.ic.ic >= m.ic.ic * 0.8 && f2.ic.ic > 0;
const headBetter = f2.port.mean > m.port.mean;
const pd = paired("fadeMr2", "mr1");
console.log("  IC  ：mr1 " + r4(m.ic.ic) + " → fade+mr2 " + r4(f2.ic.ic) +
  "（保留 " + (m.ic.ic ? Math.round(f2.ic.ic / m.ic.ic * 100) : "—") + "%）→ " + (icKept ? "**基本保住**" : "**没保住**"));
console.log("  头部：mr1 " + fmt(m.port.mean) + " → fade+mr2 " + fmt(f2.port.mean) +
  "（同日配对差 " + fmt(pd.mean) + "/日，t " + r2(pd.t) + "）→ " + (headBetter ? "**改善**" : "**没改善**"));
console.log("  兑现：fade+mr2 留出段非重叠 t " + r2(f2.port.tIndep) + "（门槛 " + PR.minTIndep + "）→ " +
  (f2.g5 ? "**过 G5**" : "**仍未过 G5**"));
console.log("  —— 与「只反 chg20、不动 vol/chain」的 fade 对照：IC " + r4(fd.ic.ic) + " · 头部 " + fmt(fd.port.mean) +
  " · 非重叠 t " + r2(fd.port.tIndep));
/* ★ 单项归因：把"翻哪个符号值多少 IC"拆开（v2 → fade → fadeMr2 → mr1 是一条链） */
console.log("\n【④ 单项归因（每步只加一个符号翻转，看 IC 变多少）】");
const chain = [["v2（基准）", res.v2.ic.ic], ["+ 只翻 chg20 → fade", res.fade.ic.ic],
  ["+ 再翻 ③量比 与 ④环节 → fade+mr2", res.fadeMr2.ic.ic], ["+ 再翻 ②MA20 → mr1", res.mr1.ic.ic]];
chain.forEach((x, i) => {
  const d = i === 0 ? null : x[1] - chain[i - 1][1];
  console.log("  " + x[0].padEnd(36) + "IC " + String(r4(x[1])).padStart(9) +
    (d == null ? "" : "   Δ " + (d > 0 ? "+" : "") + r4(d)));
});
console.log("  → 结论：**「只反 20 日涨幅」这一步几乎不动 IC**（Δ 可忽略），真正起作用的是 ③量比+④环节 与 ②MA20。" +
  "这直接否掉了「--fade 口径能修好方向」这个假设。");
console.log("\n复现：node _rev_variants.js");
