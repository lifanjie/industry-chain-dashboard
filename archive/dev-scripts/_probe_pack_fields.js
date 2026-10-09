/* 一次性：picks_data.js 的 leftside / split / promotion 块**逐字段**体积分布（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "picks_data.js"), "utf8") + "; this.P = PICKS;", sb);
const P = sb.P;
const B = n => Buffer.byteLength(JSON.stringify(n == null ? null : n), "utf8");
function dump(name) {
  const v = P[name];
  console.log("\n== " + name + " ==");
  if (v == null) { console.log("  （缺）"); return; }
  if (Array.isArray(v)) {
    console.log("  数组 " + v.length + " 条 · 共 " + B(v) + " B · 单条均值 " + Math.round(B(v) / Math.max(1, v.length)) + " B");
    if (v.length) console.log("  首条字段：" + Object.keys(v[0]).map(k => k + "(" + B(v[0][k]) + ")").join(" "));
    return;
  }
  Object.keys(v).map(k => [k, B(v[k])]).sort((a, b) => b[1] - a[1])
    .forEach(([k, n]) => console.log("  " + k.padEnd(24) + String(n).padStart(8) + " B"));
}
["leftside", "split", "promotion", "tracks", "ledger", "ic"].forEach(dump);
