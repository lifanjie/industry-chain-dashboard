#!/usr/bin/env node
/* =============================================================================
 * tools/dev/_p3_fix_refs.js — P2b（docs/ deploy/ dist/）的引用点同步
 *
 * 与 `_p2_fix_refs.js` 同一套路：搬迁器只负责"把文件挪走 + 改被搬文件自己的
 * `require`/`__dirname`"，**别人对它的引用**必须逐条同步。本文件就是那份清单的可执行版本：
 *   ① 代码里按路径读这些文件的（测试读 deploy.md / setup.sh / nginx conf、打包器清单）；
 *   ② 工具的**默认参数**（不传参时找哪份 nginx 配置）；
 *   ③ 文档里的命令与交叉引用（`./setup.sh`、`deploy.md`、`nginx-dashboard.conf`、`dashboard-deploy.zip`）。
 *
 * 用法：
 *   node tools/dev/_p3_fix_refs.js          # 试运行（--check 同义，默认不写）
 *   node tools/dev/_p3_fix_refs.js --apply  # 执行（UTF-8 写回；幂等）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* [文件, [[原文, 新文, 最少命中次数], ...]] */
const PLAN = [
  ["test/test_dashboard.js", [
    ['path.join(DIR, "deploy.md")', 'path.join(DIR, "docs", "deploy.md")', 3],
    ['path.join(DIR, "dashboard.service")', 'path.join(DIR, "deploy", "dashboard.service")', 1],
    ['path.join(DIR, "setup.sh")', 'path.join(DIR, "deploy", "setup.sh")', 1],
    ['path.join(DIR, "backup.sh")', 'path.join(DIR, "deploy", "backup.sh")', 1],
    ['path.join(DIR, "nginx-dashboard.conf")', 'path.join(DIR, "deploy", "nginx-dashboard.conf")', 1],
    ['const CONF = ["nginx-dashboard.conf", "nginx-dashboard-subpath.conf"]',
     'const CONF = ["deploy/nginx-dashboard.conf", "deploy/nginx-dashboard-subpath.conf"]', 1],
    ['const docFiles = ["AGENTS.md", "deploy.md", "ai_api.md", "ai_news_agent.md", "README.md"];',
     'const docFiles = ["AGENTS.md", "docs/deploy.md", "docs/ai_api.md", "docs/ai_news_agent.md", "README.md"];', 2]
  ]],
  ["test/test_ai.js", [
    ['path.join(DIR, "deploy.md")', 'path.join(DIR, "docs", "deploy.md")', 1],
    ['path.join(DIR, "ai_api.md")', 'path.join(DIR, "docs", "ai_api.md")', 1]
  ]],
  ["tools/pack_deploy.js", [
    ['"setup.sh", "dashboard.service", "backup.sh",', '"deploy/setup.sh", "deploy/dashboard.service", "deploy/backup.sh",', 1],
    ['"nginx-dashboard.conf", "nginx-dashboard-subpath.conf"', '"deploy/nginx-dashboard.conf", "deploy/nginx-dashboard-subpath.conf"', 1],
    ['const DOCS = ["deploy.md", "ai_api.md",', 'const DOCS = ["docs/deploy.md", "docs/ai_api.md",', 1],
    ['"ai_news_agent.md",', '"docs/ai_news_agent.md",', 1],
    ['"选股逻辑审计_四条_20260925.md"];', '"docs/选股逻辑审计_四条_20260925.md"];', 1],
    ['path.join(DIR, "dashboard-deploy.zip")', 'path.join(DIR, "dist", "dashboard-deploy.zip")', 1],
    ['"部署：见 deploy.md（附录 C 是阿里云 ECS 逐步清单）"', '"部署：见 docs/deploy.md（附录 C 是阿里云 ECS 逐步清单）"', 1],
    ['./setup.sh（systemd 常驻，已带这两个参数）', './deploy/setup.sh（systemd 常驻，已带这两个参数）', 1],
    ['"备份：./backup.sh（cron 示例见脚本头部）"', '"备份：./deploy/backup.sh（cron 示例见脚本头部）"', 1]
  ]],
  ["tools/nginx_guard_test.js", [
    ['fs.readFileSync("nginx-dashboard.conf", "utf8")',
     'fs.readFileSync(path.join(__dirname, "..", "deploy", "nginx-dashboard.conf"), "utf8")', 1]
  ]],
  ["tools/nginx_lint.js", [
    ['const target = rawArgs[0] || "nginx-dashboard.conf";',
     'const target = rawArgs[0] || path.join(__dirname, "..", "deploy", "nginx-dashboard.conf");', 1]
  ]],
  ["tools/nginx_sim_test.js", [
    [': "nginx-dashboard.conf",', ': path.join(__dirname, "..", "deploy", "nginx-dashboard.conf"),', 1],
    ['const CONF = process.argv[2] || "nginx-dashboard.conf";',
     'const CONF = process.argv[2] || path.join(__dirname, "..", "deploy", "nginx-dashboard.conf");', 1]
  ]],
  ["tools/nginx_vercheck.js", [
    ['const files = argv.length ? argv : ["nginx-dashboard.conf"];',
     'const files = argv.length ? argv : [path.join(__dirname, "..", "deploy", "nginx-dashboard.conf")];', 1]
  ]],
  ["tools/nginx_status.js", [
    /* ⚠ 一次替换同时覆盖两行：`const fs = require("fs");` 单独作 from 时，
     *   它的 to（追加一行 require）**仍包含 from** ⇒ 复跑会无限追加、第二次就是 SyntaxError。
     *   凡是"to 包含 from"的替换都必须带上足够的上下文，这是本文件最容易写错的地方。 */
    ['const fs = require("fs");\nconst P = process.argv[2] || "nginx-dashboard.conf";',
     'const fs = require("fs");\nconst path = require("path");\nconst P = process.argv[2] || path.join(__dirname, "..", "deploy", "nginx-dashboard.conf");', 1]
  ]],
  ["tools/dev/_check_eol.js", [
    ['const files = ["setup.sh", "backup.sh", "dashboard.service"];',
     'const files = ["deploy/setup.sh", "deploy/backup.sh", "deploy/dashboard.service"];', 1]
  ]],
  ["tools/dev/_doc_cmds.js", [
    ['const DOCS = ["AGENTS.md", "deploy.md", "ai_api.md", "ai_news_agent.md", "README.md"];',
     'const DOCS = ["AGENTS.md", "docs/deploy.md", "docs/ai_api.md", "docs/ai_news_agent.md", "README.md"];', 1]
  ]],
  /* 运维脚本：搬进 deploy/ 后，"项目根"变成上一级 */
  ["deploy/setup.sh", [
    ['SRC_DIR="$(cd "$(dirname "$0")" && pwd)"', 'SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"', 1],
    ['# 用法：在服务器上 cd 到项目目录后执行  bash setup.sh', '# 用法：在服务器上 cd 到项目目录后执行  bash deploy/setup.sh', 1],
    ['echo "    cp nginx-dashboard.conf /etc/nginx/conf.d/dashboard.conf"',
     'echo "    cp deploy/nginx-dashboard.conf /etc/nginx/conf.d/dashboard.conf"', 1]
  ]],
  ["deploy/backup.sh", [
    ['DIR="$(cd "$(dirname "$0")" && pwd)"', 'DIR="$(cd "$(dirname "$0")/.." && pwd)"', 1],
    ['#   ./backup.sh                     # 备份到 ./backups/，保留最近 14 份', '#   ./deploy/backup.sh              # 备份到 ./backups/，保留最近 14 份', 1],
    ['#   ./backup.sh --keep 30           # 保留 30 份', '#   ./deploy/backup.sh --keep 30    # 保留 30 份', 1],
    ['#   ./backup.sh --dir /mnt/backup   # 备份到别处（建议挂载盘/对象存储）', '#   ./deploy/backup.sh --dir /mnt/backup   # 备份到别处（建议挂载盘/对象存储）', 1],
    ['#   ./backup.sh --no-secrets        # 不含 users.json / positions.json / memo.json', '#   ./deploy/backup.sh --no-secrets        # 不含 users.json / positions.json / memo.json', 1],
    ['#   40 15 * * 1-5 cd /opt/dashboard && ./backup.sh >> /var/log/dsh-backup.log 2>&1', '#   40 15 * * 1-5 cd /opt/dashboard && ./deploy/backup.sh >> /var/log/dsh-backup.log 2>&1', 1]
  ]],
  /* PowerShell：**只动 ASCII**（PS 5.1 把无 BOM 的 .ps1 当 ANSI 读，写中文会毁文件） */
  ["scripts/_verify_zip.ps1", [
    ['$zip = "D:\\dsh\\dashboard-deploy.zip"', '$zip = "D:\\dsh\\dist\\dashboard-deploy.zip"', 1],
    ['"presets.js","us_data.js","setup.sh","dashboard.service","tools/pack_deploy.js","test/test_dashboard.js",',
     '"presets.js","us_data.js","deploy/setup.sh","deploy/dashboard.service","tools/pack_deploy.js","test/test_dashboard.js",', 1],
    ['"test_picks.js","deploy.md","ai_api.md","sectors_data.js","fetch_sectors.js","close_chain.js",',
     '"test/test_picks.js","docs/deploy.md","docs/ai_api.md","sectors_data.js","fetch_sectors.js","close_chain.js",', 1],
    ['$su = Get-Content (Join-Path $tmp "setup.sh") -Raw', '$su = Get-Content (Join-Path $tmp "deploy/setup.sh") -Raw', 1],
    ['$ds = Get-Content (Join-Path $tmp "dashboard.service") -Raw', '$ds = Get-Content (Join-Path $tmp "deploy/dashboard.service") -Raw', 1]
  ]],
  ["scripts/_packinfo.ps1", [
    ['param([string]$Zip = "D:\\dsh\\dashboard-deploy.zip")', 'param([string]$Zip = "D:\\dsh\\dist\\dashboard-deploy.zip")', 1]
  ]]
];

