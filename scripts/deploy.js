#!/usr/bin/env node
/* =============================================================================
 * scripts/deploy.js — 本地 → 生产的一键发布（**手动**；本轮不注册自动任务）
 *
 * 为什么要有它（2026-11-10）：
 *   生产 /opt/dashboard 被清空后，恢复要同时带**代码 + 本地业务数据**；手工执行
 *   pack/scp/备份/unzip/重启/验证 六步，每一步都有"做了一半"的坑（2026-10-04 就是
 *   解压时没排除/没放行对 data/，把生产账本换成了开发机副本）。本脚本把六步固定成
 *   一条命令，并在**发布前**用数据新鲜度门确认"本地这份真的是最新的"。
 *
 * 四种模式：
 *   （默认）--with-data   整包：代码 + 本地业务数据；解压**不排除** data/
 *            --code-only  只发代码；data/ 走旧的「排除 + 单独解 3 个入版本文件」
 *            --data-only  只把包里的 data/ 覆盖到生产（代码不动）
 *            --restore    只允许用于**空的** /opt/dashboard；可配 --restore-user-state
 *                         把 memo/ai_news/market_latest/market_prev 作为**恢复种子**单独 scp
 *                          （它们不在 zip 里；正常发布不碰生产用户态）
 *   --rollback           用 /opt/dashboard-backup-* 里的最新一份整目录回滚
 *
 * 纪律（与 AGENTS.md 一致）：
 *   · 不做 `--skip-check` / `--allow-dirty`：起点必须干净、`npm run check` 必须绿；
 *   · `git status` 不干净、数据不同日、上传哈希不一致 ⇒ **在停止生产服务之前**就中止；
 *   · 任何一步失败都打印"现在在哪一步、备份在哪"，不会假装成功；
 *   · 本文件不 push、不 reset --hard，也不删生产备份（回滚由人触发）。
 *
 * 用法：
 *   node scripts/deploy.js --dry
 *   node scripts/deploy.js --restore --restore-user-state
 *   node scripts/deploy.js --data-only
 *   node scripts/deploy.js --rollback
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const DIR = path.resolve(__dirname, "..");
const DATA = require("../data_root.js").DATA;
const DT = require("../tools/deploy_data.js");
const DIST = path.join(DIR, "dist");
const DEFAULT_HOST = process.env.DSH_DEPLOY_HOST || "root@47.116.72.228";

const KNOWN = ["--dry", "--restore", "--restore-user-state", "--with-data", "--code-only", "--data-only", "--slim", "--host", "--rollback", "--help", "-h"];
if (require.main === module) {
  const g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
    "用法：node scripts/deploy.js [--dry] [--restore [--restore-user-state]] [--with-data|--code-only|--data-only] [--slim] [--host=user@host] [--rollback]");
  if (g.exit !== null) process.exit(g.exit);
}

/* ---------- 参数（纯函数；测试只调这个，不触网） ---------- */
function parseArgs(argv) {
  const a = (argv || []).map(String), o = {
    dry: false, restore: false, restoreUserState: false, codeOnly: false, dataOnly: false,
    slim: false, rollback: false, host: DEFAULT_HOST
  };
  const has = n => a.indexOf(n) >= 0;
  const val = n => { const eq = a.filter(x => x.indexOf(n + "=") === 0)[0]; if (eq) return eq.slice(n.length + 1); const i = a.indexOf(n); return i >= 0 ? a[i + 1] : ""; };
  o.dry = has("--dry");
  o.restore = has("--restore");
  o.restoreUserState = has("--restore-user-state");
  o.codeOnly = has("--code-only");
  o.dataOnly = has("--data-only");
  o.slim = has("--slim");
  o.rollback = has("--rollback");
  o.host = val("--host") || DEFAULT_HOST;
  const errs = [];
  if (o.codeOnly && (o.dataOnly || o.restore)) errs.push("--code-only 不能与 --data-only/--restore 同用");
  if (o.dataOnly && o.restore) errs.push("--data-only 不能与 --restore 同用");
  if (o.restoreUserState && !o.restore) errs.push("--restore-user-state 只能与 --restore 同用");
  if (o.rollback && (o.restore || o.dataOnly || o.codeOnly || o.restoreUserState)) errs.push("--rollback 不能与发布模式同用");
  return { opts: o, errors: errs };
}

/* ---------- 本地前置（可注入 run，测试不触网） ---------- */
function run(cmd, args, opts) {
  return execFileSync(cmd, args, Object.assign({ cwd: DIR, encoding: "utf8" }, opts || {}));
}

