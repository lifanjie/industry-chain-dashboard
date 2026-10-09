#!/usr/bin/env node
/* =============================================================================
 * cross_record.js — 跨市场逐日存档的**记录整形**与「早槽合并完整美股收盘」
 *
 * 为什么从 `cross_archive.js` 搬出来：那个文件贴着文件长度棘轮（基线 223 行，只许再 +5），
 *   而本轮要加"早槽合并"（净 +15 行左右）。按本仓纪律"热点文件只许拆分、不许加长"先拆。
 *   逐字搬过来的是 `slimUs` / `slimFut` / `assemble`（行为一字未改，导出面由 cross_archive 原地 re-export
 *   ⇒ `test_picks.js` §11d2 直接调的 `CA.assemble` 不受影响）。
 *
 * 本轮新增两件：
 *   ① `mergeUsClose(dir, rec, io)`：早槽（05:00–09:00，美股整场已收）把**完整收盘**并进
 *      "盘上已存在的最大日期那份"的 `usClose` 字段 —— **键语义不变**（`cross[D]` 仍是供 A 股 D+1 用的
 *      隔夜输入），且**不新开文件**（否则今晚夜槽会被"当天已存档"挡掉）。判据在 `src/core/cross_slots.js`
 *      （纯函数、可注入时钟），这里只做读写与拼装。
 *   ② `closeStat(dir, io)`：台账用 —— 有几份带「完整美股收盘」。这是**测量层样本量**，不是回放门槛。
 *
 * 实测动机（2026-10-09）：18 份存档里 12 份是"今晚盘中"（美股开盘约 1.5 小时），只有周末那 3 份是
 *   "上一交易时段" ⇒ 开盘前该有的那份"美股整场收盘"一份都没冻过，且不可回填（`us_fetch` 无历史）。
 *
 * 判据：`node test/test_dashboard_modules.js`（固定向量，含负向；zero 网络、不碰真实 data/）
 * ==========================================================================*/
"use strict";
const TZ = require("../shared/tz.js");
const crossCore = require("../core/cross_core.js");
const SLOTS = require("../core/cross_slots.js");

function dstr(d) { return TZ.ymdCompact(d); }   /* ★ 紧凑日走 `tz.js` 的唯一实现 */
function rd(v, d) { return (v == null || isNaN(v)) ? null : Math.round(v * Math.pow(10, d == null ? 2 : d)) / Math.pow(10, d == null ? 2 : d); }

/* ---------- 瘦身：只冻「价格 + 时点」，不冻可随时重算的解释（标签/环节聚合） ---------- */
function slimUs(quotes) {
  const out = {};
  Object.keys(quotes || {}).forEach(c => {
    const q = quotes[c];
    if (!q) return;
    out[c] = { last: rd(q.last, 4), chgPct: rd(q.chgPct, 2), prevClose: rd(q.prevClose, 4),
      suspect: !!q.suspect, ts: q.ts || null };
  });
  return out;
}
function slimFut(items) {
  return (items || []).filter(q => q && !q.empty && !q.unsupported && q.price != null && isFinite(q.price))
    .map(q => ({ c: q.c, name: q.name || "", price: rd(q.price, 4), prev: rd(q.prev, 4),
      chg: rd(q.chg, 4), pct: rd(q.pct, 2), market: q.market, time: q.time || null, date: q.date || null,
      suspect: !!q.suspect }));
}

/* ---------- 组装（**同步**，只接受注入数据，不打网络、不读数据常量） ----------
 * 与抓取分开，测试才能在不打网络、不 await、不准备数据文件的情况下验全部规则。
 * 数据常量（品种映射）只在 build() 里用于列出要抓的代码，这里不碰。 */
function assemble(dir, o) {
  const opts = o || {};
  const usQuotes = opts.usQuotes || {};
  const futItems = opts.futItems || [];
  const regime = crossCore.regimeOf(usQuotes, crossCore.CFG);
  const session = crossCore.sessionOf(usQuotes, futItems, crossCore.CFG, regime.used.map(u => u.code));
  const futSlim = slimFut(futItems);
  const date = opts.date || dstr();
  const rec = {
    date: date, ts: TZ.isoLocal(),
    regime: regime,
    session: session,
    us: { quotes: slimUs(usQuotes), n: Object.keys(usQuotes || {}).length },
    fut: { items: futSlim, n: futSlim.length, unusable: (futItems || []).length - futSlim.length }
  };
  /* 宁缺勿假：美股指数与期货一个有效都没有 → 不写（空壳会让「已存档天数」变成假话） */
  if (!regime.used.length && !futSlim.length) {
    return { saved: false, reason: "无任何有效输入（美股指数与期货全缺 / 全 suspect）" };
  }
  return { saved: true, date: date, record: rec };
}