/* ---------- 文档：命令、交叉引用、产物路径 ---------- */
const DOC_MOVE = {
  "deploy.md": "docs/", "ai_api.md": "docs/", "ai_news_agent.md": "docs/", "roadmap.md": "docs/",
  "methodology.md": "docs/", "AI改码效率核查.md": "docs/", "app-plan.md": "docs/",
  "character_window_report.md": "docs/", "dashboard_review.md": "docs/", "performance-audit.md": "docs/",
  "picks_advice.md": "docs/", "picks_audit.md": "docs/", "TEST_REPORT.md": "docs/",
  "中线独立策略设计.md": "docs/", "左侧交易改造方案.md": "docs/", "数据来源与计算规则登记.md": "docs/",
  "资金流口径核查.md": "docs/", "选股逻辑审计_四条_20260925.md": "docs/",
  "今日建仓_20260923_10只.md": "docs/notes/", "周末消息面_下周一建仓分析_20260921.md": "docs/notes/",
  "收盘分析_明日建仓_20260922.md": "docs/notes/", "明日建仓_20260923.md": "docs/notes/",
  "明日建仓_全池精选_20260922.md": "docs/notes/", "明日建仓_美股联动_10只_20260922.md": "docs/notes/"
};
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function fixDocText(text) {
  const before = text;
  text = text.split("./setup.sh").join("./deploy/setup.sh");
  text = text.split("./backup.sh").join("./deploy/backup.sh");
  text = text.split("bash setup.sh").join("bash deploy/setup.sh");
  text = text.replace(/(?<!deploy\/)nginx-dashboard-subpath\.conf/g, "deploy/nginx-dashboard-subpath.conf");
  text = text.replace(/(?<!deploy\/)nginx-dashboard\.conf/g, "deploy/nginx-dashboard.conf");
  text = text.replace(/(?<!dist\/)dashboard-deploy-slim\.zip/g, "dist/dashboard-deploy-slim.zip");
  text = text.replace(/(?<!dist\/)dashboard-deploy\.zip/g, "dist/dashboard-deploy.zip");
  Object.keys(DOC_MOVE).forEach(name => {
    const re = new RegExp("(?<!(?:docs|notes)/)" + esc(name), "g");
    text = text.replace(re, DOC_MOVE[name] + name);
  });
  return { text, changed: text !== before };
}

