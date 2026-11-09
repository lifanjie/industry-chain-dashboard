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

/** Pure decision (testable without a clock or a calendar).
 *  @param {Date} now
 *  @param {(d:Date)=>boolean|null} isTradingDay
 *  @returns {{ok:boolean, reason:string, day:boolean|null, minutes:number}} */
function decide(now, isTradingDay) {
  const d = now || new Date();
  const minutes = d.getHours() * 60 + d.getMinutes();
  let day = null;
  try { day = isTradingDay ? isTradingDay(d) : null; } catch (e) { day = null; }
  if (day !== true) {
    return { ok: false, reason: day === false ? "non-trading day" : "trading day unknown (calendar unavailable / out of range)", day: day, minutes: minutes };
  }
  if (minutes < 15 * 60 + 5) return { ok: false, reason: "before 15:05 (bars are still intraday)", day: day, minutes: minutes };
  if (minutes > 23 * 60 + 30) return { ok: false, reason: "after 23:30 (likely a next-morning catch-up)", day: day, minutes: minutes };
  return { ok: true, reason: "trading day, after close", day: day, minutes: minutes };
}

if (require.main === module) {
  const td = require("../src/shared/trading_days.js");
  const now = new Date();
  const r = decide(now, function (d) { return td.isTradingDay(d); });
  const stamp = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0") +
    " " + String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  console.log("[picks-guard] " + stamp + " => " + (r.ok ? "RUN" : "SKIP") + " · " + r.reason);
  process.exit(r.ok ? 0 : 1);
}

module.exports = { decide: decide };
