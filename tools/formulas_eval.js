#!/usr/bin/env node
/* =============================================================================
 * formulas_eval.js — 「借入量化公式」阶段 A / C 的**只读**评估入口
 *
 * 为什么需要它：`src/core/cost_formulas.js` 与 `src/core/combo_formulas.js` 是**公式库**，
 * 后端闭包里没有任何生产路径 require 它们（与 `gate_candidates.js` / `exec_eval.js` 同一处置）
 * ⇒ 没有这个入口，它们就是**没人调用的死代码**。本工具把它们接到**既有的**生产函数上：
 *   · 阶段 A：`picks_admit.suggestWeights`（水填充上限的**唯一实现**，新增可选 `raw` 入参）
 *   · 阶段 C：`picks_panel.screenPortfolio`（组合层口径的**唯一实现**，新增可选 `weights` 入参）
 * 全程**只读**：不写任何文件、不改任何默认值、不改 `data/`。
 *
 * 判据（预注册，见 `docs/选股公式借入可行性.md` §四；本工具只报读数与是否达标，**不改动作**）：
 *   阶段 A（风控结论，不是收益主张）：① 组合日波动显著更低（同日配对差 bootstrap 95% 区间不含 0）
 *                                     ∧ ② 收益不显著更差（此处只判 ①，② 需收益序列，见 --stage=combo）
 *   阶段 C：留出段组合层净超额 > 0 ∧ 非重叠窗口 ≥12 ∧ 两半段同为正 ∧ 优于现行等权对照
 *     ⚠ **判据 ③「非重叠 |t| ≥ 2」本工具没算**（只有日级 t，会系统性高估）—— 见 `stageCombo` 里的缺口说明；
 *       真判据在 `picks_panel.promotionCheck`。文字上写着、代码里没算的那类缺口，宁可**显式标注**。
 *
 * 用法：
 *   node --max-old-space-size=8192 tools/formulas_eval.js --stage=cost  [--days=N] [--top=10] [--json]
 *   node --max-old-space-size=8192 tools/formulas_eval.js --stage=combo [--h=3] [--top=10] [--json]
 * ==========================================================================*/
"use strict";
/* ★ N293：研发面（`tools/` + `scripts/`）的入口必须在**做任何事之前**过闸门（`--help` 退 0 / 未知标志退 2）。
 * ① 用**字面量** require —— 账本的静态判据认 `/require\("[^"]*cli_flags\.js"\)/`，`path.join` 写法它看不见；
 * ② 闸门插在 require `picks_core` **之前**：否则 `--help` 也会去装整套选股链（账本量到的是 ~115ms/次）。 */
const CF = require("../src/shared/cli_flags.js");
const ARGS = process.argv.slice(2);
const USAGE = "用法：node tools/formulas_eval.js [--stage=cost|combo] [--top=10] [--days=N] [--h=3] [--json]\n" +
  "  cost ：三臂（逆波动率 / 波动率目标 / 风险平价）同日配对的组合波动 + bootstrap 区间（阶段 A）\n" +
  "  combo：训练段 IC 定权 → 留出段「加权 vs 等权」对照（阶段 C）；⚠ 判据 ③（非重叠 t）本工具未算，见文件头\n" +
  "  ⚠ 只读：不写任何文件、不改任何默认值、不改 data/。";
const gate = CF.apply(ARGS, ["--stage", "--top", "--days", "--h", "--json"], USAGE);
if (gate.exit !== null) process.exit(gate.exit);

const path = require("path");
const ROOT = path.join(__dirname, "..");
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const COST = require(path.join(ROOT, "src", "core", "cost_formulas.js"));
const COMBO = require(path.join(ROOT, "src", "core", "combo_formulas.js"));
const BT = require(path.join(ROOT, "src", "core", "backtest_stats.js"));

/* 取值一律走 `cli_flags.value/has`（**取值的唯一实现**，`--x=v` 与 `--x v` 都认） */
const stage = String(CF.value(ARGS, "--stage", "cost")).toLowerCase();
const topN = parseInt(CF.value(ARGS, "--top", "10"), 10) || 10;
const daysLimit = parseInt(CF.value(ARGS, "--days", "0"), 10) || 0;
const H = parseInt(CF.value(ARGS, "--h", "3"), 10) || 3;
const AS_JSON = CF.has(ARGS, "--json");

