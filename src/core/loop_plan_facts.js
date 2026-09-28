/* =============================================================================
 * loop_plan_facts.js — 「这一轮本来能做多少」的**唯一实现**（★ N151：拆分 + 减法账）
 *
 * 为什么单列（两条理由，都是本仓的既有纪律）：
 *   ① **热点文件只许拆分**：`loop_core.js` 已经涨到 **445 = 基线 445**（容差 5 ⇒ 实际余 5 行），
 *      而这段"计划 + 参数差集"在 N148/N149/N150 三轮里连着加了三处补丁 ⇒ 按纪律整块搬出来
 *      （本仓已按这条拆过 N96/N113/N114/N116/N118/N122/N126/N127/N131/N140 十次）。
 *   ② **减法账**：记录里的 `plan` 是**过滤后**的，而"为什么短"散在五处（`--focus` / `--skip` / 起点脏 /
 *      git 读不到 / 健康面不可重取）—— 本模块把**参数那两处**算清楚，并给出**全量**（`all`），
 *      于是 `全量 ≥ 计划` 成了一条可断言的不变量（读者不必自己减）。
 *   ③ ★ N157：这份账还要**读得出来** —— `accountOf()` 把七个数量化、`line()` 是那**一句话的唯一实现**
 *      （`--status` 人看面与**运行日志**共用它）。此前 `droppedByFocus`/`droppedBySkip` 在 `src/` 里
 *      **一次都没被印过**：被 `--skip` 砍掉 13 条的那一轮，日志只说「计划 0 个动作」，而无人值守时
 *      cron 日志常常是唯一看得见的东西。
 *      ⚠ `planned` **必须**是**起点/观测也过滤过**的那份计划（`loop_core` 里那个 `plan` 变量）——
 *        `facts().plan` 在起点脏时比它大，直接拿来印会写出「计划 2 条」而实际一条都没执行（实测抓到）。
 *      ⚠ N157 之前写下的轮次里 `droppedByDirty` 与 `droppedGitUnsafe` 可能**同值**（当时两列一起推），
 *        读历史轮次时以 `droppedByDirty` 为准。
 *
 * ⚠ 身份键必须与 `plan()` 自己的去重键**同源**：`action + JSON.stringify(args)`。
 *   只取 `action` 会把 `agent.dossier` 的不同 `topic` 折叠成一个 ⇒ 差集**永远为空**
 *   （N149 第一版就是这么错的，实测当场抓到：`agent.dossier` 的 gate/health 两条被折叠成一条）。
 * ⚠ 本模块**不认识**动作白名单、也不 require `loop_act.js`（那是宿主的事）：它只做"同一份 `plan()` 换参数再算一次"。
 * ==========================================================================*/
"use strict";

/** 身份键：与 `loop_diag.plan()` 里 `k = a.action + ":" + JSON.stringify(a.args || {})` **同源**。 */
const idsOf = (ps) => (ps || []).map(p => p.action + ":" + JSON.stringify(p.args || {}));

/**
 * @param diag `loop_diag.diagnose()` 的结果（只读 `issues`）
 * @param opts `{focus, skip, steps}` —— 本轮**真的**参数
 * @returns {{plan:Array, planned:string[], all:string[], droppedByFocus:string[], droppedBySkip:string[]}}
 *   `all` = 不按 focus/skip 过滤的**全量**（`all.length ≥ planned.length` 恒成立）；
 *   `droppedByFocus` = 「放开 focus、保留 skip」− 真的计划；`droppedBySkip` = 「保留 focus、放开 skip」− 真的计划。
 */
function facts(diag, opts) {
  const o = opts || {}, DG = require("./loop_diag.js");
  const plan = DG.plan(diag.issues, { focus: o.focus, skip: o.skip, steps: o.steps });
  const planned = idsOf(plan);
  return {
    plan: plan,
    planned: planned,
    all: idsOf(DG.plan(diag.issues, { focus: DG.FOCUS.slice(), skip: [], steps: o.steps })),
    droppedByFocus: idsOf(DG.plan(diag.issues, { focus: DG.FOCUS.slice(), skip: o.skip, steps: o.steps })).filter(x => planned.indexOf(x) < 0),
    droppedBySkip: idsOf(DG.plan(diag.issues, { focus: o.focus, skip: [], steps: o.steps })).filter(x => planned.indexOf(x) < 0)
  };
}

/** ★ N157：把「这一轮本来能做多少」打成**七个可核的数** —— 两个来源（**跑的那一轮**用 `facts()` + `loop_core`
 *  的起点/观测三类挡下；**事后读台账**用 `loop_ledger.planAccount()`）都归到这一个形状，好让**措辞**只有一份。
 *  ⚠ `planned` **必须**传**过滤后**的那份计划（`loop_core` 里那个 `plan` 变量）：`facts().plan` 是**参数过滤后、
 *    起点/观测过滤前**的，起点脏时两者会不等 —— 本轮第一版就踩了（实测：树脏 ⇒ 动作全被丢，日志却写「计划 2 条」）。 */
function accountOf(f, drops, plannedPlan) {
  const d = drops || {};
  return { planAll: ((f && f.all) || []).length, planned: ((plannedPlan || (f && f.plan)) || []).length,
    focus: ((f && f.droppedByFocus) || []).length, skip: ((f && f.droppedBySkip) || []).length,
    dirty: (d.dirty || []).length, gitUnsafe: (d.gitUnsafe || []).length, freshHealth: (d.freshHealth || []).length, fieldFrom: null };
}

/** 计划账那**一句话的唯一实现**（★ N157 —— 此前 `showStatus` 里有一份、运行日志里**一份都没有**）：
 *  跑的那一轮（`accountOf`）与 `--status`（`loop_ledger.planAccount`）都用它，两面**不可能**各说一套数。
 *  ⚠ 缺失（老台账没这几个字段）⇒ 打「—」并说清"没记"，**不许**当 0。`changed` 只给**日志面**用：
 *    没挡下任何东西时（`全量 == 计划` 且五类都是 0）那一行**不印**，免得每轮多一行噪音。 */
function line(acc) {
  const a = acc || {}, g = (v) => (v == null ? "—" : String(v));
  const head = "全量 " + g(a.planAll) + " 条 · 计划 " + g(a.planned) + " 条 · 被**参数**挡下 focus " + g(a.focus) + " / skip " + g(a.skip) +
    " · 被**起点与观测**挡下 起点脏 " + g(a.dirty) + " / git 读不到 " + g(a.gitUnsafe) + " / 健康面不可重取 " + g(a.freshHealth);
  if (a.planAll == null) return { changed: false, text: head + "　—— ⚠ 这一轮**没记** `planAll`：" +
    (a.fieldFrom == null ? "**本台账一轮都没有**（`planAll`/`droppedByFocus`/`droppedBySkip` 是 N148/N149/N151 才进记录的）"
      : "`fieldFrom` 说它**自第 " + a.fieldFrom + " 轮起才有**") + " ⇒ 上面的「—」是**没记**，不是 0" };
  return { changed: !(a.planAll === a.planned && !a.focus && !a.skip && !a.dirty && !a.gitUnsafe && !a.freshHealth), text: head +
    "　—— ⚠ 这几个数**各自独立统计**、**不保证**相加等于全量（`--focus` 与 `--skip` 同时生效时，被两者同时挡下的动作两边都不算）⇒ 别拿它们去凑账" };
}

module.exports = { facts, idsOf, accountOf, line };