/* ---------- ★ 早槽（05:00–09:00）：把「完整美股收盘」并进盘上那份 ----------
 * `io` = `{coverage, load, save}` 由调用方注入（cross_archive 自己那几个函数），
 * 这样这一层不必知道文件名规则，也不会与 cross_archive 成环。 */
function mergeUsClose(dir, rec, io) {
  const cov = io.coverage(dir);
  const key = cov.files[cov.files.length - 1] || null;
  const prev = key ? (io.load(dir, 1)[0] || null) : null;
  const d = SLOTS.mergeDecision(prev, rec);
  if (d.action !== "merge") return { saved: false, slot: "close", reason: d.reason, into: key };
  const merged = Object.assign({}, prev, {
    usClose: rec.us, usCloseNewest: (rec.session || {}).usNewest || null,
    usCloseAt: rec.ts || null, usCloseLabel: (rec.session || {}).usLabel || null
  });
  const s = io.save(dir, merged);
  return { saved: true, slot: "close", date: merged.date, into: key, bytes: s.bytes,
    days: cov.days, from: cov.from, to: cov.to, usCloseNewest: merged.usCloseNewest, reason: d.reason };
}

/* ---------- 台账：有几份带「完整美股收盘」（测量层的样本量，不是回放门槛） ---------- */
function closeStat(dir, io) {
  let n = 0, newest = null;
  (io.load(dir, 0) || []).forEach(r => {
    if (!r || !r.usClose) return;
    n++;
    const t = SLOTS.tsOf(r.usCloseNewest);
    if (t != null && (newest == null || t > SLOTS.tsOf(newest))) newest = r.usCloseNewest;
  });
  return { closeDays: n, closeNewest: newest };
}

/** 固定向量自检（零网络、零真实数据；含负向 ⇒ 守卫不许空转）。 */
function selftest() {
  const cases = [], add = (label, ok) => cases.push([label, !!ok]);
  /* 内存版 io：把"盘上那份"当字典，避免碰真实 data/ */
  const files = { "20260105": { date: "20260105", regime: { level: "neutral" }, session: { usNewest: "2026-01-05 23:00:00" }, us: { quotes: { usDJI: { chgPct: 0.2 } }, n: 1 } } };
  const io = {
    coverage: () => { const f = Object.keys(files).sort(); return { days: f.length, from: f[0] || null, to: f[f.length - 1] || null, files: f }; },
    load: (dir, n) => { const f = Object.keys(files).sort(); return (n ? f.slice(-n) : f).map(k => files[k]); },
    save: (dir, rec) => { files[rec.date] = rec; return { bytes: JSON.stringify(rec).length }; }
  };
  const recNewer = { date: "20260106", ts: "T2", session: { usNewest: "2026-01-06 05:00:00", usLabel: "上一交易时段" },
    us: { quotes: { usDJI: { chgPct: 1.2 }, usIXIC: { chgPct: 0.8 } }, n: 2 } };
  const r1 = mergeUsClose("x", recNewer, io);
  add("早槽：并进盘上最大日期那份（不新开文件）",
    r1.saved === true && r1.into === "20260105" && !!files["20260105"].usClose && files["20260106"] === undefined);
  add("早槽：只加 usClose*，原字段（regime/session/us）一字不动",
    files["20260105"].regime.level === "neutral" && files["20260105"].us.n === 1 &&
    files["20260105"].usClose.n === 2 && files["20260105"].usCloseNewest === "2026-01-06 05:00:00");
  add("早槽：时间戳不更新 ⇒ saved:false 且盘上那份没被动（不许写旧）", (() => {
    const r2 = mergeUsClose("x", { date: "20260105", ts: "T0", session: { usNewest: "2026-01-05 23:00:00" }, us: { quotes: { usDJI: {} }, n: 1 } }, io);
    return r2.saved === false && files["20260105"].us.n === 1;
  })());
  add("台账：只数带 usClose 的份数（1 份，且报出最新时间戳）", (() => {
    const st = closeStat("x", io);
    return st.closeDays === 1 && st.closeNewest === "2026-01-06 05:00:00";
  })());
  add("负向：没有任何有效输入 ⇒ 不落盘（空壳会让「已存档天数」变成假话）",
    assemble("x", { date: "20260107" }).saved === false);
  const bad = cases.filter(c => !c[1]);
  return { ok: !bad.length, n: cases.length, fails: bad.map(c => c[0]) };
}

module.exports = { slimUs, slimFut, assemble, mergeUsClose, closeStat, selftest, dstr, rd };
