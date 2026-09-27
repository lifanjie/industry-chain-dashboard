/* 验证看板信号面板的前端路径：模拟 signals_view.js 的 sigHistIndex + buildSignalIndex，
 * 检查面板会显示的"连续资金流可算天数"与各信号条数。 */
const fs = require("fs"), vm = require("vm");
const sb = { console }; sb.window = sb; vm.createContext(sb);
vm.runInContext(fs.readFileSync("history_recent.js", "utf8"), sb);
vm.runInContext(fs.readFileSync("signals_core.js", "utf8"), sb);
vm.runInContext(fs.readFileSync("presets.js", "utf8"), sb);
const R = sb.HISTORY_RECENT, S = sb.Signals;

/* 与 signals_view.js:68-81 的 sigHistIndex 等价 */
const maxCount = R.reduce((a, d) => Math.max(a, d.count || 0), 0);
const snaps = R.map(d => ({
  date: d.date, partial: d.partial === true, coverage: { pool: maxCount },
  stocks: Object.keys(d.rows || {}).reduce((o, c) => {
    const r = d.rows[c];
    o[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
    return o;
  }, {})
}));
const HC = require("../../src/core/history_core.js");
const hist = HC.buildIndex(snaps);

/* 与 signals_view.js:refreshSigContext 等价的 ctx（grades 缺省 → qMom 不出，符合面板实况）
 * ⚠ evalAll 遍历的是 ctx.stocks（{code,name,seg} 数组），不是 ctx.map 的键：
 *   只给 map 会得到"所有信号都是 0"的假象。 */
const last = snaps[snaps.length - 1].stocks;
const map = {}, stocks = [];
Object.keys(last).forEach(c => {
  const r = last[c];
  map[c] = { f2: r.price, f3: r.chg, f5: r.vol, f6: r.amount, f62: r.mainFlow };
  stocks.push({ code: c, name: r.name, seg: "" });
});
const r = S.evalAll({ map: map, stocks: stocks, hist: hist, char: null, grades: null, bars: null, meta: null });

console.log("面板会显示：");
console.log("  days.hist     = " + r.days.hist + "   （快照存档天数）");
console.log("  days.complete = " + r.days.complete + "   （完整截面天数）");
console.log("  days.flowDays = " + r.days.flowDays + "   ← 连续资金流可算天数");
console.log("  判定：" + (r.days.flowDays >= S.CFG.streak
  ? "✓ ≥" + S.CFG.streak + " 天，面板不再显示\"不足 N 天\"警告"
  : "✗ 仍不足 " + S.CFG.streak + " 天"));
console.log("\n各信号条数：");
S.ORDER.forEach(k => console.log("  " + k.padEnd(9) + String((r.byType[k] && r.byType[k].items.length) || 0).padStart(5) + " 只  " + S.TYPES[k].label));
const fi = r.byType.flowIn && r.byType.flowIn.items || [];
console.log("\nflowIn 前 6（含提示文本，检查回填标注）：");
fi.sort((a, b) => b.signals.length - a.signals.length || b.chg - a.chg).slice(0, 6).forEach(x => {
  const s = x.signals.find(y => y.key === "flowIn");
  console.log("  " + x.code + " " + String(x.name).padEnd(6) + " " + s.msg + (s.note ? "  ｜ " + s.note : ""));
});
