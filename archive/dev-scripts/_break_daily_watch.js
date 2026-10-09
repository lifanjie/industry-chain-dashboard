/* 一次性：把 loadWatch 的"跨天重置"拿掉（复现原缺陷），验证 §⑧ 会红；--restore 还原 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const F = path.join(ROOT, "public", "js", "dashboard_app.js");
const BK = path.join(ROOT, "backups", "_dash_before_break.js");
if (process.argv.indexOf("--restore") >= 0) { fs.copyFileSync(BK, F); console.log("已还原"); process.exit(0); }
fs.mkdirSync(path.dirname(BK), { recursive: true });
fs.copyFileSync(F, BK);
let s = fs.readFileSync(F, "utf8");
if (s.indexOf("if (Array.isArray(a) && a.length && !daily) {") < 0) { console.error("没匹配到修复片段"); process.exit(2); }
fs.writeFileSync(F, s.split("if (Array.isArray(a) && a.length && !daily) {").join("if (Array.isArray(a) && a.length) {"), "utf8");
console.log("已拿掉 daily 判据（复现原缺陷：跨天仍沿用旧自选）");
