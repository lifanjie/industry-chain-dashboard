/* 一次性：量 turns/turnsSelect 等集合的关系与"并集换复本"能省多少（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "picks_data.js"), "utf8") + "; this.P = PICKS;", sb);
const L = sb.P.leftside;
const B = x => Buffer.byteLength(JSON.stringify(x), "utf8");
const cs = a => (a || []).map(x => x.code);
let totalSave = 0;
for (const [sel, base] of [["turnsSelect", "turns"], ["poolSelect", "pool"], ["rightSelect", "rightSide"]]) {
  const S = cs(L[sel]), T = cs(L[base]);
  const union = T.concat(S.filter(c => T.indexOf(c) < 0));
  const byCode = {}; (L[base] || []).forEach(r => byCode[r.code] = r);
  (L[sel] || []).forEach(r => byCode[r.code] = byCode[r.code] || r);
  const unionRows = union.map(c => byCode[c]).filter(Boolean);
  const nowB = B(L[sel]) + B(L[base]), newB = B(unionRows) + B(S);
  totalSave += nowB - newB;
  console.log(base + "：主 " + T.length + " · 精选 " + S.length + " · 精选⊆主？ " + S.every(c => T.indexOf(c) >= 0) +
    " · 并集 " + unionRows.length + " 行");
  console.log("   现 " + nowB + " B（两份行）→ 并集行 " + B(unionRows) + " B + 精选码集 " + B(S) + " B = " + newB + " B ⇒ 省 " + (nowB - newB) + " B");
}
console.log("\n三对合计可省约 " + totalSave + " B（需要 5366 B）");
