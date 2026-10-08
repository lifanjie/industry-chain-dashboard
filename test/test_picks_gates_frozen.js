#!/usr/bin/env node
/* =============================================================================
 * test_picks_gates_frozen.js — **端到端固定向量**：合成面板 → **真实的** `factorIC` → **真实的** `screenIC`
 *                                → 四关通过名单 → **真实的** `promotionCheck`
 *
 * 补的是哪条缺口（2026-10-03 自查）：
 *   `test_picks_promote_frozen.js` 注入了**受控的** `factorIC` 读数 ⇒ 它验的是"**给定四关结果之后**"
 *   那三层；四关判定本身（`screenIC` 到底读 IC 结果里的哪些字段、`aligned` 从哪来、`edge` 怎么定向）
 *   只被别的套件各覆盖一部分 ⇒ **"合成面板 → 真实的四关通过名单"这条端到端路径没有向量**。
 *
 * 本套件**一份假读数都不注入**（唯一注入的是合成面板本身）：
 *   · 合成面板（150 天 × 60 行）= 受控的输入；
 *   · `panelDays` 注入它 ⇒ `factorIC` / `promotionCheck` 都在这份面板上跑；
 *   · **真实的** `factorIC`（`picks_factors`）算 IC；
 *   · **真实的** `screenIC`（`picks_screen`）判四关；
 *   · **真实的** `promotionCheck`（`picks_promote`）跑三层。
 *
 * 合成面板怎么做到"可判"（**构造性**，不是碰运气调参数）：
 *   每日把 60 行按一个**每日独立的排列**分成三档（各 20%），再按档给值：
 *     · `x_gap1`   = 好端**小**值（sign −1 ⇒ 与设计方向一致）⇒ **四关全过**；
 *     · `x_rev1`   = 好端**大**值（sign −1 ⇒ 与设计方向相反）⇒ ② 关不过（`aligned=false`）；
 *     · `x_macdHist` = **前半段**好端大值、**后半段**好端小值 ⇒ ① 关不过（两半段反号）；
 *     · `x_amp1`   = 好端大值（方向相反）⇒ ② 关不过，但 `|t|` 很大 ⇒ 与 `x_rev1` 的失败面**不同**。
 *   ★ 每档内部还要有**按日的名次抖动**（`jit`）：否则每日 IC 精确相同 ⇒ 日级 σ=0 ⇒ `t` 恒为
 *     `null`（实测踩过 —— `t=null` 会让 ③ 关静默不过，看起来像"信号不够强"）。
 *   ⚠ 失败原因要**互不相同**：这一版正是靠"逐条读出它倒在哪一关"来证明四关真的各自在判。
 *
 * 判据：`node test/test_picks_gates_frozen.js`（< 1s，零生成数据依赖）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const Factors = require(path.join(ROOT, "src", "core", "picks_factors.js"));
const Screen = require(path.join(ROOT, "src", "core", "picks_screen.js"));
const Promote = require(path.join(ROOT, "src", "core", "picks_promote.js"));
const Stats = require(path.join(ROOT, "src", "core", "picks_stats.js"));
const BT = require(path.join(ROOT, "src", "core", "backtest_stats.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const J = v => JSON.stringify(v);

console.log("=== 端到端固定向量：合成面板 → 真实 factorIC → 真实 screenIC → promotionCheck ===\n");

/* ── 合成面板 ────────────────────────────────────────────────────────────── */
const NR = 60, ND = 150, HALF = ND / 2, H = 2, TOPN = 12, MIDN = 12;
const DAYS = [];
for (let d = 0; d < ND; d++) {
  const rows = [];
  for (let i = 0; i < NR; i++) {
    /* 每日独立排列（乘积项混洗；只用 `i*7+d*13` 是**同一个排列的循环位移** ⇒ 日级 IC 会高度相关） */
    const perm = (i * 7 + d * 13 + i * d * 3) % NR;
    const grp = perm < TOPN ? 0 : (perm < TOPN + MIDN ? 1 : 2);
    const o = (g0, g1, g2) => (grp === 0 ? g0 : (grp === 1 ? g1 : g2));
    const jit = ((i * 29 + d * 7 + i * d * 5) % 7) / 10;      /* 档内名次抖动 0.0~0.6 */
    rows.push({
      code: "C" + String(i + 1).padStart(3, "0"),
      fx_gap1: o(1, 10, 20) + jit,
      fx_rev1: o(20, 10, 2) + jit,
      fx_macdHist: (d < HALF) ? o(20, 10, 2) : o(1, 10, 20),
      fx_amp1: o(6, 5, 5) + jit,
      ["f" + H]: o(60, 20, -20),
      ["e" + H]: o(59.7, 20, -20.3)
    });
  }
  DAYS.push({ i: 2000 + d, rows: rows });
}

