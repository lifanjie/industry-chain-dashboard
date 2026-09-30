const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * _lead_timing.js — 「提前建仓 / 加仓 / 减仓」的实测研究（研究脚本，不进部署包）
 *
 * 要回答的问题（用户原话）："目前的选股都是资金进场之后，但是轮动太快了，
 *   我希望提前预测可以建仓或者加仓、减仓的时机。"
 *
 * 三个研究：
 *   ① 事件研究：**资金进场事件**在 t 时点能不能被提前看到？（P(事件 | 状态) / P(事件) 的 lift）
 *   ② 提前建仓 vs 追资金：同一批数据上，"资金还没来但结构到位"的前瞻超额 vs "资金已进场"，
 *      按**次日开盘入场**（可实现）算，并扣往返成本 0.30%
 *   ③ 减仓提前量：现有退出信号（破 MA5 / 破 MA20 / 获利盘极高 / 集中度发散 / 连续净流出）
 *      相对**局部顶部**是提前还是滞后？省下多少回撤？
 *
 * 数据（都已在本机）：
 *   daily_bars_long.js  600 天 OHLCV（与 DATES_LONG 按位对齐）
 *   cyq_bars_long.js    600 天筹码（获利比例 / 90% 集中度）
 *   flows_long.js       300 天个股资金流（新浪 netamount + r0_net；日期已由涨跌幅验证 lag=0）
 *
 * 口径纪律（与项目一致）：
 *   · 前瞻收益一律**次日开盘入场**（资金流当晚才知道 ⇒ 收盘价入场不可实现）
 *   · 超额 = 个股收益 − 当日全池等权均值（池内相对口径）
 *   · t 按**日**算（同日多只高度相关，按股票日算会把 t 高估数倍）
 *   · 报两半段与独立窗口（天数 ÷ 期限），G3 要求 ≥12
 *   · 结论不上线：任何一格不达标就如实写不达标
 *
 * 用法：node _lead_timing.js [--minn 30] [--h 1,3,5,10] [--zon 1.0]
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "../..");
const args = process.argv.slice(2);
/* ★ N292：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**这项研究跑起来之前**停住。
 *   它跑完一定会写出研究件（`OUTJ`，无条件）且全程数分钟 ⇒ 旧形状下敲错一个字母会静默重算一遍。 */
const KNOWN = ["--minn", "--zon", "--zev", "--zpre", "--quiet", "--h", "--cluster-k", "--boot", "--fdr", "--fullmin", "--help", "-h"]; const _g = require("../../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/dev/_lead_timing.js [--minn N] [--h 1,3,5,10] [--zon X] [--zev X] [--zpre X] [--quiet N] [--cluster-k N] [--boot N] [--fdr Q] [--fullmin N]"); if (_g.exit !== null) process.exit(_g.exit);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseFloat(args[i + 1]) : d; };
const MINN = gi("--minn", 30);                 /* 单日单组最少只数 */
const ZON = gi("--zon", 1.0);                  /* "资金已进场"的 z 阈值（组合层用） */
const ZEV = gi("--zev", 2.0);                  /* 事件研究：触发阈值（更严，避免"每天都算进场"） */
const ZPRE = gi("--zpre", 1.0);                /* 事件研究：此前 QUIET 日内不允许超过这个 z */
const QUIET = gi("--quiet", 10);               /* 事件研究：静默期长度 */
const HS = String(gi("--h", "1,3,5,10")).split(",").map(Number);
const COST = 0.30;                             /* 往返成本 % */
const CLUSTER_K = gi("--cluster-k", 20);       /* 事件簇合并距离（交易日） */
const BOOT_B = gi("--boot", 2000);             /* block bootstrap 次数（重采样**股票**，不是样本点） */
const FDR_Q = gi("--fdr", 0.10);               /* BH 的 q 值 */
/* 确定性伪随机（线性同余）：bootstrap 必须可复现 —— 用 Math.random 会让同一份数据两次跑出不同区间，
 * 而"换一次随机种子直到显著"是不该被允许的操作。 */
let _seed = 20260917;
const rnd = () => { _seed = (_seed * 1103515245 + 12345) % 2147483648; return _seed / 2147483648; };

const B = require(path.join(DATA, "daily_bars_long.js"));
const C = require(path.join(DATA, "cyq_bars_long.js"));
const F = require(path.join(DATA, "flows_long.js")).FLOWS_LONG;
const DATES = B.DATES_LONG, BARS = B.DAILY_BARS_LONG, CYQ = C.CYQ_BARS_LONG;
const N = DATES.length;
const idxOf = {}; DATES.forEach((d, i) => { idxOf[d] = i; });

/* ---------- 对齐：把"按日期的资金流"投到 bars 的下标轴上 ---------- */
const FLOW = {};                               /* code -> {i: [main, super]} */
let flowDays = 0, aligned = 0, outside = 0;
Object.keys(F).forEach(code => {
  const m = {};
  F[code].forEach(row => {
    const i = idxOf[row[0]];
    if (i == null) { outside++; return; }
    m[i] = [row[1], row[2]];
    aligned++;
  });
  FLOW[code] = m;
});
const flowDaySet = {};
Object.keys(FLOW).forEach(c => Object.keys(FLOW[c]).forEach(i => flowDaySet[i] = 1));
flowDays = Object.keys(flowDaySet).length;
const iFlow0 = Math.min.apply(null, Object.keys(flowDaySet).map(Number));
const iFlow1 = Math.max.apply(null, Object.keys(flowDaySet).map(Number));
console.log("=== 0. 数据与对齐 ===");
console.log("DATES_LONG " + N + " 天（" + DATES[0] + " ~ " + DATES[N - 1] + "）");
console.log("资金流 " + Object.keys(F).length + " 只 / " + flowDays + " 个交易日；对齐进 bars 轴 " + aligned +
  " 条，落在轴外 " + outside + " 条");
console.log("对齐后的资金流窗口：idx " + iFlow0 + "~" + iFlow1 + "（" + DATES[iFlow0] + " ~ " + DATES[iFlow1] + "）");
/* ★ 有效覆盖：并集跨度 ≠ 有效样本。实测：532 个日期里只有 300 天覆盖 ≥700 只
 * （另外 232 天来自**一只**末日停更的票）⇒ 所有资金流类结论的有效天数应按 300 算。
 * 不写这一段，就会把"532 天面板"写进文档 —— 那是把并集当成了样本量。 */
const dayCov = {};
Object.keys(FLOW).forEach(c => Object.keys(FLOW[c]).forEach(i => dayCov[i] = (dayCov[i] || 0) + 1));
const FULL_MIN = gi("--fullmin", 700);
const fullDays = Object.keys(dayCov).map(Number).filter(i => dayCov[i] >= FULL_MIN).sort((a, b) => a - b);
console.log("覆盖 ≥" + FULL_MIN + " 只的交易日：**" + fullDays.length + " 天**（" + DATES[fullDays[0]] + " ~ " +
  DATES[fullDays[fullDays.length - 1]] + "）← 资金流类结论的**有效样本量**，不是并集跨度 " + flowDays + " 天");
console.log("筹码 " + Object.keys(CYQ).length + " 只 / " + C.CYQ_BARS_META_LONG.days + " 天");

/* ---------- 逐股因子（按 bars 下标） ---------- */
function factorsFor(code) {
  const b = BARS[code], q = CYQ[code], f = FLOW[code];
  if (!b || !Array.isArray(b.c) || !b.c.length) return null;
  const c = b.c, v = b.v, o = b.o, h = b.h, l = b.l;
  const out = new Array(N).fill(null);
  for (let i = 21; i < N - 1; i++) {
    if (!(c[i] > 0) || !(c[i - 1] > 0)) continue;
    const fr = f ? f[i] : null;
    const row = {};
    /* —— 资金流（结构性：至少要 20 天才有均值基准；事件用当日 z） —— */
    if (fr) {
      let s = 0, n = 0;
      for (let j = i - 19; j <= i; j++) { const x = f[j]; if (x) { s += Math.abs(x[0]); n++; } }
      if (n >= 15 && s > 0) {
        const base = s / n;
        row.z = fr[0] / base;
        let s5 = 0, c5 = 0, pos5 = 0;
        for (let j = i - 4; j <= i; j++) { const x = f[j]; if (x) { s5 += x[0]; c5++; if (x[0] > 0) pos5++; } }
        if (c5 === 5) { row.z5 = s5 / (5 * base); row.pos5 = pos5; row.flow5 = (row.z + row.z5) / 2; }
        let zs = 0, zn = 0;
        for (let j = i - 4; j <= i; j++) {
          const x = f[j];
          if (!x) continue;
          let ss = 0, nn = 0;
          for (let k = j - 19; k <= j; k++) { const y = f[k]; if (y) { ss += Math.abs(y[0]); nn++; } }
          if (nn >= 15 && ss > 0) { zs += x[0] / (ss / nn); zn++; }
        }
        if (zn >= 4) row.zavg5 = zs / zn;      /* 近 5 日"资金强度"的均值（<0 = 资金还没来） */
      }
    }
    /* —— 量能：缩量/放量（5 日 / 20 日均量） —— */
    if (Array.isArray(v)) {
      let s5 = 0, n5 = 0, s20 = 0, n20 = 0;
      for (let j = i - 19; j <= i; j++) { const x = v[j]; if (x > 0) { s20 += x; n20++; if (j > i - 5) { s5 += x; n5++; } } }
      if (n5 === 5 && n20 >= 15 && s20 > 0) row.volr = (s5 / 5) / (s20 / n20);
    }
    /* —— 位置：61 日区间位（用最高/最低价，与记分卡同源） —— */
    if (Array.isArray(h) && Array.isArray(l)) {
      let mx = -Infinity, mn = Infinity, ok = true;
      for (let j = i - 60; j <= i; j++) { if (!(h[j] > 0) || !(l[j] > 0)) { ok = false; break; } mx = Math.max(mx, h[j]); mn = Math.min(mn, l[j]); }
      if (ok && mx > mn) row.pos61 = (c[i] - mn) / (mx - mn);
    }
    /* —— 趋势：距 MA60 偏离、前 5 日收益 —— */
    if (i >= 60) {
      let s = 0, ok = true;
      for (let j = i - 59; j <= i; j++) { if (!(c[j] > 0)) { ok = false; break; } s += c[j]; }
      if (ok) row.dev60 = (c[i] / (s / 60) - 1) * 100;
    }
    if (i >= 5 && c[i - 5] > 0) row.ret5 = (c[i] / c[i - 5] - 1) * 100;
    /* —— 筹码：获利比例、集中度 20 日变化 —— */
    if (q && Array.isArray(q.w) && q.w[i] != null) {
      row.w = q.w[i] / 10;
      if (i >= 20 && q.k[i] != null && q.k[i - 20] != null) row.tk20 = (q.k[i] - q.k[i - 20]) / 10;
    }
    /* —— 前瞻收益：次日开盘入场，持 h 日（收盘出） —— */
    row._o = o[i + 1] > 0 ? o[i + 1] : null;
    if (row._o) {
      HS.forEach(hh => {
        const j = i + hh;
        if (j < N && c[j] > 0) row["r" + hh] = (c[j] / row._o - 1) * 100;
      });
    }
    out[i] = row;
  }
  return out;
}

