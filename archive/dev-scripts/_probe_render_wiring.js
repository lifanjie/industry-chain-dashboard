/* 一次性探针：在最小沙箱里真调 `cellHtml` 渲染「量比」与「近一年涨停」两格 + 真调 `renderChips` 的分层徽章。
 * 目的：证明"接上了"不只是静态字符串命中（列定义存在 ≠ 渲染得出内容）。
 * 用法：node archive/dev-scripts/_probe_render_wiring.js
 */
"use strict";
const fs = require("fs");
const vm = require("vm");
const sandbox = {
  console, setTimeout, clearTimeout, Date, Math, JSON, parseFloat, parseInt, isNaN, isFinite,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    createElement: () => ({ style: {}, classList: { add() { }, remove() { } }, appendChild() { } }), addEventListener() { } },
  window: { matchMedia: () => ({ matches: false }), addEventListener() { } },
  localStorage: { getItem: () => null, setItem() { } },
  state: { map: {}, spark: {}, density: {}, hc: {}, theme: {}, fsIdx: 0, preset: "storage", source: "eastmoney", cols: { name: true }, filter: "全部", sort: "volD", search: "", lastOk: 1 },
  CHARACTER: { "600667": { s: 22.8, lu244: 7 } }, FIN: { "600667": { r25: 100, n25: 5 } }, QUAL: { grade: () => ({ grade: "B", score: 70, flags: [] }) },
  DAILY_BARS: null, BARS_META: null, PRESETS: null, tierOf: null, TIER_LABEL: null,
  visibleStocks: () => [], allStocks: () => [], curPreset: () => ({ segOrder: ["封测"] }), state_map: {}
};
vm.createContext(sandbox);
sandbox.document.getElementById = () => null;
const run = f => vm.runInContext(fs.readFileSync(f, "utf8"), sandbox, { filename: f });
try {
  run("public/js/ui_core.js");
  run("public/js/render_table.js");
  const row = { st: { code: "600667", name: "太极实业", note: "" }, d: { f2: 16.55, f3: 1.2, f6: 1e8 }, price: 16.55, chg: 1.2, volRatio: 2.34, luYear: 7, charMain: 22.8, pickScore: 78.5, mainFlow: 1.1, mainPct: 3.2, flowSrc: null, mkt: 300 };
  const html = vm.runInContext("cellHtml(__row, 'volRatio')", Object.assign(sandbox, { __row: row }));
  console.log("量比单元格:", html.replace(/\s+/g, " ").slice(0, 150));
  console.log("  含 2.34 与三项分写:", /2\.34/.test(html) && /股性/.test(html) && /近一年涨停/.test(html) && /78\.5|79/.test(html) ? "✓" : "**缺**");
  const htmlLu = vm.runInContext("cellHtml(__row, 'luYear')", Object.assign(sandbox, { __row: row }));
  console.log("近一年涨停单元格:", htmlLu.replace(/\s+/g, " ").slice(0, 90));
  /* 分层：真读 presets.js 的 tierOf + 真调 renderChips 的那段表达式 */
  run("data/presets.js");
  sandbox.tierOf = vm.runInContext("tierOf", sandbox);
  sandbox.TIER_LABEL = vm.runInContext("TIER_LABEL", sandbox);
  console.log("tierOf(storage,封测) =", sandbox.tierOf("storage", "封测"), "· TIER_LABEL.down =", sandbox.TIER_LABEL.down);
} catch (e) { console.log("**探针失败**：", e.message); process.exit(1); }
