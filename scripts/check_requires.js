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
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--list","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/check_requires.js [--list]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const LIST = args.indexOf("--list") >= 0;

const SKIP_DIRS = new Set([".git", "node_modules", "backups", "history_quarantine", "dist", "archive"]);
const MAX_SCAN = 2 * 1024 * 1024;
const RE = /require\(\s*["'](\.\.?\/[^"'\n]+)["']\s*\)/g;

const files = [];
/* ★ N191：**生成物不是路径漂移** —— 指向"清单里登记过、本机还没生成"的当日数据（实测：
 *   `test/test_picks.js` 要 `../data/daily_bars.js`）此前会被判红 ⇒ 全新 clone / 收盘链没跑过的机器上
 *   这条结构性检查直接失败（`test_constraints.js` 拿它当判据 ⇒ 整个门禁在那台机器上跑不起来）。
 *   清单的**唯一真相源** = `tools/pack_deploy.js` 的数据三表（N183 定的同一条纪律，别再手抄一份）。
 *   ⚠ 只放行 `data/` 下的条目 ⇒ `src/*` 那几条（DATA 表里也有）仍然**严格**判"文件必须存在"。 */
const GEN = new Set((() => {
  try {
    const P = require(path.join(ROOT, "tools", "pack_deploy.js"));
    return [].concat(P.DATA || [], P.RUNTIME_OPTIONAL || [], P.BACKEND_DATA || [])
      .map(x => String(x).replace(/\\/g, "/")).filter(x => x.indexOf("data/") === 0);
  } catch (e) { return []; }
})());
const genMissing = [];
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
    /* ★ N191：登记过的当日数据（还没生成）⇒ 只记一笔，不算违例 */
    const relAbs = path.relative(ROOT, abs).replace(/\\/g, "/");
    if (GEN.has(relAbs)) { genMissing.push({ file: rel, line: line, target: target }); continue; }
    bad.push({ file: rel, line: line, target: target });
  }
});

console.log("=== require 路径完整性 ===");
console.log("扫描 " + files.length + " 个 .js 文件，检查 " + checked + " 处静态相对 require");
if (LIST) files.map(f => path.relative(ROOT, f).replace(/\\/g, "/")).sort().forEach(f => console.log("  · " + f));
if (genMissing.length) {
  console.log("· " + genMissing.length + " 处指向**当日生成物**（`pack_deploy` 清单里登记过、本机还没生成）—— 不是路径漂移：");
  genMissing.forEach(g => console.log("    " + g.file + ":" + g.line + "  " + g.target +
    "（生成后再跑本检查即为 0；数据清单见 tools/pack_deploy.js）"));
}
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
