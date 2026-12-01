/* =============================================================================
 * lhb_prob_eval.js — 次日概率的**评估口径**（Brier / ECE / 两半）+ 逐日基准率先验修正
 *   ★ 2026-12-01（v8 预注册：docs/lhb_prob_v8_prereg.md，先写后跑）
 *
 * 为什么单独一个模块：v7 的全局 Platt 在**训练段**上拟合出的方向（a≈1.00、b≈−0.19，把概率往下压）
 *   与留出段需要的方向**相反** —— 实测训练段晋级率 18.8%（三段 23.0%→17.5%→16.2% 一路降），
 *   而留出 60 天是 **23.1%**（反向上升）。这不是"校准曲线弯了"，是**基准率漂移**：
 *   任何只用训练段拟合的校准都修不了它。
 *   ⇒ 改法：逐日做**基准率先验修正**（prior correction）：`shift = logit(r_recent) − logit(r_train)`，
 *   `r_recent` = 该日**之前** K 个交易日的实际晋级率（只用已实现标签，无未来信息）。
 *
 * 纪律：
 *   ① 指标口径（Brier/ECE/两半）由本模块**唯一实现**，`lhb_prob_model` 只调用；
 *   ② `K` 在**训练段内层**用 ECE 选（见预注册 §二），留出段只评一次；
 *   ③ 纯函数、无 IO —— 同输入两次逐位一致。
 * ==========================================================================*/
"use strict";
const CAL = require("./lhb_prob_calib.js");

/** 晋级率（+1/+2 平滑，与既有 `base` 同口径） */
function rateOf(evs) {
  const list = evs || [];
  if (!list.length) return null;
  let h = 0;
  list.forEach(e => { if (e.hit) h++; });
  return (h + 1) / (list.length + 2);
}

function brierOf(preds, events) {
  if (!preds.length) return null;
  let s = 0;
  for (let i = 0; i < preds.length; i++) s += (preds[i] - (events[i].hit ? 1 : 0)) ** 2;
  return s / preds.length;
}
function eceOf(preds, events) {
  if (!preds.length) return null;
  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  for (let i = 0; i < preds.length; i++) {
    const b = Math.min(9, Math.max(0, Math.floor(preds[i] * 10)));
    bins[b].n++; bins[b].p += preds[i]; bins[b].y += events[i].hit ? 1 : 0;
  }
  return bins.reduce((s, b) => s + (b.n ? Math.abs(b.p / b.n - b.y / b.n) * b.n / preds.length : 0), 0);
}
/** 相对"训练段全局常数"的 Brier 改善；两半各算一次（与 H7b 同一判据口径） */
function improvementOf(preds, events, base) {
  const b = brierOf(preds, events);
  if (b == null) return null;
  const baseBrier = events.reduce((s, e) => s + (base - (e.hit ? 1 : 0)) ** 2, 0) / events.length;
  return baseBrier > 0 ? (baseBrier - b) / baseBrier : null;
}
function halvesOf(preds, events, base) {
  const mid = Math.floor(preds.length / 2);
  return [improvementOf(preds.slice(0, mid), events.slice(0, mid), base),
    improvementOf(preds.slice(mid), events.slice(mid), base)];
}
/** 指标汇总（`evaluate` 与本模块的 walk-forward 共用同一口径） */
function metricsOf(preds, events, base) {
  const baseRate = base == null ? rateOf(events) : base;
  const b = brierOf(preds, events);
  const baseBrier = events.reduce((s, e) => s + (baseRate - (e.hit ? 1 : 0)) ** 2, 0) / events.length;
  return { n: events.length, brier: b, baseBrier: baseBrier == null ? null : baseBrier,
    improvement: baseBrier > 0 ? (baseBrier - b) / baseBrier : null,
    ece: eceOf(preds, events), halves: halvesOf(preds, events, baseRate), preds: preds };
}

/** 按天累计 `{n,h}`（晋级率的分母/分子；只在**已知标签**的日子上用） */
function byDayOf(evs) {
  const m = {};
  (evs || []).forEach(e => { const o = m[e.day] = m[e.day] || { n: 0, h: 0 }; o.n++; if (e.hit) o.h++; });
  return m;
}
/**
 * 某一天的基准率修正量：`logit(r_recent) − logit(r_train)`，`r_recent` 取**该日之前** K 个交易日。
 * @param {object} byDay `byDayOf()` 的结果
 * @param {string[]} dayList 全部交易日（升序）
 * @param {string} day 当前评测日
 */
/** 基准率修正的 logit 上限（≈赔率 ×3.3）：极端 regime 也不许把单只票推到荒谬区间 */
const SHIFT_CAP = 1.2;
function shiftAt(byDay, dayList, day, K, rTrain) {
  const idx = dayList.indexOf(day);
  if (idx <= 0 || rTrain == null) return 0;
  const past = dayList.slice(Math.max(0, idx - K), idx);
  let n = 0, h = 0;
  past.forEach(d => { const o = byDay[d]; if (o) { n += o.n; h += o.h; } });
  if (!n) return 0;
  const raw = CAL.logit((h + 1) / (n + 2)) - CAL.logit(rTrain);
  return Math.max(-SHIFT_CAP, Math.min(SHIFT_CAP, raw));
}
/**
 * 逐日 walk-forward 预测：每个评测日单独算 `shift`，套到该日每条预测上。
 * @param {{events:Array, predict:Function, byDay:object, dayList:string[], K:number, rTrain:number}} o
 * @returns {number[]} 与 `events` 同序的校准后概率（判不了的丢 null，由调用方过滤）
 */
function walkForward(o) {
  const c = o || {}, preds = [];
  (c.events || []).forEach(e => {
    const p = c.predict(e);
    if (p == null || !isFinite(p)) { preds.push(null); return; }
    /* `extra(e)`：**额外的 logit 偏移**（目前只有「一字×薄封」的组偏移，见 v9 预注册） */
    const ex = typeof c.extra === "function" ? (+c.extra(e) || 0) : 0;
    preds.push(CAL.apply(p, { a: 1, b: shiftAt(c.byDay, c.dayList, e.day, c.K, c.rTrain) + ex }));
  });
  return preds;
}

module.exports = { rateOf, byDayOf, shiftAt, walkForward, brierOf, eceOf, improvementOf, halvesOf, metricsOf, SHIFT_CAP };