console.log("\n逐股计算因子…");
const FAC = {};
let okN = 0;
Object.keys(BARS).forEach(code => {
  const a = factorsFor(code);
  if (a) { FAC[code] = a; okN++; }
});
const CODES = Object.keys(FAC);
console.log("完成：" + okN + " 只");

/* ---------- 面板：按日聚合（只保留有资金流的交易日） ---------- */
function poolMean(i, key) {
  let s = 0, n = 0;
  CODES.forEach(c => { const r = FAC[c][i]; if (r && r[key] != null) { s += r[key]; n++; } });
  return n >= MINN ? { m: s / n, n: n } : null;
}
/* 每日：全池均值（超额基准） */
const POOL = {};
for (let i = iFlow0; i <= iFlow1; i++) {
  const o = {};
  HS.forEach(h => { const p = poolMean(i, "r" + h); if (p) o["r" + h] = p.m; });
  POOL[i] = o;
}

function stats(xs) {
  const a = xs.filter(v => v != null && isFinite(v));
  if (!a.length) return { n: 0, mean: null, t: null };
  const m = a.reduce((s, v) => s + v, 0) / a.length;
  if (a.length < 2) return { n: a.length, mean: m, t: null };
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / (a.length - 1));
  return { n: a.length, mean: m, t: sd > 0 ? m / (sd / Math.sqrt(a.length)) : null };
}
const pct = v => (v == null ? "  —   " : ((v > 0 ? "+" : "") + v.toFixed(2) + "%").padStart(7));
const num = v => (v == null ? "  —  " : v.toFixed(2).padStart(6));

/* ---------- 统计工具：BH 校正与近似 p 值（常规公式，写出来是为了让人能复核） ---------- */
function erf(x) {                              /* Abramowitz–Stegun 7.1.26，误差 < 1.5e-7 */
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
const normCdf = z => 0.5 * (1 + erf(z / Math.SQRT2));
const twoSidedP = z => 2 * (1 - normCdf(Math.abs(z)));
function twoPropP(x1, n1, x0, n0) {            /* 两比例 z 检验（合并方差） */
  if (!(n1 > 0) || !(n0 > 0)) return 1;
  const p = (x1 + x0) / (n1 + n0);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n0));
  return se > 0 ? twoSidedP((x1 / n1 - x0 / n0) / se) : 1;
}
function chiSq2x2(a, b, c, d) {
  const n = a + b + c + d;
  const den = (a + b) * (c + d) * (a + c) * (b + d);
  return den > 0 ? n * Math.pow(a * d - b * c, 2) / den : 0;
}
const chi2P = chi2 => twoSidedP(Math.sqrt(Math.max(0, chi2)));   /* 1 自由度：χ² = z² */
const tP = t => (t == null ? 1 : twoSidedP(t));
function bhAdjust(tests, q) {                  /* Benjamini–Hochberg */
  const arr = tests.slice().sort((a, b) => a.p - b.p);
  const m = arr.length;
  let kMax = -1;
  arr.forEach((t, i) => { t.q = Math.min(1, t.p * m / (i + 1)); if (t.p <= q * (i + 1) / m) kMax = i; });
  for (let i = m - 2; i >= 0; i--) arr[i].q = Math.min(arr[i].q, arr[i + 1].q);
  return { m: m, all: arr, pass: kMax >= 0 ? arr.slice(0, kMax + 1) : [] };
}

/* 对"某状态下每日命中组"做日级序列统计（超额 = 组内均值 − 当日全池均值）
 * minN：单日最少只数。稀疏事件（资金进场起点每天只有 ~7 只）必须放宽到 3，
 * 否则整段样本都被"单日不足 30 只"过滤掉 —— 那就不是没信号，而是**方法把样本扔了**。 */
function groupSeries(pred, h, minN, dayOk) {
  const need = minN == null ? MINN : minN;
  const daily = [], hits = [];
  for (let i = iFlow0; i <= iFlow1; i++) {
    if (dayOk && !dayOk(i)) continue;
    const base = POOL[i] && POOL[i]["r" + h];
    if (base == null) continue;
    let s = 0, n = 0;
    CODES.forEach(c => {
      const r = FAC[c][i];
      if (!r || r["r" + h] == null) return;
      if (!pred(r, i, c)) return;
      s += r["r" + h]; n++;
    });
    if (n < need) continue;
    daily.push(s / n - base);
    hits.push(n);
  }
  if (daily.length < 20) return { days: daily.length, ok: false };
  const st = stats(daily);
  const mid = Math.floor(daily.length / 2);
  const h1 = stats(daily.slice(0, mid)).mean, h2 = stats(daily.slice(mid)).mean;
  return { days: daily.length, indep: Math.round(daily.length / h), exc: st.mean, t: st.t,
    h1: h1, h2: h2, same: (h1 > 0) === (h2 > 0), net: st.mean - COST,
    avgHits: hits.reduce((a, b) => a + b, 0) / hits.length, ok: true };
}
/* 每日按 score 排序取 topN（与项目的"每日 top10"同档位）；filterFn 可选（先筛再排） */
function rankSeries(scoreFn, topN, h, filterFn, dayOk) {
  const daily = [], hits = [];
  for (let i = iFlow0; i <= iFlow1; i++) {
    if (dayOk && !dayOk(i)) continue;
    const base = POOL[i] && POOL[i]["r" + h];
    if (base == null) continue;
    const arr = [];
    CODES.forEach(c => {
      const r = FAC[c][i];
      if (!r || r["r" + h] == null) return;
      if (filterFn && !filterFn(r, i, c)) return;
      const s = scoreFn(r, i, c);
      if (s == null || !isFinite(s)) return;
      arr.push([s, r["r" + h]]);
    });
    if (arr.length < topN) continue;
    arr.sort((a, b) => b[0] - a[0]);
    let s = 0; for (let k = 0; k < topN; k++) s += arr[k][1];
    daily.push(s / topN - base);
    hits.push(topN);
  }
  if (daily.length < 20) return { days: daily.length, ok: false };
  const st = stats(daily);
  const mid = Math.floor(daily.length / 2);
  const h1 = stats(daily.slice(0, mid)).mean, h2 = stats(daily.slice(mid)).mean;
  return { days: daily.length, indep: Math.round(daily.length / h), exc: st.mean, t: st.t,
    h1: h1, h2: h2, same: (h1 > 0) === (h2 > 0), net: st.mean - COST,
    avgHits: topN, ok: true };
}
function showRow(label, r) {
  if (!r.ok) { console.log("  " + label.padEnd(26) + "样本不足（" + r.days + " 天）"); return; }
  console.log("  " + label.padEnd(26) + String(r.days).padStart(4) + " 天 /" + String(r.indep).padStart(3) + " 窗" +
    "  开盘exc " + pct(r.exc) + "  净 " + pct(r.net) + "  日级t " + num(r.t) +
    "  前半 " + pct(r.h1) + "  后半 " + pct(r.h2) + (r.same ? "  同号" : "  **反号**") +
    "  均命中 " + r.avgHits.toFixed(0) + " 只");
}

