#!/usr/bin/env node
/* =============================================================================
 * acceptance.js — P1/P2/P3 的 **16 项结构不变量**，逐项跑出机器证据
 *
 * 为什么它必须进 `npm run check`（2026-09-26 从 `archive/dev-scripts/_acceptance_check.js` 提升上来）：
 *   `npm run check` 守的是"**代码层**不退化"；而 P1/P2/P3 里有一半是**结构性不变量**
 *   （反向依赖/环/根目录文件数、tools/dev 规模、测试覆盖、roadmap 归档、CLI 清单、清理脚本）。
 *   这些东西原先**只在 `archive/dev-scripts/` 里、靠人记得跑** —— 而 `archive/` 的约定是"不再维护"，
 *   等于唯一守卫放在了一个"不保证还会被跑"的地方。实测本脚本**只需 1 秒**（AGENTS.md 曾写"约 30 秒"），
 *   放进一键门完全付得起。
 *
 * 与 `constraints.js` 的分工：
 *   · `constraints.js` 管"**门禁自身**别被改松"（文档数字 / 壳指纹 / 命令集 / 断言数）；
 *   · 本脚本管"**工程结构**别退化"（下面 16 条）。两者互不重叠。
 *
 * 用法：
 *   node scripts/acceptance.js            # 逐项打印证据，任一项失败即 exit 1
 *
 * ⚠ 两处刻意的修正（相对归档版）：
 *   ① 不再**硬编码**"lint 规则集（5 条）"那份清单 —— 那份清单在 lint 加到第 6 条（constraints）时
 *      就过期了，而它仍然"通过"（只检查 5 个名字存在与否）⇒ 典型的**副本化后静默漂移**。
 *      现在从 `lint.js` 的**实际输出**里解析规则集，并交叉核对"输出条数 = 输出里的规则数"。
 *   ② "每批刷新报告"原先是**空转断言**：它在脚本开头先跑了 `structure_audit --write`，
 *      再断言"报告 mtime ≥ 某个源码文件 mtime" ⇒ 报告刚被自己写过，**永远成立**。
 *      现在改成断言"报告 mtime ≥ 本次运行的开始时刻"，即**真验证了这次确实重新生成过**。
 *   ⚠ 依赖 `backups/pre_p2_data/` 冻结基线的那一项：`backups/` 不属于源码、不随包/不入版本，
 *     缺失时记为**跳过**（○）而不是失败，否则新克隆的仓库会永远红。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");
const exists = p => fs.existsSync(path.join(ROOT, p));
const startedAt = Date.now();
const rows = [];
const add = (group, item, ok, evidence) => rows.push({ group, item, ok: !!ok, skip: false, evidence: String(evidence).slice(0, 150) });
const skip = (group, item, why) => rows.push({ group, item, ok: true, skip: true, evidence: String(why).slice(0, 150) });
const run = (args, cwd) => {
  try { return { out: execFileSync(process.execPath, args, { cwd: cwd || ROOT, encoding: "utf8" }), code: 0 }; }
  catch (e) { return { out: String((e && e.stdout) || "") + String((e && e.stderr) || ""), code: e.status == null ? 1 : e.status }; }
};

/* 报告要在本批内刷新 —— 它**只写这一个文件**（结构体检报告是机器产物，勿手改） */
const audit = run(["scripts/structure_audit.js", "--write"]);

