#!/usr/bin/env node
/* =============================================================================
 * backtest_stats.js — 信号/选股共用的三个统计原语（**唯一实现**）
 *   `statsOf`（均值/中位/胜率/标准差）· `maeOf`（最大不利偏移）· `verdict`（结论判定）
 *
 * 为什么单独一个模块（2026-10-02）：
 *   这三条原本住在 `backtest_core.js` 里，被 **8 个 `picks_*.js` 子模块**在**模块顶层**取用
 *   （`const statsOf = BT.statsOf`）。于是 `backtest_core --long`（它要注入 `picks_core` 拿长历史）
 *   形成一条**加载期环**：`backtest_core → picks_core → picks_* → backtest_core`（还没执行到
 *   `module.exports` 那一行）⇒ Node 打出 **14 条** `Accessing non-existent property 'statsOf'
 *   of module exports inside circular dependency`，而且真假难辨（本仓要求"无环"）。
 *   抽成**零依赖叶子**后，8 个子模块不再需要 `backtest_core`，环在加载期就断了
 *   （只剩 `picks_load.loadGrades()` 在**运行期**懒 require `backtest_core`，那时两边都已完整）。
 *
 * ⚠ 口径只有一份：`backtest_core` 与 `picks_*` 都从这里取，别再各写一份（结论会打架）。
 * ⚠ `winThreshold`（"有效上涨"门槛）是**可注入的**：`run()` 允许调用方覆盖它，
 *   所以 `backtest_core` 每轮 `run()` 开始时调 `setWinThreshold(cfg.winThreshold)` 同步，
 *   而不是把它抄成常量（抄了就会出现"报表按 0.5% 判、选股按别的判"这种静默分叉）。
 * ==========================================================================*/
"use strict";

let WIN_THRESHOLD = 0.5;   /* 默认与 `backtest_core.CFG.winThreshold` 同值；由 setWinThreshold 覆盖 */

function setWinThreshold(v) {
  const n = Number(v);
  if (isFinite(n) && n >= 0) WIN_THRESHOLD = n;
  return WIN_THRESHOLD;
}
function getWinThreshold() { return WIN_THRESHOLD; }

/** 均值/中位/胜率/标准差。空样本返回 `{n:0, …:null}`（**不抛错**）。 */
function statsOf(arr) {
  const a = (arr || []).filter(x => x != null && isFinite(x));
  if (!a.length) return { n: 0, mean: null, median: null, win: null, std: null };
  const mean = a.reduce((s, x) => s + x, 0) / a.length;
  const s2 = a.slice().sort((x, y) => x - y);
  const median = s2.length % 2 ? s2[(s2.length - 1) / 2] : (s2[s2.length / 2 - 1] + s2[s2.length / 2]) / 2;
  const win = a.filter(x => x > WIN_THRESHOLD).length / a.length * 100;
  const sd = Math.sqrt(a.reduce((s, x) => s + (x - mean) * (x - mean), 0) / a.length);
  return { n: a.length, mean: mean, median: median, win: win, std: sd };
}

/** 最大不利偏移（MAE）：信号后到第 h 日中，最深一次浮亏%（`closes` 是全序列，`i` 是信号日）。 */
function maeOf(closes, i, h) {
  const entry = closes[i];
  if (!(entry > 0)) return null;
  let lo = entry;
  for (let j = i + 1; j <= Math.min(i + h, closes.length - 1); j++) { if (closes[j] < lo) lo = closes[j]; }
  return (lo / entry - 1) * 100;
}

/** 结论判定。`bias === true`（口径不可信，如"用今天的股性给历史日打分"）**优先于一切数字结论**：
 *  前视口径下的"有效"不是一个结论。⚠ 本函数只认"这一格口径可不可信"，**不**自己判断 bias 该不该置。 */
function verdict(st, minSample, bias) {
  if (bias === true) return "口径不可信";
  if (!st || !st.n) return "无样本";
  if (st.n < minSample) return "样本不足";
  if (st.mean > 0 && st.win >= 55) return "有效";
  if (st.mean > 0) return "偏正但胜率一般";
  return "未见优势";
}

module.exports = { statsOf, maeOf, verdict, setWinThreshold, getWinThreshold };
