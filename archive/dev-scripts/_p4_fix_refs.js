#!/usr/bin/env node
/* =============================================================================
 * tools/dev/_p4_fix_refs.js — P3（前端 → public/ + public/js/）的引用点同步
 *
 * 与 `_p2/_p3_fix_refs.js` 同一套路。P3 的特殊之处：
 *   **URL 空间没变**（`/storage_dashboard.html`、`/ui_core.js`、`/icons/…`），只有磁盘位置变了 ——
 *   所以 HTML 的 40 个 `<script src>`、`sw.js` 的 SHELL 列表、`server.js` 的 `STATIC_ALLOW` 都**不用改**；
 *   要改的是"按磁盘路径读文件"的地方：
 *     · 测试（读 HTML/脚本内容、断言白名单条目都有文件）
 *     · 打包器（FRONTEND 清单、读两个页面抽标签、DIRS=icons）
 *     · 研发工具（frontend_split 的输入/输出）
 *   统一走 `static_paths.js`（与 server.js 同一份 URL→文件 映射），避免"每处各写一遍 public/"。
 *
 * 用法：
 *   node tools/dev/_p4_fix_refs.js          # 试运行
 *   node tools/dev/_p4_fix_refs.js --apply  # 执行（幂等；复跑必须 0 变化）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* 测试文件统一注入的解析器（与 server.js 共用 static_paths.js） */
const INJECT_FROM = 'const DIR = path.resolve(__dirname, "..");';
const INJECT_TO = [
  INJECT_FROM,
  "/* 工程化 P3：前端已分层（public/ 页面与壳、public/js 脚本），但 **URL 名保持扁平** ——",
  " * 统一的 URL→文件 解析在 static_paths.js（server.js 用的是同一份）。 */",
  'const SP = require(path.join(DIR, "static_paths.js"));',
  'const PUB = rel => SP.resolveStatic(rel) || path.join(DIR, rel);'
].join("\n");

/* 需要走 PUB(名) 的前端文件名（页面 / SW / 浏览器脚本）。
 * 注意：只列**在该文件里真的以显式名字出现**的那些 —— 其余是靠 `PUB(f)`/`PUB(x)` 这类变量循环读的，
 * 列进来会命中 0 次而报错（本脚本把"0 命中"当错误，正是为了不静默漏改）。 */
const FE = ["storage_dashboard.html", "mobile.html", "auth.html", "sw.js",
  "ui_core.js", "market_data.js", "chart_view.js", "positions.js", "signals_view.js",
  "render_table.js", "futures_view.js", "picks_view.js", "cyq_view.js"];
const FE_DASH = ["storage_dashboard.html", "mobile.html", "sw.js", "chart_view.js", "signals_view.js"];
const pubSubs = names => names.map(n => ['path.join(DIR, "' + n + '")', 'PUB("' + n + '")', 1]);

