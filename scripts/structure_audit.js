#!/usr/bin/env node
/* =============================================================================
 * scripts/structure_audit.js — 工程结构体检（只读；工程评估的证据来源）
 *
 * 为什么用工具而不是"看一眼觉得还行"：
 *   分层是否成立、有没有反向依赖、有没有环、哪些模块没人测、哪里是维护热点 ——
 *   这些都能从代码里量出来。量出来才能写进方案、才能在下一次改造后对照。
 *
 * 量什么：
 *   ① 规模：每个目录的文件数/体积；源码行数 Top（维护热点）
 *   ② 分层：src/<层> 之间的 require 边 —— 重点是**反向依赖**（core→server 之类）与自环
 *   ③ 环：src 内部循环依赖
 *   ④ 覆盖：哪些 src 模块**没有任何测试引用**；哪些模块**没有被任何代码 require**（CLI 入口属正常）
 *   ⑤ 工程卫生：.editorconfig/.nvmrc/CI/LICENSE/CHANGELOG/npm scripts 覆盖
 *   ⑥ 根目录残留：不在"预期清单"里的文件
 *
 * 用法：node scripts/structure_audit.js [--write] [--check]
 *         --write  同时写 docs/结构体检报告.md
 *         --check  门禁模式：反向依赖 / 环 / 根目录残留 任一存在 ⇒ 退出码 1（供 scripts/lint.js 与 CI 调用）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const WRITE = process.argv.indexOf("--write") >= 0;
/* `--check`：把"反向依赖 / 环 / 根目录残留"变成本批 P3 的**门禁**（违例时退出码 1），
 * 供 `scripts/lint.js` 与 CI 调用 —— 报告模式（默认）永远退出 0，方便人工看。 */
const CHECK = process.argv.indexOf("--check") >= 0;
/* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— 放在**任何扫描/写盘之前**：`--help` 退 0、未知标志退 2。
 *   本文件是**线性脚本**（没有 `require.main` 块）⇒ 这里显式加一个守卫，也顺带把它标成"有入口"的文件。 */
if (require.main === module) { const KNOWN = ["--check", "--write", "--help", "-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/structure_audit.js [--write|--check]"); if (_g.exit !== null) process.exit(_g.exit); }
let violations = 0;
const LAYERS = ["core", "fetch", "server", "shared"];
const out = [];
const say = s => { out.push(s); console.log(s); };

/* ---------- 文件收集 ---------- */
const files = [];                                  // {rel, abs, layer}
const walk = dir => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (/^(node_modules|\.git|data|public|archive|dist|backups|history_quarantine|docs)$/.test(e.name)) continue;
      walk(abs);
      continue;
    }
    if (!/\.js$/.test(e.name)) continue;
    const rel = path.relative(ROOT, abs).replace(/\\/g, "/");
    const layer = rel.startsWith("src/") ? rel.split("/")[1] : (rel.indexOf("/") < 0 ? "root" : rel.split("/")[0]);
    files.push({ rel: rel, abs: abs, layer: layer });
  }
};
fs.readdirSync(ROOT, { withFileTypes: true }).forEach(e => {
  if (e.isFile() && /\.js$/.test(e.name)) files.push({ rel: e.name, abs: path.join(ROOT, e.name), layer: "root" });
});
["src", "test", "tools", "scripts", "deploy"].forEach(d => { const p = path.join(ROOT, d); if (fs.existsSync(p)) walk(p); });

const byRel = new Map(files.map(f => [f.rel, f]));
const srcFiles = files.filter(f => f.rel.startsWith("src/"));

/* ---------- require 边 ---------- */
const RES = /require\(\s*["']([^"']+)["']\s*\)/g;
const edges = [];                                   // {from, to}
files.forEach(f => {
  const text = fs.readFileSync(f.abs, "utf8");
  text.split(/\r?\n/).forEach(line => {
    /* ⚠ 注释里的示例不是依赖（实测：history_core.js 的文件头写着 `const H = require("./history_core.js")`，
     *   不跳过就会报出一个"自环"假象）。 */
    if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
    RES.lastIndex = 0;
    let m;
    while ((m = RES.exec(line))) {
      const spec = m[1];
      let target = null;
      if (spec.startsWith(".")) {
        const abs = path.resolve(path.dirname(f.abs), spec);
        target = path.relative(ROOT, abs).replace(/\\/g, "/");
        if (!/\.js$/.test(target)) target += ".js";
      } else if (spec.startsWith("src/")) {
        target = spec;
      }
      if (target && byRel.has(target)) edges.push({ from: f.rel, to: target });
    }
  });
});

