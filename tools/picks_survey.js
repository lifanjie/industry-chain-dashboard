#!/usr/bin/env node
"use strict";
/* tools/picks_survey.js —— P2（拆 picks_core.js）的**术前测量**（只读）。
 *
 * 为什么需要它：`src/core/picks_core.js` 6676 行，占全部源码 38%，是最大的维护热点。
 * 拆之前必须先知道"它能按什么缝切开"—— 本工具只回答三个问题，不做任何判断：
 *   ① 顶层声明清单：每个顶层 function/const/let/class 的名字、起止行、行数（大块 = 拆分候选）；
 *   ② 导出面：module.exports 暴露了哪些符号（拆分后调用方不能少一个）；
 *   ③ 外部依赖：文件顶部 require 了谁（拆出的新模块若要 require 回去，会不会成环）。
 *
 * 另附一个 `--data` 模式：打印 data/picks_data.js 的顶层键与**疑似时标字段** —— 用来判断
 * "拆完之后逐字节比对哈希"是否可行（带生成时间的包会每次不同，哈希比对就没意义）。
 *
 * 用法：
 *   node tools/picks_survey.js                 # 打印顶层声明与导出面（按行数降序）
 *   node tools/picks_survey.js --top=40        # 只看最大的 40 块（默认 25）
 *   node tools/picks_survey.js --data          # 数据包结构 + 时标扫描（绝不整文件打印）
 *   node tools/picks_survey.js --json          # 机器可读（供其它脚本消费）
 */
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--top","--json","--data","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/picks_survey.js [--top] [--json] [--data]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");

const args = process.argv.slice(2);
const TOP = Number((args.find(a => a.indexOf("--top=") === 0) || "--top=25").slice(6));
const AS_JSON = args.indexOf("--json") >= 0;

/* ---------- ① 顶层声明 ---------- */
function survey(file) {
  const src = fs.readFileSync(file, "utf8");
  const lines = src.split("\n");
  const decls = [];
  /* 只看行首（允许缩进 0）的声明 —— 函数体内部的嵌套声明不算顶层。 */
  const re = /^(?:async\s+)?(function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\()|class\s+([A-Za-z_$][\w$]*))/;
  let depth = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (depth === 0) {
      const m = l.match(re);
      if (m) {
        const name = m[2] || m[3] || m[4];
        decls.push({ name, line: i + 1, kind: m[1].split(/\s/)[0] });
      }
    }
    /* 用大括号计数近似块深度：够用（源码是标准风格），并在统计里如实说明是近似值。 */
    for (const ch of l) {
      if (ch === "{") depth++;
      else if (ch === "}") depth = Math.max(0, depth - 1);
    }
  }
  for (let i = 0; i < decls.length; i++) {
    decls[i].lines = (i + 1 < decls.length ? decls[i + 1].line : lines.length) - decls[i].line;
  }
  decls.sort((a, b) => b.lines - a.lines);
  const exports = [];
  const ex = src.match(/module\.exports\s*=\s*\{([\s\S]*?)\n\};/);
  if (ex) {
    ex[1].split("\n").forEach(l => {
      const m = l.match(/^\s*([A-Za-z_$][\w$]*)\s*[:,]/);
      if (m) exports.push(m[1]);
    });
  }
  const requires = [];
  lines.forEach((l, i) => {
    const m = l.match(/require\(\s*"([^"]+)"\s*\)/);
    if (m && i < 120) requires.push(m[1]);
  });
  return { file, totalLines: lines.length, decls, exports, requires };
}

/* ---------- ② 数据包结构 + 时标扫描 ---------- */
function surveyData(file) {
  const t = fs.readFileSync(file, "utf8");
  const m = t.match(/module\.exports\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
  let keys = [];
  if (m) {
    const body = m[1];
    let depth = 0, i = 0;
    const re = /(?:^|[,{])\s*([A-Za-z_$][\w$]*)\s*:/g;
    let mm;
    while ((mm = re.exec(body))) keys.push(mm[1]);
    keys = [...new Set(keys)];
  }
  /* 时标类字段：键名或值看起来像时间（ISO / 13 位毫秒 / "2026-09-25"）。 */
  const stampKeys = [...new Set((t.match(/"(ts|time|date|asOf|generatedAt|builtAt|exportedAt|updatedAt|version|count|total)"\s*:/g) || [])
    .map(s => s.replace(/["\s:]/g, "")))];
  const isoHits = (t.match(/20\d\d-\d\d-\d\dT?\d?:?\d?:?\d?/g) || []).length;
  return { file, bytes: t.length, keys, stampKeys, isoLikeValues: isoHits };
}

/* ---------- ③ 输出 ---------- */
if (args.indexOf("--data") >= 0) {
  const d = surveyData(path.join(ROOT, "data", "picks_data.js"));
  if (AS_JSON) { console.log(JSON.stringify(d, null, 2)); process.exit(0); }
  console.log("=== data/picks_data.js ===");
  console.log("字节 " + d.bytes + "；顶层键 " + d.keys.length + "：" + d.keys.join(", "));
  console.log("疑似时标/易变字段（键名命中）：" + (d.stampKeys.join(", ") || "无"));
  console.log("值里像日期/时间的字面量：" + d.isoLikeValues + " 处");
  console.log(d.stampKeys.length || d.isoLikeValues ? "⇒ 逐字节比对**需要先排除**这些字段（或确认它们由数据决定而非当前时刻）" : "⇒ 未见时标，逐字节比对可行");
  process.exit(0);
}

const s = survey(path.join(ROOT, "src", "core", "picks_core.js"));
if (AS_JSON) { console.log(JSON.stringify({ totalLines: s.totalLines, decls: s.decls, exports: s.exports, requires: s.requires }, null, 2)); process.exit(0); }
console.log("=== src/core/picks_core.js：" + s.totalLines + " 行，顶层声明 " + s.decls.length + " 个 ===");
console.log("（行数为「到下一个顶层声明」的近似值 —— 用来找拆分候选，不是精确函数长度）");
console.log("");
console.log("最大 " + Math.min(TOP, s.decls.length) + " 块：");
s.decls.slice(0, TOP).forEach((d, i) => {
  console.log(String(i + 1).padStart(3) + ". " + String(d.lines).padStart(5) + " 行  L" + String(d.line).padStart(5) + "  " + d.kind.padEnd(8) + " " + d.name);
});
console.log("");
console.log("导出面（" + s.exports.length + " 个）：" + s.exports.join(", "));
console.log("");
console.log("顶部 require（前 120 行内，" + s.requires.length + " 处）：" + s.requires.join(", "));
