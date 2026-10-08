/* 一次性：量「UTC 日期 vs 本地日期」错位对**新鲜度判断**的实际影响（只读）
 * 口径：这些站点都写成 `m[1] === new Date().toISOString().slice(0,10)`，而文件里那个日期戳是**本地日**。
 * 用法：node archive/dev-scripts/_probe_utc_vs_local.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = path.join(__dirname, "..", "..", "data");
const now = new Date();
const pad = n => String(n).padStart(2, "0");
const localDay = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
const utcDay = now.toISOString().slice(0, 10);
console.log("现在：本地 " + now.toString().slice(0, 24) + " ⇒ 本地日=" + localDay + " · UTC 日=" + utcDay +
  " ⇒ " + (localDay === utcDay ? "**相等**（今天不在错位窗口里）" : "**错位**（本地 00:00–08:00 窗口）"));

/* 各站点的"文件头日期"与它的 isFreshToday 判据 */
const SITES = [
  ["history_export.js isFreshToday", "history_recent.js", /于\s*(\d{4}-\d{2}-\d{2})/],
  ["events_fetch.js isFreshToday", "events_data.js", /于\s*(\d{4}-\d{2}-\d{2})/],
  ["fetch_sectors.js isFreshToday", "sectors_data.js", /于\s*(\d{4}-\d{2}-\d{2})/],
  ["fetch_fin.js stamp", "fin_data.js", /(\d{4}-\d{2}-\d{2})/],
  ["bars_fetch.js lastDate 兜底", "daily_bars.js", /last:\s*"(\d{4}-\d{2}-\d{2})"/]
];
SITES.forEach(([name, file, re]) => {
  let head = "";
  try { head = fs.readFileSync(path.join(DATA, file), "utf8").slice(0, 900); } catch (e) { console.log("· " + name + "：" + file + " 读不到"); return; }
  const m = re.exec(head);
  const stamped = m ? m[1] : null;
  const utcEq = stamped === utcDay, locEq = stamped === localDay;
  console.log("· " + name.padEnd(30) + file.padEnd(20) + "戳=" + (stamped || "?") +
    " ⇒ 判据(UTC 日) " + (utcEq ? "说**新鲜**" : "说**陈旧**") + " · 真相(本地日) " + (locEq ? "新鲜" : "陈旧") +
    (utcEq === locEq ? "" : "   ⚠ **判反了**"));
});
