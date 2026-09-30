#!/usr/bin/env node
"use strict";
/* tools/picks_split_plan.js —— `src/core/picks_core.js` 拆分前的**耦合测量**（只读，不改任何文件）。
 *
 * 为什么需要它：这个文件 6676 行 / 116 个顶层声明，拆的时候真正的问题不是"哪些函数像一组"，
 * 而是"这一组切出去之后，还欠别人什么"。本工具对任意一组声明回答四件事：
 *   ① 内部：这一组自己是谁；
 *   ② **需要注入的顶层函数**（组内引用了、但不在组里）—— 这是拆分的真正成本；
 *   ③ 引用的模块级常量（`const CFG/...`）—— 可以随组导出，或由 picks_core 传参；
 *   ④ 未识别标识符（内建/参数/解构）—— 只做提示，不算依赖。
 * 另外给一份"叶子排行"：按 ② 的个数升序 —— **越靠前的越适合先切**。
 *
 * 用法：
 *   node tools/picks_split_plan.js                       # 叶子排行（默认 top 25）
 *   node tools/picks_split_plan.js --top=40
 *   node tools/picks_split_plan.js --group=evidenceGrade,buildLedger   # 评估一组
 *   node tools/picks_split_plan.js --file=src/core/picks_core.js       # 换文件（默认它）
 */
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--emit-cuts","--from","--lines","--expect","--apply","--group","--top","--file","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/picks_split_plan.js [--emit-cuts] [--from] [--lines] [--expect] [--apply] [--group] [--top] [--file]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const opt = (n, d) => { const e = args.find(a => a.indexOf("--" + n + "=") === 0); if (e) return e.slice(n.length + 3); const i = args.indexOf("--" + n); return i >= 0 && args[i + 1] && args[i + 1].indexOf("--") !== 0 ? args[i + 1] : d; };
const TOP = Number(opt("top", 25));
const GROUP = opt("group", "");
const FILE = opt("file", "src/core/picks_core.js");
const src = fs.readFileSync(path.join(ROOT, FILE), "utf8");
const lines = src.split("\n");

/* ---------- ① 顶层声明（行首、深度 0）+ 结束行 ---------- */
/* 行首（深度 0）的声明：function / class / const|let|var **任意右值**
 * ⚠ 早期版本只认 `const X = function|(`，于是 `const CFG = {…}`、`const MC = require(…)` 这类
 * **对象常量与 require 出来的模块**全被漏掉 —— 结果"引用的模块级常量"永远是 0，切口评估失真。
 * 拆分成本基本都藏在这类常量里，所以这里必须把右值放宽到任意表达式。 */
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
/* 结束行 = 下一个顶层声明之前（近似），用于取"这个声明的文本"。 */
const bodyOf = d => {
  const i = decls.indexOf(d);
  const to = i + 1 < decls.length ? decls[i + 1].line - 1 : lines.length;
  return lines.slice(d.line - 1, to).join("\n");
};
/* 把一段声明的"可搬区间"算出来：起点回溯到**紧贴在它上面的注释块**（注释是这段代码的说明书，
 * 留下会变成孤儿注释），终点取下一个顶层声明之前并去掉尾随空行。 */
function spanOf(d) {
  let start = d.line;                                   // 1-based
  for (let i = d.line - 2; i >= 0; i--) {               // 上一行
    const t = lines[i].trim();
    if (t === "") {
      /* 允许注释块与声明之间空一行；但再往上必须是注释，否则停。 */
      if (i - 1 >= 0 && /^(?:\/\*|\*|\/\/)/.test(lines[i - 1].trim())) { start = i; continue; }
      break;
    }
    if (/^(?:\*\/|\*|\/\/)/.test(t) || t.indexOf("/*") >= 0) { start = i + 1; continue; }
    break;
  }
  const i = decls.indexOf(d);
  let end = (i + 1 < decls.length ? decls[i + 1].line - 1 : lines.length);
  while (end > d.line && lines[end - 1].trim() === "") end--;
  return { start: start, end: end };
}
const byName = new Map(decls.map(d => [d.name, d]));
const fnNames = new Set(decls.filter(d => d.kind === "function").map(d => d.name));
const constNames = new Set(decls.filter(d => d.kind !== "function").map(d => d.name));

