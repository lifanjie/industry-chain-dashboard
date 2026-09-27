/* 一次性（P2 #19 第 19 步）：
 *   把 `picks_core.js` 里 `if (require.main === module) { … }` 的**内层正文**（812 行，已缩进 2 格）
 *   搬成 `src/core/picks_cli.js` 的 `function main(PC) { … }`。
 *
 *   为什么用「交出宿主」而不是「CLI require 回 picks_core」：后者会在层依赖图里造一个环
 *   （`structure_audit --check` / lint ③ 直接判红），而且拿到的是半成品 exports。
 *
 *   三段自检：
 *     ① 段与拆前探针逐字节相同；
 *     ② 解构名单里的每个符号都必须在 `picks_core` 的 `module.exports` 里；
 *     ③ 词法判据（剥注释/字符串 + 只认值位置）重算一遍自由标识符 —— 除解构名单 + 本文件自己
 *        require 的 3 个（`DATA`/`DIR`/`round1`）之外，不许再有"来路不明"的名字。
 *
 * 用法：node archive/dev-scripts/_p2_19_assemble.js [--write]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const WRITE = process.argv.indexOf("--write") >= 0;

const probe = fs.readFileSync(path.join(ROOT, "src/core/_presplit_probe.js"), "utf8").split(/\r?\n/);
const SEG = [["e1", 380, 1191]];
let bad = 0;
const body = SEG.map(([id, a, b]) => {
  const got = fs.readFileSync(path.join(ROOT, "archive/dev-out/_p2_19", id + ".txt"), "utf8");
  const want = probe.slice(a - 1, b).join("\n") + "\n";
  const ok = got === want;
  if (!ok) bad++;
  console.log((ok ? "✓" : "✗") + " " + id + "  " + a + "-" + b + "（" + (b - a + 1) + " 行）" + (ok ? "" : "  ← 与探针不一致！"));
  return got;
}).join("");

/* 解构名单：由 `_p2_19_prep.js` 的词法判据算出（33 个），这里逐个对着宿主导出核一遍 */
const FROM_PC = ["CFG", "IC_FACTORS", "SCREEN", "backfill", "boardsPlan", "buildCtx", "capPlan", "charCheck",
  "compositeIC", "costPlan", "defsConsistent", "exportData", "factorIC", "listDays", "loadLog", "loadWalkforward",
  "mergeDays", "midPlan", "panelReport", "pickDay", "promotionCheck", "runToday", "saveLog", "saveWalkforward",
  "screenIC", "screenPortfolio", "shortPlan", "stickyPlan", "streaks", "trackMetaOf", "verify", "walkforward", "walkforwardAll"];
const SELF = ["DATA", "DIR", "round1"];

/* ② 宿主导出表 */
const coreText = fs.readFileSync(path.join(ROOT, "src/core/picks_core.js"), "utf8");
const expBlock = coreText.slice(coreText.indexOf("module.exports = {"), coreText.indexOf("};", coreText.indexOf("module.exports = {")) + 2);
const exported = new Set();
[...expBlock.matchAll(/[{,]\s*([A-Za-z_$][\w$]*)\s*(?=[,}])/g)].forEach(m => exported.add(m[1]));
const notExported = FROM_PC.filter(n => !exported.has(n));
console.log("② 解构名单 " + FROM_PC.length + " 个：不在宿主导出里的 " + (notExported.join(", ") || "（无）"));
if (notExported.length) bad++;

