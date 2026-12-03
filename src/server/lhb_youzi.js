/* =============================================================================
 * lhb_youzi.js — `/api/lhb` 的「同日游资席位」聚合注入（2026-11-30 新增）
 *
 * 只做三件事：调 `lhb_seats_day.summary(day)`（按日批量，2 请求/天 + 落盘缓存）、
 *   把结果压成面板需要的形状，写进 `payload.lhb.youzi`。**不重算任何口径**：
 *   席位分组在 `lhb_seats._pure.groupSeats`、汇总在 `lhb_seats_day.youziOfGroups`。
 *
 * 口径（三条，页面文案必须同口径）：
 *   ① 只有**同日榜单**才统计（`lhb.sameDay`）；滞后/未发布 ⇒ `ok:false` + 原因，页面照常出数；
 *   ② 主排序（`seats` / `aN`）**只算 A/B 层**名单命中；C-低单独进 `lowConf`，不参与排序；
 *   ③ 金额只取「每只票第一组（金额量级最大的上榜原因）」——不同原因金额不可相加（见 lhb_seats_day 抬头）。
 *
 * 超时（默认 1.5 s）不算失败：底层 Promise 继续跑完并落盘，下一次刷新就能命中；
 *   本次返回 `ok:false, why:"统计中"`，页面显示原因而不是空白。
 *
 * 判据：node test/test_lhb_youzi.js
 * ==========================================================================*/
"use strict";
const SeatsDay = require("../fetch/lhb_seats_day.js");
const LhbRank = require("../fetch/lhb_rank.js");
const YouziRank = require("./youzi_rank.js");

const TIMEOUT = 1500;
const RANK_TIMEOUT = 4000;   /* 三份榜单串行取，单次 8s 超时 ⇒ 这里给 4s；超时则 rank.ok=false，下一次刷新命中缓存 */

function raceTimeout(p, ms) {
  return Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
}

/** 面板行：只带展示需要的字段（体积实测：A/B ~25 行 + C ~10 行 + byCode ~40 只 ≈ 12 KB 原文 / <2 KB gzip）。 */
function seatRow(x) {
  return { name: x.name, alias: x.alias || null, cats: x.cats || [], conf: x.conf || (x.lowConf ? "C" : null),
    buy: x.buy, sell: x.sell, net: x.net, n: x.n, codes: x.codes };
}

/** 截断：三块都控体积（面板只显示前 N 行；完整存档在 data/youzi/YYYYMMDD.json）。 */
const CAP = { active: 15, winSeats: 20, winBuys: 15 };
/** 把 rank 压成 payload 形状（纯函数）：只留面板要的字段 + 截断；`ok` 与 `errors` 原样保留。 */
function rankOf(rank) {
  if (!rank) return { ok: false, why: "未取数" };
  return { ok: !!rank.ok, day: rank.day || null, fetchedAt: rank.fetchedAt || null, errors: (rank.errors || []).slice(0, 4),
    active: (rank.active || []).slice(0, CAP.active), winSeats: (rank.winSeats || []).slice(0, CAP.winSeats), winBuys: (rank.winBuys || []).slice(0, CAP.winBuys) };
}
/** 把胜率 join 到东财席位上（纯函数）：只按**归一化名**匹配，未命中不加字段。 */
function joinWinRate(seats, idx) {
  (seats || []).forEach(x => { const h = x && idx && idx[LhbRank.seatKey(x.name)]; if (h && h.winRate != null) { x.winRate = h.winRate; x.winRef = { net: h.net == null ? null : h.net, name: h.name }; } });
  return seats || [];
}
/** 把 summary 压成 payload 形状（纯函数，便于夹具）。 */
function build(sum) {
  const byCode = {};
  Object.keys((sum && sum.byCode) || {}).forEach(code => {
    const groups = ((sum.byCode[code] || {}).groups) || [];
    const y = SeatsDay._pure.youziOfGroups(groups);
    if (y.aN || y.cN || y.buyAB || y.sellAB) {
      byCode[code] = { aN: y.aN, cN: y.cN, topAlias: y.topAlias, buyAB: y.buyAB, sellAB: y.sellAB };
    }
  });
  const seats = (sum.ab || []).map(seatRow);
  const low = (sum.low || []).map(seatRow);
  return { ok: true, day: sum.day, cached: !!sum.cached, partial: !!sum.partial,
    stocks: sum.stocks, rows: sum.rows, aN: seats.length, cN: low.length,
    seats: seats, lowConf: low, byCode: byCode };
}

