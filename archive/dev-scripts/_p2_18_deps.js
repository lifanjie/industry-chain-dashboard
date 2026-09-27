/* 一次性（P2 #18 第 18 步）：给"总装层"新模块**算出真正要绑定的符号**。
 *
 * 为什么需要它：`picks_split_plan` 的 ③b 会把**注释里提到**的名字也算进来
 * （buildPack 的注释里就写着 backfill()/pickDay/runToday…）⇒ 那一行 79 个里有一批是假的。
 * 本脚本改用同一条词法判据（剥注释 + 剥字符串 + "值位置"），只报真用到的。
 *
 * 用法：node archive/dev-scripts/_p2_18_deps.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(ROOT, "src/core/picks_core.js");

/* ① 从宿主（已切完的 picks_core.js）里取别名表：name → 模块文件 */
const hostRaw = fs.readFileSync(SRC, "utf8");
const hostNoComments = hostRaw.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/[^\n]*/gm, " ");
const modVars = new Map();                      /* Stats → ./picks_stats.js */
[...hostNoComments.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*require\(["'](\.\/[\w.]+)["']\)/g)]
  .forEach(m => modVars.set(m[1], m[2]));
const alias = new Map();                        /* round → { mod: "Stats", file: "./picks_stats.js" } */
[...hostNoComments.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*[,;]/g)]
  .forEach(m => { if (modVars.has(m[2])) alias.set(m[1], { mod: m[2], file: modVars.get(m[2]) }); });
/* 多行别名（`const a = X.a, b = X.b,` 接下一行）也要认：上面那条要求结尾 [,;]，已覆盖绝大多数 */

/* ② 拼出模块体（三段按源码原顺序），剥注释与字符串 */
const body = ["d1", "d2", "d3"]
  .map(id => fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_18", id + ".txt"), "utf8")).join("");
const strip = body.replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''")
  .replace(/`(?:\\.|[^`\\])*`/g, "``").replace(/(^|\s)\/\/[^\n]*/g, " ");
const usedAsValue = n => new RegExp("(^|[^\\w$.])" + n + "(?![\\w$])(?!\\s*:)", "m").test(strip);

/* ③ 需要绑定的宿主别名（去掉四个 memo 包装目标 + CFG：它们走注入） */
const INJECT = new Set(["CFG", "panelReport", "factorIC", "screenPortfolio", "shortPlan"]);
const need = new Map();                         /* mod → [names] */
const injected = [];
alias.forEach((info, name) => {
  if (!usedAsValue(name)) return;
  if (INJECT.has(name)) { injected.push(name); return; }
  if (!need.has(info.mod)) need.set(info.mod, []);
  need.get(info.mod).push(name);
});
/* 模块对象本身（Plans/Boards/MC 那种用法：`Plans.costPlan(...)`） */
modVars.forEach((file, mod) => { if (usedAsValue(mod)) { if (!need.has(mod)) need.set(mod, []); } });

console.log("=== 总装层新模块要绑定的符号（词法判据：剥注释 + 剥字符串 + 值位置）===");
[...need.keys()].sort().forEach(mod => {
  const names = need.get(mod).sort();
  console.log("· " + mod + "（" + modVars.get(mod) + "）：" + (names.length ? names.join(", ") : "（只用到模块对象本身）"));
});
console.log("\n走**注入**的：" + injected.sort().join(", "));

/* ④ 生成 require 片段（写进 archive/dev-out/_p2_18/requires.js，由装配脚本内联） */
const lines = [];
[...need.keys()].sort().forEach(mod => {
  lines.push("const " + mod + " = require(\"" + modVars.get(mod) + "\");");
  const names = need.get(mod).sort();
  if (names.length) {
    const chunks = [];
    let cur = "const ";
    names.forEach((n, i) => {
      const piece = n + " = " + mod + "." + n + (i === names.length - 1 ? ";" : ", ");
      if (cur.length + piece.length > 108 && cur !== "const ") { chunks.push(cur.replace(/\s+$/, "")); cur = "  "; }
      cur += piece;
    });
    chunks.push(cur);
    chunks.forEach(c => lines.push(c));
  }
});
const out = lines.join("\n") + "\n";
fs.writeFileSync(path.join(ROOT, "archive/dev-out/_p2_18/requires.js"), out, "utf8");
console.log("\n=== 生成的 require 片段（" + out.split("\n").filter(Boolean).length + " 行）===");
console.log(out);

/* ⑤ 反查：扫一遍"自由标识符"（不在别名表、不在模块表、不是局部声明、不是内建）
 *    —— 这些才是需要人判断的（TZ / FR / OUT_NAME / fs / path…）。 */
const LOCAL_OK = new Set(["require", "module", "exports", "process", "console", "JSON", "Object", "Array", "Math",
  "String", "Number", "Boolean", "Date", "Map", "Set", "Error", "isFinite", "parseInt", "parseFloat", "NaN",
  "Infinity", "undefined", "null", "true", "false", "structuredClone", "function", "return", "const", "let", "var",
  "if", "else", "for", "while", "typeof", "in", "of", "new", "this", "try", "catch", "finally", "throw", "switch",
  "case", "break", "continue", "delete", "instanceof", "void", "do", "yield", "await", "async", "class", "extends",
  "super", "static", "get", "set", "default", "export", "import", "from", "arguments"]);
const declared = new Set();
[...strip.matchAll(/(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g)].forEach(m => declared.add(m[1]));
[...strip.matchAll(/\(([^()]*)\)\s*(?:=>|\{)/g)].forEach(m => {
  m[1].split(",").forEach(p => { const n = p.trim().replace(/[=:].*$/, "").replace(/^\.\.\./, "").trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n); });
});
[...strip.matchAll(/catch\s*\(\s*([A-Za-z_$][\w$]*)/g)].forEach(m => declared.add(m[1]));
[...strip.matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g)].forEach(m => declared.add(m[1]));
const free = new Set();
[...strip.matchAll(/[A-Za-z_$][\w$]*/g)].forEach(m => {
  const n = m[0];
  if (LOCAL_OK.has(n) || declared.has(n) || alias.has(n) || modVars.has(n)) return;
  if (/^\d/.test(n)) return;
  if (usedAsValue(n)) free.add(n);
});
console.log("=== 自由标识符（要人判断：宿主直连模块 / 常量 / 全局）===");
console.log([...free].sort().join(", ") || "（无）");
