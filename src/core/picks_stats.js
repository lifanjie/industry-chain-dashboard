/* =============================================================================
 * picks_stats.js — 统计与均线工具（P2 从 picks_core.js 拆出）
 *
 * 为什么单独成模块：这些是**纯计算叶子** —— `fitOLS`（最小二乘拟合）、`rankIC`/`avgRanks`
 * （秩相关与平均秩）、`volumeStates`（量能档位）、`lerpScore`/`maAt`/`chgNAt`（线性打分、
 * 均线、N 日涨幅）。它们不读 CFG、不读磁盘、不碰面板缓存，被 scoreAt / panelReport / factorIC /
 * compositeIC / midAdmission 等十几处调用；住在 6600 行的 picks_core 里，改一个公式要在算法堆里翻。
 *
 * 依赖：只有 `signals_core`（同一层，允许）—— 本模块**不 require picks_core**（那会成环）。
 * 导出面与拆分前一致；picks_core 用同名别名转发，调用点与 `module.exports` 都不用改。
 * ==========================================================================*/
"use strict";
const Signals = require("./signals_core.js");
function rankIC(pairs) {
  const n = pairs.length;
  if (n < 8) return null;
  if (new Set(pairs.map(p => p[0])).size < 2) return null;   // 常数因子
  const xr = avgRanks(pairs.map(p => p[0])), yr = avgRanks(pairs.map(p => p[1]));
  const m = (n + 1) / 2;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xr[i] - m, dy = yr[i] - m; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}
/* 判读文本。**方向必须写进文本里** —— 只写"负向较弱（显著）"对一张
 * "越大越好"的因子是自相矛盾的，读的人会以为因子有效；必须明确说"与设计方向相反"。
 * 前端与 CLI 都只靠这段文字判"可用性"（单一真相源），关键词：不稳定 / 无预测力 / 相反。 */
/* 含并列的平均秩 */
function avgRanks(vals) {
  const n = vals.length, idx = vals.map((v, i) => ({ i: i, v: v })).sort((a, b) => a.v - b.v);
  const r = new Array(n);
  let k = 0;
  while (k < n) {
    let j = k;
    while (j + 1 < n && idx[j + 1].v === idx[k].v) j++;
    const avg = (k + j) / 2 + 1;
    for (let t = k; t <= j; t++) r[idx[t].i] = avg;
    k = j + 1;
  }
  return r;
}
/* 逐日大盘量能状态（缩量/中性/放量）：按"近 5 日均量 / 前 5 日均量"，与 marketRegime 同一口径。
 * 抽出来是为了让「界面显示的状态」与「量能条件化回测用的状态」**用同一个定义** ——
 * 两处各写一遍迟早会分叉。 */
function volumeStates(ctx) {
  const bars = ctx && ctx.bars ? ctx.bars : {};
  const codes = Object.keys(bars);
  const vlen = codes.length && Array.isArray(bars[codes[0]].v) ? bars[codes[0]].v.length : 0;
  if (!vlen) return { byDay: {}, series: [], days: 0, start: 0 };
  const start = ctx.n - vlen;
  const v = [];
  for (let d = start; d <= ctx.n - 1; d++) {
    let s = 0;
    codes.forEach(cc => { const b = bars[cc]; const x = b.v ? b.v[d - start] : null; if (x > 0) s += x; });
    v.push(s);
  }
  const byDay = {};
  for (let i = 9; i < v.length; i++) {
    let m = 0, p = 0;
    for (let k = i; k > i - 5; k--) m += v[k];
    for (let k = i - 5; k > i - 10; k--) p += v[k];
    m /= 5; p /= 5;
    if (!(p > 0)) continue;
    const r = m / p;
    byDay[start + i] = r <= 0.90 ? "缩量" : (r >= 1.10 ? "放量" : "中性");
  }
  return { byDay: byDay, series: v, days: vlen, start: start };
}

/* ============================================================================
 * 大盘量能状态（"结合大盘成交量"这件事的可用部分）
 *
 * 历史：曾经这里只做"显示状态"，因为量能序列只有 21 天、与前瞻窗口只重叠 1 天。
 * 长历史落地后（210 天量能）**数据前提已满足**，条件化回测见 panelReport 的 byRegime。
 * ==========================================================================*/
/* 最小二乘（法方程 + 高斯消元）。X 为 n×k（首列常数项），y 为 n；奇异返回 null。
 * 只用 3 列、样本近千，闭式解足够；不引第三方库（本项目零 npm 依赖）。 */
