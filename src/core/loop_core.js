/* =============================================================================
 * loop_core.js — Loop Engineering 的**编排层**：一轮 = 观测 → 诊断 → 行动 → 验证 → 记账
 *
 * 这一层是"自主权"真正落地的地方，所以它的每条策略都写成**可判定的规则**，
 * 而不是"看着办"：
 *
 *   R2 起点干净才动代码：`git.status().dirty` ⇒ 本轮把 code/agent 动作从计划里**剔除**
 *      （数据动作仍可做）。理由：起点不干净时无法区分"谁改的"，回滚会把人的活一起丢掉。
 *   R3 红了必回滚：代码动作跑完 ⇒ touched 面内 `node --check` + `npm run check`；
 *      未过 ⇒ `git reset` + `git checkout -- .`（未跟踪文件默认不清理，见 loop_git 的红线）。
 *   R4 基线动作默认不执行：`planRisk().baseline > 0` 时，除非 `--allow-baseline-update`，
 *      这些动作在计划里**保留但标 deferred**，并打印人工命令（"看得见、但不动手"）。
 *   R6 老缺口不自动抓：由诊断规则层负责（`flow.missing-old` 不带自动动作）。
 *   R7 每轮一个提交：`loop(round-N):`，并打印 `git revert <sha>`。
 *
 * 收敛判据：**计划为空**（无事可做）⇒ converged。不是"跑满 N 轮"。
 *   ⚠ 这条很要紧：没有它，`--rounds=5` 会连做 5 次同样的无效动作，而每轮都"成功"。
 *
 * 台账：`data/loop_log.json`（数据根、被 .gitignore 覆盖 ⇒ 属运行期状态，不入版本，
 *   与 picks_log.json / walkforward.json 同一处置）。保留最近 200 轮，先写 .tmp 再改名。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = require("../../data_root.js").DATA;
const observeMod = require("./loop_observe.js");
const diagMod = require("./loop_diag.js");
const actMod = require("./loop_act.js");
const verifyMod = require("./loop_verify.js");
const gitMod = require("./loop_git.js");

const LEDGER_NAME = "loop_log.json";
const LEDGER_CAP = 200;
const BRIEF_DIR = "loop_briefs";
const NODE = process.execPath;

/* =============================================================================
 * 台账（只增；超上限从头截断 —— 保留"最近"的轮次）
 * ==========================================================================*/
function ledgerPath(dir) { return path.join(dir, LEDGER_NAME); }
function loadLedger(dir, deps) {
  const fsx = (deps && deps.fs) || fs;
  try {
    const j = JSON.parse(fsx.readFileSync(ledgerPath(dir), "utf8"));
    return { version: j.version || 1, rounds: Array.isArray(j.rounds) ? j.rounds : [] };
  } catch (e) { return { version: 1, rounds: [] }; }
}
function saveLedger(dir, ledger, deps) {
  const fsx = (deps && deps.fs) || fs;
  const cap = (deps && deps.cap) || LEDGER_CAP;
  const rounds = ledger.rounds.slice(-cap);
  const body = JSON.stringify({ version: 1, note: "Loop Engineering 台账（运行期状态；解释见 docs/LoopEngineering方案.md）", rounds: rounds }, null, 1);
  const tmp = ledgerPath(dir) + ".tmp";
  try { fsx.mkdirSync(dir, { recursive: true }); } catch (e) { /* 已有 */ }
  fsx.writeFileSync(tmp, body, "utf8");                 /* 先写 .tmp 再改名：半截文件不会被读方当成台账 */
  fsx.renameSync(tmp, ledgerPath(dir));
  return rounds.length;
}

/* =============================================================================
 * 门禁探针（便宜的一条）：`scripts/lint.js --quiet`
 *   为什么不直接跑 `npm run check`：那条约 28 秒且要跑十来个套件，一轮跑两次不值。
 *   完整门禁放在 VERIFY（代码真被改动时才跑）。
 * ==========================================================================*/
