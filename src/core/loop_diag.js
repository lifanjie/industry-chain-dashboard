/* =============================================================================
 * loop_diag.js — Loop Engineering 的**诊断层**：把观测事实变成"问题 + 证据 + 候选动作"
 *
 * 为什么是**表驱动**：每条规则自带 `id/focus/level/when/evidence/actions` ⇒ "这轮为什么动它"能逐条列出来（可审计）；
 *   加一条规则 = 表里加一行，规则表就是"循环会做什么"的唯一清单（动作白名单在 loop_act.js，两表由 id 相扣）。
 *
 * 等级语义（**决定自主权**，不是装饰）：blocker 数据不可信/链断了——必须动 · warn 需要留意——有确定性修复器就动、
 *   没有就只记 · info 观察项（如每轮的选股证据包）。
 *
 * ⚠ 一条刻意的自律：**诊断层不许"顺手修"** —— 它只产出 {issue, actions}，执行权/风险档/回滚都在 loop_act / loop_core。
 * ==========================================================================*/
"use strict";
/* ★ N122：本文件**不再直接** require `loop_observe` —— 「最近 N 天」的唯一实现如今在 `loop_diag_conds.js`（它持有 OB）。 */

const FOCUS = ["data", "picks", "gate", "robust"];
const LEVEL_RANK = { blocker: 0, warn: 1, info: 2 };

/* ★ N122：规则用的**叶子小工具**已搬进 `loop_diag_conds.js`；★ N236 起**规则表本身**也搬进了 `loop_diag_rules.js`。
 *   这里只 `require` 回来再导出（下面导出表里点名的那些）⇒ 对外的 `DG.*` 面**一字未改**。 */
const { pct, fmtList, recently, recentGaps, broadGap, recentBroad, isNonTrade, stepOf, stepLabel } = require("./loop_diag_conds.js");
/* ★ N282：`loop_brief` 的两个**渲染**入口提到模块级（原来是两处内联 require ⇒ 只保留一处，新增字段不再加 require 处——
 *   `AGENTS.md` 的「requires 处数」是一条 ±8 容差的文档数字门）。`dossier` 原在下面那个函数里 require、`actTag` 给 `issueDetailOf` 用。 */
const { dossier, actTag } = require("./loop_brief.js");

/* ★ N236：**规则表整块搬进 `loop_diag_rules.js`**（本文件贴死 383 = 基线 378 + 容差 5 ⇒ 零余量，而规则表最常改）。
 *   只搬不改：规则文本逐字节照搬（指纹 `435c16482c7981f8` 两边相同）；`require` 回来再导出 ⇒ 调用点一字不改。 */
const { RULES } = require("./loop_diag_rules.js");

/* ---------- 规则用的小工具 ----------
 * ★ N122：`recently`/`recentGaps`/`broadGap`/`recentBroad`/`isNonTrade`/`stepOf`/`stepLabel` 已搬进
 *   `loop_diag_conds.js`（本文件只剩 1 行余量），上面已 `require` 回来 —— 这里不再重复定义。 */

/* ---------- 动作面 ----------
 * ★ N131：`healthActions` / `gateActions` 已整块搬进 `loop_diag_actions.js`（本文件贴死长度棘轮、只剩 2 行余量）。
 *   它们只做"明细 → 白名单动作 id"的翻译（不判定等级、不执行）—— `require` 回来**再导出**，调用点一字不改。 */
const { healthActions, gateActions, forcedRecently, actKey, WINDOW_ROUNDS } = require("./loop_diag_actions.js");
/* ★ N175：「最近 N 轮」的唯一字面量 + "这个 `force` 动作最近已经成功打过上游没" 的台账事实 —— 见该模块抬头。 */

