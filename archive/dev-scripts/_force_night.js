/* 一次性：按既有生成器重算 night_data（明日作战单）—— 让它与刚写入的实盘名单同源
 * 用法：node archive/dev-scripts/_force_night.js
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const NC = require(path.join(ROOT, "src", "core", "night_core.js"));
NC.refresh(DATA, { force: true }).then(r => {
  console.log("night refresh ⇒ " + JSON.stringify({ saved: r.saved, day: r.day, reason: r.reason, error: r.error, bytes: r.bytes }));
}).catch(e => { console.error("失败：" + e.message); process.exit(1); });
