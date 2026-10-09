/* 一次性：在 picks_data.js 的**顶层各块内部**找重复的 key:value 对（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "picks_data.js"), "utf8") + "; this.P = PICKS;", sb);
const P = sb.P;
function scan(name, v) {
  /* 收集字符串化的叶子，找"同一串出现多次" */
  const h = {};
  (function walk(x) {
    if (x == null) return;
    if (typeof x === "string") { if (x.length >= 60) h[x] = (h[x] || 0) + 1; return; }
    if (typeof x !== "object") return;
    Object.keys(x).forEach(k => walk(x[k]));
  })(v);
  const dup = Object.keys(h).filter(k => h[k] > 1).sort((a, b) => (h[b] * b.length) - (h[a] * a.length));
  const waste = dup.reduce((s, k) => s + k.length * (h[k] - 1), 0);
  console.log("  " + name.padEnd(16) + "浪费约 " + String(waste).padStart(7) + " B" + (dup.length ? "（" + dup.length + " 种重复）" : ""));
  return { name, waste, dup };
}
console.log("各顶层块内部的重复长字符串（≥60 字符）浪费量：");
const rows = Object.keys(P).map(k => scan(k, P[k]));
rows.sort((a, b) => b.waste - a.waste);
console.log("\n合计可去约 " + rows.reduce((s, r) => s + r.waste, 0) + " B（需要 5366 B）");
const top = rows.filter(r => r.waste > 0).slice(0, 3);
top.forEach(r => {
  console.log("\n" + r.name + " 的前 3 种重复：");
  r.dup.slice(0, 3).forEach(k => console.log("   ×" + (k.length) + "B · " + k.slice(0, 90).replace(/\n/g, " ")));
});
