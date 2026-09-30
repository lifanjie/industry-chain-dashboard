#!/usr/bin/env node
/* =============================================================================
 * scripts/organize.js — 分阶段、可回滚的仓库搬迁器（工程化）
 *
 * 设计约束（来自本仓的实测地雷图，见 docs/工程化改造方案.md §3）：
 *   ① **引用守卫**：待搬文件的名字若出现在任何"代码类文件"里（js/ps1/sh/conf/service/html），
 *      默认不搬并打印引用位置 —— 宁可少搬，不许静默弄坏。
 *      例外：规则显式声明 `allowRefs: true`（= 引用点由本阶段人工同步改，工具只列清单）。
 *   ② **自动改写**：文件下沉 d 层后，`require("./x")` → `require("../x")`、
 *      `__dirname` → `path.resolve(__dirname, "..")`（d 层就重复几层），必要时补 `require("path")`。
 *      这是"模块一进子目录，数据根就指错"（`__dirname` ×108）的机械修法。
 *   ③ **默认 dry-run**：不加 --apply 只打印计划。
 *   ④ **可回滚**：搬迁写 `archive/.migration-log.tsv`；`--rollback` 逆序搬回**并把 .js 改回原样**。
 *   ⑤ **幂等**：搬过的文件第二次跑不会重复搬。
 *
 * 用法：
 *   node scripts/organize.js --phase=2            # 看计划（不动文件）
 *   node scripts/organize.js --phase=2 --apply    # 执行
 *   node scripts/organize.js --rollback           # 按日志逆序回滚（含内容还原）
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--apply","--rollback","--phase","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/organize.js [--apply] [--rollback] [--phase]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const APPLY = HAS("--apply");
const ROLLBACK = HAS("--rollback");
const PHASE = (args.find(a => a.startsWith("--phase=")) || "--phase=2").split("=")[1];
const LOG = path.join(ROOT, "archive", ".migration-log.tsv");

/* ---------- 阶段定义：一个阶段只动"一类东西" ---------- */
const PHASES = {
  "1": {
    title: "P1 归档根目录死重量（抓取原料 / 开发期产物）",
    rules: [
      { to: "archive/research", cat: "抓取原料",
        test: n => /\.(html|txt)$/.test(n) && /^(art_|jk|sina_hist_|sina_pl_|zhk_ss|jsst_|qt\.txt$|rf_|ls_)/.test(n) },
      { to: "archive/dev-out", cat: "开发期产物",
        test: n => /^_.*\.(txt|log)$/.test(n) }
    ]
  },
  "2": {
    title: "P2 测试与研发工具分层（零运行时耦合）",
    rules: [
      /* 测试套件：文件名前缀已自证身份，目录只是把它从根目录挪走 */
      { to: "test", cat: "测试套件", allowRefs: true, test: n => /^test_.*\.js$/.test(n) },
      /* 研发工具：打包器 / nginx 校验 / 性能基准 / 前端拆分辅助 */
      { to: "tools", cat: "研发工具", allowRefs: true,
        test: n => /^(pack_deploy|frontend_split|perf_render|perf_write|nginx_lint|nginx_guard_test|nginx_sim_test|nginx_vercheck|nginx_status)\.js$/.test(n) },
      /* 一次性脚本（`_*.js`，不进部署包，仅留档参考） */
      { to: "tools/dev", cat: "开发期脚本", allowRefs: true, test: n => /^_.*\.js$/.test(n) },
      /* 运维/部署辅助脚本：Node CLI（无运行时耦合）+ Windows 侧 ps1 */
      { to: "scripts", cat: "CLI 脚本", allowRefs: true,
        test: n => /^(screen_today|screen_upside|push_news|history_tidy|character_compare|character_windows)\.js$/.test(n) },
      { to: "scripts", cat: "运维脚本", allowRefs: true, test: n => /\.ps1$/.test(n) }
    ]
  },
  "3": {
    title: "P2b 文档与部署面分层（docs/ deploy/ dist/）",
    rules: [
      /* 带日期的交易记录先进 docs/notes/（它们是"当时的判断"，不是方法/规范） */
      { to: "docs/notes", cat: "交易记录", allowRefs: true,
        test: n => /^(今日建仓|周末消息面|收盘分析|明日建仓).*\.md$/.test(n) },
      /* 其余文档进 docs/；**AGENTS.md 与 README* 必须留在根**：前者是工作区约定（DSH 自动加载），
       * 后者是项目入口（任何标准工程的 README 都在根）。 */
      { to: "docs", cat: "文档", allowRefs: true,
        test: n => /\.md$/.test(n) && !/^(AGENTS\.md|README\.md|README\.en\.md)$/.test(n) },
      /* 部署面：systemd / nginx / 运维脚本（同批搬，保持三者之间的相对引用不变） */
      { to: "deploy", cat: "部署配置", allowRefs: true,
        test: n => /^(setup\.sh|backup\.sh|dashboard\.service|nginx-dashboard(-subpath)?\.conf)$/.test(n) },
      /* 构建产物：可重打，不进仓（.gitignore 已覆盖 dist/） */
      { to: "dist", cat: "构建产物", allowRefs: true,
        test: n => /^dashboard-deploy.*\.(zip|sha256)$/.test(n) }
    ]
  },
  "4": {
    title: "P3 前端分层（public/ 页面与壳 + public/js/ 脚本）",
    rules: [
      /* 页面 + Service Worker + PWA 清单：在 public/ 根（SW 的作用域就是它所在目录 → 必须是站点根） */
      { to: "public", cat: "前端页面/壳", allowRefs: true,
        test: n => /^((storage_dashboard|mobile|auth)\.html|sw\.js|manifest\.webmanifest)$/.test(n) },
      /* 浏览器端脚本：public/js/。**URL 仍是扁平的**（/ui_core.js）——映射在 static_paths.js */
      { to: "public/js", cat: "前端脚本", allowRefs: true,
        test: n => /^(ui_core|market_data|chart_view|positions|signals_view|render_table|futures_view|picks_view|cyq_view)\.js$/.test(n) }
    ]
  },
  "5": {
    title: "P4a 生成数据分层（data/：日线/筹码/池/业绩/事件/回测包…）",
    rules: [
      /* 只搬**纯生成数据**。判据见 tools/dev/_data_move_refs.js 顶部：
       * `alerts_core/signals_core/snapshot_health/quality` 看着像数据、实为被静态 require 的共享逻辑模块
       * → 留到 P5 的 src/；台账 json 与 history/cross/news/sentiment 逐日存档 → P4b。 */
      { to: "data", cat: "生成数据", allowRefs: true,
        test: n => /^(presets|us_data|futures_data|fin_data|h1_data|character_data|character_(60|120)|daily_bars|daily_bars_long|index_bars|events_data|sectors_data|cyq_data|cyq_trend|cyq_hist|cyq_bars_long|flows_long|history_recent|backtest_data|picks_data|night_data)\.js$/.test(n) }
    ]
  },
  "6": {
    title: "P5 源码分层（运行模块 → src/；入口 server.js 留在根 —— 这是部署契约）",
    rules: [
      /* ⚠ `noRewrite: true`：**所有目标都进同一个目录**，它们之间的 `require("./x.js")` 原样有效。
       * 若走搬迁器的"下沉一层就改 ../"逻辑，反而会把同目录引用全部改坏 —— 这是本阶段的关键点。 */
      { to: "src", cat: "运行模块", allowRefs: true, noRewrite: true,
        test: n => /\.js$/.test(n) && !/^(server\.js|data_root\.js|static_paths\.js|fin_data_add\.js)$/.test(n) }
    ]
  },
  "7": {
    title: "P7 src/ 分层（core / fetch / server / shared）",
    rules: [
      /* ⚠ 仍然是 `noRewrite`：跨目录搬迁不能用"下沉一层就补 ../"的通用逻辑
       *（`./y.js` 的目标可能同层、也可能在别的子目录）—— 相对路径由 `_src_split_refs.js` 精确计算。 */
      { from: "src", to: "src/core", cat: "算法内核", allowRefs: true, noRewrite: true,
        test: n => /^(picks|backtest|signals|alerts|cyq|cross|night|leftside|history)_core\.js$|^(quality|snapshot_health|futures_core)\.js$/.test(n) },
      { from: "src", to: "src/fetch", cat: "抓取与生成", allowRefs: true, noRewrite: true,
        test: n => /(_fetch\.js|^fetch_(fin|sectors)\.js$|^character\.js$|^(news_scan|news_archive|cross_archive|sentiment_archive)\.js$)/.test(n) },
      { from: "src", to: "src/server", cat: "服务端与编排", allowRefs: true, noRewrite: true,
        test: n => /^(close_chain|auth_core|alerts_server|push_core|ai_api|ai_export|snapshot_core|snapshot|history_export|history_compare|history_backfill|news_measure|leftside_watch)\.js$/.test(n) },
      { from: "src", to: "src/shared", cat: "跨层原语", allowRefs: true, noRewrite: true,
        test: n => /^(fresh_require|tz)\.js$/.test(n) }
    ]
  }
};

