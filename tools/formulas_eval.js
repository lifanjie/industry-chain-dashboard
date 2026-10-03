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
/* ★ 判据 ③ 的**唯一算法**（与 `picks_promote.promotionCheck` 同一口径）：把日序列每 h 天取一个样本
 * ⇒ 前瞻窗口互不重叠。h>1 时相邻日的 h 日前瞻高度重叠，日级 t 把 n 当成了独立样本数，
 * 真正的独立读数只有 n/h 个 ⇒ **日级 t 系统性高估**（实测 h=20 留出段：日级 1.48 / 非重叠 −0.47，**反号**）。
 * 入参是 `screenPortfolio` 的 `dailyHold[h]`（每项 `{i, v}`；纯数字数组也认）。 */
const tIndepOf = (rows, h) => {
  const arr = (rows || []).map(x => (x != null && typeof x === "object") ? x.v : x).filter(v => v != null && isFinite(v));
  const no = []; for (let i = 0; i < arr.length; i += h) no.push(arr[i]);
  const s = statsOf(no);
  return { t: (s.n > 1 && s.std > 0) ? s.mean / (s.std / Math.sqrt(s.n)) : null,
    n: s.n, windows: Math.floor(arr.length / h), mean: s.mean, sd: s.std };
};
/* ★ 逐项对拍：`dailyHold` 必须**就是** `rows[h].full` 那几格统计量所依据的那份序列 ——
 * 否则判据 ③ 就成了"第二套口径"（本项目一贯拒绝的东西）。判据**逐列对应**（别拿不同列互比）：
 *   日级均值 === `rows[h].full.mean` ∧ **日级** t === `rows[h].full.t` ∧ 天数 === `full.days`
 *   ∧ `floor(天数/h)` === `full.indep`。
 * ⚠ 2026-10-03 第一版就写错了：拿**非重叠** t（−0.47）去比 `full.t`（日级 1.48）⇒ **假红**。
 *   非重叠 t 是**判据 ③ 的读数**、不是"出处对拍"的靶子；对拍只认同一列。
 * 对不上 ⇒ **判失败**（不是警告）：宁可拒绝出结论，也不拿来源不明的序列当判据。 */
