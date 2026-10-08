/* 一次性探针：data/daily_bars.js 的结构（只读；判断主表能否本地算量比）
 * 用法：node archive/dev-scripts/_probe_daily_bars.js
 */
"use strict";
const fs = require("fs");
const vm = require("vm");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync("data/daily_bars.js", "utf8") +
  '; this.__R={B:DAILY_BARS,M:(typeof BARS_META!=="undefined"?BARS_META:null)};', sb);
const R = sb.__R;
console.log("BARS_META:", JSON.stringify(R.M).slice(0, 300));
const keys = Object.keys(R.B);
console.log("barsN:", keys.length);
const k = keys[0];
console.log("sample", k, "fields:", Object.keys(R.B[k]).join(","), "c.len", R.B[k].c.length, "v.len", (R.B[k].v || []).length);
// 有多少只票的最后 5 根量可用
let usable = 0;
keys.forEach(c => { const b = R.B[c]; if (b && Array.isArray(b.v) && b.v.slice(-6, -1).filter(x => x != null && x > 0).length >= 3) usable++; });
console.log("可算量比(前5日均量):", usable, "/", keys.length);
