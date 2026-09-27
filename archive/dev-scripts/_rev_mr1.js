const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* ============================================================================
 * C 轮：均值回归镜像候选 mr1 的**预注册**检验
 *
 * 需求：「按预注册判据检验均值回归方向的候选（改符号 → 四关 → 组合层 → 留出），出结论但不改默认值」
 *
 * ── 预注册（**在跑数之前写死**，不许事后调） ─────────────────────────────────
 * 假设：IC 矩阵实测 ②趋势 / ②站上MA20 / ③量比 在**全部期限**上与设计方向相反
 *       （20 日档总分 t=−2.2 显著），④环节 在 10/20 日 IC 转正且两半段同号。
 *       s1/auto 只是把这些因子的**方向消掉**（trend/vol 反向后与"低位"抵消、④剔除），
 *       并没有把"符号为负"这条**稳定信息**用起来。mr1 就是把它反过来用。
 * 构念：mr1 = { pos:+1, trend:−1, vol:−1, chain:−1 }（**与 s1 的差别在 chain：s1 剔除、mr1 反向**）
 * 主口径：h=3 日（= CFG.PROFILES.short.mainH），top10，池内超额，往返成本 0.30%
 * 切分：holdoutDays = max(120, 12×h)（= CFG.PROMOTION）→ 训练段 200 天、留出段 120 天
 *
 * 判据（全部为**合取**；任一条不过即"不转正"）：
 *   【四关 · 只用训练段】
 *     G1 稳：IC 前后半段同为正
 *     G2 显：|IC| ≥ 0.02
 *     G3 向：IC > 0（与 mr1 的设计方向一致）
 *     G4 独：非重叠窗口 ≥ 12（CFG.PROMOTION.minWindows）
 *   【组合层 · 只在留出段】
 *     G5 留出段 top10 超额 > 0 且 非重叠 t ≥ 2（minTIndep）
 *
 * ⚠ 两条项目原则必须同时出现在结论里：
 *   ① **IC 正 ≠ 组合能赚**（所以 G5 是合取项，不是装饰）；
 *   ② 反向只用**同一段数据**上的符号实测 → 它仍是"同段二次假设"，
 *      所以本脚本**只出结论，不改 CFG.variant 默认值**；转正需要另一段新样本（walk-forward）。
 * 复现：node _rev_mr1.js
 * ==========================================================================*/
"use strict";
const core = require("../../src/core/picks_core.js");
const CFG = core.CFG;

/* ---------- 预注册常量（唯一真相源，脚本里不许再写第二份） ---------- */
const PR = {
  h: CFG.PROFILES.short.mainH,                 // 3
  topN: CFG.PROMOTION.topN,                    // 10
  minIC: 0.02,
  minWindows: CFG.PROMOTION.minWindows,        // 12
  minTIndep: CFG.PROMOTION.minTIndep,          // 2
  minHoldoutDays: CFG.PROMOTION.minHoldoutDays,// 120
  variant: "mr1",
  baseline: "v2"
};
const COST = CFG.roundTripCostPct;