function crossCheckArm(label, arm, h) {
  const row = (arm && arm.rows) ? arm.rows.filter(r => r.h === h)[0] : null;
  const vals = ((arm && arm.dailyHold && arm.dailyHold[h]) || [])
    .map(x => (x != null && typeof x === "object") ? x.v : x).filter(v => v != null && isFinite(v));
  const st = vals.length ? statsOf(vals) : null;
  const tDay = (st && st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
  const ti = tIndepOf(arm && arm.dailyHold ? arm.dailyHold[h] : null, h);
  const got = { days: vals.length, mean: r2(st ? st.mean : null), t: r2(tDay), indep: Math.floor(vals.length / h) };
  const want = row ? { days: row.full.days, mean: row.full.mean, t: row.full.t, indep: row.full.indep } : null;
  const ok = !!(want && got.days === want.days && got.mean === want.mean && got.t === want.t && got.indep === want.indep);
  return { arm: label, h: h, ok: ok, dailyHold: got, reported: want, ti: ti,
    why: ok ? null : (want == null ? "取不到 rows[h]" : "dailyHold 的**日级**逐列统计量与报出值不等（取整后仍不同）") };
}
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
  /* 对照臂 = 现行**等权**（不传 weights ⇒ 与数据包里那份逐字同一口径）。
   * `holdFrom` = 留出段首日的**日序号** ⇒ `screenPortfolio` 顺带把留出段的逐日序列切好（判据③用）。 */
  const holdFrom = holdD[0].i;
  const base = PC.screenPortfolio(ctx, { horizons: [H], days: { days: holdD }, holdFrom: holdFrom });
  out.equalWeight = base.error ? base : { keys: base.keys.length, rows: base.rows };
  if (W.error) { out.verdict = "训练段没有合格分量 ⇒ 不构造加权合成（**不是**找不到更好的权重，是分量本身不过关）：" + W.error; return out; }
  const keys = Object.keys(W.weights);
  if (keys.length < 2) { out.verdict = "合格分量只有 " + keys.length + " 个（<2）⇒ 加权合成无意义，不评。"; return out; }
  const wt = PC.screenPortfolio(ctx, { horizons: [H], weights: W.weights, keys: keys, days: { days: holdD }, holdFrom: holdFrom });
  if (wt.error) { out.error2 = wt.error; return out; }
  const bw = wt.rows[0], be = base.rows[0];
  const netW = bw.full.mean == null ? null : bw.full.mean - PC.CFG.roundTripCostPct;
  const netE = be.full.mean == null ? null : be.full.mean - PC.CFG.roundTripCostPct;
  out.weighted = { rows: wt.rows };
  /* ★★ 判据 ③（**非重叠** |t| ≥ 2）现在**真算**（2026-10-03 补上，此前只标注缺口）：
   *   来源是 `screenPortfolio` 的 `dailyHold`（留出段逐日序列，由 `holdFrom` 切好）。
   *   ⚠ 必须先用 `crossCheckArm` **逐项对拍**（dailyHold 的日级均值/日级 t 必须等于 `rows[h]` 报出的那两个数）：
   *     对拍不过就说不出"这两套是同一个口径"，判据 ③ 也就不成立 ⇒ **判失败**，不发结论。
   *   实测（h=20）：日级 t 1.48 / **非重叠 t −0.47（n=12）** ⇒ 这正是"日级 t 会给出相反结论"的现场。 */
  const ccW = crossCheckArm("加权合成", wt, H), ccE = crossCheckArm("等权对照", base, H);
  const crossCheck = { weighted: ccW, equal: ccE, allMatch: ccW.ok && ccE.ok };
  const tiW = ccW.ti, tiE = ccE.ti;
  const windowsOk = tiW.windows >= PR.minWindows;
  const sigOk = tiW.t != null && Math.abs(tiW.t) >= PR.minTIndep;
  out.judged = {
    weightedNetHoldout: r2(netW), equalNetHoldout: r2(netE),
    diffNet: (netW == null || netE == null) ? null : r2(netW - netE),
    windowsOk: windowsOk, bothHalvesPositive: bw.bothPositive,
    dailyT: bw.full.t, tIndep: r2(tiW.t), tIndepN: tiW.n, tIndepEqual: r2(tiE.t), tIndepOk: sigOk,
    tIndepThreshold: PR.minTIndep,
    crossCheckOk: crossCheck.allMatch,
    beatsEqual: (netW != null && netE != null) ? netW > netE : null
  };
  out.crossCheck = crossCheck;
  const J = out.judged;
  /* 对拍不过 ⇒ 判失败（不发"通过"），并把两边的数都摊开给人看 */
  const head = !crossCheck.allMatch
    ? "✗ **口径对拍失败**（`dailyHold` 的逐日统计量 ≠ `screenPortfolio` 报出的 ⇒ 判据③依据的序列来源不明，**不发言**）：" +
      JSON.stringify({ 加权: ccW, 等权: ccE })
    : (J.weightedNetHoldout > 0 && J.windowsOk && J.bothHalvesPositive && J.tIndepOk && J.beatsEqual)
    ? "★ 加权合成在**留出段**同时满足五条（判据③按**非重叠** t = " + fmt(J.tIndep) + "，n=" + J.tIndepN + "）" +
      " ⇒ 可进入「要不要进数据包」的人工裁决（**本工具不改任何默认**）。"
    : "不通过：" + [
      J.weightedNetHoldout > 0 ? null : "留出段净超额 " + fmt(J.weightedNetHoldout) + "% ≤ 0",
      J.windowsOk ? null : "留出段非重叠窗口 " + tiW.windows + " < " + PR.minWindows,
      J.bothHalvesPositive ? null : "留出段两半段未同为正",
      J.tIndepOk ? null : "留出段**非重叠** |t| " + fmt(J.tIndep) + " < " + PR.minTIndep +
        "（日级 t " + fmt(J.dailyT) + " 是**高估**，不作判据；等权对照非重叠 t " + fmt(J.tIndepEqual) + "）",
      J.beatsEqual ? null : "没有优于等权对照（" + fmt(J.diffNet) + "pp）"
    ].filter(Boolean).join("；") + " ⇒ 按预注册判据 **不采纳**，等权合成一行不改。";
  out.verdict = head;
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
  if (res.crossCheck) {
    const c = res.crossCheck;
    console.log("\n★ 判据 ③（非重叠 |t| ≥ " + (res.judged ? res.judged.tIndepThreshold : 2) +
      "）的**对拍**（不通过就判失败、不发言）：");
    [c.weighted, c.equal].forEach(x => console.log("  " + x.arm.padEnd(10) +
      "dailyHold 天数 " + String(x.dailyHold.days).padStart(4) + " / 报出 " + String(x.reported ? x.reported.days : "—").padStart(4) +
      " · 日级均值 " + fmt(x.dailyHold.mean) + " / " + fmt(x.reported ? x.reported.mean : null) +
      " · 日级 t " + fmt(x.dailyHold.t) + " / " + fmt(x.reported ? x.reported.t : null) +
      "  ⇒ " + (x.ok ? "一致" : "**不一致： " + x.why + "**")));
    if (res.judged) console.log("  判据 ③ 读数：加权 **非重叠 t " + fmt(res.judged.tIndep) + "（n=" + res.judged.tIndepN + "）**" +
      " · 等权非重叠 t " + fmt(res.judged.tIndepEqual) +
      " · 日级 t（高估，仅披露）" + fmt(res.judged.dailyT));
  }
  console.log("\n判据：" + res.criteria.criteria);
  console.log("结论：" + res.verdict);
}
process.exit(0);
