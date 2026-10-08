/* 一次性校验：data/us_data.js 的结构不变量（只读）
 * 用法：node archive/dev-scripts/_check_us_data.js
 */
"use strict";
const fs = require("fs");
const vm = require("vm");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync("data/us_data.js", "utf8") +
  "; this.__R={G:US_GROUPS,D:US_DEFAULT,M:US_MAP,A:US_ALERT_DEFAULT,SUB:US_SUB,SA:US_SELF_ANCHOR};", sb);
const R = sb.__R;
console.log("groups", R.G.length, "default", R.D.length, "map", Object.keys(R.M).length,
  "anchors", Object.keys(R.SA).length, "alerts", R.A.length);
const gs = new Set(R.G.map(x => x.g));
const badG = R.D.filter(x => !gs.has(x.g));
console.log("组引用非法:", badG.length, badG.map(x => x.c + "→" + x.g).join(","));
const seen = {}, dup = [];
R.D.forEach(x => { const k = x.c + "|" + x.g; if (seen[k]) dup.push(k); seen[k] = 1; });
console.log("同组重复:", dup.length, dup.join(","));
const cnt = {}; R.D.forEach(x => { cnt[x.c] = (cnt[x.c] || 0) + 1; });
console.log("跨组复用:", Object.entries(cnt).filter(([k, v]) => v > 1).map(([k, v]) => k + "x" + v).join(" ") || "无");
const codes = new Set(R.D.map(x => x.c));
console.log("MAP 孤儿键:", Object.keys(R.M).filter(k => !codes.has(k)).join(",") || "无");
console.log("MAP 漏映射(非指数/非锚):", R.D.filter(x => x.g !== "idx" && !R.M[x.c] && !R.SA[x.c]).map(x => x.c + " " + x.l).join(" ｜ ") || "无");
console.log("锚不在表内:", Object.keys(R.SA).filter(k => !codes.has(k)).join(",") || "无");
console.log("空映射:", Object.keys(R.M).filter(k => !(R.M[k].items || []).length).join(",") || "无");
console.log("预警标的都在观察表内:", R.A.every(a => codes.has(a.c)) ? "是" : R.A.filter(a => !codes.has(a.c)).map(a => a.c).join(","));
const drug = R.D.filter(x => x.g === "drug");
const subs = [...new Set(drug.map(x => x.sub))];
console.log("医药 n=" + drug.length, "子层:", subs.join(","));
console.log("医药缺 sub:", drug.filter(x => !x.sub).map(x => x.c).join(",") || "无");
const subList = ((R.SUB && R.SUB.sub) || []).filter(x => x.group === "drug").reduce((a, x) => a.concat(x.items || []), []);
const subDef = new Set(subList.map(x => x.s));
console.log("US_SUB 读到:", subList.length, "段");
console.log("sub 未定义:", subs.filter(s => !subDef.has(s)).join(",") || "无");
console.log("sub 空段:", subList.filter(x => !drug.some(d => d.sub === x.s)).map(x => x.s).join(",") || "无");
const sec = ["PANW", "CRWD", "FTNT", "ZS", "S", "OKTA", "CYBR", "CHKP", "TENB", "QLYS"].map(x => "us" + x);
console.log("网安在全表:", sec.filter(x => !codes.has(x)).join(",") || "全在");
console.log("AI 拆分层: 硬件 " + R.D.filter(x => x.g === "aihw").length, "/ 软件 " + R.D.filter(x => x.g === "aisw").length);
console.log("US_MAP 条数:", Object.keys(R.M).reduce((a, k) => a + R.M[k].items.length, 0));
