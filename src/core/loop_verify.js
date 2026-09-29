/* =============================================================================
 * loop_verify.js — Loop Engineering 的**验证阶梯**（唯一有权说"这轮成功了"的地方）
 *
 * 本模块存在的理由只有一条：**不许用"命令退出码 0"冒充"问题修好了"**。
 *   实测反例（就在本仓）：`node src/server/history_backfill.js --flow-gap` 在**完全没有缺口**时
 *   同样退出 0、同样打印"补齐 0 处"。若循环拿退出码当判据，它会**每轮都成功、什么都没修**，
 *   而且台账上一片绿 —— 这种"假绿循环"比不修更糟，因为它把"没人管"伪装成"已自动化"。
 *
 * 四级阶梯，判据逐级变强：
 *   L1 数据复验：**重跑观测器 + 重跑诊断**，要求触发该动作的 issue **消失**（或等级下降）
 *   L2 语法：`node --check` 每个被改动的 .js
 *   L3 门禁全体：`npm run check`（**全门禁**，条数见 `package.json` 的 `scripts.check`——
 *        这里**不写死数字**：它已经漂过三次（15 → 17 → 18），每次都是"加了套件没人回来改"）
 *        —— 代码级通过的**唯一**判据
 *   L4 深验（可选）：改动落在 `src/core/picks_*` 时加跑 `node test/test_picks.js --fast`
 *
 * ⚠ 2026-09-27 对抗审计修掉的三条（细节与守卫见 `docs/LoopEngineering方案.md` §2）：**A3** `freshRequired` 类动作拿不到
 *   **重新取过**的健康面就记「无法复验」（旧实现必然判失败，还会把同轮已过门的代码改动一起回滚）；**A9** 除「issue 消失」
 *   外还要**不冒出新 blocker**、存档可读天数不减少（否则"写坏存档让缺口消失"会被判成通过）；**A15** 动作自报的
 *   `skipped` **不算通过**（守卫命中 ⇒ 产物根本没动）。
 * ==========================================================================*/
"use strict";
const NODE = process.execPath;

const check = (name, ok, detail, hard) => ({ name: name, ok: !!ok, hard: !!hard, detail: String(detail == null ? "" : detail).slice(0, 400) });
const idsOf = (diag) => ((diag && diag.issues) || []).map(i => i.id);
const blockersOf = (diag) => ((diag && diag.issues) || []).filter(i => i.level === "blocker");

/* ---------- L1 数据复验：问题消失，而不是命令成功 ----------
 * @param ctx { diagBefore, diagAfter, obsBefore, obsAfter, executed, healthRefreshed } */