const statsOf = BT.statsOf;
const r1 = v => (v == null || !isFinite(v)) ? null : Math.round(v * 10) / 10;
const r2 = v => (v == null || !isFinite(v)) ? null : Math.round(v * 100) / 100;
const fmt = x => (x == null ? "—" : (x > 0 ? "+" : "") + x.toFixed(2));
const tOf = a => { const s = statsOf(a); return (s.n > 1 && s.std > 0) ? s.mean / (s.std / Math.sqrt(s.n)) : null; };
/* bootstrap 95% 区间（配对差）：判据 ① 要求"区间不含 0"，所以这里必须真做，不许拿 t 代替。 */
function boot95(a, iters, seed) {
  const n = a.length;
  if (n < 8) return null;
  let s = seed || 12345;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const means = [];
  for (let it = 0; it < (iters || 2000); it++) {
    let sum = 0;
    for (let k = 0; k < n; k++) sum += a[Math.floor(rnd() * n)];
    means.push(sum / n);
  }
  means.sort((x, y) => x - y);
  return { lo: r2(means[Math.floor(means.length * 0.025)]), hi: r2(means[Math.floor(means.length * 0.975)]) };
}

function stageCost() {
  const ctx = PC.buildCtx();
  const built = PC.panelDays(ctx, { horizons: [1, 3, 5], top: topN });
  if (built.error) return { error: "面板失败：" + built.error };
  let D = built.days;
  if (daysLimit > 0) D = D.slice(-daysLimit);
  const arms = [
    { key: "invVol", label: COST.VOL_FORMULAS[0].label, raw: null },
    { key: "volTarget", label: COST.VOL_FORMULAS[1].label, raw: COST.volTargetBudget },
    { key: "riskParity", label: COST.VOL_FORMULAS[2].label, raw: COST.riskParityBudget }
  ];
  const perDay = [];
  let lastMeta = {};
  D.forEach(d => {
    const top = PC.selectTop(d.rows, topN);
    if (top.length < 3) return;
    const rec = {};
    arms.forEach(a => {
      const w = a.raw ? PC.suggestWeights(top, ctx, d.i, a.raw) : PC.suggestWeights(top, ctx, d.i);
      const m = COST.riskMetrics(w, top, ctx, d.i);
      rec[a.key] = m && m.dailyVolPct != null ? m.dailyVolPct : null;
      if (m && m.effN != null) lastMeta[a.key] = { effN: m.effN, maxW: m.maxW, covered: m.coveredWeight };
    });
    if (arms.every(a => rec[a.key] != null)) perDay.push(rec);
  });
  if (!perDay.length) return { error: "没有任何一天能同时算出三臂的组合波动（样本不足）" };
  const out = { stage: "cost", evaluatedDays: D.length, pairedDays: perDay.length, topN: topN, arms: [] };
  arms.forEach(a => {
    const v = perDay.map(x => x[a.key]);
    out.arms.push({ key: a.key, label: a.label, meanDailyVolPct: r2(statsOf(v).mean), lastMeta: lastMeta[a.key] || null });
  });
  /* 配对差：候选臂 − 现行臂（**同日配对**，正是判据要求的形态） */
  out.paired = [];
  ["volTarget", "riskParity"].forEach(k => {
    const diff = perDay.map(x => x[k] - x.invVol);
    const ci = boot95(diff, 2000, 12345);
    const win = diff.filter(x => x < 0).length;
    out.paired.push({
      arm: k, meanDiffPct: r2(statsOf(diff).mean), t: r2(tOf(diff)), boot95: ci,
      windowsLowerPct: r1(win / diff.length * 100), days: diff.length,
      pass1: !!(ci && ci.hi < 0),   /* ① 区间整段在 0 以下 = 波动显著更低 */
      /* 三个方向必须分开说：**区间不含 0 但整体为正 = 显著更高**（比"不显著"更糟），
       * 把它写成"区间含 0"会掩盖一次真实的变差（本工具第一次跑就撞上：volTarget +0.11、t 24.15）。 */
      direction: !ci ? "样本不足" : (ci.hi < 0 ? "显著更低" : (ci.lo > 0 ? "显著**更高**" : "不显著"))
    });
  });
  out.criteria = COST.PRE_REG;
  out.verdict = out.paired.some(p => p.pass1)
    ? "★ 至少一个候选臂在**同一天池**上把组合日波动显著降下来了（bootstrap 区间整段在 0 以下）——"
      + "但那只是判据 ①；判据 ②（收益不显著更差）要 `--stage=combo` 的收益序列，**两条都过才成立**。"
    : (out.paired.every(p => p.direction.indexOf("更高") >= 0)
      ? "两个候选臂的组合波动都**显著高于**现行逆波动率（bootstrap 区间整段在 0 以上）⇒ 按预注册判据 **不采纳**，"
        + "而且结论比「没差别」更差：这两个风险预算公式在本池上**主动加波动**了，现行 `suggestWeights` 一行不改。"
      : "两个候选臂都没有显著低于现行逆波动率（区间不含 0 的那一个方向是**更高**，其余不显著）⇒ 按预注册判据 **不采纳**，"
        + "现行 `suggestWeights` 一行不改（这正是「风险预算公式不能白拿」的形态）。");
  return out;
}

