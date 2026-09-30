#!/usr/bin/env node
"use strict";
/* =============================================================================
 * tools/frontend_survey.js — 前端拆分的**术前测量**（P2 #9，只读）
 *
 * 要动的东西有两件：① 2384 行的 `public/storage_dashboard.html` 继续拆；
 * ② **207 处内联 `on*`** 改成事件委托（清完才能把 CSP 从 Report-Only 收紧为强制）。
 * 拆之前必须先量清楚：哪些事件类型、各指向哪个函数、哪些函数被内联调用最多
 * （一个函数被 30 处内联调用 ⇒ 委托层要一次收口）。
 *
 * 输出（`--write` 时同时写 docs/前端拆分术前测量.md）：
 *   ① 每页规模：总行数 / 内联 `<script>` 行数 / 内联 `style` 行数
 *   ② 内联事件统计：按事件类型、按处理函数名（= 委托层的收口点）
 *   ③ HTML 结构缝：顶层区块（`<section>` / 大 `<div id=…>`）的行号与大小 —— 找拆分切口
 *   ④ 现有委托基础设施：页面里已有哪些 document 级监听（新代码要跟它们并存，不能重复处理）
 *
 * 用法：node tools/frontend_survey.js [--write] [--top=25]
 * ==========================================================================*/
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--write","--top","--browser","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/frontend_survey.js [--write] [--top] [--browser]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const WRITE = args.indexOf("--write") >= 0;
const TOP = Number((args.find(a => a.indexOf("--top=") === 0) || "--top=25").slice(6));
const PAGES = ["public/storage_dashboard.html", "public/mobile.html", "public/auth.html"];

const out = [];
const say = s => { out.push(s); console.log(s); };

say("# 前端拆分术前测量（`node tools/frontend_survey.js --write` 生成，勿手改）");
say("");
say("> 目的：P2 #9 要「继续拆 `storage_dashboard.html`」+「207 处内联 `on*` 改事件委托」+「CSP 从 Report-Only 收紧」。");
say("> 这三件事的**顺序不能反**：先量清收口点（哪些函数被内联调用、各多少处），再写委托层，最后才动 CSP。");
say("");

let totalInline = 0;
const allHandlers = {};
const allByEvent = {};
const pageRows = [];

