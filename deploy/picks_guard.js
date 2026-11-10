#!/usr/bin/env node
/* =============================================================================
 * picks_guard.js - "is it safe to run the heavy picks step right now?"
 *
 * Why this file exists (2026-11-10):
 *   picks/leftside were moved out of the dashboard service into the dsh-picks
 *   scheduled task (weekdays 15:20). The task uses StartWhenAvailable, so a
 *   missed run can fire at the next boot. `close_chain --refetch` deliberately
 *   bypasses the steps' "before 15:05" guard, so without this guard a 09:00
 *   catch-up would compute picks from yesterday's bars. This module is the
 *   cheap, testable gate in front of that command.
 *
 * Rules:
 *   - the calendar must say today is a REAL trading day (true; null/false skip);
 *   - local time must be >= 15:05 and <= 23:30. The upper bound keeps a
 *     next-morning catch-up from re-running the previous day's step.
 *   - "cannot tell" is skip, never "assume trading".
 *
 * Usage:  node deploy/picks_guard.js   (exit 0 = run, 1 = skip)
 * ==========================================================================*/
"use strict";

/* ---------- Asia/Shanghai wall clock (China has no DST) ----------
 * ★ 2026-11-10 修：旧实现用 `d.getHours()`（**进程本地时间**）。实测同一瞬间
 *   `2026-11-10T07:20:00Z`（= 北京 15:20）：TZ=UTC ⇒ minutes 440 ⇒ 判「before 15:05」并 SKIP；
 *   TZ=Asia/Shanghai ⇒ minutes 920 ⇒ RUN。台账记录过任务环境出现 TZ=UTC，包装脚本也因此
 *   把日志写成了前一天 ⇒ 15:20 的 picks 会**每天静默不跑**。
 *   这里与 `run_*.cmd` 的日志日戳同一口径：epoch + 8h，再取 UTC getter，结论不依赖进程 TZ。 */
const SH_MS = 8 * 3600 * 1000;
function shanghai(d) {
  const t = d == null ? new Date() : (d instanceof Date ? d : new Date(d));
  const s = new Date(t.getTime() + SH_MS);
  return { y: s.getUTCFullYear(), mo: s.getUTCMonth(), d: s.getUTCDate(), h: s.getUTCHours(), mi: s.getUTCMinutes() };
}

/** Pure decision (testable without a clock or a calendar).
 *  @param {Date} now
 *  @param {(d:Date)=>boolean|null} isTradingDay
 *  @returns {{ok:boolean, reason:string, day:boolean|null, minutes:number}} */
function decide(now, isTradingDay) {
  const d = now || new Date();
  const sh = shanghai(d);
  const minutes = sh.h * 60 + sh.mi;
  let day = null;
  try {
    /* 问日历的是「北京时间的这一天」，不是进程本地的那一天：把北京 12:00 换成等价瞬时，
     * 任何进程 TZ（UTC ±14）下它的日历日都落在同一天。 */
    day = isTradingDay ? isTradingDay(new Date(Date.UTC(sh.y, sh.mo, sh.d, 4))) : null;
  } catch (e) { day = null; }
  if (day !== true) {
    return { ok: false, reason: day === false ? "non-trading day" : "trading day unknown (calendar unavailable / out of range)", day: day, minutes: minutes };
  }
  if (minutes < 15 * 60 + 5) return { ok: false, reason: "before 15:05 (bars are still intraday)", day: day, minutes: minutes };
  if (minutes > 23 * 60 + 30) return { ok: false, reason: "after 23:30 (likely a next-morning catch-up)", day: day, minutes: minutes };
  return { ok: true, reason: "trading day, after close", day: day, minutes: minutes };
}

const pad2 = n => String(n).padStart(2, "0");
if (require.main === module) {
  const td = require("../src/shared/trading_days.js");
  const now = new Date();
  const r = decide(now, function (d) { return td.isTradingDay(d); });
  const sh = shanghai(now);
  const stamp = sh.y + pad2(sh.mo + 1) + pad2(sh.d) + " " + pad2(sh.h) + ":" + pad2(sh.mi);
  console.log("[picks-guard] " + stamp + "（北京） => " + (r.ok ? "RUN" : "SKIP") + " · " + r.reason);
  process.exit(r.ok ? 0 : 1);
}

module.exports = { decide: decide, shanghai: shanghai };
