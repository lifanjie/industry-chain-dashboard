#!/usr/bin/env node
/* =============================================================================
 * intraday_repair.js — 把"**盘中抓取**"的存档按**本地 K 线**修成收盘口径（0 上游请求）
 *
 * 场景（实测 2026-09-24）：快照在 **12:27** 落盘（文件里的 `ts`），而收盘后没有抓到更好的截面
 *   （`snapshot_core` 有"不拿更差的快照覆盖"的保护）⇒ 那一天的 `price/chg/…` 是**盘中值**，
 *   却因为行数 929/929 被标成"完整交易日"，参与排行与多日对比。
 *   实测：929 只里只有 **4.7%** 的 `price` 与当日 K 线收盘一致（|差| 中位 0.11 元 / 均值 0.397 / 最大 11.25）。
 *
 * 判据（两段）：① `trading_days.isBeforeClose(date, ts)` —— 落盘早于当日 15:00 收盘；
 *   ② 本地 K 线里有这一天（`daily_bars_long` 的 `DATES_LONG` + `c/o/h/l`），否则修不了、只能标注。
 *
 * 修什么：`price/chg/chgAmt/open/high/low/prevClose`（与 `buildRow` 同一批字段、同一套两位小数规则）。
 * **不修**本地 K 线里没有的：`vol/amount/turnover/pe/mcap/fcap` —— 保持原值（都是同一份盘中口径，彼此自洽），
 *   并在文件里留 `_priceFix` 记账（删了反而让"本来可用的换手率"凭空消失）。
 *
 * 调用方（`history_backfill.writeCoverage`）拿返回值决定要不要标 `partial`：
 *   修成功 ⇒ 这一天恢复成正常收盘截面；修不了 ⇒ 返回 true，由调用方标 `partial` + `intraday`。
 * ==========================================================================*/
"use strict";
const path = require("path");
const DATA = require("../../data_root.js").DATA;
const FR = require("../shared/fresh_require.js");
const TD = require("../shared/trading_days.js");

const r2 = (x) => (x == null || isNaN(x) ? null : Math.round(x * 100) / 100);
const ymd = (d) => String(d == null ? "" : d).replace(/\D/g, "").slice(0, 8);

/** 载入本地 K 线（`deps.bars` 供离线测试注入）。缺文件/缺 DATES_LONG ⇒ null。 */
function loadBars(deps) {
  if (deps && deps.bars) return deps.bars;
  try { return FR.freshRequire(path.join((deps && deps.dataDir) || DATA, "daily_bars_long.js")); }
  catch (e) { return null; }
}

/** 按本地 K 线把这一天的价格族字段改成收盘口径。
 *  @returns {null | {ok:boolean, fixed:number, skipped:number, index:number}} */
function repairPrices(snap, date, deps) {
  const bars = loadBars(deps);
  const dates = bars && bars.DATES_LONG;
  const iso = TD.iso(date);
  const i = Array.isArray(dates) && iso ? dates.indexOf(iso) : -1;
  if (i < 0) return null;                                  /* 本地 K 线没有这一天 ⇒ 修不了 */
  const B = bars.DAILY_BARS_LONG || {};
  let fixed = 0, skipped = 0;
  Object.keys((snap && snap.stocks) || {}).forEach(code => {
    const row = snap.stocks[code], b = B[code];
    const c = b && Array.isArray(b.c) ? b.c[i] : null;
    if (!row || c == null) { skipped++; return; }
    const p = i > 0 && b.c[i - 1] != null ? b.c[i - 1] : null;   /* 前收 = 上一个交易日的收盘（同一条对齐序列） */
    row.price = r2(c);
    if (b.o && b.o[i] != null) row.open = r2(b.o[i]);
    if (b.h && b.h[i] != null) row.high = r2(b.h[i]);
    if (b.l && b.l[i] != null) row.low = r2(b.l[i]);
    if (p) { row.prevClose = r2(p); row.chg = r2((c / p - 1) * 100); row.chgAmt = r2(c - p); }
    fixed++;
  });
  if (!fixed) return null;
  snap._priceFix = {
    at: new Date().toISOString().slice(0, 19), date: iso, fixed: fixed, skipped: skipped,
    from: "daily_bars_long.DATES_LONG[" + i + "] + c/o/h/l",
    note: "盘中抓取的价格已按当日 K 线收盘修正；vol/amount/turnover/pe/mcap/fcap 本地 K 线没有 ⇒ 保持原值（盘中口径）"
  };
  return { ok: true, fixed: fixed, skipped: skipped, index: i };
}

/** `writeCoverage` 的唯一入口：判"是不是盘中抓取"，能修就修掉，修不了才让调用方标 partial。
 *  @returns {boolean} **true = 这仍是"盘中快照"**（调用方应标 partial + intraday） */
function markIntraday(snap, fp, deps) {
  const date = path.basename(String(fp), ".json");
  delete snap.intraday;                                    /* 该标只由本次判定重写，别留旧值 */
  if (!TD.isBeforeClose(date, snap && snap.ts)) return false;   /* 不是盘中抓取（或判不了）⇒ 什么都不做 */
  const fix = repairPrices(snap, date, deps);
  if (fix && fix.ok) return false;                         /* 修好了 ⇒ 它重新是正常收盘截面 */
  snap.intraday = true;
  return true;                                             /* 修不了 ⇒ 调用方标 partial */
}

module.exports = { markIntraday: markIntraday, repairPrices: repairPrices, loadBars: loadBars };