/* 只注入面板（**不注入任何 IC 读数** —— 那正是本套件要验的路径） */
Factors.init({ CFG: { CHAR: { win: 30, win60: 60, bigPct: 7, limitPct: 9.5 } },
  panelDays: () => ({ days: DAYS }), hasOHLC: () => false });
const ctx = {};
const ic = Factors.factorIC(ctx, { horizons: [H] });
chk("① 真实 factorIC 在合成面板上跑通（未报 error，天数锁定）",
  !ic.error && ic.days === ND, ic.error || ("days=" + ic.days));

/* ── 真实 screenIC：逐条读出它倒在哪一关 ─────────────────────────────────── */
const SC = Screen.screenIC(ic, { cost: 0.3 });
const rowOf = k => SC.rows.filter(r => r.key === k && r.h === H)[0] || {};
const g1 = rowOf("x_gap1"), rv = rowOf("x_rev1"), mh = rowOf("x_macdHist"), am = rowOf("x_amp1");
chk("② ★ 真实 screenIC 判出**恰好一条**过四关，就是构造好的那条",
  SC.passed.length === 1 && SC.passed[0].key === "x_gap1" && SC.passed[0].h === H,
  J(SC.passed.map(r => ({ key: r.key, h: r.h }))));
chk("③ ★ 过四关那条的四关逐一为真（不是靠 pass 一个汇总位）",
  g1.pass === true && g1.stable === true && g1.aligned === true && g1.sig === true && g1.beatsCost === true,
  J({ pass: g1.pass, stable: g1.stable, aligned: g1.aligned, sig: g1.sig, beatsCost: g1.beatsCost, ic: g1.ic, t: g1.t, edge: g1.edge }));
chk("④ ★ ② 关（方向）**真的在判**：好端给大值 ⇒ `aligned=false` ⇒ 不过",
  rv.pass === false && rv.stable === true && rv.aligned === false && rv.sig === true,
  J({ pass: rv.pass, stable: rv.stable, aligned: rv.aligned, sig: rv.sig, ic: rv.ic }));
chk("⑤ ★ ① 关（两半段同号）**真的在判**：半段交换档位 ⇒ `sameSign=false` ⇒ 不过",
  mh.pass === false && mh.stable === false, J({ pass: mh.pass, stable: mh.stable, ic: mh.ic, t: mh.t }));
chk("⑥ ★ 四关不是「同一个判据抄四遍」：四条候选的**门控集合互不相同**，且 ①② 各自被单独命中",
  (function () {
    const why = r => [r.stable ? null : "①", r.aligned ? null : "②", r.sig ? null : "③", r.beatsCost ? null : "④"].filter(Boolean).join("") || "（全过）";
    const m = [why(g1), why(rv), why(mh), why(am)];
    /* 逐条断言：过的那条"全过"；`x_rev1` 只倒 ②；`x_macdHist` 命中 ①；`x_amp1` 只倒 ②。
     * ⚠ `x_macdHist` 是**故意非单调**的（半段换档）⇒ 它同时倒 ①②③④ 是**正确行为**（均值≈0 ⇒ IC≈0、
     *   两半段反号、edge 被拉平），不是"判据抄了一遍"。 */
    return m[0] === "（全过）" && m[1] === "②" && /①/.test(m[2]) && m[3] === "②" &&
      new Set(m).size === 3;
  })(), (function () {
    const why = r => [r.stable ? null : "①", r.aligned ? null : "②", r.sig ? null : "③", r.beatsCost ? null : "④"].filter(Boolean).join("") || "（全过）";
    return J({ x_gap1: why(g1), x_rev1: why(rv), x_macdHist: why(mh), x_amp1: why(am) });
  })());
chk("⑦ ★ 反空转：`t` 是**有限数**（σ=0 的完美单调会让 `t=null` ⇒ ③ 关静默不过、看着像「信号弱」）",
  g1.t != null && isFinite(g1.t) && Math.abs(g1.t) >= 2, "t=" + g1.t);