/** 解析 `git status --porcelain`：唯一允许脏的是**生成报告** `docs/结构体检报告.md`
 *  （`npm run acceptance` 每次 check 都会重写它；它**不随包**，不是人的活）。
 *  其它任何改动都阻塞发布。返回 `{lines, report, blocking}`。
 *  ⚠ 调用方用 `git -c core.quotepath=false` 取状态：否则中文路径是八进制转义，匹配不到。 */
function dirtyFindings(status) {
  const lines = String(status || "").split(/\r?\n/).filter(l => l.trim());
  const paths = lines.map(l => l.replace(/^..\s*/, "").replace(/^"|"$/g, "").trim());
  const report = [], blocking = [];
  lines.forEach((l, i) => {
    if (paths[i] === "docs/结构体检报告.md") report.push(l);
    else blocking.push(l);
  });
  return { lines: lines, report: report, blocking: blocking };
}

function preflight(o, deps) {
  const d = deps || {};
  const runFn = d.run || run;
  const problems = [], notes = [];
  const gitStatus = () => runFn("git", ["-c", "core.quotepath=false", "status", "--porcelain"], { encoding: "utf8" });
  let status = "";
  try { status = gitStatus(); } catch (e) { return { ok: false, problems: ["读不到 git status：" + e.message], notes: notes }; }
  const before = dirtyFindings(status);
  if (before.blocking.length) problems.push("工作区不干净（先提交/清理再发布）：\n" + before.blocking.join("\n"));
  if (!d.skipCheck) {
    try { runFn(d.npmCmd || (process.platform === "win32" ? "npm.cmd" : "npm"), ["run", "check"], { stdio: "inherit", shell: process.platform === "win32" }); }
    catch (e) { return { ok: false, problems: problems.concat(["npm run check 未过（exit " + (e.status == null ? "?" : e.status) + "）——门禁不绿不发布"]), notes: notes }; }
    try {
      const after = dirtyFindings(gitStatus());
      if (after.blocking.length) problems.push("npm run check 之后工作区变脏（除生成报告外的改动必须先提交）：\n" + after.blocking.join("\n"));
      else if (after.report.length) notes.push("check 重写了生成报告 docs/结构体检报告.md（不随包，已忽略；建议随后提交）");
    } catch (e) { problems.push("check 之后读不到 git status：" + e.message); }
  }
  if (o.c && o.c.withData) {
    const fr = DT.readFreshness(DATA);
    if (!fr.ok) problems.push("本地数据不是最新的（发布包里会带旧数据）⇒ 先跑 `" + fr.fix + "`：\n    - " + fr.problems.join("\n    - "));
    else {
      notes.push("数据新鲜度：日线末日 " + fr.values.barsLast + " / picks 头部 " + fr.values.picksBars + " / 连榜最新 " + fr.values.picksLogLast + " / 快照 " + fr.values.marketDate);
      (fr.notes || []).forEach(n => notes.push(n));
    }
  }
  return { ok: problems.length === 0, problems: problems, notes: notes };
}

