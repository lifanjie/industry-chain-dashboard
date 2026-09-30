#!/usr/bin/env node
"use strict";
/* =============================================================================
 * tools/extract_inline_script.js — 把页面里的**内联 `<script>`** 搬成外链文件（P2 #9 / CSP 前置）
 *
 * 为什么必须做：CSP 里的 `script-src 'unsafe-inline'` 只管两件事 —— 内联 `on*` 属性 与 **内联 `<script>` 块**。
 * 前者已经用事件委托搬掉大部分（`tools/inline_events_to_delegation.js`），后者是**整块 1800+ 行**
 * （`storage_dashboard.html` 1819 行、`mobile.html` 1581 行），不清零就永远收紧不了 CSP。
 *
 * 做法（保守）：**原地替换**成 `<script src="X"></script>` —— 位置、顺序、阻塞语义都不变
 * （页面里的内联块往往夹在数据脚本之间：桌面页第一块在数据文件**之前**定义 `LS`/`ukey`/权限，
 * 第二块在全部外链**之后**；搬走时不能顺手挪位置）。
 *
 * 用法：
 *   node tools/extract_inline_script.js --page=public/storage_dashboard.html --index=2 --name=dashboard_app.js   # dry-run
 *   node tools/extract_inline_script.js --page=public/storage_dashboard.html --index=2 --name=dashboard_app.js --apply
 *   node tools/extract_inline_script.js --page=x.html --list      # 只列内联块（编号/行数）
 * `--index` 从 1 开始，与 `--list` 的编号一致。
 * ==========================================================================*/
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--apply","--page","--index","--name","--list","--add","--no-page","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/extract_inline_script.js [--apply] [--page] [--index] [--name] [--list] [--add] [--no-page]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const opt = (n, d) => { const e = args.find(a => a.indexOf("--" + n + "=") === 0); if (e) return e.slice(n.length + 3); const i = args.indexOf("--" + n); return i >= 0 && args[i + 1] && args[i + 1].indexOf("--") !== 0 ? args[i + 1] : d; };
const APPLY = args.indexOf("--apply") >= 0;
const PAGE = opt("page", "");
const NAME = opt("name", "");
const INDEX = Number(opt("index", "0"));

if (!PAGE) { console.log("用法：node tools/extract_inline_script.js --page=<页面> [--index=N --name=X.js] [--list] [--apply]"); process.exit(2); }
const pagePath = path.join(ROOT, PAGE);
const src = fs.readFileSync(pagePath, "utf8");
const RE = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g;
const blocks = [];
let m;
while ((m = RE.exec(src))) blocks.push({ start: m.index, end: m.index + m[0].length, attrs: m[1], body: m[2], line: src.slice(0, m.index).split("\n").length });

if (args.indexOf("--list") >= 0) {
  console.log(PAGE + "：内联块 " + blocks.length + " 个");
  blocks.forEach((b, i) => console.log("  #" + (i + 1) + "  起始行 " + b.line + "  " + b.body.split("\n").length + " 行  开标签 <script" + b.attrs + ">"));
  process.exit(0);
}
if (!INDEX || !NAME) { console.log("需要 --index=<第几块> 与 --name=<输出的 js 文件名>（先 --list 看编号）"); process.exit(2); }
const b = blocks[INDEX - 1];
if (!b) { console.log("✗ 没有第 " + INDEX + " 个内联块（共 " + blocks.length + " 个）"); process.exit(1); }

/* 内容原样落盘；只去掉块首尾各自多余的空行（避免文件从一堆空白开始）。 */
const body = b.body.replace(/^\s*\n/, "").replace(/\s+$/, "") + "\n";
const outDisk = path.join(ROOT, "public", "js", NAME);
console.log(PAGE + " 的第 " + INDEX + " 块：起始行 " + b.line + "，" + b.body.split("\n").length + " 行");
console.log("  → public/js/" + NAME + "（" + body.split("\n").length + " 行）");
console.log("  → 页面里替换成 <script src=\"" + NAME + "\"></script>（位置不变）");
if (!APPLY) { console.log("\n（dry-run：未写盘。加 --apply 执行，然后用 tools/frontend_register.js 补 SW/白名单/打包清单）"); process.exit(0); }

if (fs.existsSync(outDisk)) { console.log("✗ public/js/" + NAME + " 已存在，拒绝覆盖（换个名字或先删）"); process.exit(1); }
fs.writeFileSync(outDisk, body, "utf8");
const replaced = src.slice(0, b.start) + '<script src="' + NAME + '"></script>' + src.slice(b.end);
fs.writeFileSync(pagePath, replaced, "utf8");
console.log("✓ 已写出 public/js/" + NAME + "，并原地替换页面引用");
console.log("  下一步：node tools/frontend_register.js --add=" + NAME + " --no-page --apply（登记 SW 壳/白名单/打包清单）");