function verifyData(ctx) {
  const checks = [], done = (ctx.executed || []).filter(x => x.status === "ok" && /^data\./.test(x.action));
  if (!done.length) return { ok: true, checks: [check("L1 数据复验", true, "本轮无成功的 data 动作 ⇒ 无需复验")], applicable: false };

  /* ★ N125/N130：**同一条 issue 只出一行**（§N119 同一纪律）；`blocked`（无法复验）与主路径**共用**这一份归组。 */
  const groupByFrom = (list) => { const m = {}, ord = [];
    list.forEach(x => { const k = String(x.from == null ? "" : x.from) || ("（无 from：" + x.action + "）");
      if (!m[k]) { m[k] = { raw: x.from, acts: [] }; ord.push(k); } m[k].acts.push(x); });
    return { m: m, ord: ord }; };
  const whoOf = (acts) => acts.length > 1 ? "（" + acts.length + " 个动作：" + acts.map(a => (a.args && a.args.step) || a.action).join("、") + "）" : "";

  /* ★ A3：判据只在健康面里的动作，必须先能重新取到健康面 */
  const fresh = !!ctx.healthRefreshed;
  const blocked = done.filter(x => x.freshRequired && !fresh);
  const blk = groupByFrom(blocked);   /* ★ N130：健康面那一族一次常给好几条（`health.error` ⇒ sectors/bars/index/picks…） */
  blk.ord.forEach(k => checks.push(check("无法复验：" + k + whoOf(blk.m[k].acts), false,
    "该 issue 的判据只在 `/api/health` 的返回值里，而本轮**没有重新取**健康面 ⇒ 记「无法复验」，不算通过（旧实现会因此必然判失败，并回滚同轮已过门的代码改动）")));
  const verifiable = done.filter(x => !(x.freshRequired && !fresh));

  const afterById = {};
  ((ctx.diagAfter && ctx.diagAfter.issues) || []).forEach(i => { afterById[i.id] = i; });
  const beforeById = {};
  ((ctx.diagBefore && ctx.diagBefore.issues) || []).forEach(i => { beforeById[i.id] = i; });

  const RANK = { blocker: 0, warn: 1, info: 2 };
  /* ⚠ 不许写 `RANK[x] || 9`：blocker 的**值就是 0**（falsy），会被兜底成 9 ⇒
   *   "blocker → warn 的改善"被判成"没有改善"。这条 bug 是 test_loop 的夹具抓到的。 */
  const rankOf = (lv) => (RANK[lv] == null ? 9 : RANK[lv]);
  /* ★ N125：主路径同样按 `from` 归组（旧实现按**动作**逐条 push ⇒ "6 个步骤都在修同一条 `chain.step-lag`"会印出
   *   6 行逐字相同的判据，实测第 31 轮 14 条里 6 条是它；`--status` 的失败判据最多列 3 条 ⇒ 名额会被同一句话占满）。 */
  const gv = groupByFrom(verifiable);
  gv.ord.forEach(k => {
    const gr = gv.m[k], before = gr.raw == null ? null : beforeById[gr.raw], after = gr.raw == null ? null : afterById[gr.raw], who = whoOf(gr.acts);
    if (gr.raw == null) { checks.push(check("issue 消失：" + k + who, true, "这些动作没记 `from` ⇒ 判不了它对应哪条 issue（不参与判定；`plan()` 一定带 `from`，走到这里是外部注入的 executed）")); return; }
    if (!before) { checks.push(check("issue 消失：" + k + who, true, "该 issue 触发它的动作已不在本轮诊断里（可能是重复计划）")); return; }
    if (!after) { checks.push(check("issue 消失：" + k + who, true, "✓ 该 issue 已从复验诊断里消失")); return; }
    const improved = rankOf(after.level) > rankOf(before.level);
    checks.push(check("issue 消失：" + k + who, improved || after.level === "info",
      improved ? "等级下降 " + before.level + " → " + after.level : "⚠ 仍在：" + after.level + " · " + after.title));
  });

  /* 资金流缺口是**唯一的硬数字**判据（其余 issue 靠上面的"等级下降"），单独钉一条 */
  const bFlow = ctx.obsBefore && ctx.obsBefore.flow, aFlow = ctx.obsAfter && ctx.obsAfter.flow;
  if (bFlow && aFlow && done.some(x => x.action === "data.flow-gap")) {
    const before = bFlow.gaps.reduce((s, g) => s + g.missing, 0);
    const after = aFlow.gaps.reduce((s, g) => s + g.missing, 0);
    checks.push(check("资金流缺口行数下降", after < before, before + " 行 → " + after + " 行（空 mainFlow 的总行数）", true));
  }

  /* ★ A9：存档**读不出来**的天数不许增加。
   *   这条与下面的"新 blocker"互补：读不出来的那一天的缺口会从 gaps 里消失，
   *   于是"issue 已消失"会成立 —— 必须有另一条判据把这件事抓住。 */
  if (bFlow && aFlow) {
    checks.push(check("存档可读天数不减少", aFlow.errors.length <= bFlow.errors.length,
      "不可读 " + bFlow.errors.length + " → " + aFlow.errors.length + " 天" +
      (aFlow.errors.length > bFlow.errors.length ? "：" + aFlow.errors.map(e => e.date).join("、") : ""), true));
  }

  /* ★ A9：**after 不得出现 before 没有的 blocker**（新增的问题从来没参与过判定） */
  const beforeIds = idsOf(ctx.diagBefore);
  const newBlockers = blockersOf(ctx.diagAfter).filter(i => beforeIds.indexOf(i.id) < 0);
  checks.push(check("没有新出现的 blocker", newBlockers.length === 0,
    newBlockers.length ? "新冒出来：" + newBlockers.map(i => i.id + "（" + i.title + "）").join("；")
      : "before " + blockersOf(ctx.diagBefore).length + " 条 → after " + blockersOf(ctx.diagAfter).length + " 条，无新增", true));

  /* 链产物：要求该步的产物 mtime **前进**
   * ★ A15：**不接受**该步自报的 `skipped` 当通过 —— 守卫命中说明这一步根本没动产物，
   *   而复验要回答的是"产物更新了吗"。skipped 会在这里如实记成不通过，并在 detail 里说明原因。
   * ⚠ 这两段判据必须**彼此独立**：早先写成共享一个 `b && a` 前置，于是"没有 flow 观测"
   *   会把产物复验一起跳过 ⇒ 一个本该红的轮次静默变绿。 */
  const bPr = ctx.obsBefore && ctx.obsBefore.products, aPr = ctx.obsAfter && ctx.obsAfter.products;
  if (bPr && aPr) {
    const beforeMt = {}; bPr.items.forEach(i => { beforeMt[i.key] = i.newest; });
    verifiable.filter(x => x.action === "data.chain-step").forEach(x => {
      const step = (x.args && x.args.step) || "";
      const now = (aPr.items.filter(i => i.key === step)[0] || {});
      if (!step) { checks.push(check("产物前进：" + x.action, false, "计划里没有 step 参数")); return; }
      const advanced = !!(now.newest && (!beforeMt[step] || now.newest > beforeMt[step]));
      const said = /skipped/.test(String(x.detail || ""));
      /* ★ N252：`items[].newest` 只是"最新那个" ⇒ 逐产物比一遍，点名**没动**的（"只跑了一半"的正面证据；逐文件 mtime 只在原始观测的 `items[].products[]` 里，投影没有它 ⇒ 拿不到就不说）。 */
      const PM = (pr) => { const m = {}; ((pr.items.filter(i => i.key === step)[0] || {}).products || []).forEach(p => m[p.name] = p.mtime); return m; };
      const am = PM(aPr), bm = PM(bPr), nAll = Object.keys(am).length, stuck = Object.keys(am).filter(n => bm[n] != null && am[n] <= bm[n]);
      const split = (stuck.length && stuck.length < nAll) ? "；⚠ 另有 " + stuck.length + " 个产物**没动**：" + stuck.slice(0, 3).map(n => "`" + n + "`").join("、") + (stuck.length > 3 ? " 等 " + stuck.length + " 个" : "") + " ⇒ 这一步**跑了一半**（有产物写下去了、有产物停在原处）" : "";
      checks.push(check("产物前进：" + step, advanced,
        advanced ? "mtime 前进到 " + new Date(now.newest).toISOString() + (nAll ? "（" + (nAll - stuck.length) + "/" + nAll + " 个产物前进）" : "") + split
          : (said ? "⚠ 该步自报 skipped（守卫命中）⇒ 产物没动，不算通过：连续重跑同一个被守卫挡住的动作是无效循环"
            : "⚠ 产物 mtime 未前进")));
    });
  }

  /* ★ N2：**硬判据**（上面三条标了 `hard:true`）单独出一个 `hardOk` —— 它们失败意味着
   *   "存档可能被改坏了 / 冒出了新问题"，即使代码侧过了全门也必须让退出码非 0。
   *   而"某条 issue 没消失"这种软失败不进硬档，免得到处是噪音。 */
  const hardOk = !checks.some(c => c.hard && !c.ok);
  return { ok: checks.every(c => c.ok), hardOk: hardOk, checks: checks, applicable: true };
}

