/* =============================================================================
 * auction_vol_ratio.js — 「竞价量能异常度（auctionVolRatio）」的唯一实现（★ 2026-11-19）
 *
 * 口径：今日竞价量（summary.volTotal = 不可撤单段累计匹配量）/ 近 LOOKBACK 个交易日同 code
 *   竞价量均值。历史不足 2 天（cnt<2）或均值为 0 ⇒ 置 null（不猜、不凑）。
 *   ⚠ 纯描述性对比（价/量事实比），不是买卖信号 —— 与 auction_marks.js 的口径红线一致：
 *   把竞价量接进选股评分属方法论证伪（预注册+留出检验），本模块只给客观比值。
 * 数据源：auction_history/<date>.json 的 pro.entries（auction_archive 写入，两层样本同一份）。
 * ==========================================================================*/
"use strict";
const DK = require("../shared/day_key.js");
const AA = require("./auction_archive.js");
const LOOKBACK = 3;

/** 近 n 个交易日（不含 today）的 pro 候选竞价量：code → {sum, cnt}。cnt<2 的均值不可用（调用方判）。 */
function histVolMap(dir, today, n) {
  const TD = require("../shared/trading_days.js");
  const map = {};
  let cursor = new Date(String(today || "").slice(0, 10) + "T00:00:00");
  let found = 0, guard = 0;
  while (found < n && guard < 60) {
    guard++;
    cursor.setDate(cursor.getDate() - 1);
    if (TD.dayStateOf(cursor, dir).state !== "trading") continue;
    const day = AA.readDay(dir, DK.ymdLocal(cursor));
    if (day.missing || !day.pro || !Array.isArray(day.pro.entries)) continue;
    found++;
    (day.pro.entries || []).forEach(e => {
      const vt = e && e.summary && e.summary.volTotal;
      if (!(vt > 0)) return;
      const k = String(e.code || "");
      if (!k) return;
      const m = map[k] || (map[k] = { sum: 0, cnt: 0 });
      m.sum += vt; m.cnt++;
    });
  }
  return map;
}

/** 给候选逐条补 summary.auctionVolRatio（不就地改入参 summary，避免污染历史存档；历史不足 ⇒ null）。 */
function enrich(entries, dir, today, n) {
  const hmap = histVolMap(dir, today, n == null ? LOOKBACK : n);
  return (entries || []).map(c => {
    const s = c.summary || {};
    const vt = s.volTotal;
    const h = hmap[c.code];
    const mean = (h && h.cnt >= 2) ? (h.sum / h.cnt) : null;
    const ratio = (vt != null && mean > 0) ? Number((vt / mean).toFixed(2)) : null;
    return { code: c.code, name: c.name, rows: c.rows, summary: (ratio == null ? s : Object.assign({}, s, { auctionVolRatio: ratio })) };
  });
}

module.exports = { histVolMap, enrich, LOOKBACK };
