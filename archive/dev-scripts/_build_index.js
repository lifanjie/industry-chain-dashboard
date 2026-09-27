"use strict";
/* _build_index.js —— P1#6：为 archive/dev-scripts/ 生成 INDEX.md（原路径 → 现路径 + 用途 + 引用点）。
 * 用法：node archive/dev-scripts/_build_index.js [--write]
 * 不含 --write 时只打印，不落盘。用途取自每个脚本自己的首部注释（不猜、不改写）。
 * 重跑安全：只覆盖 INDEX.md 与 _archive_list.txt 两个生成物。 */
const fs = require("fs");
const path = require("path");

const HERE = path.join(__dirname);
const WRITE = process.argv.indexOf("--write") >= 0;

function purposeOf(file) {
  const t = fs.readFileSync(file, "utf8").split("\n").slice(0, 60);
  const base = path.basename(file);
  for (const l of t) {
    const i = l.indexOf(base);
    if (i < 0) continue;
    const after = l.slice(i + base.length).replace(/^[\s*]*/, "");
    const m = after.match(/^(?:——|--|—|-|：|:)\s*(.+)$/);
    if (m) return m[1].replace(/\*\/\s*$/, "").trim();
  }
  for (const l of t) {
    const s = l.replace(/^\s*(?:\/\*+|\*|\/\/)\s?/, "").trim();
    if (!s || s.indexOf("\"use strict\"") === 0 || s.indexOf(base) === 0) continue;
    if (/^[=*\-]{3,}/.test(s)) continue;
    if (l.indexOf("/*") === 0 || l.indexOf(" *") === 0 || l.indexOf("//") === 0) return s.replace(/\*\/\s*$/, "").trim();
  }
  return "";
}

function refsOf(base) {
  const code = [], docs = [];
  const skip = ["archive", "data", "dist", "backups", "node_modules", ".git"];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (skip.indexOf(e.name) >= 0) continue; walk(p); }
      else if (/\.(js|md|sh|json)$/.test(e.name)) {
        let txt; try { txt = fs.readFileSync(p, "utf8"); } catch (e2) { continue; }
        if (txt.indexOf(base) < 0) continue;
        (p.endsWith(".md") ? docs : code).push(p);
      }
    }
  };
  for (const d of [".", "src", "test", "scripts", "tools", "docs", "deploy", "public"]) if (fs.existsSync(d)) walk(d);
  return { code: [...new Set(code)], docs: [...new Set(docs)] };
}

const files = fs.readdirSync(HERE).filter(f => f.endsWith(".js") && f !== path.basename(__filename) && f !== "_scan_archived_refs.js").sort();
const rows = files.map(f => {
  const base = path.basename(f);
  const r = refsOf(base);
  return { base, purpose: purposeOf(path.join(HERE, f)), code: r.code, docs: r.docs };
});

