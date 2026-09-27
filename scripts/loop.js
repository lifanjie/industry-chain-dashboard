#!/usr/bin/env node
/* =============================================================================
 * scripts/loop.js — Loop Engineering 的命令行入口（自主更新与完善看板的那台发动机）
 *
 * 它做的一件事：**把"看板现在哪里不对"变成"改了什么、验过没有、记账在哪"**。
 * 设计契约见 `docs/LoopEngineering方案.md`（观测面 / 诊断规则 / 动作白名单 /
 * 验证阶梯 / 自主权红线 / 收敛判据）。这个文件只负责三件事：
 *
 *   ① 解析参数（并**拒绝**不认识的参数 —— 静默忽略拼错的参数是自动化最阴的坑）；
 *   ② 取一次 `/api/health`（可选）与 `close_chain` 的 STEPS 表当观测输入；
 *   ③ 调 `src/core/loop_core.js` 跑轮，打印人看的摘要或 `--json` 给机器。
 *
 * 常用：
 *   node scripts/loop.js --once --dry                       # 只看诊断与计划（不写任何文件）
 *   node scripts/loop.js --once --focus=data                # 只做数据自愈
 *   node scripts/loop.js --once --auto-commit               # 全自主一轮（绿了提交）
 *   node scripts/loop.js --rounds=5 --every=30 --budget=40  # 无人值守连做 5 轮
 *   node scripts/loop.js --status                           # 看台账
 *   node scripts/loop.js --list-actions                     # 看动作白名单与风险档
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = require("../data_root.js").ROOT;
const DATA = require("../data_root.js").DATA;

const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const VAL = (n, d) => {
  const eq = args.filter(a => a.indexOf(n + "=") === 0)[0];
  if (eq) return eq.slice(n.length + 1);
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] && args[i + 1][0] !== "-" ? args[i + 1] : d;
};
const NUM = (n, d) => { const v = VAL(n, null); if (v == null) return d; const x = Number(v); return isFinite(x) ? x : d; };

/* ---------- 认识的参数（其余一律拒绝） ---------- */
const KNOWN = ["--once", "--rounds", "--every", "--budget", "--dry", "--auto-commit",
  "--focus", "--skip", "--agent-cmd", "--allow-baseline-update", "--revert-untracked",
  "--health-url", "--deep", "--json", "--status", "--list-actions", "--dir", "--days",
  "--recent-days", "--quiet", "--help", "-h"];

function parse() {
  const o = {
    rounds: NUM("--rounds", null), every: NUM("--every", 0), budget: NUM("--budget", null),
    dry: HAS("--dry"), autoCommit: HAS("--auto-commit"), deep: HAS("--deep"),
    focus: (VAL("--focus", "") || "").split(",").map(s => s.trim()).filter(Boolean),
    skip: (VAL("--skip", "") || "").split(",").map(s => s.trim()).filter(Boolean),
    agentCmd: VAL("--agent-cmd", null), allowBaselineUpdate: HAS("--allow-baseline-update"),
    revertUntracked: HAS("--revert-untracked"),
    healthUrl: VAL("--health-url", null), json: HAS("--json"), quiet: HAS("--quiet"),
    dir: VAL("--dir", DATA), days: NUM("--days", null), recentDays: NUM("--recent-days", null)
  };
  o.rounds = o.rounds == null ? 1 : Math.max(1, Math.floor(o.rounds));
  if (o.dry) o.autoCommit = false;                    /* dry 绝不提交（哪怕同时给了 --auto-commit） */
  return o;
}

function rejectUnknown() {
  const bad = args.filter(a => a[0] === "-" && KNOWN.indexOf(a.split("=")[0]) < 0);
  if (bad.length) {
    console.log("✗ 不认识的参数：" + bad.join("、"));
    console.log("  可用：" + KNOWN.join(" ") + "（拼错的参数**不会**被静默忽略 —— 自动化最阴的坑就是「我明明传了」）");
    return true;
  }
  return false;
}

function help() {
  console.log([
    "node scripts/loop.js [选项]",
    "",
    "  --once                  跑一轮（默认就是一轮）",
    "  --rounds=N              最多跑 N 轮（收敛即提前结束）",
    "  --every=MIN             多轮之间等待的分钟数",
    "  --budget=MIN            总预算（分钟）；不足即停",
    "  --dry                   只诊断与出计划，**不写任何文件、不执行**",
    "  --focus=data,picks,gate,robust   只处理这几类（默认全部）",
    "  --skip=动作id[,…]       计划里跳过这些动作",
    "  --auto-commit           验证全绿后自动 git commit（每轮一个提交、可逐个 revert）",
    "  --allow-baseline-update 允许执行 risk=baseline 的动作（默认只出人工命令，见方案 §2 R4）",
    "  --revert-untracked      回滚时连**本轮新增**的未跟踪文件一起清理（绝不用 -x，绝不动 data/dist/backups）",
    "  --agent-cmd=CMD         证据包交给外部 agent；CMD 里可用 {brief} 占位（不给则只产出证据包）",
    "  --health-url=URL        取 /api/health 当观测输入（强烈建议给；不给则该项记「未观测」）",
    "  --deep                  改动落到选股链时加跑 test_picks --fast",
    "  --json                  机器可读输出",
    "  --status                打印台账摘要后退出",
    "  --list-actions          打印动作白名单与风险档后退出",
    "  --dir=DIR  --days=N  --recent-days=N   观测参数（默认数据根 / 30 / 7）"
  ].join("\n"));
  return 0;
}