/* 声明体内的标识符（去掉字符串/注释，避免把文案里的词当依赖）。 */
function refsOf(text) {
  const clean = text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
  const ids = new Set();
  const r = /(?<![.\w$])([A-Za-z_$][\w$]*)\s*(?![:\w$])/g;
  let m;
  while ((m = r.exec(clean))) ids.add(m[1]);
  return ids;
}
const refsCache = new Map();
const refs = d => { if (!refsCache.has(d.name)) refsCache.set(d.name, refsOf(bodyOf(d))); return refsCache.get(d.name); };

const BUILTIN = new Set(["require", "module", "exports", "process", "console", "JSON", "Math", "Object", "Array", "String", "Number", "Boolean", "Date", "RegExp", "Error", "Map", "Set", "Promise", "Buffer", "isNaN", "isFinite", "parseInt", "parseFloat", "encodeURIComponent", "decodeURIComponent", "setTimeout", "clearTimeout", "structuredClone", "globalThis", "undefined", "null", "true", "false", "this", "new", "typeof", "return", "if", "else", "for", "while", "function", "const", "let", "var", "try", "catch", "finally", "throw", "switch", "case", "break", "continue", "delete", "in", "of", "do", "class", "async", "await", "yield", "instanceof", "void"]);

/* ★ 工具盲点修正（P2 第 7 步实际踩到）：② 只认"**当前**在本文件里的顶层声明"——
 * 早前几步已经拆出去、在本文件里只剩别名（`const round = Stats.round`）的名字它看不见，
 * 于是"搬走以后新模块少 require 一个依赖"不会被它拦下（`charAt` 里的 `round` 就是这么漏的：
 * 静态全绿，要等真数据跑到那一行才 ReferenceError）。
 * 这里把别名也收集起来，在 ③b 里单独报"组内用到的**外部模块函数**"，提示新模块要自己 require。 */
