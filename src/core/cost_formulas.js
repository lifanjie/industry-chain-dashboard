/* =============================================================================
 * cost_formulas.js — **风险预算公式族**（阶段 A 里唯一还没被本仓实现的一件）
 *
 * 为什么只有这一件：动手前核过源码 —— 成本/持有期那一族**已经有了**：
 *   · `picks_plans.costPlan`     → `netPerDay` / `best`(=`H*`) / `costPerDayList·costPerDayHold`
 *   · `picks_plans.stickyPlan`   → 名次带 A/B + 预注册判据（`CFG.STICKY`）
 *   · `picks_plans.shortHoldGate`→ 持有纪律
 *   · `picks_plans.capPlan`      → 组合约束 A/B
 *   ⇒ 本模块**只读**它们的输出，**绝不重算**（否则就是第二套口径，本仓明令禁止）。
 *
 * 本模块补的是**仓位公式**：现行「逆波动率」之外，把文献上另两种风险预算摆上同一张桌子 ——
 *   · `volTarget`  波动率目标：`w_i ∝ min(1, σ* ÷ σ_i)`，σ* = 当日池内 σ 的**中位数**（约定值，非拟合）
 *   · `riskParity` 风险平价（含相关矩阵）：`w_i ∝ 1/(Σ_j σ_ij w_j)`，迭代到收敛
 *
 * ★ 三条口径红线：
 *   ① 本模块只产出**原始预算**（未归一化、未封顶）。归一化与「水填充」上限**必须**走
 *      `picks_admit.suggestWeights` 的**唯一实现**（它新增了可选 `raw` 入参）——
 *      这里再写一份归一化 = 两份上限/精度规则，迟早静默分叉（实测过 20.8% > 20% 那类事故）。
 *   ② 判据是**风险**不是收益：组合波动 / 回撤 / 集中度。台账 `L13` 已写明逆波动率是 **E1、未经收益验证**，
 *      新提的两种同样只能作**风险预算对照**，**不许**写成「收益更好」。
 *   ③ 不做参数搜索：σ* 固定取中位数；迭代次数固定 50 次（只影响收敛，不影响极限）。
 * ==========================================================================*/
"use strict";
const Stats = require("./picks_stats.js");
const BTStats = require("./backtest_stats.js");

const round1 = Stats.round1, round2 = Stats.round2;
const statsOf = BTStats.statsOf;

/* 登记表：三个臂的公式与依据（`invVol` 的**实现**在 picks_admit，本模块只登记口径） */
const VOL_FORMULAS = [
  { key: "invVol", label: "逆波动率（现行）", formula: "w_i ∝ 1/σ_i", impl: "picks_admit.suggestWeights",
    prior: "风险预算假设；E1、未经收益验证（台账 L13）", status: "现行默认" },
  { key: "volTarget", label: "波动率目标", formula: "w_i ∝ min(1, σ*/σ_i)，σ* = 当日池内 σ 的中位数",
    impl: "本模块 volTargetBudget + suggestWeights(raw=…)",
    prior: "先验：波动率可预测性 > 收益可预测性（风险预算，不是收益主张）", status: "候选（本轮新增）" },
  { key: "riskParity", label: "风险平价（含相关）", formula: "w_i ∝ 1/(Σ_j σ_ij w_j)，迭代 50 次",
    impl: "本模块 riskParityBudget + suggestWeights(raw=…)",
    prior: "先验：等风险贡献优于等波动（风险预算，不是收益主张）", status: "候选（本轮新增）" }
];

/* 预注册判据（**测量前写死**）：风险预算的改动只能由**风险指标**判定。
 * 组合波动更低 + 收益不显著更差 —— 两条必须同时成立；只满足一条不算。 */
const PRE_REG = {
  criteria: "① 组合日波动显著更低（同日配对差 bootstrap 95% 区间不含 0）" +
    " ∧ ② 收益不显著更差（同日配对的日级 t > −2，即「没有证据说明变差」）",
  riskOnly: "结论类型 = 风控结论（kind:\"risk\"），不套 E0–E4 —— 主张是风险不是收益",
  forbidden: "不许用「波动率更低」去论证「收益更好」；不许在 σ* 或迭代次数上做网格搜索",
  note: "本模块只出读数与公式；**任何默认权重的改动都需要一次人工提交**。"
};

const RETS = 20, ITER = 50;

