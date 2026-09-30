/* =============================================================================
 * loop_verify.js — Loop Engineering 的**验证阶梯**（唯一有权说"这轮成功了"的地方）
 *
 * 本模块存在的理由只有一条：**不许用"命令退出码 0"冒充"问题修好了"**。
 *   实测反例（就在本仓）：`node src/server/history_backfill.js --flow-gap` 在**完全没有缺口**时
 *   同样退出 0、同样打印"补齐 0 处"。若循环拿退出码当判据，它会**每轮都成功、什么都没修**，
 *   而且台账上一片绿 —— 这种"假绿循环"比不修更糟，因为它把"没人管"伪装成"已自动化"。
 *
 * 四级阶梯，判据逐级变强：
 *   L1 数据复验：**重跑观测器 + 重跑诊断**，要求触发该动作的 issue **消失**（或等级下降）——
 *        整块在 `loop_verify_l1.js`（★ N253 拆出：本文件贴死长度棘轮 207+5，而 L1 是最大的一块）；
 *        这里 `require` 回来**再导出** ⇒ `VF.verifyData(...)` 的调用点一行都不用改
 *   L2 语法：`node --check` 每个被改动的 .js
 *   L3 门禁全体：`npm run check`（**全门禁**，条数见 `package.json` 的 `scripts.check`——
 *        这里**不写死数字**：它已经漂过三次（15 → 17 → 18），每次都是"加了套件没人回来改"）
 *        —— 代码级通过的**唯一**判据
 *   L4 深验（可选）：改动落在 `src/core/picks_*` 时加跑 `node test/test_picks.js --fast`
 *
 * ⚠ 2026-09-27 对抗审计修掉的三条（细节与守卫见 `docs/LoopEngineering方案.md` §2）：**A3** `freshRequired` 类动作拿不到
 *   **重新取过**的健康面就记「无法复验」（旧实现必然判失败，还会把同轮已过门的代码改动一起回滚）；**A9** 除「issue 消失」
 *   外还要**不冒出新 blocker**、存档可读天数不减少（否则"写坏存档让缺口消失"会被判成通过）；**A15** 动作自报的
 *   `skipped` **不算通过**（守卫命中 ⇒ 产物根本没动）。这些判据的**实现**现在都在 `loop_verify_data.js`。
 * ==========================================================================*/
"use strict";
const NODE = process.execPath;
/* ★ N253：`check` 与 `verifyData` 都住在 L1 那个模块里（本文件只 require 回来用/再导出）。 */
const { check, verifyData } = require("./loop_verify_l1.js");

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
/* ★ N274：**红了的输出怎么读** —— L3 门禁与 L4 深验共用这一份（此前 L3 有、L4 一个字都不印：只印 `exit 1；命中文件 …`，
 *   读的人看不出**为什么**红，而那正是唯一该看清的时刻）。两条纪律沿用 N261：
 *   ① 计数是**匹配 `/✗|失败|未过|Error/` 的行数**、不是失败条数 ⇒ 明说这是"哪一行的数"，不冒充条数；
 *   ② **完整输出只在本轮控制台**（台账与证据包都不存）⇒ 如实说，别让人去找；
 *   ③ 一行都匹配不上（装不起来 / 崩了 / 换了格式）⇒ 明说"**这**不是「没有失败」"。 */
function failRead(out, cap) {
  const lines = String(out || "").trim().split("\n").filter(l => l.trim());
  const hit = lines.filter(l => /✗|失败|未过|Error/.test(l));
  if (!hit.length) return { hit: 0, lines: lines,
    text: "输出里**一行都匹配不上** ✗/失败/未过/Error（⚠ 这**不是**「没有失败」，是这段输出匹配不上失败字样：装不起来 / 崩了 / 换了格式）" +
      (lines.length ? "" : "⇒ 输出是**空的**（连一行都没有，别当成「没有失败」）") };
  return { hit: hit.length, lines: lines,
    text: "共 " + hit.length + " 行**带失败字样**的输出（⚠ 这是**匹配行数**，不是失败条数；完整输出只在本轮控制台、台账与证据包都不存）：" +
      hit.slice(0, cap).join(" ｜ ") + (hit.length > cap ? " ｜ …另有 " + (hit.length - cap) + " 行未列出" : "") };
}

function verifyGate(ctx) {
  const cmd = ctx.gateCmd || "npm run check";
  const r = ctx.run(cmd, [], { cwd: ctx.root, shell: true, timeoutMs: ctx.gateTimeoutMs || 45 * 60 * 1000 });
  const out = String(r.out || "");
  const okLine = (out.match(/✓.*(全部通过|lint 全部通过|未下降)[^\n]*/g) || []).slice(-3).join(" ｜ ");
  /* ★ N261：红门的读数**不许只留前 4 行、还不说总数** —— 实测 13 行失败读数被印成 4 行、一个字都不提另外 9 行
   *   （读的人分不清"4 条"与"40 条"，而门红正是**唯一**该看清的时刻）；exit 非 0 而一行都匹配不上时，
   *   旧写法印的是**一句空的**「exit 1：」（崩了 / 装不起来那一类，见 `test_loop_cli.js` §45）。★ N274：读法收敛进 `failRead()`。 */
  const FR = failRead(out, 4);
  const tail = FR.lines.length ? " ｜ 输出**末 2 行**（这段输出的收尾，**不是**失败清单）：" + FR.lines.slice(-2).join(" ｜ ") : "";
  return {
    ok: r.code === 0,
    out: out,
    checks: [check("L3 " + cmd, r.code === 0, r.code === 0 ? ("exit 0；" + (okLine || "")) :
      ("exit " + r.code + "：" + FR.text + (FR.hit ? tail : (FR.lines.length ? "⇒ 原文末 2 行：" + FR.lines.slice(-2).join(" ｜ ") : ""))))],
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
  const FR = failRead(r.out, 3), okD = r.code === 0;
  return { ok: okD, checks: [check("L4 test_picks --fast", okD,
    "exit " + r.code + (okD ? "" : "：" + FR.text) + "；命中文件 " + hit.join("、") + unk)], applicable: true };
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