/** 诊断：obs + ctx ⇒ { issues, actions, counts }；ctx = { gates, git, ledger, agentCmd, withPicks } */
function diagnose(obs, ctx) {
  const c = ctx || {};
  const issues = [];
  RULES.forEach(r => {
    let hit = false;
    try { hit = !!r.when(obs, c); } catch (e) { hit = false; }
    if (!hit) return;
    let actions = [];
    try { actions = r.actions(obs, c) || []; } catch (e) { actions = []; }
    issues.push({
      id: r.id, focus: r.focus, level: (typeof r.levelOf === "function" ? r.levelOf(obs, c) : r.level), freshRequired: !!r.freshRequired,
      title: safe(r.title, obs, c, r.id), evidence: safe(r.evidence, obs, c, r.id),
      actions: actions
    });
  });
  /* ★ 自省规则：同一 issue 连续 ≥3 轮还在 ⇒ 自动修复无效，升级（否则循环会永远"成功"地做同一件无效的事） */
  const repeat = repeats(obs, c);
  repeat.forEach(x => {
    const base = issues.filter(i => i.id === x.id)[0];
    /* ★ N27：自省只**计数**、不改规则给的等级；只有规则显式声明 `escalateOnRepeat`（今仅 `health.unobserved`）才抬（§四等级语义）。 */
    if (base) {
      base.repeated = x.rounds; base.baseLevel = base.level;
      if ((RULES.filter(r => r.id === x.id)[0] || {}).escalateOnRepeat) { base.level = base.level === "blocker" ? "blocker" : "warn"; base.escalated = true; }
      /* ★ 自省的**动作面**（方案 §四 N22）：升级后撤下 `force` 动作（它按定义就是"按下幂等守卫、再打一次上游"，
       *   实测第 17/18/19 轮连打三次、输出逐字相同）；幂等动作照发。 */
      const acts = base.actions || [], kept = acts.filter(a => !(a.args && a.args.force === true));
      if (kept.length !== acts.length) {
        base.actions = kept.concat([{ action: "agent.dossier", args: { topic: "repeat-force:" + base.id }, why: "`force` 动作连续 " + x.rounds + " 轮无效 ⇒ 不再重打上游（R6）；未配 --agent-cmd 时它是 `pending`（不算成功，也不叫收敛）" }]);
        base.title += "（自省：已撤下连续 " + x.rounds + " 轮无效的 `force` 动作，改交 agent/人工）";
      }
    }
    else issues.push({ id: "loop.repeat:" + x.id, focus: "robust", level: "warn", repeated: x.rounds, escalated: true, baseLevel: "info",
      /* ★ N123：走到这个 `else` 就是 **`base` 不存在** = **本轮诊断里没有它**（可能已被人工/上游的既有生成器修好），
       *   而旧标题只写「已连续 N 轮未消」⇒ 读起来像"现在还坏着"（实测 2026-09-28：`chain.step-lag` 已被 N120 的刷新修好，
       *   这句话照旧挂着，运维得去读代码才知道"本轮其实没观测到"）。**只改措辞**：等级/动作/`repeated` 一字不动。 */
      /* ★ N239：`attempted === false`（有候选动作、窗口里**一次都没跑**）时不许说「自动修复无效」——
       *   那是"没有自动修复"而不是"无效"。`null`（判不了）照旧说老话。 */
      title: "`" + x.id + "` 台账里已连续 " + x.rounds + " 轮未消，但**本轮没有再观测到它**（" + (x.attempted === false
        ? "候选动作全是 agent/人工类、窗口内**一次都没跑过** ⇒ **不是「自动修复无效」，是「没有自动修复」**"
        : "自动修复无效 ⇒ 交人工/agent") + "）",
      evidence: "台账里最近 " + x.rounds + " 轮都命中同一条；**本轮诊断里没有它** ⇒ 别照旧重打同一个动作 —— 连续计数只在**真跑记账**时才归零（`--dry` 不写台账，所以它会一直挂在这里）",
      actions: [{ action: "agent.dossier", args: { topic: "repeat:" + x.id }, why: (x.attempted === false
        ? "**从来没跑过自动修复**（候选动作是 agent/人工类，或一直被闸门挡着 ⇒ 要人给开闸/给 `--agent-cmd`）⇒ 交出去"
        : "自动修复已被证明无效 ⇒ 交出去") + "；**不许**因为「这一轮恰好没观测到它」就变成没有动作的「收敛」" }] });
  });
  /* ★ N175：**同一个 `force` 动作不许反复打上游** —— 台账里最近 `WINDOW_ROUNDS` 轮已经**成功**跑过它
   *   （同 action + 同 args、`status:"ok"`）而这一轮它又被规划出来（= 问题没消）⇒ 撤下、交 agent/人工。
   *   补的是上面 N22 的**计数漏洞**：N22 按 issue id 计连续，而 `health.error`/`health.warn` 只是同一个
   *   健康面等级的两个取值 ⇒ **严重度一变 id 就换代、计数清零、`force` 又拿回配额**（实测第 46 → 47 轮）。
   *   判据/取舍一字不落地写在 `loop_diag_actions.forcedRecently` 抬头；命中后 N22 已撤下的那些是空集 ⇒ 不重复挂条。 */
  const forced = forcedRecently(c.ledger);
  if (forced.size) issues.forEach(i => {
    const acts = i.actions || [];
    const drop = acts.filter(a => a.args && a.args.force === true && forced.has(actKey(a)));
    if (!drop.length) return;
    const hit = forced.get(actKey(drop[0])) || {};
    i.actions = acts.filter(a => drop.indexOf(a) < 0).concat([{ action: "agent.dossier", args: { topic: "upstream-forced:" + i.id },
      why: "同一个 `force` 动作（强制重取 ⇒ **真打上游**）在台账第 " + hit.round + " 轮已经**成功**跑过、而问题仍在 ⇒ 不再重打（R6：越重试越封）；交 agent/人工" }]);
    i.title += "（自省：同一条 `force` 动作台账第 " + hit.round + " 轮已成功打过上游而未消 ⇒ 不再重打）";
  });
  clockStuckNotes(issues, c.ledger);   /* ★ N240：把"等不出来"贴在计划行的 `why` 上（唯一实现仍在 loop_ledger） */
  issues.sort((a, b) => (LEVEL_RANK[a.level] - LEVEL_RANK[b.level]) || a.id.localeCompare(b.id));
  const counts = { blocker: 0, warn: 0, info: 0 }; issues.forEach(i => { counts[i.level]++; });
  const focusCounts = {};
  FOCUS.forEach(f => { focusCounts[f] = issues.filter(i => i.focus === f).length; });
  return { issues: issues, counts: counts, focusCounts: focusCounts };
}
/* ★ 给下游脚本的**结构化**诊断（`--json` 与台账同源）：只发 id 的话，"原生告警 vs 自省升级的稳态"下游分不清。
 *   ★ N45：`actionIds` 也一样 —— 只给 `actions` 的**条数**，下游分不清"这条 blocker 本来就没有动作"与
 *   "它的动作被本轮 `--skip` 排除掉了"（`scripts/loop.js` 的汇总要用这个区分，实测见方案 §九 N45）。
 *   ★ N95：**`title` 也要发** —— 它是这条诊断的**可读结论**（人看那一面 `loop_core` 打的就是它：
 *   `[level] id —— title`），而机器面此前**只有 id**：实测 `--once --dry --json` 里
 *   "整份 JSON 连「搬移口径」「停牌」「非交易日快照」这些**判读依据**都不出现"（都是 `title` 里的字）。
 *   后果与 §N8 同类：只读机器面的 agent 知道 `flow.carried` **这个名字**，却不知道这条规则自己写着
 *   "**非交易日快照 ⇒ 正常，不是数据问题**" ⇒ 会去修一个不是问题的问题。
 *   ⚠ 口径**原样透出**（`title` 是规则里唯一的可读结论，`diagnose()` 里已渲染成字符串），不在这里另写措辞。 */
