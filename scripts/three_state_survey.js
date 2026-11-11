#!/usr/bin/env node
/* =============================================================================
 * three_state_survey.js — 「自检在三态下逐态一致吗」的**常驻普查工具**（N212）
 *
 * 为什么要有它：N190–N209 这一整条线修的都是"**判据的靶子耦合数据/环境**"（数据缺一份 ⇒
 *   套件崩、或少跑几条、或判决不同），而**量它的手段此前每轮都是临时写一遍**（我在 N205/N206/N207/N209
 *   各手写了一个探针脚本、跑完就删）⇒ ① 结论没法复现，② 每轮重写容易量错（实测踩过：把夹具目录删了之后
 *   拿一个**空目录**当"未生成口径"，数字全不对）。
 * 口径（与 `test/test_data_state_counts.js` **同一份实现** —— 本文件导出 `buildFixture`/`runSuite`，
 *   那套件直接复用，不许两处各写一份"什么算未生成/部署口径"）：
 *   ① 本机数据根（不设 `DSH_DATA_DIR`）
 *   ② **未生成口径**：只放 `git ls-files data` 的那几个**跟踪**数据文件（全新 `git clone` 的样子）
 *   ③ **部署/slim 口径**：只放 `tools/pack_deploy.js` 的 `DATA` 里 `data/` 下的那些（部署包的样子）
 * 判据：三态**项数逐个相等**且都 exit 0（项数由套件自己打印）。
 *
 * 用法：
 *   node scripts/three_state_survey.js                     # 全部套件（≈10 分钟）
 *   node scripts/three_state_survey.js --suites=test_ai.js # 只看几套（逗号分隔）
 *   node scripts/three_state_survey.js --slim=/opt/dashboard/data   # 把**真部署目录**当第三态
 *   node scripts/three_state_survey.js --json              # 机器面
 * 退出码：0 = 全部一致且都 exit 0 · 1 = 有不一致/没跑通 · 2 = 参数错
 * ⚠ **不进 `npm run check`**（10 分钟太贵；`check` 里由 `test_data_state_counts.js` 覆盖其中最贵的 11 套）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const { parseCount, suiteListFrom } = require(path.join(ROOT, "scripts", "assert_counts.js"));

/** 单个套件跑一次：返回 {code, out, why}（**不许抛** —— 崩了也是要如实报的结果）
 *   ★ N223：`why` = **失败原因**（`e.code` / `e.signal` / `e.status` / `e.message` 头一行）——
 *   旧实现只回 `{code, out}`，于是 **spawn 层失败**（Windows 偶发 EPERM/EBUSY、被 OOM 杀掉）与
 *   「套件自己崩了」在结果上**长得一模一样**：`e.stdout`/`e.stderr` 常常是空的 ⇒ 调用方只看到
 *   `exit 1` + 「解析不出」，**事后无法归因**。实测 2026-09-30：`npm run check` 就这样红过一次
 *   （`test_picks_split.js` 未生成口径），单跑同一条命令 18/18 全绿、36 次 hammer 也不复现 ⇒ 只能靠原因字段。 */
function runSuite(rel, env) {
  /* 一眼看得懂的原因：异常对象自带的错误行优先（`Error: Cannot find module …`），否则退到第一条非堆栈行。
   *   ⚠ 只取**一条**且截断 200 字：这段会进「✗ … ⇒ 原因：」那一行，不是给人读整段 stderr 的。 */
  const fault = (s) => {
    const L = String(s || "").split("\n").map(x => x.trim()).filter(Boolean);
    return String((L.filter(x => /^[A-Za-z_$]*Error\b/.test(x))[0] || L.filter(x => !/^at /.test(x) && !/^\^+$/.test(x) && !/^Node\.js v/.test(x))[0] || "")).slice(0, 200);
  };
  try { return { code: 0, out: execFileSync(process.execPath, [rel], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, env: env || process.env }), why: "" }; }
  catch (e) {
    return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || ""),
      why: [e.code || "", e.signal ? "signal " + e.signal : "", e.status == null ? "**没有退出码**（spawn 层失败 / 被杀 / maxBuffer 超限）" : "exit " + e.status,
        fault(e.stderr) || String(e.message || "").split("\n")[0].slice(0, 160)].filter(Boolean).join(" · ") };
  }
}
/** ★ N284：三态结论必须**分三档**（此前只有"一致/不一致"两档 ⇒ 两种误读）：
 *   ① 「**三态同因红**」＝ 三态**项数相同**且**退出码相同且非 0** ⇒ 与数据态**无关**（多半是代码/测试本身红了）——
 *      旧标签把它印成「★不一致」，读的人会去比对三态差异、白找数据态的锅（2026-09-30 实测：25 套里 2 套正是这种，
 *      而它们只是我当时改了一半的代码）。
 *   ② 「本机红、另两态绿且项数相同」—— 旧 `same` 判据**不查本机退出码**（`bare.code===0 && slim.code===0` 而已），
 *      于是这种形态会被印成「一致✓」，与本文件抬头写的判据「三态项数逐个相等**且都 exit 0**」自相矛盾。
 *   @param {{n:*,code:number}} a 本机 · b 未生成口径 · c 部署口径
 *   @returns {"same"|"allRed"|"mismatch"} */
