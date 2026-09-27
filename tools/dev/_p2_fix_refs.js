#!/usr/bin/env node
/* =============================================================================
 * tools/dev/_p2_fix_refs.js — P2 搬迁的引用点同步（一次性、幂等、可复跑）
 *
 * 背景：`scripts/organize.js --phase=2` 把 test/tools/tools-dev/scripts 分层，
 *   它能自动改写被搬文件自己的 `require("./x")` 与 `__dirname`，但**改不了别人对它的引用**
 *   （`path.join(DIR, "pack_deploy.js")`、`execFileSync(..., ["nginx_lint.js"])`、文档里的 `node xxx.js`）。
 *   这个脚本就是那份"引用点清单"的可执行版本：逐条替换并核对命中次数（0 次即报错，避免静默漏改）。
 *
 * 用法：
 *   node tools/dev/_p2_fix_refs.js --check   # 只报告每个替换命中几次
 *   node tools/dev/_p2_fix_refs.js --apply   # 执行（UTF-8 写回；重复跑不会二次替换）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* [文件, [[原文, 新文, 最少命中次数], ...]] —— 顺序即执行顺序 */
const PLAN = [
  ["test/test_dashboard.js", [
    ['path.join(DIR, "pack_deploy.js")', 'path.join(DIR, "tools", "pack_deploy.js")', 2],
    ['/"pack_deploy\\.js"/.test(toolsBlock)', '/"tools\\/pack_deploy\\.js"/.test(toolsBlock)', 1],
    ['["nginx_lint.js", ...CONF]', '["tools/nginx_lint.js", ...CONF]', 1],
    ['["nginx_lint.js", "--selftest"]', '["tools/nginx_lint.js", "--selftest"]', 1],
    ['path.join(DIR, "nginx_guard_test.js")', 'path.join(DIR, "tools", "nginx_guard_test.js")', 1],
    ['["nginx_guard_test.js"]', '["tools/nginx_guard_test.js"]', 1],
    ['path.join(DIR, "nginx_sim_test.js")', 'path.join(DIR, "tools", "nginx_sim_test.js")', 1],
    ['["nginx_sim_test.js", CONF[0]]', '["tools/nginx_sim_test.js", CONF[0]]', 1],
    ['["nginx_sim_test.js", "--selftest"]', '["tools/nginx_sim_test.js", "--selftest"]', 1],
    ['path.join(DIR, "nginx_vercheck.js")', 'path.join(DIR, "tools", "nginx_vercheck.js")', 1],
    ['["nginx_vercheck.js", NGXVER, CONF[0]]', '["tools/nginx_vercheck.js", NGXVER, CONF[0]]', 1],
    ['path.join(DIR, "test_render_diff.js")', 'path.join(DIR, "test", "test_render_diff.js")', 1],
    ['path.join(DIR, "test_split_modules.js")', 'path.join(DIR, "test", "test_split_modules.js")', 1],
    ['path.join(DIR, "test_dashboard.js")', 'path.join(DIR, "test", "test_dashboard.js")', 1],
    ["fs.readFileSync('test_dashboard.js','utf8')", "fs.readFileSync('test/test_dashboard.js','utf8')", 1],
    ['node test_render_diff.js "', 'node test/test_render_diff.js "', 1],
    ['node test_split_modules.js "', 'node test/test_split_modules.js "', 1]
  ]],
  ["test/test_picks.js", [
    ['path.join(DIR, "test_dashboard.js")', 'path.join(DIR, "test", "test_dashboard.js")', 1],
    ['path.join(DIR, "test_split_modules.js")', 'path.join(DIR, "test", "test_split_modules.js")', 1],
    ['path.join(DIR, "pack_deploy.js")', 'path.join(DIR, "tools", "pack_deploy.js")', 1],
    ['/"test_picks\\.js"/.test(pack)', '/"test\\/test_picks\\.js"/.test(pack)', 1]
  ]],
  ["test/test_cyq.js", [
    ['path.join(DIR, "test_dashboard.js")', 'path.join(DIR, "test", "test_dashboard.js")', 1],
    ['path.join(DIR, "pack_deploy.js")', 'path.join(DIR, "tools", "pack_deploy.js")', 1]
  ]],
  ["test/test_futures.js", [
    ['path.join(DIR, "test_dashboard.js")', 'path.join(DIR, "test", "test_dashboard.js")', 1],
    ['path.join(DIR, "pack_deploy.js")', 'path.join(DIR, "tools", "pack_deploy.js")', 1]
  ]],
  ["test/test_ai.js", [
    ['path.join(DIR, "pack_deploy.js")', 'path.join(DIR, "tools", "pack_deploy.js")', 1]
  ]],
  ["tools/pack_deploy.js", [
    ['"test_dashboard.js"', '"test/test_dashboard.js"', 1],
    ['"test_picks.js"', '"test/test_picks.js"', 1],
    ['"test_cyq.js"', '"test/test_cyq.js"', 1],
    ['"test_ai.js"', '"test/test_ai.js"', 1],
    ['"test_futures.js"', '"test/test_futures.js"', 1],
    ['"test_render_diff.js"', '"test/test_render_diff.js"', 1],
    ['"test_split_modules.js"', '"test/test_split_modules.js"', 1],
    ['"nginx_lint.js"', '"tools/nginx_lint.js"', 1],
    ['"nginx_guard_test.js"', '"tools/nginx_guard_test.js"', 1],
    ['"nginx_sim_test.js"', '"tools/nginx_sim_test.js"', 1],
    ['"nginx_vercheck.js"', '"tools/nginx_vercheck.js"', 1],
    ['"perf_render.js"', '"tools/perf_render.js"', 1],
    ['"perf_write.js"', '"tools/perf_write.js"', 1],
    ['"frontend_split.js"', '"tools/frontend_split.js"', 1],
    ['"pack_deploy.js"', '"tools/pack_deploy.js"', 1],
    ['if (WITH_TEST) ["_audit_smoke.js", "_audit_crash.js", "_perf_audit.js"]',
     'if (WITH_TEST) ["tools/dev/_audit_smoke.js", "tools/dev/_audit_crash.js", "tools/dev/_perf_audit.js"]', 1],
    ['/require\\("\\.\\/([A-Za-z0-9_.-]+)"\\)/g', '/require\\("\\.\\/([A-Za-z0-9_./-]+)"\\)/g', 1],
    ["node pack_deploy.js", "node tools/pack_deploy.js", 4],
    ["node test_dashboard.js", "node test/test_dashboard.js", 1]
  ]],
  ["tools/dev/_find_unlisted.js", [
    ['path.join(DIR, "pack_deploy.js")', 'path.join(DIR, "tools", "pack_deploy.js")', 1]
  ]],
  /* PowerShell：**只能动 ASCII**（Windows PowerShell 5.1 把无 BOM 的 .ps1 当 ANSI 读，写中文会毁文件） */
  ["scripts/_freshdeploy_check.ps1", [
    ["& node test_dashboard.js --deploy $Port", "& node test/test_dashboard.js --deploy $Port", 1]
  ]],
  ["scripts/_verify_zip.ps1", [
    ['"pack_deploy.js","test_dashboard.js"', '"tools/pack_deploy.js","test/test_dashboard.js"', 1]
  ]],
  ["scripts/_packinfo.ps1", [
    ['"pack_deploy.js"', '"tools/pack_deploy.js"', 1]
  ]]
];

