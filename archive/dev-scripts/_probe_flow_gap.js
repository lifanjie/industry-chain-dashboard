/* 一次性：正确读逐日存档（stocks 是按代码的对象），列出缺 mainFlow 的标的与自述诊断 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const d = path.join(ROOT, "data", "history");
const files = fs.readdirSync(d).filter(x => /^\d{8}\.json$/.test(x)).sort();
const last = files[files.length - 1];
const j = JSON.parse(fs.readFileSync(path.join(d, last), "utf8"));
const codes = Object.keys(j.stocks || {});
const miss = codes.filter(c => j.stocks[c].mainFlow == null);
const car = codes.filter(c => j.stocks[c].mainFlowCarriedFrom);
console.log(last + "：代码 " + codes.length + " · mainFlow 为空 " + miss.length + " · carried " + car.length);
console.log("缺的标的：" + miss.slice(0, 14).map(c => c + "(" + (j.stocks[c].name || "") + ",amt=" + j.stocks[c].amount + ",turn=" + j.stocks[c].turnover + ")").join("  "));
console.log("自述诊断 diag：" + JSON.stringify(j.diag || {}).slice(0, 400));
console.log("flowSources：" + JSON.stringify(j.flowSources || {}));
console.log("upstream：" + JSON.stringify(j.upstream || {}).slice(0, 200) + " · blocked=" + j.blocked + " · fallbackCount=" + j.fallbackCount);
console.log("_backfill：" + JSON.stringify(j._backfill || {}).slice(0, 300));
console.log("coverage：" + JSON.stringify(j.coverage || {}).slice(0, 300));
/* 前一天对照 */
const prev = files[files.length - 2];
const p = JSON.parse(fs.readFileSync(path.join(d, prev), "utf8"));
const pc = Object.keys(p.stocks || {});
console.log(prev + "：代码 " + pc.length + " · mainFlow 为空 " + pc.filter(c => p.stocks[c].mainFlow == null).length +
  " · carried " + pc.filter(c => p.stocks[c].mainFlowCarriedFrom).length);
