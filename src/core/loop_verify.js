/* =============================================================================
 * loop_verify.js — Loop Engineering 的**验证阶梯**（唯一有权说"这轮成功了"的地方）
 *
 * 本模块存在的理由只有一条：**不许用"命令退出码 0"冒充"问题修好了"**。
 *   实测反例（就在本仓）：`node src/server/history_backfill.js --flow-gap` 在**完全没有缺口**时
 *   同样退出 0、同样打印"补齐 0 处"。若循环拿退出码当判据，它会**每轮都成功、什么都没修**，
 *   而且台账上一片绿 —— 这种"假绿循环"比不修更糟，因为它把"没人管"伪装成"已自动化"。
 *
 * 所以四级阶梯，判据逐级变强：
 *   L1 数据复验：**重跑观测器 + 重跑诊断**，要求触发该动作的 issue **消失**（或等级下降）
 *   L2 语法：`node --check` 每个被改动的 .js
 *   L3 门禁全体：`npm run check`（15 道门）—— 代码级通过的**唯一**判据
 *   L4 深验（可选）：改动落在 `src/core/picks_*` 时加跑 `node test/test_picks.js --fast`
 *
 * ⚠ L1 的实现刻意"昂贵"（多跑一次观测与诊断）：便宜的替代是让动作自己报成功，
 *   而那正是上面那个反例。宁可慢 0.3 秒，也不要一个自我认证的循环。
 * ==========================================================================*/
"use strict";
const NODE = process.execPath;

const check = (name, ok, detail) => ({ name: name, ok: !!ok, detail: String(detail == null ? "" : detail).slice(0, 400) });

/* =============================================================================
 * L1 数据复验：问题消失，而不是命令成功
 * @param ctx { diagBefore, diagAfter, executed:[{action, args, from, status}], obsBefore, obsAfter }
 * ==========================================================================*/
function verifyData(ctx) {
  const checks = [];
  const done = (ctx.executed || []).filter(x => x.status === "ok" && /^data\./.test(x.action));
  if (!done.length) return { ok: true, checks: [check("L1 数据复验", true, "本轮无成功的 data 动作 ⇒ 无需复验")], applicable: false };

  const afterById = {};
  ((ctx.diagAfter && ctx.diagAfter.issues) || []).forEach(i => { afterById[i.id] = i; });
  const beforeById = {};
  ((ctx.diagBefore && ctx.diagBefore.issues) || []).forEach(i => { beforeById[i.id] = i; });

  const RANK = { blocker: 0, warn: 1, info: 2 };
  /* ⚠ 不许写 `RANK[x] || 9`：blocker 的**值就是 0**（falsy），会被兜底成 9 ⇒
   *   "blocker → warn 的改善"被判成"没有改善"。这条 bug 是 test_loop 的夹具抓到的。 */
  const rankOf = (lv) => (RANK[lv] == null ? 9 : RANK[lv]);
  done.forEach(x => {
    const id = x.from;
    const before = beforeById[id], after = afterById[id];
    if (!before) { checks.push(check("issue 消失：" + id, true, "该 issue 触发它的动作已不在本轮诊断里（可能是重复计划）")); return; }
    if (!after) { checks.push(check("issue 消失：" + id, true, "✓ 该 issue 已从复验诊断里消失")); return; }
    const improved = rankOf(after.level) > rankOf(before.level);
    checks.push(check("issue 消失：" + id, improved || after.level === "info",
      improved ? "等级下降 " + before.level + " → " + after.level : "⚠ 仍在：" + after.level + " · " + after.title));
  });

  /* 资金流缺口是**唯一的硬数字**判据（其余 issue 靠上面的"等级下降"），单独钉一条 */
  const bFlow = ctx.obsBefore && ctx.obsBefore.flow, aFlow = ctx.obsAfter && ctx.obsAfter.flow;
  if (bFlow && aFlow && done.some(x => x.action === "data.flow-gap")) {
    const before = bFlow.gaps.reduce((s, g) => s + g.missing, 0);
    const after = aFlow.gaps.reduce((s, g) => s + g.missing, 0);
    checks.push(check("资金流缺口行数下降", after < before, before + " 行 → " + after + " 行（空 mainFlow 的总行数）"));
  }

  /* 链产物：要求该步的产物 mtime **前进**（不是"命令 exit 0"）
   * ⚠ 这两段判据必须**彼此独立**：早先写成共享一个 `b && a` 前置，于是"没有 flow 观测"
   *   会把产物复验一起跳过 ⇒ 一个本该红的轮次静默变绿。夹具里正是这么抓到的。 */
  const bPr = ctx.obsBefore && ctx.obsBefore.products, aPr = ctx.obsAfter && ctx.obsAfter.products;
  if (bPr && aPr) {
    const beforeMt = {};
    bPr.items.forEach(i => { beforeMt[i.key] = i.newest; });
    done.filter(x => x.action === "data.chain-step").forEach(x => {
      const step = (x.args && x.args.step) || "";
      const now = (aPr.items.filter(i => i.key === step)[0] || {});
      if (!step) { checks.push(check("产物前进：" + x.action, false, "计划里没有 step 参数")); return; }
      const advanced = now.newest && (!beforeMt[step] || now.newest > beforeMt[step]);
      const skipped = /skipped/.test(String(x.detail || ""));
      checks.push(check("产物前进：" + step, advanced || skipped,
        advanced ? "mtime 前进到 " + new Date(now.newest).toISOString() : (skipped ? "该步如实记为 skipped（守卫命中的幂等行为，不算失败）" : "⚠ 产物 mtime 未前进，也没报 skipped")));
    });
  }

  return { ok: checks.every(c => c.ok), checks: checks, applicable: true };
}

