/* 一次性：把今天的「涨停板」与「龙虎榜（机构榜）」与**股票池**对拍，看谁在池外（只读）
 * 用法：node archive/dev-scripts/_probe_lhb_limit_pool.js
 * 数据来源：data/market_latest.json（本机快照，975 只）+ LHB 名单由 stdin/参数给（API 结果手工贴）
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8"));
const vm = require("vm"), sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8") + "; this.__P=PRESETS;", sb);
const P = sb.__P;
const poolCode = {};                       /* code → [链/环节…] */
Object.keys(P).forEach(k => (P[k].stocks || []).forEach(s => {
  (poolCode[s.code] = poolCode[s.code] || []).push(k + "/" + (s.seg || ""));
}));
console.log("池子：" + Object.keys(poolCode).length + " 只代码 · 快照 " + snap.count + " 只 · 快照日 " + snap.date);

/* 涨停判定：用涨跌幅 + 板别（主板 10% / 创业板·科创 20% / 北证 30% / ST 5%） */
const limitOf = (code, name, prevClose) => {
  const n = String(name || "");
  const st = /^\*?ST|退/.test(n);
  if (st) return 5;
  if (/^(30|68)/.test(code)) return 20;
  if (/^(4|8|9)/.test(code)) return 30;    /* 北证 */
  return 10;
};
const ups = [];
Object.keys(snap.stocks).forEach(c => {
  const s = snap.stocks[c];
  if (!(s.price > 0) || !(s.prevClose > 0) || s.chg == null) return;
  const lim = limitOf(c, s.name, s.prevClose);
  if (s.chg >= lim - 0.15) ups.push({ code: c, name: s.name, chg: s.chg, price: s.price, lim: lim, inPool: !!poolCode[c] });
});
console.log("\n【快照里的涨停/近涨停】" + ups.length + " 只（池内 " + ups.filter(x => x.inPool).length + " · **池外 " + ups.filter(x => !x.inPool).length + "**）");
ups.sort((a, b) => b.chg - a.chg).forEach(x => console.log("  " + (x.inPool ? "池内" : "**池外**") + " " + x.code + " " + String(x.name).padEnd(8) + " +" + x.chg + "% (限 " + x.lim + "%)"));
console.log("\n⚠ 快照只覆盖池内 " + snap.count + " 只 ⇒ 全市场那 29 只涨停里，**不在池内的根本看不见**（这正是要补池的原因）。");