/**
 * 原地写 `payload.lhb.youzi`。`opts` = { timeoutMs }。失败/超时/滞后都**不抛**。
 * @returns {Promise<object|null>} 写进去的那个对象（便于测试）
 */
async function attach(payload, opts) {
  const lhb = payload && payload.lhb;
  if (!lhb) return null;
  if (!lhb.sameDay || !lhb.day) {
    lhb.youzi = { ok: false, why: lhb.day ? "榜单日与数据日不同（滞后）⇒ 不做同日游资统计" : "当日龙虎榜未发布" };
    return lhb.youzi;
  }
  const o = opts || {};
  /* ★ 2026-12-03：活跃档过期就挖一次（走本地席位档；失败吞掉，不影响本次响应） */
  try { if (o.active !== false) require("./youzi_active.js").ensureFresh(require("../../data_root.js").DATA); } catch (e) { /* 挖掘失败不阻断 */ }
  const run = o.summary || SeatsDay.summary;      /* 注入点：夹具直接喂 summary，零网络 */
  const p = run(lhb.day, { expect: lhb.count });
  p.catch(() => null);          /* 超时后底层继续跑：吞掉它的 rejection，避免 unhandledRejection */
  const sum = await raceTimeout(p, o.timeoutMs == null ? TIMEOUT : o.timeoutMs);
  if (!sum) { lhb.youzi = { ok: false, day: lhb.day, why: "席位批量统计中（首次约 0.4 s，下一次刷新可见）" }; return lhb.youzi; }
  if (!sum.ok) { lhb.youzi = { ok: false, day: lhb.day, why: sum.error || "席位批量不可用" }; return lhb.youzi; }
  /* ★ 2026-12-03：未命中公开名单的席位 ⇒ 打「高频活跃」标（C-低），再用**同一** bySeatOf 重算 ab/low（不复制聚合逻辑） */
  try {
    const ACT = require("./youzi_active.js"); let hit = 0;
    Object.keys(sum.byCode || {}).forEach(code => ((sum.byCode[code] || {}).groups || []).forEach(g => [g.buy, g.sell].forEach(side => (side || []).forEach(r => { if (r && !r.youzi) { const t = ACT.tagOf(r.name); if (t) { r.youzi = t; hit++; } } }))));
    if (hit) { const by = SeatsDay._pure.bySeatOf(sum.byCode); sum.ab = by.ab; sum.low = by.low; lhb.youzi_active = hit; }
  } catch (e) { /* 活跃档不可用不影响名单本身 */ }
  lhb.youzi = build(sum);
  /* ★ 2026-12-03：胜率/活跃席位/高胜率买入 —— 与东财席位**并行**取，超时各自兜底（不互相拖累） */
  const rf = o.fetchRank || (() => LhbRank.fetchDay(lhb.day, { call: o.call, callOpts: o.callOpts }));
  let rank = o.rank || null;
  if (!rank) { const rp = Promise.resolve().then(rf); rp.catch(() => null); rank = await raceTimeout(rp, o.rankTimeoutMs == null ? RANK_TIMEOUT : o.rankTimeoutMs); }
  lhb.youzi.rank = rankOf(rank);
  joinWinRate(lhb.youzi.seats, LhbRank.winRateIndex(rank));
  if (rank && rank.ok && o.save !== false) { try { YouziRank.saveIfMissing(require("../../data_root.js").DATA, lhb.day, rank); } catch (e) { /* 存档失败不影响响应 */ } }
  return lhb.youzi;
}

module.exports = { attach: attach, build: build, seatRow: seatRow, rankOf: rankOf, joinWinRate: joinWinRate, TIMEOUT: TIMEOUT, RANK_TIMEOUT: RANK_TIMEOUT };