/* ---------------- P1 ---------------- */
{
  const rep = read("docs/结构体检报告.md");
  add("P1", "消除反向依赖 / 拆环", /✓ 无反向依赖/.test(rep) && audit.code === 0,
    "structure_audit --write 退出码 " + audit.code + "；" + (rep.match(/✓ 无反向依赖[^\n]*/) || ["?"])[0]);
  const rootFiles = fs.readdirSync(ROOT).filter(f => fs.statSync(path.join(ROOT, f)).isFile());
  add("P1", "根目录只剩工程配置", rootFiles.length <= 12 && !rootFiles.includes("alerts_log.json") && !rootFiles.includes("vapid_keys.json"),
    rootFiles.length + " 个：" + rootFiles.join(","));
  const toolsDev = fs.readdirSync(path.join(ROOT, "tools/dev")).length;
  /* ★ 2026-10-12（用户拍板 A）：这一格原先钉 P1 当天的 `≤15`，而 P2–P7 又往 tools/dev 加了 10 个**都带活下游**的
   *   验证脚本 ⇒ 从 2026-10-03 起恒假红（28 > 15）。
   *   处置：① 把**零引用**的 3 个一次性脚本搬去 `archive/dev-scripts/`（判据 = 该目录自带的扫描器
   *   `node archive/dev-scripts/_scan_archived_refs.js --keep=<保留清单>`，实测这三个 HARD 0 / soft 0）；
   *   ② 剩下的按**实测**重钉（25 个 —— 每一个都至少有代码/命令表引用，判据写在 `archive/dev-scripts/INDEX.md`）。
   *   ⚠ 这是"记录既成事实"，不是放宽：数字仍是**紧的**（≤ 实测值），新增一个没活下游的脚本照样红。 */
  add("P1", "tools/dev 79 → ≤27（P1 目标 ≤15；2026-10-12 按实测重钉 25；2026-11-17 H1+H2 检验脚本 +2）", toolsDev <= 27, toolsDev + " 个（判据见 archive/dev-scripts/INDEX.md）");
  add("P1", ".editorconfig / .nvmrc / CI", exists(".editorconfig") && exists(".nvmrc") && exists("deploy/ci.sh"),
    [".editorconfig", ".nvmrc", "deploy/ci.sh"].map(f => f + "=" + exists(f)).join(" "));
  const pkg = JSON.parse(read("package.json")).scripts;
  add("P1", "npm run audit|check 可用", !!pkg.audit && !!pkg.check, "audit=" + pkg.audit + " ｜ check=" + String(pkg.check).slice(0, 70) + "…");
}