const issueDetailOf = (issues) => (issues || []).map(i => ({ id: i.id, focus: i.focus, level: i.level, baseLevel: i.baseLevel || i.level, escalated: !!i.escalated, repeated: i.repeated || 0, actions: (i.actions || []).length, actionIds: (i.actions || []).map(a => a.action), actionTags: (i.actions || []).map(a => a.action + require("./loop_brief.js").actTag(a)), title: String(i.title == null ? "" : i.title), evidence: String(i.evidence == null ? "" : i.evidence) }));
/* ★ N282：`actionTags` = 带**身份**的动作名（`data.chain-step[history]` / `agent.dossier[snapshot]`，渲染器是 `loop_brief.actTag` 这个唯一实现）。
 *   `actionIds` **不动**（它是机器逻辑的键：`skippedBlockers` 拿它比 `--skip`、`repeats()` 拿它判 `attempted`），
 *   但只有名字 ⇒ 真台账实测 **13/36 轮**出现同一 issue 里重复的 id（第 31–36 轮 `chain.step-lag` 是 6–7 个 `data.chain-step`、
 *   `health.error` 是 2 个 `agent.dossier`）—— 读记录的人分不出是**哪几步**、**哪几件事**。 */
/** ★ N45：哪些 blocker 的可用动作**一个不剩地全被 `--skip` 排除**了 —— `scripts/loop.js` 的汇总靠它把
 *   "真的没有可用动作" 与 "有动作、但**人自己**跳过了" 分开（实测：空数据根上 13 个动作全被
 *   `--skip=data.chain-step` 排除 ⇒ 旧输出照样说"没有可用动作"）。放这里是为了**能单测边界**：
 *   部分跳过（不影响计划）不提、没有动作的不提、落在 `focus` 外的不提（那是 N44 那行的职责）。 */