function stageCombo() {
  const ctx = PC.buildCtx();
  const built = PC.panelDays(ctx, { horizons: [H], top: topN });
  if (built.error) return { error: "面板失败：" + built.error };
  const D = built.days, PR = PC.CFG.PROMOTION;
  const holdoutDays = Math.max(PR.minHoldoutDays, PR.minWindows * H);
  const cut = D.length - holdoutDays;
  if (cut <= 0) return { error: "留出段(" + holdoutDays + " 天)比面板(" + D.length + " 天)还长 ⇒ 做不了留出检验" };
  const trainD = D.slice(0, cut), holdD = D.slice(cut);
  const icTrain = PC.factorIC(ctx, { horizons: [H], dayRange: [trainD[0].i, trainD[trainD.length - 1].i] });
  if (icTrain.error) return { error: "训练段 IC 失败：" + icTrain.error };
  const byKey = {};
  Object.keys(icTrain.candidates || {}).forEach(k => { byKey[k] = icTrain.candidates[k]; });
  const W = COMBO.icWeights(byKey, { h: H, minEdge: PC.CFG.roundTripCostPct });
  const out = { stage: "combo", h: H, panelDays: D.length, trainDays: trainD.length, holdoutDays: holdD.length,
    cost: PC.CFG.roundTripCostPct, criteria: COMBO.PRE_REG, weights: W };
  /* 对照臂 = 现行**等权**（不传 weights ⇒ 与数据包里那份逐字同一口径） */
  const base = PC.screenPortfolio(ctx, { horizons: [H], days: { days: holdD } });
  out.equalWeight = base.error ? base : { keys: base.keys.length, rows: base.rows };
  if (W.error) { out.verdict = "训练段没有合格分量 ⇒ 不构造加权合成（**不是**找不到更好的权重，是分量本身不过关）：" + W.error; return out; }
  const keys = Object.keys(W.weights);
  if (keys.length < 2) { out.verdict = "合格分量只有 " + keys.length + " 个（<2）⇒ 加权合成无意义，不评。"; return out; }
  const wt = PC.screenPortfolio(ctx, { horizons: [H], weights: W.weights, keys: keys, days: { days: holdD } });
  if (wt.error) { out.error2 = wt.error; return out; }
  const bw = wt.rows[0], be = base.rows[0];
  const netW = bw.full.mean == null ? null : bw.full.mean - PC.CFG.roundTripCostPct;
  const netE = be.full.mean == null ? null : be.full.mean - PC.CFG.roundTripCostPct;
  out.weighted = { rows: wt.rows };
  /* ⚠⚠ **判据 ③ 的已知缺口，读结论前必读**（2026-10-03 实测确认，本轮只如实标注、未改判据）：
   *   预注册判据 ③ 是「**非重叠** |t| ≥ 2」（与 `CFG.PROMOTION.minTIndep` / `picks_panel.promotionCheck` 同口径），
   *   但 `screenPortfolio` 返回的 `full.t` 是**日级** t —— h>1 时相邻日的 h 日前瞻高度重叠，独立读数只有
   *   `days/h` 个 ⇒ **日级 t 系统性高估**。实测 h=20 的加权合成留出段：**日级 t 1.48 → 非重叠 t ≈ −0.47**
   *   （用 `picks_panel.promotionCheck` 的同一套抽稀口径复算，`n=12`）⇒ **结论相反**。
   *   ⇒ 所以下面那句"同时满足四条"**不等于晋级**：判据 ③ 在这里是**未计算**的，
   *     真判据在 `promotionCheck`（单因子路径，唯一实现）与 `--stage=combo` 的后续补算里。
   *   为什么不在这里再算一遍：那要复刻 `screenPortfolio` 内部的加权排序循环（`screenPortfolio` 不导出逐日序列），
   *     本轮试过并要求两套口径逐项对拍 —— 对拍没降下来 ⇒ 按项目纪律**宁可标注缺口，也不要第二套口径**。 */
  const TINDEP_UNKNOWN = "⚠ **判据③（非重叠 |t| ≥ " + PR.minTIndep + "）在本 stage 未计算**：这里只有**日级** t " +
    fmt(bw.full.t) + "，而日级 t 会**系统性高估**（h>1 时相邻窗口重叠）。实测同口径复算 h=20 的加权合成留出段为 " +
    "**非重叠 t ≈ −0.47（n=12）**，与日级 t 反号 ⇒ **本 stage 的「通过」不构成晋级**，" +
    "真判据请走 `picks_panel.promotionCheck`（单因子路径的唯一实现）。";
  out.judged = {
    weightedNetHoldout: r2(netW), equalNetHoldout: r2(netE),
    diffNet: (netW == null || netE == null) ? null : r2(netW - netE),
    windowsOk: bw.full.indep >= PR.minWindows, bothHalvesPositive: bw.bothPositive,
    dailyT: bw.full.t, tIndepComputed: false,
    beatsEqual: (netW != null && netE != null) ? netW > netE : null
  };
  const J = out.judged;
  const head = (J.weightedNetHoldout > 0 && J.windowsOk && J.bothHalvesPositive && J.beatsEqual)
    ? "★ 加权合成在**留出段**满足判据 ①②④⑤四条（**判据③未计算**）⇒ 只到「值得用 promotionCheck 复核」这一步，"
    : "不通过：" + [
      J.weightedNetHoldout > 0 ? null : "留出段净超额 " + fmt(J.weightedNetHoldout) + "% ≤ 0",
      J.windowsOk ? null : "非重叠窗口 " + bw.full.indep + " < " + PR.minWindows,
      J.bothHalvesPositive ? null : "留出段两半段未同为正",
      J.beatsEqual ? null : "没有优于等权对照（" + fmt(J.diffNet) + "pp）"
    ].filter(Boolean).join("；") + " ⇒ 按预注册判据 **不采纳**，等权合成一行不改。";
  out.verdict = (head + " " + TINDEP_UNKNOWN);
  return out;
}

