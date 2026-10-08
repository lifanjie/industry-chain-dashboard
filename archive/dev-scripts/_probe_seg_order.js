/* 一次性探针：列出每条链的 segOrder 与各段标的数（只读）—— 用来核对 SEG_TIER 的段名
 * 用法：node archive/dev-scripts/_probe_seg_order.js
 */
"use strict";
const fs = require("fs");
const vm = require("vm");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync("data/presets.js", "utf8") +
  "; this.__P={P:PRESETS,T:(typeof SEG_TIER!=='undefined'?SEG_TIER:null),L:(typeof TIER_LABEL!=='undefined'?TIER_LABEL:null)};", sb);
const P = sb.__P.P, T = sb.__P.T || {};
const chains = Object.keys(P);
console.log("chains", chains.length, "SEG_TIER keys", Object.keys(T).length);
chains.forEach(k => {
  const used = {};
  (P[k].stocks || []).forEach(s => { used[s.seg] = (used[s.seg] || 0) + 1; });
  const so = P[k].segOrder || [];
  const missing = so.filter(s => !T[k] || !Object.prototype.hasOwnProperty.call(T[k], s));
  const extra = T[k] ? Object.keys(T[k]).filter(s => so.indexOf(s) < 0) : [];
  console.log("\n" + k + " · segOrder(" + so.length + "): " + so.map(s => s + "[" + (used[s] || 0) + "=" + ((T[k] || {})[s] === undefined ? "?" : (T[k][s] || "-")) + "]").join(" "));
  if (missing.length) console.log("   ✗ 未登记段: " + missing.join(" / "));
  if (extra.length) console.log("   ✗ SEG_TIER 多出段: " + extra.join(" / "));
  if (T[k] === undefined) console.log("   ✗ 整条链未登记");
});
console.log("\n无 segOrder 的链:", chains.filter(k => !(P[k].segOrder || []).length).join(",") || "无");