/* =============================================================================
 * L2 语法：只对**被改动的**文件跑（改动面来自 git status，不是猜）
 * ==========================================================================*/
function verifySyntax(ctx) {
  const files = (ctx.touched || []).filter(f => /\.js$/.test(f));
  if (!files.length) return { ok: true, checks: [check("L2 语法", true, "本轮无 .js 改动")], applicable: false };
  const checks = files.map(f => {
    const r = ctx.run(NODE, ["--check", f], { cwd: ctx.root, timeoutMs: 60000 });
    return check("node --check " + f, r.code === 0, r.code === 0 ? "通过" : String(r.out || r.error || "").split("\n").slice(0, 3).join(" ｜ "));
  });
  return { ok: checks.every(c => c.ok), checks: checks, applicable: true };
}

/* =============================================================================
 * L3 门禁全体：`npm run check`（**唯一**被认可的"代码级通过"）
 * ⚠ 不自己拼 check 的命令清单：那样"在哪些门上验过"就有了第二份定义，
 *   而 `constraints.js` 的 CI 一致性/门禁棘轮正是防这个的。这里原样跑 npm script。
 * ==========================================================================*/
function verifyGate(ctx) {
  const cmd = ctx.gateCmd || "npm run check";
  const r = ctx.run(cmd, [], { cwd: ctx.root, shell: true, timeoutMs: ctx.gateTimeoutMs || 45 * 60 * 1000 });
  const out = String(r.out || "");
  const okLine = (out.match(/✓.*(全部通过|lint 全部通过|未下降)[^\n]*/g) || []).slice(-3).join(" ｜ ");
  return {
    ok: r.code === 0,
    out: out,
    checks: [check("L3 " + cmd, r.code === 0, r.code === 0 ? ("exit 0；" + (okLine || "")) :
      ("exit " + r.code + "：" + out.trim().split("\n").filter(l => /✗|失败|未过|Error/.test(l)).slice(0, 4).join(" ｜ ")))],
    applicable: true
  };
}

/* =============================================================================
 * L4 深验：改动落在选股链时加跑（`--deep` 才开；`--fast` 约 20s）
 * ==========================================================================*/
function verifyDeep(ctx) {
  const hit = (ctx.touched || []).filter(f => /src\/core\/picks_/.test(f) || /src\/fetch\/.*fetch/.test(f));
  if (!ctx.deep) return { ok: true, checks: [check("L4 深验", true, "--deep 未开 ⇒ 跳过")], applicable: false };
  if (!hit.length) return { ok: true, checks: [check("L4 深验", true, "改动不涉及选股链：" + (ctx.touched || []).join("、"))], applicable: false };
  const r = ctx.run(NODE, ["test/test_picks.js", "--fast"], { cwd: ctx.root, timeoutMs: 30 * 60 * 1000 });
  return { ok: r.code === 0, checks: [check("L4 test_picks --fast", r.code === 0, "exit " + r.code + "；命中文件 " + hit.join("、"))], applicable: true };
}

/**
 * 完整阶梯。
 * @param ctx { kind:"none"|"data"|"code"|"agent", touched, ... } —— 由 loop_core 判定该跑到哪一级
 */
function ladder(ctx) {
  const c = ctx || {};
  const need = c.need || "none";
  const parts = [];
  if (need === "data" || need === "code" || need === "agent") parts.push(verifyData(c));
  if (need === "code" || need === "agent") {
    parts.push(verifySyntax(c));
    if (c.runGate !== false) parts.push(verifyGate(c));
    parts.push(verifyDeep(c));
  }
  if (!parts.length) parts.push({ ok: true, checks: [check("验证阶梯", true, "本轮没有需要验证的动作")], applicable: false });
  const gatePart = parts.filter(p => p.out !== undefined)[0];
  return {
    ok: parts.every(p => p.ok),
    level: need,
    checks: parts.reduce((a, p) => a.concat(p.checks), []),
    gateOut: (gatePart && gatePart.out) || ""
  };
}

module.exports = { ladder, verifyData, verifySyntax, verifyGate, verifyDeep };