function fitOLS(X, y) {
  const n = X.length, k = (X[0] || []).length;
  if (!n || !k || n < k + 2) return null;
  const A = [], b = new Array(k).fill(0);
  for (let i = 0; i < k; i++) A.push(new Array(k + 1).fill(0));
  for (let r = 0; r < n; r++) {
    for (let i = 0; i < k; i++) {
      b[i] += X[r][i] * y[r];
      for (let j = 0; j < k; j++) A[i][j] += X[r][i] * X[r][j];
    }
  }
  for (let i = 0; i < k; i++) A[i][k] = b[i];
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-9) return null;
    const t = A[col]; A[col] = A[piv]; A[piv] = t;
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const f = A[r][col] / A[col][col];
      if (!f) continue;
      for (let c2 = col; c2 <= k; c2++) A[r][c2] -= f * A[col][c2];
    }
  }
  const out = [];
  for (let i = 0; i < k; i++) out.push(A[i][k] / A[i][i]);
  return out;
}
/* 逐日残差化：**先正交化，再回归**。
 * ⚠ 曾直接对 [score, prev20] 回归 —— 但 prev20 与 score 里的 ② 项是**同一个量**：
 *   scoreAt 的 chg20 = c[dayIdx]/c[dayIdx-20] − 1，panelDays 的 prev20 也是它，恒等。
 *   两个回归量严重共线 → 残差不再是"摘掉追高后的净效应"，系数也不稳定。
 *   做法：先把 score 对 prev20 正交化得 score⊥，再对 [prev20, score⊥] 回归。
 *   同时返回该日的 corr(score, prev20)，把共线程度**显示出来**而不是藏起来。
 * 返回 { corr, ok }；样本不足返回 null。 */
function chgNAt(bars, code, dayIdx, n) {
  const bb = Signals.barsAt(bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.c) || bb.c.length < n + 1) return null;
  const c = bb.c, a = c[c.length - 1 - n], z = c[c.length - 1];
  return (a > 0 && z > 0) ? (z / a - 1) * 100 : null;
}

/* ---------- 股性（**可回放**版）----------
 * 与 character_fetch.js 的 K 线版同一套公式（见 CFG.CHAR.formula），只取能从本地日线
 * 算出来的四项：σ、平均振幅、大涨次数、涨停次数。**不含换手项**（需要流通股本，
 * 只有当前 fcap → 那会变成"用当前快照给历史日打分"）。
 *
 * 为什么要有它：`character_data.js` 只存**当前**一份，所以 v2 把股性移出了计分
 * （实盘与回放必须是同一套打分）。但"股性不可回放"其实是**实现问题，不是指标性质** ——
 * 实测四项与存档 s30 的 rank 相关 0.989。有了这个函数，股性才第一次能被 IC/四关检验。
 *
 * 返回 { s, sigma, amp, big, lu, days, win, turnoverIncluded:false }；
 * 数据不足（< win+1 根）或**无 OHLC**（缺口径就是缺振幅项）时返回 null —— 缺席，不给 0。 */
/* ---------- 均线 / N 日涨幅（**按 dayIdx 求值**）----------
 * 与 night_core 的老实现相比，这里不再用"最后一根收盘"顶替历史日 —— 回放要能真的回到那一天。
 * 数据不足返回 null（调用方必须区别对待，不能当成 0）。 */
function maAt(bars, code, dayIdx, n) {
  const bb = Signals.barsAt(bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.c) || bb.c.length < n) return null;
  const seg = bb.c.slice(-n);
  if (seg.some(x => x == null || !(x > 0))) return null;
  return seg.reduce((a, x) => a + x, 0) / n;
}
/* 分段线性打分：给定锚点表按 x 线性插值（超出两端取端点值）。
 * 用途：消除**分档阈值悬崖** —— 实测位置在 45%/65% 处有 10.9 分的跳变、环节在 0% 处有 9 分跳变，
 * 两个几乎相同的股票会被分到不同档、名次互换。连续化只改变"阈值附近"的行为，
 * 锚点值与方向完全保留，因此**不涉及任何收益拟合**。 */
function lerpScore(x, pts) {
  if (x == null || !isFinite(x)) return null;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const x0 = pts[i - 1][0], y0 = pts[i - 1][1], x1 = pts[i][0], y1 = pts[i][1];
      return (x1 === x0) ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

/* ---------- 单只单日打分 ----------
 * v2（默认）：**只用可回放项**（位置/趋势/量能/环节/近一年涨停次数），满分 = CFG.MAX2。
 *   股性/质量/盘子/资金**退出计分**，改由 gatesOf() 作门槛、并在标签里展示。
 *   → 实盘与回放走的是逐字同一套打分。这是"能回测的规则 = 在跑的规则"的唯一实现方式
 *     （v1 是实盘 100 / 回放 85 / 纯净 50 三套并存，而唯一能验证的那套不是你在跑的）。
 * v1（opts.legacy=true）：复现旧记分卡，**仅供证据对照**，不用于选股。
 * ctx: { bars, meta, stocks, grades, char, snap, flowIn, segByDay, lastClose } */


/* ---------- 看板数据包 ---------- */
function round(v, d) {
  if (v == null || !isFinite(v)) return null;
  const p = Math.pow(10, d == null ? 2 : d);
  return Math.round(v * p) / p;
}

function round1(v) { return round(v, 2); }
function round2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }

module.exports = { fitOLS, volumeStates, lerpScore, maAt, chgNAt, rankIC, avgRanks, round, round1, round2 };
