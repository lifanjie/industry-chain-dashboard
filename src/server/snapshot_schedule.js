/* =============================================================================
 * snapshot_schedule.js — 「**现在该不该自动快照一次**」的**唯一实现**（★ N287）
 *
 * 为什么要它（实测 2026-09-30）：`server.js` 的链有两条触发 —— `onAfterSave`（**快照成功后**）与启动补算。
 *   而周期快照的守卫是 `snapshot_core.inTradingWindow()`（**09:25–11:30 + 13:00–15:05**，含 15:05 那一分钟；
 *   9 个收盘步骤又要求**≥15:05** ⇒ 一天里**只有落在 15:05 那一分钟的那一次 tick** 既被允许快照、又能让窗口步骤真跑。
 *   ⚠ 而 `setInterval(5min)` 的**相位跟着服务启动时刻**走：本服务起于 **15:04:29** ⇒ tick 全落在 `:04:30 / :09:30 / …`
 *   （实测日志里 **68 次** `行情快照开始(定时)` 的分钟 **mod 5 全是 4**）⇒ **15:05 那一分钟永远不会被命中**，
 *   8 次 `收盘链完成` **全部**是「成功 3 / 跳过 10」（只有三个无窗口守卫的步骤跑了）⇒
 *   **收盘后的链一直没跑过**，9 个窗口步骤的产物停在旧日期（实测 1.9 天），而 `server.js` 的注释还写着
 *   「收盘后的第一次触发才真正干活」—— 那句话**在多数启动相位下永远不成立**（只有启动分钟 ≡0 (mod 5) 时才成立）。
 *
 * 本模块只做**一个纯判定**（不 require 任何东西 ⇒ 不会与 `snapshot_core` 成环）：
 *   ① 在交易时段内 ⇒ `{kind:"in-session"}`（照旧）；
 *   ② 收盘之后、且**当天还没补过** ⇒ `{kind:"post-close", day}`（一天恰好一次）—— 这是新加的那条；
 *   ③ 其余（夜里/周末/节假日/已经补过）⇒ `null`（不快照）。
 * `inWindow` / `closedDay` 由调用方**注入**（宿主用 `snapshot_core.inTradingWindow` 与
 * `trading_days.dayStateOf`，守卫用真/假两种），本模块不自带第二份时段/休市判据。
 * ==========================================================================*/
"use strict";

const CLOSE_MIN = 15 * 60 + 5;    /* 收盘后补一次的起点：15:05（与收盘链窗口的守卫同期） */
const CLOSE_TAIL = 15 * 60 + 59;  /* 窗口上界：只认 15:05–15:59 ⇒ 半夜/重启后的任意时刻都不许"补"一次快照 */
/* ★ 2026-10-06 ③（用户拍板）：**集合竞价窗口** 09:15–09:25 —— 在这里补一次快照，只为拿到竞价参考价；
 *   一天一次、只在交易日（`closedDay` 注入）。⚠ 它**只写 `market_latest.json`**：`snapshot_core.saveResult`
 *   的 `preOpen`（<09:25）守卫本来就不写 `history/`（否则会用上一交易日的截面覆盖那份更好的存档）。 */
const AUCTION_FROM = 9 * 60 + 15, AUCTION_TO = 9 * 60 + 25;
/* ★ 2026-11-17 晚点：不可撤单段尾部（09:23–09:25）再补一次，两点都单独存档（auction_archive.js）。
 * 早窗那一次落在 ~09:15（窗口首个 tick），是竞价最薄弱的点；晚点拿不可撤单段尾部的参考价。 */
const AUCTION_LATE_FROM = 9 * 60 + 23, AUCTION_LATE_TO = 9 * 60 + 25;
const dayKey = (d) => d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();

/**
 * @param {Date} now
 * @param {{inWindow:Function, closedDay?:Function, lastPostCloseDay?:string|null, lastAuctionDay?:string|null}} o
 * @returns {{kind:"in-session"|"auction"|"post-close", day?:string}|null}
 */
function dueSnapshot(now, o) {
  const c = o || {}, d = now || new Date(), inWindow = c.inWindow;
  if (typeof inWindow === "function" && inWindow(d)) return { kind: "in-session" };
  /* 周末/节假日不补（★ 2026-10-01：节假日由注入的 `closedDay` 给 —— 宿主传 `trading_days.dayStateOf`，
   * 本模块仍不自带第二份判据；没注入时退回周末） */
  if (typeof c.closedDay === "function" ? c.closedDay(d) === true : (d.getDay() === 0 || d.getDay() === 6)) return null;
  const m = d.getHours() * 60 + d.getMinutes(), day = dayKey(d);
  /* ★ 2026-11-17 晚竞价（09:23–09:25）必须排在早分支**之前**：早分支 `return …?null:…` 会短路，排后面永远轮不到 */
  if (m >= AUCTION_LATE_FROM && m < AUCTION_LATE_TO) return day === (c.lastAuctionLateDay || null) ? null : { kind: "auction-late", day: day };
  /* ★ ③：竞价窗口（09:15–09:25）一天一次 —— 判定排在收盘窗口**之前**（两个窗口不重叠，顺序只影响可读性） */
  if (m >= AUCTION_FROM && m < AUCTION_TO) return day === (c.lastAuctionDay || null) ? null : { kind: "auction", day: day };
  if (m < CLOSE_MIN || m > CLOSE_TAIL) return null;
  return day === (c.lastPostCloseDay || null) ? null : { kind: "post-close", day: day };
}

module.exports = { dueSnapshot, CLOSE_MIN, CLOSE_TAIL, AUCTION_FROM, AUCTION_TO, AUCTION_LATE_FROM, AUCTION_LATE_TO };
