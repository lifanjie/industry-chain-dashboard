#!/usr/bin/env node
/* =============================================================================
 * test_picks_promote_frozen.js — **固定向量**：合成面板 + 受控的四关结果 → 冻结 `promotionCheck` 的输出
 *
 * 为什么要有它（补的是 2026-10-03 自查出的缺口）：
 *   `test_picks_frozen.js` 只覆盖 `screenPortfolio`（合成 + 取行）那一层；而 `promotionCheck`
 *   （`picks_promote.js`，「过四关 ≠ 能用」那三层）**只有出处对拍** —— 拆出 `picks_promote` 时验过
 *   "与拆分前逐数一致"，但那是**同一个实现自己跟自己比** ⇒ 改错了照样自洽。
 *   ⚠ 而且 `picks_promote.js` 里**另有一份行选取逻辑**（`cand.sort((a,b)=> sign>0 ? b.v-a.v : a.v-b.v)`
 *     + `slice(0, topN)`），它**不经过** `picks_toprows` ⇒ 上一套固定向量**覆盖不到**它。
 *
 * 本套件用**注入**把两个不确定源钉死：
 *   ① `panelDays` → 合成面板（150 天 × 40 行；不读 data/）；
 *   ② `factorIC`  → 受控的四关读数（通过/不通过**逐关**各造一条）⇒ 四关判定与"只对过关者评留出段"可判；
 *   ③ 真实 `screenIC`（**不重写它的判定**，它才是被测对象）＋ 真实统计口径。
 *
 * 覆盖的分支：四关逐关失败 · 留出段评测 · `promotedList` · `reasons` 汇总 · `verdict` 两种形态 ·
 *   `infeasible`（训练段窗口不足）· `allInfeasible`（留出段比面板还长）· 训练段无人过关。
 *
 * ⚠ 合成面板的硬约束（不满足就是**空转**，本套件自己判失败）：
 *   每个留出日的**有效行数必须 ≥ 30**（`picks_promote` 里有 `if (cand.length < 30) return;`
 *   —— 实测 20 行时留出段 `days:0`、且**不报错**）。所以下面第一条断言就是"留出段天数 == 120"。
 *
 * 判据：`node test/test_picks_promote_frozen.js`（< 1s，零生成数据依赖）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const Promote = require(path.join(ROOT, "src", "core", "picks_promote.js"));
const Screen = require(path.join(ROOT, "src", "core", "picks_screen.js"));
const Stats = require(path.join(ROOT, "src", "core", "picks_stats.js"));
const BT = require(path.join(ROOT, "src", "core", "backtest_stats.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const J = v => JSON.stringify(v);

console.log("=== 固定向量：合成面板 + 受控四关 → 冻结 promotionCheck 输出（不读 data/）===\n");

/* 前瞻：`f2`（可评估性）与 `f_FA` 同源。**两条候选共用同一列 `e2`**（`promotionCheck` 只读 `e2`/`f2`），
 * 但方向相反（`k_pass` sign=+1 取高分者、`k_pass2` sign=−1 取低分者）⇒ 它们的日序列互为镜像。
 * `e2 = i/39 − 0.418` **按行次单调**：排序一改、均值立刻变（这就是"合成输入 → 冻结输出"的抓手）。
 * ⚠ 两条都过四关但**收益率一正一负**（−0.27% vs +0.50% 量级）—— 用来钉住
 *   `promotionCheck` 的一条性质：**晋级判据不含「净为正」**（它判证据层级，不判能不能赚）。 */
const NR = 40, ND = 150;
const mkRows = (d) => {
  const rows = [];
  for (let i = 0; i < NR; i++) {
    rows.push({ code: "C" + String(i + 1).padStart(3, "0"),
      f_FA: (i * 3 + d) % 7, f_FB: (i * 2 + d) % 5,
      f2: (i * 3 + d) % 7, e2: i / 39 - 0.418 });
  }
  return rows;
};
const DAYS = [];
for (let d = 0; d < ND; d++) DAYS.push({ i: 900 + d, rows: mkRows(d) });

/* 受控四关：`screenIC` 的 `passed` 需要 `sameSign ∧ aligned ∧ |t| ≥ 2 ∧ |edge| ≥ cost`（cost=0.30）。
 * 逐关各破一条 ⇒ 可以断言"只有 k_pass / k_pass2 进留出段"，且 `reasons` 只统计它们。 */
