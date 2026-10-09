/* 一次性：强制重刷 leftside_watch.json（与 pack.leftside 同一次上下文）
 * 注入方式**照抄 close_chain.js 的 leftside 步**（module + buildCtx/panelDays 注入），不另写实现。
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const LC = require(path.join(ROOT, "src", "core", "leftside_core.js"));
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const r = LC.refresh(DATA, { force: true, buildCtx: PC.buildCtx, panelDays: PC.panelDays });
console.log(JSON.stringify({ saved: r.saved, date: r.date, stale: r.stale, counts: r.counts, reason: r.reason, error: r.error }, null, 1));