/* ---------- ① 事件研究：资金进场事件能不能被提前看到 ---------- */
console.log("\n=== 1. 事件研究：\"资金进场\"能否被提前预测 ===");
console.log("事件定义（**进场起点**，不是随便一个正流入日）：z ≥ " + ZEV + " 且此前 " + QUIET + " 日没有出现过 z ≥ " + ZPRE + "；");
console.log("          \"t 之后 5 日内启动\" = 前瞻窗口 (t, t+5] 内至少发生一次 —— 这是要预测的目标。");
const W = 5;
const isEvent = (c, i) => {
  const r = FAC[c][i]; if (!r || r.z == null || r.z < ZEV) return false;
  const f = FLOW[c];
  for (let j = i - QUIET; j < i; j++) {
    const x = f[j];
    if (!x) continue;
    let s = 0, n = 0;
    for (let k = j - 19; k <= j; k++) { const y = f[k]; if (y) { s += Math.abs(y[0]); n++; } }
    if (n >= 15 && s > 0 && x[0] / (s / n) >= ZPRE) return false;
  }
  return true;
};
let baseHit = 0, baseN = 0;
for (let i = iFlow0; i <= iFlow1 - W; i++) {
  CODES.forEach(c => {
    const r = FAC[c][i]; if (!r || r.z == null) return;
    baseN++;
    let started = false;
    for (let j = i + 1; j <= i + W && j <= iFlow1; j++) { if (isEvent(c, j)) { started = true; break; } }
    if (started) baseHit++;
  });
}
const baseRate = baseHit / baseN;
console.log("基准发生率 P(未来 5 日内启动资金进场) = " + (baseRate * 100).toFixed(1) + "%（样本 " + baseN + " 个股日）");
const STATES = [
  ["缩量(量比<0.85)", r => r.volr != null && r.volr < 0.85],
  ["放量(量比>1.3)", r => r.volr != null && r.volr > 1.3],
  ["位置低(61日<0.35)", r => r.pos61 != null && r.pos61 < 0.35],
  ["位置高(61日>0.7)", r => r.pos61 != null && r.pos61 > 0.7],
  ["距MA60<0（超跌）", r => r.dev60 != null && r.dev60 < 0],
  ["获利盘<30%", r => r.w != null && r.w < 30],
  ["获利盘>70%", r => r.w != null && r.w > 70],
  ["集中度收敛(20日)", r => r.tk20 != null && r.tk20 < 0],
  ["集中度发散(20日)", r => r.tk20 != null && r.tk20 > 0],
  ["前5日跌(<0)", r => r.ret5 != null && r.ret5 < 0],
  ["资金未到(5日z均值<0)", r => r.zavg5 != null && r.zavg5 < 0],
  ["资金连续流出(5日0天正)", r => r.pos5 === 0],
  ["缩量+低位+资金未到", r => r.volr != null && r.volr < 0.85 && r.pos61 != null && r.pos61 < 0.35 && r.zavg5 != null && r.zavg5 < 0]
];
console.log("\n状态（t 日）→ 未来 5 日内**启动**资金进场的概率 / 相对基准的 lift：");
console.log("  " + "状态".padEnd(24) + "命中率    lift    样本(个股日)");
STATES.forEach(([label, pred]) => {
  let hitN = 0, n = 0;
  for (let i = iFlow0; i <= iFlow1 - W; i++) {
    CODES.forEach(c => {
      const r = FAC[c][i]; if (!r || r.z == null) return;
      if (!pred(r)) return;
      n++;
      for (let j = i + 1; j <= i + W && j <= iFlow1; j++) { if (isEvent(c, j)) { hitN++; break; } }
    });
  }
  const rate = n ? hitN / n : null;
  console.log("  " + label.padEnd(24) + (rate == null ? "  —  " : (rate * 100).toFixed(1) + "%").padStart(6) +
    "   " + (rate == null || !baseRate ? " — " : (rate / baseRate).toFixed(2) + "×").padStart(6) + "   " + String(n).padStart(8));
});

/* ---------- ② 提前建仓 vs 追资金 ---------- */
console.log("\n=== 2. 提前建仓 vs 追资金（次日开盘入场 · 池内超额 · 扣往返成本 " + COST + "%） ===");
const GRP = [
  ["A 提前：资金未到+缩量+低位", r => r.zavg5 != null && r.zavg5 < 0 && r.volr != null && r.volr < 0.85 && r.pos61 != null && r.pos61 < 0.35],
  ["A2 提前：资金未到+超跌", r => r.zavg5 != null && r.zavg5 < 0 && r.dev60 != null && r.dev60 < -10],
  ["A3 提前：资金未到+获利盘<30", r => r.zavg5 != null && r.zavg5 < 0 && r.w != null && r.w < 30],
  ["A4 提前：缩量+低位（不看资金）", r => r.volr != null && r.volr < 0.85 && r.pos61 != null && r.pos61 < 0.35],
  ["B 追资金：z≥1（资金已进场）", r => r.z != null && r.z >= ZON],
  ["B2 追资金：5日z均值>0.5", r => r.zavg5 != null && r.zavg5 > 0.5],
  ["C 基线：全池", () => true]
];
HS.forEach(h => {
  console.log("\n── 持有 " + h + " 日 ──");
  GRP.forEach(([label, pred]) => showRow(label, groupSeries(pred, h)));
});

/* ---------- ④ 两步建仓：先满足"埋伏条件"、再等资金确认 ---------- */
console.log("\n=== 4. 两步建仓：「埋伏条件 → 资金确认」vs 纯追资金 vs 纯埋伏 ===");
console.log("入场点统一为**事件日的次日开盘**（资金流当晚才知道 ⇒ 次日开盘才是拿得到的价格）");
const AState = r => r.volr != null && r.volr < 0.85 && r.pos61 != null && r.pos61 < 0.35 && r.zavg5 != null && r.zavg5 < 0;
const preDays = (code, i, k) => {
  for (let j = i - k; j < i; j++) { const x = FAC[code][j]; if (x && AState(x) && x.z != null) return true; }
  return false;
};
const G4 = [
  ["纯埋伏（A 状态当日，无确认）", (r, i, c) => AState(r)],
  ["纯追资金（任意进场起点）", (r, i, c) => isEvent(c, i)],
  ["★ 埋伏后 5 日内资金确认", (r, i, c) => isEvent(c, i) && preDays(c, i, 5)],
  ["★ 埋伏后 10 日内资金确认", (r, i, c) => isEvent(c, i) && preDays(c, i, 10)],
  ["对照：无埋伏的资金确认", (r, i, c) => isEvent(c, i) && !preDays(c, i, 10)]
];
HS.forEach(h => {
  console.log("\n── 持有 " + h + " 日 ──");
  G4.forEach(([label, pred]) => showRow(label, groupSeries(pred, h, 3)));
});
/* 同档位对照：每日 top10（与项目"每日 top10"同一口径，这才可比） */
console.log("\n── 同档位对照：每日 top10（次日开盘入场） ──");
HS.forEach(h => {
  console.log("\n  持有 " + h + " 日：");
  showRow("追资金 top10（按当日 z）", rankSeries(r => r.z, 10, h));
  showRow("追资金 top10（按 5日z均值）", rankSeries(r => r.zavg5, 10, h));
  showRow("提前 top10（缩量+低位里最冷）", rankSeries(r => -(r.zavg5 == null ? 0 : r.zavg5), 10, h,
    r => r.volr != null && r.volr < 0.85 && r.pos61 != null && r.pos61 < 0.35));
  showRow("提前 top10（缩量+低位+低获利盘）", rankSeries(r => (r.w == null ? 50 : 50 - r.w) + (r.volr == null ? 0 : (1 - r.volr) * 20), 10, h,
    r => r.volr != null && r.volr < 0.85 && r.pos61 != null && r.pos61 < 0.35 && r.w != null && r.w < 40));
});

/* ---------- ⑤ 加仓时机：首仓（资金确认日）之后，什么状态预示"还有第二段" ---------- */
console.log("\n=== 5. 加仓时机：首仓后第 3 个交易日的状态 → 第二段 vs 失败 ===");
console.log("首仓 = 资金进场起点（z≥" + ZEV + " 且此前 " + QUIET + " 日静默）的**次日开盘**买入；");
console.log("决策点 d = 首仓后第 3 个交易日；从 d 的**次日开盘**起算前瞻（加仓只能这样落地）。");
/* 事件日集合 */
const EPI = [];                                        /* {code, e, d} */
CODES.forEach(code => {
  const f = FLOW[code]; if (!f) return;
  for (let i = iFlow0 + 1; i <= iFlow1 - 15; i++) {
    if (!isEvent(code, i)) continue;
    if (!FAC[code][i + 1] || !FAC[code][i + 3]) continue;
    EPI.push({ code: code, e: i, d: i + 3 });
  }
});
console.log("首仓事件样本 " + EPI.length + " 个（" + new Set(EPI.map(x => x.code)).size + " 只）");
/* 决策点状态 */
function addStates(ep) {
  const b = BARS[ep.code], q = CYQ[ep.code], f = FLOW[ep.code];
  const c = b.c, o = b.o, v = b.v, i = ep.d;
  const st = {};
  const firstOpen = o[ep.e + 1];
  st.retSince = firstOpen > 0 ? (c[i] / firstOpen - 1) * 100 : null;      /* 首仓后浮盈 */
  let zs = 0, zn = 0;
  for (let j = ep.e + 1; j <= i; j++) {
    const x = f[j]; if (!x) continue;
    let s = 0, n = 0;
    for (let k = j - 19; k <= j; k++) { const y = f[k]; if (y) { s += Math.abs(y[0]); n++; } }
    if (n >= 15 && s > 0) { zs += x[0] / (s / n); zn++; }
  }
  st.zKeep = zn >= 2 ? zs / zn : null;                                    /* 首仓后资金是否持续 */
  if (Array.isArray(v)) {
    let s5 = 0, n5 = 0, s20 = 0, n20 = 0;
    for (let j = i - 19; j <= i; j++) { const x = v[j]; if (x > 0) { s20 += x; n20++; if (j > i - 5) { s5 += x; n5++; } } }
    st.volr = (n5 === 5 && n20 >= 15 && s20 > 0) ? (s5 / 5) / (s20 / n20) : null;
  }
  let ma20 = 0, ok = true;
  for (let j = i - 19; j <= i; j++) { if (!(c[j] > 0)) { ok = false; break; } ma20 += c[j]; }
  st.aboveMa20 = ok && c[i] > ma20 / 20;
  if (q && q.k[i] != null && q.k[ep.e] != null) st.kDelta = (q.k[i] - q.k[ep.e]) / 10;   /* 集中度变化（负=收敛） */
  if (q && q.w[i] != null) st.w = q.w[i] / 10;
  /* 结果：从 d 的次日开盘起，10 日内 MFE / MAE 与终值 */
  const entry = o[i + 1];
  if (entry > 0) {
    let mx = -Infinity, mn = Infinity;
    for (let j = i + 1; j <= Math.min(N - 1, i + 10); j++) { if (c[j] > 0) { mx = Math.max(mx, c[j]); mn = Math.min(mn, c[j]); } }
    st.mfe = (mx / entry - 1) * 100;
    st.mae = (mn / entry - 1) * 100;
    st.f10 = c[Math.min(N - 1, i + 10)] > 0 ? (c[Math.min(N - 1, i + 10)] / entry - 1) * 100 : null;
  }
  return st;
}
const EPS = EPI.map(ep => { const st = addStates(ep); return { ep: ep, st: st }; })
  .filter(x => x.st.f10 != null && x.st.zKeep != null);
