/* 一次性探针：给定一批 A 股代码，报出它是否在股票池里、在哪条链/哪个环节（只读）
 * 用法：node archive/dev-scripts/_probe_pool_codes.js 300760 688235 ...
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { DATA } = require(path.resolve(__dirname, "..", "..", "data_root.js"));
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + "; this.__P = PRESETS;", sb);
const P = sb.__P;
const idx = {};
Object.keys(P).forEach(k => (P[k].stocks || []).forEach(s => {
  (idx[s.code] = idx[s.code] || []).push(k + "/" + s.seg + "/" + s.name);
}));
const codes = process.argv.slice(2);
codes.forEach(c => console.log(c.padEnd(8), idx[c] ? idx[c].join(" ｜ ") : "**不在池内**"));
