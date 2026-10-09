/* 一次性：逐字复现 test_badge_clock 的 L3 比较（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const D = path.join(ROOT, "data");
const js = (f, name) => { const sb = {}; vm.createContext(sb); vm.runInContext(fs.readFileSync(path.join(D, f), "utf8") + "; this.X = " + name + ";", sb); return sb.X; };
const PK = js("picks_data.js", "PICKS");
const W = JSON.parse(fs.readFileSync(path.join(D, "leftside_watch.json"), "utf8"));
const codes = a => (a || []).map(x => (typeof x === "string" ? x : x.code)).filter(Boolean).sort();
for (const f of ["turns", "rightSide"]) {
  const a = codes(PK.leftside[f]), b = codes(W[f]);
  const shown = PK.leftside[f + "Shown"], total = PK.leftside[f + "Total"];
  const truncated = typeof shown === "number" && typeof total === "number" && shown < total;
  const cap = truncated ? shown : a.length;
  const A = a.join(), B = b.slice(0, cap).join();
  /* 找第一个不同的下标 */
  let firstDiff = -1;
  for (let i = 0; i < Math.min(a.length, cap); i++) if (a[i] !== b[i]) { firstDiff = i; break; }
  console.log(f + ": a=" + a.length + " b=" + b.length + " shown=" + shown + " total=" + total +
    " truncated=" + truncated + " cap=" + cap + " 相同=" + (A === B) + " 首个不同下标=" + firstDiff +
    (firstDiff >= 0 ? ("（a=" + a[firstDiff] + " b=" + b[firstDiff] + "）") : ""));
  if (firstDiff >= 0) {
    console.log("   a 第 " + firstDiff + ".." + (firstDiff + 4) + "：" + a.slice(firstDiff, firstDiff + 5).join(","));
    console.log("   b 第 " + firstDiff + ".." + (firstDiff + 4) + "：" + b.slice(firstDiff, firstDiff + 5).join(","));
  }
}
