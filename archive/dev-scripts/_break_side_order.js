/* 一次性：删掉侧别表里一个 <td>（等价"格数不对"），验证守卫会红；再还原
 * 用法：node archive/dev-scripts/_break_side_order.js
 */
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const F = path.join(ROOT, "public", "js", "picks_side_view.js");
const BK = path.join(ROOT, "backups", "_psv_before_break.js");
const RESTORE = process.argv.indexOf("--restore") >= 0;
if (RESTORE) { fs.copyFileSync(BK, F); console.log("已还原 " + F); process.exit(0); }
fs.mkdirSync(path.dirname(BK), { recursive: true });
fs.copyFileSync(F, BK);
let s = fs.readFileSync(F, "utf8");
const LINES = s.split("\n");
/* 找「🌅左侧预挂单」表体里那一行 `<td class="why"> pkChainTxt` 并删掉它 */
const i = LINES.findIndex((l, k) => /pkChainTxt\(r\)/.test(l) && k > 100 && k < 125);
if (i < 0) { console.error("没找到目标行"); process.exit(2); }
console.log("删除第 " + (i + 1) + " 行：" + LINES[i].trim().slice(0, 60));
LINES.splice(i, 1);
fs.writeFileSync(F, LINES.join("\n"), "utf8");
console.log("已删（侧别表少一格）—— 跑套件看守卫是否红");
