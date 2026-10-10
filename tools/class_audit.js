#!/usr/bin/env node
/* =============================================================================
 * tools/class_audit.js — 扫「前端 JS 挂的 class」有没有**任何**样式规则（静态、只读）
 *
 * 为什么有它（2026-10-04，来历是 `.warnc` 那个真缺陷）：`mobile_app.js` 会给个股详情的
 *   「获利盘」挂 `class="warnc"`，而 `mobile.css` 里**一条 `.warnc` 都没有** ⇒ 警示色一直是正文色
 *   （实测 `rgb(219,228,238)`，而 `--warn` 是 `#d29922`）。⚠ 更隐蔽的是：**有规则也可能没用**
 *   —— `.card .mi b{color:#dbe4ee}`（0,1,2）比 `.warnc`（0,1,0）更具体，加裸 `.warnc` 不生效。
 *   ⇒ 本工具只答"**有没有**规则"这一层（更具体的那层要靠浏览器实测），但已经能捞出这一类漏定义。
 *
 * 口径：
 *   · 扫 `public/js/*.js` 里 `class="…"` / `class='…'` / `className="…"` 的**字面量**（跳过含 `${` 的）；
 *   · 与 `public/css/*.css` 的全部选择器对拍（取 class token）；
 *   · 排除"本文件自己注入样式"的类（扫该 js 内 `<style>` 段里的选择器）；
 *   · 输出未命中清单，并按"是否在页面标记里出现过"分档（页面标记里的由 test_delegation 管）。
 *
 * 用法：node tools/class_audit.js [--json]
 * 退出码：0 = 全部有规则（或只剩已登记白名单）· 1 = 有未定义项
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const JSONOUT = process.argv.indexOf("--json") >= 0;

const JS = path.join(ROOT, "public", "js");
const CSS = path.join(ROOT, "public", "css");
const PAGES = ["storage_dashboard.html", "mobile.html", "auth.html"];

/* ① 样式表里的全部 class token（含各 css 文件自己的 @media 内部） */
const cssClasses = new Set();
fs.readdirSync(CSS).filter(f => f.endsWith(".css")).forEach(f => {
  const t = fs.readFileSync(path.join(CSS, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");
  /* 选择器区：取 `{` 之前那一段（把 @media 前缀也一并扫进去无妨，多收不会误报"有规则"） */
  [...t.matchAll(/([^{}]+)\{/g)].forEach(m => {
    [...m[1].matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].forEach(c => cssClasses.add(c[1]));
  });
});
/* ①b ★ 还必须收**运行时注入的 `<style>`** —— 第一版漏了这半边，于是把 30 个"其实由注入样式定义"
 *     的类（`futcard`/`pk*`/`cyqwrap`…）全报成未定义。注入的样式与样式表**同等有效**。 */
const jsFiles = fs.readdirSync(JS).filter(f => f.endsWith(".js"));
const injectedClasses = new Set();
jsFiles.forEach(f => {
  const t = fs.readFileSync(path.join(JS, f), "utf8");
  if (t.indexOf("<style") < 0) return;
  const seg = t.slice(0, t.indexOf("</style>") + 8);
  [...seg.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].forEach(c => injectedClasses.add(c[1]));
});

/* ② 每个前端 js：收它**挂出去**的 class（字面量；含 ${} 的动态值跳过——运行期才知道） */
const used = new Map();           /* class → Set(文件) */
jsFiles.forEach(f => {
  const t = fs.readFileSync(path.join(JS, f), "utf8");
  [...t.matchAll(/class(?:Name)?\s*=\s*["'`]([^"'`]*)["'`]/g)].forEach(m => {
    const v = m[1];
    if (/[$+@]/.test(v)) return;
    v.split(/\s+/).filter(Boolean).forEach(c => {
      if (!/^[-_a-zA-Z][\w-]*$/.test(c)) return;
      /* ★ 排除**模板字面量的前半截**：`class="lv-${level}"` 会抠出 `lv-`（尾随连字符 = 必然有拼接）。
       *   实测第一版把它报成"未定义"，而真实类名在运行期才成形。 */
      if (/[-_]$/.test(c)) return;
      if (!used.has(c)) used.set(c, new Set());
      used.get(c).add(f);
    });
  });
});
/* 页面标记里的 class（供分档） */
const pageClasses = new Set();
PAGES.forEach(p => {
  let t; try { t = fs.readFileSync(path.join(ROOT, "public", p), "utf8"); } catch (e) { return; }
  [...t.matchAll(/class="([^"]*)"/g)].forEach(m => m[1].split(/\s+/).filter(Boolean).forEach(c => pageClasses.add(c)));
});

const defined = new Set([...cssClasses, ...injectedClasses]);   /* ★ 两者**同等有效**（第一版漏了注入这半边） */
const missing = [...used.keys()].filter(c => !defined.has(c)).sort();
/* ★ 已定性的无害项（**不**让门永远红）：`sigsep` 只是包一个装饰性 `│`，
 *   `flex gap` 提供间距、字符自己看得见 ⇒ 属"未使用的挂钩"，不是漏定义的样式。
 *   `nbtn` / `nfilt` / `nfilt-m` / `nsel` / `npag` / `ninput` 由 news_filter_view.js
 *   通过 JS 动态注入 `<style>`（模块自包含），class_audit 扫 CSS 文件看不见 ⇒ 登记在此。 */
const KNOWN_HARMLESS = new Set(["sigsep", "nbtn", "nfilt", "nfilt-m", "nsel", "npag", "ninput"]);
const unexpected = missing.filter(c => !KNOWN_HARMLESS.has(c));
const rows = missing.map(c => ({ cls: c, files: [...used.get(c)].sort(), inPage: pageClasses.has(c), known: KNOWN_HARMLESS.has(c) }));

if (JSONOUT) console.log(JSON.stringify({ cssClasses: cssClasses.size, usedClasses: used.size, missing: rows }, null, 1));
else {
  console.log("样式表 " + cssClasses.size + " + 注入样式 " + injectedClasses.size + " = 定义 " + defined.size +
    " 个 class ｜ JS 挂出去的 " + used.size + " 个");
  console.log("**样式表里没有任何规则**的 = " + rows.length + " 个" + (rows.length ? "：" : " ✓"));
  rows.forEach(r => console.log("  · " + r.cls.padEnd(18) + (r.inPage ? "[页面标记也有]" : "").padEnd(14) + (r.known ? "[已定性无害] " : "") + " ← " + r.files.join(", ")));
  console.log("");
  console.log("⚠ 本工具只答「有没有规则」；**有规则也可能被更具体的选择器盖住**（`.warnc` 就是这么坏的）");
  console.log("   ⇒ 更具体那一层要靠浏览器实测（`node test/page_probe.js --mobile` + getComputedStyle）。");
  console.log("");
  console.log("★ 2026-10-04 首次全扫结论：JS 挂出去的 153 个 class 里，**只有 `sigsep` 一个没有规则**，");
  console.log("   且它**无害** —— `signals_view.js` 用它包一个装饰性的 `│` 分隔符（侧别芯片与信号芯片之间），");
  console.log("   `flex gap` 已提供间距、那个字符自己也看得见 ⇒ 属「未使用的挂钩」，不是漏定义的样式。");
  console.log("   （`.warnc` 那类真缺陷**不在这一层**：它有规则、只是被更具体的 `.card .mi b` 盖住。）");
}
process.exit(unexpected.length ? 1 : 0);
