#!/usr/bin/env node
"use strict";
/* tools/byte_diff.js —— 两个文件的"逐字节差异"定位器 + 归一化哈希（P2 拆 `picks_core.js` 的出口判据）。
 *
 * 为什么不用 git diff / fc：`picks_data.js` 是**单行 21 万字符**的 js，行级 diff 只会说"整行变了"；
 * 需要的是"具体哪几个偏移不同、差的是什么"。
 *
 * 为什么需要 `--mask-time`：实测 `--reexport` 的产物**除生成时间戳外完全确定**——
 * 头部注释与 `meta.gen` 各带一个 `2026-09-25T17:24:26+08:00`，其余 215253 字节逐字节相同。
 * 所以"拆完必须逐字节一致"的正确形式是：**把时间戳归一化后必须逐字节一致**。
 * 本工具把这个判据做成一条命令，避免每次靠人眼看差异片段。
 *
 * 用法：
 *   node tools/byte_diff.js <基线> <现值> [--mask-time] [--context=40] [--max=10]
 *   node tools/byte_diff.js --hash <文件> [--mask-time]          # 只打印（归一化后的）sha256
 * 退出码：0 = 一致；1 = 有差异（差异清单已打印）；2 = 用法错误。
 */
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--mask-time","--hash","--context","--max","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/byte_diff.js [--mask-time] [--hash] [--context] [--max]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const args = process.argv.slice(2);
const MASK = args.indexOf("--mask-time") >= 0;
const HASH_ONLY = args.indexOf("--hash") >= 0;
const CTX = Number((args.find(a => a.indexOf("--context=") === 0) || "--context=40").slice(10));
const MAX = Number((args.find(a => a.indexOf("--max=") === 0) || "--max=10").slice(6));
const files = args.filter(a => a.indexOf("--") !== 0);
const abs = f => path.join(__dirname, "..", f);
const sha = buf => crypto.createHash("sha256").update(buf).digest("hex");

/* 时间戳归一化：ISO 8601（带/不带毫秒、带/不带时区）统一替换成 <TS>。 */
const norm = buf => {
  if (!MASK) return buf;
  return Buffer.from(buf.toString("utf8")
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?/g, "<TS>"), "utf8");
};

if (HASH_ONLY) {
  if (files.length < 1) { console.log("用法：node tools/byte_diff.js --hash <文件> [--mask-time]"); process.exit(2); }
  files.forEach(f => {
    const b = norm(fs.readFileSync(abs(f)));
    console.log((MASK ? "[时间戳已归一化] " : "") + sha(b) + "  " + b.length + "B  " + f);
  });
  process.exit(0);
}

if (files.length < 2) {
  console.log("用法：node tools/byte_diff.js <基线> <现值> [--mask-time] [--context=40] [--max=10]");
  console.log("      node tools/byte_diff.js --hash <文件> [--mask-time]");
  process.exit(2);
}

const a = norm(fs.readFileSync(abs(files[0])));
const b = norm(fs.readFileSync(abs(files[1])));
console.log("基线 " + files[0] + "：" + a.length + "B  sha256 " + sha(a).slice(0, 16) + (MASK ? "（时间戳已归一化）" : ""));
console.log("现值 " + files[1] + "：" + b.length + "B  sha256 " + sha(b).slice(0, 16) + (MASK ? "（时间戳已归一化）" : ""));
if (a.equals(b)) { console.log("✓ " + (MASK ? "归一化后逐字节一致" : "逐字节一致")); process.exit(0); }

/* 剥掉公共前后缀，再在中间找差异片段。 */
let head = 0;
while (head < a.length && head < b.length && a[head] === b[head]) head++;
let tailA = a.length, tailB = b.length;
while (tailA > head && tailB > head && a[tailA - 1] === b[tailB - 1]) { tailA--; tailB--; }
const ctx = (buf, from, to) => JSON.stringify(buf.slice(Math.max(0, from), Math.min(buf.length, to)).toString("utf8"));

const pieces = [];
let i = head, j = head;
while ((i < tailA || j < tailB) && pieces.length < MAX) {
  while (i < tailA && j < tailB && a[i] === b[j]) { i++; j++; }
  const startI = i, startJ = j;
  while (i < tailA && j < tailB && a[i] !== b[j]) { i++; j++; }
  if (i === startI && j === startJ) { i++; j++; }
  pieces.push({ offA: startI, offB: startJ, a: ctx(a, startI - CTX, i + CTX), b: ctx(b, startJ - CTX, j + CTX) });
}
console.log("差异片段 " + pieces.length + "（最多显示 " + MAX + "）：");
pieces.forEach((p, n) => {
  console.log("\n[" + (n + 1) + "] 偏移 基线 " + p.offA + " / 现值 " + p.offB);
  console.log("    基线: …" + p.a + "…");
  console.log("    现值: …" + p.b + "…");
});
console.log("\n⇒ 判定：" + (MASK
  ? "归一化后仍有差异 —— 说明不只是时间戳，需要逐段核对"
  : "若差异片段都含日期/时间字面量，可加 `--mask-time` 复核「是否只差生成时间戳」"));
process.exit(1);