function skippedBlockers(issueDetail, opts) {
  const o = opts || {}, skip = o.skip || [], focus = o.focus && o.focus.length ? o.focus : null, out = [];
  (issueDetail || []).forEach(i => {
    if (i.level !== "blocker" || (focus && focus.indexOf(i.focus) < 0)) return;
    const ids = i.actionIds || [];
    if (ids.length && ids.every(a => skip.indexOf(a) >= 0)) out.push({ id: i.id, actionIds: Array.from(new Set(ids)) });
  });
  return out;
}
function safe(fn, obs, ctx, id) {
  try { return String(fn(obs, ctx)); } catch (e) { return "（规则 " + id + " 的证据渲染失败：" + e.message + "）"; }
}

/** 连续命中统计：从最近一轮往回数，同一条 issue 连续出现的轮数。
 *  ★ N239：每项还带 `attempted`（窗口里这条的候选动作**真跑过**没有：`true`/`false`/`null`=判不了）
 *  与 `actionIds` —— 两个面靠它把「自动修复**无效**」与「**没有**自动修复（一次没跑）」分开说。 */
function repeats(obs, ctx) {
  const rounds = (ctx.ledger && ctx.ledger.rounds) || [];
  if (rounds.length < 2) return [];
  const ids = new Set();
  rounds.slice(-WINDOW_ROUNDS).forEach(r => (r.issues || []).forEach(i => ids.add(i)));
  const out = [];
  ids.forEach(id => {
    const rule = RULES.filter(x => x.id === id)[0] || {};
    /* ★ N23/N29：`steady`（常态/成功类）与**自省自己的产物**（`loop.repeat:*`）都不进自省 —— 前者的"连续"不含信息，
     *   后者会在基础 id 掉出 8 轮窗口后自己变成"连续 ≥3 轮"、套娃成 `loop.repeat:loop.repeat:*`（实测可复现）；★ N26：`freshRequired` 的"连续"按观测到的轮次数。 */
    if (rule.steady || /^loop\.repeat:/.test(id)) return;
    /* ★ N171：**"从没有过可用动作"的 id 不算「自动修复无效」** —— 真台账实测（2026-09-29 第 45 轮）：
     *   `flow.missing-old` 与 `flow.missing-recent` 的记录里 `actions: 0`，却连续 **44** 轮挂在
     *   「连续 ≥3 轮未消（自动修复已证明无效）」里 —— 而这两条按 R6 **有意不给动作**（陈年缺口不打上游 /
     *   个别票缺几行多为停牌）⇒ 那句话**是假的**，还把 `needsHuman` 永久顶起来（§N58 的"永久报警"）。
     *   判据只用**记录里已有的证据**（`issueDetail[].actions`，N107/N131 起每轮都写）：窗口里凡有
     *   `issueDetail` 的轮次，这条 id **从来没出现过 >0 个候选动作** ⇒ 不计连续。
     *   ⚠ 老记录**没有** `issueDetail` ⇒ **不抑制**（判不了就不动，宁可多报）。 */
    const seen = rounds.slice(-WINDOW_ROUNDS).map(r => ((r.issueDetail || []).filter(x => x && x.id === id)[0] || null)).filter(Boolean);
    if (seen.length && !seen.some(x => Number(x.actions) > 0)) return;
    /* ★ N239：**「自动修复无效」也必须有证据** —— N171 只堵了"从来就没有候选动作"那一种；实测真台账第 47–49 轮：
     *   `flow.carried` 的候选动作**只有** `agent.dossier`（要人/agent 动手），而窗口里它的执行记录**全是 `pending`**
     *   （等 agent：没配 `--agent-cmd`）⇒ 两个面却一直说「自动修复已被证明无效」——**那是假的**：一次都没跑过。
     *   判据只用记录里已有的字段：候选动作 id 取 `issueDetail[].actionIds`（N107/N131 起每轮都写），执行记录取
     *   `executed[]`（`action` + `status` + **`from`** = 那条执行是替哪个 issue 做的，防"同一个动作替别人跑过"被算进来）。
     *   ⇒ `attempted:true`（窗口里真跑过，含跑失败）/ `false`（有候选动作但**一次都没执行**）/ `null`（**判不了**：老记录没有
     *   `issueDetail.actionIds`）—— `null` 一律照旧说老话，**不猜**（本仓"判不了就不动"的老规矩）。 */
    const cand = new Set();
    seen.forEach(x => { if (Array.isArray(x.actionIds)) x.actionIds.forEach(v => cand.add(v)); });
    let attempted = null;
    if (cand.size) {
      attempted = false;
      rounds.slice(-WINDOW_ROUNDS).forEach(r => (r.executed || []).forEach(e => {
        if (!cand.has(e.action) || (e.status !== "ok" && e.status !== "failed")) return;
        if (e.from != null && e.from !== id) return;
        attempted = true;
      }));
    }
    let n = 0;
    for (let i = rounds.length - 1; i >= 0; i--) {
      const rr = rounds[i];
      if (rule.freshRequired && (rr.issues || []).indexOf("health.unobserved") >= 0) continue;
      if ((rr.issues || []).indexOf(id) < 0) break;
      n++;
    }
    if (n >= 3) out.push({ id: id, rounds: n, attempted: attempted, actionIds: Array.from(cand) });
  });
  return out;
}