const res = stage === "combo" ? stageCombo() : stageCost();
if (AS_JSON) { console.log(JSON.stringify(res, null, 1)); process.exit(res && res.error ? 1 : 0); }

console.log("=== 借入量化公式 · 只读评估（--stage=" + stage + "）===");
if (stage === "cost") {
  if (res.error) { console.log("✗ " + res.error); process.exit(1); }
  console.log("评估窗口 " + res.evaluatedDays + " 天 · **同日可配对** " + res.pairedDays + " 天 · topN=" + res.topN);
  console.log("\n臂                    平均组合日波动%   有效持仓数   最大权重%   覆盖率");
  res.arms.forEach(a => {
    const m = a.lastMeta || {};
    console.log("  " + a.label.padEnd(18) + String(a.meanDailyVolPct).padStart(10) +
      String(m.effN == null ? "—" : m.effN).padStart(12) + String(m.maxW == null ? "—" : m.maxW).padStart(11) +
      String(m.covered == null ? "—" : (m.covered * 100).toFixed(0) + "%").padStart(11));
  });
  console.log("\n同日配对差（候选 − 现行逆波动率，**负数 = 波动更低**）：");
  console.log("  臂            均值差%   日级 t   bootstrap95%        更低天数占比   判据①");
  res.paired.forEach(p => {
    console.log("  " + p.arm.padEnd(14) + String(p.meanDiffPct).padStart(8) + String(p.t).padStart(8) +
      ("  [" + (p.boot95 ? p.boot95.lo + ", " + p.boot95.hi : "样本不足") + "]").padEnd(22) +
      String(p.windowsLowerPct + "%").padStart(12) + "   " + (p.pass1 ? "过" : "不过"));
  });
  console.log("\n判据：" + res.criteria.criteria);
  console.log("结论：" + res.verdict);
} else {
  if (res.error) { console.log("✗ " + res.error); process.exit(1); }
  console.log("期限 " + res.h + " 日 · 面板 " + res.panelDays + " 天 → 训练 " + res.trainDays + " / 留出 " + res.holdoutDays + " · 成本 " + res.cost + "%");
  console.log("\n训练段入选分量（权重 = |IC| 归一化）：");
  (res.weights.picks || []).forEach(p => console.log("  " + p.key.padEnd(18) + "IC " + String(p.ic).padStart(8) + "  t " + String(p.t).padStart(7) + "  edge " + String(p.edge).padStart(6) + "  w " + p.w));
  console.log("  被挡下的分量 " + (res.weights.skipped || []).length + " 个（方向错/反号/不显著/盖不住成本）");
  if (res.equalWeight && res.equalWeight.rows) console.log("\n等权对照（留出段）：" + JSON.stringify(res.equalWeight.rows[0]));
  if (res.weighted && res.weighted.rows) console.log("加权合成（留出段）：" + JSON.stringify(res.weighted.rows[0]));
  console.log("\n判据：" + res.criteria.criteria);
  console.log("结论：" + res.verdict);
}
process.exit(0);