const DOC_FILES = ["AGENTS.md", "README.md", "README.en.md"];
["docs", "docs/notes"].forEach(dir => {
  const p = path.join(ROOT, dir);
  if (!fs.existsSync(p)) return;
  fs.readdirSync(p).forEach(f => { if (/\.md$/.test(f)) DOC_FILES.push(dir + "/" + f); });
});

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
    if (n < min) {
      if (text.indexOf(to) >= 0) { notes.push("  · 已应用（跳过）：" + from.slice(0, 56)); return; }
      notes.push("  ✗ 命中 " + n + " 次（期望 ≥" + min + "）：" + from.slice(0, 56)); problems++; return;
    }
    text = text.split(from).join(to);
    notes.push("  · " + n + " 处：" + from.slice(0, 56));
  });
  if (notes.length) log.push(file + "\n" + notes.join("\n"));
  if (text !== before) { changed++; if (APPLY) fs.writeFileSync(p, text, "utf8"); }
});

DOC_FILES.forEach(f => {
  const p = path.join(ROOT, f);
  const r = fixDocText(fs.readFileSync(p, "utf8"));
  if (!r.changed) return;
  changed++;
  const n = r.text.split("\n").reduce((acc, l, i) => acc + (l !== fs.readFileSync(p, "utf8").split("\n")[i] ? 1 : 0), 0);
  log.push(f + "\n  · 文档引用改写（" + n + " 行）");
  if (APPLY) fs.writeFileSync(p, r.text, "utf8");
});

console.log("=== P2b 引用点同步" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log(log.join("\n"));
console.log("\n受影响文件 " + changed + " 个；错误 " + problems + " 条");
if (!APPLY) console.log("加 --apply 才会写回。");
process.exit(problems ? 1 : 0);