const contRate = EPS.filter(x => x.st.mfe >= 5 && x.st.mae > -6).length / Math.max(1, EPS.length);
console.log("基准：首仓后第 3 日起 10 日内「延续」（MFE ≥ +5% 且 MAE > −6%）的比例 = " + (contRate * 100).toFixed(1) +
  "%（样本 " + EPS.length + "）");
const ADDST = [
  ["资金持续（首仓后 z 均值>0）", x => x.st.zKeep > 0],
  ["资金转弱（z 均值<0）", x => x.st.zKeep < 0],
  ["缩量整理（量比<0.95）", x => x.st.volr != null && x.st.volr < 0.95],
  ["仍站上 MA20", x => x.st.aboveMa20 === true],
  ["跌破 MA20", x => x.st.aboveMa20 === false],
  ["筹码收敛（集中度下降）", x => x.st.kDelta != null && x.st.kDelta < 0],
  ["筹码发散", x => x.st.kDelta != null && x.st.kDelta > 0],
  ["获利盘未过热（<70%）", x => x.st.w != null && x.st.w < 70],
  ["获利盘过热（>85%）", x => x.st.w != null && x.st.w > 85],
  ["首仓后浮盈 0~10%", x => x.st.retSince != null && x.st.retSince >= 0 && x.st.retSince <= 10],
  ["首仓后浮亏", x => x.st.retSince != null && x.st.retSince < 0]
];
/* 前瞻：从决策点次日开盘入场，10 日（用已算好的 f10 序列不方便做池内超额，这里改用统一口径重算） */
function addForward(x) {
  const b = BARS[x.ep.code], o = b.o;
  const entry = o[x.ep.d + 1];
  if (!(entry > 0)) return null;
  const out = {};
  HS.forEach(h => {
    const j = x.ep.d + h;
    if (j < N && b.c[j] > 0) out["a" + h] = (b.c[j] / entry - 1) * 100;
  });
  return out;
}
EPS.forEach(x => { x.fw = addForward(x); });
console.log("\n状态（决策点 d）→ 延续比例 / lift / 从 d 次日开盘起的前瞻池内超额（扣成本 " + COST + "%）");
console.log("  " + "状态".padEnd(26) + "延续率   lift   样本   1日净    3日净    5日净   10日净   平均MAE(10日)");
ADDST.forEach(([label, pred]) => {
  const sub = EPS.filter(x => pred(x));
  if (sub.length < 30) { console.log("  " + label.padEnd(26) + " 样本不足（" + sub.length + "）"); return; }
  const rate = sub.filter(x => x.st.mfe >= 5 && x.st.mae > -6).length / sub.length;
  const cols = HS.map(h => {
    const daily = [];
    for (let i = iFlow0; i <= iFlow1; i++) {
      const base = POOL[i] && POOL[i]["r" + h];
      if (base == null) continue;
      let s = 0, n = 0;
      sub.forEach(x => { if (x.ep.d === i && x.fw && x.fw["a" + h] != null) { s += x.fw["a" + h]; n++; } });
      if (n < 2) continue;
      daily.push(s / n - base);
    }
    const st = stats(daily);
    return st.mean == null ? "  —  " : (((st.mean - COST > 0 ? "+" : "") + (st.mean - COST).toFixed(2) + "%").padStart(7)) + (daily.length < 20 ? "?" : " ");
  });
  const mae = sub.reduce((s, x) => s + x.st.mae, 0) / sub.length;
  console.log("  " + label.padEnd(26) + (rate * 100).toFixed(1).padStart(5) + "%  " +
    (rate / contRate).toFixed(2).padStart(5) + "×  " + String(sub.length).padStart(5) + "  " +
    cols.join(" ") + "   " + mae.toFixed(2).padStart(7) + "%");
});
console.log("\n（净额后带 ? = 有效天数 <20，只能当参考；加仓决策点的样本天然比建仓少）");
/* 日级配对：同一天里「资金持续」组 vs 「资金转弱」组 的平均前瞻超额（G3 的配对口径） */
(function () {
  let w = 0, l = 0, n = 0, sumD = 0;
  for (let i = iFlow0; i <= iFlow1; i++) {
    const base = POOL[i] && POOL[i]["r10"];
    if (base == null) continue;
    let s1 = 0, n1 = 0, s2 = 0, n2 = 0;
    EPS.forEach(x => {
      if (x.ep.d + 10 > N) return;
      const b = BARS[x.ep.code], o = b.o, c = b.c;
      const entry = o[x.ep.d + 1], j = x.ep.d + 10;
      if (!(entry > 0) || !(c[j] > 0) || x.ep.d !== i) return;
      const ret = (c[j] / entry - 1) * 100;
      if (x.st.zKeep > 0) { s1 += ret; n1++; } else { s2 += ret; n2++; }
    });
    if (n1 < 2 || n2 < 2) continue;
    const d = (s1 / n1) - (s2 / n2);
    n++; sumD += d;
    if (d > 0) w++; else if (d < 0) l++;
  }
  console.log("  日级配对（资金持续 vs 资金转弱，10 日）：可配对 " + n + " 天，持续更好的 " + w + " 天 / 更差 " + l +
    " 天（" + (w / Math.max(1, w + l) * 100).toFixed(1) + "%），平均差 " + (sumD / Math.max(1, n)).toFixed(2) + "pp");
})();

/* ---------- ⑥ 减仓：量化「省下多少回撤」 ---------- */
console.log("\n=== 6. 减仓量化：信号之后 10 日的池内超额与最大不利偏移（次日开盘起算） ===");
console.log("读法：好的减仓信号应当 **10 日超额为负**（后面确实更差）且 **MAE 明显大于全池**（后面确实更深）。");
function sigForward(fire, label) {
  const daily = [], maes = [], mfes = [], excs = [];
  const byDay = {};
  CODES.forEach(code => {
    const b = BARS[code], c = b.c, o = b.o;
    if (!Array.isArray(c)) return;
    for (let s = iFlow0 + 21; s <= iFlow1 - 11; s++) {
      const r = FAC[code][s];
      if (!r) continue;
      if (!fire(code, s)) continue;
      const entry = o[s + 1];
      if (!(entry > 0)) continue;
      const j = s + 10;
      if (!(c[j] > 0)) continue;
      let mn = Infinity, mx = -Infinity;
      for (let k = s + 1; k <= j; k++) { if (c[k] > 0) { mn = Math.min(mn, c[k]); mx = Math.max(mx, c[k]); } }
      const ret = (c[j] / entry - 1) * 100;
      const base = POOL[s] && POOL[s]["r10"];
      if (base == null) continue;
      (byDay[s] = byDay[s] || []).push(ret - base);
      maes.push((mn / entry - 1) * 100); mfes.push((mx / entry - 1) * 100); excs.push(ret - base);
    }
  });
  Object.keys(byDay).forEach(d => { if (byDay[d].length >= 3) daily.push(byDay[d].reduce((a, b) => a + b, 0) / byDay[d].length); });
  const st = stats(daily);
  console.log("  " + label.padEnd(20) + "样本 " + String(excs.length).padStart(6) + " · 有效天 " + String(daily.length).padStart(4) +
    " · 10日超额均值 " + pct(st.mean) + "（t " + num(st.t) + "）" +
    " · 平均 MAE " + pct(maes.reduce((a, b) => a + b, 0) / Math.max(1, maes.length)) +
    " · 平均 MFE " + pct(mfes.reduce((a, b) => a + b, 0) / Math.max(1, mfes.length)));
  return st;
}
/* 全池基线（同样从当日开盘算 10 日） */
(function () {
  const maes = [], mfes = [];
  CODES.forEach(code => {
    const b = BARS[code], c = b.c, o = b.o;
    if (!Array.isArray(c)) return;
    for (let s = iFlow0 + 21; s <= iFlow1 - 11; s += 7) {          /* 每 7 天抽一格，够估基线 */
      if (!FAC[code][s]) continue;
      const entry = o[s + 1], j = s + 10;
      if (!(entry > 0) || !(c[j] > 0)) continue;
      let mn = Infinity, mx = -Infinity;
      for (let k = s + 1; k <= j; k++) { if (c[k] > 0) { mn = Math.min(mn, c[k]); mx = Math.max(mx, c[k]); } }
      maes.push((mn / entry - 1) * 100); mfes.push((mx / entry - 1) * 100);
    }
  });
  console.log("  " + "（全池基线）".padEnd(18) + "样本 " + String(maes.length).padStart(6) + " · 有效天    — " +
    " · 10日超额均值 " + pct(0) + "（t    —） · 平均 MAE " + pct(maes.reduce((a, b) => a + b, 0) / maes.length) +
    " · 平均 MFE " + pct(mfes.reduce((a, b) => a + b, 0) / mfes.length));
})();
sigForward((code, s) => { const q = CYQ[code]; return q && q.w[s] != null && q.w[s] / 10 > 90; }, "获利盘>90%");
sigForward((code, s) => { const c = BARS[code].c, m = maAt(c, s, 5); return m != null && c[s] < m; }, "收盘破 MA5");
sigForward((code, s) => { const c = BARS[code].c, m = maAt(c, s, 20); return m != null && c[s] < m; }, "收盘破 MA20");
sigForward((code, s) => { const q = CYQ[code]; return q && s >= 20 && q.k[s] != null && q.k[s - 20] != null && (q.k[s] - q.k[s - 20]) / 10 > 3; }, "集中度发散>3pp");

