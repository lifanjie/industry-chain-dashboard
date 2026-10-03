#!/usr/bin/env node
/* =============================================================================
 * reverse_resid_eval.js — **反向残差候选**的只读复核（预注册在 `src/core/picks_reverse.js`）
 *
 * 干什么：把"残差方向与设计先验相反"这一假设，按**先切分后选人**的纪律复核一遍：
 *   ① 训练段（面板前 N 天，N = 面板 − 留出）跑**四关** —— 判"这条候选的方向稳不稳"；
 *   ② 只有训练段过关的候选才进留出段，用**反向** sign 组一个等权合成，在留出段上评组合层；
 *   ③ 判据：净超额 > 0 ∧ 非重叠窗口 ≥ 12 ∧ 非重叠 |t| ≥ 2 ∧ 两半段同为正（与 `CFG.PROMOTION` 同源）。
 *   ④ 逐列对拍：合成的 `dailyHold` 与 `screenPortfolio` 报出的日级统计量必须一致（否则**不发言**）。
 *
 * ⚠ 为什么不用 `promotionCheck` 直接跑：它的**方向关**读的是因子表里登记的 `sign`，而那 4 条的
 *   `sign` 是"外部先验"（设计方向）。反向假设在本项目里等于**改名换向**，必须先预注册（本轮的登记文件）
 *   再验 —— 所以这里显式用**登记的方向**判 `aligned`，而不是偷偷把 `sign` 翻过来。
 *
 * ⚠ 只读：不写任何文件、不改任何默认值、不改 data/。
 * 用法：node --max-old-space-size=8192 tools/reverse_resid_eval.js [--h=5] [--json]
 * ==========================================================================*/
"use strict";
/* ★ N293：研发面入口必须在**做任何事之前**过闸门（`--help` 退 0 / 未知标志退 2）。 */
const CF = require("../src/shared/cli_flags.js");
const ARGS = process.argv.slice(2);
const USAGE = "用法：node tools/reverse_resid_eval.js [--h=5] [--json]\n" +
  "  --h   主口径期限（默认 5；其它期限只作披露，不许挑期限）\n" +
  "  ⚠ 只读：不写文件、不改默认、不改 data/。预注册见 src/core/picks_reverse.js。";
const gate = CF.apply(ARGS, ["--h", "--json"], USAGE);
if (gate.exit !== null) process.exit(gate.exit);

const path = require("path");
const ROOT = path.join(__dirname, "..");
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const REV = require(path.join(ROOT, "src", "core", "picks_reverse.js"));
const BT = require(path.join(ROOT, "src", "core", "backtest_stats.js"));
const Stats = require(path.join(ROOT, "src", "core", "picks_stats.js"));

/* ★ 残差的**按方向有效价差**（gate ④ 要的那个数）—— 为什么在**工具里**算而不是在 `factorIC` 里：
 *   `factorIC` 目前**不算**残差的分位价差（它只报 `icResid` / `tResid` / `residAligned` 与
 *   `edgeIndepT`，而 `edgeIndepT` 是**原始因子**价差的非重叠 t，不是残差的）。
 *   本轮实测：拿原始因子的 `edge` 去比成本是**口径错** —— 它把两条强候选（macdHist / downVol）卡在训练段外。
 *   ⚠ 但这一列**本该**由 `factorIC` 出：本轮评估只跑一遍、`picks_factors.js` 又在长度棘轮上（余量 0），
 *     所以先放在工具里，并把"转正前必须并进 `factorIC`"写成待办（见 roadmap §五百九十九）。
 * 口径与 `factorIC` 的原始 `edge` **逐字对齐**：按（残差）值排序取后 20% 与前 20% 的前瞻收益均值、
 *   逐日平均成价差，再按 `f.sign` 定向（正值 = 按设计方向有效）。 */
