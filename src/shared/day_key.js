#!/usr/bin/env node
/* =============================================================================
 * day_key.js — **日期键（day key）的唯一实现**：把任意日期表示归一成 8 位紧凑日
 *
 * 为什么单独一个模块（2026-10-04 实测）：
 *   三个逐日存档（`news/` `cross/` `sentiment/`）**各自内联写了一遍**同样的日期算术
 *     `x.getFullYear() + String(x.getMonth()+1).padStart(2,"0") + String(x.getDate()).padStart(2,"0")`
 *   而全仓另有 **24 处**在做"日期 → 8 位紧凑"的换算，**四态各不相同**：
 *     · 先 `slice(0,10)` 再 `replace(/-/g,"")`（`signals_core` / `picks_run` / `night_core` …）
 *     · 还额外 `replace(/\//g,"")`（`news_archive` 的 `ymd`）
 *     · 走 `toISOString()`（**UTC**，跨日会差一天）（`loop_ledger` / `snapshot_core` / `news_scan`）
 *     · 直接对 `Date` 对象做本地算术（三个 archive，**只接 Date、喂字符串会抛**）
 *   日期算术散在多处，正是本项目反复踩的"同一语义多份实现"那一类 —— **时区/跨日边界只会在其中一处被修正**。
 *   本模块把"归一成紧凑日"收口成一处；`tz.js` 的长度棘轮已贴顶（38+5），所以它**不放在 tz.js 里**。
 *
 * 约定：入参是 `Date` 或可被 `new Date()` 解析的字符串/时间戳；拿不到有效日期 → 返回 `""`
 *   （**不抛**：这是"宽松归一"而不是"校验"，调用方拿空串自己走"没有这一天"的分支）。
 * 判据：`node test/test_day_key.js`
 * ==========================================================================*/
"use strict";

const pad = n => String(n).padStart(2, "0");
const isDate = d => d instanceof Date && !isNaN(d.getTime());

/* 本地日期部分：2026-09-15（与 `tz.isoLocal` 的日期部分同一口径；`isoLocal` 会带上时区偏移） */
function ymdLocal(d) {
  const t = d == null ? new Date() : (isDate(d) ? d : new Date(d));
  if (!isDate(t)) return "";
  return t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate());
}

/* 紧凑日：20260915（三个逐日存档的文件名、以及各种"日键"比较用这个） */
function ymdCompact(d) {
  return ymdLocal(d).replace(/-/g, "");
}

/* 把**已经是字符串**的日期/日键归一成紧凑 8 位（`ymdCompact` 的"输入已经是日期串"那一半，
 * 额外容忍 `2026/09/15` 这种斜杠写法；不是 8 位数字则返回 `null` ⇒ 调用方能区分"没有日期"）。 */
function compactOf(s) {
  const t = String(s == null ? "" : s).replace(/-/g, "").replace(/\//g, "").slice(0, 8);
  return /^\d{8}$/.test(t) ? t : null;
}

/* ★ C5（2026-11-17）：紧凑日的**日历平移**唯一实现（UTC 锚：纯日历算术，不受本地时区影响）。
 *   收敛前 news_scan / backtest_core / picks_load 各抄一份同语义算术。入参坏 → ""（不抛）。 */
function addDays(ymd, n) {
  const c = compactOf(ymd);
  if (!c || !isFinite(Number(n))) return "";
  const t = new Date(Date.UTC(+c.slice(0, 4), +c.slice(4, 6) - 1, +c.slice(6, 8)) + Number(n) * 86400000);
  if (isNaN(t.getTime())) return "";
  return t.toISOString().slice(0, 10).replace(/-/g, "");
}

module.exports = { ymdLocal, ymdCompact, compactOf, addDays };
