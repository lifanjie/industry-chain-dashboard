/* 连续资金流：到底卡在哪一环（把链条每一环都量出来，而不是猜） */
"use strict";
const fs = require("fs");
const S = require("../../src/core/signals_core.js");

console.log("=== 第 1 环：history/ 各日状态 ===");
const files = fs.readdirSync("history").filter(f => /^\d{8}\.json$/.test(f)).sort();
files.forEach(f => {
  const j = JSON.parse(fs.readFileSync("history/" + f, "utf8"));
  const rows = j.stocks || {};
  const ks = Object.keys(rows);
  const noFlow = ks.filter(c => { const r = rows[c]; const mf = Array.isArray(r) ? r[3] : (r || {}).mainFlow; return mf == null || isNaN(mf); }).length;
  const zeros = ks.filter(c => { const r = rows[c]; const mf = Array.isArray(r) ? r[3] : (r || {}).mainFlow; return mf === 0; }).length;
  console.log("  " + f + "  行数=" + String(ks.length).padStart(4) +
    "  partial=" + String(j.partial).padEnd(5) +
    "  flow空=" + String(noFlow).padStart(4) +
    "  flow=0=" + String(zeros).padStart(4) +
    (j.partial ? "   ← **被 flowStreak 整日跳过**" : "   ← 可用"));
});

console.log("\n=== 第 2 环：history_recent.js（前端/筛选脚本实际读的） ===");
const vm = require("vm");
const sb = {}; sb.window = sb; vm.createContext(sb);
vm.runInContext(fs.readFileSync("history_recent.js", "utf8") + ";this.__R=HISTORY_RECENT;", sb);
const H = sb.__R;
const usable = H.filter(d => d.partial !== true);
console.log("  共 " + H.length + " 天，其中 partial=false 的只有 " + usable.length + " 天：" + usable.map(d => d.date).join(", "));
console.log("  flowIn/flowOut 需要连续 ≥" + S.CFG.streak + " 天同向 → 当前最多只能凑 " + usable.length + " 天 → 必然 0 命中");

console.log("\n=== 第 3 环：把 partial 日的缺失行补全后，能被用上吗 ===");
const missingPerDay = {};
Object.keys(H[0].rows).forEach(() => { });
H.forEach(d => { missingPerDay[d.date] = null; });
console.log("  flowStreak 的读取条件：`const by = day && !day.partial ? (day.byCode||null) : null; if(!by){partialSkipped++; continue;}`");
console.log("  → 只要 partial=true，整天跳过；**与 mainFlow 补没补无关**");
console.log("  所以要让补进去的 flow 生效，必须同时把该日 partial 置为 false");
console.log("  而 partial=false 的条件是：该日所有池内标的都有行且无 noData（writeCoverage 的 stillFailed=0 且 noData=0）");

console.log("\n=== 第 4 环：各 partial 日缺什么 ===");
files.forEach(f => {
  const j = JSON.parse(fs.readFileSync("history/" + f, "utf8"));
  if (!j.partial) return;
  const cov = j.coverage || {};
  console.log("  " + f + "  coverage=" + JSON.stringify(cov) + "  reason=" + (j.partialReason || ""));
});
