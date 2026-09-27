"use strict";
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
const PC = require("../../src/core/picks_core.js");
const ctx = PC.buildCtx(DATA, {});
const built = PC.panelDays(ctx, { horizons: [1, 3, 5] });
const D = built.days;

let wholeTied = [], crossCut = 0, maxHeadTie = 0, worst = null;
D.forEach(d => {
  const sel = PC.selectTop(d.rows, PC.CFG.top);
  if (sel.length < PC.CFG.top) return;
  const s0 = sel[0].score, s9 = sel[sel.length - 1].score;
  if (Math.abs(s0 - s9) < 1e-9) wholeTied.push({ i: d.i, score: s0, n: sel.length });
  /* 切线附近的同分组 */
  const head = d.rows.slice(0, PC.CFG.top * 2);
  const by = {};
  head.forEach(r => { const k = r.score.toFixed(6); by[k] = (by[k] || 0) + 1; });
  const m = Math.max.apply(null, Object.keys(by).map(k => by[k]));
  if (m >= PC.CFG.top) crossCut++;
  if (m > maxHeadTie) { maxHeadTie = m; worst = d.i; }
});

console.log("=== 整个 top10 全部同分的天数 ===");
console.log("  " + wholeTied.length + "/" + D.length + "（" + (wholeTied.length / D.length * 100).toFixed(1) + "%）");
wholeTied.slice(0, 10).forEach(x => console.log("   dayIdx " + x.i + "：top" + x.n + " 全部同分 " + x.score.toFixed(3)));

console.log("\n=== 切线附近（前 topN×2）同分组 ≥ top10 的天数 ===");
console.log("  " + crossCut + "/" + D.length + "（" + (crossCut / D.length * 100).toFixed(1) + "%）· 最坏 " +
  maxHeadTie + " 只（dayIdx " + worst + "）");

/* 这些天上，被环节上限挡掉之后到底怎么选的？看一天的构成 */
if (wholeTied.length) {
  const i = wholeTied[0].i;
  const d = D.filter(x => x.i === i)[0];
  const sel = PC.selectTop(d.rows, PC.CFG.top);
  console.log("\n=== 样例 dayIdx " + i + " 的 top10（全部同分）===");
  sel.forEach((r, k) => console.log("  #" + (k + 1) + " " + r.code + " seg=" + r.seg + " score=" + r.score.toFixed(3)));
  console.log("  → 名次完全由**同分打破规则**（代码升序）决定：" +
    sel.map(r => r.code).join(",") === sel.slice().sort((a, b) => (a.code < b.code ? -1 : 1)).map(r => r.code).join(","));
}