/* ---------- ⑦ 台账输入：top-N 三档一致性与日级胜负（供证据等级计算） ---------- */
console.log("\n=== 7. 台账输入：追资金规则的 G3/G4 数字（三档一致性 + 日级胜负） ===");
HS.forEach(h => {
  const rows = [];
  [10, 30, 100].forEach(n => rows.push([n, rankSeries(r => r.z, n, h)]));
  const dirs = rows.map(([n, r]) => (r.ok ? (r.exc > 0 ? "+" : "−") : "?"));
  console.log("  持有 " + h + " 日：" + rows.map(([n, r]) => "top" + n + (r.ok ? pct(r.exc) + "(t" + num(r.t).trim() + ",净" + pct(r.net) + ")" : "样本不足")).join("  ") +
    "  ⇒ 三档方向 " + dirs.join("/") + (new Set(dirs).size === 1 ? " 一致" : " **不一致**"));
});
/* 日级胜负：top10 超额 >0 的天数 vs <0 的天数（G3 的日级配对口径） */
(function () {
  const daily = [];
  for (let i = iFlow0; i <= iFlow1; i++) {
    const base = POOL[i] && POOL[i].r3;
    if (base == null) continue;
    const arr = [];
    CODES.forEach(c => { const r = FAC[c][i]; if (!r || r.r3 == null || r.z == null) return; arr.push([r.z, r.r3]); });
    if (arr.length < 10) continue;
    arr.sort((a, b) => b[0] - a[0]);
    let s = 0; for (let k = 0; k < 10; k++) s += arr[k][1];
    daily.push(s / 10 - base);
  }
  const w = daily.filter(v => v > 0).length, l = daily.filter(v => v < 0).length;
  console.log("  日级配对（追资金 top10 @3 日）：胜 " + w + " 天 / 负 " + l + " 天（" + (w / (w + l) * 100).toFixed(1) + "%）");
})();

/* ---------- ③ 减仓提前量：退出信号 vs 局部顶部（提前率 + **误报率**） ---------- */
console.log("\n=== 3. 减仓提前量：退出信号相对顶部是提前还是滞后 ===");
console.log("为什么必须同时报误报率：一个「每次顶部前都响」的信号如果**每次上涨中也响**，它就是噪声 ——");
console.log("只看「98% 提前」会被骗。所以这里对每个信号报：顶部前命中率 与 上涨途中误报率。\n");
/* 定义：顶部 = ±10 日内的最高收盘；上涨途中 = 未来 10 日内收盘还在创新高（不是顶） */
function maAt(c, j, n) { if (j < n) return null; let s = 0; for (let k = j - n + 1; k <= j; k++) { if (!(c[k] > 0)) return null; s += c[k]; } return s / n; }
const SIGS = [
  ["破MA5", (code, j) => { const c = BARS[code].c, m = maAt(c, j, 5); return m != null && c[j] < m && maAt(c, j - 1, 5) != null && c[j - 1] >= maAt(c, j - 1, 5); }],
  ["破MA20", (code, j) => { const c = BARS[code].c, m = maAt(c, j, 20); return m != null && c[j] < m && maAt(c, j - 1, 20) != null && c[j - 1] >= maAt(c, j - 1, 20); }],
  ["获利盘>90%", (code, j) => { const q = CYQ[code]; return q && q.w[j] != null && q.w[j] / 10 > 90; }],
  ["集中度发散>3pp", (code, j) => { const q = CYQ[code]; return q && j >= 20 && q.k[j] != null && q.k[j - 20] != null && (q.k[j] - q.k[j - 20]) / 10 > 3; }],
  ["资金由正转负", (code, j) => { const f = FLOW[code]; if (!f) return false; const a = f[j], b = f[j - 1]; return !!(a && b && a[0] < 0 && b[0] >= 0); }]
];
/* 通用评估：对"顶部"与"上涨途中"两类时点，看信号在 [t-8, t] 内是否触发 */
function evalSignal(fire, isTop) {
  let topHit = 0, topN = 0, upHit = 0, upN = 0, leadSum = 0, leadN = 0;
  CODES.forEach(code => {
    const c = BARS[code].c;
    if (!Array.isArray(c)) return;
    for (let i = 25; i < Math.min(N - 12, iFlow1); i++) {
      if (!(c[i] > 0)) continue;
      /* 是不是局部顶（±10 日最高） */
      let top = true;
      for (let j = i - 10; j <= i + 10; j++) { if (j < 0 || j >= N) continue; if (c[j] > c[i]) { top = false; break; } }
      /* 是不是"上涨途中"：未来 10 日内还在创新高（且不是顶） */
      let up = false;
      if (!top) { for (let j = i + 1; j <= i + 10 && j < N; j++) { if (c[j] > c[i]) { up = true; break; } } }
      if (!top && !up) continue;                       /* 下跌途中不参与（那不是"该不该减"的问题） */
      let first = null;
      for (let j = Math.max(25, i - 8); j <= i; j++) { if (fire(code, j)) { first = j; break; } }
      if (top) { topN++; if (first != null) { topHit++; leadSum += i - first; leadN++; } }
      else { upN++; if (first != null) upHit++; }
    }
  });
  return { topN, topHit, upN, upHit, lead: leadN ? leadSum / leadN : null };
}
console.log("  " + "信号".padEnd(16) + "顶部前命中率        上涨中误报率       平均提前   判别力");
SIGS.forEach(([label, fire]) => {
  const r = evalSignal(fire, true);
  const hit = r.topN ? r.topHit / r.topN : 0, fa = r.upN ? r.upHit / r.upN : 0;
  /* 判别力 = 命中率 − 误报率（>0 才说明"顶部前更容易响"，=0 就是与上涨途中一样频繁） */
  const edge = hit - fa;
  console.log("  " + label.padEnd(16) +
    (hit * 100).toFixed(1).padStart(6) + "% (" + r.topHit + "/" + r.topN + ")" +
    (fa * 100).toFixed(1).padStart(12) + "% (" + r.upHit + "/" + r.upN + ")" +
    (r.lead == null ? "   —  " : (r.lead.toFixed(1) + " 日").padStart(10)) +
    ((edge > 0 ? "  +" : "  ") + (edge * 100).toFixed(1) + "pp").padStart(12));
});
console.log("\n⚠ 读法：判别力 = 顶部前命中率 − 上涨途中误报率。接近 0 就是「两边一样频繁」，");
console.log("   即该信号没有「顶部附近更危险」的信息（它只是在描述波动），不能当提前减仓的依据。");

/* =============================================================================
 * ⑧ 事件簇去重 + 按股票 block bootstrap（L26 的核心）
 *
 * 为什么必须做：上一节的样本单位是**股票日**，而顶部/上涨途中的判定用的是 ±10 日窗口
 * —— 同一只票的一轮上涨会被重复计入十几次，同一次回撤也被计入十几次。
 * 名义样本 14464 个顶部 / 361671 个上涨点，**独立事件数远小于此**，
 * 所以 +18.2pp 的"区间"根本没有意义（上一轮已如实标注）。
 * 做法：同一只票间隔 < K(=20) 日的同类点合并为**一个簇**（顶部簇取簇内最高收盘为代表），
 * 统计单位变成簇；区间用**按股票重采样**的 block bootstrap（重采样股票、不是样本点）。
 * ==========================================================================*/
console.log("\n=== 8. 事件簇去重（K=" + CLUSTER_K + " 日）+ 按股票 block bootstrap（" + BOOT_B + " 次） ===");
/* ★ 去重的口径：**以簇代表点为锚**（不是"与上一个点"比）。
 * 为什么必须这样：上涨点在时间上几乎**逐日连续**，若按"与上一个点间隔 ≤K 就并入"做链式合并，
 * 整段连续点会被串成**一个**簇（实测：570 个连续点 → 1 簇，代表点落在第 0 天）。
 * 于是"上涨簇"只剩 792 个 ≈ 每股 1 个、且系统性地落在样本最前面（资金流数据还没开始的地方）
 * ⇒ 资金类信号的误报率会算成 0/792。**锚式合并**（与簇代表点比）才能给出"至少相隔 K 日"的独立样本。
 * 自检：连续 570 个点 ⇒ 链式 1 簇 / 锚式 28 簇（`_lead_timing.js` 里有一条对照打印）。 */
function clustersOf(points, K, c, pickHigh) {
  const out = [];
  points.forEach(i => {
    const cur = out[out.length - 1];
    if (cur && i - cur.rep <= K) { if (pickHigh && c[i] > c[cur.rep]) cur.rep = i; }
    else out.push({ rep: i, last: i });
  });
  return out.map(x => x.rep);
}
/* 一次性算出每只票的簇级计数（再 bootstrap 就只是算术，不用重算） */
const CCNT = {};                       /* code -> {topN, upN, sig:{label:{topHit,upHit,leadSum,leadN}}} */
const CL = {};                         /* 信号 -> 簇级统计（每只票一条） */
SIGS.forEach(([label]) => CL[label] = {});
let clusterTotal = 0, upClusterTotal = 0;
/* ★ 自检用的两个收集器：簇代表点落在哪一天、有多少落在资金流覆盖之前。
 * "去重后"如果代表点系统性地挤在样本最前面，那些需要资金流的信号会把误报率算成 0 —— 必须能自己看见。 */
