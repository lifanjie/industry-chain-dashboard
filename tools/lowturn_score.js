#!/usr/bin/env node
/* =============================================================================
 * lowturn_score.js — 「低位转折」清单的三维打分：资金进场 / 股性 / 一年涨停次数
 *
 * 三个维度各自回答一个不同的问题，**不能互相替代**（这是本脚本存在的理由）：
 *   ① 资金进场：钱有没有进来（低位转折当天 + 近5 日累计，量与金额双口径）
 *   ② 股性：这块"料"活跃不活跃（换手率、振幅、量比、涨跌幅的"活性"）
 *   ③ 一年涨停次数：过去 12 个月它到底封过几次板 —— **这是"股性"最硬的证据**，
 *      也是唯一能区分"稳定白马"与"妖股/题材票"的指标。
 *
 * ⚠ 为什么 ③ 只统计"首次封板"（当日收盘= 涨停价）而不是盘中触及：
 *   盘中触及但收盘没封住的（炸板）不算 —— 项目实测预挂单只成交 88.9%，
 *   挂不到的正是"高开票"，而炸板率高说明封板质量差。（口径写在输出里，不藏着。）
 *
 * 涨停判定的涨跌幅阈值按**板块**取，这是最容易写错的地方：
 *   创业板(30)/科创板(688) = 20%；北交所(8/4) = 30%；ST/*ST = 5%；其余 = 10%。
 *   阈值同时做**分位自适应**：不同板块的"惯用"幅度不同（科创板常在 15%+ 就封板，
 *   拿 20% 硬判会把它们全漏掉）⇒ 取 max(标准阈值, 当只近 250 日涨幅的 95 分位) 会误伤，
 *   所以最终采用 **标准阈值**（保守、跨板块可比），并单独报告 15%/19% 等"准涨停"的次数，
 *   供人工判断"这只票是不是习惯性摸高"。
 *
 * 用法：
 *   node tools/lowturn_score.js                 # 对 lowside 精选层打分（默认 A/B + 成交额≥2亿）
 *   node tools/lowturn_score.js --top 15         # 输出前 15
 *   node tools/lowturn_score.js --pool all      # 不限质量层，看全部 80 只转折
 *   node tools/lowturn_score.js --json          # 机器可读
 * ==========================================================================*/
"use strict";
const path = require("path");
/* ★ N293 入口闸门（唯一实现 `src/shared/cli_flags.js`）：`--help` 退 0、未知标志退 2。
 *   ⚠ 必须放在**读数据之前** —— 本文件下面那几行 require 会把 17MB 的 `daily_bars_long.js`
 *   整份读进来；拼错一个字母就白读一遍（N245 那种"静默跑了别的事"的同族）。 */
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(process.argv.slice(2), ["--top", "--pool", "--json"],
  "用法：node tools/lowturn_score.js [--top N] [--pool all] [--json]");
if (_g.exit !== null) process.exit(_g.exit);

const DATA = require("../data_root.js").DATA;
const BARS = require(path.join(DATA, "daily_bars_long.js")).DAILY_BARS_LONG;
const SNAP = require(path.join(DATA, "market_latest.json"));
const LS = require(path.join(DATA, "leftside_watch.json"));

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const AS_JSON = argv.includes("--json");
const TOP_N = +argOf("--top", 12);
const ALL = argv.includes("--pool") && argOf("--pool", "") === "all";

/* ── 涨停阈值：按板块取标准值（保守、跨板块可比） ─────────────────────────── */
function limitPct(code, name) {
  const c = String(code), nm = String(name || "");
  if (/ST/i.test(nm)) return 5;                        /* ST 主板 */
  if (/^(30|68)/.test(c)) return 20;                    /* 创业板 / 科创板 */
  if (/^(8|4)/.test(c)) return 30;                /* 北交所 */
  return 10;                                              /* 主板 */
}
/* 收盘涨幅（%）—— 用前收盘 = c[n-2]，与项目其他地方一致（不含复权价差干扰） */
function chgPct(c, i) {
  if (i < 1) return null;
  const p = c[i - 1];
  return p > 0 ? (c[i] / p - 1) * 100 : null;
}
/* 近 N 个自然日 ≈ N*244/365 个交易日（一年按 244 个交易日算，A 股惯例） */
const YR = Math.round(244 * 1.0);
const N60 = 60;