/* ③ 词法判据：自由标识符只允许来自 解构名单 / SELF / 局部声明 / 全局 */
const strip = body.replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''")
  .replace(/`(?:\\.|[^`\\])*`/g, "``").replace(/(^|\s)\/\/[^\n]*/g, " ");
const declared = new Set();
[...strip.matchAll(/(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g)].forEach(m => declared.add(m[1]));
[...strip.matchAll(/(?:const|let|var)\s+([^;\n]*)/g)].forEach(m => {
  [...m[1].matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*=/g)].forEach(x => declared.add(x[1]));
  [...m[1].matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?=,|$)/g)].forEach(x => declared.add(x[1]));
});
[...strip.matchAll(/(?:const|let|var)\s*\{([^}]*)\}/g)].forEach(m => m[1].split(",").forEach(p => {
  const n = p.split(":").pop().trim().replace(/[=:].*$/, "").trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n); }));
[...strip.matchAll(/(?:const|let|var)\s*\[([^\]]*)\]/g)].forEach(m => m[1].split(",").forEach(p => {
  const n = p.split(":").pop().trim().replace(/[=:].*$/, "").trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n); }));
[...strip.matchAll(/\(([^()]*)\)\s*(?:=>|\{)/g)].forEach(m => m[1].split(",").forEach(p => {
  const n = p.trim().replace(/[=:].*$/, "").replace(/^\.\.\./, "").trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n); }));
[...strip.matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g)].forEach(m => declared.add(m[1]));
[...strip.matchAll(/catch\s*\(\s*([A-Za-z_$][\w$]*)/g)].forEach(m => declared.add(m[1]));
[...strip.matchAll(/\bfor\s*\(\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)].forEach(m => declared.add(m[1]));
const LOCAL_OK = new Set(["require", "module", "exports", "process", "console", "JSON", "Object", "Array", "Math",
  "String", "Number", "Boolean", "Date", "Map", "Set", "Error", "isFinite", "parseInt", "parseFloat", "NaN",
  "Infinity", "undefined", "null", "true", "false", "structuredClone", "function", "return", "const", "let", "var",
  "if", "else", "for", "while", "typeof", "in", "of", "new", "this", "try", "catch", "finally", "throw", "switch",
  "case", "break", "continue", "delete", "instanceof", "void", "do", "yield", "await", "async", "class", "extends",
  "super", "static", "get", "set", "default", "export", "import", "from", "arguments", "v8"]);
const ok = new Set(FROM_PC.concat(SELF));
const unknown = new Set();
[...strip.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)(?![\w$])(?!\s*:)/gm)].forEach(m => {
  const n = m[2];
  if (ok.has(n) || declared.has(n) || LOCAL_OK.has(n)) return;
  unknown.add(n);
});
console.log("③ 来路不明的自由标识符：" + ([...unknown].sort().join(", ") || "（无）"));
if (unknown.size) bad++;

const HEAD = [
  "/* =============================================================================",
  " * picks_cli.js — **选股链的命令行入口**（P2 第 19 步从 picks_core.js 拆出，812 行正文）",
  " *",
  " * 内容（原样搬运，逐字节未改）：`node picks_core.js --dry|--export|--reexport|--backfill N|--streak|",
  " *   --split|--boards|--short|--mid|--cost|--sticky|--cap|--promote|--char|--screen|--ic|--wf …`",
  " *   的参数解析与全部打印。",
  " *",
  " * ★★ 与其它 21 个模块**不同的交接方式**：CLI 依赖整个宿主，所以由宿主把**自己交出去**",
  " *   （`if (require.main === module) require(\"./picks_cli.js\").main(module.exports)`），",
  " *   而不是 `require(\"./picks_core.js\")` —— 后者会在层依赖图里造一个环（lint ③ 判红），",
  " *   而且拿到的是半成品 exports。",
  " *",
  " * ★ 为什么正文能**逐字节**搬过来：`if (require.main === module) { … }` 里的内层正文本来就缩进 2 格，",
  " *   直接进 `function main(PC) { … }` 不用改一个字符；只有「名字从哪来」变了 ——",
  " *   `_p2_19_prep.js` 的词法判据给出：**33 个**在宿主导出面里（解构即可）、**3 个**不在",
  " *   （`DATA`/`DIR` 是数据根常量、`round1` 是 `picks_stats` 的取整工具）⇒ 那 3 个由本文件自己 require。",
  " *   ⚠ 以后若在 `module.exports` 里删/改一个名字，这条链会在这里**当场 ReferenceError**（不是静默降级）。",
  " * ==========================================================================*/",
  "\"use strict\";",
  "const DATA = require(\"../../data_root.js\").DATA;   /* 数据/台账目录（与 picks_core 同源） */",
  "const DIR = DATA;",
  "const Stats = require(\"./picks_stats.js\");",
  "const round1 = Stats.round1;                        /* CLI 里只有 1 处用它（重叠率百分比） */",
  "",
  "function main(PC) {",
  "  /* 宿主导出面按需解构（33 个；`_p2_19_prep.js` 算出来的，不是手写的） */",
  "  const { " + FROM_PC.join(", ") + " } = PC;",
  ""
].join("\n");

const TAIL = ["", "}", "", "module.exports = { main };", ""].join("\n");

console.log("");
if (bad) { console.log("✗ 有 " + bad + " 项自检没过，拒绝落盘"); process.exit(1); }
const out = HEAD + body + TAIL;
console.log("① picks_cli.js = " + out.split("\n").length + " 行（搬 " + (1191 - 380 + 1) + " 行正文）");
if (!WRITE) { console.log("（dry-run：未写盘。加 --write 执行）"); process.exit(0); }
fs.writeFileSync(path.join(ROOT, "src/core/picks_cli.js"), out, "utf8");
console.log("✓ 已写入 src/core/picks_cli.js");
