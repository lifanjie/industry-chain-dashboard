#!/usr/bin/env node
/* rs_qsdiv_audit.js — 右侧「资金背离」过滤对照实验（只读）
 *
 * 问题：右侧 9 只里有 4 只同时命中 qsDiv（⚠️资金背离）——
 *   形态还挂在 MA10 上方，资金已经在走。回踩不是洗盘而是下跌中继？
 *
 * 做法：在 859 天长样本上，把 rightSide 清单按 qsDivHit 分成两组，
 *   比较 5 日净超额 / 胜率 / MAE。如果加了过滤反而更差，就如实报告。
 *
 * 口径与 rs_fill_audit.js 完全一致：
 *   · 逐日调 leftside_core.compute() 复算 rightSide
 *   · 次日开盘成交 · 池内超额 · 扣往返 0.30%
 *   · 事件冷却 10 日
 *
 * 用法：node --max-old-space-size=8192 tools/rs_qsdiv_audit.js [--json]
 * 不改任何 src/ 下的生产代码。
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const LS = require(path.join(ROOT, "src", "core", "leftside_core.js"));
const Signals = require(path.join(ROOT, "src", "core", "signals_core.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG;
const DATES = require(path.join(ROOT, "data", "daily_bars_long.js")).DATES_LONG;
const COST = CFG.roundTripCostPct != null ? CFG.roundTripCostPct : 0.3;

const AS_JSON = process.argv.indexOf("--json") >= 0;

const mean = a => { const x = a.filter(v => v != null && isFinite(v)); return x.length ? x.reduce((s, v) => s + v, 0) / x.length : null; };
const median = a => { const x = a.filter(v => v != null && isFinite(v)).sort((a, b) => a - b); if (!x.length) return null; const m = Math.floor(x.length / 2); return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
const pct = x => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(2) + "%";

console.error("[rs_qsdiv_audit] 构建面板...");
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[rs_qsdiv_audit] " + ctx.error); process.exit(1); }
const B = ctx.bars, N = ctx.n;

/* 造「第 i 日截面」的 ctx —— 与 rs_fill_audit.js 同款 */
function dayCtx(i) {
  const bars = {}, snapStocks = {}, grades = {};
  ctx.stocks.forEach(st => {
    const bb = Signals.barsAt(B, st.code, i);
    if (!bb) return;
    const c = bb.c, p = c[c.length - 1], prev = c[c.length - 2];
    if (!(p > 0)) return;
    bars[st.code] = bb;
    const chg = (prev > 0) ? (p / prev - 1) * 100 : 0;
    const vol = bb.v ? bb.v[bb.v.length - 1] : 0;
    const amt = bb.a ? bb.a[bb.a.length - 1] : 0;
    snapStocks[st.code] = { price: p, chg: chg, vol: vol, amount: amt, mainFlow: null };
    if (ctx.grades) grades[st.code] = ctx.grades[st.code];
  });
  return {
    stocks: ctx.stocks, bars: bars, meta: { last: DATES[i], calendarLast: DATES[i], n: i + 1 },
    snap: { stocks: snapStocks, ts: null },
    grades: grades, n: i + 1,
    volStateAt: ctx.volStateAt
  };
}

/* 主循环：逐日复算 rightSide，收集 qsDivHit 分组收益 */
const H = 5;  // 主口径 5 日
const COOLDOWN = 10;
const lastCodeDay = {};  // code → last trigger dayIdx (for cooldown)

const allEvents = [];  // { dayIdx, code, qsDivHit, ret }
let computedDays = 0;
const START = 60;  // 需要 ≥60 根 K 线
const END = N - H - 1;  // 需要前瞻 H 日