/* 末 n 日收益率。任何一位非法 ⇒ 整体 null（缺席 ≠ 0）。 */
function retsOf(bars, code, dayIdx, n) {
  const b = bars ? bars[code] : null;
  if (!b || !Array.isArray(b.c)) return null;
  const c = b.c, i = dayIdx;
  if (!(i - n >= 0) || i >= c.length) return null;
  const r = [];
  for (let k = i - n + 1; k <= i; k++) {
    if (!(c[k - 1] > 0) || !(c[k] > 0)) return null;
    r.push(c[k] / c[k - 1] - 1);
  }
  return r;
}
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / a.length); };

/* 共同日窗上的 σ 与相关矩阵。只有**完整 20 日收益**的标的参与；
 * 其余位置返回 null（由 suggestWeights 按既有规则 `1/n` 兜底，不在这里另写一套兜底）。 */
function covOf(rows, ctx, dayIdx, n) {
  const R = rows.map(r => retsOf(ctx && ctx.bars, r.code, dayIdx, n));
  const idx = [];
  R.forEach((r, i) => { if (r) idx.push(i); });
  const m = idx.length;
  const sdv = idx.map(i => sd(R[i]));
  const corr = [];
  for (let a = 0; a < m; a++) {
    corr.push([]);
    for (let b = 0; b < m; b++) {
      const x = R[idx[a]], y = R[idx[b]];
      const sx = sdv[a], sy = sdv[b];
      let rho = 0;
      if (sx > 0 && sy > 0) {
        const mx = mean(x), my = mean(y);
        let sxy = 0;
        for (let k = 0; k < x.length; k++) sxy += (x[k] - mx) * (y[k] - my);
        rho = sxy / (x.length * sx * sy);
      }
      corr[a].push(rho);
    }
  }
  return { idx: idx, sd: sdv, corr: corr, m: m };
}

/* 波动率目标：σ* = 当日池内 σ 的**中位数**；预算 = min(1, σ* ÷ σ_i)。 */
function volTargetBudget(rows, ctx, dayIdx, opt) {
  const o = opt || {};
  const n = rows.length;
  const out = new Array(n).fill(null);
  if (!n) return out;
  const R = rows.map(r => retsOf(ctx && ctx.bars, r.code, dayIdx, o.rets || RETS));
  const sig = [];
  R.forEach(r => { if (r) { const s = sd(r); if (s > 0) sig.push(s); } });
  if (sig.length < 2) return out;
  const sorted = sig.slice().sort((a, b) => a - b);
  const target = (o.target === "mean") ? mean(sorted) : sorted[Math.floor(sorted.length / 2)];
  if (!(target > 0)) return out;
  R.forEach((r, i) => {
    if (!r) return;
    const s = sd(r);
    if (s > 0) out[i] = Math.min(1, target / s);
  });
  return out;
}

/* 风险平价（含相关矩阵）：不动点 `w_i ← 1/(Σ_j σ_ij w_j)` 再归一化，固定迭代 ITER 次。
 * 初值取逆波动率（等价于假设 ρ=0），之后迭代把相关性并进来。 */
function riskParityBudget(rows, ctx, dayIdx, opt) {
  const o = opt || {};
  const n = rows.length;
  const out = new Array(n).fill(null);
  if (!n) return out;
  const cv = covOf(rows, ctx, dayIdx, o.rets || RETS);
  const m = cv.m;
  if (m < 2) return out;
  let w = cv.sd.map(s => (s > 0 ? 1 / s : 0));
  let sw = w.reduce((a, x) => a + x, 0);
  if (!(sw > 0)) return out;
  w = w.map(x => x / sw);
  for (let it = 0; it < (o.iter || ITER); it++) {
    const rm = w.map((_, a) => {
      let s = 0;
      for (let b = 0; b < m; b++) s += cv.corr[a][b] * cv.sd[a] * cv.sd[b] * w[b];
      return s;
    });
    const nw = w.map((x, a) => (rm[a] > 1e-15) ? 1 / rm[a] : x);
    const s2 = nw.reduce((a, x) => a + x, 0);
    if (!(s2 > 0)) break;
    w = nw.map(x => x / s2);
  }
  cv.idx.forEach((i, a) => { out[i] = w[a]; });
  return out;
}

/* 风险指标（判据要用的那一半）：组合日波动、年化、有效持仓数（1/HHI）、最大权重。
 * `budgets` 是原始预算；**先按 suggestWeights 的口径归一化**再算 —— 但归一化本身不在这里实现，
 * 所以调用方必须传"已经过 suggestWeights 的权重"。为免误用，这里要求入参已是权重（和≈1）。 */