const lines = [];
lines.push("# archive/dev-scripts/ —— 开发期一次性脚本归档（P1#6，2026-09-25）");
lines.push("");
lines.push("> **这些脚本不随部署包**（`tools/pack_deploy.js` 的清单里从来没有它们），归档只是把仓库根目录附近的");
lines.push("> 噪音收进一处。**原路径 `tools/dev/<文件名>` 一律变成 `archive/dev-scripts/<文件名>`**，");
lines.push("> 所以历史文档里出现的旧路径（`docs/roadmap.md`、`docs/picks_audit.md` 等）按下面这张表就能找回实物。");
lines.push(">");
lines.push("> 为什么留 15 个在 `tools/dev/`：它们是**现在还会被调用**的（打包器 `--with-test`、`AGENTS.md` 的命令表、");
lines.push("> `docs/deploy.md` 的可执行命令、`node test/test_picks.js` 的复现路径）。判据是「有没有活的下游」，");
lines.push("> 不是「重不重要」 —— 被归档的脚本里也有产出过结论的，见下表引用点。");
lines.push(">");
lines.push("> 归档脚本的历史输出仍在 `archive/dev-out/`；两者合起来才是完整的一次性实验现场。");
lines.push("");
lines.push("## 留在 `tools/dev/` 的 15 个脚本（保留判据）");
lines.push("");
lines.push("判据不是「重不重要」，而是**有没有活的下游**：");
lines.push("");
lines.push("| 类别 | 脚本 | 活下游 |");
lines.push("|---|---|---|");
lines.push("| 打包器带测 | `_audit_smoke.js` `_audit_crash.js` `_perf_audit.js` | `tools/pack_deploy.js --with-test` 的硬编码清单（缺文件打包器直接报错） |");
lines.push("| 工作区约定点名 | `_perf_picks.js` `_mem_probe.js` | `AGENTS.md` §4/§4b 的命令表（性能/内存归因的标准动作） |");
lines.push("| 部署文档命令 | `_sel_audit.js` `_rsp_study.js` | `docs/deploy.md` 里的 `node tools/dev/…`（`test_dashboard` 有断言：文档命令必须真实存在） |");
lines.push("| 复现路径 | `_mom_study.js` `_heat_study.js` `_lead_timing.js` `_logic_verify.js` `_factor_recent.js` | `picks_core.js`/`leftside_core.js` 里**随数据包发布到界面**的结论串（「复现：node `_rsp_study.js` …」）与 `docs/选股逻辑审计_四条_20260925.md` |");
lines.push("| 基准值生成器 | `_gen_cyq_fixture.js` | `test_cyq.js` 固化的筹码基准值来自**外部实现**，只有它能重算 |");
lines.push("| 搬迁方法论范本 | `_p2_fix_refs.js` `_src_split_refs.js` | `AGENTS.md` §0 点名的两套做法（引用点同步 / 跨目录相对路径重算） |");
lines.push("");
lines.push("**纪律**：新的一次性脚本请直接写进本目录，别再往 `tools/dev/` 堆 —— 那里的规模就是「活下游」的数量。");
lines.push("要不要留，用 `node archive/dev-scripts/_scan_archived_refs.js --keep=<保留清单>` 判：它把命中分成");
lines.push("`[HARD]`（同一行有 `require`/`execFileSync`/`path.join` —— **一个都不能搬**）与 `[soft]`（只在注释或文案里 —— 可搬，在本表留档）。");
lines.push("");
lines.push("当前归档 **" + rows.length + "** 个脚本（`tools/dev/` 保留 15 个）。");
lines.push("");
lines.push("| 脚本 | 用途（取自文件首部注释） | 现存引用点 |");
lines.push("|---|---|---|");
for (const r of rows) {
  const ref = [];
  if (r.code.length) ref.push("代码 " + r.code.length + "（" + r.code.slice(0, 3).map(p => "`" + p.replace(/\\/g, "/") + "`").join("、") + (r.code.length > 3 ? "…" : "") + "）");
  if (r.docs.length) ref.push("文档 " + r.docs.length + "（" + r.docs.slice(0, 2).map(p => "`" + p.replace(/\\/g, "/") + "`").join("、") + (r.docs.length > 2 ? "…" : "") + "）");
  lines.push("| `" + r.base + "` | " + (r.purpose || "（首部无注释）").replace(/\|/g, "\\|") + " | " + (ref.join(" · ") || "无") + " |");
}
lines.push("");
lines.push("## 怎么用");
lines.push("");
lines.push("- 想复现某个历史结论：先在上表按脚本名搜到行，再看它的首部注释（用法写在里面）。");
lines.push("- 想找某个历史输出的产生者：`archive/dev-out/` 里的文件名通常就是脚本名（`_x.txt` ← `_x.js`）。");
lines.push("- 归档脚本**不再维护**：它们引用的模块按 P4/P5 已挪到 `data/`、`src/*/`，路径可能已过期；");
lines.push("  需要重跑时按 `scripts/check_requires.js` 的思路先修 `require` 路径（范本见 `tools/dev/_p2_fix_refs.js`）。");
lines.push("");
lines.push("---");
lines.push("");
lines.push("生成命令：`node archive/dev-scripts/_build_index.js --write`（勿手改本文件）。");
lines.push("");

const out = lines.join("\n");
if (WRITE) {
  fs.writeFileSync(path.join(HERE, "INDEX.md"), out, "utf8");
  fs.writeFileSync(path.join(HERE, "_archive_list.txt"), rows.map(r => r.base).join("\n") + "\n", "utf8");
  console.log("已写入 INDEX.md（" + rows.length + " 行）+ _archive_list.txt");
} else {
  console.log(out.slice(0, 4000));
}
