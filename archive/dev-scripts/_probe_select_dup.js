/* 一次性：核实 leftside 的 Select/非 Select 是否同一批行的复本（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "picks_data.js"), "utf8") + "; this.P = PICKS;", sb);
const L = sb.P.leftside;
const B = x => Buffer.byteLength(JSON.stringify(x), "utf8");
const codes = a => (a || []).map(x => x.code);
for (const [sel, base] of [["turnsSelect", "turns"], ["poolSelect", "pool"], ["rightSelect", "rightSide"]]) {
  const s = codes(L[sel]), t = codes(L[base]);
  const sub = s.every(c => t.indexOf(c) >= 0);
  /* 同码的行是否逐字节相同？ */
  const byCode = {};
  (L[base] || []).forEach(r => { byCode[r.code] = r; });
  const diffRows = s.filter(c => byCode[c] && JSON.stringify(L[sel].filter(x => x.code === c)[0]) !== JSON.stringify(byCode[c]));
  /* 字段级差异：Select 版是否多了/少了字段 */
  const a0 = L[sel][0] || {}, b0 = byCode[s[0]] || {};
  const extra = Object.keys(a0).filter(k => !(k in b0));
  const missing = Object.keys(b0).filter(k => !(k in a0));
  console.log(sel + "(" + L[sel].length + ", " + B(L[sel]) + " B) vs " + base + "(" + L[base].length + ", " + B(L[base]) + " B)：");
  console.log("   子集？ " + sub + " · 同码行内容不同的有 " + diffRows.length + " 条 · 独有字段 " + JSON.stringify(extra) + " · 缺字段 " + JSON.stringify(missing));
}
/* 两侧真正需要的差异：Select 是"精选"标记，能否只发码集？ */
console.log("\n若 Select 只发码集，两边各能省多少：");
[["turnsSelect", "turns"], ["poolSelect", "pool"], ["rightSelect", "rightSide"]].forEach(([sel]) => {
  const full = B(L[sel]), only = Buffer.byteLength(JSON.stringify(codes(L[sel])), "utf8");
  console.log("   " + sel.padEnd(13) + " 全行 " + String(full).padStart(6) + " B → 只发码 " + String(only).padStart(5) + " B ⇒ 省 " + (full - only) + " B");
});