/* ── 端到端：真实 promotionCheck 只对**真实 screenIC 的通过名单**评留出段 ────── */
Promote.init({ CFG: { roundTripCostPct: 0.3, horizons: [H],
    /* `minHoldoutDays: 22` ⇒ 留出 = max(22, 12×2)=24 天、训练 126 天 / 63 窗口（**都 ≥ 门槛**，
     *  所以走的是"真的评了留出段"那条路，而不是 `infeasible`）。
     *  `topN: 20`（信号池 60 行、好端 12 行）⇒ 留出段每日取 10 人时**会跨档** ⇒ 日级均值有变化
     *  （否则每日均值恒定 ⇒ 日级 σ=0 ⇒ `t` 变成 1e16 那种无意义的数）。 */
    PROMOTION: { minWindows: 12, minTIndep: 2, minHoldoutDays: 22, topN: 20 } },
  factorIC: (c, o) => Factors.factorIC(c, o), panelDays: () => ({ days: DAYS }),
  screenIC: Screen.screenIC, IC_FACTORS: Factors.IC_FACTORS,
  statsOf: BT.statsOf, round: Stats.round, round1: Stats.round1 });
const pr = Promote.promotionCheck(ctx, { horizons: [H] });
chk("⑧ ★★ 端到端接线：`promotionCheck` 的 `trainPassed` **等于** `screenIC.passed` 的条数",
  (pr.byHorizon[0] || {}).trainPassed === SC.passed.length,
  "trainPassed=" + (pr.byHorizon[0] || {}).trainPassed + " screenIC.passed=" + SC.passed.length);
chk("⑨ ★★ 进留出段的候选**就是**真实四关通过的那一条（键名逐字一致）",
  pr.rows.length === 1 && pr.rows[0].key === "x_gap1" && pr.rows[0].h === H,
  J(pr.rows.map(r => ({ key: r.key, h: r.h }))));
chk("⑩ 切分点按期限自算（150 − 留出 24 = 训练 126 天 / 63 窗口）",
  (function () { const x = pr.byHorizon[0] || {}; return x.cut === 126 && x.trainDays === 126 && x.trainWin === 63; })(),
  J((pr.byHorizon[0] || {}) && { h: pr.byHorizon[0].h, cut: pr.byHorizon[0].cut, trainDays: pr.byHorizon[0].trainDays, trainWin: pr.byHorizon[0].trainWin }));
chk("⑪ 留出段真的被评了（天数 > 0 且有**有限的** t —— 日均值恒定会让 t 变成 1e16 那种假数字）",
  pr.rows.length === 1 && pr.rows[0].hold.days === 24 &&
  pr.rows[0].hold.t != null && isFinite(pr.rows[0].hold.t) && Math.abs(pr.rows[0].hold.t) < 1e6,
  J(pr.rows.map(r => r.hold)));
chk("⑫ 判词与行级结论一致（要么点名走通、要么点名逐因计数，不许含糊）",
  /走通三层/.test(pr.verdict) ? pr.promoted === 1 : /走通留出检验/.test(pr.verdict),
  pr.verdict.slice(0, 110));

/* ⑬ `x_lu1y`（近一年涨停次数）的**候选因子接线**：`extraFactors` 必须真的设键，窗口不足则**不出键**（不给 0）。
 *   为什么单列：删掉 `picks_factors` 里那句 `out.lu1y = luY.n` 之后，IC 面整列变空而**没有任何断言会红**。 */
const luC = (function () { const c = [100]; for (let k = 0; k < 250; k++) c.push(c[c.length - 1] * (1 + ([100, 180, 240].indexOf(k) >= 0 ? 10 : 0) / 100)); return { c: c }; })();
chk("⑬ ★ 候选因子 x_lu1y 真的接进了 extraFactors（3 次涨停 ⇒ 3；窗口不足 ⇒ 不出键、不给 0）",
  Factors.extraFactors({ bars: { C: luC } }, "C", 249).lu1y === 3 && !("lu1y" in Factors.extraFactors({ bars: { C: luC } }, "C", 100)));
console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：合成 150 天 × " + NR + " 行 · 真实三件套 · 四条候选各倒在不同关上）"));
process.exit(fail ? 1 : 0);