/* ---------- 远端脚本（prepare / start / rollback；纯字符串，测试可读） ---------- */
function remoteScript(phase, o) {
  const mode = o.mode || "with-data";
  const zip = "/opt/dashboard-deploy-new.zip";
  const head = "set -u\ncd /opt/dashboard 2>/dev/null || { echo 'FATAL: /opt/dashboard missing'; exit 1; }\n";
  const stop = "systemctl stop dashboard.service >/dev/null 2>&1 || true\n" +
    "for i in 1 2 3 4 5 6 7 8 9 10; do ss -ltn 2>/dev/null | grep -q ':8008' || break; sleep 1; done\n";
  const start = "systemctl start dashboard.service || { echo 'FATAL: start failed'; journalctl -u dashboard -n 60 --no-pager; exit 1; }\n" +
    "code=\"\"; for i in $(seq 1 60); do code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8008/ 2>/dev/null || true); [ \"$code\" = \"302\" ] && break; sleep 1; done\n" +
    "[ \"$code\" = \"302\" ] || { echo \"FATAL: HTTP $code after start\"; journalctl -u dashboard -n 80 --no-pager; exit 1; }\n" +
    "echo \"HTTP=$code\"; systemctl is-active dashboard.service; systemctl show dashboard.service -p NRestarts --value; free -m | head -3; grep -oE 'dsh-shell-v[0-9]+' public/sw.js 2>/dev/null || true\n";
  if (phase === "rollback") {
    return "set -u\n" +
      "b=$(ls -1dt /opt/dashboard-backup-* 2>/dev/null | head -1 || true)\n" +
      "[ -n \"$b\" ] || { echo 'FATAL: no /opt/dashboard-backup-* found'; exit 1; }\n" +
      "echo \"rollback from $b\"\n" +
      "systemctl stop dashboard.service >/dev/null 2>&1 || true\n" +
      "rm -rf /opt/dashboard && cp -a \"$b\" /opt/dashboard || { echo 'FATAL: restore copy failed'; exit 1; }\n" +
      "systemctl start dashboard.service || { echo 'FATAL: start after rollback failed'; journalctl -u dashboard -n 60 --no-pager; exit 1; }\n" +
      "for i in $(seq 1 60); do c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8008/ 2>/dev/null || true); [ \"$c\" = \"302\" ] && break; sleep 1; done\n" +
      "echo \"HTTP=$c\"; systemctl is-active dashboard.service\n";
  }
  if (phase === "prepare") {
    let s = head + "TS=$(date +%Y%m%d-%H%M%S)\n" +
      "if [ -n \"$(ls -A /opt/dashboard 2>/dev/null || true)\" ]; then cp -a /opt/dashboard \"/opt/dashboard-backup-$TS\" || { echo 'FATAL: backup failed'; exit 1; }; echo \"backup=/opt/dashboard-backup-$TS\"; du -sh \"/opt/dashboard-backup-$TS\" 2>/dev/null || true; else echo 'backup=skipped (target empty)'; fi\n" +
      stop;
    if (mode === "code-only") {
      s += "unzip -O UTF-8 -o -q " + zip + " -d /opt/dashboard -x 'data/*' || { echo 'FATAL: unzip (code-only) failed'; systemctl start dashboard.service >/dev/null 2>&1 || true; exit 1; }\n" +
        "unzip -O UTF-8 -o -q " + zip + " -d /opt/dashboard 'data/presets.js' 'data/us_data.js' 'data/futures_data.js' || { echo 'FATAL: unzip (versioned data) failed'; systemctl start dashboard.service >/dev/null 2>&1 || true; exit 1; }\n";
    } else if (mode === "data-only") {
      s += "TMP=$(mktemp -d) || exit 1\n" +
        "unzip -O UTF-8 -o -q " + zip + " -d \"$TMP\" || { echo 'FATAL: unzip (data-only) failed'; rm -rf \"$TMP\"; systemctl start dashboard.service >/dev/null 2>&1 || true; exit 1; }\n" +
        "mkdir -p /opt/dashboard/data && cp -a \"$TMP/data/.\" /opt/dashboard/data/ || { echo 'FATAL: copy data failed'; rm -rf \"$TMP\"; systemctl start dashboard.service >/dev/null 2>&1 || true; exit 1; }\n" +
        "rm -rf \"$TMP\"\n";
    } else {
      s += "unzip -O UTF-8 -o -q " + zip + " -d /opt/dashboard || { echo 'FATAL: unzip failed'; systemctl start dashboard.service >/dev/null 2>&1 || true; exit 1; }\n";
    }
    s += "node tools/pack_deploy.js --check || { echo 'FATAL: pack_deploy --check failed after unzip'; systemctl start dashboard.service >/dev/null 2>&1 || true; exit 1; }\n" +
      "echo 'prepare=ok'\n";
    return s;
  }
  if (phase === "start") {
    return head + start + "echo 'start=ok'\n";
  }
  throw new Error("unknown phase: " + phase);
}