function parseLintViolations(out) {
  const rows = [];
  String(out || "").split("\n").forEach(l => {
    const m = l.match(/^\s*-\s*\[([^\]]+)\]\s*(.*)$/);
    if (m) rows.push({ rule: m[1], msg: m[2].trim() });
  });
  return rows;
}
function probeGate(ctx) {
  const r = ctx.run(NODE, ["scripts/lint.js", "--quiet"], { cwd: ctx.root, timeoutMs: ctx.timeoutMs || 300000 });
  const violations = parseLintViolations(r.out);
  return { ok: r.code === 0, code: r.code, violations: violations, out: String(r.out || "") };
}

/* =============================================================================
 * 一轮
 * @param opts {
 *   root, dir, round, now, steps, fs, run, log,
 *   health, focus[], skip[], agentCmd, allowBaselineUpdate, revertUntracked,
 *   dryRun, autoCommit, budgetMs, probe:false, deep, gateCmd, roundsSoFar
 * }
 * ==========================================================================*/
function runRound(opts) {
  const o = opts || {};
  const t0 = Date.now();
  const root = o.root;
  const dir = o.dir || DATA;
  const run = o.run || actMod.defaultRunner;
  const log = o.log || console.log;
  const now = o.now || t0;
  const deps = { fs: o.fs, steps: o.steps, cap: o.ledgerCap };
  const fsx = o.fs || fs;

  const ledgerBefore = o.ledger || loadLedger(dir, deps);
  const n = o.round || (ledgerBefore.rounds.length + 1);
  const deadline = o.budgetMs ? now + o.budgetMs : null;
  const budget = { ms: o.budgetMs || null, leftMs: () => (deadline ? deadline - Date.now() : Infinity) };

  log("──── 第 " + n + " 轮 ────");
  const git = gitMod.status(root, run);
  if (git.dirty) log("  ⚠ 工作区不干净（" + git.files.length + " 个改动）⇒ 按 R2 本轮禁用代码动作");
  else if (git.dirty === false) log("  工作区干净（HEAD " + String(git.head || "").slice(0, 8) + " on " + git.branch + "）");

  const gates = o.probe === false ? null : probeGate({ root: root, run: run, timeoutMs: o.probeTimeoutMs });
  if (gates) log("  门禁探针 lint：" + (gates.ok ? "全绿" : gates.violations.length + " 处违例"));

  const obs = observeMod.observe({ dir: dir, steps: o.steps, now: now, days: o.days, recentDays: o.recentDays, health: o.health },
    { fs: o.fs, steps: o.steps });
  log("  观测：存档 " + obs.history.dates + " 天（" + (obs.history.first || "—") + " → " + (obs.history.last || "—") +
    "，缺 " + obs.flow.gaps.length + " 天）· 产物 " + (obs.products ? obs.products.items.length + " 步" : "未观测") +
    " · 健康 " + (obs.health ? obs.health.level : "未观测"));

  const focus = o.focus && o.focus.length ? o.focus : diagMod.FOCUS.slice();
  const dctx = { gates: gates, git: git, ledger: ledgerBefore, agentCmd: o.agentCmd, withPicks: focus.indexOf("picks") >= 0 };
  const diag = diagMod.diagnose(obs, dctx);
  log("  诊断：" + diag.issues.length + " 条（blocker " + diag.counts.blocker + " / warn " + diag.counts.warn + " / info " + diag.counts.info + "）");
  diag.issues.forEach(i => log("    [" + i.level + "] " + i.id + " —— " + i.title));

  /* ---- 计划：按 focus 过滤 + R2 剔除代码动作 ---- */
  let plan = diagMod.plan(diag.issues, { focus: focus, skip: o.skip });
  const dropped = [];
  if (git.dirty) {
    plan = plan.filter(p => {
      const a = actMod.ACTIONS[p.action];
      const isCode = a && (a.kind === "code" || a.kind === "agent");
      if (isCode) dropped.push(p.action);
      return !isCode;
    });
  }
  const risk = actMod.planRisk(plan);
  const unknowns = plan.filter(p => !actMod.isRegistered(p.action)).map(p => p.action);
  if (unknowns.length) log("  ✗ 计划里有**未登记**的动作（白名单外，将被拒执行）：" + unknowns.join("、"));

  /* ---- 证据包：每轮都写（它是"为什么动"的载体，也是 agent 钩子的输入） ---- */
  const briefPath = path.join(dir, BRIEF_DIR, "round-" + n + ".md");
  const briefText = diagMod.dossier(obs, diag, { round: n, git: git, gates: gates });
  if (!o.dryRun) {
    try { fsx.mkdirSync(path.dirname(briefPath), { recursive: true }); fsx.writeFileSync(briefPath, briefText, "utf8"); }
    catch (e) { log("  ⚠ 证据包写入失败：" + e.message); }
  }

  const result = {
    n: n, at: new Date(now).toISOString(), dir: dir,
    phase: "ok", issues: diag.issues.map(i => i.id), counts: diag.counts,
    plan: plan.map(p => p.action + (p.args && p.args.step ? ":" + p.args.step : "")),
    risk: risk, droppedByDirty: dropped, unknownActions: unknowns,
    executed: [], verify: null,
    git: { head: git.head, branch: git.branch, dirty: git.dirty, committed: false, sha: null, reverted: false },
    brief: briefPath, converged: plan.length === 0, ms: 0
  };

  if (o.dryRun) {
    result.phase = "dry";
    result.ms = Date.now() - t0;
    log("  [dry] 计划 " + plan.length + " 个动作（data " + risk.data + " / code " + risk.code + " / agent " + risk.agent +
      (risk.baseline ? " / **baseline " + risk.baseline + "（需 --allow-baseline-update）**" : "") + "）");
    plan.forEach(p => log("    → " + p.action + (p.args && p.args.step ? " [" + p.args.step + "]" : "") + "：" + p.why));
    if (result.converged) log("  [dry] 无事可做 ⇒ 收敛");
    return result;
  }

  if (result.converged) {
    result.phase = "noop";
    result.ms = Date.now() - t0;
    log("  ✓ 无事可做 ⇒ 本轮收敛（不产生任何改动、不提交）");
    return record(dir, ledgerBefore, result, deps, log);
  }

  /* ---- 行动 ---- */
  const actCtx = {
    root: root, dir: dir, run: run, log: log, round: n, brief: briefPath,
    agentCmd: o.agentCmd, allowBaselineUpdate: !!o.allowBaselineUpdate, budget: budget
  };
  result.executed = actMod.executePlan(plan, actCtx);
  const okActs = result.executed.filter(x => x.status === "ok");
  const actedData = okActs.some(x => /^data\./.test(x.action));
  const touchedSet = {};
  okActs.forEach(x => (x.touched || []).forEach(f => { touchedSet[f] = 1; }));

  /* ---- 改动面：从 git status 反推（agent 改了哪些文件由这里得到，不猜） ---- */
  const changed = gitMod.changedSince(root, run);
  const touched = changed.ok ? changed.files : Object.keys(touchedSet);
  const codeTouched = !!(changed.ok && changed.dirty) || Object.keys(touchedSet).length > 0;
  const need = codeTouched ? "code" : (actedData ? "data" : "none");

  /* ---- 验证 ---- */
  const obsAfter = need === "none" ? obs : observeMod.observe({ dir: dir, steps: o.steps, now: Date.now(), days: o.days, recentDays: o.recentDays, health: o.health },
    { fs: o.fs, steps: o.steps });
  const diagAfter = need === "none" ? diag : diagMod.diagnose(obsAfter, Object.assign({}, dctx, { ledger: ledgerBefore }));
  const v = verifyMod.ladder({
    need: need, touched: touched, root: root, run: run,
    diagBefore: diag, diagAfter: diagAfter, obsBefore: obs, obsAfter: obsAfter,
    executed: result.executed, deep: o.deep, gateCmd: o.gateCmd, gateTimeoutMs: o.gateTimeoutMs, runGate: o.runGate
  });
  result.verify = { ok: v.ok, level: v.level, checks: v.checks };
  v.checks.forEach(c => log("    " + (c.ok ? "✓" : "✗") + " " + c.name + " —— " + c.detail));

  /* ---- 提交 / 回滚 ---- */
  let hint = "";
  if (need === "code" || need === "data") {
    if (!v.ok) {
      if (need === "code") {
        const rv = gitMod.revert(root, run, { untracked: !!o.revertUntracked });
        result.git.reverted = rv.ok;
        result.phase = "failed";
        log("  ✗ 验证未过 ⇒ 按 R3 回滚：" + rv.detail);
      } else {
        result.phase = "failed";
        log("  ✗ 数据复验未过（数据动作无需回滚，但**本轮不算成功**）");
      }
    } else if (need === "code" && o.autoCommit && !git.dirty) {
      const c = gitMod.commit(root, run, {
        round: n, head: git.head,
        message: touched.length ? "自动环路：" + touched.slice(0, 4).join("、") + (touched.length > 4 ? " 等 " + touched.length + " 个文件" : "") : "自动环路改动",
        why: okActs.map(x => x.action + "：" + String(x.detail || "").slice(0, 120)), paths: touched
      });
      result.git.committed = c.ok;
      result.git.sha = c.sha || null;
      result.phase = c.ok ? "committed" : "failed";
      log("  " + (c.ok ? "✓" : "✗") + " " + c.detail);
      hint = c.ok ? gitMod.revertHint(c.sha) : "";
    } else if (need === "code") {
      result.phase = "verified";
      log("  ✓ 验证通过（未开 --auto-commit ⇒ 改动留在工作区，请人工审阅后提交）");
    } else {
      result.phase = "verified";
      log("  ✓ 数据动作复验通过");
    }
  }
  if (hint) log("  " + hint);
  result.revertHint = hint;
  result.ms = Date.now() - t0;
  log("  本轮 " + result.phase + "，用时 " + (result.ms / 1000).toFixed(1) + "s");
  return record(dir, ledgerBefore, result, deps, log);
}