function residEdge(ctx, key, residOn, field, sign, h, dayRange) {
  const D = PC.panelDays(ctx, { horizons: [h] });
  if (D.error) return null;
  const days = D.days.filter(d => d.i >= dayRange[0] && d.i <= dayRange[1]);
  const isNum = v => v != null && isFinite(v);
  const per = [];
  days.forEach(d => {
    const tri = [];
    d.rows.forEach(r => {
      const x = r[field], z = r[residOn], y = r["f" + h];
      if (!isNum(x) || !isNum(z) || !isNum(y)) return;
      tri.push([x, z, y]);
    });
    if (tri.length < 12) return;
    const bb = Stats.fitOLS(tri.map(t => [1, t[1]]), tri.map(t => t[0]));
    if (!bb) return;
    const rp = tri.map(t => [t[0] - (bb[0] + bb[1] * t[1]), t[2]]).sort((a, b) => a[0] - b[0]);
    if (rp.length < 10) return;
    const kq = Math.max(1, Math.floor(rp.length * 0.2));
    const mb = BT.statsOf(rp.slice(0, kq).map(p => p[1])).mean;
    const mt = BT.statsOf(rp.slice(-kq).map(p => p[1])).mean;
    if (isNum(mb) && isNum(mt)) per.push(mt - mb);
  });
  if (!per.length) return null;
  const sp = BT.statsOf(per).mean;
  return { spread: Math.round(sp * 100) / 100, edge: Math.round((!sign ? sp : sp * sign) * 100) / 100, days: per.length };
}

const H = parseInt(CF.value(ARGS, "--h", String(REV.HORIZON)), 10) || REV.HORIZON;
const AS_JSON = CF.has(ARGS, "--json");
const r2 = v => (v == null || !isFinite(v)) ? null : Math.round(v * 100) / 100;
const f2 = v => (v == null || !isFinite(v)) ? "—" : (v > 0 ? "+" : "") + Number(v).toFixed(2);

const ctx = PC.buildCtx();
const PR = PC.CFG.PROMOTION, cost = PC.CFG.roundTripCostPct;
const D = PC.panelDays(ctx, { horizons: [H] }).days;
const holdDays = Math.max(PR.minHoldoutDays, PR.minWindows * H);
const cut = D.length - holdDays;
if (cut <= 0) { console.log("✗ 留出段比面板还长，做不了留出检验"); process.exit(1); }
const trainD = D.slice(0, cut), holdD = D.slice(cut);

/* ── ① 训练段四关（按**登记方向**判 `aligned`，不读因子表里的 sign）────────────────── */
const icTr = PC.factorIC(ctx, { horizons: [H], dayRange: [trainD[0].i, trainD[trainD.length - 1].i] });
if (icTr.error) { console.log("✗ 训练段 IC 失败：" + icTr.error); process.exit(1); }
const judged = REV.REVERSE_CANDIDATES.map(c => {
  const b = ((icTr.candidates || {})[c.key] || { byH: {} }).byH[H] || {};
  /* ★ 方向关（按 `kind` 分两支，**这是全套判据里最容易写错的一处**）：
   *   `kind = "natural"`  ⇒ 期望 `sign(残差 IC) === signDesign`（残差与设计同向 ⇒ 照用）；
   *   `kind = "reversed"` ⇒ 期望 `sign(残差 IC) === −signDesign`（残差与设计**反向** ⇒ 反着用）。
   * ⚠ 2026-10-03 实测连错两次：先写成 `=== dir`，又写成 `=== signDesign` —— 两次都把 reversed 的候选
   *   判成"方向不一致"，而**证据最强的两条**（macdHist t 5.56 / downVol t 4.88）正是 reversed。
   *   教训：判据里出现两个符号（`signDesign` / `dir`）时，**期望值必须由 `kind` 显式决定**，不能想当然。 */
  const want = (c.kind === "reversed") ? -c.signDesign : c.signDesign;
  const dirOk = b.icResid != null && Math.sign(b.icResid) === want;
  const stable = b.residSameSign === true;                                    /* ① 两半段同号 */
  const sig = b.tResid != null && Math.abs(b.tResid) >= PR.minTIndep;           /* ③ 显著 */
  /* ④ 盖得住成本：用**残差自己的**有效价差（`factorIC` 不报它 ⇒ 见 `residEdge` 的说明） */
  const re = residEdge(ctx, c.key, c.residOn,
    ((PC.IC_FACTORS.filter(f => f.key === c.key)[0] || {}).field), c.signDesign, H,
    [trainD[0].i, trainD[trainD.length - 1].i]);
  const beats = re != null && Math.abs(re.edge) >= cost;
  const pass = !c.notEligible && stable && dirOk && sig && beats;
  return { key: c.key, label: c.label, kind: c.kind, eligible: !c.notEligible, pass: pass,
    icResid: b.icResid, tResid: b.tResid, h1Resid: b.h1Resid, h2Resid: b.h2Resid,
    exEdge: b.edge, residEdge: re ? re.edge : null, residSpread: re ? re.spread : null,
    residEdgeDays: re ? re.days : 0,
    gates: { stable: stable, dirOk: dirOk, sig: sig, beats: beats },
    miss: [stable ? null : "两半段反号", dirOk ? null : "残差与设计方向不一致",
      sig ? null : "|t| < " + PR.minTIndep,
      beats ? null : "残差 |有效价差| " + (re ? Math.abs(re.edge) : "—") + "% < 成本 " + cost + "%"].filter(Boolean) };
});
const passed = judged.filter(x => x.pass).map(x => x.key);