/* ---------- 上传 / 远端执行 ---------- */
function ssh(host, script, opts) {
  return execFileSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host, "bash -s"],
    Object.assign({ cwd: DIR, encoding: "utf8", input: script }, opts || {}));
}
function scp(host, file, remote) {
  return execFileSync("scp", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", file, host + ":" + remote], { cwd: DIR, encoding: "utf8" });
}
function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/* ---------- 主流程 ---------- */
function main() {
  const p = parseArgs(process.argv.slice(2));
  if (p.errors.length) { console.error("✗ 参数冲突：\n  - " + p.errors.join("\n  - ")); process.exit(2); }
  const o = p.opts;
  o.mode = o.rollback ? "rollback" : (o.codeOnly ? "code-only" : (o.dataOnly ? "data-only" : "with-data"));
  o.c = { withData: o.mode === "with-data" || o.mode === "data-only" };
  o.restore = o.restore || false;

  console.log("=== deploy (" + o.mode + (o.restore ? " · restore" : "") + ") → " + o.host + " ===");
  if (o.rollback) {
    const s = remoteScript("rollback", o);
    if (o.dry) { console.log("[dry] remote rollback:\n" + s); return; }
    console.log(ssh(o.host, s, { stdio: ["pipe", "inherit", "inherit"] }));
    return;
  }

  /* --restore 只允许用于空目录：先问远端，别等备份完才发现要覆盖用户态。 */
  if (o.restore) {
    const probe = "n=$(find /opt/dashboard/data -mindepth 1 2>/dev/null | head -1); echo \"${n:-EMPTY}\"\n";
    const out = String(o.dry ? "EMPTY (dry)" : ssh(o.host, probe)).trim();
    if (out && out !== "EMPTY" && out.indexOf("EMPTY (dry)") !== 0) {
      console.error("✗ --restore 的目标 data/ 不是空的（" + out + "）⇒ 拒绝覆盖用户态；普通发布请用 --with-data，回滚请用 --rollback");
      process.exit(1);
    }
    console.log("  目标 data/ 为空 ⇒ restore 模式可用");
  }

  const fr = preflight(o, { skipCheck: false });
  fr.notes.forEach(n => console.log("  · " + n));
  if (!fr.ok) { console.error("\n✗ 前置未过：\n  - " + fr.problems.join("\n  - ")); process.exit(1); }

  /* 打包：pack_deploy 自己会再做一遍完整性校验 */
  if (!fs.existsSync(DIST)) fs.mkdirSync(DIST, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const out = path.join(DIST, "dashboard-deploy-" + stamp + ".zip");
  const packArgs = [path.join(DIR, "tools", "pack_deploy.js"), "--out", out];
  if (o.codeOnly) packArgs.push("--code-only");
  if (o.slim) packArgs.push("--slim");
  if (o.dry) {
    console.log("\n[dry] pack:", process.execPath, packArgs.join(" "));
    console.log("\n[dry] remote prepare:\n" + remoteScript("prepare", o));
    console.log("\n[dry] remote start:\n" + remoteScript("start", o));
    const seed = o.restoreUserState ? DT.restoreSeed(DATA) : [];
    if (seed.length) console.log("\n[dry] seed scp:\n" + seed.map(s => "  scp " + s.file + " " + o.host + ":data/" + s.rel).join("\n"));
    return;
  }
  execFileSync(process.execPath, packArgs, { cwd: DIR, stdio: "inherit" });
  const localHash = sha256(out);
  console.log("  本地包：" + out + " · " + (fs.statSync(out).size / 1048576).toFixed(2) + "MB · sha256 " + localHash);

  /* 上传 + 逐字符哈希（不改 /opt/dashboard-deploy.zip，留作回滚/对比） */
  scp(o.host, out, "/opt/dashboard-deploy-new.zip");
  const remoteHash = String(ssh(o.host, "sha256sum /opt/dashboard-deploy-new.zip\n")).trim().split(/\s+/)[0];
  if (remoteHash !== localHash) { console.error("✗ 上传哈希不一致：本地 " + localHash + " / 远端 " + remoteHash); process.exit(1); }
  console.log("  ✓ 上传哈希一致");

  /* Phase 1: stop + backup + unzip + pack --check */
  console.log("\n=== 远端 prepare（stop → backup → unzip → check）===");
  const prep = ssh(o.host, remoteScript("prepare", o), { stdio: ["pipe", "inherit", "inherit"] });
  /* Phase 1b: 恢复种子（只在 --restore --restore-user-state 时；zip 内没有它们） */
  if (o.restoreUserState) {
    const seed = DT.restoreSeed(DATA);
    for (const s of seed) {
      const txt = fs.readFileSync(s.file, "utf8");
      try { JSON.parse(txt); } catch (e) { console.error("✗ 种子文件不是合法 JSON：" + s.file + "（" + e.message + "）"); process.exit(1); }
      console.log("  scp 种子 " + s.rel + "（" + (s.bytes / 1024).toFixed(1) + "KB）");
      scp(o.host, s.file, "/opt/dashboard/data/" + s.rel);
    }
    if (!seed.length) console.log("  ⚠ 没有找到可恢复的种子文件（memo/ai_news/market_latest/market_prev）");
  }
  /* Phase 2: start + wait + verify */
  console.log("\n=== 远端 start（启动 → 等 302 → 打印 NRestarts/free/sw）===");
  const started = ssh(o.host, remoteScript("start", o), { stdio: ["pipe", "inherit", "inherit"] });
  console.log("\n✓ 发布完成。回滚命令：node scripts/deploy.js --rollback");
}

if (require.main === module) {
  try { main(); } catch (e) { console.error("✗ deploy 异常：" + (e && e.message || e)); process.exit(1); }
}

module.exports = { parseArgs, preflight, dirtyFindings, remoteScript, sha256 };
