/* =============================================================================
 * loop_diag_actions.js — 诊断层的**动作面**：把「健康面明细 / 门禁违例」映射成候选动作。
 *
 * 为什么单列（2026-09-28，N131）：`loop_diag.js` 贴死 `lint.js` 的长度棘轮（基线 378 + 容差 5 = 383），
 *   实测只剩 **2 行**，而规则表（`RULES`）是这套东西最常改的地方 ⇒ 下一次加规则/改措辞就会被判违例。
 *   按本仓纪律（热点文件只许拆分）把这一层搬出来 —— 判据、措辞、去重口径**一字未改**，
 *   `loop_diag` 用 `require` 回来再导出 ⇒ `DG.healthActions` / `DG.gateActions` 的对外面不变
 *   （`test_loop.js` §5、`test_loop_regressions.js` §N20/N129 一直在直接调它们）。
 *
 * 这一层只管"**把已有的明细翻译成白名单里的动作 id**"：
 *   · 不判定等级、不决定要不要修、不执行任何东西（执行权在 `loop_act`，风险档在 `planRisk`）；
 *   · 动作 id 必须在 `loop_act.ACTIONS` 里登记（`test_loop.js` 有一条跨表不变量钉着这一点）；
 *   · **只映射确定性可修的那几条**，其余一律交 `agent.dossier`（"要理解语义再改"）。
 * ⚠ 两条纪律（都在别处有守卫，这里只写清）：
 *   ① 不重复实现宿主的判定 —— 健康面的判定权仍在 `snapshot_health`（这里只读它的明细文字）；
 *   ② 会**写门禁基线**的动作要 `ctx.allowBaselineUpdate` 才发（N108：单独发 bump 注定被回滚，见下）。
 * ==========================================================================*/
"use strict";

/** `/api/health` 明细 → 候选动作。**只映射确定性可修的那几条**，其余交给 agent/人 */
function healthActions(obs) {
  const out = [];
  const texts = (obs.health.items || []).filter(x => x.level !== "ok").map(x => x.text).join(" ");
  if (/板块资金流.*(未取到|沿用|未更新)/.test(texts) || /腾讯降级源/.test(texts)) {
    out.push({ action: "data.chain-step", args: { step: "sectors", force: true }, why: "板块列表沿用旧份/降级：重跑该步**并强制重取**（当天幂等守卫会被 --force 按下；限流时会如实再标记）" });
  }
  if (/日线缓存.*天未更新/.test(texts) || /指数基准.*天未更新|指数基准落后/.test(texts)) {
    out.push({ action: "data.chain-step", args: { step: "bars" }, why: "日线/指数基准陈旧 —— 注意 bars 必须先于 index 跑（顺序在 STEPS 表里）" });
    out.push({ action: "data.chain-step", args: { step: "index" }, why: "指数基准必须与日线同拍" });
  }
  /* ★ N314：选股连榜 / 左侧清单的数据日落后或缺失（★ N311 起由 `badge_clock` 报进健康面）——
   *   这两条与下面 N296 的"作战单"**正相反**：它们**就是**收盘链的产物（`picks` / `leftside` 两步，见 `close_chain` 的 STEPS 表）
   *   ⇒ 可以映射成"重跑那一步"。两步都自带「≥15:05 且当天未生成」守卫：盘中跑会自报 SKIPPED ⇒ 环路按 N104 记
   *   `pending`/等钟点，**不计成功**（不会把"还没到点"洗成修好了）。
   *   不加 `force`：按数据日判新旧即可，别按掉幂等守卫去打上游（R6）。 */
  if (/选股连榜(落后|缺失)/.test(texts)) {
    out.push({ action: "data.chain-step", args: { step: "picks" }, why: "选股连榜落后/缺失 —— 它就是收盘链 `picks` 步的产物" });
  }
  if (/左侧清单(落后|缺失)/.test(texts)) {
    out.push({ action: "data.chain-step", args: { step: "leftside" }, why: "左侧清单落后/缺失 —— 它是收盘链 `leftside` 步的产物" });
  }
  /* ★ N296：**`/明日作战单落后/` 不再映射任何动作** —— 明日作战单（`night_data.js`）**不在收盘链的 13 步里**：
   *   它由**服务端**在当天 22:00 后生成（`server.js` 的 startNightPlan + `night_core` 的 `mins < 22*60` 守卫）。
   *   旧映射发 `data.chain-step[picks]`、why 写着"作战单由 picks 一步产出"—— **那是错的**：实测 2026-09-30 第 50 轮
   *   picks 自报 SKIPPED（当天已写入）、issue 照旧、产物没前进 ⇒ 环路把**自己**记成 failed（退出码 1），
   *   而这条动作**结构上永远清不掉它**（每轮重复一次）。人工/定时器动作与判据见 `loop_diag_conds.nightPlanNote()`。 */
  /* ★ N129：`&& !out.length`（首版兜底）会让「快照整轮失败」在已有别的健康动作时**连动作都没有**（实测 2026-09-28：
   *   `snapshot_fail.txt` 929 只、收盘后那次抓取全失败，计划里却只有一句重跑 sectors）⇒ 它与别的动作**并存**、不是替代。 */
  if (/快照|抓取失败/.test(texts)) {
    out.push({ action: "agent.dossier", args: { topic: "snapshot" }, why: "上游抓取问题要判断是限流还是改版（快照只能当天抓 ⇒ 不能靠反复重跑补回来，R6）" });
  }
  return out;
}