function verdictOf(a, b, c) {
  const s = [a, b, c];
  if (s.every(x => x && x.code === 0 && x.n != null) && a.n === b.n && a.n === c.n) return "same";
  if (s.every(x => x && x.n != null && x.n === a.n && x.code === a.code && x.code !== 0)) return "allRed";
  return "mismatch";
}
/** 造一个"数据不全"的数据根：`files` 从本仓 `data/` 拷（缺的就空着），外加几个空存档目录 */
function buildFixture(files, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  files.forEach(f => { try { fs.copyFileSync(path.join(ROOT, "data", f), path.join(dir, f)); } catch (e) { } });
  ["history", "cross", "news", "sentiment"].forEach(x => fs.mkdirSync(path.join(dir, x), { recursive: true }));
  return dir;
}
/** 两个夹具口径的**文件清单**（唯一真相源：`git ls-files data` 与 `pack_deploy.DATA`） */
function fixtureFileLists() {
  const tracked = execFileSync("git", ["ls-files", "data"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n")
    .filter(Boolean).map(s => s.replace(/^data\//, ""));
  const slim = (require(path.join(ROOT, "tools", "pack_deploy.js")).DATA || [])
    .filter(f => f.indexOf("data/") === 0).map(f => f.slice(5))
    /* ★ 2026-11-11：补链的「待日线」名单在 RUNTIME_OPTIONAL（随包有则带、缺则服务器重生成），
     *   但它**参与 test_dashboard 的覆盖判据**；不放进来，部署口径会把待日线新股算成缺口 ⇒ 三态项数不一致。 */
    .concat(["pool_pending.json"]);
  return { tracked: tracked, slim: slim };
}
/** 普查：返回 {rows:[{suite, full, bare, slim, same}], same:bool} */
function survey(opts) {
  const o = opts || {};
  const tmpBase = path.join(os.tmpdir(), "dshtri-" + process.pid + "-" + Math.random().toString(36).slice(2, 8));
  const lists = fixtureFileLists();
  const bareDir = o.bare || buildFixture(lists.tracked, tmpBase + "-bare");
  const slimDir = o.slim || buildFixture(lists.slim, tmpBase + "-slim");
  /* ⚠ 默认清单**排除 `test_data_state_counts.js` 自己**：它跑的就是这套口径（11 套 × 三态）⇒ 收进来是**递归**、
   *   白烧 ≈1 分钟，而且它的三态一致性正是由它自己那 18 项在守。口径因此与文档/`ci.sh` 抬头那句"25 个套件"一致。 */
  const all = suiteListFrom(require(path.join(ROOT, "package.json")));
  const rows = (o.suites || all.filter(s => !/test_data_state_counts\.js$/.test(s))).map(s => {
    const full = runSuite(s, null);
    const b = runSuite(s, Object.assign({}, process.env, { DSH_DATA_DIR: bareDir }));
    const d = runSuite(s, Object.assign({}, process.env, { DSH_DATA_DIR: slimDir }));
    const row = { suite: s, lists: lists,
      full: { n: parseCount(full.out), code: full.code, why: full.why },
      bare: { n: parseCount(b.out), code: b.code, why: b.why },
      slim: { n: parseCount(d.out), code: d.code, why: d.why } };
    row.verdict = verdictOf(row.full, row.bare, row.slim);   /* ★ N284：三档（same / allRed / mismatch），见 `verdictOf` */
    row.same = row.verdict === "same";
    return row;
  });
  /* 夹具一般在返回前就被删了 ⇒ 数量必须**在删之前**数好带出去（否则打印时读到"?"——实测踩过一次） */
  const cntJs = d => { try { return fs.readdirSync(d).filter(f => /\.js$/.test(f)).length; } catch (e) { return "?"; } };
  const counts = { bare: cntJs(bareDir), slim: cntJs(slimDir) };
  if (!o.keep) { if (!o.bare) fs.rmSync(bareDir, { recursive: true, force: true }); if (!o.slim) fs.rmSync(slimDir, { recursive: true, force: true }); }
  return { rows: rows, bareDir: bareDir, slimDir: slimDir, bareCount: counts.bare, slimCount: counts.slim, same: rows.every(r => r.same) };
}
function main() {
  const args = process.argv.slice(2);
  const opt = a => (args.filter(x => x.indexOf("--" + a + "=") === 0)[0] || "").split("=").slice(1).join("=");
  const SUITES = opt("suites"), JSONOUT = args.indexOf("--json") >= 0, KEEP = args.indexOf("--keep") >= 0;
  if (args.some(a => /^--(?!suites=|bare=|slim=|json|keep)/.test(a))) { console.log("参数不认识：" + args.join(" ")); process.exit(2); }
  /* ⚠ `--suites=test_ai.js` 与 `test/test_ai.js` 都认，且**不存在就退 2** ——
   *   否则拼错的名字会被当成"三态都不一致"（实测：写成 `test_ai.js` ⇒ 三次 MODULE_NOT_FOUND ⇒ 假不一致）。 */
  const suitesIn = SUITES ? SUITES.split(",").map(s => s.trim()).filter(Boolean).map(s => (/^test\//.test(s) ? s : "test/" + s)) : null;
  const missing = (suitesIn || []).filter(s => !fs.existsSync(path.join(ROOT, s)));
  if (missing.length) { console.log("套件不存在：" + missing.join("、") + "（写 `test_x.js` 或 `test/test_x.js` 都认）"); process.exit(2); }
  const r = survey({ bare: opt("bare") || null, slim: opt("slim") || null, keep: KEEP, suites: suitesIn });
  if (JSONOUT) { console.log(JSON.stringify({ same: r.same, bareDir: r.bareDir, slimDir: r.slimDir, rows: r.rows }, null, 1)); }
  else {
    console.log("=== 三态项数普查（" + (r.rows.length) + " 个套件）===");
    console.log("② 未生成口径：" + r.bareDir + "（" + r.bareCount + " 个数据文件；跟踪清单 " + r.rows[0].lists.tracked.length + " 个）");
    console.log("③ 部署口径：" + r.slimDir + "（" + r.slimCount + " 个数据文件；包清单 " + r.rows[0].lists.slim.length + " 个）");
    r.rows.forEach(x => {
      const f = y => (y.n == null ? "?" : y.n) + "/" + y.code;
      console.log(["  " + x.suite, "本机 " + f(x.full), "未生成 " + f(x.bare), "部署 " + f(x.slim),
        x.verdict === "same" ? "一致✓" : (x.verdict === "allRed" ? "✗三态同红（与数据态无关）" : "★不一致（数据态相关）")].join("  |  "));
    });
    const bad = r.rows.filter(x => !x.same), allRed = bad.filter(x => x.verdict === "allRed"), mis = bad.filter(x => x.verdict === "mismatch");
    console.log("\n套件数 " + r.rows.length + " · 三态一致 " + (r.rows.length - bad.length) + " · 数据态相关不一致 " + mis.length +
      " · **三态同红** " + allRed.length + "（与数据态无关 —— 先看套件自己那份 why）");
    mis.forEach(x => console.log("  ✗ " + x.suite + " 本机 " + x.full.n + "/" + x.full.code + " · 未生成 " + x.bare.n + "/" + x.bare.code + " · 部署 " + x.slim.n + "/" + x.slim.code +
      " ⇒ 原因：" + [["本机", x.full], ["未生成", x.bare], ["部署", x.slim]].filter(y => y[1].code !== 0 || y[1].n == null).map(y => y[0] + "：" + (y[1].why || "（没记到原因）")).join(" ／ ")));   /* ★ N223：不一致时必须给**原因**，不能只给一个数 */
    allRed.forEach(x => console.log("  ✗ " + x.suite + " 三态**同因**：项数都是 " + x.full.n + "、退出码都是 " + x.full.code +
      " ⇒ **不是**三态不一致（数据态无关）：先修这份 why —— " + String(x.full.why || "（没记到原因）").slice(0, 200)));
  }
  process.exit(r.same ? 0 : 1);
}
/* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**跑套件之前**。 */
if (require.main === module) { const KNOWN = ["--json", "--keep", "--slim", "--suites", "--help", "-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/three_state_survey.js [--suites=a,b] [--slim=<真部署目录>] [--keep=N] [--json]"); if (_g.exit !== null) process.exit(_g.exit); main(); }
module.exports = { runSuite, buildFixture, fixtureFileLists, survey, verdictOf };
