#!/usr/bin/env node
/* =============================================================================
 * intraday_repair.js — 把"**不是收盘口径**"的存档按**本地 K 线**修成收盘口径（0 上游请求）
 *
 * 场景（实测 2026-09-24）：快照在 **12:27** 落盘（文件里的 `ts`），而收盘后没有抓到更好的截面
 *   （`snapshot_core` 有"不拿更差的快照覆盖"的保护）⇒ 那一天的 `price/chg/…` 是**盘中值**，
 *   却因为行数 929/929 被标成"完整交易日"，参与排行与多日对比。
 *   实测：929 只里只有 **4.7%** 的 `price` 与当日 K 线收盘一致（|差| 中位 0.11 元 / 均值 0.397 / 最大 11.25）。
 *
 * **两条判据**（都要，缺一会漏）：
 *   ① `trading_days.isBeforeClose(date, ts)` —— 落盘早于当日 15:00 收盘（便宜、总能用）；
 *   ② **抽样对拍**：拿快照里 N 只的**当日涨跌幅**与本地 K 线比 —— 抓"时间戳看着正常、行情其实不是收盘"
 *      的那类（换数据源 / 报价时间戳不动 / ts 缺失）。⚠ 用 `chg` 而不是绝对价：`daily_bars` 是**前复权**的，
 *      除权会让绝对价整体平移，而 `chg` 是比值、**不受复权影响**。
 *      实测分离度（19 天全档）：收盘口径的日子超差样本 **0.0–0.5%**、盘中抓取的日子 **74–84%**
 *      （中位 |Δchg| 0.38–0.83pp）⇒ 阈值取 20% 有约 40 倍余量。
 *   修不了（本地 K 线没有那天）⇒ 返回 true，由 `writeCoverage` 标 `partial` + `intraday`。
 *
 * 修什么：`price/chg/chgAmt/open/high/low/prevClose`（与 `buildRow` 同一批字段、同一套两位小数规则）。
 * **不修**本地 K 线里没有的：`vol/amount/turnover/pe/mcap/fcap` —— 保持原值（都是同一份盘中口径，彼此自洽），
 *   并在文件里留 `_priceFix` 记账（删了反而让"本来可用的换手率"凭空消失）。
 * ⚠ 修的是**前复权**价（K 线口径）：对"那天之后有过除权"的个股，它与当日原始成交价不等 —— 这是刻意的
 *   （picks/回放本来就用这条前复权序列），`_priceFix.note` 里写明了。
 * ==========================================================================*/
"use strict";
const path = require("path");
const DATA = require("../../data_root.js").DATA;
const FR = require("../shared/fresh_require.js");
const TD = require("../shared/trading_days.js");

const r2 = (x) => (x == null || isNaN(x) ? null : Math.round(x * 100) / 100);
const ymd = (d) => String(d == null ? "" : d).replace(/\D/g, "").slice(0, 8);

const SAMPLE_N = 30;      /* 抽样只数 */
const TOL_PP = 0.10;      /* 单只 |Δchg| 容忍（百分点）：两位小数往返的舍入上限约 0.01pp */
const BAD_RATE = 0.20;    /* 超差样本占比 > 20% ⇒ 判"不是收盘口径"（实测好日 ≤0.5%、坏日 ≥74%） */
const MIN_N = 5;          /* 可比样本 < 5 ⇒ **判不了**（宁可不判，不许误判） */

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

/** **判据②：抽样对拍** —— 快照里均匀取 N 只，比"当日涨跌幅"与本地 K 线的差。
 *  为什么比 chg 不比绝对价：`daily_bars` 是**前复权**价，除权后绝对价整体平移；chg 是比值、不受影响。
 *  @returns {null | {n:number, bad:number, rate:number}} `null` = **判不了**（没有那天 K 线 / 可比样本 <5） */
function sampleMismatch(snap, date, deps) {
  const bars = loadBars(deps);
  const dates = bars && bars.DATES_LONG;
  const iso = TD.iso(date);
  const i = Array.isArray(dates) && iso ? dates.indexOf(iso) : -1;
  if (i < 1) return null;                                   /* 没有那天（或没有前一天）⇒ 判不了 */
  const B = bars.DAILY_BARS_LONG || {};
  const codes = Object.keys((snap && snap.stocks) || {});
  const step = Math.max(1, Math.floor(codes.length / (SAMPLE_N * 3)));   /* 均匀取样，最多扫 3×N 只 */
  let n = 0, bad = 0;
  for (let k = 0; k < codes.length && n < SAMPLE_N; k += step) {
    const row = snap.stocks[codes[k]], b = B[codes[k]];
    if (!row || !b || !Array.isArray(b.c) || b.c[i] == null || b.c[i - 1] == null) continue;
    const chgB = r2((b.c[i] / b.c[i - 1] - 1) * 100);
    const chgR = row.chg != null ? r2(row.chg)
      : (row.price != null && row.prevClose ? r2((row.price / row.prevClose - 1) * 100) : null);
    if (chgR == null) continue;
    n++;
    if (Math.abs(chgR - chgB) > TOL_PP) bad++;
  }
  if (n < MIN_N) return null;                               /* 样本太少 ⇒ 判不了 */
  return { n: n, bad: bad, rate: bad / n };
}

/** `writeCoverage` 的唯一入口：**两条判据**判"是不是收盘口径"，能修就修，修不了才让调用方标 partial。
 *  @returns {boolean} **true = 这份快照不是收盘口径且修不了**（调用方应标 partial + intraday） */
function ensureCloseBasis(snap, fp, deps) {
  const date = path.basename(String(fp), ".json");
  delete snap.intraday;                                     /* 该标只由本次判定重写，别留旧值 */
  const before = TD.isBeforeClose(date, snap && snap.ts);
  const smp = before ? null : sampleMismatch(snap, date, deps);   /* ts 已可疑就不必再对拍（省一次扫描） */
  const mismatch = !!(smp && smp.rate > BAD_RATE);
  if (!before && !mismatch) return false;                   /* 两条都说正常 ⇒ 一个字都不动 */
  const fix = repairPrices(snap, date, deps);
  if (fix && fix.ok) {
    snap._priceFix.reason = before ? "判据①：ts 早于当日 15:00 收盘"
      : "判据②：抽样对拍不一致（" + smp.bad + "/" + smp.n + " 只 |Δchg| > " + TOL_PP + "pp，而 ts 看着正常）";
    return false;                                           /* 修好了 ⇒ 它重新是正常收盘截面 */
  }
  snap.intraday = true;
  return true;
}

module.exports = {
  ensureCloseBasis: ensureCloseBasis, sampleMismatch: sampleMismatch,
  repairPrices: repairPrices, loadBars: loadBars,
  SAMPLE_N: SAMPLE_N, TOL_PP: TOL_PP, BAD_RATE: BAD_RATE, MIN_N: MIN_N
};