/** lint 违例 → 候选动作（id 必须在 loop_act 的 ACTIONS 里登记） */
function gateActions(violations, ctx) {
  const out = [], seen = {};
  const push = (action, why, args) => { const k = action + ":" + JSON.stringify(args || {}); if (!seen[k]) { seen[k] = 1; out.push({ action: action, args: args || {}, why: why }); } };
  violations.forEach(v => {
    const t = v.rule + " " + v.msg;
    if (/壳缓存/.test(t)) {
      /* ★ N108：单独跑 bump **注定被回滚**（实测：升完 CACHE 门禁仍报「基线指纹还是旧的」⇒ L3 红 ⇒ R3 回滚）。
       *  ⇒ 只有开了 `--allow-baseline-update` 才发 bump（那时 bump+record 是一对、能一起过门）；"CACHE 已变"那条连 bump 都不发（再升一版是无操作）。 */
      if (/(仍是|先升)/.test(t) && ctx && ctx.allowBaselineUpdate) push("fixer.shell-cache-bump", "SHELL 内容变了但 CACHE 没升版 ⇒ 老客户端命中旧壳");
      push("fixer.baseline-record", "壳缓存指纹要同步：**先**把 public/sw.js 的 CACHE 升一版，**再**跑这条（否则工具会拒绝记录）", { which: "constraints", reason: "loop: 壳缓存指纹同步" });
    }
    else if (/roadmap\s*体量/.test(t)) push("fixer.roadmap-archive", "roadmap 超上限 ⇒ 按季归档（幂等、节内逐字节照搬）");
    else if (/门禁棘轮|CI 一致性|约束项/.test(t)) push("fixer.baseline-record", "门禁基线要记录既成事实", { reason: "loop: " + t.slice(0, 70) });
    else if (/文件长度/.test(t)) push("fixer.baseline-record", "文件变短/新增，棘轮可收紧", { reason: "loop: " + t.slice(0, 70) });
    else push("agent.dossier", "非确定性违例（需理解语义再改）", { topic: "gate:" + v.rule });
  });
  return out;
}

/* =============================================================================
 * ★ N175：「最近 N 轮」的**唯一字面量** + **同一个 `force` 动作不许反复打上游**的判据。
 *
 * 为什么需要（实测第 46 → 47 轮）：`healthActions` 对"板块降级"发的是 `data.chain-step [sectors] + force:true`
 *   （§N20：不带 force 当天注定 SKIPPED），而 `force` 按定义就是"**按下幂等守卫、再打一次上游**"。
 *   N22 的自省本该在"连续 ≥3 轮无效"后撤下它，但 N22 按 **issue id** 计连续，而健康面那三个 id 只是
 *   `obs.health.level` 的三个取值（`health.error` / `health.warn` / `health.unobserved`，见 `loop_diag` 的 `RULES`）
 *   ⇒ **严重度一变，id 就换代、计数从零开始、`force` 又拿回配额**。实测：第 46 轮
 *   `health.warn` 的强制重取真跑了 **26.9s**（`status:"ok"`），第 47 轮它**又被计划出来**；
 *   只要 error/warn 隔轮翻转，两个 id 的连续数都到不了 3 ⇒ 那个 28s 会**一直**打上游（正撞 R6「越重试越封」）。
 *
 * 判据只用**台账里的执行事实**（`executed[].action/args/status`）：不数 id、不引入新的时间窗
 *   （「最近 N 轮」与 `repeats()` 的候选窗口共用下面这个字面量）。
 * ⚠ 三处**有意不抑制**：① 非 `force` 动作（每日该跑就跑）② 上次 `status !== "ok"`（**失败要能重试**）
 *   ③ 老记录没有 `args`（判不了就不动 ⇒ 宁可多打一次，也不要静默关掉正常的重取）。
 * ==========================================================================*/
const WINDOW_ROUNDS = 8;
const canonArgs = (a) => JSON.stringify(Object.keys(a || {}).sort().map(k => [k, a[k]]));
/** 动作的**身份键**（`action` + 规范化后的 `args`；键序无关）—— 台账 `executed[]` 与候选动作两边都用它比对 */
const actKey = (a) => ((a && a.action) || "") + "|" + canonArgs(a && a.args);
/** 最近 `WINDOW_ROUNDS` 轮里**成功跑过**的 `force` 动作 → 那一轮的轮号/时间（后来的覆盖先前的 ⇒ 留最近一次） */
function forcedRecently(ledger) {
  const out = new Map();
  ((ledger && ledger.rounds) || []).slice(-WINDOW_ROUNDS).forEach(r => (r.executed || []).forEach(x => {
    if (!x || x.status !== "ok" || !x.args || x.args.force !== true) return;
    out.set(actKey(x), { round: r.n, at: r.at || null });
  }));
  return out;
}

module.exports = { healthActions, gateActions, forcedRecently, actKey, WINDOW_ROUNDS };