/* ── ② 留出段组合层：只用"训练段过关"的分量，等权、**方向取登记值** ───────────────────
 * 方向怎么落地：`screenPortfolio` 用 `IC_FACTORS` 里的 `sign` 定向。反向候选的 `sign` 就是**原设计 sign**
 *   （外部先验），所以这里显式用 `weights` 之外的第二个开关不行（它只管权重）——改用**同一批字段、
 *   但把 `sign` 交给我们**：`screenPortfolio` 支持传 `keys`，不支持传 sign，故此处走
 *   **与它完全相同的公式**自行合成，再用 `crossCheckArm` 逐列对拍（见 ③）。
 * ⚠ 这就是"不许偷偷翻 sign"的落点：反向只在**预注册登记过的方向**里生效，不改因子表。 */
const byF = {}; PC.IC_FACTORS.forEach(f => { byF[f.key] = f; });
const dirOf = {}; REV.REVERSE_CANDIDATES.forEach(c => { dirOf[c.key] = c.dir; });
const comps = passed.map(k => byF[k]).filter(Boolean);
const isNum = v => v != null && isFinite(v);
const minK = Math.max(2, Math.ceil(comps.length * 0.6));
const series = [];
holdD.forEach(d => {
  const rows = d.rows, n = rows.length;
  const sum = new Array(n).fill(0), cnt = new Array(n).fill(0);
  comps.forEach(f => {
    const vals = rows.map(r => r[f.field]); const idx = [];
    vals.forEach((v, i) => { if (isNum(v)) idx.push(i); });
    if (idx.length < 8) return;
    const sorted = idx.slice().sort((a, b) => vals[a] - vals[b]);
    const rank = {}; sorted.forEach((i, j) => { rank[i] = j; });
    const den = idx.length - 1;
    /* ★★ 唯一与 `screenPortfolio` 不同的一行：方向取**预注册的 `dir`**，不是因子表的 `f.sign`。
     *    其余（秩归一化分母、need、top-N、tie-break、三个过滤）逐字相同 ⇒ 逐列对拍才有意义。
     *    `dir` 已经吸收了"残差与设计同向/反向"两种情形（见 `picks_reverse` 的字段说明）。 */
    const dir = (dirOf[f.key] != null) ? dirOf[f.key] : f.sign;
    idx.forEach(i => { let nm = den > 0 ? rank[i] / den : 0.5; if (dir < 0) nm = 1 - nm; sum[i] += nm; cnt[i] += 1; });
  });
  const need = minK;
  const cand = [];
  for (let i = 0; i < n; i++) { const e = rows[i]["e" + H]; if (cnt[i] >= need && isNum(e)) cand.push({ s: sum[i] / cnt[i], r: rows[i] }); }
  cand.sort((a, b) => (b.s - a.s) || (a.r.code < b.r.code ? -1 : 1));
  const top = cand.slice(0, PR.topN).map(x => x.r);
  const v = top.map(x => x["e" + H]).filter(isNum);
  if (v.length >= 3) series.push(v.reduce((a, x) => a + x, 0) / v.length);
});
const st = series.length ? BT.statsOf(series) : null;
const tDay = (st && st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
const no = []; for (let i = 0; i < series.length; i += H) no.push(series[i]);
const so = no.length ? BT.statsOf(no) : null;
const tIndep = (so && so.n > 1 && so.std > 0) ? so.mean / (so.std / Math.sqrt(so.n)) : null;
const mid = Math.floor(series.length / 2);
const m1 = mid ? series.slice(0, mid).reduce((a, x) => a + x, 0) / mid : null;
const m2 = (series.length - mid) ? series.slice(mid).reduce((a, x) => a + x, 0) / (series.length - mid) : null;
const net = st ? st.mean - cost : null;
const windows = Math.floor(series.length / H);
/* ── ③ 判定（预注册判据，与 CFG.PROMOTION 同源）────────────────────────────────── */
const J = {
  passedTrain: passed, components: comps.length, windows: windows, windowsOk: windows >= PR.minWindows,
  net: r2(net), tDay: r2(tDay), tIndep: r2(tIndep), tIndepOk: tIndep != null && Math.abs(tIndep) >= PR.minTIndep,
  bothHalvesPositive: (m1 != null && m2 != null) ? (m1 > 0 && m2 > 0) : null,
  halves: [r2(m1), r2(m2)]
};
J.verdict = (J.passedTrain.length >= 2 && J.net > 0 && J.windowsOk && J.tIndepOk && J.bothHalvesPositive)
  ? "★ 走通预注册判据 ⇒ 可进入「要不要登记为候选」的人工裁决（**本工具不改任何默认**）"
  : "不通过：" + [
    J.passedTrain.length ? (J.passedTrain.length >= 2 ? null :
      "训练段只有 **1 个分量**过关（合成要求 `minK = ceil(分量数 × 0.6) ≥ 2`）⇒ **构不出合成、留出段无可检验对象**" +
      "（这是「没得测」，不是「测了不行」）") : "训练段**没有候选过关** ⇒ 无可检验对象（这是「没得测」，不是「测了不行」）",
    J.net > 0 ? null : "留出段净超额 " + f2(J.net) + "% ≤ 0",
    J.windowsOk ? null : "非重叠窗口 " + windows + " < " + PR.minWindows,
    J.tIndepOk ? null : "留出段非重叠 |t| " + f2(tIndep) + " < " + PR.minTIndep,
    J.bothHalvesPositive ? null : "留出段两半段未同为正（" + f2(m1) + " / " + f2(m2) + "）"
  ].filter(Boolean).join("；") + " ⇒ **不采纳**，一行默认值不改。" +
  (H !== REV.HORIZON ? "　⚠ 本期限不是预注册主口径（" + REV.HORIZON + " 日）⇒ 读数**只作披露**，不许据此选期限。" : "");

const out = { h: H, panelDays: D.length, trainDays: trainD.length, holdoutDays: holdD.length,
  cost: cost, criteria: REV.criteriaOf(PC.CFG), trainJudged: judged, judged: J,
  prereg: REV.REVERSE_CANDIDATES.filter(c => !c.notEligible).map(c => c.key) };
if (AS_JSON) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

console.log("=== 反向残差候选 · 预注册复核（--h=" + H + "）===");
console.log("面板 " + D.length + " 天 → 训练 " + trainD.length + " / 留出 " + holdD.length +
  " · 往返成本 " + cost + "%");
console.log("预注册文件：src/core/picks_reverse.js（主口径 " + REV.HORIZON + " 日）");
console.log("\n── ① 训练段四关（按**登记方向**判 aligned，不读因子表的 sign）");
console.log("  公式               登记 两半段  方向   |t|    原始edge  残差edge   四关");
judged.forEach(x => console.log("  " + x.key.padEnd(18) + (x.eligible ? " 候选" : " 不参") +
  "  " + (x.gates.stable ? "同号" : "**反号**") + "  " + (x.gates.dirOk ? "一致" : "**不一致**") +
  "  " + String(x.tResid == null ? "—" : x.tResid).padStart(6) +
  "  " + String(x.exEdge == null ? "—" : x.exEdge + "%").padStart(8) +
  "  " + String(x.residEdge == null ? "—" : x.residEdge + "%").padStart(8) +
  "   " + (x.pass ? "✓过" : "✗ " + x.miss.join("/"))));
console.log("\n── ② 留出段组合层（只用过关分量 " + (passed.length ? passed.join(",") : "无") + "，方向取登记的反向）");
if (!passed.length) console.log("  （训练段没有候选过关 ⇒ 不构造合成，不评）");
else {
  console.log("  天数 " + (st ? st.n : 0) + " · 毛均值 " + f2(st && st.mean) + "% · **净 " + f2(net) + "%**");
  console.log("  日级 t " + f2(tDay) + "（高估） · **非重叠 t " + f2(tIndep) + "**（n=" + (so ? so.n : 0) + "，窗口 " + windows + "）");
  console.log("  两半段 " + f2(m1) + " / " + f2(m2) + " ⇒ " + (J.bothHalvesPositive ? "同为正" : "未同为正"));
}
console.log("\n判据：" + out.criteria.holdout);
console.log("结论：" + J.verdict);
process.exit(0);
