/* 一次性：查 index_bars.js 与 daily_bars 的末根日期（只读，走真 require） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const D = path.join(ROOT, "data");
const ib = path.join(D, "index_bars.js");
console.log("index_bars.js mtime " + fs.statSync(ib).mtime.toISOString().slice(0, 19));
const M = require(ib);
console.log("导出面：" + Object.keys(M).join(", "));
const META = M.INDEX_META || null;
console.log("INDEX_META：" + JSON.stringify(META).slice(0, 300));
const X = M.INDEX_BARS || {};
Object.keys(X).slice(0, 4).forEach(k => {
  const v = X[k], arr = Array.isArray(v) ? v : (v.bars || v.rows || []);
  console.log("  " + k + " 行数 " + arr.length + " 末根 " + JSON.stringify(arr[arr.length - 1]).slice(0, 110));
});
const db = path.join(D, "daily_bars.js");
console.log("daily_bars.js mtime " + fs.statSync(db).mtime.toISOString().slice(0, 19));
const B = require(db).DAILY_BARS || {};
const c0 = Object.keys(B)[0], b0 = B[c0] || [];
console.log("daily_bars 样例 " + c0 + " 末根 " + JSON.stringify(b0[b0.length - 1]).slice(0, 110));
