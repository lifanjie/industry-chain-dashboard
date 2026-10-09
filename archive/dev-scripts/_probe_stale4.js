/* 一次性：查快照里那 4 只"用上一份补齐（stale）"的标的是谁、为什么（只读） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const j = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8"));
const codes = Object.keys(j.stocks || {});
const stale = codes.filter(c => j.stocks[c].stale);
console.log("快照 date=" + j.date + " · count=" + j.count + " · 标 stale 的 " + stale.length + " 只：");
stale.forEach(c => {
  const r = j.stocks[c];
  console.log("  " + c + " " + String(r.name || "").padEnd(8) + " src=" + (r.src || "?") + " 价=" + r.price +
    " 量=" + r.amount + " 额=" + r.amountYi + " stale=" + r.stale + (r.staleWhy ? " why=" + r.staleWhy : ""));
});
/* 对照：同一天里"新鲜"的同代码在存档里长什么样 */
const h = path.join(ROOT, "data", "history", "20261009.json");
if (fs.existsSync(h)) {
  const a = JSON.parse(fs.readFileSync(h, "utf8"));
  stale.forEach(c => {
    const r = a.stocks[c];
    console.log("  存档 " + c + " ⇒ " + (r ? ("price=" + r.price + " amt=" + r.amount + " mainFlow=" + r.mainFlow) : "**存档里没有**"));
  });
}
console.log("\nstale 字段在生成器里的定义：");
const sc = fs.readFileSync(path.join(ROOT, "src", "server", "snapshot_core.js"), "utf8");
sc.split("\n").forEach((l, i) => { if (/stale/.test(l)) console.log("  snapshot_core:" + (i + 1) + " " + l.trim().slice(0, 130)); });
