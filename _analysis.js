const fs = require("fs");
const snap = JSON.parse(fs.readFileSync("market_latest.json", "utf8"));
const s = snap.stocks;
const list = Object.values(s);
console.log("=== 快照基础信息 ===");
console.log("抓取时间:", snap.ts, "| 标的数:", snap.count);
const n = list.length;
const up = list.filter(x => x.chg != null && x.chg > 0);
const dn = list.filter(x => x.chg != null && x.chg < 0);
const flat = list.filter(x => x.chg != null && x.chg === 0);
const noData = list.filter(x => x.chg == null);
console.log("上涨:", up.length, "下跌:", dn.length, "平盘:", flat.length, "无涨跌数据:", noData.length);

const fmt = v => (v == null ? "—" : v);
console.log("\n=== 全库涨幅榜 Top15 ===");
[...list].sort((a, b) => (b.chg ?? -999) - (a.chg ?? -999)).slice(0, 15)
  .forEach(x => console.log("  " + x.chg.toFixed(2).padStart(6) + "%", x.name.padEnd(6), "(" + x.code + ")", (x.mainFlow != null ? "主力:" + (x.mainFlow / 1e8).toFixed(2) + "亿" : ""), "|" + x.preset + "[" + x.seg + "]"));

console.log("\n=== 全库跌幅榜 Top10 ===");
[...list].sort((a, b) => (a.chg ?? 999) - (b.chg ?? 999)).slice(0, 10)
  .forEach(x => console.log("  " + x.chg.toFixed(2).padStart(6) + "%", x.name.padEnd(6), "(" + x.code + ")", (x.mainFlow != null ? "主力:" + (x.mainFlow / 1e8).toFixed(2) + "亿" : ""), "|" + x.preset + "[" + x.seg + "]"));

console.log("\n=== 主力资金净流入 Top15 ===");
[...list].filter(x => x.mainFlow != null).sort((a, b) => b.mainFlow - a.mainFlow).slice(0, 15)
  .forEach(x => console.log("  +" + (x.mainFlow / 1e8).toFixed(2).padStart(7) + "亿", x.name.padEnd(6), x.chg.toFixed(2) + "%", "|" + x.preset + "[" + x.seg + "]"));

console.log("\n=== 主力资金净流出 Top10 ===");
[...list].filter(x => x.mainFlow != null).sort((a, b) => a.mainFlow - b.mainFlow).slice(0, 10)
  .forEach(x => console.log("  " + (x.mainFlow / 1e8).toFixed(2).padStart(7) + "亿", x.name.padEnd(6), x.chg.toFixed(2) + "%", "|" + x.preset + "[" + x.seg + "]"));

console.log("\n=== 按产业链预设聚合（平均涨幅 / 总主力资金） ===");
const agg = {};
list.forEach(x => {
  if (x.chg == null) return;
  if (!agg[x.preset]) agg[x.preset] = { n: 0, sumChg: 0, flow: 0 };
  agg[x.preset].n++;
  agg[x.preset].sumChg += x.chg;
  if (x.mainFlow != null) agg[x.preset].flow += x.mainFlow;
});
Object.keys(agg).map(k => ({ k, ...agg[k] }))
  .sort((a, b) => (b.sumChg / b.n) - (a.sumChg / a.n))
  .forEach(x => console.log("  " + (x.sumChg / x.n).toFixed(2).padStart(6) + "%", "均涨 |", x.k.padEnd(10), "(" + x.n + "只)", "主力合计:" + (x.flow / 1e8).toFixed(1) + "亿"));

console.log("\n=== 涨停/接近涨停（>=9.5% 主板 或 >=19.5% 创业板/科创板） ===");
list.filter(x => x.chg != null && (x.chg >= 9.5 && !x.code.startsWith("300") && !x.code.startsWith("301") && !x.code.startsWith("688") || x.chg >= 19.5))
  .forEach(x => console.log("  " + x.chg.toFixed(1) + "%", x.name, "(" + x.code + ") 主力:" + (x.mainFlow != null ? (x.mainFlow / 1e8).toFixed(2) + "亿" : "—")));