const TOP_REPS = [], UP_REPS = [];
/* 口径对照（写进文档的一句话证据）：连续 570 个点，链式合并只剩 1 簇，锚式合并给 28 簇 */
(function () {
  const cont = []; for (let i = 0; i < 570; i++) cont.push(i);
  const chain = (pts, K) => { const out = []; pts.forEach(i => { const cur = out[out.length - 1]; if (cur && i - cur.last <= K) cur.last = i; else out.push({ rep: i, last: i }); }); return out.length; };
  console.log("口径对照：连续 570 个点 → 链式合并 " + chain(cont, 20) + " 簇 / 锚式合并 " + clustersOf(cont, 20, cont, false).length + " 簇");
})();
CODES.forEach(code => {
  const c = BARS[code].c;
  if (!Array.isArray(c)) return;
  const topPts = [], upPts = [];
  const hi = Math.min(N - 12, iFlow1);
  for (let i = 25; i < hi; i++) {
    if (!(c[i] > 0)) continue;
    let top = true;
    for (let j = i - 10; j <= i + 10; j++) { if (j < 0 || j >= N) continue; if (c[j] > c[i]) { top = false; break; } }
    if (top) { topPts.push(i); continue; }
    for (let j = i + 1; j <= i + 10 && j < N; j++) { if (c[j] > c[i]) { upPts.push(i); break; } }
  }
  const topReps = clustersOf(topPts, CLUSTER_K, c, true);
  const upReps = clustersOf(upPts, CLUSTER_K, c, false);
  clusterTotal += topReps.length; upClusterTotal += upReps.length;
  topReps.forEach(i => TOP_REPS.push(i)); upReps.forEach(i => UP_REPS.push(i));
  const rec = { topN: topReps.length, upN: upReps.length, sig: {} };
  SIGS.forEach(([label, fire]) => {
    let topHit = 0, upHit = 0, leadSum = 0, leadN = 0;
    topReps.forEach(rep => {
      let first = null;
      for (let j = Math.max(25, rep - 8); j <= rep; j++) { if (fire(code, j)) { first = j; break; } }
      if (first != null) { topHit++; leadSum += rep - first; leadN++; }
    });
    upReps.forEach(rep => {
      for (let j = Math.max(25, rep - 8); j <= rep; j++) { if (fire(code, j)) { upHit++; break; } }
    });
    rec.sig[label] = { topHit: topHit, upHit: upHit, leadSum: leadSum, leadN: leadN };
  });
  CCNT[code] = rec;
  SIGS.forEach(([label]) => { CL[label][code] = rec.sig[label]; });
});
/* 合并一组股票的簇级计数 → 命中率/误报率/判别力 */
function pooledClusters(list, label) {
  let th = 0, tn = 0, uh = 0, un = 0, leadSum = 0, leadN = 0;
  list.forEach(code => {
    const r = CCNT[code]; if (!r) return;
    const s = r.sig[label];
    th += s.topHit; uh += s.upHit; leadSum += s.leadSum; leadN += s.leadN;
    tn += r.topN; un += r.upN;
  });
  const hit = tn ? th / tn : 0, fa = un ? uh / un : 0;
  return { hit: hit, fa: fa, edge: hit - fa, topN: tn, upN: un, lead: leadN ? leadSum / leadN : null };
}
console.log("去重后：顶部簇 **" + clusterTotal + "** 个 / 上涨簇 **" + upClusterTotal + "** 个" +
  "（未去重：14464 / 361671 ⇒ 名义样本被放大了 " + (14464 / clusterTotal).toFixed(1) + "× / " + (361671 / upClusterTotal).toFixed(1) + "×）");
/* ★ 自检：代表点的**日期分布**。链式合并的坑就是让代表点全挤在样本开头（见 clustersOf 注释），
 * 表现为"上涨簇只有 792 个、且几乎都在资金流覆盖之前" ⇒ 资金类信号误报率算成 0。这条打印就是防线。 */
(function () {
  const med = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const before = UP_REPS.filter(i => i < iFlow0).length;
  console.log("  自检·代表点日期：顶部簇中位 " + DATES[med(TOP_REPS)] + "（n=" + TOP_REPS.length + "）" +
    " / 上涨簇中位 " + DATES[med(UP_REPS)] + "（n=" + UP_REPS.length + "）");
  console.log("  自检·上涨簇落在资金流覆盖（" + DATES[iFlow0] + "）之前的比例：" +
    (before / UP_REPS.length * 100).toFixed(1) + "%（" + before + "/" + UP_REPS.length + "）" +
    (before / UP_REPS.length > 0.2 ? "  ⚠ 过高 ⇒ 依赖资金流的信号会得到假的 0 误报率，结论不可用" : "  ✓ 覆盖正常"));
})();
console.log("\n  " + "信号".padEnd(16) + "簇级命中率        簇级误报率       判别力     bootstrap 95% 区间（按股票重采样）");
const CLUSTER_EDGE = {};
SIGS.forEach(([label]) => {
  const base = pooledClusters(CODES, label);
  const edges = [];
  for (let b = 0; b < BOOT_B; b++) {
    const samp = new Array(CODES.length);
    for (let k = 0; k < CODES.length; k++) samp[k] = CODES[(rnd() * CODES.length) | 0];
    edges.push(pooledClusters(samp, label).edge);
  }
  edges.sort((a, b) => a - b);
  const lo = edges[Math.floor(BOOT_B * 0.025)], hi = edges[Math.floor(BOOT_B * 0.975)];
  CLUSTER_EDGE[label] = { point: base.edge, lo: lo, hi: hi, topN: base.topN, upN: base.upN };
  console.log("  " + label.padEnd(16) +
    (base.hit * 100).toFixed(1).padStart(6) + "% (" + Math.round(base.hit * base.topN) + "/" + base.topN + ")" +
    (base.fa * 100).toFixed(1).padStart(12) + "% (" + Math.round(base.fa * base.upN) + "/" + base.upN + ")" +
    ((base.edge > 0 ? "+" : "") + (base.edge * 100).toFixed(1) + "pp").padStart(10) +
    /* ★ "区间不含 0" 不能只看 lo>0：像破 MA5 这种**显著为负**的信号 lo/hi 都 <0，
     * 只看 lo>0 会把"显著为负"错标成"含 0"（本轮踩过）。判据是 lo>0 或 hi<0。 */
    ("   [" + (lo * 100).toFixed(1) + "pp, " + (hi * 100).toFixed(1) + "pp]" +
      ((lo > 0 || hi < 0) ? " 区间不含 0 ★" : " 区间含 0")).padStart(28));
});
/* 阈值只在预注册的 {85, 90, 95} 里挑，避免"换阈值直到显著" */
console.log("\n  阈值敏感性（只在预注册的 {85,90,95} 里选；报去重后的判别力与区间）：");
const WTH = [85, 90, 95];
const WRES = {};
WTH.forEach(w => {
  const fire = (code, j) => { const q = CYQ[code]; return q && q.w[j] != null && q.w[j] / 10 > w; };
  const per = {};
  CODES.forEach(code => {
    const c = BARS[code].c; if (!Array.isArray(c)) return;
    const topPts = [], upPts = [];
    for (let i = 25; i < Math.min(N - 12, iFlow1); i++) {
      if (!(c[i] > 0)) continue;
      let top = true;
      for (let j = i - 10; j <= i + 10; j++) { if (j < 0 || j >= N) continue; if (c[j] > c[i]) { top = false; break; } }
      if (top) { topPts.push(i); continue; }
      for (let j = i + 1; j <= i + 10 && j < N; j++) { if (c[j] > c[i]) { upPts.push(i); break; } }
    }
    const tr = clustersOf(topPts, CLUSTER_K, c, true), ur = clustersOf(upPts, CLUSTER_K, c, false);
    let th = 0, uh = 0;
    tr.forEach(rep => { for (let j = Math.max(25, rep - 8); j <= rep; j++) { if (fire(code, j)) { th++; break; } } });
    ur.forEach(rep => { for (let j = Math.max(25, rep - 8); j <= rep; j++) { if (fire(code, j)) { uh++; break; } } });
    per[code] = { th: th, tn: tr.length, uh: uh, un: ur.length };
  });
  const pool = list => {
    let th = 0, tn = 0, uh = 0, un = 0;
    list.forEach(cd => { const x = per[cd]; if (!x) return; th += x.th; tn += x.tn; uh += x.uh; un += x.un; });
    return (tn ? th / tn : 0) - (un ? uh / un : 0);
  };
  const pt = pool(CODES);
  const es = [];
  for (let b = 0; b < BOOT_B; b++) {
    const samp = new Array(CODES.length);
    for (let k = 0; k < CODES.length; k++) samp[k] = CODES[(rnd() * CODES.length) | 0];
    es.push(pool(samp));
  }
  es.sort((a, b) => a - b);
  WRES[w] = { point: pt, lo: es[Math.floor(BOOT_B * 0.025)], hi: es[Math.floor(BOOT_B * 0.975)] };
  console.log("    获利盘>" + w + "%  判别力 " + ((pt > 0 ? "+" : "") + (pt * 100).toFixed(1) + "pp").padStart(8) +
    "  95% 区间 [" + (WRES[w].lo * 100).toFixed(1) + ", " + (WRES[w].hi * 100).toFixed(1) + "]pp" +
    (WRES[w].lo > 0 ? "  不含 0 ★" : "  含 0"));
});

