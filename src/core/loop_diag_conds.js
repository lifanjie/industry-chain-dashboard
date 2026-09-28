/* =============================================================================
 * loop_diag_conds.js — `loop_diag.RULES` 用的**叶子小工具**：判"是不是最近 / 缺口算不算大 / 是不是非交易日 /
 *   步骤取标签"，外加两个纯格式化函数。
 *
 * 为什么单列（2026-09-28，N122）：`loop_diag.js` 已到 **382 行 = 基线 378 + 容差 5 只剩 1 行**，
 *   而它还要继续长（诊断规则表是这套东西最常改的地方）。按本仓纪律（热点文件只许拆分）把**叶子**搬出来，
 *   主文件 `require` 回来再导出 ⇒ 调用点与 `DG.*` 的对外面**一字不改**（`test_loop.js` 直接调
 *   `DG.gateActions` / `DG.healthActions` / `DG.issueDetailOf`，所以"再导出"是硬要求）。
 *
 * ⚠ 只搬不改：这几条判据的语义、以及在 `RULES` 里的用法都原样。
 * ⚠ **唯一实现**的纪律照样守：`recently()` 仍然只是转调 `loop_observe.withinRecent`
 *   （A18：这里以前抄过第二份日期解析 —— 同一规则两份实现必然漂移）。
 * ==========================================================================*/
"use strict";
const OB = require("./loop_observe.js");   /* 「最近 N 天」的唯一实现（A18：别再抄一份日期解析） */

/* ---------- 纯格式化 ---------- */
const pct = (n, d) => (d ? Math.round(n * 1000 / d) / 10 : null);
const fmtList = (a, n) => (a.length <= (n || 4) ? a.join("、") : a.slice(0, n || 4).join("、") + " 等 " + a.length + " 项");

/* ---------- 规则用的小工具 ---------- */
/** 「某存档日是否落在最近 N 天内」—— 唯一实现在 `loop_observe.withinRecent`。 */
function recently(obs, date) { return OB.withinRecent(date, obs.now, obs.recentDays); }
/* "缺口"看**规模**：个别票（停牌、amount=0）本来就没有资金流数据（实测真故障 916/917、778/929，残留 1/792）。 */
const recentGaps = (obs) => obs.flow.gaps.filter(g => recently(obs, g.date));
function broadGap(g) { const rows = (g.coverage && g.coverage.have) || g.rows || 1; return g.missing >= 20 || g.missing / rows >= 0.05; }
const recentBroad = (obs) => recentGaps(obs).filter(broadGap);
/* 非交易日快照（`nonTrade` 由 loop_observe.dayStats 判：存档自标 `nonTrade` 或自报 date 早于文件名） */
const isNonTrade = (obs) => !!(obs.flowLatest && obs.flowLatest.nonTrade);
function stepOf(obs, key) { return (obs.products.items.filter(x => x.key === key)[0]) || { key: key }; }
function stepLabel(obs, key) { return stepOf(obs, key).label || key; }

module.exports = { pct, fmtList, recently, recentGaps, broadGap, recentBroad, isNonTrade, stepOf, stepLabel };