const IC_FACTORS = [
  { key: "k_pass", label: "过四关·净负", field: "f_FA", sign: 1 },
  { key: "k_pass2", label: "过四关·尾部分组", field: "f_FB", sign: -1 },
  { key: "k_sign", label: "两半段反号", field: "f_FA", sign: 1 },
  { key: "k_align", label: "方向不符", field: "f_FA", sign: 1 },
  { key: "k_t", label: "t 不足", field: "f_FA", sign: 1 },
  { key: "k_edge", label: "价差不足", field: "f_FA", sign: 1 }
];
const b = (ic, t, sameSign, aligned, edge) => ({ ic: ic, t: t, sameSign: sameSign, aligned: aligned, edge: edge, h1: ic, h2: ic });
const FAKE_IC = {
  candidates: {
    k_pass: { label: "过四关·净负", byH: { 2: b(0.05, 5, true, true, 1.0) } },
    k_pass2: { label: "过四关·尾部分组", byH: { 2: b(-0.04, 4, true, true, 0.9) } },
    k_sign: { label: "两半段反号", byH: { 2: b(0.05, 5, false, true, 1.0) } },
    k_align: { label: "方向不符", byH: { 2: b(0.05, 5, true, false, 1.0) } },
    k_t: { label: "t 不足", byH: { 2: b(0.05, 1.0, true, true, 1.0) } },
    k_edge: { label: "价差不足", byH: { 2: b(0.05, 5, true, true, 0.1) } }
  }
};
const CFG = { roundTripCostPct: 0.3, horizons: [2],
  PROMOTION: { minWindows: 12, minTIndep: 2, minHoldoutDays: 120, topN: 10 } };
const DEPS = { CFG: CFG, factorIC: () => FAKE_IC, panelDays: () => ({ days: DAYS }),
  screenIC: Screen.screenIC, IC_FACTORS: IC_FACTORS, statsOf: BT.statsOf, round: Stats.round, round1: Stats.round1 };
/** 按不同 `PR` 重注一次（各分支都要独立的配置） */
const initWith = (PR, horizon) => Promote.init({ CFG: { roundTripCostPct: 0.3, horizons: [horizon],
  PROMOTION: PR }, factorIC: () => FAKE_IC, panelDays: () => ({ days: DAYS }),
  screenIC: Screen.screenIC, IC_FACTORS: IC_FACTORS, statsOf: BT.statsOf, round: Stats.round, round1: Stats.round1 });

Promote.init(DEPS);
const r = Promote.promotionCheck({}, { horizons: [2] });

chk("① 未报 error、面板天数锁定", !r.error && r.panel.days === ND, r.error || ("days=" + r.panel.days));
chk("② 切分点：150 天 − 留出 120 = 训练 30 天 / 15 窗口", (function () {
  const x = (r.byHorizon || [])[0] || {};
  return x.h === 2 && x.cut === 30 && x.trainDays === 30 && x.trainWin === 15;
})(), J((r.byHorizon || [])[0] && { h: r.byHorizon[0].h, cut: r.byHorizon[0].cut, trainDays: r.byHorizon[0].trainDays, trainWin: r.byHorizon[0].trainWin }));
chk("③ ★ 只对训练段过四关者评留出段（6 条候选 ⇒ 恰好 2 条进）",
  (r.byHorizon[0] || {}).trainPassed === 2 && r.tested === 2, "trainPassed=" + (r.byHorizon[0] || {}).trainPassed + " tested=" + r.tested);
chk("④ ★ 留出段天数 = 120（< 30 行会静默变 0 —— 这是反空转的第一道）",
  r.rows.length === 2 && r.rows.every(x => x.hold.days === 120),
  J(r.rows.map(x => x.hold.days)));
chk("⑤ ★★ 冻结：`k_pass` 走通两层 / `k_pass2` **过了训练段却倒在留出段**（t 1.5 < 2）",
  (function () {
    const by = {}; r.rows.forEach(x => { by[x.key] = x; });
    return by.k_pass && by.k_pass2 && by.k_pass.pass === true && by.k_pass.miss.length === 0 &&
      by.k_pass2.pass === false && by.k_pass2.hold.tIndep === 1.5 &&
      /非重叠 t 1.5 < 2/.test(by.k_pass2.miss[0]);
  })(), J(r.rows.map(x => ({ k: x.key, pass: x.pass, tIndep: x.hold.tIndep, miss: x.miss }))));
chk("⑥ 冻结：promotedList = 只有走通两层的那个", r.promoted === 1 && r.promotedList.length === 1 &&
  /过四关·净负/.test(r.promotedList[0]), J(r.promotedList));