/** ★ N240：**计划里"等不出来"的那条，要在诊断/计划面就点名** —— 运维的第一步是 `--dry` 看诊断与计划，
 *  而 N237 那条事实此前只印在 `--status` 上。实测（2026-09-30 03:0x，真数据根）：`--dry` 的计划行只写
 *  「产物超期 = 该步被守卫跳过或失败」⇒ 读的人以为"现在真跑就能补上"，而真跑一轮还是 SKIP（白费一轮）。
 *  判据 = `loop_ledger.clockStuckFacts()`（**唯一实现**，不另写一套"等了多久"）；本函数只往 `actions[].why`
 *  追加一句，**不改等级 / 不改动作 / 不改条数**（`plan()` 原样透出 `why` ⇒ 立刻在 `--dry` 的计划行上生效）。
 *  @returns {number} 追加过几条（守卫据此数得清，也防"函数空转"） */
function clockStuckNotes(issues, ledger) {
  const stuck = require("./loop_ledger.js").clockStuckFacts(ledger, {});
  if (!stuck.length) return 0;
  let n = 0;
  (issues || []).forEach(i => (i.actions || []).forEach(a => {
    const hit = stuck.filter(s => s.action === a.action && ((a.args && a.args.step) || null) === s.step)[0];
    if (!hit) return;
    a.why = String(a.why == null ? "" : a.why) + "（⚠ **等不出来**：这件在台账最近 " + hit.rounds.length + " 轮（第 " +
      hit.rounds.join("、") + " 轮）每一轮都被它自己的守卫挡下、跨 " + hit.hours + " 小时、**一次都没跑成** ⇒ " +
      "**现在真跑大概率还是 SKIP**（环路不是定时器）—— 去它自己的窗口内（如收盘后）真跑一轮）";
    n++;
  }));
  return n;
}

