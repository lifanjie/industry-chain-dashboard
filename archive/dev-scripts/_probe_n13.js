/* 一次性：查 N13 为什么把 20261009.json 判成"与日历不一致"（只读） */
"use strict";
const path = require("path"), fs = require("fs");
const ROOT = path.join(__dirname, "..", "..");
const TD = require(path.join(ROOT, "src", "shared", "trading_days.js"));
const HB = require(path.join(ROOT, "src", "server", "history_backfill.js"));
["20261009", "20261008", "20260925"].forEach(d => {
  const s = d.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
  console.log(d + " · isTradingDay=" + TD.isTradingDay(d) + " · isNonTradeDay(" + s + ")=" + HB.isNonTradeDay(s) + " · dayStateOf=" + JSON.stringify(TD.dayStateOf(s, path.join(ROOT, "data")).state));
});
const histDir = path.join(ROOT, "data", "history");
const files = fs.readdirSync(histDir).filter(f => /^\d{8}\.json$/.test(f)).sort();
const bad = [];
files.forEach(f => {
  const t = TD.isTradingDay(f.replace(/\.json$/, ""));
  if (t == null) return;
  const j = JSON.parse(fs.readFileSync(path.join(histDir, f), "utf8"));
  const cur = (j.nonTrade === true) !== (!t);
  if (cur !== false) bad.push(f + "(nonTrade=" + j.nonTrade + " · isTradingDay=" + t + " · date=" + j.date + " · count=" + j.count + ")");
});
console.log("存档 " + files.length + " 天 · 不一致 " + bad.length + (bad.length ? "：\n  " + bad.join("\n  ") : ""));