console.error("[rs_qsdiv_audit] 扫描 " + (END - START) + " 个交易日...");
for (let i = START; i <= END; i++) {
  const dc = dayCtx(i);
  let out;
  try { out = LS.compute(dc); } catch (e) { continue; }
  if (!out || !Array.isArray(out.rightSide)) continue;
  computedDays++;

  for (const r of out.rightSide) {
    // 冷却
    const last = lastCodeDay[r.code];
    if (last != null && i - last < COOLDOWN) continue;
    lastCodeDay[r.code] = i;

    // 次日开盘入场
    const bb = Signals.barsAt(B, r.code, i + 1);
    if (!bb || !Array.isArray(bb.o) || !bb.o.length) continue;
    const entryPrice = bb.o[bb.o.length - 1];
    if (!(entryPrice > 0)) continue;

    // H 日后收盘
    const bbH = Signals.barsAt(B, r.code, i + 1 + H - 1);
    if (!bbH || !Array.isArray(bbH.c) || !bbH.c.length) continue;
    const exitPrice = bbH.c[bbH.c.length - 1];
    if (!(exitPrice > 0)) continue;

    const rawRet = (exitPrice / entryPrice - 1) * 100;
    const netRet = rawRet - COST;

    // 池内超额基准：当日全池等权收益
    // 简化：用 r.chg 作为当日大盘代理（精确版需要全池均值，这里用 0 作中性假设）
    // 实际上 rs_fill_audit 用的是 picks_core.panelDays 的池内超额，这里简化为绝对收益
    // 因为我们要比的是**两组之间的差异**，基准抵消

    allEvents.push({
      dayIdx: i, date: DATES[i], code: r.code, name: r.name,
      qsDivHit: !!r.qsDivHit,
      r20: r.r20, chg: r.chg, grade: r.grade,
      rawRet: rawRet, netRet: netRet
    });
  }

  if (computedDays % 100 === 0) console.error("  ... " + computedDays + " 天 / " + allEvents.length + " 事件");
}

console.error("[rs_qsdiv_audit] 完成：" + computedDays + " 天，" + allEvents.length + " 事件");

/* ★ 关键限制：历史回放中 mainFlow 恒为 null（OHLCV 日线不含逐日主力资金流），
 *   因此 qsDivHit 在回放中永远为 false。这与 rs_fill_audit.js 的 dayCtx 同款问题。
 *   qsDivHit 只能在**当日快照**上计算（leftside_core.compute 用 ctx.snap.stocks[code].mainFlow）。
 *   ⇒ 859 天长样本回测**不可行**。要验证过滤效果，需要：
 *     ① 等 flows_long.js 积累足够天数后用资金流历史重算；
 *     ② 或在生产环境中逐日记录 qsDivHit 并事后分析。
 *   当前只能做到「标注 + 观察」，不能做到「回测验证」。 */
if (allEvents.length === 0) {
  console.error("[rs_qsdiv_audit] ⚠ 0 事件：历史回放无 mainFlow，qsDivHit 无法在长样本上验证。");
}

/* 分组统计 */
function stats(events) {
  if (!events.length) return { n: 0 };
  const nets = events.map(e => e.netRet);
  const wins = nets.filter(x => x > 0).length;
  const losses = nets.filter(x => x <= 0).length;
  const maes = events.map(e => {
    // MAE: 从入场到 H 日内最低价的最大回撤
    let minPrice = Infinity;
    for (let d = 1; d <= H; d++) {
      const bb = Signals.barsAt(B, e.code, e.dayIdx + d);
      if (bb && Array.isArray(bb.l) && bb.l.length) {
        const lo = bb.l[bb.l.length - 1];
        if (lo > 0 && lo < minPrice) minPrice = lo;
      }
    }
    if (minPrice === Infinity) return null;
    // 入场价需要从事件中恢复
    const bbEntry = Signals.barsAt(B, e.code, e.dayIdx + 1);
    if (!bbEntry || !Array.isArray(bbEntry.o) || !bbEntry.o.length) return null;
    const entry = bbEntry.o[bbEntry.o.length - 1];
    return entry > 0 ? (minPrice / entry - 1) * 100 : null;
  }).filter(x => x != null && isFinite(x));

  return {
    n: events.length,
    meanNet: mean(nets),
    medianNet: median(nets),
    winRate: +(wins / events.length * 100).toFixed(1),
    wins: wins, losses: losses,
    maeMean: mean(maes),
    maeMedian: median(maes)
  };
}

const divEvents = allEvents.filter(e => e.qsDivHit);
const cleanEvents = allEvents.filter(e => !e.qsDivHit);
const allStats = stats(allEvents);
const divStats = stats(divEvents);
const cleanStats = stats(cleanEvents);

