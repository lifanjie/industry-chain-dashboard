/* =============================================================================
 * picks_log.js — 选股日志（台账）的工具函数（P2 从 picks_core.js 拆出）
 *
 * 内容：
 *   `mergeDays`   把"按日拉回来的日志"按**回放语义**合并（实盘日不得被回放覆盖）
 *   `trimLegacy`  裁掉日志里的历史遗留字段（保持台账精简、便于 diff）
 *
 * 为什么单独成模块：两者都是**纯数据变换**（不读 CFG、不读盘、不 require 任何模块 —— 用
 * `tools/picks_split_plan.js --group=mergeDays,trimLegacy` 量出"需要注入的顶层函数 = 0、引用的常量 = 0"），
 * 而它们又是"日志能否安全重算"的闸门。住在 6000 行的 picks_core 里，改一条合并规则要在算法堆里翻。
 *
 * 导出面与拆分前一致；picks_core 用同名别名转发，调用点（`saveLog`/`buildPack`/`refresh`）不用改。
 * ==========================================================================*/
"use strict";

/* 按 date 并集合并：同一天以新数据为准，旧日志里其它天原样保留。
 * ⚠ 但**实盘日（bf=false）不被回放日（bf=true）覆盖** —— 回放没有资金项、且
 * 股性/质量带前视偏差，用它盖掉实盘记录会静默降低数据质量。
 * 实测踩过：回放的最后一日本来就是今天，结果日志天数比预期少 1，实盘记录被换掉。
 *
 * ★ 唯一例外：实盘日的**坐标已过期**（staleLive）。历史源端延长（60 → 210 → 400 → 640 根）
 * 或 640 根滚动窗口前移，会让旧记录的 dayIdx 整体漂移，不再对应它的 date。此时那条实盘记录
 * 既不能用（下游 okDay 会按 n/rule 筛掉它）、又挡着正确的回放记录落盘，造成「面板有、日志缺」
 * 的一致性漂移。这类过期实盘记录应由回放日（按当前 K 线重算、坐标自洽）接管；非过期实盘日
 * 仍坚持不被回放覆盖（保留真实资金项）。 */
function mergeDays(oldDays, newDays, ctx) {
  const by = {};
  const staleLive = d => {
    if (!ctx || typeof ctx.dayIdxOfDate !== "function" || !d || d.dayIdx == null) return false;
    const i = ctx.dayIdxOfDate(d.date);
    return i != null && i !== d.dayIdx;
  };
  const put = d => {
    if (!d || !d.date) return;
    const cur = by[d.date];
    if (cur && cur.bf === false && d.bf === true && !staleLive(cur)) return;
    by[d.date] = d;
  };
  (oldDays || []).forEach(put);
  (newDays || []).forEach(put);
  return Object.keys(by).sort().map(k => by[k]);
}

/* 旧口径面板瘦身：只保留"换个口径/换个期限，结论是否一样"真正要用的字段。
 * 整份面板会让 picks_data.js 成倍增长，而没有一处会用到其余字段。 */
function trimLegacy(B) {
  const H = B.panel.mainHorizon, defs = {};
  Object.keys(B.defs).forEach(k => {
    const d = B.defs[k], gs = {};
    ["new", "hold", "hold2", "hold3", "none"].forEach(g => {
      const x = d.groups[g]; if (!x) return;
      const m = x[H] || {};
      gs[g] = { n: m.n, mean: m.mean, exc: m.exc, resid: m.resid, win: m.win, winNet: m.winNet,
        netAt: m.netAt, netAtOpen: m.netAtOpen, verdict: m.verdict, prev20: x.prev20 };
    });
    defs[k] = { top: d.top, selected: d.selected, warmupExcluded: d.warmupExcluded, groups: gs, paired: d.paired };
  });
  return {
    panel: { mainHorizon: H, days: B.panel.days, horizons: B.panel.horizons, scorecard: B.panel.scorecard,
      profile: B.panel.profile, profileLabel: B.panel.profileLabel, indepWindows: B.panel.indepWindows,
      holdRule: B.panel.holdRule },
    defs: defs, baseline: B.baseline,
    exitRule: B.exitRule ? { rule: B.exitRule.rule, roundTripCostPct: B.exitRule.roundTripCostPct,
      profileLabel: B.exitRule.profileLabel } : null
  };
}

module.exports = { mergeDays, trimLegacy };