/* ---------- ① 引用索引：谁提到了这个名字 ---------- */
const SKIP_DIRS = new Set([".git", "node_modules", "archive", "backups", "history_quarantine", "dist"]);
/* 生成物自己会列出所有文件名 → 不能算"引用"，否则每次都会自指 */
const SKIP_FILES = new Set(["docs/仓库清单.md"]);
const CODE_EXT = new Set([".js", ".ps1", ".sh", ".conf", ".service", ".html", ".webmanifest"]);
const DOC_EXT = new Set([".md"]);
const MAX_SCAN = 2 * 1024 * 1024;      // 跳过 17MB 的生成数据（它不会引用这些名字）
/* "写" 出现不算消费：开发期脚本本来就会把输出写到 __dirname（搬走旧输出不影响它下次再生成） */
const WRITE_LINE = /writeFileSync|appendFileSync|createWriteStream|RedirectStandard|OUT\s*=|\.log"\s*[,)]/;

function buildRefIndex() {
  const code = new Map(), docs = new Map();
  const add = (map, key, rec) => {
    if (!map.has(key)) map.set(key, []);
    const arr = map.get(key);
    if (arr.length < 6) arr.push(rec);
  };
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name)); continue; }
      const ext = path.extname(e.name).toLowerCase();
      const isCode = CODE_EXT.has(ext), isDoc = DOC_EXT.has(ext);
      if (!isCode && !isDoc) continue;
      const p = path.join(dir, e.name);
      let st; try { st = fs.statSync(p); } catch (err) { continue; }
      if (st.size > MAX_SCAN) continue;
      const rel = path.relative(ROOT, p).replace(/\\/g, "/");
      if (SKIP_FILES.has(rel)) continue;
      const text = fs.readFileSync(p, "utf8");
      text.split(/\r?\n/).forEach((line, i) => {
        const tokens = line.match(/[A-Za-z0-9_.\-\u4e00-\u9fa5]+/g) || [];
        const write = WRITE_LINE.test(line);
        tokens.forEach(t => {
          if (t.indexOf(".") < 0) return;
          add(isCode ? code : docs, t, { at: rel + ":" + (i + 1), write: write });
        });
      });
    }
  };
  walk(ROOT);
  return { code, docs };
}