const PLAN = [
  ["test/test_dashboard.js",
    [[INJECT_FROM, INJECT_TO, 1],
     ['path.join(DIR, f)', 'PUB(f)', 1],
     ['path.join(DIR, x)', 'PUB(x)', 1],
     ['path.join(DIR, n)', 'PUB(n)', 1],
     /* loadVM()/grab() 这类"按名字读文件"的通用助手：名字可能是数据文件（根）也可能是前端文件，
      * 一律走 PUB —— 解析器会先 public/js、再 public、最后项目根。 */
     ['path.join(DIR, file)', 'PUB(file)', 1],
     ['path.join(DIR, PAGE)', 'PUB(PAGE)', 1]]
      .concat(pubSubs(FE_DASH))
      .concat([
        ["fs.readFileSync('storage_dashboard.html','utf8')", "fs.readFileSync('public/storage_dashboard.html','utf8')", 1],
        ["fs.readFileSync('sw.js','utf8')", "fs.readFileSync('public/sw.js','utf8')", 1],
        /* 内联探针里的脚本清单（也是 CWD 相对路径） */
        ["['ui_core.js','market_data.js','chart_view.js','positions.js','signals_view.js','render_table.js'].forEach(f=>{try{src+=",
         "['public/js/ui_core.js','public/js/market_data.js','public/js/chart_view.js','public/js/positions.js','public/js/signals_view.js','public/js/render_table.js'].forEach(f=>{try{src+=", 1]
      ])],
  ["test/test_picks.js",
    [[INJECT_FROM, INJECT_TO, 1],
     /* 打包器 FRONTEND 现在登记的是 public/js/… —— 断言跟着清单走 */
     ['"picks_view\\.js"/.test(pack)', '"public\\/js\\/picks_view\\.js"/.test(pack)', 1]]
      .concat(pubSubs(["storage_dashboard.html", "mobile.html", "sw.js", "picks_view.js", "render_table.js"]))],
  ["test/test_cyq.js",
    [[INJECT_FROM, INJECT_TO, 1], ['path.join(DIR, file)', 'PUB(file)', 1]]
      .concat(pubSubs(["storage_dashboard.html", "mobile.html", "sw.js", "cyq_view.js", "render_table.js", "chart_view.js"]))],
  ["test/test_futures.js",
    [[INJECT_FROM, INJECT_TO, 1], ['path.join(DIR, file)', 'PUB(file)', 1]]
      .concat(pubSubs(["storage_dashboard.html", "mobile.html", "sw.js", "render_table.js", "futures_view.js"]))],
  ["test/test_ai.js",
    [[INJECT_FROM, INJECT_TO, 1]]
      .concat(pubSubs(["render_table.js", "mobile.html"]))],
  ["test/test_split_modules.js", [
    ['path.join(path.resolve(__dirname, ".."), "storage_dashboard.html")',
     'path.join(path.resolve(__dirname, ".."), "public", "storage_dashboard.html")', 1]
  ]],
  ["tools/pack_deploy.js", [
    ['const DIR = path.resolve(__dirname, "..");',
     'const DIR = path.resolve(__dirname, "..");\nconst SP = require("../static_paths.js");   /* 工程化 P3：URL 名 → 真实文件（public/ | public/js/ | 根） */', 1],
    ['"storage_dashboard.html", "mobile.html", "auth.html",', '"public/storage_dashboard.html", "public/mobile.html", "public/auth.html",', 1],
    ['"manifest.webmanifest", "sw.js",', '"public/manifest.webmanifest", "public/sw.js",', 1],
    ['"ui_core.js", "market_data.js", "chart_view.js", "positions.js", "signals_view.js", "render_table.js",',
     '"public/js/ui_core.js", "public/js/market_data.js", "public/js/chart_view.js", "public/js/positions.js", "public/js/signals_view.js", "public/js/render_table.js",', 1],
    ['"futures_view.js",', '"public/js/futures_view.js",', 1],
    ['"picks_view.js",', '"public/js/picks_view.js",', 1],
    ['"cyq_view.js"', '"public/js/cyq_view.js"', 1],
    ['const DIRS = ["icons"];', 'const DIRS = ["public/icons"];', 1],
    ['const t = fs.readFileSync(path.join(DIR, h), "utf8");', 'const t = fs.readFileSync(SP.resolveStatic(h), "utf8");', 1]
  ]],
  ["tools/frontend_split.js", [
    ['const P = "storage_dashboard.html";', 'const P = "public/storage_dashboard.html";', 1],
    ['"ui_core.js", "market_data.js", "chart_view.js", "positions.js", "signals_view.js", "render_table.js"];',
     '"public/js/ui_core.js", "public/js/market_data.js", "public/js/chart_view.js", "public/js/positions.js", "public/js/signals_view.js", "public/js/render_table.js"];', 1],
    ['  const [out, note, headAnchor, ...rangeStrs] = pos;',
     '  const [out, note, headAnchor, ...rangeStrs] = pos;\n  /* 工程化 P3：只给文件名时默认写进 public/js/（前端脚本的家） */\n  const OUT = out.indexOf("/") >= 0 ? out : "public/js/" + out;', 1],
    ['if (fs.existsSync(out)) { console.error("✗ 目标文件已存在：" + out); process.exit(2); }',
     'if (fs.existsSync(OUT)) { console.error("✗ 目标文件已存在：" + OUT); process.exit(2); }', 1],
    ['"/* ========== 以下内容已拆分到 " + out + " ========== */",',
     '"/* ========== 以下内容已拆分到 " + OUT + " ========== */",', 1],
    ['"/* " + (note || "") + " 修改请去 " + out + "，不要在这里补回（会造成重复定义）。 */"',
     '"/* " + (note || "") + " 修改请去 " + OUT + "，不要在这里补回（会造成重复定义）。 */"', 1],
    ['fs.writeFileSync(out, newJs, "utf8");', 'fs.writeFileSync(OUT, newJs, "utf8");', 1],
    ['console.log("已写入 " + out + " 与 " + P);', 'console.log("已写入 " + OUT + " 与 " + P);', 1]
  ]],
  /* PowerShell：只动 ASCII */
  ["scripts/_verify_zip.ps1", [
    ['"night_core.js","picks_view.js","ai_api.js"', '"night_core.js","public/js/picks_view.js","ai_api.js"', 1]
  ]]
];

