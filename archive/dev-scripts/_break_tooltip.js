/* 一次性：把 tooltip 改回三态（复现原缺陷），验证 §⑦ 会红；--restore 还原 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const F = path.join(ROOT, "public", "js", "render_table.js");
const BK = path.join(ROOT, "backups", "_rt_before_break.js");
if (process.argv.indexOf("--restore") >= 0) { fs.copyFileSync(BK, F); console.log("已还原"); process.exit(0); }
fs.mkdirSync(path.dirname(BK), { recursive: true });
fs.copyFileSync(F, BK);
let s = fs.readFileSync(F, "utf8");
const FROM = `const flowTip = "主力净流入（亿元）" + (noFlow
    ? "　⚠ **本行没有资金流数据**（该票在降级/限流窗口里没抓到）—— 显示 — 是缺数据，不是 0"
    : sinaFlow`;
const TO = `const flowTip = "主力净流入（亿元）" + (sinaFlow`;
if (s.indexOf(FROM) < 0) { console.error("没匹配到修复片段"); process.exit(2); }
fs.writeFileSync(F, s.split(FROM).join(TO), "utf8");
console.log("已改回三态（复现原缺陷）");
