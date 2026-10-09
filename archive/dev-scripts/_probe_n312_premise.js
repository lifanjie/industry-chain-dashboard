/* 一次性：证明 N312/N358 的失败只取决于"快照日 vs 日线末日"两个日期，与日历代码无关（只读）
 * 用法：node archive/dev-scripts/_probe_n312_premise.js
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const m = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8"));
const b = fs.readFileSync(path.join(ROOT, "data", "daily_bars.js"), "utf8").slice(0, 500);
const last = (/last\s*:\s*"([0-9-]+)"/.exec(b) || [])[1] || "?";
const W = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "leftside_watch.json"), "utf8"));
console.log("快照 date (决定 meta.today) = " + m.date);
console.log("daily_bars meta.last       = " + last);
console.log("leftside_watch.asOf        = " + W.asOf);
console.log("⇒ sameDay(meta.last===meta.today) = " + (last === m.date));
console.log("⇒ 三个 clock（快照日/本机今天/次日）只有在 sameDay=true 时才同解；");
console.log("  今天 sameDay=false ⇒ N312 必然红，而它只读 meta 的两个日期，**不 require 日历**。");
console.log("⇒ N358 比的是 leftside_watch.asOf(" + W.asOf + ") 与快照日(" + m.date + ") —— 产物数据日不同，必然不同数。");
const metaLast = (/last\s*:\s*"([0-9-]+)"/.exec(fs.readFileSync(path.join(ROOT, "data", "daily_bars.js"), "utf8").slice(0, 400)) || [])[1] || "?";
console.log("N312 传进 evalAll 的 meta = { last: snap.date = " + m.date + ", today } ⇒ sameDay 要求 today === " + m.date);
console.log("而 `BARS_META.last` = " + metaLast + "（日线自己记的末日）—— N312 传的 last 是**快照日**，不是它。");
