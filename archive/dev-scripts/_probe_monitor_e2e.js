/* 一次性：monitor 链（龙虎榜 · 涨停板）端到端是否真的进了看板数据（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const load = (f, name) => { const sb = {}; vm.createContext(sb); vm.runInContext(fs.readFileSync(path.join(ROOT, "data", f), "utf8") + "; this.X = " + name + ";", sb); return sb.X; };
const P = load("presets.js", "PRESETS");
const mon = P.monitor;
console.log("presets.monitor：label=" + mon.label + " · 条数 " + mon.stocks.length + " · segOrder=" + JSON.stringify(mon.segOrder));
const codes = mon.stocks.map(s => s.code);
/* ① 行情快照覆盖 */
const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8"));
const sMiss = codes.filter(c => !snap.stocks[c]);
console.log("① 行情快照覆盖 " + (codes.length - sMiss.length) + "/" + codes.length + (sMiss.length ? " 缺 " + sMiss.join(",") : " ✓"));
/* ② 日线覆盖 */
const B = load("daily_bars.js", "DAILY_BARS");
const bMiss = codes.filter(c => !B[c]);
console.log("② 日线覆盖 " + (codes.length - bMiss.length) + "/" + codes.length + (bMiss.length ? " 缺 " + bMiss.join(",") : " ✓"));
/* ③ 股性覆盖 */
const CH = load("character_data.js", "CHARACTER");
const cMiss = codes.filter(c => !CH[c]);
console.log("③ 股性覆盖 " + (codes.length - cMiss.length) + "/" + codes.length + (cMiss.length ? " 缺 " + cMiss.join(",") : " ✓"));
/* ④ picks 数据包：这些票在不在榜 / 有没有被当候选 */
const PD = load("picks_data.js", "PICKS");
const t = PD.tracks && PD.tracks.short && PD.tracks.short.today;
const picks = (t && t.picks) || [];
const inPicks = picks.filter(p => codes.indexOf(p.code) >= 0).map(p => p.code);
console.log("④ 短线榜 10 只里属于 monitor 链的：" + (inPicks.length ? inPicks.join(",") : "（无 —— 正常：监控池≠选股结果）"));
/* ⑤ 筹码包覆盖（cyq_data.js 若已生成） */
if (fs.existsSync(path.join(ROOT, "data", "cyq_data.js"))) {
  const C = (() => { const sb = {}; vm.createContext(sb); vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "cyq_data.js"), "utf8") + "; this.X = (typeof CYQ!=='undefined'?CYQ:null);", sb); return sb.X; })();
  const cc = C ? Object.keys(C) : [];
  const cyMiss = codes.filter(c => cc.indexOf(c) < 0);
  console.log("⑤ 筹码包覆盖 " + (codes.length - cyMiss.length) + "/" + codes.length + (cyMiss.length ? " 缺 " + cyMiss.slice(0, 8).join(",") + "（共 " + cyMiss.length + "）" : " ✓"));
} else console.log("⑤ 筹码包未生成（跳过）");
/* ⑥ 链级聚合里有没有 monitor（cyq_data.js 的 CHAINS） */
console.log("\nmonitor 样例（前 5）：" + mon.stocks.slice(0, 5).map(s => s.code + "/" + s.seg).join(" "));
