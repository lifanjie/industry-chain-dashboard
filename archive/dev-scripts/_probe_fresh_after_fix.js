/* 一次性：验证修好后的三处"新鲜度"判据在**本地 00:00–08:00 窗口**里判对了（只读）
 * 用法：node archive/dev-scripts/_probe_fresh_after_fix.js
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const TZ = require(path.join(ROOT, "src", "shared", "tz.js"));

/* ① 复刻修好后的判据（本地日）与修前的判据（UTC 日） */
const fs = require("fs");
const read = (f, n) => { try { return fs.readFileSync(path.join(DATA, f), "utf8").slice(0, n || 700); } catch (e) { return ""; } };
const local = TZ.ymdLocal(), utc = new Date().toISOString().slice(0, 10);
console.log("本地日=" + local + " · UTC 日=" + utc + " ⇒ " + (local === utc ? "不在这段窗口（判据看不出差别）" : "**在错位窗口里**"));

[["events_data.js", /gen:"(\d{4}-\d{2}-\d{2})/], ["sectors_data.js", /于\s*(\d{4}-\d{2}-\d{2})/], ["history_recent.js", /于\s*(\d{4}-\d{2}-\d{2})/]]
  .forEach(([f, re]) => {
    const m = re.exec(read(f));
    const s = m ? m[1] : null;
    console.log("· " + f.padEnd(20) + "戳=" + s + " ⇒ 修前(UTC 比) " + (s === utc ? "已新鲜→**跳过重跑**" : "要重跑") +
      " · 修后(本地比) " + (s === local ? "已新鲜" : "**要重跑**（正确）"));
  });

/* ② 直接调模块里那几个函数（真判据，不是我复刻的） */
console.log("\n真判据（模块内函数）：");
const EV = require(path.join(ROOT, "src", "fetch", "events_fetch.js"));
console.log("· events_fetch.existingFresh 存在？", typeof EV.existingFresh);
const HS = require(path.join(ROOT, "src", "server", "history_export.js"));
console.log("· history_export.isFreshToday(data) =", HS.isFreshToday ? HS.isFreshToday(DATA) : "（未导出）");