function record(dir, ledgerBefore, result, deps, log) {
  const rounds = ledgerBefore.rounds.concat([result]);
  try { saveLedger(dir, { version: 1, rounds: rounds }, deps); }
  catch (e) { log("  ⚠ 台账写入失败：" + e.message); }
  return result;
}

/* =============================================================================
 * 多轮：直到跑满 / 收敛 / 预算耗尽
 * ==========================================================================*/
function runLoop(opts) {
  const o = opts || {};
  const out = [];
  const rounds = Math.max(1, o.rounds || 1);
  let ledger = loadLedger(o.dir || DATA, { fs: o.fs });
  for (let i = 0; i < rounds; i++) {
    if (i > 0 && o.gapMs) sleepSync(o.gapMs);
    const r = runRound(Object.assign({}, o, { ledger: ledger, round: ledger.rounds.length + 1 }));
    out.push(r);
    ledger = { version: 1, rounds: ledger.rounds.concat([r]) };
    if (r.converged) { (o.log || console.log)("  收敛判据命中（计划为空）⇒ 提前结束多轮循环"); break; }
    if (o.budgetMs && r.ms) {
      /* 多轮的预算按"总耗时"算：已用 ≥ 预算 ⇒ 停 */
      const used = out.reduce((s, x) => s + (x.ms || 0), 0);
      if (used >= o.budgetMs) { (o.log || console.log)("  预算耗尽（" + Math.round(used / 1000) + "s ≥ " + Math.round(o.budgetMs / 1000) + "s）⇒ 停止"); break; }
    }
  }
  return out;
}

/* 同步 sleep：多轮之间要等就等（CLI 语义；不在服务端进程里用） */
function sleepSync(ms) {
  if (!ms || ms <= 0) return;
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, Math.min(ms, 3600000));
}

module.exports = {
  runRound, runLoop, loadLedger, saveLedger, ledgerPath, probeGate, parseLintViolations, sleepSync,
  LEDGER_NAME, LEDGER_CAP, BRIEF_DIR, NODE
};
