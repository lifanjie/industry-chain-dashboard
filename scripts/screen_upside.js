#!/usr/bin/env node
/* =============================================================================
 * screen_upside.js — 用**看板自己的规则**做一次选股筛选（研究用途，非投资建议）
 *
 * 为什么单独写脚本而不是"我读数据凭感觉说"：筛选必须可复核。
 * 这里直接 require 看板的 signals_core.js（与页面同一套规则），按 signals_view.js
 * 构造**完全相同的 ctx**（stocks/map/bars/meta/hist/char/trendOf），再叠加
 * 资金/位置/量能/趋势/质量/链强度/盘子/换手等可量化条件，逐项输出依据。
 *
 * ⚠️ 这不是涨停预测。任何"预测涨停"的说法都不成立，理由见文件末尾的「局限」。
 *
 * 用法：node screen_upside.js [--top 10] [--json]
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--top","--json","--signals","--flow-gap","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/screen_upside.js [--top] [--json] [--signals] [--flow-gap]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const DIR = path.resolve(__dirname, "..");

const argv = process.argv.slice(2);
const TOP = (() => { const i = argv.indexOf("--top"); return i >= 0 ? +argv[i + 1] : 10; })();
const AS_JSON = argv.includes("--json");

/* 取数据文件的顶层全局（它们都是 vm 里的顶层 const） */
const globals = (file, names) => {
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DIR, file), "utf8") +
    "\n;this.__R={" + names.map(n => n + ":(typeof " + n + "!=='undefined'?" + n + ":undefined)").join(",") + "};", sb);
  return sb.__R;
};

const snap = JSON.parse(fs.readFileSync(path.join(DIR, "market_latest.json"), "utf8"));
const { DAILY_BARS, BARS_META } = globals("daily_bars.js", ["DAILY_BARS", "BARS_META"]);
const { PRESETS } = globals("presets.js", ["PRESETS"]);
const { QUAL } = globals("quality.js", ["QUAL"]);
const { FIN } = globals("fin_data.js", ["FIN"]);
const { CHARACTER } = globals("character_data.js", ["CHARACTER"]);
const { HISTORY_RECENT } = globals("history_recent.js", ["HISTORY_RECENT"]);
const HC = require("../src/core/history_core.js");
const Signals = require("../src/core/signals_core.js");

/* ---- 股票池与元信息（与看板"全库"= 全部预设并集一致）---- */
const meta = {}, stocks = [];
Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => {
  if (!meta[s.code]) { meta[s.code] = { name: s.name, seg: s.seg, chains: [] }; stocks.push(s); }
  if (meta[s.code].chains.indexOf(k) < 0) meta[s.code].chains.push(k);
}));

/* ---- 收盘快照 → state.map 同口径 ---- */
const map = {};
Object.keys(snap.stocks || {}).forEach(c => {
  const d = snap.stocks[c];
  map[c] = { f2: d.price, f3: d.chg, f4: d.chgAmt, f5: d.vol, f6: d.amount, f8: d.turnover, f9: d.pe,
    f15: d.high, f16: d.low, f17: d.open, f18: d.prevClose, f20: d.mcap, f21: d.fcap,
    f62: d.mainFlow, f184: d.mainPct };
});

/* ---- 日线 → spark（与 sparksFromBars / sigSparkFor 同口径）---- */
const spark = {};
Object.keys(DAILY_BARS).forEach(c => {
  const b = DAILY_BARS[c];
  if (b && Array.isArray(b.c)) spark[c] = { firstClose: b.y0, closes: b.c, vols: b.v || null };
});

