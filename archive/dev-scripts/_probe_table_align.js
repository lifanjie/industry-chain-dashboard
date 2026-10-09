/* 一次性：静态核对每张表的「表头列数 vs 表体列数」（把表体包进函数内执行；只读）
 * 用法：node archive/dev-scripts/_probe_table_align.js
 */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const cnt = (s, t) => (s.match(new RegExp("<" + t + "[ >]", "g")) || []).length;

const env = {
  esc: s => String(s == null ? "" : s), cls: () => "num", pkPct: () => "1.23%", pkNum: () => "1",
  pkEntryRisk: () => "", pkIconOf: () => "📈", pkMetaOf: () => ({ horizons: [1, 3, 5] }),
  mcGradeHtml: () => "", pkChainTxt: () => "存储", pkTagHtml: () => "", PRESETS: {}
};
const ctx = vm.createContext(env);
env.r = { code: "600000", name: "测试", chg: 1, rank: 1, score: 1, max: 2, weight: 3, grade: "A", s30: 1,
  sizeBand: "中盘", capYi: 1, amountYi: 1, flowYi: 1, reasons: ["a"], pos: 1, pos61: 1, dev60: 1, dev10: 1,
  volRatio: 1, price: 1, seg: "环节", preset: "storage", r20: 1, hot: false, nearLimit: false, limitHint: 1,
  takePrice: 1, stopPrice: 1, adjWeight: null, tag: null, segTag: null, exit: {}, stale: false, turn: true };
env.p = env.r; env.i = 0;

/* 表头行号 → 表体起止行号（表体必须能被包进函数里跑） */
const BLOCKS = [
  ["public/js/picks_view.js", 557, 566, 573, "📈/🎯 选股连榜主表"],
  ["public/js/picks_view.js", 520, 521, 526, "首日上榜表"],
  ["public/js/picks_view.js", 613, 614, 620, "连榜跨度表"],
  ["public/js/picks_view.js", 655, 658, 666, "连榜档位表（动态表头）"],
  ["public/js/picks_view.js", 1146, 1148, 1159, "训练段 vs 新样本"],
  ["public/js/picks_view.js", 1289, 1291, 1320, "预注册判据（含 colspan）"],
  ["public/js/picks_side_view.js", 107, 109, 119, "🌅左侧预挂单"],
  ["public/js/picks_side_view.js", 137, 139, 147, "🌅②观察池"],
  ["public/js/picks_side_view.js", 238, 240, 253, "🚀右侧强势回踩"]
];
BLOCKS.forEach(([file, thLine, bs, be, label]) => {
  const L = fs.readFileSync(path.join(ROOT, file), "utf8").split("\n");
  /* 表头：可能跨两行，取到 </tr> 为止 */
  let th = "", k = thLine - 1;
  while (k < L.length && th.indexOf("</tr>") < 0) { th += L[k] + "\n"; k++; }
  const nTh = cnt(th, "th");
  const body = L.slice(bs - 1, be).join("\n");
  let got = null, err = null;
  try { got = vm.runInContext("(function(){ var h=''; var p=r; var i=0; " + body + "\n ; return h; })()", ctx, { timeout: 5000 }); }
  catch (e) { err = e.message; }
  if (got == null) { console.log(label + "：表头 " + nTh + " 格 · 表体跑不动（" + err + "）"); return; }
  /* 表体每个 <tr> 的 td 数（colspan 相加） */
  const trs = got.split(/<tr[ >]/).slice(1);
  const counts = trs.map(t => {
    let cells = (t.match(/<td[^>]*>/g) || []);
    return cells.reduce((a, c) => a + (/\bcolspan\s*=\s*"(\d+)"/.exec(c) ? +/\bcolspan\s*=\s*"(\d+)"/.exec(c)[1] : 1), 0);
  });
  const bad = counts.filter(c => c !== nTh);
  console.log(label + "：表头 " + nTh + " 格 · 表体 " + JSON.stringify(counts.slice(0, 4)) +
    (bad.length ? " ⇒ **不对齐 " + bad.length + " 行（占 " + [...new Set(bad)].join(",") + " 列）**" : " ⇒ 对齐 ✓"));
});