/* =============================================================================
 * ⑨ 多重比较校正（BH, q=0.10）
 * 本轮与上一轮一共扫了 ~45 个状态/信号/规则格。不校正就把最强的格子当结论，
 * 正是 §五 禁用清单要防的事。这里把**所有**检验过的格子摆上同一张表，
 * 用 Benjamini–Hochberg 算出校正后还剩几格，并如实报出来。
 * ==========================================================================*/
console.log("\n=== 9. 多重比较校正（Benjamini–Hochberg, q=" + FDR_Q + "） ===");
const TESTS = [];
/* ⑨-1 事件研究：13 个状态（未来 5 日内启动的命中率 vs 基准） */
{
  const W = 5;
  let bHit = 0, bN = 0;
  for (let i = iFlow0; i <= iFlow1 - W; i++) CODES.forEach(c => {
    const r = FAC[c][i]; if (!r || r.z == null) return;
    bN++;
    for (let j = i + 1; j <= i + W && j <= iFlow1; j++) { if (isEvent(c, j)) { bHit++; break; } }
  });
  STATES.forEach(([label, pred]) => {
    let hit = 0, n = 0;
    for (let i = iFlow0; i <= iFlow1 - W; i++) CODES.forEach(c => {
      const r = FAC[c][i]; if (!r || r.z == null) return;
      if (!pred(r)) return;
      n++;
      for (let j = i + 1; j <= i + W && j <= iFlow1; j++) { if (isEvent(c, j)) { hit++; break; } }
    });
    if (n < 100) return;
    TESTS.push({ fam: "事件·状态", label: label, p: twoPropP(hit, n, bHit, bN),
      stat: ((hit / n) / (bHit / bN)).toFixed(2) + "×", n: n, dir: hit / n > bHit / bN ? 1 : -1 });
  });
}
/* ⑨-2 顶部判别力：5 个信号（簇级 2×2 卡方） */
SIGS.forEach(([label]) => {
  const r = pooledClusters(CODES, label);
  const th = Math.round(r.hit * r.topN), uh = Math.round(r.fa * r.upN);
  const a = th, b = r.topN - th, cc = uh, d = r.upN - uh;
  const chi2 = chiSq2x2(a, b, cc, d);
  TESTS.push({ fam: "减仓·顶部判别力", label: label, p: chi2P(chi2), stat: ((r.edge > 0 ? "+" : "") + (r.edge * 100).toFixed(1) + "pp"),
    n: r.topN + r.upN, dir: r.edge > 0 ? 1 : -1 });
});
/* ⑨-3 建仓/加仓：逐日超额 t（事件研究已知方向） */
{
  const addPlan = [
    ["加仓·资金持续(10日)", (r) => r.st && r.st.zKeep > 0, 10],
    ["加仓·资金转弱(10日)", (r) => r.st && r.st.zKeep < 0, 10],
    ["加仓·筹码发散(10日)", (r) => r.st && r.st.kDelta != null && r.st.kDelta > 0, 10],
    ["加仓·筹码收敛(10日)", (r) => r.st && r.st.kDelta != null && r.st.kDelta < 0, 10]
  ];
  addPlan.forEach(([label, pred, h]) => {
    const daily = [];
    for (let i = iFlow0; i <= iFlow1; i++) {
      const base = POOL[i] && POOL[i]["r" + h];
      if (base == null) continue;
      let s = 0, n = 0;
      EPS.forEach(x => {
        if (x.ep.d !== i || !x.fw || x.fw["a" + h] == null) return;
        if (!pred(x)) return;
        s += x.fw["a" + h]; n++;
      });
      if (n < 2) continue;
      daily.push(s / n - base - COST);
    }
    const st = stats(daily);
    if (st.mean == null || st.n < 20) return;
    TESTS.push({ fam: "加仓·状态", label: label, p: tP(st.t), stat: (st.mean > 0 ? "+" : "") + st.mean.toFixed(2) + "%", n: st.n, dir: st.mean > 0 ? 1 : -1 });
  });
}
/* ⑨-4 建仓：追资金 top10 / 提前 top10（各期限的逐日超额 t） */
{
  const plan = [];
  HS.forEach(h => {
    plan.push(["追资金 top10(" + h + "日)", r => r.z, h, null]);
    plan.push(["提前 top10 最冷(" + h + "日)", r => -(r.zavg5 == null ? 0 : r.zavg5), h,
      r => r.volr != null && r.volr < 0.85 && r.pos61 != null && r.pos61 < 0.35]);
  });
  plan.forEach(([label, scoreFn, h, filt]) => {
    const r = rankSeries(scoreFn, 10, h, filt);
    if (!r.ok) return;
    TESTS.push({ fam: "建仓·组合层", label: label, p: tP(r.t), stat: (r.net > 0 ? "+" : "") + r.net.toFixed(2) + "%", n: r.days, dir: r.net > 0 ? 1 : -1 });
  });
}
const BH = bhAdjust(TESTS, FDR_Q);
console.log("  共 " + BH.m + " 个检验（事件状态 " + TESTS.filter(t => t.fam.indexOf("事件") === 0).length +
  " / 顶部判别力 " + TESTS.filter(t => t.fam.indexOf("减仓") === 0).length +
  " / 加仓状态 " + TESTS.filter(t => t.fam.indexOf("加仓") === 0).length +
  " / 建仓组合层 " + TESTS.filter(t => t.fam.indexOf("建仓") === 0).length + "）");
console.log("  未校正 |p|<0.05 的格数：" + TESTS.filter(t => t.p < 0.05).length +
  " → **BH 校正后仍显著：" + BH.pass.length + " 格**" +
  "（更严的 Bonferroni 阈值 " + (0.05 / BH.m).toExponential(2) + " 下仍显著：" + TESTS.filter(t => t.p < 0.05 / BH.m).length + " 格）");
BH.pass.slice(0, 12).forEach(t => console.log("    ★ " + t.fam.padEnd(12) + t.label.padEnd(26) + " p=" + t.p.toExponential(2) + "  q=" + t.q.toFixed(4) + "  " + t.stat));
/* ★ 这里以前打印的是 `BH.all.slice(0,3)` —— all 按 p 升序，所以"不显著的最强 3 格"实际印出的是
 * **最显著的 3 格**（与上一行重复）。要挑不显著的：先按 p 升序过滤掉 pass，再取前 3。 */
const notPass = BH.all.filter(t => BH.pass.indexOf(t) < 0);
console.log("  （校正后不显著的最强 " + Math.min(3, notPass.length) + " 格：）");
notPass.slice(0, 3).forEach(t => console.log("      " + t.fam.padEnd(12) + t.label.padEnd(26) + " p=" + t.p.toExponential(2) + "  q=" + t.q.toFixed(4) + "  " + t.stat));

/* =============================================================================
 * ⑩ 留出段 + 跨量能状态（L24 / L27 的晋级判据，**预注册**）
 *
 * 预注册判据（跑之前就写死，不因结果改）：
 *   · 时间切分 70% 训练 / 30% 留出，切点只在**资金流有效窗口**（覆盖 ≥700 只的 300 天）内；
 *   · 规则要在**留出段**净超额 > 0、且非重叠 t ≥ 2、且 ≥2 种量能状态同号 ⇒ 才算"过"；
 *   · 这是**样本内留出**（同一市场状态内切分），**不是** picks_core 的滚动前进（冻结判据 + 等新样本）
 *     ⇒ 因此 L24/L27 最高只到 E3，不给 E4（这条也预注册）。
 * ==========================================================================*/
console.log("\n=== 10. 留出段（70/30）+ 跨量能状态（预注册判据） ===");
const full0 = fullDays[0], full1 = fullDays[fullDays.length - 1];
const cutIdx = fullDays[Math.floor(fullDays.length * 0.7)];
const segOk = seg => i => (seg === "train" ? (i >= full0 && i < cutIdx) : (i >= cutIdx && i <= full1));
console.log("有效窗口 " + DATES[full0] + " ~ " + DATES[full1] + "（" + fullDays.length + " 天）；切点 " + DATES[cutIdx] +
  " → 训练 " + fullDays.filter(i => i < cutIdx).length + " 天 / 留出 " + fullDays.filter(i => i >= cutIdx).length + " 天");