/* ---------- ① 规模 ---------- */
say("# 结构体检报告（自动生成，勿手改）");
say("");
say("> `node scripts/structure_audit.js --write` 生成。用于工程评估与改造前后的对照。");
say("");
say("## 一、规模");
say("");
say("| 目录 | 文件数 | KB |");
say("|---|---:|---:|");
const dirs = ["src/core", "src/fetch", "src/server", "src/shared", "test", "tools", "tools/dev", "scripts", "deploy", "docs", "public", "data", "archive", "backups", "dist"];
dirs.forEach(d => {
  const p = path.join(ROOT, d);
  if (!fs.existsSync(p)) return;
  const all = [];
  (function w(x) { fs.readdirSync(x, { withFileTypes: true }).forEach(e => { const a = path.join(x, e.name); e.isDirectory() ? w(a) : all.push(a); }); })(p);
  const kb = all.reduce((s, f) => s + fs.statSync(f).size, 0) / 1024;
  say("| `" + d + "/` | " + all.length + " | " + kb.toFixed(0) + " |");
});
say("");
const loc = srcFiles.map(f => ({ rel: f.rel, n: fs.readFileSync(f.abs, "utf8").split("\n").length })).sort((a, b) => b.n - a.n);
say("**源码行数 Top 8（维护热点）**：");
say("");
say("| 文件 | 行 |");
say("|---|---:|");
loc.slice(0, 8).forEach(x => say("| `" + x.rel + "` | " + x.n + " |"));
say("");
const srcLoc = loc.reduce((s, x) => s + x.n, 0);
const testLoc = files.filter(f => f.rel.startsWith("test/")).map(f => fs.readFileSync(f.abs, "utf8").split("\n").length).reduce((a, b) => a + b, 0);
say("src 合计 **" + srcLoc + "** 行；test 合计 **" + testLoc + "** 行（测试/源码 ≈ " + (testLoc / srcLoc).toFixed(2) + "）。");
say("");

/* ---------- ② 分层依赖 ---------- */
say("## 二、分层依赖（src 内部）");
say("");
const layerEdges = {};
edges.filter(e => e.from.startsWith("src/") && e.to.startsWith("src/")).forEach(e => {
  const a = e.from.split("/")[1], b = e.to.split("/")[1];
  const k = a + " → " + b;
  layerEdges[k] = (layerEdges[k] || 0) + 1;
});
say("| 边 | 处数 | 判定 |");
say("|---|---:|---|");
const RANK = { shared: 0, core: 1, fetch: 2, server: 3 };   // 允许"高层 → 低层"，反向即违例
Object.keys(layerEdges).sort().forEach(k => {
  const [a, b] = k.split(" → ");
  const verdict = a === b ? "同层（正常）" : (RANK[b] > RANK[a] ? "★ **反向依赖**" : "跨层（正常）");
  say("| " + k + " | " + layerEdges[k] + " | " + verdict + " |");
});
say("");
const reverse = Object.keys(layerEdges).filter(k => { const [a, b] = k.split(" → "); return a !== b && RANK[b] > RANK[a]; });
violations += reverse.length;
say(reverse.length ? "⚠ 发现 " + reverse.length + " 类反向依赖（低层依赖高层）：" + reverse.join("、")
  : "✓ 无反向依赖（依赖方向：server → fetch → core → shared，或同层）");
say("");

/* ---------- ③ 环 ---------- */
say("## 三、循环依赖（src 内部）");
say("");
const adj = new Map();
edges.filter(e => e.from.startsWith("src/") && e.to.startsWith("src/")).forEach(e => {
  if (!adj.has(e.from)) adj.set(e.from, []);
  adj.get(e.from).push(e.to);
});
const cycles = [];
const seen = new Set();
const dfs = (node, stack) => {
  if (stack.indexOf(node) >= 0) { cycles.push(stack.slice(stack.indexOf(node)).concat(node).map(x => x.replace("src/", ""))); return; }
  if (seen.has(node) || cycles.length > 6) return;
  seen.add(node);
  (adj.get(node) || []).forEach(n => dfs(n, stack.concat(node)));
};
[...adj.keys()].forEach(n => { seen.clear(); dfs(n, []); });
if (cycles.length) { say("⚠ 发现 " + cycles.length + " 条环（最多列 6 条）："); cycles.slice(0, 6).forEach(c => say("- " + c.join(" → "))); }
else say("✓ 未发现环");
violations += cycles.length;
say("");

