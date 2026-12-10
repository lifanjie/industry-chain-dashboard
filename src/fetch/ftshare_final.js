/* =============================================================================
 * ftshare_final.js — 「同日继承 → 当日终稿」的唯一实现（★ 2026-12-10 实测）
 *
 * 为什么需要它（本轮实测，判据见 docs/roadmap.md 本轮小节）：
 *   `snapshot_core` 的同日继承规则是「mainFlow 是当日累计量，同一天更早那份快照的读数仍然有效」——
 *   作为**当时的观测**它没错，但**收盘存档里的终稿不是它**：东财被限流时（近 40 个存档日里 24 天），
 *   全池的 mainFlow 只能靠"当天更早那份"继承 ⇒ 存的是**盘中累计值**。
 *   实测 2026-12-10：1925/2725 行是同日继承；与 FTShare 收盘后同口径终稿逐只对拍（可比 1912 行）
 *     · 中位相对偏差 **44.7%**、70% 向零低估、**316 行符号相反**；
 *     · 只在终稿 |额|≥0.2 亿的 446 行上：中位偏差 26.5%、72.9% 低估、20 行符号相反。
 *   后果不是"少一列"，而是 `flowStreak`（只认符号）与一切按幅度用的读数在降级日被系统性带偏。
 *
 * 三条纪律：
 *   ① **只改"继承来的"行**（行上有 `mainFlowCarriedFrom`）—— 正常抓到的值一律不动；
 *   ② **只认整市场 map**（`ftshare_flow.flowMap` 给的 `{main, mainPct, xl}`，口径=东财 f62/f184/f66），
 *      map 里没有这只就**跳过并计数**，绝不写 0 顶替；
 *   ③ 覆盖后**删掉 `mainFlowCarriedFrom`** —— 它已经是终稿，再挂着"继承自哪天"会让下一轮重复覆盖、
 *      也会让环路的 `flow.carried` 永远清不掉。
 * ==========================================================================*/
"use strict";

/** 行里的 mainFlow（对象行 / 数组行都认）。 */
function flowOf(r) { return Array.isArray(r) ? r[3] : ((r || {}).mainFlow); }
/** 行上的"继承自哪天"（数组行没有这个标记 ⇒ 永远不会被本模块改写）。 */
function carriedOf(r) { return Array.isArray(r) ? null : ((r && r.mainFlowCarriedFrom) || null); }
/** `2026-12-10` / `20261210` / Date → `YYYYMMDD`；判不了返回 null。 */
function day8Of(v) {
  if (v instanceof Date) return v.getFullYear() + String(v.getMonth() + 1).padStart(2, "0") + String(v.getDate()).padStart(2, "0");
  const s = String(v == null ? "" : v).replace(/\D/g, "");
  return s.length >= 8 ? s.slice(0, 8) : null;
}

/**
 * 用整市场终稿覆盖「继承来的」资金流行（原地改；不抛）。
 * @param {object} stocks 6 位代码 → 快照行
 * @param {string|Date} day 存档日
 * @param {object} map `ftshare_flow.flowMap()` 的 map：code → `{main, mainPct, xl}`
 * @returns {{n:number, cross:number, skipped:number}}
 *          `n`=覆盖行数 · `cross`=其中来源日≠当日的行数（跨日继承本来就该被覆盖）· `skipped`=有标记但终稿里没有
 */
function refresh(stocks, day, map) {
  const d8 = day8Of(day), m = map || {};
  const out = { n: 0, cross: 0, skipped: 0 };
  if (!d8) return out;
  Object.keys(stocks || {}).forEach(code => {
    const row = stocks[code];
    if (!row || Array.isArray(row)) return;
    const from = day8Of(carriedOf(row));
    if (!from) return;                          /* 纪律①：只改继承来的行 */
    const f = m[code];
    if (!f || f.main == null) { out.skipped++; return; }   /* 纪律②：终稿里没有就跳过，不写 0 */
    row.mainFlow = Math.round(f.main);
    row.mainPct = f.mainPct == null ? null : Math.round(f.mainPct * 100) / 100;
    row.xlFlow = f.xl == null ? null : Math.round(f.xl);
    row.mainFlowSrc = "ftshare";
    row.fsrc = "ftshare";
    delete row.mainFlowCarriedFrom;             /* 纪律③：已终稿 ⇒ 摘掉继承标记（幂等） */
    out.n++;
    if (from !== d8) out.cross++;
  });
  return out;
}

/** 人可读摘要（日志用）。 */
function describe(r) {
  if (!r || !r.n) return "无需覆盖（没有继承行，或终稿里没有这些代码）";
  return "覆盖 " + r.n + " 只" + (r.cross ? "（其中跨日继承 " + r.cross + " 只）" : "") + (r.skipped ? "，终稿缺 " + r.skipped + " 只按原值保留" : "");
}

module.exports = { refresh, flowOf, carriedOf, day8Of, describe };
