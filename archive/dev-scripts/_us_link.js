/* 一次性：把候选股按 US_MAP（美股→A股联动表）逐条映射，输出隔夜美股方向。
 * 只读 us_data.js，不写任何文件。用法：node _us_link.js 300252,603005,... */
"use strict";
const path = require("path");
const FR = require("../../src/shared/fresh_require.js");
const globals = (file, keys) => {
  const vm = require("vm");
  const src = require("fs").readFileSync(path.join(path.resolve(__dirname, "../.."), file), "utf8");
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(src + "\n;this.__O={" + keys.join(",") + "};", sb);
  return sb.__O;
};
const G = globals("us_data.js", ["US_MAP", "US_DEFAULT"]);
const US_MAP = G.US_MAP || {};
/* 美股现价/涨跌（us_data.js 里 U 是抓取快照；没有就退化为用 US_DEFAULT 说明） */
let U = {};
try { U = globals("us_data.js", ["typeof U!=='undefined'?U:{}"]).U || {}; } catch (e) { }
const usName = {};
Object.keys(US_MAP).forEach(tk => { usName[tk] = US_MAP[tk].n || US_MAP[tk].name || tk; });

const codes = (process.argv[2] || "").split(",").map(s => s.trim()).filter(Boolean);
const mapByA = {};                       // A股代码 -> [{tk, label, w, chg}]
Object.keys(US_MAP).forEach(tk => {
  const items = US_MAP[tk].items || [];
  const u = U[tk] || null;
  items.forEach(it => {
    const a = String(it[0]);
    (mapByA[a] = mapByA[a] || []).push({ tk: tk, label: it[1], w: it[2], chg: u ? u.chg : null, nm: u ? u.name : (usName[tk] || tk) });
  });
});
console.log("US_MAP 美股 " + Object.keys(US_MAP).length + " 只 / A股映射 " + Object.keys(mapByA).length + " 只；" +
  "实时快照 " + Object.keys(U).length + " 条");
console.log("");
codes.forEach(c => {
  const l = mapByA[c];
  if (!l) { console.log(c + "  → 无美股直接映射（可能走板块级/无联动）"); return; }
  const s = l.map(x => x.nm + " " + (x.chg == null ? "?" : (x.chg >= 0 ? "+" : "") + x.chg.toFixed(2) + "%") +
    "[" + x.label + " 强度" + x.w + "]").join("；");
  const w = l.reduce((a, x) => a + (x.w === 1 ? 1 : 0.5), 0);
  const v = l.reduce((a, x) => a + (x.chg == null ? 0 : x.chg * (x.w === 1 ? 1 : 0.5)), 0) / (w || 1);
  console.log(c + "  等效 " + (v >= 0 ? "+" : "") + v.toFixed(2) + "%   " + s);
});
