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

module.exports = { facts, idsOf };