/* ---------- ④ 覆盖与孤儿 ---------- */
say("## 四、测试覆盖与「没人引用」的模块");
say("");
const testText = files.filter(f => f.rel.startsWith("test/")).map(f => fs.readFileSync(f.abs, "utf8")).join("\n");
const referenced = new Set(edges.filter(e => !e.from.startsWith("test/")).map(e => e.to));
const notTested = [], orphans = [];
srcFiles.forEach(f => {
  const base = path.basename(f.rel);
  if (testText.indexOf(base) < 0) notTested.push(f.rel.replace("src/", ""));
  if (!referenced.has(f.rel)) orphans.push(f.rel.replace("src/", ""));
});
say("- **测试文件里完全没提到**的 src 模块（" + notTested.length + "/" + srcFiles.length + "）：" + (notTested.join("、") || "无"));
say("- **没有被任何代码 require** 的 src 模块（" + orphans.length + "）：" + (orphans.join("、") || "无") + "（多为 CLI 入口，属正常）");
/* ★ 2026-09-26：这一条从"报告"升为**门禁**。它一直写着「0/N」，但 `--check` 只看
 *   反向依赖/环/根目录 ⇒ **新加一个 src 模块却不给测试是完全静默的**（覆盖率悄悄从 0/69 变成 1/70，
 *   而报告没人看）。既然现状已经是 0，就把它钉住：新增模块必须至少在一个测试里被提到。 */
if (notTested.length) violations += notTested.length;
say("");

/* ---------- ⑤ 工程卫生 ---------- */
say("## 五、工程卫生");
say("");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const checks = [
  [".gitignore", true], [".gitattributes", true], [".editorconfig", false], [".nvmrc", false],
  ["LICENSE", false], ["CHANGELOG.md", false], [".github/workflows", false], ["eslint.config.mjs", false],
  [".prettierrc", false]
];
say("| 项 | 现状 |");
say("|---|---|");
checks.forEach(([f, expected]) => say("| `" + f + "` | " + (fs.existsSync(path.join(ROOT, f)) ? "✓ 有" : "— 无") + " |"));
say("");
say("npm scripts（" + Object.keys(pkg.scripts).length + " 条）：`" + Object.keys(pkg.scripts).join("`、`") + "`");
say("");

/* ---------- ⑥ 根目录残留 ---------- */
say("## 六、根目录");
say("");
const EXPECTED = /^(server\.js|data_root\.js|static_paths\.js|package\.json|\.gitignore|\.gitattributes|\.editorconfig|\.nvmrc|\.env|AGENTS\.md|README\.md|README\.en\.md)$/;
const rootFiles = fs.readdirSync(ROOT).filter(f => fs.statSync(path.join(ROOT, f)).isFile());
const strays = rootFiles.filter(f => !EXPECTED.test(f));
violations += strays.length;
say("根目录文件 " + rootFiles.length + " 个：" + rootFiles.join("、"));
if (strays.length) say("");
if (strays.length) say("⚠ 不在预期清单里的 " + strays.length + " 个（应归档或忽略）：" + strays.join("、"));
say("");

/* ---------- ⑦ CLI 入口清单 ---------- */
/* 为什么值得机器生成：本仓"能直接 node 跑"的文件有两打（抓取器/生成器/CLI/工具），
 * AGENTS §4 的命令表只能列最常用的几个。清单从代码里量出来（判据：文件里有 `require.main === module`），
 * 就不会出现"文档说没有、其实有入口"或反过来的漂移。`tools/dev/` 是一次性脚本，不入清单。 */
say("## 七、CLI 入口清单（可直接 `node <文件>` 运行）");
say("");
const clis = [];
files.forEach(f => {
  if (!/^(src|scripts|tools)\//.test(f.rel) || f.rel.indexOf("tools/dev/") === 0) return;
  const t = fs.readFileSync(f.abs, "utf8");
  if (!/require\.main === module/.test(t)) return;
  const usageLine = t.split("\n").find(l => /用法[:：]/.test(l) || new RegExp("node\\s+\\S*" + f.rel.split("/").pop().replace(/\./g, "\\.")).test(l));
  clis.push({ rel: f.rel, usage: (usageLine || "").replace(/^[\s*/]+/, "").trim().slice(0, 120) });
});
say("共 **" + clis.length + "** 个入口文件：");
say("");
say("| 文件 | 用法（取自文件头注释） |");
say("|---|---|");
clis.forEach(c => say("| `" + c.rel + "` | " + (c.usage || "—").replace(/\|/g, "\\|") + " |"));
say("");

if (WRITE) {
  fs.writeFileSync(path.join(ROOT, "docs", "结构体检报告.md"), out.join("\n") + "\n", "utf8");
  console.log("\n→ docs/结构体检报告.md");
}

/* `--check`：门禁模式。四类违例（反向依赖 / 环 / 根目录残留 / **测试未覆盖的 src 模块**）任一存在就退 1 —— 
 * 这样 `npm run lint`、`deploy/ci.sh`、pre-push 钩子可以共用同一份判据，而不是各自 grep 输出。 */
if (CHECK) {
  console.log("");
  console.log(violations
    ? "✗ 结构门禁未过：" + violations + " 处违例（反向依赖 / 环 / 根目录残留 / 测试未覆盖的 src 模块）—— 见上面 ⚠ 各节"
    : "✓ 结构门禁通过（无反向依赖、无环、根目录无残留、src 模块均有测试提到）");
  process.exit(violations ? 1 : 0);
}