/* ---------------- P2 ---------------- */
{
  const core = read("src/core/picks_core.js").split("\n").length;
  const mods = fs.readdirSync(path.join(ROOT, "src/core")).filter(f => /^picks_.*\.js$/.test(f) && f !== "picks_core.js");
  add("P2", "picks_core 拆分（逐字节基线）", core < 6000 && mods.length >= 6,
    "picks_core=" + core + " 行；拆出 " + mods.length + " 个：" + mods.slice(0, 4).join(",") + "…");
  /* 冻结基线不在版本控制里（backups/ 不是源码）⇒ 缺了算跳过 */
  const FROZEN = "backups/pre_p2_data/baseline_picks_data.js";
  if (!exists(FROZEN)) {
    skip("P2", "产物与冻结基线逐字节一致", "冻结基线不在（" + FROZEN + "；backups/ 不随仓）—— 本项跳过");
  } else {
    const bd = run(["tools/byte_diff.js", FROZEN, "backups/pre_p2_data/frozen_data/picks_data.js", "--mask-time"]);
    add("P2", "产物与冻结基线逐字节一致", /✓ 归一化后逐字节一致/.test(bd.out), (bd.out.match(/sha256 [0-9a-f]+/) || ["?"])[0]);
  }
  const rep = read("docs/结构体检报告.md");
  add("P2", "未测模块断言（覆盖 0 缺口）", /测试文件里完全没提到\*\*的 src 模块（0\/\d+）：无/.test(rep),
    (rep.match(/测试文件里完全没提到[^\n]*/) || ["?"])[0]);
  const pages = ["storage_dashboard.html", "mobile.html", "auth.html"];
  const pageInfo = pages.map(f => {
    const t = read("public/" + f);
    return f + "=" + t.split("\n").length + "行/<style>" + (t.match(/<style/g) || []).length + "/<script内联" + (t.match(/<script(?![^>]*src=)/g) || []).length;
  });
  add("P2", "前端 HTML 继续拆（内联 script + style 都外链）", pages.every(f => {
    const t = read("public/" + f);
    return !/<style/.test(t) && !/<script(?![^>]*src=)/.test(t);
  }), pageInfo.join(" ｜ "));

  /* lint 只跑一次，两个 P2 项 + 一个 P3 项共用它的输出 */
  const lint = run(["scripts/lint.js"]);
  /* ★ 2026-09-27：lint **没跑通**时这两项的详情会印出「输出称 0 条」，读的人会以为"规则集没了" ——
   *   真实原因是 lint 自己红了（实测：AGENTS.md 超字节预算时这两项都报"0 条/0 处"）。
   *   ⇒ 详情里先说清"lint 未跑通 + 退出码"，再说解析结果。 */
  const lintBad = lint.code === 0 ? "" : "⚠ lint 退出码 " + lint.code + "（未跑通）⇒ 本项无法判定，先修 lint：";
  add("P2", "内联 on* 清零 + CSP 前置满足", /内联 on\* = 0（页面与合并源都是）/.test(lint.out) && lint.code === 0,
    lintBad + (lint.out.match(/内联 on\* 共 \d+ 处[^\n]*/) || ["?"])[0]);
  add("P2", "CSP 已收紧为强制", /"Content-Security-Policy":/.test(read("server.js")) && !/"Content-Security-Policy-Report-Only":/.test(read("server.js")),
    "server.js 头名 = Content-Security-Policy，无 -Report-Only");

  /* ---------------- P3 里需要 lint 输出的那一项 ---------------- */
  /* ★ 规则集从 lint 的**实际输出**里推导（不再硬编码清单 —— 硬编码的那份在 lint 加到第 6 条时就过期了） */
  const declared = (lint.out.match(/lint 全部通过（(\d+) 条规则：([^）]+)）/) || []);
  const declaredN = declared[1] ? parseInt(declared[1], 10) : 0;
  const listedN = declared[2] ? declared[2].split("/").map(s => s.trim()).filter(Boolean).length : 0;
  const headings = (read("scripts/lint.js").match(/log\("[①-⑩]/g) || []).length;
  add("P3", "自研 lint 规则集（自推导）", lint.code === 0 && declaredN >= 6 && declaredN === listedN && declaredN === headings,
    lintBad + "输出称 " + declaredN + " 条 / 列出 " + listedN + " 条 / lint.js 有 " + headings + " 个规则标题" + (declared[2] ? "：" + declared[2] : ""));
}
{
  add("P3", "roadmap 按季归档", exists("docs/roadmap/2026-Q3.md") && exists("scripts/archive_roadmap.js"),
    "docs/roadmap/2026-Q3.md=" + (exists("docs/roadmap/2026-Q3.md") ? read("docs/roadmap/2026-Q3.md").split("\n").length + " 行" : "缺"));
  add("P3", "数据/产物清理脚本", exists("scripts/cleanup.js"), "scripts/cleanup.js=" + (exists("scripts/cleanup.js") ? read("scripts/cleanup.js").split("\n").length + " 行（dry-run 默认）" : "缺"));
  const rep = read("docs/结构体检报告.md");
  add("P3", "CLI 入口清单", /## 七、CLI 入口清单/.test(rep), (rep.match(/共 \*\*\d+\*\* 个入口文件/) || ["?"])[0]);
  /* ★ 原版是空转断言（script 开头先 --write，再断言 mtime ≥ 某源码文件 ⇒ 永远成立）。
   *   改成"报告 mtime ≥ 本次运行开始时刻" ⇒ 真正验证了**这一批里确实重新生成过**。 */
  const mtime = fs.statSync(path.join(ROOT, "docs/结构体检报告.md")).mtimeMs;
  add("P3", "每批刷新报告（真验证）", mtime >= startedAt - 2000,
    "报告 mtime " + new Date(mtime).toISOString().slice(11, 19) + " ≥ 本次开始 " + new Date(startedAt).toISOString().slice(11, 19));
}

/* ---------------- 输出 ---------------- */
const pad = (s, n) => { let x = String(s); while (x.length < n) x += " "; return x; };
console.log("========== dsh 工程结构不变量验收（16 项机器证据）==========\n");
let fail = 0, skips = 0;
for (const g of ["P1", "P2", "P3"]) {
  console.log("【" + g + "】");
  rows.filter(r => r.group === g).forEach(r => {
    if (r.skip) skips++;
    else if (!r.ok) fail++;
    console.log("  " + (r.skip ? "○" : (r.ok ? "✓" : "✗")) + " " + pad(r.item, 34) + r.evidence);
  });
  console.log("");
}
console.log(fail
  ? "✗ " + fail + " 项未过 / 共 " + rows.length + " 项"
  : "✓ 全部通过（" + (rows.length - skips) + " 项" + (skips ? "，另有 " + skips + " 项跳过" : "") + "）");
process.exit(fail ? 1 : 0);
