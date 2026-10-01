/* =============================================================================
 * exec_eval.js — 「买法候选」的**预注册留出检验**（纯函数：只算数、不读数据）
 *
 * 为什么要单独一个模块：`tools/ls_fill_audit.js` 与 `tools/rs_fill_audit.js` 的数据路径不同
 *   （一个走 `panelDays`，一个走逐日 `compute()`），但**判据只能有一份** —— 两处各写一遍
 *   迟早分叉（本项目在"同规则两份实现"上吃过大亏）。所以统计量与判据在这里，工具只喂数据。
 *
 * 口径（预注册，冻结在 `gate_candidates.js` 的 `EXEC_CANDIDATES`）：
 *   · 逐日序列 `{ i, a, b }`：`a` = 现行买法当天的平均收益、`b` = 候选买法当天的平均收益
 *     （**同一批命中**、同一期限、同一成本口径 ⇒ 逐日配对，`d = b − a` 就是"纯买法差"）
 *   · 两半段 = 该段内部按交易日对半；判据要求"同为正"（不是仅同号）
 *   · 非重叠 t = 每 h 天取一格后的 t（日级 t 会被系统性高估 ⇒ 判据一律看非重叠）
 *   · **留出段长度由既有规则算出**：`max(CFG.PROMOTION.minHoldoutDays, minWindows × h)`
 *     ⇒ h=3/5/10 都是 120 天。切分点**不看结果** —— 这是预注册的全部意义。
 * ==========================================================================*/
"use strict";

const num = a => a.filter(v => v != null && isFinite(v));
const mean = a => { const x = num(a); return x.length ? x.reduce((s, v) => s + v, 0) / x.length : null; };
const sd = a => {
  const x = num(a);
  if (x.length < 2) return null;
  const m = mean(x);
  return Math.sqrt(x.reduce((s, v) => s + (v - m) * (v - m), 0) / (x.length - 1));
};
/* 非重叠：每 h 天取一格（与 `leftside_core.verify` / `picks_wf` 同一口径） */
function tIndep(rows, key, h) {
  const s = [];
  for (let k = 0; k < rows.length; k += h) { const v = rows[k][key]; if (v != null && isFinite(v)) s.push(v); }
  const m = mean(s), d = sd(s);
  return { n: s.length, mean: m, t: (d != null && d > 0) ? m / (d / Math.sqrt(s.length)) : null };
}
/* 两半段：段内对半；判据要"同为正" */
function halves(rows, key) {
  const x = num(rows.map(r => r[key]));
  if (x.length < 2) return { h1: null, h2: null, samePos: false };
  const mid = Math.floor(x.length / 2);
  const h1 = mean(x.slice(0, mid)), h2 = mean(x.slice(mid));
  return { h1: h1, h2: h2, samePos: h1 != null && h2 != null && h1 > 0 && h2 > 0 };
}

/** 单段统计。`a`/`b`/`d` 三列同源：`d = b − a`（同一批票、同一天配对） */
function segment(series, h) {
  const rows = series.map(r => ({ a: r.a, b: r.b, d: (r.a == null || r.b == null) ? null : r.b - r.a }));
  return {
    days: rows.length,
    meanA: mean(rows.map(r => r.a)), meanB: mean(rows.map(r => r.b)), meanDiff: mean(rows.map(r => r.d)),
    winA: mean(rows.map(r => r.a == null ? null : (r.a > 0 ? 1 : 0))),
    winB: mean(rows.map(r => r.b == null ? null : (r.b > 0 ? 1 : 0))),
    tA: tIndep(rows, "a", h), tB: tIndep(rows, "b", h), tD: tIndep(rows, "d", h),
    halvesA: halves(rows, "a"), halvesB: halves(rows, "b"), halvesD: halves(rows, "d")
  };
}

/**
 * 预注册留出检验（判据合取；**全样本读数只作披露**）。
 * @param {Array<{i:number,a:number,b:number}>} daily 逐日序列（按 i 升序）
 * @param {{h?:number, minWindows?:number, minTIndep?:number, minHoldoutDays?:number}} proto
 */
function evalExec(daily, proto) {
  const p = proto || {};
  const h = p.h || 5;
  const minWindows = p.minWindows == null ? 12 : p.minWindows;
  const minTIndep = p.minTIndep == null ? 2 : p.minTIndep;
  const minHoldoutDays = p.minHoldoutDays == null ? 120 : p.minHoldoutDays;
  const holdoutDays = Math.max(minHoldoutDays, minWindows * h);      /* = CFG.PROMOTION 的既有规则 */
  const cut = Math.max(0, daily.length - holdoutDays);
  const train = segment(daily.slice(0, cut), h);
  const hold = segment(daily.slice(cut), h);
  const criteria = [
    { key: "留出段：候选买法日均 > 0", ok: hold.meanB != null && hold.meanB > 0, v: hold.meanB },
    { key: "留出段：非重叠窗口 ≥ " + minWindows, ok: hold.tB.n >= minWindows, v: hold.tB.n },
    { key: "留出段：候选两半段同为正", ok: hold.halvesB.samePos, v: [hold.halvesB.h1, hold.halvesB.h2] },
    { key: "留出段：候选非重叠 |t| ≥ " + minTIndep, ok: hold.tB.t != null && Math.abs(hold.tB.t) >= minTIndep, v: hold.tB.t },
    { key: "留出段：**配对差**(候选−现行) > 0 且非重叠 t ≥ " + minTIndep,
      ok: hold.meanDiff != null && hold.meanDiff > 0 && hold.tD.t != null && hold.tD.t >= minTIndep,
      v: [hold.meanDiff, hold.tD.t] }
  ];
  const failed = criteria.filter(c => !c.ok).map(c => c.key);
  const all = segment(daily, h);
  return { h, holdoutDays, cut, train, holdout: hold, all,
    criteria, pass: failed.length === 0,
    next: failed.length ? ("**未过**（" + failed.length + "/" + criteria.length + " 条）：" + failed.join(" · "))
      : "五条全过 ⇒ 仍需一次**人工提交**（本函数不改任何默认值）" };
}

module.exports = { evalExec, segment, tIndep, halves, mean, sd };