function riskMetrics(weights, rows, ctx, dayIdx, opt) {
  const o = opt || {};
  const n = rows.length;
  const w = (weights || []).slice(0, n);
  const s = w.reduce((a, x) => a + (x > 0 ? x : 0), 0);
  if (!(s > 0)) return { error: "权重全为 0，无法计算风险指标" };
  const wn = w.map(x => (x > 0 ? x / s : 0));
  const hhi = wn.reduce((a, x) => a + x * x, 0);
  const cv = covOf(rows, ctx, dayIdx, o.rets || RETS);
  /* 组合方差 = Σ_a Σ_b w_a w_b σ_a σ_b ρ_ab，只在**有 σ 读数**的标的上累加 */
  let varr = 0, covered = 0;
  for (let a = 0; a < cv.m; a++) {
    for (let b = 0; b < cv.m; b++) {
      varr += wn[cv.idx[a]] * wn[cv.idx[b]] * cv.corr[a][b] * cv.sd[a] * cv.sd[b];
    }
  }
  cv.idx.forEach(i => { covered += wn[i]; });
  const daily = varr > 0 ? Math.sqrt(varr) : null;
  return {
    n: n, coveredWeight: round2(covered), maxW: round1(Math.max.apply(null, wn) * 100),
    effN: hhi > 0 ? round1(1 / hhi) : null,
    dailyVolPct: daily == null ? null : round2(daily * 100),
    annualVolPct: daily == null ? null : round1(daily * Math.sqrt(244) * 100),
    note: "组合波动只覆盖有 σ 读数的标的（coveredWeight = 它们在组合里的权重合计）；" +
      "缺口不会被当成 0 波动，而是被排除并如实报出覆盖率。"
  };
}

/* 自证：合成两条低/高波动序列，验恒等式与"缺席"语义。不依赖任何生成数据。 */
function selftest() {
  const cases = [];
  const N = 60;
  const mk = (amp, skip) => {
    const c = [10];
    for (let k = 1; k < N; k++) c.push(skip ? 0 : c[k - 1] * (1 + (k % 2 === 0 ? amp : -amp)));
    return { c: c };
  };
  /* A ±0.5%、D ±1%、B ±2% 三条**有效**序列 —— 三条才能让 σ 的**中位数**落在中间那条上；
   * C 是非法序列（价格 0）⇒ 必须缺席而不是给 0。 */
  const bars = { A: mk(0.005), D: mk(0.01), B: mk(0.02), C: mk(0.005, true) };
  const ctx = { bars: bars };
  const rows = [{ code: "A" }, { code: "D" }, { code: "B" }, { code: "C" }];
  const i = N - 1;

  const vt = volTargetBudget(rows, ctx, i, {});
  cases.push(["volTarget：三条有效各有预算、非法那条缺席", vt[0] > 0 && vt[1] > 0 && vt[2] > 0 && vt[3] === null]);
  cases.push(["volTarget：σ* 取中位数 ⇒ 低波动者封在 1、高波动者按比例缩", vt[0] === 1 && vt[2] < 1]);
  cases.push(["volTarget：低波动者预算 > 高波动者", vt[0] > vt[2]]);

  const rp = riskParityBudget(rows, ctx, i, {});
  cases.push(["riskParity：三条有效各有预算、非法那条缺席", rp[0] > 0 && rp[1] > 0 && rp[2] > 0 && rp[3] === null]);
  cases.push(["riskParity：参与者预算合计≈1", Math.abs(rp[0] + rp[1] + rp[2] - 1) < 1e-9]);
  cases.push(["riskParity：低波动者权重更高", rp[0] > rp[2]]);
  const vtNorm0 = vt[0] / (vt[0] + vt[1] + vt[2]);
  cases.push(["两个臂**确实不同**（不是同一个公式换名）", Math.abs(rp[0] - vtNorm0) > 1e-6]);

  const rm = riskMetrics([0.8, 0.2, 0, 0], rows, ctx, i, {});
  cases.push(["riskMetrics：有效持仓数 1/HHI", Math.abs(rm.effN - 1 / (0.64 + 0.04)) < 0.1]);
  cases.push(["riskMetrics：最大权重 %", rm.maxW === 80]);
  cases.push(["riskMetrics：组合波动算出且为正", rm.dailyVolPct > 0]);
  cases.push(["riskMetrics：权重全 0 ⇒ 明确报错，不给 NaN", !!riskMetrics([0, 0, 0, 0], rows, ctx, i, {}).error]);
  cases.push(["登记表：三个臂都有 formula 与 prior", VOL_FORMULAS.every(f => f.formula && f.prior)]);
  return cases;
}

module.exports = { VOL_FORMULAS, PRE_REG, retsOf, volTargetBudget, riskParityBudget, riskMetrics, selftest };