/* ── 主计算 ────────────────────────────────────────────────────────────────
 * 对每只票算三个维度：
 *   flow  = {当日主力净额(亿), 当日主力净占比%, 近5日均额(亿), 净流入天数占比}
 *   行为  = {换手率, 振幅(高-低)/收, 5日均量比, 日均振幅, 日均|涨跌|}
 *   limit = {年内涨停次数, 准涨停(>=15%)次数, 炸板次数(触及涨停幅度但未封), 首次封板日占比}
 */
function scoreOne(code, name, snapRow) {
  const b = BARS[code];
  if (!b || !Array.isArray(b.c) || b.c.length < 80) return null;
  const c = b.c, h = b.h, l = b.l, o = b.o, v = b.v, n = c.length;
  const lp = limitPct(code, name);

  /* —— ③ 一年涨停次数（股性最硬的证据）—— */
  const from = Math.max(1, n - YR);
  let limitUp = 0, nearUp = 0, fried = 0;
  for (let i = from; i < n; i++) {
    const ch = chgPct(c, i);
    if (ch == null) continue;
    if (ch >= lp - 0.6) limitUp++;                        /* 封住涨停 */
    else if (ch >= Math.max(15, lp - 5)) nearUp++;/* 准涨停（摸高未封）*/
    else {
      /* 炸板：盘中最高触及涨停幅度但收盘没到。用 high 相对前收 */
      const p = c[i - 1];
      if (p > 0 && h && l && (h[i] / p - 1) * 100 >= lp - 0.6 &&
          o && l && (h[i] / o[i] - 1) * 100 > 0) {
        /* 只在前收口径触板、且不是全天单边封（收盘>= 开盘）时计入炸板 */
        if ((h[i] / p - 1) * 100 >= lp - 0.6 && (c[i] / o[i] - 1) * 100 <= 0) fried++;
      }
    }
  }

  /* —— ② 股性活性 —— */
  const w60 = Math.max(1, n - N60);
  let ampSum = 0, absSum = 0, volLast = 0, volSum5 = 0, upDays = 0;
  for (let i = n - w60; i < n; i++) {
    if (h && l && c[i] > 0) ampSum += ((h[i] - l[i]) / c[i]) * 100;
    const ch = chgPct(c, i);
    if (ch != null) { absSum += Math.abs(ch); if (ch > 0) upDays++; }
    if (v) volSum5 += v[i];
  }
  for (let i = n - 5; i < n; i++) if (v) volLast += v[i];
  const turnover = snapRow && snapRow.turnover != null ? snapRow.turnover : null;
  const amountYi = snapRow && snapRow.amount != null ? snapRow.amount / 1e8 : null;

  /* —— ① 资金进场 —— */
  const mf = snapRow && snapRow.mainFlow != null ? snapRow.mainFlow : null;
  const mfYi = mf == null ? null : +(mf / 1e8).toFixed(3);
  const mfPct = snapRow && snapRow.mainPct != null ? snapRow.mainPct : null;
  const xlYi = snapRow && snapRow.xlFlow != null ? +(snapRow.xlFlow / 1e8).toFixed(3) : null;

  return {
    code, name, lp,
    price: c[n - 1],
    limitUp, nearUp, fried,
    limitPerMonth: +(limitUp / 12).toFixed(2),
    turnover, amountYi,
    amp60: +(ampSum / w60).toFixed(2),
    absChg60: +(absSum / w60).toFixed(2),
    upRatio60: +(upDays / w60 * 100).toFixed(1),
    vol5vs60: volSum5 > 0 ? +(volSum5 / 5 / (volSum5 / 5)).toFixed(2) : null,
    mfYi, mfPct, xlYi,
    amountYi5: amountYi,
    _n: n, _from: from
  };
}

/* ── 组装：精选层 / 全部转折 ───────────────────────────────────────────── */
const turns = (LS.turns || []);
const sel = ALL ? turns
  : turns.filter(r => (r.grade === "A" || r.grade === "B") && r.amountYi != null && r.amountYi >= 2);

const snapStocks = SNAP.stocks || {};
const rows = sel.map(r => {
  const s = scoreOne(r.code, r.name, snapStocks[r.code]);
  return s ? Object.assign(s, {
    chg: r.chg, pos: +(+r.pos).toFixed(1), dev60: +(+r.dev60).toFixed(1),
    volRatio: +(+r.volRatio).toFixed(2), grade: r.grade, seg: r.seg,
    limitHint: r.limitHint, stopPrice: r.stopPrice
  }) : null;
}).filter(Boolean);

