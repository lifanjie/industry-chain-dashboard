/* 一次性（P2 第 19 步的**前置调查**）：CLI 段要搬成 `picks_cli.js` 时，
 *   它的每一处自由标识符从哪儿来？（宿主 `module.exports` / 直连模块 / 全局）
 *
 * 结论决定第 19 步的形态：`if (require.main === module) { … }` 里的**内层正文已缩进 2 格**，
 * 可以逐字节搬进 `function main(PC) { … }`，只在开头补一句解构
 * `const { … } = PC;` —— 于是又是"只搬不改"。
 *
 * 用法：node archive/dev-scripts/_p2_19_prep.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(ROOT, "src/core/picks_core.js");
const text = fs.readFileSync(SRC, "utf8");
const lines = text.split(/\r?\n/);

/* ① 找 CLI 块 */
const start = lines.findIndex(l => /^if \(require\.main === module\) \{$/.test(l));
if (start < 0) { console.log("✗ 找不到 CLI 块"); process.exit(1); }
let depth = 0, end = -1;
for (let i = start; i < lines.length; i++) {
  for (const ch of lines[i]) { if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === 0) { end = i; break; } } }
  if (end >= 0) break;
}
console.log("CLI 块：第 " + (start + 1) + "–" + (end + 1) + " 行（" + (end - start + 1) + " 行）");
const body = lines.slice(start + 1, end).join("\n");
console.log("内层正文 " + body.split("\n").length + " 行（缩进 2 格 ⇒ 可直接进 function main(PC) { … }）");

/* ② 宿主的导出名 */
const expStart = lines.findIndex(l => /^module\.exports = \{/.test(l));
let expEnd = expStart, d2 = 0;
for (let i = expStart; i < lines.length; i++) {
  for (const ch of lines[i]) { if (ch === "{") d2++; else if (ch === "}") { d2--; if (d2 === 0) { expEnd = i; break; } } }
  if (d2 === 0 && i > expStart) break;
}
const expText = lines.slice(expStart, expEnd + 1).join(" ");
const exported = new Set();
[...expText.matchAll(/[{,]\s*([A-Za-z_$][\w$]*)\s*(?=[,}])/g)].forEach(m => exported.add(m[1]));
console.log("宿主导出名 " + exported.size + " 个");

/* ③ 词法判据（剥注释/字符串）后取"值位置"的标识符 */
const strip = body.replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''")
  .replace(/`(?:\\.|[^`\\])*`/g, "``").replace(/(^|\s)\/\/[^\n]*/g, " ");
const declared = new Set();
[...strip.matchAll(/(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g)].forEach(m => declared.add(m[1]));
/* ⚠ 声明**列表**要整行取再按逗号切：第一版 `(?:const|let|var)\s+([^;=\n]+)=` 只拿到第一个等号左边的
 *   `a1`，于是 `const a1 = f(), a2 = g()` 里的 `a2`（还有 `let hit = 0, tot = 0` 的 `tot`）被报成
 *   "宿主未导出"的假违例。 */
[...strip.matchAll(/(?:const|let|var)\s+([^;\n]*)/g)].forEach(m => {
  const rest = m[1];
  [...rest.matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*=/g)].forEach(x => declared.add(x[1]));
  [...rest.matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?=,|$)/g)].forEach(x => declared.add(x[1]));
});
/* ⚠ 解构声明（`const { H, h1 } = …` / `const [a2, dupN] = …`）第一版没抓 ⇒ 报了一串假"未导出"
 *   （H/h0/h1/h2/a2/dupN/mMid/metaT/tot）。这里把花括号/方括号里的名字全收进来（含重命名 `a: b` 取 b）。 */
[...strip.matchAll(/(?:const|let|var)\s*\{([^}]*)\}/g)].forEach(m => {
  m[1].split(",").forEach(p => {
    const n = p.split(":").pop().trim().replace(/[=:].*$/, "").replace(/^\.\.\./, "").trim();
    if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n);
  });
});
[...strip.matchAll(/(?:const|let|var)\s*\[([^\]]*)\]/g)].forEach(m => {
  m[1].split(",").forEach(p => {
    const n = p.split(":").pop().trim().replace(/[=:].*$/, "").replace(/^\.\.\./, "").trim();
    if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n);
  });
});
[...strip.matchAll(/\bfor\s*\((?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)].forEach(m => declared.add(m[1]));
[...strip.matchAll(/\(([^()]*)\)\s*(?:=>|\{)/g)].forEach(m => {
  m[1].split(",").forEach(p => { const n = p.trim().replace(/[=:].*$/, "").replace(/^\.\.\./, "").trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n); });
});
[...strip.matchAll(/catch\s*\(\s*([A-Za-z_$][\w$]*)/g)].forEach(m => declared.add(m[1]));
[...strip.matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g)].forEach(m => declared.add(m[1]));
const LOCAL_OK = new Set(["require", "module", "exports", "process", "console", "JSON", "Object", "Array", "Math",
  "String", "Number", "Boolean", "Date", "Map", "Set", "Error", "isFinite", "parseInt", "parseFloat", "NaN",
  "Infinity", "undefined", "null", "true", "false", "structuredClone", "function", "return", "const", "let", "var",
  "if", "else", "for", "while", "typeof", "in", "of", "new", "this", "try", "catch", "finally", "throw", "switch",
  "case", "break", "continue", "delete", "instanceof", "void", "do", "yield", "await", "async", "class", "extends",
  "super", "static", "get", "set", "default", "export", "import", "from", "arguments", "argv", "args", "v8"]);
const free = new Map();                       /* name → 出现次数 */
/* ⚠ 必须排掉**成员访问**（`x.length` / `arr.map` 里的 `length`/`map` 不是自由标识符）
 * 与**对象键位置**（`{ exit: … }`）—— 第一版没排，自由标识符表被 `padStart/length/map/forEach` 淹了。 */
[...strip.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)(?![\w$])(?!\s*:)/gm)].forEach(m => {
  const n = m[2];
  if (LOCAL_OK.has(n) || declared.has(n)) return;
  free.set(n, (free.get(n) || 0) + 1);
});

const fromPC = [...free.keys()].filter(n => exported.has(n)).sort();
const missing = [...free.keys()].filter(n => !exported.has(n)).sort();
console.log("\n=== ① 从 PC 解构即可（宿主已导出）===");
console.log("共 " + fromPC.length + " 个：" + fromPC.join(", "));
console.log("\n=== ② 宿主**没有**导出（要补进 exports，或单独传进来）===");
console.log(missing.length ? missing.map(n => n + "(" + free.get(n) + "次)").join(", ") : "（无）");
console.log("\n=== ③ 出现次数最多的 25 个自由标识符（排序看依赖面）===");
console.log([...free.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([n, c]) => n + "×" + c).join(", "));