/* ---------- 小统计量（picks_core 未导出 statsOf） ---------- */
function mean(a) { const v = a.filter(x => x != null && isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; }
function sd(a) { const v = a.filter(x => x != null && isFinite(x)); if (v.length < 2) return null; const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) * (x - m), 0) / (v.length - 1)); }
function tOf(a) { const v = a.filter(x => x != null && isFinite(x)); const s = sd(v); return (v.length > 1 && s > 0) ? mean(v) / (s / Math.sqrt(v.length)) : null; }
function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r4(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10000) / 10000; }
function fmt(v) { return v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%"; }
function pct(v, k) { return (v * 100).toFixed(k == null ? 1 : k) + "%"; }

const ctx = core.buildCtx(DATA, {});
if (ctx.error) { console.error("[mr1] " + ctx.error); process.exit(1); }
const n = ctx.n;
console.log("===== mr1（均值回归镜像）预注册检验 =====");
console.log("面板 " + n + " 根 × " + ctx.stocks.length + " 只 · 主口径 " + PR.h + " 日 · top" + PR.topN +
  " · 往返成本 " + COST + "% · 变体 " + PR.variant + " vs 基线 " + PR.baseline);

/* ---------- 面板：两个变体各建一份（同一天、同一池，只有符号表不同） ---------- */
const panelOf = v => core.panelDays(ctx, { variant: v, horizons: [PR.h, 20] });
const P = panelOf(PR.variant), B = panelOf(PR.baseline);
if (P.error || B.error) { console.error("[mr1] " + (P.error || B.error)); process.exit(1); }
const PAN2 = {}; PAN2[PR.variant] = P; PAN2[PR.baseline] = B;
const D = P.days;
console.log("可用面板 " + D.length + " 天（" + D[0].i + ".." + D[D.length - 1].i + "）");

/* 前瞻收益：用整池均值算超额（与面板的 e{h} 同一口径，但这里自己算一份做交叉核对） */
function fwdExc(d, h) {
  const vals = [], rets = [];
  d.rows.forEach(r => {
    const b = ctx.bars[r.code]; if (!b || !Array.isArray(b.c)) return;
    const i = d.i, j = i + h;
    if (j >= b.c.length || !(b.c[i] > 0) || !(b.c[j] > 0)) return;
    const ret = (b.c[j] / b.c[i] - 1) * 100;
    vals.push({ code: r.code, ret: ret, score: r.score }); rets.push(ret);
  });
  if (vals.length < 30) return null;
  const mu = mean(rets);
  return vals.map(x => ({ code: x.code, score: x.score, exc: x.ret - mu, ret: x.ret }));
}

/* ---------- 训练 / 留出 切分（与 CFG.PROMOTION 同一公式） ---------- */
const holdoutDays = Math.max(PR.minHoldoutDays, PR.minWindows * PR.h);
const cutIdx = D.length - holdoutDays;
const trainD = D.slice(0, cutIdx), holdD = D.slice(cutIdx);
const holdIdx = holdD.map(x => x.i);
const trainWin = Math.floor(trainD.length / PR.h), holdWin = Math.floor(holdD.length / PR.h);
console.log("切分（公式 max(" + PR.minHoldoutDays + ", " + PR.minWindows + "×" + PR.h + ") = " + holdoutDays + " 天）：训练段 " +
  trainD.length + " 天 / " + trainWin + " 窗口 · 留出段 " + holdD.length + " 天 / " + holdWin + " 窗口");
if (trainWin < PR.minWindows) { console.error("[mr1] 训练段窗口不足，无法既选因子又留出"); process.exit(1); }

/* ---------- ① 四关（只用训练段） ---------- */
function icSeries(days, h) {
  const per = [];
  days.forEach(d => {
    const f = fwdExc(d, h); if (!f) return;
    const ic = core.rankIC(f.map(x => [x.score, x.exc]));
    if (ic != null) per.push(ic);
  });
  return per;
}
const trIC = icSeries(trainD, PR.h);
const mid = Math.floor(trIC.length / 2);
const icAll = mean(trIC), ic1 = mean(trIC.slice(0, mid)), ic2 = mean(trIC.slice(mid));
const icT = tOf(trIC);
const noOverlap = []; for (let i = 0; i < trIC.length; i += PR.h) noOverlap.push(trIC[i]);
const icTIndep = tOf(noOverlap);
const G1 = (ic1 != null && ic2 != null && ic1 > 0 && ic2 > 0);
const G2 = (icAll != null && Math.abs(icAll) >= PR.minIC);
const G3 = (icAll != null && icAll > 0);
const G4 = (trainWin >= PR.minWindows);
console.log("\n【四关 · 训练段 " + trainD.length + " 天】");
console.log("  日级 rank-IC = " + r4(icAll) + "（前半 " + r4(ic1) + " / 后半 " + r4(ic2) + "）· 日级 t = " + r2(icT) +
  " · 非重叠 t = " + r2(icTIndep) + "（n=" + noOverlap.length + "）");
console.log("  G1 稳（两半段同为正）  : " + (G1 ? "过" : "**不过**"));
console.log("  G2 显（|IC| ≥ " + PR.minIC + "） : " + (G2 ? "过" : "**不过**") + "（|IC| = " + (icAll == null ? "—" : Math.abs(icAll).toFixed(4)) + "）");
console.log("  G3 向（IC > 0）        : " + (G3 ? "过" : "**不过**"));
console.log("  G4 独（窗口 ≥ " + PR.minWindows + "）  : " + (G4 ? "过" : "**不过**") + "（" + trainWin + "）");
const fourGate = G1 && G2 && G3 && G4;

/* ---------- ② 组合层（只在留出段）+ 同段 v2 基线 ----------
 * ★ 口径：**项目头条口径 = top10 新进组（连榜 ≤1 天）**，直接复用 core.wfSeries / core.wfStats
 *   （= walkforward 用的同一对函数）。第一版这里用「全部 top10 行」算，得到 +0.26%，
 *   而同一批天按新进组口径是别的数 —— 两者不可比，且会被误当成协议口径。 */
function newGroup(key, idxSet, MID) {
  const ser = core.wfSeries(PAN2[key], PR.h, ctx).filter(x => idxSet.indexOf(PAN2[key].days[x.di].i) >= 0);
  return Object.assign({ series: ser }, core.wfStats(ser, PR.h, MID));
}
function statOf(P) {
  const v = P.series.map(x => x.exc).filter(x => x != null);
  const half = Math.floor(P.series.length / 2);
  const pool = a => { const z = []; a.forEach(x => z.push.apply(z, x.vals)); return z; };
  return { days: P.days, mean: P.mean, t: P.t, net: P.mean == null ? null : P.mean - COST,
    nIndep: P.nIndep, tIndep: P.tIndep, windows: P.windows,
    h1: mean(pool(P.series.slice(0, half))), h2: mean(pool(P.series.slice(half))) };
}
const portMR = newGroup("mr1", holdIdx, holdIdx.length);
const portV2 = newGroup("v2", holdIdx, holdIdx.length);
const sMR = statOf(portMR), sV2 = statOf(portV2);
console.log("\n【组合层 · 只算留出段（这段没参与过任何选择）· **top" + PR.topN + " 新进组**（项目头条口径）】");
console.log("  口径      top" + PR.topN + " 池内超额   净(扣" + COST + "%)   日级t    非重叠t(n)      前半 / 后半");
console.log("  " + PR.variant.padEnd(9) + fmt(sMR.mean).padStart(11) + fmt(sMR.net).padStart(12) +
  String(r2(sMR.t)).padStart(9) + ("  " + r2(sMR.tIndep) + " (n=" + sMR.nIndep + ")").padStart(16) +
  ("   " + fmt(sMR.h1) + " / " + fmt(sMR.h2)).padEnd(20));
console.log("  " + PR.baseline.padEnd(9) + fmt(sV2.mean).padStart(11) + fmt(sV2.net).padStart(12) +
  String(r2(sV2.t)).padStart(9) + ("  " + r2(sV2.tIndep) + " (n=" + sV2.nIndep + ")").padStart(16) +
  ("   " + fmt(sV2.h1) + " / " + fmt(sV2.h2)).padEnd(20));
const G5 = (sMR.mean != null && sMR.mean > 0 && sMR.tIndep != null && sMR.tIndep >= PR.minTIndep);
console.log("  G5 留出段超额 > 0 且 非重叠 t ≥ " + PR.minTIndep + " : " + (G5 ? "过" : "**不过**"));

/* ---------- ③ 稳健性：全样本 + 各期限的符号（诊断，不作判据） ---------- */
console.log("\n【诊断 · 各期限 rank-IC（全样本，方向是否为负稳定）】");
const hs = CFG.horizons;
console.log("  变体        " + hs.map(h => (h + "日").padStart(10)).join(""));
[PR.variant, PR.baseline].forEach(v => {
  const PD = v === PR.variant ? P : B;
  const cells = hs.map(h => {
    const p = []; PD.days.forEach(d => { const f = fwdExc(d, h); if (!f) return; const ic = core.rankIC(f.map(x => [x.score, x.exc])); if (ic != null) p.push(ic); });
    return r4(mean(p));
  });
  console.log("  " + v.padEnd(11) + cells.map(c => String(c).padStart(10)).join(""));
});

/* ---------- ④ 归因：是哪个符号翻转带来的 ---------- */
console.log("\n【归因 · 四个因子（按设计方向）的 rank-IC —— 回答「改善来自哪一项」】");
const facIC = core.factorIC(ctx, { horizons: [PR.h, 20] });
[PR.h, 20].forEach(h => {
  console.log("  " + h + " 日档：");
  ["pos", "trend", "ma20", "vol", "chain"].forEach(k => {
    const x = (facIC.factors[k] || {}).byH ? facIC.factors[k].byH[h] : null;
    if (!x) return;
    console.log("    " + facIC.factors[k].label.padEnd(20) + " IC " + String(r4(x.ic)).padStart(9) +
      "  设计方向 " + (x.aligned === true ? "一致" : x.aligned === false ? "**相反**" : "—") +
      "  两半段 " + (x.sameSign === true ? "同号" : x.sameSign === false ? "反号" : "—"));
  });
});

/* ---------- 结论 ---------- */
const pass = fourGate && G5;
console.log("\n===== 判决（判据全部合取）=====");
console.log("  四关 " + (fourGate ? "过" : "**未过**") + " · 组合层留出 " + (G5 ? "过" : "**未过**") + " → **" +
  (pass ? "符合预注册判据（可提请人工复核转正）" : "不转正") + "**");
console.log("  ⚠ 无论结论如何：本检验的「反符号」依据来自**同一段数据**，属同段二次假设；" +
  "CFG.variant 默认值**未被改动**，转正需要另一段新样本（walk-forward 协议）。");
console.log("\n复现：node _rev_mr1.js");