/* =============================================================================
 * L2 语法：只对**被改动的**文件跑（改动面来自 git status，不是猜）
 * =============================================================================*/
function verifySyntax(ctx) {
  const files = (ctx.touched || []).filter(f => /\.js$/.test(f));
  if (!files.length) return { ok: true, checks: [check("L2 语法", true, "本轮无 .js 改动")], applicable: false };
  const checks = files.map(f => {
    const r = ctx.run(NODE, ["--check", f], { cwd: ctx.root, timeoutMs: 60000 });
    const out = String(r.out || r.error || "");
    /* 路径本身不存在时 node --check 也非 0 —— 那是**路径错了**，不是语法错。
     * 分开报，免得把"路径没还原对"误诊成"代码有语法错"（审计 A4 的连带影响）。 */
    const missing = /Cannot find module|ENOENT|no such file/i.test(out);
    return check("node --check " + f, r.code === 0,
      r.code === 0 ? "通过" : (missing ? "⚠ 文件不存在（路径问题，不是语法问题）：" + f : out.split("\n").slice(0, 3).join(" ｜ ")));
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

/* L4 深验：改动落在选股链时加跑（`--deep` 才开；`--fast` 约 20s）。
 *   ★ N140：命中面 = `picks_core` 的**静态 require 闭包**（+ 抓取层），不再是"路径里有 `picks_` 前缀" ——
 *   旧判据实测漏掉 9 个闭包成员 ⇒ 它印的那句「改动不涉及选股链」会是假话。判据与文案都在 `loop_picks_deps.js`。 */
function verifyDeep(ctx) {
  const pd = require("./loop_picks_deps.js").hits(ctx.touched || [], { root: ctx.root });
  const hit = pd.hit, unk = pd.unknown ? "（⚠ 闭包扫不出来 ⇒ **保守**：本次改动全按涉选股链处理，" + pd.error + "）" : "";
  if (!ctx.deep) return { ok: true, checks: [check("L4 深验", true, "--deep 未开 ⇒ 跳过")], applicable: false };
  if (!hit.length) return { ok: true, checks: [check("L4 深验", true, "改动不涉及选股链：" + (ctx.touched || []).join("、"))], applicable: false };
  const r = ctx.run(NODE, ["test/test_picks.js", "--fast"], { cwd: ctx.root, timeoutMs: 30 * 60 * 1000 });
  return { ok: r.code === 0, checks: [check("L4 test_picks --fast", r.code === 0, "exit " + r.code + "；命中文件 " + hit.join("、") + unk)], applicable: true };
}

/**
 * 完整阶梯。
 * @param ctx { need:"none"|"data"|"code"|"agent", touched, ... }
 * @returns { ok, codeOk, dataOk, applicable, level, checks, gateOut }
 *   ⚠ **必须分档**：`ok` 是"全都过了"，但编排层决定「回不回滚」时要看的是 `codeOk`
 *     —— 一条 HTTP 健康探测没复核成功（`dataOk=false`）**绝不该**推翻已经过 `npm run check`
 *     的代码改动。这就是 A3 的残留形态：旧实现只有单一的 `ok`，于是数据侧的结论能触发代码回滚。
 */
function ladder(ctx) {
  const c = ctx || {};
  const need = c.need || "none";
  const parts = [];
  let dataPart = null;
  const codeParts = [];
  if (need === "data" || need === "code" || need === "agent") { dataPart = verifyData(c); parts.push(dataPart); }
  if (need === "code" || need === "agent") {
    const syn = verifySyntax(c); parts.push(syn); codeParts.push(syn);
    if (c.runGate !== false) { const g = verifyGate(c); parts.push(g); codeParts.push(g); }
    const dp = verifyDeep(c); parts.push(dp); codeParts.push(dp);
  }
  if (!parts.length) parts.push({ ok: true, checks: [check("验证阶梯", true, "本轮没有需要验证的动作")], applicable: false });
  const gatePart = parts.filter(p => p.out !== undefined)[0];
  return {
    ok: parts.every(p => p.ok),
    codeOk: codeParts.length ? codeParts.every(p => p.ok) : true,
    dataOk: dataPart ? dataPart.ok : true,
    dataHardOk: dataPart ? dataPart.hardOk !== false : true,   /* N2：硬判据单独一档，进退出码 */
    applicable: parts.some(p => p.applicable),   /* N24：这一轮**到底有没有可验的东西**（false = 阶梯跑了但一条判据都不适用） */
    level: need,
    checks: parts.reduce((a, p) => a.concat(p.checks), []),
    gateOut: (gatePart && gatePart.out) || ""
  };
}

module.exports = { ladder, verifyData, verifySyntax, verifyGate, verifyDeep };
