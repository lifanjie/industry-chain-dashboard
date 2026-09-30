#!/usr/bin/env node
"use strict";
/* =============================================================================
 * tools/frontend_register.js — 前端新文件「四处登记」的机械化（P2 #9）
 *
 * 为什么需要它：本仓 URL 空间是**扁平**的（`/event_delegate.js`），磁盘在 `public/js/`，
 * 于是一个新前端脚本要同时出现在四处，少一处就静默降级：
 *   ① 页面的 `<script src="X"></script>`（否则不加载）
 *   ② `public/sw.js` 的 `SHELL` 数组（否则离线壳里没有它）
 *   ③ `server.js` 的 `STATIC_ALLOW`（否则服务端 403 —— 而且只在浏览器里报错）
 *   ④ `tools/pack_deploy.js` 的 `FRONTEND` 清单（否则部署包里根本没有这个文件）
 * `test/test_dashboard.js` 8e 有断言钉住 ①②③（"HTML 引用的脚本都在白名单/壳清单/磁盘上"），
 * ④ 由 `pack_deploy --check` 的前端一致性校验覆盖。本工具把四处一次改完，并**幂等**（已存在就跳过）。
 *
 * ⚠ 只改登记位置，不改业务代码；插在 `--after=<脚本名>` 那一行之后（默认 `ui_core.js`），
 *   因为新脚本通常要在其它视图脚本之前定义好全局入口。
 *
 * 用法：
 *   node tools/frontend_register.js --add=event_delegate.js                     # dry-run
 *   node tools/frontend_register.js --add=event_delegate.js --after=ui_core.js --apply
 *   node tools/frontend_register.js --check                                     # 只校验+报告四处是否一致
 * ==========================================================================*/
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--apply","--no-page","--check","--add","--after","--pages","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/frontend_register.js [--apply] [--no-page] [--check] [--add] [--after] [--pages]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const APPLY = args.indexOf("--apply") >= 0;
const NO_PAGE = args.indexOf("--no-page") >= 0;      /* 页面里的 <script src> 已经在了（例如内联块外链化）→ 只登记后三处 */
const CHECK = args.indexOf("--check") >= 0;
const ADD = (args.find(a => a.indexOf("--add=") === 0) || "").slice(6);
const AFTER = (args.find(a => a.indexOf("--after=") === 0) || "--after=ui_core.js").slice(8);
const PAGES = ((args.find(a => a.indexOf("--pages=") === 0) || "--pages=public/storage_dashboard.html,public/mobile.html").slice(8)).split(",");
const SW = "public/sw.js";
const SERVER = "server.js";
const PACK = "tools/pack_deploy.js";

const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");
const write = (rel, s) => fs.writeFileSync(path.join(ROOT, rel), s, "utf8");
const edits = [];
const notes = [];

/* ---------- ① 页面 script 标签 ---------- */
function pageEdit(rel) {
  const src = read(rel);
  if (src.indexOf('src="' + ADD + '"') >= 0) { notes.push("① " + rel + "：已登记"); return null; }
  const re = new RegExp('(<script src="' + AFTER.replace(/\./g, "\\.") + '"><\\/script>)');
  if (re.test(src)) return { rel: rel, from: re, to: '$1\n<script src="' + ADD + '"></script>' };
  /* 锚点不在这个页面里（各页脚本清单本来就不同）：退化成"插在第一个 <script src> 之后" ——
   * 委托层必须比业务脚本先定义，所以插在最前面是安全的一侧。 */
  const first = src.match(/<script src="[^"]+"><\/script>/);
  if (!first) { notes.push("① " + rel + "：页面里没有任何 <script src>，需人工处理"); return null; }
  notes.push("① " + rel + "：锚点 " + AFTER + " 不在本页，改为插在第一个 <script src> 之后（" + first[0].slice(0, 40) + "…）");
  return { rel: rel, from: first[0], to: first[0] + '\n<script src="' + ADD + '"></script>' };
}

/* ---------- ② SW 壳缓存 ---------- */
function swEdit() {
  const src = read(SW);
  if (src.indexOf('"./' + ADD + '"') >= 0) { notes.push("② " + SW + "：已登记"); return null; }
  const re = new RegExp('("(?:\\.\\/)?' + AFTER.replace(/\./g, "\\.") + '",?)');
  if (!re.test(src)) { notes.push("② " + SW + "：SHELL 里找不到 " + AFTER); return null; }
  return { rel: SW, from: re, to: '$1 "./' + ADD + '",' };
}