/* ---------- ② 内容改写：文件下沉 depth 层 ---------- */
const depthOf = to => to.split("/").length - 1;          // "test" → 0? 见下：to 是目录，文件在 to/name
const upOf = depth => depth === 1 ? ".." : "../".repeat(depth).replace(/\/$/, "");

function ensurePathRequired(text) {
  if (/require\(\s*["']path["']\s*\)/.test(text)) return text;
  const lines = text.split("\n");
  let at = 0;
  if (/^#!/.test(lines[0] || "")) at = 1;
  for (let i = at; i < Math.min(lines.length, at + 4); i++) {
    if (/^\s*["']use strict["'];?\s*$/.test(lines[i])) { at = i + 1; break; }
  }
  lines.splice(at, 0, 'const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */');
  return lines.join("\n");
}
/* 把 `__dirname`（= 本文件所在目录）换成"项目根"。
 * ⚠ 实测教训（P2）：盲替换会连**正则字面量里的 `__dirname`** 一起改 ——
 *   `test_picks.js` 里有 `/ca\.refresh\(__dirname/.test(server.js源码)/`，
 *   被改成 `/ca\.refresh\(path.resolve(__dirname, "..")/` 后断言就永远不成立（2 条静默失败）。
 *   现在遇到"同一行、`__dirname` 前面出现过正则转义（`\(` `\.` `\[`…）"就**不替换**并回报行号，
 *   交给人工复核。返回 { text, warns }。 */
function rewriteForMove(text, depth) {
  const up = upOf(depth);
  let out = text.replace(/require\((\s*)["']\.\/([^"']+)["'](\s*)\)/g,
    (m, a, p, b) => 'require(' + a + '"' + up + "/" + p + '"' + b + ")");
  const warns = [];
  if (out.indexOf("__dirname") >= 0) {
    out = out.split("\n").map((line, i) => {
      const idx = line.indexOf("__dirname");
      if (idx < 0) return line;
      if (/\\[.()\[\]+*?|]/.test(line.slice(0, idx))) { warns.push(i + 1); return line; }
      return line.split("__dirname").join('path.resolve(__dirname, "' + up + '")');
    }).join("\n");
    if (out.indexOf('path.resolve(__dirname') >= 0) out = ensurePathRequired(out);
  }
  return { text: out, warns: warns };
}
/* 逆改写：回滚时把内容还原（与 rewriteForMove 严格互逆） */
function unrewriteForMove(text, depth) {
  const up = upOf(depth);
  let out = text.replace(new RegExp('path\\.resolve\\(__dirname, "' + up.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '"\\)', "g"), "__dirname");
  out = out.replace(new RegExp('require\\((\\s*)["\']' + up.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '/([^"\']+)["\'](\\s*)\\)', "g"),
    (m, a, p, b) => "require(" + a + '"./' + p + '"' + b + ")");
  out = out.replace(/^const path = require\("path"\);.*\[工程化\] 搬迁后自动补.*\n/m, "");
  return out;
}

/* ---------- ③ 回滚 ---------- */
if (ROLLBACK) {
  if (!fs.existsSync(LOG)) { console.log("没有搬迁日志，无需回滚：" + path.relative(ROOT, LOG)); process.exit(0); }
  const lines = fs.readFileSync(LOG, "utf8").split(/\r?\n/).filter(Boolean).reverse();
  let n = 0;
  lines.forEach(l => {
    const [from, to] = l.split("\t");
    const src = path.join(ROOT, to), dst = path.join(ROOT, from);
    if (!fs.existsSync(src)) { console.log("  跳过（目标已不在）：" + to); return; }
    if (fs.existsSync(dst)) { console.log("  跳过（原位已有同名文件）：" + from); return; }
    /* ★ 先还原内容（.js 的 __dirname / require 改写），再搬回原位 */
    if (/\.js$/.test(to)) {
      const depth = path.dirname(to).split("/").length;
      const t = fs.readFileSync(src, "utf8");
      const back = unrewriteForMove(t, depth);
      if (back !== t) fs.writeFileSync(src, back, "utf8");
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);
    n++;
    console.log("  ← " + to + "  ⇒  " + from);
  });
  fs.writeFileSync(LOG, "", "utf8");
  console.log("回滚完成：" + n + " 个文件（内容已还原）");
  process.exit(0);
}

/* ---------- ④ 生成计划 ---------- */
const phase = PHASES[PHASE];
if (!phase) { console.error("未知阶段 --phase=" + PHASE + "（可用：" + Object.keys(PHASES).join(", ") + "）"); process.exit(2); }
const refs = buildRefIndex();
const plan = [], skipped = [];
/* 规则可以带 `from`（默认根目录）：P7 要把文件从 `src/` 再分到 `src/<子目录>/` */
const froms = [...new Set(phase.rules.map(r => r.from || ""))];
froms.forEach(from => {
  const dir = path.join(ROOT, from);
  if (!fs.existsSync(dir)) return;
  fs.readdirSync(dir).filter(n => { try { return fs.statSync(path.join(dir, n)).isFile(); } catch (e) { return false; } })
    .forEach(n => {
      const rule = phase.rules.find(r => (r.from || "") === from && r.test(n));
      if (!rule) return;
      const rel = from ? from + "/" + n : n;
      const codeHit = refs.code.get(n), docHit = refs.docs.get(n);
      const consumers = (codeHit || []).filter(h => !h.write);
      if (consumers.length && !rule.allowRefs) {
        skipped.push({ name: rel, why: "被代码消费：" + consumers.map(h => h.at).join(", ") });
        return;
      }
      plan.push({ name: n, from: from, to: rule.to, cat: rule.cat, noRewrite: !!rule.noRewrite,
        refs: consumers.map(h => h.at),
        writers: (codeHit || []).filter(h => h.write).map(h => h.at),
        docHit: (docHit || []).map(h => h.at) });
    });
});

console.log("=== " + phase.title + " ===");
console.log((APPLY ? "模式：执行（--apply）" : "模式：试运行（加 --apply 才动文件）") + "　引用索引：代码名字 " + refs.code.size + " / 文档名字 " + refs.docs.size);
console.log("计划搬迁 " + plan.length + " 个" + (skipped.length ? "，跳过 " + skipped.length + " 个（守卫命中）" : ""));
const byTo = new Map();
plan.forEach(p => { if (!byTo.has(p.to)) byTo.set(p.to, []); byTo.get(p.to).push(p); });
byTo.forEach((g, to) => {
  const depth = depthOf(to) + 1;
  console.log("\n→ " + to + "/（" + g.length + " 个，下沉 " + depth + " 层：require/`__dirname` 自动改写）");
  g.forEach(p => console.log("   " + p.name +
    (p.refs.length ? "   ⚠ 引用点待同步：" + p.refs.join(", ") : "") +
    (p.writers.length ? "   ℹ 仅被写入：" + p.writers.join(", ") : "")));
});
if (skipped.length) {
  console.log("\n跳过（引用守卫）：");
  skipped.forEach(s => console.log("   ✗ " + s.name + " —— " + s.why));
}

/* ---------- ⑤ 执行 ---------- */
if (APPLY && plan.length) {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const stamp = new Date().toISOString();
  const rec = [];
  let rewritten = 0, review = [];
  plan.forEach(p => {
    const srcRel = p.from ? p.from + "/" + p.name : p.name;
    const src = path.join(ROOT, srcRel), dst = path.join(ROOT, p.to, p.name);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (/\.js$/.test(p.name) && !p.noRewrite) {
      const depth = depthOf(p.to) + 1;
      const before = fs.readFileSync(src, "utf8");
      const r = rewriteForMove(before, depth);
      if (r.warns.length) review.push(p.to + "/" + p.name + ":" + r.warns.join(","));
      if (r.text !== before) { fs.writeFileSync(src, r.text, "utf8"); rewritten++; }
    }
    fs.renameSync(src, dst);
    rec.push(srcRel + "\t" + p.to.replace(/\\/g, "/") + "/" + p.name + "\t" + stamp);
  });
  fs.appendFileSync(LOG, rec.join("\n") + "\n", "utf8");
  const logMd = path.join(ROOT, "archive", "MIGRATION_LOG.md");
  const head = fs.existsSync(logMd) ? fs.readFileSync(logMd, "utf8") : "# 搬迁日志（scripts/organize.js 自动追加）\n\n| 时间 | 阶段 | 文件 | 去向 |\n|---|---|---|---|\n";
  const add = plan.map(p => "| " + stamp + " | P" + PHASE + " | `" + p.name + "` | `" + p.to + "/` |").join("\n");
  fs.writeFileSync(logMd, head.replace(/\s*$/, "\n") + add + "\n", "utf8");
  console.log("\n✓ 已搬迁 " + plan.length + " 个文件（其中 " + rewritten + " 个 .js 完成 require/`__dirname` 改写）；");
  console.log("  日志：archive/.migration-log.tsv　台账：archive/MIGRATION_LOG.md");
  if (review.length) {
    console.log("\n⚠ 需人工复核：`__dirname` 出现在正则/转义上下文（搬迁器按纪律**未改写**）：");
    review.forEach(x => console.log("   " + x));
  }
  const todo = plan.filter(p => p.refs.length);
  if (todo.length) {
    console.log("\n⚠ 需要在同一阶段同步的引用点（" + todo.length + " 个文件）：");
    todo.forEach(p => console.log("   " + p.name + "  ⇒  " + p.refs.join(", ")));
  }
} else if (APPLY) {
  console.log("\n没有需要搬迁的文件（幂等：已搬过或都命中守卫）。");
}