/** 去重后的动作计划（保序；同一动作+参数只出一次；chain-step 之间按 STEPS 顺序） */
function plan(issues, opts) {
  const o = opts || {};
  const focus = o.focus && o.focus.length ? o.focus : FOCUS.slice();
  const skip = o.skip || [];
  const seen = {}, out = [];
  issues.forEach(i => {
    if (focus.indexOf(i.focus) < 0) return;
    if (i.level === "info" && i.actions.length === 0) return;
    i.actions.forEach(a => {
      if (skip.indexOf(a.action) >= 0) return;
      const k = a.action + ":" + JSON.stringify(a.args || {});
      if (seen[k]) return;
      seen[k] = 1;
      out.push({
        action: a.action, args: a.args || {}, why: a.why || "",
        from: i.id, focus: i.focus, level: i.level,
        freshRequired: !!i.freshRequired      /* A3：判据只在健康面里的动作，必须能重新取到健康面 */
      });
    });
  });
  return orderChainSteps(out, o.steps);
}

/**
 * ★ A8：多个 close_chain 步骤**必须按 `STEPS` 表下标执行**（旧实现按"等级+id"排 ⇒ `index` 会排在 `bars` 前，
 *   拿昨日大盘比今日个股：不报错、只**静默产错数据**）。这里只重排 chain-step，**槽位不动**（调用方还要用
 *   `level` 决定先修哪个）。判据与负向用例见方案 §四 A8。
 */
function orderChainSteps(list, steps) {
  if (!steps || !steps.length) return list;
  const idxOf = (item) => {
    const step = item.args && item.args.step;
    for (let i = 0; i < steps.length; i++) if (steps[i].key === step) return i;
    return steps.length;                       /* 未知步骤排最后 */
  };
  const slots = [];
  list.forEach((x, i) => { if (x.action === "data.chain-step") slots.push(i); });
  if (slots.length < 2) return list;
  const items = slots.map(i => list[i]).sort((a, b) => idxOf(a) - idxOf(b));
  slots.forEach((pos, k) => { list[pos] = items[k]; });
  return list;
}

/** 证据包渲染搬到了 `loop_brief.js`（文件长度棘轮：六个环路文件都是 0 行余量 ⇒ 按仓里做法拆），此处**再导出**，调用点不变
 *  ★ N282：require 已提到文件头（与 `actTag` 合并成一处），这里不再重复 require。 */

module.exports = { RULES, FOCUS, LEVEL_RANK, diagnose, plan, orderChainSteps, dossier, repeats, clockStuckNotes, healthActions, gateActions, issueDetailOf, skippedBlockers,
  /* ★ N122：搬进 `loop_diag_conds.js` 的那批**照旧导出**（对外面一字不改，将来有调用方也不用回来找）。 */
  recently, recentGaps, broadGap, recentBroad, isNonTrade, stepOf, stepLabel, pct, fmtList };