/* ---------- ③ 服务端白名单 ---------- */
function allowEdit() {
  const src = read(SERVER);
  if (src.indexOf('"' + ADD + '"') >= 0) { notes.push("③ " + SERVER + "：STATIC_ALLOW 已登记"); return null; }
  const re = new RegExp('("' + AFTER.replace(/\./g, "\\.") + '",?)');
  if (!re.test(src)) { notes.push("③ " + SERVER + "：STATIC_ALLOW 里找不到 " + AFTER); return null; }
  return { rel: SERVER, from: re, to: '$1 "' + ADD + '",' };
}

/* ---------- ④ 打包清单（FRONTEND 登记的是**磁盘路径**，不是 URL 名） ---------- */
function packEdit() {
  const src = read(PACK);
  if (src.indexOf('public/js/' + ADD + '"') >= 0 || src.indexOf('"' + ADD + '"') >= 0) { notes.push("④ " + PACK + "：FRONTEND 已登记"); return null; }
  const re = new RegExp('("public/js/' + AFTER.replace(/\./g, "\\.") + '",?)');
  if (!re.test(src)) { notes.push("④ " + PACK + "：FRONTEND 里找不到 public/js/" + AFTER); return null; }
  return { rel: PACK, from: re, to: '$1 "public/js/' + ADD + '",' };
}

if (!CHECK) {
  if (!ADD) { console.log("用法：node tools/frontend_register.js --add=<文件名.js> [--after=<已有脚本>] [--apply]"); process.exit(2); }
  PAGES.forEach(p => { if (NO_PAGE) { notes.push("① " + p.trim() + "：跳过页面登记（--no-page）"); return; } const e = pageEdit(p.trim()); if (e) edits.push(e); });
  [swEdit(), allowEdit(), packEdit()].forEach(e => { if (e) edits.push(e); });
  edits.forEach(e => {
    console.log("· " + e.rel + "：插入 " + ADD);
    if (APPLY) write(e.rel, read(e.rel).replace(e.from, e.to));
  });
  notes.forEach(n => console.log("· " + n));
  console.log("");
  console.log(edits.length ? (APPLY ? "✓ 已登记 " + edits.length + " 处" : "（dry-run）将登记 " + edits.length + " 处，加 --apply 执行") : "✓ 四处登记都已在位");
}

/* ---------- 校验（与 test_dashboard 8e 同一套判据） ---------- */
if (CHECK || APPLY) {
  /* 磁盘位置必须用 `static_paths.js` 解析 —— URL 空间是扁平的，`alerts_core.js` 其实在 `src/core/`、
   * `quality.js` 在 `data/`。直接按 `public/js/<名>` 找会把一堆"明明存在"的脚本判成缺失。 */
  const SP = require(path.join(ROOT, "static_paths.js"));
  const onDiskAny = n => fs.existsSync(path.join(ROOT, "public", "js", n)) || !!SP.resolveStatic(n);
  const sw = read(SW);
  const shell = [...((sw.match(/const SHELL = \[([\s\S]*?)\];/) || [])[1] || "").matchAll(/"\.\/([^"]+)"/g)].map(m => m[1]);
  const allow = [...((read(SERVER).match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "").matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const front = (read(PACK).match(/const FRONTEND = \[([\s\S]*?)\];/) || [])[1] || "";
  let bad = 0;
  PAGES.forEach(p => {
    const tags = [...read(p.trim()).matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
    tags.forEach(n => {
      if (!onDiskAny(n)) { console.log("  ✗ " + p + " → " + n + " 磁盘上不存在"); bad++; }
      if (allow.indexOf(n) < 0) { console.log("  ✗ " + n + " 不在 STATIC_ALLOW"); bad++; }
      if (shell.indexOf(n) < 0) { console.log("  ✗ " + n + " 不在 SW SHELL"); bad++; }
    });
  });
  if (ADD && front.indexOf('"public/js/' + ADD + '"') < 0 && front.indexOf('"' + ADD + '"') < 0) { console.log("  ✗ " + ADD + " 不在 pack_deploy FRONTEND"); bad++; }
  console.log(bad ? "✗ 四处登记不一致：" + bad + " 处" : "✓ 四处登记一致（页面 / SW 壳 / 白名单 / 打包清单）");
  if (bad) process.exit(1);
}
