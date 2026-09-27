/* 一次性（P2 #8 第 8 步）：方案族切分前的**依赖清点**（每个函数到底用了哪些顶层符号/常量）。
 * 用法：node archive/dev-scripts/_p2_facts_plans.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const src = fs.readFileSync(path.join(ROOT, "src", "core", "picks_core.js"), "utf8");
const lines = src.split("\n");

const decls = [];
lines.forEach((l, i) => {
  const m = l.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
  if (m) decls.push({ name: m[1] || m[2], line: i + 1 });
});
const span = n => {
  const i = decls.findIndex(d => d.name === n);
  return { s: decls[i].line, e: (i + 1 < decls.length ? decls[i + 1].line : lines.length + 1) - 1 };
};
const strip = t => t
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
  .replace(/"(?:\\.|[^"\\])*"/g, '""')
  .replace(/'(?:\\.|[^'\\])*'/g, "''")
  .replace(/`(?:\\.|[^`\\])*`/g, "``");

const GROUP = ["costPlan", "capPlan", "stickyPlan", "shortHoldGate"];
const topFns = decls.filter(d => /^(async )?function/.test(lines[d.line - 1])).map(d => d.name);
const topConsts = decls.filter(d => !topFns.includes(d.name)).map(d => d.name);
const JS = new Set(["if", "for", "while", "switch", "catch", "function", "return", "typeof", "new", "Math", "Object",
  "Array", "JSON", "String", "Number", "Boolean", "parseFloat", "parseInt", "isFinite", "isNaN", "Date", "Map", "Set"]);

console.log("=== 组内每个函数引用的顶层函数 / 常量 ===");
const fnNeed = new Set(), constNeed = new Set();
GROUP.forEach(n => {
  const sp = span(n);
  const body = strip(lines.slice(sp.s - 1, sp.e).join("\n"));
  const ids = new Set([...body.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)(?![\w$])/g)].map(m => m[1]));
  const fns = [...ids].filter(x => topFns.includes(x) && !GROUP.includes(x) && !JS.has(x));
  const cs = [...ids].filter(x => topConsts.includes(x) && x !== "CFG");
  fns.forEach(x => fnNeed.add(x)); cs.forEach(x => constNeed.add(x));
  console.log("  " + n.padEnd(14) + (sp.e - sp.s + 1) + " 行  →  函数: " + (fns.join(", ") || "无") + "   常量: " + (cs.join(", ") || "无"));
});
console.log("\n=== 组内合计需要注入的顶层函数（②） ===");
console.log("  " + [...fnNeed].join(", "));
console.log("=== 组内引用的模块级常量（③ + CFG） ===");
console.log("  CFG, " + [...constNeed].join(", "));
console.log("\n=== 组外谁引用了组内（④，靠同名别名不动调用点） ===");
decls.forEach(d => {
  if (GROUP.includes(d.name)) return;
  const body = strip(lines.slice(d.line - 1, span(d.name).e).join("\n"));
  const hit = GROUP.filter(g => new RegExp("(?<![.\\w$])" + g + "\\s*\\(").test(body));
  if (hit.length) console.log("  " + d.name + " → " + hit.join(","));
});
console.log("\n=== memo 接线位置（panelReport 需要重注入） ===");
lines.forEach((l, i) => { if (/memoWrap\("panelReport"/.test(l)) console.log("  行 " + (i + 1) + ": " + l.trim()); });
