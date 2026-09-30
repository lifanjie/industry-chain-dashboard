#!/usr/bin/env node
/* =============================================================================
 * scripts/repo_inventory.js — 仓库清单与分类（工程化 P0）
 *
 * 为什么需要它：
 *   根目录一度堆了 290+ 个平铺文件（源码/前端/生成数据/抓取原料/备份/一次性脚本混在一起），
 *   "哪里该放什么"只存在于人的记忆里，任何搬迁都靠感觉。这个工具把分类**变成可复跑的证据**：
 *   ① 分类真值优先取 pack_deploy.js 的清单（BACKEND/FRONTEND/DATA/... 是打包与部署的唯一真值）；
 *   ② 命名规则兜底（_* 开发脚本、*_data.js 生成物、归档原料……）；
 *   ③ 兜不住的进"待裁决"清单 —— 不猜。
 *
 * 用法：
 *   node scripts/repo_inventory.js                # 打印汇总 + 写 docs/仓库清单.md
 *   node scripts/repo_inventory.js --stdout       # 只打印，不落盘
 *   node scripts/repo_inventory.js --json x.json  # 额外输出机器可读清单
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const argOf = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
/* ★ N292：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**重写清单之前**停住。
 *   它默认就把受版本控制的 `docs/仓库清单.md` **整个重写**（只有 `--stdout` 不写）⇒ 旧形状下敲错一个字母会静默改一份跟踪中的文档。 */
const KNOWN = ["--stdout", "--json", "--help", "-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/repo_inventory.js [--stdout] [--json F]"); if (_g.exit !== null) process.exit(_g.exit);

/* ---------- ① 读 pack_deploy.js 的清单（唯一真值来源） ---------- */
/* 工程化 P2：打包器已移到 tools/，这里按新位置读（旧位置兜底，便于回滚后仍可用） */
const PACK_PATH = (function () {
  for (const p of [path.join(ROOT, "tools", "pack_deploy.js"), path.join(ROOT, "pack_deploy.js")]) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("找不到 pack_deploy.js（tools/ 或根目录）");
})();
const PACK_SRC = fs.readFileSync(PACK_PATH, "utf8");
/* 数组里夹着中文行注释，注释里可能有 ASCII 引号（如 只有"池内相对"超额）→ 必须先剥注释 */
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
function packList(name) {
  const m = PACK_SRC.match(new RegExp("const " + name + " = \\[([\\s\\S]*?)\\];"));
  if (!m) return [];
  return [...stripComments(m[1]).matchAll(/"([^"]+)"/g)].map(x => x[1]);
}
const LISTS = {
  BACKEND: packList("BACKEND"),
  FRONTEND: packList("FRONTEND"),
  DOCS: packList("DOCS"),
  TOOLS: packList("TOOLS"),
  DATA: packList("DATA"),
  RUNTIME_OPTIONAL: packList("RUNTIME_OPTIONAL"),
  BACKEND_DATA: packList("BACKEND_DATA"),
  DIRS: packList("DIRS"),
  NEVER: packList("NEVER")
};
const inList = (n, k) => LISTS[k].indexOf(n) >= 0;

