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
  if (/明日作战单落后/.test(texts)) out.push({ action: "data.chain-step", args: { step: "picks" }, why: "作战单由 picks 一步产出" });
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

module.exports = { healthActions, gateActions };
