/* 一次性：塞一个无 CSS 规则的 class，验证 class_audit 门禁会红；再还原
 * 用法：node archive/dev-scripts/_break_class.js [--restore]
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const F = path.join(ROOT, "public", "js", "mobile_app.js");
const BK = path.join(ROOT, "backups", "_mobile_before_class_break.js");
const FROM = '<div class="cyqsum">';
const TO = '<div class="zzznope cyqsum">';
if (process.argv.indexOf("--restore") >= 0) { fs.copyFileSync(BK, F); console.log("已还原"); process.exit(0); }
fs.copyFileSync(F, BK);
let s = fs.readFileSync(F, "utf8");
if (s.indexOf(FROM) < 0) { console.error("没找到目标片段"); process.exit(2); }
fs.writeFileSync(F, s.replace(FROM, TO), "utf8");
console.log("已塞入无规则的 class `zzznope`");
