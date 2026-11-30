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

const TIMEOUT = 1500;

function raceTimeout(p, ms) {
  return Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
}

/** 面板行：只带展示需要的字段（体积实测：A/B ~25 行 + C ~10 行 + byCode ~40 只 ≈ 12 KB 原文 / <2 KB gzip）。 */
function seatRow(x) {
  return { name: x.name, alias: x.alias || null, cats: x.cats || [], conf: x.conf || (x.lowConf ? "C" : null),
    buy: x.buy, sell: x.sell, net: x.net, n: x.n, codes: x.codes };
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
  const run = o.summary || SeatsDay.summary;      /* 注入点：夹具直接喂 summary，零网络 */
  const p = run(lhb.day, { expect: lhb.count });
  p.catch(() => null);          /* 超时后底层继续跑：吞掉它的 rejection，避免 unhandledRejection */
  const sum = await raceTimeout(p, o.timeoutMs == null ? TIMEOUT : o.timeoutMs);
  if (!sum) { lhb.youzi = { ok: false, day: lhb.day, why: "席位批量统计中（首次约 0.4 s，下一次刷新可见）" }; return lhb.youzi; }
  if (!sum.ok) { lhb.youzi = { ok: false, day: lhb.day, why: sum.error || "席位批量不可用" }; return lhb.youzi; }
  lhb.youzi = build(sum);
  return lhb.youzi;
}

module.exports = { attach: attach, build: build, seatRow: seatRow, TIMEOUT: TIMEOUT };
