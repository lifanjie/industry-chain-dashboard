/* =============================================================================
 * stat_stream.js — `panelReport` 聚合层的**流式统计适配器**（2026-11-14）
 *
 * 为什么需要它：面板里 `none` 组（未入选）占 99%+ 的行，而组统计只消费
 * `n / mean / win / winNet`，**不用 median/std**。原实现为 `none` 保留 f/e/r/fo 全量数组，
 * 再让 `statsOf` 复制+排序求 median —— 数千万个 number 常驻 + 每格一次排序。
 * 本模块把"流式桶"与"小数组"统一成同一组调用：`none` 走 O(1) 累加，`new/hold2/hold3`
 * 仍保留数组（它们要 concat，且很小）。
 *
 * 口径钉死（与 `statsOf`/`winNetOf` 逐值一致）：
 *   · 过滤条件 `x != null && isFinite(x)`；
 *   · 求和顺序 = 原始行序（`sum += v` 与 `reduce` 同序）；
 *   · `win` 阈值取调用方传入的 `opt.win`（= `BTStats.getWinThreshold()`，在 panelReport 入口捕获）；
 *   · `winNet` 阈值 `opt.net`、成本 `opt.rtc`（= `CFG.winThresholdNet` / `CFG.roundTripCostPct`）。
 * ⚠ 不提供 median/std；`baseline` / `index` / `screenPortfolio` 仍走原 `statsOf`。
 * ==========================================================================*/
"use strict";

function acc() { return { _acc: 1, n: 0, sum: 0, win: 0, net: 0 }; }
function isAcc(x) { return !!x && x._acc === 1; }
/* `stream=true` → 流式桶；false → 小数组（保持原 concat 语义） */
function list(stream) { return stream ? acc() : []; }

function push(x, v, opt) {
  if (v == null || !isFinite(v)) return;
  if (isAcc(x)) {
    x.n++; x.sum += v;
    if (v > opt.win) x.win++;
    if (v - opt.rtc > opt.net) x.net++;
  } else x.push(v);
}

/* 只需 n/mean/win；数组路径单遍过滤（不再 filter+sort）。 */
function stats(x, opt) {
  if (isAcc(x)) return { n: x.n, mean: x.n ? x.sum / x.n : null, win: x.n ? x.win / x.n * 100 : null };
  let n = 0, sum = 0, win = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (v == null || !isFinite(v)) continue;
    n++; sum += v;
    if (v > opt.win) win++;
  }
  return { n: n, mean: n ? sum / n : null, win: n ? win / n * 100 : null };
}

function mean(x) {
  if (isAcc(x)) return x.n ? x.sum / x.n : null;
  let n = 0, sum = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i]; if (v == null || !isFinite(v)) continue; n++; sum += v; }
  return n ? sum / n : null;
}

function winNet(x, opt) {
  if (isAcc(x)) return x.n ? x.net / x.n * 100 : null;
  let n = 0, c = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]; if (v == null || !isFinite(v)) continue;
    n++; if (v - opt.rtc > opt.net) c++;
  }
  return n ? c / n * 100 : null;
}

/* 单元素原样返回；多元素只允许数组 concat。
 * ⚠ 多个流式桶不能 merge —— 分开求和再相加与"按 concat 后的顺序逐个加"不是同一个浮点结果；
 *   本仓要求产物逐字节一致，所以这里直接抛错，不静默改数。 */
function merge(listOf) {
  if (listOf.length === 1) return listOf[0];
  if (listOf.some(isAcc)) throw new Error("stat_stream.merge: 不能合并多个流式桶（会改变浮点求和顺序）");
  return [].concat.apply([], listOf);
}

/* `why` 计数字典合并（总是返回新对象，保持原实现的"可安全持有"语义）。 */
function mergeXw(listOf) {
  const out = {};
  listOf.forEach(o => { Object.keys(o || {}).forEach(k => { out[k] = (out[k] || 0) + o[k]; }); });
  return out;
}

module.exports = { acc, isAcc, list, push, stats, mean, winNet, merge, mergeXw };