/* 文档里的 `node [--flags] xxx.js` 命令 → 新路径（只改命令，不动正文叙述）。
 * 用**通用正则**而不是逐个名字替换：`node --max-old-space-size=8192 test_picks.js` 这种
 * 带参数的形式漏一个就是一个假文档；`_*` 开发脚本统一按 tools/dev/ 走。 */
const DOC_MAP = {
  "test_dashboard.js": "test/test_dashboard.js",
  "test_picks.js": "test/test_picks.js",
  "test_cyq.js": "test/test_cyq.js",
  "test_futures.js": "test/test_futures.js",
  "test_ai.js": "test/test_ai.js",
  "test_render_diff.js": "test/test_render_diff.js",
  "test_split_modules.js": "test/test_split_modules.js",
  "pack_deploy.js": "tools/pack_deploy.js",
  "frontend_split.js": "tools/frontend_split.js",
  "perf_render.js": "tools/perf_render.js",
  "perf_write.js": "tools/perf_write.js",
  "nginx_lint.js": "tools/nginx_lint.js",
  "nginx_guard_test.js": "tools/nginx_guard_test.js",
  "nginx_sim_test.js": "tools/nginx_sim_test.js",
  "nginx_vercheck.js": "tools/nginx_vercheck.js",
  "nginx_status.js": "tools/nginx_status.js",
  "character_compare.js": "tools/dev/character_compare.js",
  "character_windows.js": "tools/dev/character_windows.js"
};
const DOCS = ["AGENTS.md", "deploy.md", "README.md", "README.en.md", "ai_api.md", "ai_news_agent.md",
  "methodology.md", "picks_advice.md", "picks_audit.md", "数据来源与计算规则登记.md", "资金流口径核查.md",
  "选股逻辑审计_四条_20260925.md", "AI改码效率核查.md", "TEST_REPORT.md", "app-plan.md", "dashboard_review.md",
  "performance-audit.md", "character_window_report.md"];

let problems = 0, changed = 0;
const log = [];

PLAN.forEach(([file, subs]) => {
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) { console.log("✗ 缺文件：" + file); problems++; return; }
  let text = fs.readFileSync(p, "utf8");
  const notes = [];
  subs.forEach(([from, to, min]) => {
    const n = text.split(from).length - 1;
    if (n < min) {
      /* 幂等复跑：本轮已替换过（新串在场）不算错，否则才是"漏改" */
      if (text.indexOf(to) >= 0) { notes.push("  · 已应用（跳过）：" + from.slice(0, 58)); return; }
      notes.push("  ✗ 命中 " + n + " 次（期望 ≥" + min + "）：" + from); problems++; return;
    }
    text = text.split(from).join(to);
    notes.push("  · " + n + " 处：" + from.slice(0, 58));
  });
  if (notes.length) log.push(file + "\n" + notes.join("\n"));
  if (text !== fs.readFileSync(p, "utf8")) { changed++; if (APPLY) fs.writeFileSync(p, text, "utf8"); }
});

/* 文档：`node [--flags] <名>.js` 形式才替换，避免动到正文叙述里的文件名 */
DOCS.forEach(f => {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) return;
  const before = fs.readFileSync(p, "utf8");
  let hits = 0;
  const text = before.replace(/\bnode((?:\s+--?[\w-]+(?:=\S+)?)*)(\s+)([\w-]+\.js)/g, (m, flags, sp, name) => {
    const to = name.charAt(0) === "_" ? "tools/dev/" + name : DOC_MAP[name];
    if (!to) return m;
    hits++;
    return "node" + flags + sp + to;
  });
  if (hits && text !== before) { log.push(f + "\n  · node 命令改写 " + hits + " 处"); changed++; if (APPLY) fs.writeFileSync(p, text, "utf8"); }
});

console.log("=== P2 引用点同步" + (APPLY ? "（执行）" : "（试运行 --check）") + " ===");
console.log(log.join("\n"));
console.log("\n受影响文件 " + changed + " 个；错误 " + problems + " 条");
if (!APPLY) console.log("加 --apply 才会写回。");
process.exit(problems ? 1 : 0);
