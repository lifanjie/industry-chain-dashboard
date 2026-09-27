/* 一次性（P2 第 11 步的切口普查）：把 `picks_core.js` 的顶层声明按**体积**列出来，
 * 并对每个声明列出它引用的其它顶层名字，**区分三种形态**：
 *   [fn]    仍是本文件里的 `function` 声明（真函数）
 *   [alias] 已是别名（`const X = Mod.Y`）—— 拆走的模块自己持有，新模块直接 require 那个模块即可
 *   [const] 普通模块级常量（要随组搬走或注入）
 *
 * 为什么要另写一个：`picks_split_plan` 的 ② 只认 `function` 声明，**别名一律算进 ③** ——
 * 拆到第 10 步之后，core 里绝大多数调用点已经是别名，光看 ② 会严重低估"这组到底欠什么"。
 *
 * 用法：node archive/dev-scripts/_p2_11_survey.js [--min=15]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const FILE = "src/core/picks_core.js";
const MIN = Number((process.argv.find(a => a.indexOf("--min=") === 0) || "--min=12").slice(6));
const lines = fs.readFileSync(path.join(ROOT, FILE), "utf8").split("\n");

const re = /^(?:async\s+)?(function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=|class\s+([A-Za-z_$][\w$]*))/;
const decls = [];
let depth = 0;
for (let i = 0; i < lines.length; i++) {
  if (depth === 0) {
    const m = lines[i].match(re);
    if (m) decls.push({ name: m[2] || m[3] || m[4], line: i + 1, kind: (m[1] || "").split(/\s/)[0] });
  }
  for (const ch of lines[i]) { if (ch === "{") depth++; else if (ch === "}") depth = Math.max(0, depth - 1); }
}
const bodyOf = d => {
  const i = decls.indexOf(d);
  const to = i + 1 < decls.length ? decls[i + 1].line - 1 : lines.length;
  return lines.slice(d.line - 1, to).join("\n");
};
const byName = new Map(decls.map(d => [d.name, d]));
const modVars = new Set();
[...fs.readFileSync(path.join(ROOT, FILE), "utf8").replace(/\/\*[\s\S]*?\*\//g, " ").matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*require\(["']\.\/([\w.]+)["']\)/g)].forEach(m => modVars.add(m[1]));
const aliasOwner = new Map();
[...fs.readFileSync(path.join(ROOT, FILE), "utf8").matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.[A-Za-z_$][\w$]*/g)].forEach(m => {
  if (modVars.has(m[2]) && m[1] === m[1]) aliasOwner.set(m[1], m[2]);
});

const BUILTIN = new Set(["require", "module", "exports", "process", "console", "JSON", "Math", "Object", "Array", "String", "Number", "Boolean", "Date", "RegExp", "Error", "Map", "Set", "Promise", "Buffer", "isNaN", "isFinite", "parseInt", "parseFloat", "encodeURIComponent", "decodeURIComponent", "setTimeout", "clearTimeout", "structuredClone", "globalThis", "undefined", "null", "true", "false", "this", "new", "typeof", "return", "if", "else", "for", "while", "function", "const", "let", "var", "try", "catch", "finally", "throw", "switch", "case", "break", "continue", "delete", "in", "of", "do", "class", "async", "await", "yield", "instanceof", "void"]);
const clean = t => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
  .replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/`(?:[^`\\]|\\.)*`/g, "``");
const refsOf = t => { const ids = new Set(); const r = /(?<![.\w$])([A-Za-z_$][\w$]*)\s*(?![:\w$])/g; let m; while ((m = r.exec(t))) ids.add(m[1]); return ids; };

const rows = decls.map(d => {
  const ids = [...refsOf(clean(bodyOf(d)))].filter(x => x !== d.name && !BUILTIN.has(x) && byName.has(x));
  const tag = x => byName.get(x).kind === "function" ? "fn:" + x : (aliasOwner.has(x) ? "alias:" + x + "←" + aliasOwner.get(x) : "const:" + x);
  return { name: d.name, kind: d.kind, line: d.line, size: bodyOf(d).split("\n").length, refs: ids.map(tag) };
}).sort((a, b) => b.size - a.size);

console.log("=== " + FILE + " 顶层声明普查（≥" + MIN + " 行，按体积降序）===");
console.log("（refs 里 fn=仍是本文件的真函数；alias=已拆出的模块符号；const=模块级常量）\n");
rows.filter(r => r.size >= MIN).forEach(r => {
  const fns = r.refs.filter(x => x.startsWith("fn:"));
  const als = r.refs.filter(x => x.startsWith("alias:"));
  const cs = r.refs.filter(x => x.startsWith("const:"));
  console.log(r.size.toString().padStart(5) + "  " + r.name + "  @" + r.line + "  [" + r.kind + "]");
  console.log("         fn(" + fns.length + ")=" + (fns.map(x => x.slice(3)).join(",") || "-"));
  console.log("         alias(" + als.length + ")=" + (als.map(x => x.slice(6)).join(",") || "-"));
  console.log("         const(" + cs.length + ")=" + (cs.map(x => x.slice(6)).join(",") || "-"));
});