/* 逐日量能状态：与 picks_core.marketRegime 同源口径（池成交量 ma5 / 前 5 日均量，0.90 / 1.10 分档） */
const poolVol = [];
for (let i = 0; i < N; i++) {
  let s = 0, n = 0;
  CODES.forEach(c => { const v = BARS[c].v; if (v && v[i] > 0) { s += v[i]; n++; } });
  poolVol.push(n > 30 ? s : null);
}
function regimeOf(i) {
  if (i < 9) return "未知";
  let a = 0, b = 0, na = 0, nb = 0;
  for (let j = i - 4; j <= i; j++) if (poolVol[j] != null) { a += poolVol[j]; na++; }
  for (let j = i - 9; j <= i - 5; j++) if (poolVol[j] != null) { b += poolVol[j]; nb++; }
  if (na < 5 || nb < 5 || !(b > 0)) return "未知";
  const r = (a / na) / (b / nb);
  return r <= 0.90 ? "缩量" : (r >= 1.10 ? "放量" : "中性");
}
/* 逐日序列（组均值 − 全池均值 − 成本）与配对价差序列 */
function dailyGroup(pred, h, dayOk) {
  const out = [];
  for (let i = iFlow0; i <= iFlow1; i++) {
    if (dayOk && !dayOk(i)) continue;
    const base = POOL[i] && POOL[i]["r" + h];
    if (base == null) continue;
    let s = 0, n = 0;
    CODES.forEach(c => { const r = FAC[c][i]; if (!r || r["r" + h] == null) return; if (!pred(r, i, c)) return; s += r["r" + h]; n++; });
    if (n < 3) continue;
    out.push({ i: i, v: s / n - base - COST, n: n });
  }
  return out;
}
function dailyRank(scoreFn, topN, h, dayOk) {
  const out = [];
  for (let i = iFlow0; i <= iFlow1; i++) {
    if (dayOk && !dayOk(i)) continue;
    const base = POOL[i] && POOL[i]["r" + h];
    if (base == null) continue;
    const arr = [];
    CODES.forEach(c => {
      const r = FAC[c][i];
      if (!r || r["r" + h] == null || r.z == null) return;
      const sc = scoreFn(r);
      if (sc == null || !isFinite(sc)) return;
      arr.push([sc, r["r" + h]]);
    });
    if (arr.length < topN) continue;
    arr.sort((a, b) => b[0] - a[0]);
    let s = 0; for (let k = 0; k < topN; k++) s += arr[k][1];
    out.push({ i: i, v: s / topN - base - COST, n: topN });
  }
  return out;
}
/* 加仓规则的日级**配对价差**（资金持续 − 资金转弱），也是扣成本后的差 */
function dailyAddSpread(h, dayOk) {
  const out = [];
  for (let i = iFlow0; i <= iFlow1; i++) {
    if (dayOk && !dayOk(i)) continue;
    const base = POOL[i] && POOL[i]["r" + h];
    if (base == null) continue;
    let s1 = 0, n1 = 0, s2 = 0, n2 = 0;
    EPS.forEach(x => {
      if (x.ep.d !== i || !x.fw || x.fw["a" + h] == null || !x.st.zKeep == null) return;
      const v = x.fw["a" + h] - base;
      if (x.st.zKeep > 0) { s1 += v; n1++; } else { s2 += v; n2++; }
    });
    if (n1 < 2 || n2 < 2) continue;
    out.push({ i: i, v: s1 / n1 - s2 / n2 - COST, n: n1 + n2 });
  }
  return out;
}
function statOf(arr, h) {
  if (!arr.length) return { n: 0, mean: null, t: null, nIndep: 0, tIndep: null };
  const vals = arr.map(x => x.v);
  const st = stats(vals);
  const ind = vals.filter((_, k) => k % h === 0);
  const sti = stats(ind);
  return { n: arr.length, mean: st.mean, t: st.t, nIndep: ind.length, tIndep: sti.t };
}
const RULES = [
  ["L24 建仓·追资金 top10 @3日", 3, i => dailyRank(r => r.z, 10, 3, i)],
  ["L24 建仓·追资金 top10 @10日", 10, i => dailyRank(r => r.z, 10, 10, i)],
  ["L27 加仓·资金持续−转弱 @10日", 10, i => dailyAddSpread(10, i)]
];
const HOLDOUT = {};
console.log("\n  " + "规则".padEnd(30) + "段".padEnd(8) + "有效天  非重叠   净超额    日级t   非重叠t");
RULES.forEach(([name, h, mk]) => {
  HOLDOUT[name] = { h: h, seg: {} };
  [["train", "训练"], ["test", "留出"]].forEach(([seg, label]) => {
    const s = statOf(mk(segOk(seg)), h);
    HOLDOUT[name].seg[seg] = s;
    console.log("  " + name.padEnd(30) + label.padEnd(8) + String(s.n).padStart(5) + String(s.nIndep).padStart(7) +
      "   " + pct(s.mean) + "  " + num(s.t) + "  " + num(s.tIndep));
  });
  const sts = {};
  ["缩量", "中性", "放量"].forEach(rg => {
    const s = statOf(mk(i => i >= full0 && i <= full1 && regimeOf(i) === rg), h);
    sts[rg] = s;
    if (s.n) console.log("  " + "".padEnd(30) + ("  " + rg).padEnd(8) + String(s.n).padStart(5) + String(s.nIndep).padStart(7) +
      "   " + pct(s.mean) + "  " + num(s.t) + "  " + num(s.tIndep));
  });
  HOLDOUT[name].states = sts;
  const te = HOLDOUT[name].seg.test;
  const posStates = ["缩量", "中性", "放量"].filter(rg => sts[rg].mean != null && sts[rg].mean > 0).length;
  const pass = te.mean != null && te.mean > 0 && Math.abs(te.tIndep == null ? 0 : te.tIndep) >= 2 && posStates >= 2;
  HOLDOUT[name].pass = pass;
  HOLDOUT[name].posStates = posStates;
  console.log("  " + "".padEnd(30) + "→ 预注册判据：" + (pass ? "**PASS**" : "未过") +
    "（留出净 " + pct(te.mean) + "、" + "非重叠 t " + num(te.tIndep) + "、" + "同号状态 " + posStates + "/3）");
});
/* 减仓（L26）：去重后的簇级区间 + BH 是否支持 */
console.log("\n  L26 减仓（获利盘>90%）预注册判据：簇数 ≥200 且判别力 95% 区间下界 >0");
{
  const e = CLUSTER_EDGE["获利盘>90%"];
  const pass = e && e.topN >= 200 && e.lo > 0;
  const bhHit = BH.pass.filter(t => /获利盘>90%/.test(t.label)).length > 0;
  console.log("    簇数 " + (e ? e.topN : "—") + " · 判别力 " + ((e.point > 0 ? "+" : "") + (e.point * 100).toFixed(1) + "pp") +
    " · 95% 区间 [" + (e.lo * 100).toFixed(1) + ", " + (e.hi * 100).toFixed(1) + "]pp ⇒ " + (pass ? "**PASS**" : "**未过（应降级）**") +
    "｜BH " + (bhHit ? "支持" : "不支持"));
  HOLDOUT.L26 = { clusterN: e.topN, point: Number((e.point * 100).toFixed(2)), lo: Number((e.lo * 100).toFixed(2)), hi: Number((e.hi * 100).toFixed(2)), pass: pass, bhSupport: bhHit };
}
/* 最优阈值：**只在预注册集合里选**，且加一条"诱饵门槛"防止换阈值换到显著：
 * 只有当某个阈值的判别力比锚点(90%)高出 **≥2pp**（大于最小 CI 半宽的 1.5 倍）时才改口径，
 * 否则视为"曲线在 [85,95] 上是平的" ⇒ 维持锚点 90%。
 * 理由：3 个阈值都过校正、点估计相差 0.7~1.8pp（数据的分辨率之内），
 * 为了 0.7pp 把用户看得见的阈值改掉，正是"换阈值直到显著"的反面。 */
{
  const W0 = 90, MARGIN = 0.02;
  const cands = WTH.filter(w => WRES[w].lo > 0);
  const best = cands.length ? cands.reduce((a, b) => (WRES[b].point > WRES[a].point ? b : a)) : null;
  const improve = best == null ? 0 : WRES[best].point - WRES[W0].point;
  const chosen = (best != null && improve >= MARGIN) ? best : W0;
  console.log("    预注册阈值 {85,90,95} 里区间不含 0 的：" + (cands.length ? cands.join(" / ") : "无") +
    "；最优 " + (best == null ? "—" : best + "%（比锚点高 " + (improve * 100).toFixed(1) + "pp）") +
    " ⇒ 采用 **" + chosen + "%**" + (chosen === W0 ? "（提升 < " + (MARGIN * 100).toFixed(0) + "pp ⇒ 视为曲线是平的，维持锚点）" : ""));
  HOLDOUT.L26.thresholdCandidates = cands;
  HOLDOUT.L26.thresholdBest = best;
  HOLDOUT.L26.thresholdChosen = chosen;
  HOLDOUT.L26.thresholdMargin = MARGIN;
}

/* ---------- ⑪ 落盘：给文档与测试引用的小 JSON（研究件，不进部署包） ---------- */
const OUTJ = path.join(DIR, "lead_timing.json");
const json = {
  gen: require(path.join(DIR, "src", "shared", "tz.js")).isoLocal(),
  cost: COST,
  flow: { unionDays: flowDays, fullDays: fullDays.length, first: DATES[full0], last: DATES[full1], seed: 20260917, boot: BOOT_B, clusterK: CLUSTER_K },
  cluster: Object.keys(CLUSTER_EDGE).map(k => ({ signal: k, topN: CLUSTER_EDGE[k].topN, upN: CLUSTER_EDGE[k].upN,
    point: Number((CLUSTER_EDGE[k].point * 100).toFixed(2)), lo: Number((CLUSTER_EDGE[k].lo * 100).toFixed(2)), hi: Number((CLUSTER_EDGE[k].hi * 100).toFixed(2)) })),
  threshold: WTH.map(w => ({ w: w, point: Number((WRES[w].point * 100).toFixed(2)), lo: Number((WRES[w].lo * 100).toFixed(2)), hi: Number((WRES[w].hi * 100).toFixed(2)) })),
  fdr: { q: FDR_Q, m: BH.m, raw05: TESTS.filter(t => t.p < 0.05).length, pass: BH.pass.length,
    passList: BH.pass.map(t => t.fam + "·" + t.label) },
  holdout: HOLDOUT
};
fs.writeFileSync(OUTJ, JSON.stringify(json, null, 1));
console.log("\n=== 11. 已写出 " + path.basename(OUTJ) + "（研究件，不进部署包）：" +
  (fs.statSync(OUTJ).size / 1024).toFixed(1) + " KB ===");

