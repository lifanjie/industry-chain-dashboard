/* 一次性：构造"三项齐全 vs 只给一项"的对照，检验 pickq 的排名百分位口径（只读）
 * 用法：node archive/dev-scripts/_probe_pickq.js
 */
"use strict";
const path = require("path"), fs = require("fs"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const src = fs.readFileSync(path.join(ROOT, "public", "js", "sort_registry.js"), "utf8");
const sb = {}; vm.createContext(sb);
vm.runInContext("this.window = this;" + src + "; this.__SR = (typeof SortReg !== 'undefined') ? SortReg : (this.SortReg || null);", sb);
const SR = sb.__SR;
console.log("SortReg 导出:", Object.keys(SR).join(", "));

const mk = (code, o) => Object.assign({ st: { code: code, name: code } }, o);
/* A：三项都强（量比 3 / 股性 50 / 涨停 5）；B：只有量比 1（弱）；C：只有量比 9（强，但另两项缺） */
const rows = [
  mk("A", { volRatio: 3, charMain: 50, luYear: 5 }),
  mk("B", { volRatio: 1 }),
  mk("C", { volRatio: 9 })
];
const out = SR.sortRows(rows.slice(), "pickqD", { platform: "desk" });
console.log("\npickqD 排序结果：");
out.forEach(r => console.log("  " + r.st.code + "  pickScore=" + (r.pickScore == null ? "?" : r.pickScore.toFixed(1)) +
  "  (量比 " + r.volRatio + " · 股性 " + r.charMain + " · 涨停 " + r.luYear + ")"));

/* 单项存在的极端：只有一只票有 luYear 时，它拿到的是"最高分"还是"中位"？ */
const only = [mk("X", { volRatio: 5, charMain: 20 }), mk("Y", { volRatio: 5, charMain: 20, luYear: 1 })];
const out2 = SR.sortRows(only.slice(), "pickqD", { platform: "desk" });
console.log("\n\"只有一只票有涨停次数\"时的合成分：");
out2.forEach(r => console.log("  " + r.st.code + "  pickScore=" + (r.pickScore == null ? "?" : r.pickScore.toFixed(1)) + "  涨停=" + r.luYear));