chk("⑦ 冻结：留出段统计（天数/窗口/非重叠 n/两半段符号/非重叠 t ≥ 2）", (function () {
  const x = r.rows.filter(y => y.key === "k_pass")[0] || {};
  const h = x.hold || {}, h1 = x.hold1 || {}, h2 = x.hold2 || {};
  return h.days === 120 && h.windows === 60 && h.nIndep === 60 &&
    (h.mean != null && h.mean > 0 && h.mean < 1) &&
    (h.tIndep != null && h.tIndep >= 2) &&
    ((h1.mean > 0 && h2.mean > 0) === true);
})(), J(r.rows.filter(y => y.key === "k_pass")[0] && (function () { const x = r.rows.filter(y => y.key === "k_pass")[0]; return { hold: x.hold, h1: x.hold1.mean, h2: x.hold2.mean }; })()));
chk("⑧ ★★ 晋级判据**只看证据层级、不看能不能赚**：走通两层的 `k_pass` 净超额 **−0.27%（负）**仍判 promoted",
  r.promoted === 1 && r.rows.filter(x => x.key === "k_pass")[0].hold.net < 0 &&
  r.rows.filter(x => x.key === "k_pass")[0].hold.mean > 0,
  J(r.rows.map(x => ({ k: x.key, mean: x.hold.mean, net: x.hold.net }))));
chk("⑨ reasons 只统计「倒在留出段」的行（4 条被挡在训练段的候选一条都不算）",
  r.reasons && r.reasons["留出段不显著"] === 1 && Object.keys(r.reasons).length === 1,
  J(r.reasons));
chk("⑩ ★ verdict 点名**条数**与**是哪一个**（走通的只有 1 个 ⇒ E3 形态、且点名那一个）",
  /走通三层/.test(r.verdict) && /1 个候选/.test(r.verdict) && /过四关·净负/.test(r.verdict) &&
  /非重叠 t 6\.62/.test(r.verdict), r.verdict.slice(0, 110));

/* ── 分支：训练段窗口不足 ⇒ infeasible（不是「没找到」，是「样本不够回答」）─────── */
initWith({ minWindows: 12, minTIndep: 2, minHoldoutDays: 120, topN: 10 }, 4);
const r2 = Promote.promotionCheck({}, { horizons: [4] });   /* 训练 30 天 / 4 = 7 窗口 < 12 */
chk("⑪ 训练段窗口不足 ⇒ infeasible，且注明「无法既选因子又留出检验」（不硬算）",
  r2.rows.length === 0 && r2.infeasible.length === 1 && /无法既选因子又留出检验/.test(r2.infeasible[0].why),
  J(r2.infeasible));

/* ── 分支：留出段比面板还长 ⇒ cut<=0 的 infeasible ───────────────────────────── */
initWith({ minWindows: 12, minTIndep: 2, minHoldoutDays: 999, topN: 10 }, 2);
const r3 = Promote.promotionCheck({}, { horizons: [2] });
chk("⑫ 留出段比面板还长 ⇒ infeasible「比面板还长」+ allInfeasible + verdict 说成「样本不足以回答」",
  r3.rows.length === 0 && r3.allInfeasible === true && /面板还不够长/.test(r3.verdict) && /样本不足以回答/.test(r3.verdict),
  r3.verdict.slice(0, 100));

/* ── 分支：训练段无人过关（screenIC 给空）⇒ 明确报「没有可检验对象」 ─────────────── */
Promote.init({ CFG: CFG, factorIC: () => ({ candidates: { k_t: { label: "t 不足", byH: { 2: b(0.05, 1.0, true, true, 1.0) } } } }),
  panelDays: () => ({ days: DAYS }), screenIC: Screen.screenIC, IC_FACTORS: IC_FACTORS,
  statsOf: BT.statsOf, round: Stats.round, round1: Stats.round1 });
const r4 = Promote.promotionCheck({}, { horizons: [2] });
chk("⑬ 训练段无人过关 ⇒ rows 为空 + verdict 点明「没有候选过四关」",
  r4.rows.length === 0 && r4.tested === 0 && /没有候选过四关/.test(r4.verdict), r4.verdict.slice(0, 100));

/* ── 恢复主配置（本套件结束时不留脏注入）──────────────────────────────────── */
Promote.init(DEPS);

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：合成 150 天 × " + NR + " 行 · 受控四关 6 条 · 覆盖 4 个分支）"));
process.exit(fail ? 1 : 0);