/* ---------- ② 分类规则（顺序即优先级） ---------- */
/* to = 目标结构里的位置（见 docs/工程化改造方案.md 的目标树） */
const RULES = [
  /* ---- 工程化收尾后的**实际布局**（P0–P5 完成后根目录只剩这些）---- */
  { cat: "入口", to: "（根目录）", note: "部署契约：systemd / setup.sh / 文档都按 node server.js 启动",
    test: n => n === "server.js" },
  { cat: "根常量", to: "（根目录）", note: "ROOT/DATA 与 URL→文件 映射：src 内外都引用它们",
    test: n => /^(data_root|static_paths)\.js$/.test(n) },
  { cat: "开发期残留", to: "archive/dev-out/", note: "一次性脚本的输入/输出（已 gitignore）；可随时归档或删除",
    test: n => /^_.*\.(json|txt|log)$/.test(n) },
  /* ---- 以下规则对应"目录分层"的目标位置：新文件按它落位，不是现状 ---- */
  { cat: "仓库配置", to: "（根目录）", note: "git/项目元数据 + 工作区约定/入口文档 —— 标准工程结构里它们就该在根",
    test: n => /^(\.gitignore|\.gitattributes|\.editorconfig|\.nvmrc|package\.json|package-lock\.json|\.npmrc|AGENTS\.md|README\.md|README\.[a-z]{2}\.md)$/.test(n) },
  { cat: "归档·抓取原料", to: "archive/research/", note: "人工参考的网页/财报原文，无代码引用",
    test: n => /\.(html|txt)$/.test(n) && /^(art_|jk|sina_hist_|sina_pl_|zhk_ss|jsst_|qt\.txt$|rf_|ls_)/.test(n) },
  { cat: "归档·开发期产物", to: "archive/dev-out/", note: "一次性研究脚本的输出与日志，可重生成",
    test: n => /^_.*\.(txt|log)$/.test(n) || /\.log$/.test(n) },
  { cat: "备份副本", to: "backups/", note: "迁移/写回前的副本，不是源码",
    test: n => /\.(bak|mem_base|pre400)$/.test(n) || /\.bak-\d+$/.test(n) },
  { cat: "构建产物", to: "dist/", note: "pack_deploy.js 生成，可重打",
    test: n => /\.zip$/.test(n) || /\.sha256$/.test(n) },
  { cat: "私密/运行态", to: "data/", note: "pack_deploy.NEVER：服务器各自生成，绝不进包",
    test: n => inList(n, "NEVER") },
  { cat: "私密/运行态", to: "data/", note: "抓取失败清单（运行期产物，同样不进包）",
    test: n => /_fail\.txt$/.test(n) },
  { cat: "数据·生成物", to: "data/", note: "收盘链/抓取器产出，pack_deploy 清单",
    test: n => inList(n, "DATA") || inList(n, "RUNTIME_OPTIONAL") || inList(n, "BACKEND_DATA") },
  { cat: "源码·服务端入口", to: "src/server/", note: "HTTP/静态/代理/收盘链编排（部署入口）",
    test: n => n === "server.js" },
  { cat: "源码·服务端支撑", to: "src/server/", note: "鉴权/告警/推送/快照/AI 接口/nginx 状态",
    test: n => inList(n, "BACKEND") && /^(auth_core|alerts_server|push_core|snapshot_core|ai_api|ai_export)\.js$/.test(n) },
  { cat: "源码·计算核心", to: "src/core/", note: "纯算法内核（CLI/服务端/浏览器/测试四用）",
    test: n => inList(n, "BACKEND") && /(_core\.js|^leftside_watch\.js$|^snapshot\.js$)/.test(n) },
  { cat: "源码·抓取生成", to: "src/fetch/", note: "外部数据抓取与本地递推生成器",
    test: n => inList(n, "BACKEND") && /(_fetch\.js|^character\.js$)/.test(n) },
  { cat: "源码·共享库", to: "src/lib/", note: "跨层工具（新鲜读取/时区）",
    test: n => /^(fresh_require\.js|tz\.js)$/.test(n) },
  { cat: "源码·服务端支撑", to: "src/server/", note: "BACKEND 里剩余的运行模块",
    test: n => inList(n, "BACKEND") },
  { cat: "前端·页面", to: "public/", note: "三个 HTML 页面（桌面/手机/登录）",
    test: n => /^(storage_dashboard|mobile|auth)\.html$/.test(n) },
  { cat: "前端·脚本", to: "public/js/", note: "浏览器端模块（与 HTML 的 <script src> 同序）",
    test: n => inList(n, "FRONTEND") && /\.js$/.test(n) },
  { cat: "前端·静态资源", to: "public/", note: "PWA 清单/Service Worker/图标",
    test: n => inList(n, "FRONTEND") || n === "favicon.ico" },
  { cat: "运维·脚本", to: "scripts/", note: "Windows 侧抓取/部署辅助脚本",
    test: n => /\.ps1$/.test(n) },
  { cat: "运维·部署", to: "deploy/", note: "systemd/nginx/备份脚本（服务器侧）",
    test: n => /\.(sh|service|conf)$/.test(n) },
  { cat: "脚本·CLI", to: "scripts/", note: "手工/定时调用的命令行入口",
    test: n => /^(close_chain|screen_today|screen_upside|push_news|history_tidy|character_compare|character_windows)\.js$/.test(n) },
  { cat: "工具·自检", to: "test/", note: "离线回归套件",
    test: n => /^test_/.test(n) },
  { cat: "工具·研发", to: "tools/", note: "打包/nginx/性能/拆分等研发期工具",
    test: n => /^(pack_deploy|frontend_split|perf_render|perf_write|nginx_lint|nginx_guard_test|nginx_sim_test|nginx_vercheck|nginx_status)\.js$/.test(n) },
  { cat: "文档", to: "docs/", note: "方法与规范（AGENTS/README 暂留根）",
    test: n => /\.md$/.test(n) },
  { cat: "数据·台账", to: "data/", note: "运行期 JSON 台账",
    test: n => /\.json$/.test(n) },
  { cat: "数据·生成物", to: "data/", note: "按命名判定：*_data/_bars/_long/_hist/_trend/池与股性",
    test: n => /(_data\.js|_bars\.js|_bars_long\.js|_long\.js|_hist\.js|_trend\.js|^presets\.js$|^quality\.js$|^character_(60|120)\.js$)/.test(n) },
  { cat: "工具·研发", to: "tools/dev/", note: "一次性补丁/片段（不属于运行链）",
    test: n => /^fin_data_add\.js$/.test(n) },
  { cat: "工具·研发", to: "tools/dev/", note: "_* 一次性脚本（不进部署包）",
    test: n => /^_/.test(n) }
];

