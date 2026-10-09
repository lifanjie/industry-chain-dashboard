/* 一次性：把 flow-gap 的取流行还原成"只调新浪"，验证守卫会红；再还原修复
 * 用法：node archive/dev-scripts/_break_flow_source.js [--restore]
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const F = path.join(ROOT, "src", "server", "history_backfill.js");
const BK = path.join(ROOT, "backups", "_hb_before_break.js");
if (process.argv.indexOf("--restore") >= 0) { fs.copyFileSync(BK, F); console.log("已还原 " + F); process.exit(0); }
fs.mkdirSync(path.dirname(BK), { recursive: true });
fs.copyFileSync(F, BK);
let s = fs.readFileSync(F, "utf8");
if (s.indexOf("flow = await fetchFlowRows(code);") < 0) { console.error("没找到修复行"); process.exit(2); }
/* ⚠ 必须**全量替换**：`String.replace(str, …)` 只换第一处，而这两处调用（`fetchOne` 与 flow-gap 的 worker）
 *   各自一行 —— 只换第一处会让"破坏"落在错的地方，验证看起来像"守卫没红"（踩过一次）。 */
const n = s.split("flow = await fetchFlowRows(code);").length - 1;
fs.writeFileSync(F, s.split("flow = await fetchFlowRows(code);").join("flow = await fetchFlowRowsSina(code);"), "utf8");
console.log("已把 " + n + " 处补写改回只调新浪（复现原缺陷）");
