/* 一次性探针：确认 daily_bars 的 c/v 尾部**对齐**（只读；量比口径的前提）
 * 用法：node archive/dev-scripts/_probe_bars_align.js
 */
"use strict";
const fs = require("fs");
const vm = require("vm");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync("data/daily_bars.js", "utf8") +
  '; this.__R={B:DAILY_BARS,M:(typeof BARS_META!=="undefined"?BARS_META:null)};', sb);
const R = sb.__R, B = R.B;
console.log("META", JSON.stringify(R.M));
["600667", "000021", "300308"].forEach(c => {
  const b = B[c];
  if (!b) return console.log(c, "缺");
  console.log(c, "c.len", b.c.length, "v.len", b.v.length, "ld", b.ld,
    "| c.tail3", b.c.slice(-3).join(","), "| v.tail3", b.v.slice(-3).join(","), "| v.head2", b.v.slice(0, 2).join(","));
});
