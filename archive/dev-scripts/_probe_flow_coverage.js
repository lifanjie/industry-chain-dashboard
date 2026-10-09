/* 一次性：逐日量"资金流覆盖"，分清"设计上的正常"与"真缺口"（只读）
 * 用法：node archive/dev-scripts/_probe_flow_coverage.js
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const dir = path.join(ROOT, "data", "history");
const TD = require(path.join(ROOT, "src", "shared", "trading_days.js"));
const files = fs.readdirSync(dir).filter(f => /^\d{8}\.json$/.test(f)).sort();
const rows = files.map(f => {
  const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  const codes = Object.keys(j.stocks || {});
  const withFlow = codes.filter(c => j.stocks[c].mainFlow != null).length;
  const carried = codes.filter(c => j.stocks[c].mainFlowCarriedFrom).length;
  const day = f.replace(".json", "");
  return { day: day, st: TD.dayStateOf(day, "data").state, n: codes.length, withFlow: withFlow, carried: carried,
    pct: codes.length ? Math.round(withFlow / codes.length * 100) : 0, nonTrade: !!j.nonTrade };
});
console.log("存档 " + rows.length + " 天。**交易日**里资金流覆盖 <95% 的：");
const bad = rows.filter(r => r.st === "trading" && r.pct < 95);
if (!bad.length) console.log("  （无）");
bad.forEach(r => console.log("  " + r.day + " 行" + String(r.n).padStart(4) + " 有资金流 " + String(r.withFlow).padStart(4) + " (" + r.pct + "%) 搬移 " + r.carried + " nonTrade=" + r.nonTrade));
console.log("\n最后 12 个交易日：");
rows.filter(r => r.st === "trading").slice(-12).forEach(r => console.log("  " + r.day + " 行" + String(r.n).padStart(4) + " 有资金流 " + String(r.withFlow).padStart(4) + " (" + r.pct + "%) 搬移 " + r.carried));
console.log("\n非交易日（按设计不参与多日对比）：" + rows.filter(r => r.st !== "trading").length + " 天");
