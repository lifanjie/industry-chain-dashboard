#!/usr/bin/env node
/* =============================================================================
 * cross_slots.js — 跨市场逐日存档的「两个槽」与「不许把数据写旧」判定的**唯一实现**
 *
 * 为什么要有它（2026-10-09 实测）：`cross_archive.guard` 原来只放 `≥23:00` 一档，于是
 *   `data/cross/` 的 18 份存档里**12 份是「今晚盘中」（美股开盘约 1.5 小时）**，只有周末那 3 份是
 *   "上一交易时段" —— 也就是说，A 股某交易日开盘前该有的那份「**美股整场收盘**」**一份都没冻过**
 *   （06:00–09:15 的早窗只重算作战单 `night_data.js`，不落跨市场存档）。
 *   每错过一个早晨就**永久**少一天 point-in-time 样本（`us_fetch` 只有现抓快照，没有历史 ⇒ 不可回填）。
 *
 * 两个槽（本地 +08，都是"当天一次"）：
 *   · **night（≥23:00）**：期货夜盘已成形 ⇒ 冻结当晚预览（原行为，一字未改），落 `cross/YYYYMMDD.json`。
 *   · **close（05:00–09:00）**：美股整场已收 ⇒ 把**完整收盘**合并进"盘上已存在的最大日期那份"的
 *     `usClose` 字段，**键语义不变**（`cross[D]` 仍是供 A 股 D+1 用的隔夜输入）。
 *     早槽**不新开文件** —— 否则今晚夜槽会被自己的"当天已存档"守卫挡掉（那份预览就丢了）。
 *
 * 「不许写旧」：早槽的行情时间戳必须**严格新于**盘上那份的 `session.usNewest` 才合并
 *   （照抄 `sentiment_archive` 的同款单调守卫：宁可不写，也不许把一份更完整的数据写差）；
 *   时间戳解析不了 ⇒ 判不了**不猜**，如实 skip。
 *
 * 纯函数（不 require 任何 IO ⇒ 时钟与记录都可注入，测试不打网络、不碰真实 data/）。
 * 判据：`node test/test_dashboard_modules.js`（固定向量，含负向）
 * ==========================================================================*/
"use strict";

const SLOTS = [
  { key: "close", from: 5 * 60, to: 9 * 60, label: "早槽 05:00–09:00（美股整场已收 ⇒ 合并完整收盘）" },
  { key: "night", from: 23 * 60, to: 24 * 60, label: "夜槽 ≥23:00（夜盘已成形 ⇒ 冻结当晚预览）" }
];

/** 当前时刻属于哪个槽；不属于任何槽 ⇒ null（调用方按"未到时间"如实报，不硬凑）。 */
function slotOf(now) {
  const d = (now instanceof Date) ? now : new Date();
  const m = d.getHours() * 60 + d.getMinutes();
  const hit = SLOTS.filter(s => m >= s.from && m < s.to)[0];
  return hit ? hit.key : null;
}

/** 解析行情时间戳（`2026-01-06 05:00:00` 这种本地语义字符串）→ 毫秒；解析不了 ⇒ null（不许当真）。 */
function tsOf(s) {
  if (!s) return null;
  const t = Date.parse(String(s).replace(" ", "T"));
  return isNaN(t) ? null : t;
}

/**
 * 早槽合并判据（纯函数）。
 * @param {object|null} prev 盘上"已存在的最大日期那份"记录（没有则 null）
 * @param {object} rec 本次抓到的记录
 * @returns {{action:"merge"|"skip", reason:string}} skip 一律带可读理由（不静默）
 */
function mergeDecision(prev, rec) {
  if (!prev) return { action: "skip", reason: "盘上还没有可合并的存档（早槽只更新既有那份，不新开文件）" };
  const quotes = ((rec || {}).us || {}).quotes || {};
  if (!Object.keys(quotes).length) return { action: "skip", reason: "本次没有可用美股行情（不拿空数据去覆盖）" };
  const newest = tsOf((rec.session || {}).usNewest);
  if (newest == null) return { action: "skip", reason: "本次美股行情没有可解析的时间戳 ⇒ 判不了新旧（不猜）" };
  const prevNewest = tsOf((prev.session || {}).usNewest);
  if (prevNewest != null && newest <= prevNewest) {
    return { action: "skip", reason: "本次美股时间戳不比盘上那份新（" + (rec.session || {}).usNewest +
      " ≤ " + (prev.session || {}).usNewest + "）⇒ 不覆盖" };
  }
  const had = tsOf(prev.usCloseNewest);
  if (had != null && newest <= had) {
    return { action: "skip", reason: "盘上那份已有更完整的收盘（" + prev.usCloseNewest + "）⇒ 不重复合并" };
  }
  return { action: "merge", reason: "本次美股时间戳更新（" + (rec.session || {}).usNewest + " > " +
    ((prev.session || {}).usNewest || "—") + "）⇒ 合并完整收盘" };
}

/** 固定向量自检（零网络、零真实数据；含负向 ⇒ 守卫不许空转）。 */
function selftest() {
  const cases = [], add = (label, ok) => cases.push([label, !!ok]);
  add("槽位：22:00 不属于任何槽（夜槽要 ≥23:00，早槽到 09:00 为止）",
    slotOf(new Date("2026-01-05T22:00:00")) === null);
  add("槽位：23:30 = 夜槽", slotOf(new Date("2026-01-05T23:30:00")) === "night");
  add("槽位：08:00 = 早槽", slotOf(new Date("2026-01-05T08:00:00")) === "close");
  add("槽位：04:59 不算（美股此刻可能还没收完）", slotOf(new Date("2026-01-05T04:59:00")) === null);
  add("槽位：09:00 之后不算（那是盘中，不该碰这份存档）", slotOf(new Date("2026-01-05T09:00:00")) === null);
  const prev = { session: { usNewest: "2026-01-05 23:00:00" } };
  const newer = { session: { usNewest: "2026-01-06 05:00:00" }, us: { quotes: { usDJI: { chgPct: 1 } } } };
  const older = { session: { usNewest: "2026-01-05 22:00:00" }, us: { quotes: { usDJI: { chgPct: 1 } } } };
  add("合并：更新 ⇒ merge", mergeDecision(prev, newer).action === "merge");
  add("合并：更旧 ⇒ skip（不许把数据写旧）", mergeDecision(prev, older).action === "skip");
  add("合并：相同时间戳 ⇒ skip（不重复合并）",
    mergeDecision(prev, { session: { usNewest: "2026-01-05 23:00:00" }, us: { quotes: { usDJI: {} } } }).action === "skip");
  add("合并：盘上还没有那份 ⇒ skip（不新开文件）", mergeDecision(null, newer).action === "skip");
  add("合并：本次没有美股行情 ⇒ skip", mergeDecision(prev, { session: { usNewest: "2026-01-06 05:00:00" }, us: { quotes: {} } }).action === "skip");
  add("合并：时间戳判不了 ⇒ skip（不猜）",
    mergeDecision(prev, { session: { usNewest: "" }, us: { quotes: { usDJI: {} } } }).action === "skip");
  add("合并：已合并过更完整的收盘 ⇒ skip",
    mergeDecision({ session: { usNewest: "2026-01-05 23:00:00" }, usCloseNewest: "2026-01-06 05:00:00" }, newer).action === "skip");
  const bad = cases.filter(c => !c[1]);
  return { ok: !bad.length, n: cases.length, fails: bad.map(c => c[0]) };
}

module.exports = { SLOTS, slotOf, tsOf, mergeDecision, selftest };