const moduleVars = new Set();
[...src.replace(/\/\*[\s\S]*?\*\//g, " ").matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*require\(["']\.\/([\w.]+)["']\)/g)].forEach(m => moduleVars.add(m[1]));
const aliasOwners = new Map();          /* 别名 → 它来自哪个模块变量 */
[...src.matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/g)].forEach(m => {
  if (moduleVars.has(m[2]) && m[1] === m[3]) aliasOwners.set(m[1], m[2]);
});

function analyze(names) {
  const set = new Set(names);
  const missingFn = new Set(), missingConst = new Set(), unknown = new Set(), extAlias = new Set();
  names.forEach(n => {
    const d = byName.get(n);
    if (!d) { unknown.add("(无此声明) " + n); return; }
    refs(d).forEach(id => {
      if (set.has(id) || BUILTIN.has(id)) return;
      if (fnNames.has(id)) missingFn.add(id);
      else if (constNames.has(id)) missingConst.add(id);
      else if (byName.has(id)) missingConst.add(id);
      else if (aliasOwners.has(id)) extAlias.add(id + "（← " + aliasOwners.get(id) + "）");
    });
  });
  /* 反向：组外的顶层函数里引用了组内的谁（决定"谁要改成 import"）。 */
  const inbound = [];
  decls.forEach(d => {
    if (set.has(d.name)) return;
    const hit = [...refs(d)].filter(x => set.has(x));
    if (hit.length) inbound.push(d.name + " → " + hit.join(","));
  });
  return { missingFn: [...missingFn], missingConst: [...missingConst], unknown: [...unknown], inbound, extAlias: [...extAlias] };
}

if (GROUP) {
  const names = GROUP.split(",").map(s => s.trim()).filter(Boolean);
  const a = analyze(names);
  const total = names.reduce((s, n) => s + (byName.has(n) ? bodyOf(byName.get(n)).split("\n").length : 0), 0);
  if (args.indexOf("--emit-cuts") >= 0) {
    /* 产出可直接执行/复核的 cut_block 命令。★ 按行号**从后往前**排列 —— 先删后面的，
     * 前面的行号才不会被带偏（这是手工拆 6600 行文件最容易踩的坑）。 */
    /* ★ 区间必须用"下一段的**起点**（含它上面那条注释）"来切，否则会把下一段的注释吞进本段
     * （实测：MC 的区间尾巴落进了 evidenceGrade 的注释里，两段重叠）。 */
    const cstartByName = new Map(decls.map(d => [d.name, spanOf(d).start]));
    const jobs = names.map(n => ({ n: n, d: byName.get(n) }))
      .filter(x => x.d)
      .map(x => Object.assign({ name: x.n }, spanOf(x.d)))
      .sort((p, q) => p.start - q.start);
    jobs.forEach(j => {
      const di = decls.indexOf(byName.get(j.name));
      const nextDecl = di + 1 < decls.length ? decls[di + 1] : null;
      let end = j.end;
      if (nextDecl) end = Math.min(end, cstartByName.get(nextDecl.name) - 1);
      while (end > j.start && lines[end - 1].trim() === "") end--;
      j.end = end;
    });
    /* 组内相邻两段之间按"后一段的起点"再夹一次（组内顺序已排好）。 */
    for (let i = 0; i + 1 < jobs.length; i++) jobs[i].end = Math.min(jobs[i].end, jobs[i + 1].start - 1);
    jobs.sort((p, q) => q.start - p.start);              /* 执行顺序：从后往前 */
    console.log("=== " + names.join(" + ") + " 的搬运命令（从后往前执行） ===");
    jobs.forEach(j => {
      console.log("node tools/cut_block.js --from src/core/picks_core.js --lines " + j.start + "-" + j.end +
        " --expect=" + j.name + " --apply      # " + (j.end - j.start + 1) + " 行");
    });
    const cover = jobs.reduce((s, j) => s + (j.end - j.start + 1), 0);
    console.log("合计搬走 " + cover + " 行（" + jobs.length + " 段）");
    /* 重叠检查：段与段之间不能重叠，否则第二刀会切到别的代码。 */
    for (let i = 0; i + 1 < jobs.length; i++) {
      if (jobs[i + 1].end >= jobs[i].start) console.log("⚠ 区间重叠：" + jobs[i + 1].name + " 与 " + jobs[i].name + " —— 需人工确认");
    }
    process.exit(0);
  }
  console.log("=== 评估切分：" + names.join(" + ") + "（约 " + total + " 行） ===");
  console.log("① 组内：" + names.join(", "));
  console.log("② 需要注入/搬走的**顶层函数**（" + a.missingFn.length + "）：" + (a.missingFn.join(", ") || "无"));
  console.log("③ 引用的模块级常量/变量（" + a.missingConst.length + "）：" + (a.missingConst.join(", ") || "无"));
  console.log("③b 引用的**外部模块函数/对象**（" + a.extAlias.length + "，新模块要自己 require）：" + (a.extAlias.join(", ") || "无"));
  console.log("④ 组外引用组内的地方（" + a.inbound.length + "）：" + (a.inbound.join(" ｜ ") || "无"));
  if (a.unknown.length) console.log("⑤ 未识别：" + a.unknown.join(", "));
  console.log("\n读法：② 为空 → 可以直接切（只带 ③ 的常量）；② 有几个 → 要么把它们一起搬，要么由 picks_core 注入。" +
    "\n      ⚠ ③b 那一行**必须逐条落到新模块的 require/注入里**（早期版本没有它，`round` 就这样漏了一轮）。");
  process.exit(0);
}

/* ---------- 叶子排行：只引用 CFG/常量、不引用其它顶层函数的声明优先 ---------- */
const rows = decls.map(d => {
  const fns = [...refs(d)].filter(x => fnNames.has(x) && x !== d.name);
  const consts = [...refs(d)].filter(x => constNames.has(x));
  return { name: d.name, kind: d.kind, line: d.line, lines: bodyOf(d).split("\n").length, fns, consts };
}).sort((a, b) => a.fns.length - b.fns.length || b.lines - a.lines);

console.log("=== " + FILE + "：" + lines.length + " 行 / " + decls.length + " 个顶层声明 ===");
console.log("叶子排行（按「引用的顶层函数个数」升序 = 拆分难度升序）：");
console.log("");
console.log("  #  行数  引用函数  引用常量  声明");
rows.slice(0, TOP).forEach((r, i) => {
  console.log(String(i + 1).padStart(3) + "." + String(r.lines).padStart(6) + String(r.fns.length).padStart(8) + String(r.consts.length).padStart(10) + "  " + r.name +
    (r.fns.length ? "   ← " + r.fns.slice(0, 6).join(",") + (r.fns.length > 6 ? "…" : "") : ""));
});
console.log("\n提示：`--group=a,b,c` 看某一组的真实切口（② 需要注入的顶层函数）。");
