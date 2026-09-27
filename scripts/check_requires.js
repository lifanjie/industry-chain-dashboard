#!/usr/bin/env node
/* =============================================================================
 * scripts/check_requires.js — 静态 require 路径完整性检查（工程化）
 *
 * 为什么需要它：
 *   本仓的模块大量用 `require("./x.js")` 与 `path.join(DIR, "x.js")`。目录分层时，
 *   只要有一处相对路径没跟着改，就是**运行时才炸 / 或被 try/catch 吞掉变成静默降级**。
 *   测试套件只能覆盖它跑到的那几条链，覆盖不到 61 个开发期脚本。
 *   这个检查把"所有静态 require 是否指得到文件"变成一条可复跑的判据。
 *
 * 判据：只查**字面量相对路径** `require("./x")` / `require("../x")`（含 .js/.json/目录）。
 *   `require(path.join(DIR, "x.js"))` 这类动态拼接不在静态检查范围内（由测试套件覆盖）。
 *
 * 用法：
 *   node scripts/check_requires.js            # 全仓检查，有不存在的路径则 exit 1
 *   node scripts/check_requires.js --list     # 顺便列出所有被检查的文件数
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const LIST = args.indexOf("--list") >= 0;

const SKIP_DIRS = new Set([".git", "node_modules", "backups", "history_quarantine", "dist", "archive"]);
const MAX_SCAN = 2 * 1024 * 1024;
const RE = /require\(\s*["'](\.\.?\/[^"'\n]+)["']\s*\)/g;

const files = [];
const walk = dir => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name)); continue; }
    if (!/\.(js|mjs|cjs)$/.test(e.name)) continue;
    const p = path.join(dir, e.name);
    let st; try { st = fs.statSync(p); } catch (err) { continue; }
    if (st.size > MAX_SCAN) continue;
    files.push(p);
  }
};
walk(ROOT);

const bad = [];
let checked = 0;
files.forEach(p => {
  const rel = path.relative(ROOT, p).replace(/\\/g, "/");
  const text = fs.readFileSync(p, "utf8");
  const lines = text.split(/\r?\n/);
  RE.lastIndex = 0;
  let m;
  while ((m = RE.exec(text))) {
    const target = m[1];
    if (target.indexOf("*") >= 0) continue;
    const line = text.slice(0, m.index).split("\n").length;
    /* 注释里的示例（`* require("./x") 的模块清单`）不是真代码，跳过 —— 否则工具自己先误报 */
    const lineText = lines[line - 1] || "";
    if (/^\s*(\*|\/\/|\/\*)/.test(lineText)) continue;
    /* ★ 字符串字面量里的 require 也不是真代码（搬迁/同步脚本会把 require 写进替换模板字符串，
     *   实测 `_p4_fix_refs.js` 就被自己的检查器报了假阳性）。判据：`require` 之前引号数为奇数 ⇒ 在串内。 */
    const prefix = text.slice(0, m.index).split("\n").pop() || "";
    const quotes = (prefix.match(/(^|[^\\])["']/g) || []).length;
    if (quotes % 2 === 1) continue;
    const abs = path.resolve(path.dirname(p), target);
    checked++;
    if (fs.existsSync(abs)) continue;
    if (fs.existsSync(abs + ".js") || fs.existsSync(abs + ".json")) continue;
    if (fs.existsSync(path.join(abs, "index.js"))) continue;
    bad.push({ file: rel, line: line, target: target });
  }
});

console.log("=== require 路径完整性 ===");
console.log("扫描 " + files.length + " 个 .js 文件，检查 " + checked + " 处静态相对 require");
if (LIST) files.map(f => path.relative(ROOT, f).replace(/\\/g, "/")).sort().forEach(f => console.log("  · " + f));
if (!bad.length) {
  console.log("✓ 全部指向真实存在的文件");
  process.exit(0);
}
console.log("✗ " + bad.length + " 处指向不存在的路径：");
const byFile = new Map();
bad.forEach(b => { if (!byFile.has(b.file)) byFile.set(b.file, []); byFile.get(b.file).push(b); });
[...byFile.keys()].sort().forEach(f => {
  console.log("  " + f);
  byFile.get(f).forEach(b => console.log("     :" + b.line + "  " + b.target));
});
process.exit(1);