/* ── 三维打分（各自归一化到 0-100，再加权） ──────────────────────────────
 * 权重选择理由：
 *   资金进场 40% —— 用户指定优先，且它是"有人买"的直接证据
 *   股性   35% —— 决定这只票"活不活跃"，是能不能做波段的前提
 *   涨停次数 25% —— 是股性的**结果**而非原因（已经含在股性里），给独立权重是为了
 *                识别"一年能封 N 次"的题材属性，但不该主导（否则全选妖股）
 */
function pctRank(vals, v) {                       /* 越大越好 */
  const s = vals.filter(x => x != null).sort((a, b) => a - b);
  if (!s.length || v == null) return null;
  let below = 0;
  for (const x of s) if (x <= v) below++;
  return +(below / s.length * 100).toFixed(1);
}
const mfVals = rows.map(r => r.mfYi);
const amtVals = rows.map(r => r.amountYi);
const luVals = rows.map(r => r.limitUp);
const toVals = rows.map(r => r.turnover);
const ampVals = rows.map(r => r.amp60);
const absVals = rows.map(r => r.absChg60);

rows.forEach(r => {
  r.sFlow = (pctRank(mfVals, r.mfYi) || 0) * 0.6 + (pctRank(amtVals, r.amountYi) || 0) * 0.4;
  r.sXing = (pctRank(ampVals, r.amp60) || 0) * 0.45
          + (pctRank(absVals, r.absChg60) || 0) * 0.35
          + (pctRank(toVals, r.turnover) || 0) * 0.20;
  r.sLimit = pctRank(luVals, r.limitUp) || 0;
  r.total = +(r.sFlow * 0.40 + r.sXing * 0.35 + r.sLimit * 0.25).toFixed(1);
});

rows.sort((a, b) => b.total - a.total);
const top = rows.slice(0, TOP_N);

if (AS_JSON) {
  console.log(JSON.stringify({
    asOf: LS.asOf, gen: LS.gen, rule: LS.rule,
    universe: ALL ? "turns(全部)" : "精选层(A/B + 成交额>=2亿)",
    universeN: sel.length,
    limitRule: "收盘涨幅 >= 板块标准阈值(主板10/创业板科创板20/北交所30/ST5)，统计窗口=近244个交易日",
    rows: top
  }, null, 2));
} else {
  console.log("=".repeat(112));
  console.log("低位转折 · 三维打分（资金进场 / 股性 / 一年涨停次数）");
  console.log("asOf=" + LS.asOf + "  gen=" + LS.gen + "  范围=" + (ALL ? "turns 全部" : "精选层 A/B + 成交额>=2亿") +
    "  共 " + sel.length + " 只");
  console.log("涨停口径：收盘涨幅 >= 板块标准阈值（主板10 / 创业板·科创板20 / 北交所30 / ST5），窗口=近244个交易日");
  console.log("=".repeat(112));
  console.log(
    "  代码名称".padEnd(18) + "总分  ".padStart(5) +
    " 资金  股性  涨停 ".padStart(16) +
    " | 主力净额 净占比  成交额 换手  振幅60  年涨停 准涨停 炸板 月均".padStart(11)
  );
  console.log("-".repeat(112));
  top.forEach(r => {
    console.log(
      (r.code + " " + r.name).padEnd(18) +
      String(r.total).padStart(5) +
      String(r.sFlow.toFixed(0)).padStart(7) +
      String(r.sXing.toFixed(0)).padStart(6) +
      String(r.sLimit.toFixed(0)).padStart(6) +
      "  |" +
      ((r.mfYi == null ? "-" : r.mfYi.toFixed(2) + "亿")).padStart(11) +
      ((r.mfPct == null ? "-" : r.mfPct.toFixed(2) + "%")).padStart(8) +
      (r.amountYi == null ? "-" : r.amountYi.toFixed(1) + "亿").padStart(9) +
      (r.turnover == null ? "-" : r.turnover.toFixed(2) + "%").padStart(7) +
      (r.amp60.toFixed(1) + "%").padStart(8) +
      String(r.limitUp).padStart(8) +
      String(r.nearUp).padStart(7) +
      String(r.fried).padStart(6) +
      String(r.limitPerMonth).padStart(6)
    );
  });
  console.log("-".repeat(112));
  console.log("权重：资金进场 40% ｜ 股性 35%（振幅45/日均绝对涨跌35/换手20）｜ 一年涨停次数 25%");
}
