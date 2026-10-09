/* 一次性：查 picks_log 里各天 snapTs 与 picks 数（只读） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const log = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "picks_log.json"), "utf8"));
const days = log.days || [];
console.log("日志天数 " + days.length + " · 首 " + (days[0] || {}).date + " · 末 " + (days[days.length - 1] || {}).date);
days.slice(-8).forEach(d => console.log("  " + d.date + " · snapTs=" + JSON.stringify(d.snapTs) + " · picks=" + ((d.picks || []).length) +
  " · bf=" + (d.bf === true) + " · flowOk=" + d.flowOk));