for (const rel of PAGES) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) continue;
  const html = fs.readFileSync(p, "utf8");
  const lines = html.split("\n");

  /* ① 规模 */
  const inlineScript = (html.match(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/g) || []);
  const scriptLines = inlineScript.reduce((s, b) => s + b.split("\n").length, 0);
  const inlineStyle = (html.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []);
  const styleLines = inlineStyle.reduce((s, b) => s + b.split("\n").length, 0);
  const srcTags = (html.match(/<script[^>]*\bsrc=/g) || []).length;

  /* ② 内联事件：`on<event>="...函数名(...)"` */
  const byEvent = {}, byHandler = {};
  const re = /\son([a-z]+)\s*=\s*(["'])([\s\S]*?)\2/g;
  let m;
  while ((m = re.exec(html))) {
    const ev = m[1], body = m[3];
    byEvent[ev] = (byEvent[ev] || 0) + 1;
    const fn = body.match(/([A-Za-z_$][\w$]*)\s*\(/);
    const name = fn ? fn[1] : "(内联表达式/无函数)";
    byHandler[name] = (byHandler[name] || 0) + 1;
    totalInline++;
    allHandlers[name] = (allHandlers[name] || 0) + 1;
    allByEvent[ev] = (allByEvent[ev] || 0) + 1;
  }

  /* ③ 顶层区块（拆分候选缝）：`<section id=…>` 与一级 `<div id=…>` */
  const blocks = [];
  lines.forEach((l, i) => {
    const mm = l.match(/^<(section|div|main|aside|nav)\b[^>]*\bid=["']([\w-]+)["']/);
    if (mm) blocks.push({ tag: mm[1], id: mm[2], line: i + 1 });
  });
  blocks.forEach((b, i) => { b.lines = (i + 1 < blocks.length ? blocks[i + 1].line : lines.length) - b.line; });

  /* ④ 已有委托基础设施 */
  const delegates = (html.match(/document\.(?:addEventListener|on)[^\n]{0,80}/g) || []).length;

  pageRows.push({ rel: rel, lines: lines.length, scriptLines: scriptLines, styleLines: styleLines, srcTags: srcTags,
    inline: Object.values(byHandler).reduce((a, b) => a + b, 0), delegates: delegates, blocks: blocks, byEvent: byEvent, byHandler: byHandler });

  console.log("· " + rel + "：" + lines.length + " 行（内联 script " + scriptLines + " 行、style " + styleLines +
    " 行、外链 <script src> " + srcTags + " 个、内联事件 " + pageRows[pageRows.length - 1].inline + " 处、document 级监听 " + delegates + "）");
}

say("## 一、规模");
say("");
say("| 页面 | 总行数 | 内联 `<script>` 行 | 内联 `<style>` 行 | 外链 `<script src>` | 内联 `on*` | document 级监听 |");
say("|---|---:|---:|---:|---:|---:|---:|");
pageRows.forEach(r => say("| `" + r.rel + "` | " + r.lines + " | " + r.scriptLines + " | " + r.styleLines + " | " + r.srcTags + " | " + r.inline + " | " + r.delegates + " |"));
say("");
say("**内联 `on*` 合计 " + totalInline + " 处** —— 这个数字不清零，CSP 就不能从 `Report-Only` 收紧为强制。");
say("");

say("## 二、内联事件按类型");
say("");
say("| 事件 | 处数 | 委托层要监听的事件 |");
say("|---|---:|---|");
Object.entries(allByEvent).sort((a, b) => b[1] - a[1]).forEach(([ev, n]) => {
  const delegate = ["click", "change", "input", "submit", "keydown", "keyup", "focus", "blur", "scroll"].indexOf(ev) >= 0;
  say("| `on" + ev + "` | " + n + " | " + (delegate ? "✅ 可在 document 上委托" : "⚠ 需单独处理（不可冒泡/需捕获）") + " |");
});
say("");

say("## 三、收口点：内联调用最多的处理函数（Top " + TOP + "）");
say("");
say("一个函数被内联调用 N 处 ⇒ 委托层只要收口这一个入口，就能一次性替掉 N 个属性。");
say("");
say("| 处理函数 | 内联调用处数 |");
say("|---|---:|");
Object.entries(allHandlers).sort((a, b) => b[1] - a[1]).slice(0, TOP).forEach(([fn, n]) => say("| `" + fn + "` | " + n + " |"));
say("");

say("## 四、各页面的顶层区块（拆分切口候选）");
say("");
pageRows.forEach(r => {
  const big = r.blocks.filter(b => b.lines >= 40).slice(0, 12);
  say("### `" + r.rel + "`");
  say("");
  if (!big.length) { say("（没有 ≥40 行的顶层区块）"); say(""); return; }
  say("| 起始行 | 行数 | 区块 |");
  say("|---:|---:|---|");
  big.forEach(b => say("| " + b.line + " | " + b.lines + " | `<" + b.tag + " id=\"" + b.id + "\">` |"));
  say("");
});

say("## 五、下一步（按这个顺序做，别跳）");
say("");
say("1. **先写委托层**（`public/js/event_delegate.js`：一个 document 级 click/change/input 分发器，用 `data-act` 找处理函数），");
say("   与页面里已有的 document 监听并存 —— 新老机制同时可用，才能一处一处搬、每搬一处跑一次套件。");
say("2. **按第三节的收口点逐个搬**：搬一个函数、删掉它的内联属性、跑 `node test/test_dashboard.js`");
say("   （它检查「无缺失 DOM id」「无重复函数定义」「三个页面脚本语法」）+ `test_futures.js --browser`（真实渲染）。");
say("3. **最后才动 CSP**：`lint.js` 第⑤条的计数归零后再从 `Report-Only` 改强制，");
say("   并把 `storage_dashboard.html` 里剩余的内联 `<script>` 也搬成外链（CSP 强制的另一个前置条件）。");
say("");

if (WRITE) {
  fs.writeFileSync(path.join(ROOT, "docs", "前端拆分术前测量.md"), out.join("\n") + "\n", "utf8");
  console.log("\n→ docs/前端拆分术前测量.md");
}
