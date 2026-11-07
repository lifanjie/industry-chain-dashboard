/* =============================================================================
 * lhb_backfill.js — 启动时一次性回填龙虎榜历史缺口（2026-11-07 新增）
 *
 * 检查最近 N 个交易日的龙虎榜存档，补抓缺失的天数。
 * 由 chain_late.start() 在启动后 1 分钟异步调用，不与收盘链/快照竞争。
 * ==========================================================================*/
"use strict";

const BACKFILL_DAYS = 30;   /* 回填窗口：最近 30 个交易日 */
const RATE_LIMIT_MS = 500;  /* 请求间隔：避免触发上游封禁 */

/**
 * 回填龙虎榜历史缺口。
 * @param {Function} lg - 日志函数
 * @returns {Promise<{ok:number, fail:number, total:number}>}
 */
async function backfill(lg) {
  const S = require("../shared/lhb_store.js");
  const TD = require("../shared/trading_days.js");
  const A = require("./lhb_archive.js");
  const recent = (TD.dates() || []).slice(-BACKFILL_DAYS);
  const existing = new Set(S.list().map(r => r.day));
  const gaps = recent.filter(d => !existing.has(d));
  if (!gaps.length) { lg("[lhb-backfill] 最近 " + BACKFILL_DAYS + " 个交易日龙虎榜存档完整，无需回填"); return { ok: 0, fail: 0, total: 0 }; }
  lg("[lhb-backfill] 发现 " + gaps.length + " 天龙虎榜缺口，开始回填（" + gaps[0] + " ~ " + gaps[gaps.length - 1] + "）");
  let ok = 0, fail = 0;
  for (const day of gaps) {
    try {
      const r = await A.captureDay(day, { log: lg, syncHistory: true });
      if (r && r.ok) ok++; else fail++;
    } catch (e) { fail++; lg("[lhb-backfill] " + day + " 异常：" + (e && e.message || e)); }
    await new Promise(r => setTimeout(r, RATE_LIMIT_MS));
  }
  lg("[lhb-backfill] 完成：成功 " + ok + " / 失败 " + fail + " / 共 " + gaps.length + " 天");
  return { ok: ok, fail: fail, total: gaps.length };
}

/** ★ FTShare 封单数据缓存（免费版 limit_list）；无 Key 时静默跳过 */
function cacheSeal(day, lg) {
  const SM = require("../fetch/seal_minute.js");
  if (!SM.apiKey()) return Promise.resolve();
  return SM.fetchLimitSeal(day).then(sr => {
    if (sr.ok && !sr.cached) lg("[ftshare-seal] " + day + " " + sr.rows.length + " 只涨停封单已缓存");
  }).catch(e => { if (lg) lg("[ftshare-seal] " + (e && e.message || e)); });
}

module.exports = { backfill: backfill, cacheSeal: cacheSeal, BACKFILL_DAYS: BACKFILL_DAYS };
