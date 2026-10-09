/* 一次性：picks_data.js 的字节账 —— 按块、按字段、按"可去"分类（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const f = path.join(ROOT, "data", "picks_data.js");
const txt = fs.readFileSync(f, "utf8");
const B = x => Buffer.byteLength(typeof x === "string" ? x : JSON.stringify(x), "utf8");
console.log("文件 " + fs.statSync(f).size + " B · 预算 " + (224 * 1024) + " B · 超 " + (fs.statSync(f).size - 224 * 1024) + " B");
const sb = {}; vm.createContext(sb);
vm.runInContext(txt + "; this.P = PICKS;", sb);
const P = sb.P;
const rows = Object.keys(P).map(k => [k, B(P[k])]).sort((a, b) => b[1] - a[1]);
console.log("\n顶层块（前 12）：");
rows.slice(0, 12).forEach(([k, n]) => console.log("  " + k.padEnd(16) + String(n).padStart(8) + " B"));
console.log("  其余 " + (rows.length - 12) + " 块合计 " + rows.slice(12).reduce((s, x) => s + x[1], 0) + " B");
/* 逐日/逐只结构：面板类块里"每只/每天"占多少 */
function per(name) {
  const v = P[name];
  if (!v || typeof v !== "object") { console.log("  " + name + "：非对象"); return; }
  const keys = Object.keys(v);
  const sampleK = keys[0];
  console.log("  " + name + "：" + keys.length + " 键 · 首键 " + sampleK + " 占 " + B(v[sampleK]) + " B" +
    " · 平均 " + Math.round(B(v) / Math.max(1, keys.length)) + " B/键");
}
console.log("\n按「只/天」组织的块：");
["split", "days", "ic"].forEach(per);
/* split 内部 */
if (P.split) {
  console.log("\nsplit 内部：");
  Object.keys(P.split).map(k => [k, B(P.split[k])]).sort((a, b) => b[1] - a[1]).slice(0, 6)
    .forEach(([k, n]) => console.log("  " + k.padEnd(14) + String(n).padStart(8) + " B"));
  const defs = P.split.defs;
  if (defs && typeof defs === "object") {
    console.log("  defs：" + Object.keys(defs).length + " 键（定义/期限）");
    const first = defs[Object.keys(defs)[0]];
    console.log("  defs 首键字段：" + Object.keys(first || {}).map(k => k + "(" + B(first[k]) + ")").join(" "));
  }
}
