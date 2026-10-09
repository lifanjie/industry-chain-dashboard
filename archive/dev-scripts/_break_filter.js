/* 一次性：把 applyUI 的段校验改回旧写法（复现原缺陷），验证 §⑨ 会红；--restore 还原 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const F = path.join(ROOT, "public", "js", "render_table.js");
const BK = path.join(ROOT, "backups", "_rt2_before_break.js");
if (process.argv.indexOf("--restore") >= 0) { fs.copyFileSync(BK, F); console.log("已还原"); process.exit(0); }
fs.mkdirSync(path.dirname(BK), { recursive: true });
fs.copyFileSync(F, BK);
let s = fs.readFileSync(F, "utf8");
const FROM = `state.filter = filterOK(v.filter, ["全部"].concat(curPreset().segOrder.filter(s => visibleStocks().some(x => x.seg === s))));`;
const TO = `state.filter = v.filter || "全部";`;
if (s.indexOf(FROM) < 0) { console.error("没匹配到修复行"); process.exit(2); }
fs.writeFileSync(F, s.split(FROM).join(TO), "utf8");
console.log("已改回旧写法（复现原缺陷）");