/* ---------- ③ 遍历根目录 ---------- */
const files = fs.readdirSync(ROOT).filter(n => {
  try { return fs.statSync(path.join(ROOT, n)).isFile(); } catch (e) { return false; }
});
const dirs = fs.readdirSync(ROOT).filter(n => {
  try { return fs.statSync(path.join(ROOT, n)).isDirectory() && n !== ".git"; } catch (e) { return false; }
});

const rows = files.map(n => {
  const st = fs.statSync(path.join(ROOT, n));
  const r = RULES.find(x => x.test(n));
  return {
    name: n,
    bytes: st.size,
    cat: r ? r.cat : "**待裁决**",
    to: r ? r.to : "—",
    note: r ? r.note : "命名规则兜不住，需要人工决定去向"
  };
});
const totalBytes = rows.reduce((s, r) => s + r.bytes, 0);

/* ---------- ④ 实测约束事实（搬迁的"地雷图"，数字由代码现算） ---------- */
const facts = (function () {
  const jsRoot = files.filter(n => /\.js$/.test(n));
  let dirnameUses = 0, dirnameFiles = 0, requireDot = 0;
  jsRoot.forEach(n => {
    const p = path.join(ROOT, n);
    if (fs.statSync(p).size > 2 * 1024 * 1024) return;      // 跳过 17MB 的生成数据
    const t = fs.readFileSync(p, "utf8");
    const d = (t.match(/__dirname/g) || []).length;
    if (d) { dirnameUses += d; dirnameFiles++; }
    requireDot += (t.match(/require\("\.\//g) || []).length;
  });
  const srv = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  const allow = [...((srv.match(/const STATIC_ALLOW = new Set\(\[([\s\S]*?)\]\)/) || [])[1] || "").matchAll(/"([^"]+)"/g)].map(m => m[1]);
  let tags = 0;
  ["storage_dashboard.html", "mobile.html"].forEach(h => {
    const p = path.join(ROOT, h);
    if (!fs.existsSync(p)) return;
    tags += [...fs.readFileSync(p, "utf8").matchAll(/<script src="([^"]+)"/g)].length;
  });
  return {
    jsRoot: jsRoot.length,
    dirnameUses, dirnameFiles, requireDot,
    staticAllow: allow.length, scriptTags: tags,
    packLists: Object.keys(LISTS).filter(k => LISTS[k].length).map(k => k + "=" + LISTS[k].length).join(" ")
  };
})();

/* ---------- ⑤ 报表 ---------- */
const byCat = new Map();
rows.forEach(r => {
  if (!byCat.has(r.cat)) byCat.set(r.cat, []);
  byCat.get(r.cat).push(r);
});
const catOrder = [...byCat.keys()].sort((a, b) => byCat.get(b).length - byCat.get(a).length);
const mb = b => (b / 1024 / 1024).toFixed(2);
const pad = (s, n) => { s = String(s); let w = 0; for (const c of s) w += c.charCodeAt(0) > 255 ? 2 : 1; return s + " ".repeat(Math.max(0, n - w)); };

const md = [];
md.push("# 仓库清单（自动生成，勿手改）");
md.push("");
md.push("> 由 `node scripts/repo_inventory.js` 生成。分类真值来自 `pack_deploy.js` 的清单与命名规则；");
md.push("> 规则兜不住的进「待裁决」，不做猜测。搬迁方案见 `docs/工程化改造方案.md`。");
md.push("");
md.push("## 一、总览");
md.push("");
md.push("- 根目录文件：**" + files.length + "** 个（" + mb(totalBytes) + " MB）；子目录：" + dirs.map(d => d + "/").join(" "));
md.push("- 生成数据/原料/备份占比：" + (function () {
  const gen = rows.filter(r => /归档|数据|备份|构建|私密/.test(r.cat)).reduce((s, r) => s + r.bytes, 0);
  return mb(gen) + " MB / " + (gen / totalBytes * 100).toFixed(1) + "%";
})() + "（" + rows.filter(r => /归档|数据|备份|构建|私密/.test(r.cat)).length + " 个文件）");
md.push("");
md.push("## 二、分类汇总");
md.push("");
md.push("| 分类 | 文件数 | 体积(MB) | 目标位置 | 说明 |");
md.push("|---|---:|---:|---|---|");
catOrder.forEach(c => {
  const g = byCat.get(c);
  md.push("| " + c + " | " + g.length + " | " + mb(g.reduce((s, r) => s + r.bytes, 0)) + " | `" + g[0].to + "` | " + g[0].note + " |");
});
md.push("");
md.push("## 三、搬迁地雷图（实测）");
md.push("");
md.push("| 事实 | 数值 | 含义 |");
md.push("|---|---:|---|");
md.push("| 根目录 .js 文件 | " + facts.jsRoot + " | 全部平铺，靠 require(\"./x\") 相互引用 |");
md.push("| `__dirname` 出现次数 | " + facts.dirnameUses + "（" + facts.dirnameFiles + " 个文件） | **模块一旦进子目录，数据根就会指错** —— 必须先改成共享 ROOT |");
md.push("| `require(\"./x\")` 次数 | " + facts.requireDot + " | 相对路径，搬迁必须成对改 |");
md.push("| server.js STATIC_ALLOW | " + facts.staticAllow + " 项 | 静态白名单是**扁平键**，路径一变就要同步 |");
md.push("| 页面 <script src> 标签 | " + facts.scriptTags + " 个 | 前端脚本搬家要同步改 HTML |");
md.push("| pack_deploy 清单 | " + facts.packLists + " | 打包/部署的真值，搬迁必须同步 |");
md.push("");
md.push("## 四、明细");
catOrder.forEach(c => {
  const g = byCat.get(c).slice().sort((a, b) => a.name.localeCompare(b.name));
  md.push("");
  md.push("### " + c + " → `" + g[0].to + "`（" + g.length + " 个，" + mb(g.reduce((s, r) => s + r.bytes, 0)) + " MB）");
  md.push("");
  md.push("```");
  g.forEach(r => md.push(pad(r.name, 40) + (r.bytes / 1024).toFixed(0) + " KB"));
  md.push("```");
});

if (!HAS("--stdout")) {
  fs.mkdirSync(path.join(ROOT, "docs"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "docs", "仓库清单.md"), md.join("\n") + "\n", "utf8");
}
const jsonOut = argOf("--json");
if (jsonOut) fs.writeFileSync(path.resolve(ROOT, jsonOut), JSON.stringify({ generatedFrom: "scripts/repo_inventory.js", facts: facts, rows: rows }, null, 2), "utf8");

console.log("=== 仓库清单 ===");
console.log("根目录 " + files.length + " 个文件 / " + mb(totalBytes) + " MB；子目录 " + dirs.length + " 个");
catOrder.forEach(c => {
  const g = byCat.get(c);
  console.log("  " + pad(c, 22) + pad(g.length + " 个", 8) + pad(mb(g.reduce((s, r) => s + r.bytes, 0)) + " MB", 11) + "→ " + g[0].to);
});
if (byCat.has("**待裁决**")) {
  console.log("\n⚠ 待裁决（命名规则兜不住，需人工决定去向）：");
  byCat.get("**待裁决**").forEach(r => console.log("  · " + r.name));
}
console.log("\n地雷图：__dirname×" + facts.dirnameUses + "(" + facts.dirnameFiles + " 文件) · require(\"./x\")×" + facts.requireDot +
  " · STATIC_ALLOW " + facts.staticAllow + " 项 · <script src> " + facts.scriptTags + " 个");
console.log("pack 清单：" + facts.packLists);
if (!HAS("--stdout")) console.log("\n→ docs/仓库清单.md");
