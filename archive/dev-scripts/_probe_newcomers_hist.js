/* 一次性：核"新增的 47 只"各自的行情与历史根数，定该不该留在监控池（只读）
 * 用法：node archive/dev-scripts/_probe_newcomers_hist.js
 */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "daily_bars.js"), "utf8") + "; this.B=DAILY_BARS; this.M=BARS_META;", sb);
const B = sb.B, M = sb.M;
const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8"));
const SC = require(path.join(ROOT, "src", "server", "snapshot_core.js"));
const pool = SC.loadCodes();
const mon = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8")
  .slice(0, 0) || "{}");   /* 占位：monitor 链从下面按 seg 抓 */
const codes = pool.filter(x => x.preset === "monitor").map(x => x.code);
console.log("monitor 链 " + codes.length + " 只 · 逐只看行情/历史：");
const bad = [];
codes.forEach(c => {
  const bar = B[c], s = snap.stocks[c];
  const n = bar && bar.c ? bar.c.length : 0;
  const flag = (!bar ? "**无日线**" : (n < 60 ? "日线仅 " + n + " 根" : "")) + (!s ? " · **无行情**" : "");
  if (flag) bad.push({ code: c, n: n, hasSnap: !!s, flag: flag });
  console.log("  " + c + " 日线 " + String(n).padStart(4) + " 根 · 行情 " + (s ? "有" : "**无**") + (flag ? " ⇒ " + flag : ""));
});
console.log("\n该考虑剔出监控池的（无日线或不足 60 根，或没行情）：");
bad.forEach(x => console.log("  " + x.code + " ⇒ " + x.flag));
console.log("合计 " + bad.length + " 只");