/* ---- 历史截面（连续资金流信号需要）---- */
const hist = (() => {
  if (!HISTORY_RECENT || !HISTORY_RECENT.length || !HC || !HC.buildIndex) return [];
  const maxCount = HISTORY_RECENT.reduce((a, d) => Math.max(a, d.count || 0), 0);
  const snaps = HISTORY_RECENT.map(d => ({
    date: d.date, partial: d.partial === true, coverage: { pool: maxCount },
    stocks: Object.keys(d.rows || {}).reduce((o, c) => {
      const r = d.rows[c];
      o[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
      return o;
    }, {}),
  }));
  return HC.buildIndex(snaps) || [];
})();

/* trendInds：与 render_table.js 的实现同口径（5/20/60 日涨幅 + RSI + MA） */
function trendInds(sp) {
  if (!sp || !Array.isArray(sp.closes) || sp.closes.length < 20) return { chg5: null, chg20: null, chg60: null, rsi: null, ma5: null, ma20: null, trend: null };
  const c = sp.closes, n = c.length;
  const chg5 = n >= 6 ? (c[n - 1] / c[n - 6] - 1) * 100 : null;
  const chg20 = n >= 21 ? (c[n - 1] / c[n - 21] - 1) * 100 : null;
  const chg60 = n >= 61 ? (c[n - 1] / c[n - 61] - 1) * 100 : null;
  const ma5 = n >= 5 ? c.slice(-5).reduce((a, x) => a + x, 0) / 5 : null;
  const ma20 = n >= 20 ? c.slice(-20).reduce((a, x) => a + x, 0) / 20 : null;
  let gain = 0, loss = 0;
  const last = Math.min(14, n - 1);
  for (let i = n - last; i < n; i++) { const d = c[i] - c[i - 1]; if (d >= 0) gain += d; else loss -= d; }
  const rsi = (gain + loss) > 0 ? gain / (gain + loss) * 100 : null;
  const trend = (ma5 != null && ma20 != null) ? (ma5 > ma20 ? "多" : "空") : null;
  return { chg5, chg20, chg60, rsi, ma5, ma20, trend };
}

/* ---- signals_core 的 ctx：与 signals_view.js 的 refreshSigContext 一致 ---- */
const ctx = {
  stocks: stocks, map: map, bars: DAILY_BARS,
  meta: Object.assign({}, BARS_META || {}, {}),
  hist: hist, char: CHARACTER || null, grades: null,
  trendOf: code => { const sp = spark[code] || null; return sp ? trendInds(sp) : { chg20: null }; },
};
const sig = (() => {
  try {
    const r = Signals.evalAll(ctx) || {};
    const byCode = {};
    Object.keys(r.byType || {}).forEach(t => (r.byType[t].items || []).forEach(it => {
      (byCode[it.code] = byCode[it.code] || []).push(t);
    }));
    return { byCode, count: r.count || 0, days: r.days || null, err: null };
  } catch (e) { return { byCode: {}, count: 0, days: null, err: e.message }; }
})();

/* ---- 单票指标 ---- */
const limitOf = code => (code.startsWith("30") || code.startsWith("68")) ? 20 : 10;   // 创业板/科创板 20cm
const all = stocks.map(st => {
  const code = st.code, q = map[code] || {}, b = DAILY_BARS[code] || {};
  const closes = Array.isArray(b.c) ? b.c : [], vols = Array.isArray(b.v) ? b.v : [], n = closes.length;
  const m = { code: code, name: st.name, seg: st.seg, chains: meta[code].chains, limit: limitOf(code),
    price: q.f2, chg: q.f3, turnover: q.f8, mainFlow: q.f62, mainPct: q.f184, mcap: q.f20, fcap: q.f21 };
  const g = (QUAL && QUAL.grade) ? QUAL.grade(FIN[code]) : null;
  m.grade = g ? g.grade : null; m.qscore = g ? g.score : null;
  const f = FIN[code] || {};
  m.roe = f.roe; m.n25 = f.n25; m.nq1 = f.nq1; m.yq1 = f.yq1;
  if (n >= 20) {
    const hi = Math.max.apply(null, closes), lo = Math.min.apply(null, closes);
    m.posPct = hi > lo ? (closes[n - 1] - lo) / (hi - lo) * 100 : null;
    const t = trendInds(spark[code]);
    m.chg5 = t.chg5; m.chg20 = t.chg20; m.chg60 = t.chg60; m.ma5 = t.ma5; m.ma20 = t.ma20;
    m.aboveMa20 = t.ma20 != null && closes[n - 1] > t.ma20;
    m.rsi = t.rsi;
    if (vols.length >= 6) {
      const prev5 = vols.slice(-6, -1).reduce((a, x) => a + x, 0) / 5;
      m.volRatio = prev5 > 0 ? vols[vols.length - 1] / prev5 : null;
    }
  }
  m.signals = sig.byCode[code] || [];
  return m;
});

/* ---- 链级（环节）强度：该 seg 的 20 日等权涨幅 ---- */
const segChg20 = {};
all.forEach(m => {
  if (segChg20[m.seg] === undefined) {
    const a = all.filter(x => x.seg === m.seg && x.chg20 != null).map(x => x.chg20);
    segChg20[m.seg] = a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  }
});

/* ---- 打分：每条都要能说出依据。明确不用任何"预测涨停"的伪因子 ---- */
function score(m) {
  const why = []; let s = 0;
  if (m.mainFlow != null) {
    const yi = m.mainFlow / 1e8;
    if (yi > 0.5) { s += 12; why.push("主力净流入 " + yi.toFixed(2) + "亿"); }
    else if (yi > 0) { s += 5; why.push("主力小幅净流入 " + yi.toFixed(2) + "亿"); }
    else { s -= 6; why.push("主力净流出 " + yi.toFixed(2) + "亿"); }
    if (m.mainPct != null && m.mainPct >= 8) { s += 8; why.push("主力占比 " + m.mainPct.toFixed(1) + "%"); }
    else if (m.mainPct != null && m.mainPct >= 4) { s += 4; why.push("主力占比 " + m.mainPct.toFixed(1) + "%"); }
  } else why.push("无资金流数据");
  if (m.posPct != null) {
    if (m.posPct < 40) { s += 12; why.push("61日区间位 " + m.posPct.toFixed(0) + "%（中低）"); }
    else if (m.posPct < 65) { s += 6; why.push("61日区间位 " + m.posPct.toFixed(0) + "%"); }
    else { s -= 8; why.push("61日区间位 " + m.posPct.toFixed(0) + "%（偏高）"); }
  }
  if (m.volRatio != null) {
    if (m.volRatio >= 1.3 && m.volRatio <= 3.5) { s += 10; why.push("量比 " + m.volRatio.toFixed(2) + "（温和放量）"); }
    else if (m.volRatio > 3.5) { s += 3; why.push("量比 " + m.volRatio.toFixed(2) + "（放量偏猛）"); }
    else { s -= 4; why.push("量比 " + m.volRatio.toFixed(2) + "（缩量）"); }
  }
  if (m.aboveMa20) { s += 6; why.push("站上 MA20"); } else { s -= 6; why.push("跌破 MA20"); }
  if (m.chg20 != null) {
    if (m.chg20 > 0 && m.chg20 < 25) { s += 6; why.push("20日 " + m.chg20.toFixed(1) + "%"); }
    else if (m.chg20 >= 25) { s -= 6; why.push("20日 " + m.chg20.toFixed(1) + "%（已大涨）"); }
  }
  if (m.grade === "A") { s += 10; why.push("质量 A"); }
  else if (m.grade === "B") { s += 5; why.push("质量 B"); }
  else if (m.grade === "D") { s -= 12; why.push("质量 D（业绩差）"); }
  else if (m.grade === "C") { s -= 4; why.push("质量 C"); }
  const sc = segChg20[m.seg];
  if (sc != null) {
    if (sc > 5) { s += 8; why.push("环节20日 " + sc.toFixed(1) + "%（强）"); }
    else if (sc > 0) { s += 4; why.push("环节20日 " + sc.toFixed(1) + "%"); }
    else { s -= 4; why.push("环节20日 " + sc.toFixed(1) + "%（弱）"); }
  }
  if (m.signals.length) { s += 6 * m.signals.length; why.push("看板信号 " + m.signals.join("+")); }
  if (m.fcap != null) {
    const yi = m.fcap / 1e8;
    if (yi > 0 && yi < 80) { s += 8; why.push("流通 " + yi.toFixed(0) + "亿（小盘易拉）"); }
    else if (yi < 200) { s += 4; why.push("流通 " + yi.toFixed(0) + "亿"); }
    else if (yi > 800) { s -= 6; why.push("流通 " + yi.toFixed(0) + "亿（大盘难拉板）"); }
  }
  if (m.turnover != null) {
    if (m.turnover >= 2 && m.turnover <= 12) { s += 5; why.push("换手 " + m.turnover.toFixed(1) + "%"); }
    else if (m.turnover > 20) { s -= 5; why.push("换手 " + m.turnover.toFixed(1) + "%（过热）"); }
  }
  return { score: s, why: why };
}

const ranked = all.filter(m => m.price != null && m.price > 0)
  .map(m => Object.assign(m, score(m)))
  .sort((a, b) => b.score - a.score);

/* ---- 输出 ---- */
const fmt = (v, d = 2) => (v == null || isNaN(v)) ? "—" : Number(v).toFixed(d);
/* 是否 09-15 已封涨停：这类票隔日常高开/一字板，追加买入点已错过，必须与其它候选分开 */
const atLimit = m => m.chg != null && (Math.abs(m.chg - (m.limit - 0.02)) < 0.25 || m.chg >= m.limit - 0.02);
const ymd = t => { const d = new Date(t); return d.toISOString().slice(0, 10); };

if (AS_JSON) {
  console.log(JSON.stringify({ asOf: snap.ts, limitUp: ranked.filter(atLimit).map(m => m.code),
    pick: ranked.filter(m => !atLimit(m)).slice(0, TOP) }, null, 2));
  process.exit(0);
}

/* 资金流来源统计：新浪 netamount 与东财"主力净流入"**不是同一指标**，
 * 混源会给连续资金流带来误差（实测 |净流|≥0.2亿 时符号一致率 89%、量级比≈1；
 * <0.2亿 仅 56%，因为散户与主力反向）。提为模块级函数，供 --signals 与主清单共用。 */
function flowSrcMix() {
  const h = path.join(DIR, "history");
  if (!fs.existsSync(h)) return null;
  let sina = 0, other = 0, days = 0;
  fs.readdirSync(h).filter(f => /^\d{8}\.json$/.test(f)).forEach(f => {
    let a = 0, b = 0;
    try {
      const s = JSON.parse(fs.readFileSync(path.join(h, f), "utf8"));
      /* 周末快照不参与统计：它保留的是东财值，但本身不参与资金流信号 */
      if (s.nonTrade === true) return;
      const st = s.stocks || {};
      Object.keys(st).forEach(c => {
        const r = st[c]; if (!r || r.mainFlow == null) return;
        if (r.fsrc === "sina") a++; else b++;
      });
    } catch (e) { return; }
    if (a || b) { days++; sina += a; other += b; }
  });
  return { sina: sina, other: other, days: days };
}

/* --signals：先看各类信号触发几只，用来判断"筛选是不是被数据缺口压住了" */
if (argv.includes("--signals")) {
  console.log("=== 看板信号触发分布（数据：" + snap.ts + "）===");
  Object.keys(Signals.TYPES).forEach(k => {
    const n = Object.keys(sig.byCode).filter(c => sig.byCode[c].indexOf(k) >= 0).length;
    console.log("  " + k.padEnd(10) + String(n).padStart(4) + " 只　" + Signals.TYPES[k].label);
  });
  console.log("\n  规则：连续资金流 ≥" + Signals.CFG.streak + " 天（日均 ≥" + Signals.CFG.flowYi + "亿）／" +
    "放量新高 量比 ≥" + Signals.CFG.volX + " 且创20日新高／" +
    "股性升温 30日进前" + (Signals.CFG.heat.rank30 * 100) + "%／质量动量 评级" + Signals.CFG.qMom.grades.join("/"));
  /* 数据来源披露：不披露的话，使用者会把"跨源拼出来的连续天数"当成同口径结论。 */
  const srcMix = flowSrcMix();
  if (srcMix && srcMix.days) {
    if (!srcMix.other) {
      console.log("  存档资金流：全部 " + srcMix.sina + " 行统一为**新浪 netamount**（历史唯一可得口径）");
      /* 必须说清两次"不同源"，否则使用者会把两个数当同一指标直接比较：
       *   · 看板实时列 f62 的主力口径是**东财**（约 86% 的股票；其余是东财失败、
       *     走腾讯降级后才由 fillFlowFromSina 用新浪 netamount 补的，见 snapshot_core.js:248-255）
       *   · 本清单的「连续资金流」用的是存档 = 新浪 netamount
       * 实测两口径 |流|≥0.2亿 时符号一致率 89%、量级比≈1；<0.2亿 仅 56%（散户与主力反向）。 */
      console.log("  ⚠ 注意：「主力」列取自看板实时列 f62，口径以**东财主力净流入**为主（约 86%），");
      console.log("     与「连续资金流」（新浪 netamount）不是同一指标 → 不要直接比较两者数值；");
      console.log("     实测 |净流|≥0.2亿 时符号一致率 89%、量级比≈1，故连续性/方向可用，量级需留余地");
    } else {
      console.log("  ⚠ 资金流来源：" + srcMix.days + " 个交易日共 " + (srcMix.sina + srcMix.other) +
        " 行中有 " + srcMix.other + " 行来自东财主力净流入、其余来自新浪 netamount");
      console.log("     两口径不同：|净流|≥0.2亿 时符号一致率 89%、量级比≈1；<0.2亿 时仅 56%（散户与主力反向）");
      console.log("     连续资金流清单因此可能有约一成误判；建议统一重取：node history_backfill.js --flow-gap");
    }
  }
  console.log("  历史截面：" + hist.length + " 天（连续资金流需要 ≥" + Signals.CFG.streak + " 天可用截面）");
  process.exit(0);
}

console.log("=== 产业链看板 · 上涨潜力候选（研究用途，非投资建议）===");
console.log("数据：收盘快照 " + snap.ts + "（" + snap.source + "，" + snap.count + " 只）");
console.log("信号：signals_core " + (sig.err ? "调用失败 " + sig.err : "命中 " + sig.count + " 只") +
  (sig.days ? "；历史截面 " + hist.length + " 天" : ""));
console.log("样本 " + ranked.length + " 只\n");

function printRow(m, i) {
  console.log((i != null ? (i + 1) + ". " : "   ") + "[" + m.score + "分] " + m.name + " " + m.code +
    "　" + m.seg + "（" + m.limit + "cm）");
  console.log("     现价 " + fmt(m.price) + "　今日 " + fmt(m.chg) + "%　换手 " + fmt(m.turnover, 1) +
    "%　主力 " + (m.mainFlow == null ? "—" : (m.mainFlow / 1e8).toFixed(2) + "亿/" + fmt(m.mainPct, 1) + "%"));
  console.log("     20日 " + fmt(m.chg20, 1) + "%　区间位 " + fmt(m.posPct, 0) + "%　量比 " + fmt(m.volRatio, 2) +
    "　质量 " + (m.grade || "—") + "　流通 " + (m.fcap == null ? "—" : (m.fcap / 1e8).toFixed(0) + "亿"));
  console.log("     依据：" + m.why.join("；") + "\n");
}

const A = ranked.filter(m => !atLimit(m)).slice(0, TOP);
const B = ranked.filter(atLimit);
console.log("──── A. 上涨潜力候选（已排除 09-15 已封涨停者）" + "─".repeat(20));
A.forEach((m, i) => printRow(m, i));
if (B.length) {
  console.log("──── B. 09-15 已封涨停：追加买入点已错过，隔日风险高 ────");
  B.forEach(m => printRow(m, null));
}
console.log("⚠ 这不是涨停预测，也不构成投资建议。局限：");
const _snapDay = ymd(snap.ts);
const _nextDay = (() => { const d = new Date(_snapDay + "T12:00:00"); d.setDate(d.getDate() + 1); return d.toISOString().slice(5, 10); })();
console.log("   · 数据截至 " + _snapDay + " 收盘，对 " + _nextDay + " 及之后无任何预测力");
/* 数据可用性说明必须**由实际数据推出来**：写死"该类信号本次为 0"会在
 * 资金流补齐后变成假话（历史上正是如此：文案说 0，实际已能算出 38 只）。 */
const _flowDays = (sig.days && sig.days.flowDays) || 0;
const _flowInN = Object.keys(sig.byCode).filter(c => sig.byCode[c].indexOf("flowIn") >= 0).length;
const _flowOutN = Object.keys(sig.byCode).filter(c => sig.byCode[c].indexOf("flowOut") >= 0).length;
const _srcMix = flowSrcMix();
const _srcNote = (_srcMix && _srcMix.other)
  ? "；⚠ 存档资金流跨两种口径，可能有约一成误判"
  : "；存档资金流统一为新浪 netamount（与「主力」列的东财 f62 口径不同，勿直接比数值）";
if (_flowDays >= Signals.CFG.streak) {
  console.log("   · 「连续资金流」连续完整截面 " + _flowDays + " 天（≥" + Signals.CFG.streak +
    " 天，本类信号**可用**）：净流入 " + _flowInN + " 只、净流出 " + _flowOutN + " 只" + _srcNote);
} else {
  console.log("   · 「连续资金流」需 ≥" + Signals.CFG.streak + " 天连续完整截面，当前仅 " + _flowDays +
    " 天 → 该类信号本次为 0，属**数据缺口**，不代表「没有机会」" + _srcNote);
}
console.log("   · 涨停由当日资金/情绪/消息驱动，无法用收盘数据预判");
console.log("   · 请自行核实公告、解禁、业绩等基本面信息后再做任何决定");
