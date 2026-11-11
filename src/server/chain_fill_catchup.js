/* =============================================================================
 * chain_fill_catchup.js — 「前一交易日的**最终榜单存档**」读取（补链的 T-1 补漏来源）
 *
 * 为什么需要它（2026-11-11 用户点名「必须确保每天涨停榜和龙虎榜的股票可以进入产业链股票池」）：
 *   收盘链 15:05 那次 `chainfill` 拿的是**当时**的涨停池；实测 2026-11-10 有 3 只老股
 *   （688371 菲沃泰 / 688486 龙迅股份 / 002246 北化股份）在 15:09 的那次快照之后才上榜 ⇒ 当天没补、
 *   **第二天也不会再被处理**（补链只处理"当天"榜单）。修法不是把 15:05 挪后（会拖整条链），
 *   而是**第二天从 T-1 的最终存档再补一次**：那时它排在当天产物之前，bars/cyq/picks 当天就覆盖。
 *
 * 数据源：`<数据根>/lhb/YYYYMMDD.json` —— `lhb_archive.captureDay` 在 **21:00 晚窗**写的当天终稿
 *   （zt/zb/lhb 三段，含 `day`）。⚠ 必须校验文件里的 `day` 与文件名一致：错标的存档**当缺档**，
 *   绝不拿别的日子冒充（本仓最忌讳的"静默错标"）。
 *
 * 缺档时**不猜**：返回 `{missing:true}`，由调用方用 `findZtDay/findLhbDay` 对 T-1 实取一次兜底；
 *   兜底也取不到就如实报「本轮只处理今日」。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const TD = require("../shared/trading_days.js");

const compact = d => String(d || "").replace(/\D/g, "");
const pickSide = x => (x && Array.isArray(x.rows)) ? x : null;

/** T-1：交易日历里严格早于 `today` 的最后一个交易日（周末/节假日自然回退；日历不可用 ⇒ null）。
 *  `dates` 可注入（测试用；不传就读 `<数据根>/trading_days` 的日历）。 */
function prevTradingDay(root, today, dates) {
  const ds = dates || TD.dates(root);
  if (!ds || !ds.length) return null;
  const t = String(today || "");
  let prev = null;
  for (const d of ds) { if (d < t) prev = d; else break; }
  return prev;
}

/** 读某日的最终存档；文件不在 / 解析失败 / `day` 与文件名不符 ⇒ null（= 缺档） */
function readArchive(root, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ""))) return null;
  const f = path.join(root, "lhb", compact(day) + ".json");
  let j;
  try { j = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; }
  if (!j || j.day !== day) return null;
  return { day: day, zt: pickSide(j.zt), zb: pickSide(j.zb), lhb: pickSide(j.lhb) };
}

/** T-1 的存档（含"为什么没有"）；`archive` 为 null 时调用方可走实取兜底 */
function prevArchive(root, today, dates) {
  const day = prevTradingDay(root, today, dates);
  if (!day) return { day: null, archive: null, missing: true, why: "交易日历不可用" };
  const a = readArchive(root, day);
  return { day: day, archive: a, missing: !a, why: a ? null : ("没有 " + day + " 的最终存档") };
}

/** 批量读（回填用）：按传入顺序返回**读到的**那些日（缺档的跳过，由调用方点名） */
function archivesOf(root, days) {
  return (days || []).map(d => readArchive(root, d)).filter(Boolean);
}

module.exports = { prevTradingDay: prevTradingDay, readArchive: readArchive, prevArchive: prevArchive, archivesOf: archivesOf };
