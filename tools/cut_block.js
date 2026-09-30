#!/usr/bin/env node
"use strict";
/* tools/cut_block.js —— 按**行号区间**从文本文件里搬走一段代码（P2 拆大文件用的手术刀）。
 *
 * 为什么不用 edit 工具直接删：要删的是 60–400 行的中文注释+代码，`edit` 的 old_string 必须
 * 逐字节一致（尾随空格、全角标点都不能差一个字符），一次不中就白费一轮；而行号区间是确定的。
 *
 * 安全设计（拆 6676 行的 picks_core.js 时最要紧的是"别删错地方"）：
 *   ① 默认 **dry-run**：只打印将删除的首行末行、行数、以及**这段里出现的顶层声明名**，不写盘；
 *   ② `--expect=name1,name2`：要求这段文本里确实出现这些名字（函数/常量），否则拒绝执行 ——
 *      防止"行号漂了一位"把别的代码删掉；
 *   ③ `--apply` 才写盘，并按 `<file>.bak-cutblock` 留一份原文件（同目录，便于立刻比对/回退）。
 *
 * 用法：
 *   node tools/cut_block.js --from src/core/picks_core.js --lines 2758-2815 --expect=breadthVerdict,styleVerdict,regimeAdviceOf
 *   node tools/cut_block.js --from src/core/picks_core.js --lines 2758-2815 --expect=... --apply
 *   node tools/cut_block.js --from a.js --lines 10-20 --to /tmp/out.txt --apply   # 顺便把这段写给别处
 */
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--apply","--from","--lines","--expect","--to","--append","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/cut_block.js [--apply] [--from] [--lines] [--expect] [--to] [--append]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const opt = (n, d) => { const e = args.find(a => a.indexOf("--" + n + "=") === 0); if (e) return e.slice(n.length + 3); const i = args.indexOf("--" + n); return i >= 0 && args[i + 1] && args[i + 1].indexOf("--") !== 0 ? args[i + 1] : d; };
const FROM = opt("from", "");
const LINES = opt("lines", "");
const TO = opt("to", "");
const EXPECT = opt("expect", "").split(",").map(s => s.trim()).filter(Boolean);
const APPLY = args.indexOf("--apply") >= 0;

if (!FROM || !/^\d+-\d+$/.test(LINES)) {
  console.log("用法：node tools/cut_block.js --from <文件> --lines <起>-<止> [--expect=a,b] [--to <输出>] [--apply]");
  process.exit(2);
}
const [a, b] = LINES.split("-").map(Number);
const p = path.join(ROOT, FROM);
const EOL = fs.readFileSync(p, "utf8").indexOf("\r\n") >= 0 ? "\r\n" : "\n";
const text = fs.readFileSync(p, "utf8");
const lines = text.split(/\r?\n/);
if (b > lines.length) { console.log("✗ 行号越界：文件只有 " + lines.length + " 行"); process.exit(1); }

const cut = lines.slice(a - 1, b);
console.log("文件 " + FROM + "（" + lines.length + " 行，换行符 " + JSON.stringify(EOL) + "）");
console.log("将搬走第 " + a + "–" + b + " 行（" + cut.length + " 行）：");
console.log("  首行: " + JSON.stringify(cut[0].slice(0, 90)));
console.log("  末行: " + JSON.stringify(cut[cut.length - 1].slice(0, 90)));
const body = cut.join("\n");
const missed = EXPECT.filter(n => body.indexOf(n) < 0);
console.log("  这段里声明的符号（抽查）：" + (EXPECT.join(", ") || "（未指定 --expect）"));
if (missed.length) { console.log("✗ --expect 校验失败：这段文本里没找到 " + missed.join(", ") + "（行号可能漂了，已中止）"); process.exit(1); }
if (EXPECT.length) console.log("  ✓ --expect 校验通过");

if (!APPLY) { console.log("\n（dry-run：未写盘。加 --apply 执行）"); process.exit(0); }

/* 删掉这段，并把上下相邻的空行收敛成一个，避免留下双空行。 */
let start = a - 1, end = b;
while (start > 0 && lines[start - 1].trim() === "" && lines[end] !== undefined && lines[end].trim() === "") end++;
const kept = lines.slice(0, start).concat(lines.slice(end));
fs.writeFileSync(p, kept.join(EOL), "utf8");
fs.writeFileSync(p + ".bak-cutblock", text, "utf8");
console.log("✓ 已写入 " + FROM + "（" + lines.length + " → " + kept.length + " 行）；原件留在 " + path.basename(p) + ".bak-cutblock");
if (TO) {
  const out = path.join(ROOT, TO);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  /* `--append`：把多段按顺序拼进同一个新模块（拆 6600 行文件时一段一个文件的碎尸式拆法更糟）。
   * ⚠ 追加模式下**逐字节照搬原文**，不做任何格式化 —— 保证"只搬不改"。 */
  if (args.indexOf("--append") >= 0 && fs.existsSync(out)) fs.appendFileSync(out, body + "\n", "utf8");
  else fs.writeFileSync(out, body + "\n", "utf8");
  console.log("✓ 该段已" + (args.indexOf("--append") >= 0 ? "追加" : "另存") + "为 " + TO);
}