/* ---------- 文档：把"按磁盘路径"的引用改成新位置（URL 名不动） ---------- */
const DOC_SUBS = [
  ["./storage_dashboard.html", "./public/storage_dashboard.html"],
  ["`storage_dashboard.html`（桌面）与 `mobile.html`（手机）", "`public/storage_dashboard.html`（桌面）与 `public/mobile.html`（手机）"]
];
const DOCS = ["AGENTS.md", "docs/deploy.md", "docs/工程化改造方案.md", "README.md", "README.en.md"];

let problems = 0, changed = 0;
const log = [];

PLAN.forEach(([file, subs]) => {
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) { console.log("✗ 缺文件：" + file); problems++; return; }
  const before = fs.readFileSync(p, "utf8");
  let text = before;
  const notes = [];
  subs.forEach(([from, to, min]) => {
    const n = text.split(from).length - 1;
    /* ★ 幂等纪律（上一轮踩过、这一轮做成通用规则）：只要**输出已经在场**就当已应用。
     *   因为有些替换的 to 里含 from（"原行 + 追加一行"这种插桩），复跑会无限追加。 */
    if (text.indexOf(to) >= 0) { notes.push("  · 已应用（跳过）：" + from.slice(0, 56)); return; }
    if (n < min) {
      notes.push("  ✗ 命中 " + n + " 次（期望 ≥" + min + "）：" + from.slice(0, 56)); problems++; return;
    }
    text = text.split(from).join(to);
    notes.push("  · " + n + " 处：" + from.slice(0, 56));
  });
  if (notes.length) log.push(file + "\n" + notes.join("\n"));
  if (text !== before) { changed++; if (APPLY) fs.writeFileSync(p, text, "utf8"); }
});

DOCS.forEach(f => {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) return;
  const before = fs.readFileSync(p, "utf8");
  let text = before, hits = 0;
  DOC_SUBS.forEach(([from, to]) => {
    const n = text.split(from).length - 1;
    if (!n) return;
    text = text.split(from).join(to);
    hits += n;
  });
  if (hits && text !== before) { log.push(f + "\n  · 文档路径改写 " + hits + " 处"); changed++; if (APPLY) fs.writeFileSync(p, text, "utf8"); }
});

console.log("=== P3 引用点同步" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log(log.join("\n"));
console.log("\n受影响文件 " + changed + " 个；错误 " + problems + " 条");
if (!APPLY) console.log("加 --apply 才会写回。");
process.exit(problems ? 1 : 0);