/* ---------- --list-actions / --status ---------- */
function listActions() {
  const A = require("../src/core/loop_act.js").ACTIONS;
  console.log("动作白名单（未登记的动作一律拒执行）：\n");
  Object.keys(A).forEach(id => {
    const a = A[id];
    console.log("  " + id.padEnd(26) + " kind=" + a.kind.padEnd(6) + " risk=" + (a.risk || "normal") +
      (a.risk === "baseline" ? "  ← 默认不执行（需 --allow-baseline-update）" : ""));
    console.log("      " + String((typeof a.title === "function" ? a.title({ args: {} }) : a.title) || "").slice(0, 120));
  });
  console.log("\n观测面 / 诊断规则见 docs/LoopEngineering方案.md");
  return 0;
}
function showStatus(o) {
  const core = require("../src/core/loop_core.js");
  const led = core.loadLedger(o.dir, {});
  console.log("台账：" + core.ledgerPath(o.dir) + "（共 " + led.rounds.length + " 轮）");
  if (!led.rounds.length) { console.log("  （空：还没跑过任何一轮）"); return 0; }
  led.rounds.slice(-10).forEach(r => {
    console.log("  第 " + String(r.n).padStart(3) + " 轮  " + String(r.at).slice(0, 19).replace("T", " ") +
      "  " + String(r.phase).padEnd(10) +
      " issues=" + (r.issues || []).length + "  动作=" + ((r.executed || []).filter(x => x.status === "ok").length) +
      "  验证=" + (r.verify ? (r.verify.ok ? "通过" : "未过") : "—") +
      (r.git && r.git.sha ? "  sha=" + String(r.git.sha).slice(0, 8) : "") +
      (r.git && r.git.reverted ? "  **已回滚**" : ""));
  });
  return 0;
}

/* ---------- 主流程 ---------- */
async function main() {
  if (HAS("--help") || HAS("-h")) return help();
  if (rejectUnknown()) return 2;
  const o = parse();
  if (HAS("--list-actions")) return listActions();
  if (HAS("--status")) return showStatus(o);

  const core = require("../src/core/loop_core.js");
  const observeMod = require("../src/core/loop_observe.js");
  const steps = require("../src/server/close_chain.js").STEPS;
  const log = o.json ? () => {} : (o.quiet ? () => {} : (s) => console.log(s));

  /* 观测输入之一：/api/health。取不到就记"未观测"——**不猜等级**（方案 §3）。 */
  let health = null;
  if (o.healthUrl) {
    health = await observeMod.fetchHealth(o.healthUrl, { timeoutMs: 8000 });
    if (!o.json) console.log("健康观测：" + (health ? (health.level || "?") + " · " + health.headline : "取不到（" + o.healthUrl + "）"));
  }

  const common = {
    root: ROOT, dir: o.dir, steps: steps, health: health, focus: o.focus, skip: o.skip,
    agentCmd: o.agentCmd, allowBaselineUpdate: o.allowBaselineUpdate, revertUntracked: o.revertUntracked,
    dryRun: o.dry, autoCommit: o.autoCommit, deep: o.deep, days: o.days, recentDays: o.recentDays,
    log: log
  };
  if (o.budget) common.budgetMs = o.budget * 60000;

  if (!o.json) {
    console.log("=== Loop Engineering " + (o.dry ? "[dry] " : "") + "· 最多 " + o.rounds + " 轮 ===");
    console.log("观测根：" + o.dir + "　代码根：" + ROOT);
    if (o.dry) console.log("（dry：只出不写；诊断规则与动作白名单见 docs/LoopEngineering方案.md）");
    console.log("");
  }

  const results = o.rounds > 1
    ? core.runLoop(Object.assign({}, common, { rounds: o.rounds, gapMs: o.every * 60000 }))
    : [core.runRound(common)];

  if (o.json) { console.log(JSON.stringify({ rounds: results }, null, 2)); return results.some(r => r.phase === "failed") ? 1 : 0; }

  const failed = results.filter(r => r.phase === "failed");
  const committed = results.filter(r => r.git && r.git.committed);
  console.log("");
  console.log("=== 汇总 ===");
  console.log("  本轮跑 " + results.length + " 轮（台账第 " + results.map(r => r.n).join("、") + " 轮）：" + results.map(r => r.phase).join(" / "));
  console.log("  问题 " + results.reduce((s, r) => s + (r.issues || []).length, 0) + " 条；执行动作 " +
    results.reduce((s, r) => s + (r.executed || []).filter(x => x.status === "ok").length, 0) + " 个");
  if (committed.length) console.log("  已提交 " + committed.length + " 个：回滚用 `git revert " +
    String(committed[0].git.sha).slice(0, 8) + "^..HEAD`（逐轮 revert 亦可）");
  if (failed.length) console.log("  ⚠ " + failed.length + " 轮未过验证（数据轮不回滚，代码轮已按 R3 回滚）");
  const unact = results.reduce((a, r) => a.concat((r.executed || []).filter(x => x.status === "deferred" || x.pending).map(x => x.action)), []);
  if (unact.length) console.log("  待人工/待 agent：" + Array.from(new Set(unact)).join("、") + "（方案 §5.2 / §5.3）");
  console.log("");
  return failed.length ? 1 : 0;
}

main().then(code => process.exit(code)).catch(e => { console.error("loop 自身抛错：" + (e && e.stack || e)); process.exit(3); });
