/* 诊断：补齐 flow 后 flowStreak 为何仍为 0。
 * 逐日打印一只已补齐的票，直观看连续同向天数。
 */
"use strict";
const fs = require("fs"), vm = require("vm");
const g = (f, n) => {
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(f, "utf8") + "\n;this.__R={};" +
    n.map(x => "this.__R['" + x + "']=(typeof " + x + "!=='undefined'?" + x + ":undefined);").join("") + ";", sb);
  return sb.__R;
};
const S = require("../../src/core/signals_core.js");
const H = g("history_recent.js", ["HISTORY_RECENT"]).HISTORY_RECENT;

console.log("=== history_recent 各日 mainFlow 覆盖 ===");
H.forEach(d => {
  const ks = Object.keys(d.rows || {});
  const noF = ks.filter(c => d.rows[c][3] == null).length;
  console.log("  " + d.date + "  partial=" + String(d.partial).padEnd(5) + " count=" + String(d.count).padStart(4) +
    "  行数=" + String(ks.length).padStart(4) + "  mainFlow为空=" + String(noF).padStart(4));
});

console.log("\n=== 逐日追踪几只票的 mainFlow（亿）===");
const pick = ["300768", "002897", "600176", "300398", "300666", "002472"];
console.log("  日期      " + pick.map(c => c.padStart(9)).join(""));
H.forEach(d => {
  console.log("  " + d.date + "  " + pick.map(c => {
    const r = d.rows[c];
    if (!r) return "   —".padStart(9);
    const v = r[3];
    return (v == null ? "null" : (v / 1e8).toFixed(3)).padStart(9);
  }).join(""));
});

console.log("\n=== flowStreak 直接试算（阈值 " + S.CFG.streak + " 天 / 单日 ≥" + S.CFG.flowYi + "亿）===");
const HC = require("../../src/core/history_core.js");
const maxCount = H.reduce((a, d) => Math.max(a, d.count || 0), 0);
const snaps = H.map(d => ({
  date: d.date, partial: d.partial === true, coverage: { pool: maxCount },
  stocks: Object.keys(d.rows || {}).reduce((o, c) => {
    const r = d.rows[c];
    o[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
    return o;
  }, {}),
}));
const hist = HC.buildIndex(snaps) || [];
console.log("  buildIndex 天数: " + hist.length + "（可用/非 partial 的天数决定能否算 streak）");
const usableDays = hist.filter(d => d && !d.partial).map(d => d.date);
console.log("  非 partial 的天: " + (usableDays.join(", ") || "无") + "  ← flowStreak 会用这些");

pick.forEach(c => {
  try {
    const r = S.flowStreak(hist, c, S.CFG.flowYi * 1e8);
    console.log("  " + c + " → " + JSON.stringify(r));
  } catch (e) { console.log("  " + c + " → ERR " + e.message); }
});