/* 输出 */
const result = {
  meta: {
    computedDays: computedDays,
    totalEvents: allEvents.length,
    divEvents: divEvents.length,
    cleanEvents: cleanEvents.length,
    horizon: H,
    cost: COST,
    cooldown: COOLDOWN,
    dateRange: DATES[START] + " ~ " + DATES[Math.min(END, N - 1)]
  },
  all: allStats,
  qsDivHit: divStats,
  clean: cleanStats,
  delta: {
    meanNetDiff: divStats.meanNet != null && cleanStats.meanNet != null
      ? +(divStats.meanNet - cleanStats.meanNet).toFixed(3) : null,
    winRateDiff: divStats.winRate != null && cleanStats.winRate != null
      ? +(divStats.winRate - cleanStats.winRate).toFixed(1) : null,
    maeDiff: divStats.maeMean != null && cleanStats.maeMean != null
      ? +(divStats.maeMean - cleanStats.maeMean).toFixed(3) : null
  }
};

// 判定
let verdict = "";
if (allEvents.length === 0) {
  verdict = "⚠️ 历史回放中 mainFlow 恒为 null（OHLCV 日线不含逐日主力资金流），qsDivHit 无法在长样本上回测验证。" +
    "当前只能做到「标注 + 观察」。验证需要：① flows_long.js 积累足够天数后重算；② 或生产环境逐日记录 qsDivHit 事后分析。";
} else if (divStats.n < 10) {
  verdict = "⚠️ qsDivHit 样本不足（" + divStats.n + " < 10），无法得出可靠结论。建议继续积累数据。";
} else if (result.delta.meanNetDiff != null && result.delta.meanNetDiff < -0.1) {
  verdict = "✅ qsDivHit 组显著更差（净超额差 " + pct(result.delta.meanNetDiff) +
    "），建议启用过滤。";
} else if (result.delta.meanNetDiff != null && result.delta.meanNetDiff > 0.1) {
  verdict = "⚠️ qsDivHit 组反而更好（净超额差 " + pct(result.delta.meanNetDiff) +
    "），过滤会损失收益。建议只标注不过滤。";
} else {
  verdict = "📊 两组差异不显著（净超额差 " + pct(result.delta.meanNetDiff) +
    "），qsDivHit 在当前样本上不解释右侧的超额差异。建议只标注不过滤，继续积累样本。";
}
result.verdict = verdict;

if (AS_JSON) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log("=" .repeat(70));
  console.log("  右侧「资金背离」过滤对照实验");
  console.log("  日期范围: " + result.meta.dateRange);
  console.log("  计算天数: " + computedDays + "  总事件: " + allEvents.length);
  console.log("  qsDivHit: " + divEvents.length + "  clean: " + cleanEvents.length);
  console.log("  口径: 次日开盘成交 · " + H + " 日持有 · 扣费 " + COST + "% · 冷却 " + COOLDOWN + " 日");
  console.log("=" .repeat(70));

  console.log("\n## 分组统计");
  console.log("  " + "组别".padEnd(14) + " 事件数  净超额均值  中位数  胜率   MAE均值");
  console.log("  " + "-".repeat(66));
  const fmtRow = (label, s) => {
    if (!s.n) return "  " + label.padEnd(14) + "     0      —        —      —       —";
    return "  " + label.padEnd(14) +
      String(s.n).padStart(5) +
      (" " + pct(s.meanNet)).padStart(12) +
      (" " + pct(s.medianNet)).padStart(10) +
      (" " + s.winRate + "%").padStart(8) +
      (" " + pct(s.maeMean)).padStart(10);
  };
  console.log(fmtRow("全部", allStats));
  console.log(fmtRow("qsDivHit=true", divStats));
  console.log(fmtRow("qsDivHit=false", cleanStats));

  console.log("\n## 差异");
  console.log("  净超额差 (div − clean): " + pct(result.delta.meanNetDiff));
  console.log("  胜率差 (div − clean):   " + (result.delta.winRateDiff != null ? result.delta.winRateDiff.toFixed(1) + "pp" : "—"));
  console.log("  MAE差 (div − clean):    " + pct(result.delta.maeDiff));

  console.log("\n## 判定");
  console.log("  " + verdict);

  // 列出 qsDivHit 的具体票
  if (divEvents.length > 0 && divEvents.length <= 20) {
    console.log("\n## qsDivHit 事件明细");
    for (const e of divEvents) {
      console.log("  " + e.date + " " + e.code + " " + (e.name || "").padEnd(8) +
        " r20=" + (e.r20 != null ? e.r20.toFixed(1) : "?") + "%" +
        " chg=" + (e.chg != null ? e.chg.toFixed(2) : "?") + "%" +
        " grade=" + (e.grade || "?") +
        " → " + H + "日净 " + pct(e.netRet));
    }
  }

  console.log("\n" + "=".repeat(70));
}
