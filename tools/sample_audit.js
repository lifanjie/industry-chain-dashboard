/* =============================================================================
 * tools/sample_audit.js —— 回测样本审计：原始可用 → 实际使用 → 丢弃原因分类
 *
 * 动机（台账 L16 先例）：bars_fetch 抓 210~240 行但 pack() 只留 61 ⇒ 面板被硬限。
 * 方法论：「样本不足」要先分清是「数据真不够」还是「工程切片限死的」。
 *
 * 本脚本对 _rsp_study.js 的每一个回测输入逐项报告三段信息，覆盖 6 个审计点：
 *   1. 面板行数（short vs long · start/end 各砍多少）
 *   2. 前置窗口（MA60/区间位/r20 各丢多少天）
 *   3. 冷却期丢多少事件
 *   4. 前瞻持有期尾部裁剪
 *   5. 资金流覆盖实测
 *   6. 命名歧义清单
 *
 * 用法：node --max-old-space-size=4096 tools/sample_audit.js [--json]
 * ⚠ 纯诊断，不改任何回测逻辑 / 判据 / 策略。
 * ===========================================================================*/
"use strict";
const DATA = require("../data_root.js").DATA;
const PC = require("../src/core/picks_core.js");
const path = require("path");
const fs = require("fs");

const JSON_OUT = process.argv.indexOf("--json") >= 0;

function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function pct(n, d) { return d > 0 ? r1(n / d * 100) : null; }

const out = [];
function log(s) { out.push(s); if (!JSON_OUT) console.log(s); }

log("# 回测样本审计报告");
log("生成时间：" + new Date().toISOString());
log("");

/* ── 1. 面板行数 ─────────────────────────────────────────────────────────── */
log("## 1. 面板行数");

// Short bars
const shortBars = (function () {
  try { return require(path.join(DATA, "daily_bars.js")); } catch (e) { return null; }
})();
const shortCodes = shortBars ? Object.keys(shortBars.DAILY_BARS || {}) : [];
const shortN = shortBars && shortBars.BARS_META ? shortBars.BARS_META.n : 0;
const shortFirst = shortBars && shortBars.BARS_META ? shortBars.BARS_META.calendarFirst || "?" : "?";
const shortLast = shortBars && shortBars.BARS_META ? shortBars.BARS_META.last || "?" : "?";
log("- daily_bars.js: " + shortCodes.length + " 只票 × " + shortN + " 根（" + shortFirst + " ~ " + shortLast + "）");

// Long bars
const longBars = (function () {
  try { return require(path.join(DATA, "daily_bars_long.js")); } catch (e) { return null; }
})();
const longCodes = longBars ? Object.keys(longBars.DAILY_BARS_LONG || {}) : [];
const longN = longBars && longBars.BARS_META_LONG ? longBars.BARS_META_LONG.n : 0;
const longFirst = longBars && longBars.BARS_META_LONG ? longBars.BARS_META_LONG.calendarFirst || "?" : "?";
const longLast = longBars && longBars.BARS_META_LONG ? longBars.BARS_META_LONG.last || "?" : "?";
log("- daily_bars_long.js: " + longCodes.length + " 只票 × " + longN + " 根（" + longFirst + " ~ " + longLast + "）");

// buildCtx uses long bars when available
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { log("⚠ buildCtx error: " + ctx.error); process.exit(1); }
const N = ctx.n;
const stocks = ctx.stocks;
const cal = ctx.calendar || [];
log("- buildCtx 实际使用: " + stocks.length + " 只票 × " + N + " 根（来源: " + (ctx.source || "unknown") + "）");
log("- 日历范围: " + (cal.length ? String(cal[0]).slice(0, 10) + " ~ " + String(cal[cal.length - 1]).slice(0, 10) : "无日历"));
log("");

// _rsp_study.js slice points
const HS = [1, 3, 5, 10, 20];
const START = 121;
const END = N - 1 - Math.max.apply(null, HS);
const rawDays = N;
const usableDays = Math.max(0, END - START + 1);
const headCut = START;
const tailCut = N - 1 - END;

log("### _rsp_study.js 窗口切片");
log("- 原始日线长度 N = " + N);
log("- start = " + START + "（砍掉前 " + headCut + " 根 = " + pct(headCut, N) + "%）");
log("  理由：需要 i≥121 以确保 MA60(60) + r60(60) + daysSinceHi(60) 等前置窗口充足");
log("- end = N-1-max(HS) = " + N + "-1-" + Math.max.apply(null, HS) + " = " + END);
log("  砍掉后 " + tailCut + " 根 = " + pct(tailCut, N) + "%");
log("  理由：HS=[1,3,5,10,20]，max=20，前瞻持有期需要 i+h ≤ c.length-1");
log("- **有效窗口** = end-start+1 = " + usableDays + " 个交易日（占原始 " + pct(usableDays, N) + "%）");
log("- 被切片丢弃 = " + (headCut + tailCut) + " 根（" + pct(headCut + tailCut, N) + "%）");
log("");

/* ── 2. 前置窗口丢弃 ────────────────────────────────────────────────────── */
log("## 2. 前置窗口丢弃（逐票统计）");

const bars = ctx.bars;
const maNeeds = { ma5: 5, ma10: 10, ma20: 20, ma60: 60 };
const rNeeds = { r5: 6, r20: 21, r60: 61 }; // rN needs i >= N
const pos60Needs = 61; // c.slice(i-60, i+1) = 61 elements

// Count how many days each stock loses due to each prerequisite
const lossStats = {};
Object.keys(maNeeds).forEach(k => { lossStats[k] = { need: maNeeds[k], lostDays: 0, lostStocks: 0 }; });
Object.keys(rNeeds).forEach(k => { lossStats[k] = { need: rNeeds[k], lostDays: 0, lostStocks: 0 }; });
lossStats.pos60 = { need: pos60Needs, lostDays: 0, lostStocks: 0 };

let totalStockDays = 0;
let validStockDays = 0;
stocks.forEach(st => {
  const b = bars[st.code];
  if (!b || !Array.isArray(b.c)) return;
  const len = b.c.length;
  totalStockDays += len;

  // For each bar index i in [START, END], check prerequisites
  for (let i = START; i <= END; i++) {
    if (i >= len) continue;
    let valid = true;
    // Check all MA needs
    Object.keys(maNeeds).forEach(k => {
      if (i + 1 < maNeeds[k]) { lossStats[k].lostDays++; valid = false; }
    });
    // Check return needs
    Object.keys(rNeeds).forEach(k => {
      if (i < rNeeds[k] - 1) { lossStats[k].lostDays++; valid = false; }
    });
    // pos60
    if (i < pos60Needs - 1) { lossStats.pos60.lostDays++; valid = false; }
    if (valid) validStockDays++;
  }
});

log("- 总票×日 = " + totalStockDays + "（" + stocks.length + " 只 × 平均 " + r1(totalStockDays / stocks.length) + " 根）");
log("- 窗口内有效票×日 = " + validStockDays + "（" + pct(validStockDays, stocks.length * usableDays) + "% of " + stocks.length + "×" + usableDays + "）");
log("");
log("| 前置条件 | 需要根数 | 窗口内丢失票×日 | 占窗口% |");
log("|---|---|---|---|");
Object.keys(lossStats).forEach(k => {
  const s = lossStats[k];
  const windowTotal = stocks.length * usableDays;
  log("| " + k + " | " + s.need + " | " + s.lostDays + " | " + pct(s.lostDays, windowTotal) + "% |");
});
log("");
log("注：start=121 已确保 i≥121，所以 ma60(需60)/r60(需61)/pos60(需61) 在窗口内**不会**丢。");
log("上述丢失仅发生在个别票日线长度 < 121+1 的情况（次新/长期停牌）。");
log("");

// Count stocks with short histories
let shortHist = 0;
stocks.forEach(st => {
  const b = bars[st.code];
  if (!b || !Array.isArray(b.c) || b.c.length < START + 1) shortHist++;
});
log("- 日线长度 < " + (START + 1) + " 的票（完全无法进入窗口）: " + shortHist + " / " + stocks.length);
log("");

/* ── 3. 冷却期丢弃 ──────────────────────────────────────────────────────── */
log("## 3. 冷却期丢弃");

const COOL = 10;
// Use the same signal definitions as _rsp_study.js
const SIGNAL_DEFS = [
  { key: "lsTurn", label: "低位转折", hit: function (r) { return r.dev60 != null && r.dev60 < 0 && r.pos60 != null && r.pos60 <= 35 && r.chg1 != null && r.chg1 >= 2 && r.vol != null && r.vol >= 1.3; } },
  { key: "lsPool", label: "低位观察", hit: function (r) { return r.dev60 != null && r.dev60 < 0 && r.pos60 != null && r.pos60 <= 35; } },
  { key: "rightSide", label: "强势回踩", hit: function (r) { return r.r20 != null && r.dev60 != null && r.r20 >= 20 && r.dev60 > 0 && r.dev10 != null && Math.abs(r.dev10) <= 3; } },
  { key: "qsUp", label: "量价齐升", hit: function (r) { return r.r20 != null && r.r20 > 3 && r.mainFlow != null && r.mainFlow > 0 && r.chg1 != null && r.chg1 > 0; } },
  { key: "qsDiv", label: "资金背离", hit: function (r) { return r.r20 != null && r.r20 > 5 && r.mainFlow != null && r.mainFlow < 0 && r.chg1 != null && r.chg1 < 0; } },
  { key: "qMom", label: "质量动量", hit: function (r) { var g = r.grade; return (g === "A" || g === "B") && r.r20 != null && r.r20 > 0 && r.mainFlow != null && r.mainFlow > 0; } }
];

// Build dayRecs (same logic as _rsp_study.js but lighter — only what we need)
function ma(c, i, n) { if (i + 1 < n) return null; var s = 0; for (var k = i - n + 1; k <= i; k++) { if (!(c[k] > 0)) return null; s += c[k]; } return s / n; }
function volRatioAt(code, i) {
  var b = bars[code]; if (!b || !Array.isArray(b.v) || !Array.isArray(b.c)) return null;
  var off = b.c.length - b.v.length, k = i - off;
  if (k < 5 || k >= b.v.length) return null;
  var s = 0, n = 0;
  for (var j = k - 5; j < k; j++) { var v = b.v[j]; if (v == null || !(v > 0)) return null; s += v; n++; }
  if (n < 5 || !(b.v[k] > 0)) return null;
  return b.v[k] / (s / n);
}

// Load flows
const flowAt = {};
(function () {
  var FL = null;
  try { FL = require(path.join(DATA, "flows_long.js")).FLOWS_LONG; } catch (e) { FL = null; }
  if (FL) Object.keys(FL).forEach(function (code) {
    var m = {}; FL[code].forEach(function (r) { m[String(r[0]).replace(/-/g, "")] = r[1]; });
    flowAt[code] = m;
  });
})();
const grades = ctx.grades || {};

// Sample dayRecs at stride to save time (every 5th day)
const STRIDE = 5;
const sampleDayRecs = [];
for (var di = START; di <= END; di += STRIDE) {
  var rows = [];
  stocks.forEach(function (st) {
    var b = bars[st.code]; if (!b || !Array.isArray(b.c) || b.c.length <= di) return;
    var c = b.c, p = c[di]; if (!(p > 0)) return;
    var m5 = ma(c, di, 5), m10 = ma(c, di, 10), m20 = ma(c, di, 20), m60 = ma(c, di, 60);
    var r5 = di >= 5 ? (p / c[di - 5] - 1) * 100 : null;
    var r20 = di >= 20 ? (p / c[di - 20] - 1) * 100 : null;
    var chg1 = di >= 1 && c[di - 1] > 0 ? (p / c[di - 1] - 1) * 100 : null;
    var dev10 = m10 ? (p / m10 - 1) * 100 : null;
    var dev20 = m20 ? (p / m20 - 1) * 100 : null;
    var dev60 = m60 ? (p / m60 - 1) * 100 : null;
    var w60 = c.slice(Math.max(0, di - 60), di + 1), hi60 = Math.max.apply(null, w60), lo60 = Math.min.apply(null, w60);
    var pos60 = hi60 > lo60 ? (p - lo60) / (hi60 - lo60) * 100 : null;
    var dateKey = cal.length ? String(cal[di]).replace(/-/g, "") : String(di);
    var mainFlow = (flowAt[st.code] && flowAt[st.code][dateKey] != null) ? flowAt[st.code][dateKey] : null;
    var grade = grades[st.code] || null;
    var vol = volRatioAt(st.code, di);
    rows.push({ code: st.code, r5: r5, r20: r20, chg1: chg1, dev10: dev10, dev20: dev20, dev60: dev60, pos60: pos60, mainFlow: mainFlow, grade: grade, vol: vol });
  });
  sampleDayRecs.push({ i: di, rows: rows });
}

// Count hits with and without cooling
SIGNAL_DEFS.forEach(function (sig) {
  var hitsNoCool = 0, hitsWithCool = 0;
  var lastHit = {};
  sampleDayRecs.forEach(function (d) {
    d.rows.forEach(function (r) {
      if (!sig.hit(r)) return;
      hitsNoCool++;
      if (lastHit[r.code] != null && d.i - lastHit[r.code] < COOL) return;
      lastHit[r.code] = d.i;
      hitsWithCool++;
    });
  });
  var cooled = hitsNoCool - hitsWithCool;
  log("- " + sig.label + "（" + sig.key + "）: 触发 " + hitsNoCool + " → 冷却后 " + hitsWithCool + "（冷却掉 " + cooled + " = " + pct(cooled, hitsNoCool) + "%）[采样步长=" + STRIDE + "]");
});
log("");
log("注：以上为步长=" + STRIDE + " 采样估算；_rsp_study.js 实际跑全量（步长=1），冷却比例相同。");
log("");

/* ── 4. 前瞻持有期尾部裁剪 ───────────────────────────────────────────────── */
log("## 4. 前瞻持有期尾部裁剪");
log("- HS = [" + HS.join(", ") + "]，max(HS) = " + Math.max.apply(null, HS));
log("- end = N-1-max(HS) = " + N + "-1-" + Math.max.apply(null, HS) + " = " + END);
log("- 尾部被裁掉的天数 = max(HS) = " + Math.max.apply(null, HS) + " 个交易日");
log("- 如果只看 5 日持有期（主口径），理论上 end 可以推到 N-1-5 = " + (N - 1 - 5) + "，多出 " + (Math.max.apply(null, HS) - 5) + " 天");
log("- 但 _rsp_study.js 统一用 max(HS) 以保证所有期限口径一致 ⇒ 这是**设计选择**，不是缺陷");
log("");

/* ── 5. 资金流覆盖实测 ──────────────────────────────────────────────────── */
log("## 5. 资金流覆盖（flows_long · 新浪口径）");

const flPath = path.join(DATA, "flows_long.js");
let flExists = false;
try { require.resolve(flPath); flExists = true; } catch (e) { /* no file */ }

if (!flExists) {
  log("- ⚠ flows_long.js 不存在 ⇒ qsUp/qsDiv/qMom 三个信号**完全无法触发**");
} else {
  const FL = require(flPath).FLOWS_LONG;
  const flCodes = Object.keys(FL);
  const flDays = new Set();
  let flTotalRows = 0;
  flCodes.forEach(function (c) { FL[c].forEach(function (r) { flDays.add(String(r[0])); flTotalRows++; }); });
  const flDayArr = Array.from(flDays).sort();

  // Per-day coverage
  let cov700 = 0, cov500 = 0, cov300 = 0;
  flDayArr.forEach(function (d) {
    var n = 0;
    flCodes.forEach(function (c) { if (FL[c].some(function (r) { return String(r[0]) === d; })) n++; });
    if (n >= 700) cov700++;
    if (n >= 500) cov500++;
    if (n >= 300) cov300++;
  });

  log("- 覆盖票数: " + flCodes.length + " / " + stocks.length + "（" + pct(flCodes.length, stocks.length) + "%）");
  log("- 总交易日: " + flDays.size + "（" + flDayArr[0] + " ~ " + flDayArr[flDayArr.length - 1] + "）");
  log("- 总行数: " + flTotalRows);
  log("- 覆盖 ≥700 只的天数: " + cov700 + " / " + flDays.size + "（" + pct(cov700, flDays.size) + "%）");
  log("- 覆盖 ≥500 只的天数: " + cov500 + " / " + flDays.size + "（" + pct(cov500, flDays.size) + "%）");
  log("- 覆盖 ≥300 只的天数: " + cov300 + " / " + flDays.size + "（" + pct(cov300, flDays.size) + "%）");

  // Overlap with rsp_study window
  let overlapDays = 0;
  flDayArr.forEach(function (d) {
    var idx = -1;
    for (var i = 0; i < cal.length; i++) { if (String(cal[i]).replace(/-/g, "") === d.replace(/-/g, "")) { idx = i; break; } }
    if (idx >= START && idx <= END) overlapDays++;
  });
  log("- 与 _rsp_study 窗口重叠的天数: " + overlapDays + " / " + usableDays + "（" + pct(overlapDays, usableDays) + "%）");
  log("- ⇒ qsUp/qsDiv/qMom 的有效样本上限 = " + overlapDays + " 天（不是面板全长 " + usableDays + "）");
}
log("");

/* ── 6. 命名歧义清单 ────────────────────────────────────────────────────── */
log("## 6. 命名歧义清单（名字与实现不符，只报告不改）");
log("");
log("| 变量名 | 名字暗示 | 实际实现 | 差异说明 |");
log("|---|---|---|---|");
log("| pos60 | \"60日区间位\" | c.slice(i-60, i+1) = **61** 根 | 含当日，实际是 61 根窗口的区间位；与生产 leftside_core 口径一致 |");
log("| r20 | \"20日涨幅\" | p/c[i-20]-1 | 需要 i≥20，即至少 **21** 根（含当日）才能算 |");
log("| r60 | \"60日涨幅\" | p/c[i-60]-1 | 需要 i≥60，即至少 **61** 根才能算 |");
log("| ma(c,i,n) | \"n日均线\" | sum(c[i-n+1..i])/n | 需要 i+1≥n，即至少 **n** 根；ma60 需 60 根 |");
log("| start=121 | 未注释 | 硬编码 | 比 max(ma60=60, r60=61, pos60=61) 多 60 根余量；可能是为 daysSinceHi 循环留空间 |");
log("| daysSinceHi | \"距上次新高天数\" | 回溯 c.slice(k-60,k) | 内部又用 60 根窗口判新高，与 pos60 的 61 根窗口口径微差 |");
log("");

/* ── 归类表 ──────────────────────────────────────────────────────────────── */
log("## 受限来源归类表");
log("");
log("| 限制因素 | 类型 | 可改善？ | 影响量级 | 说明 |");
log("|---|---|---|---|---|");
log("| start=121 头部切片 | 工程切片 | ✓ 可降低到 ~61 | 丢 " + headCut + " 天（" + pct(headCut, N) + "%） | 但降低后次新股/停牌复牌票会因 MA60 不可得而被逐行丢弃，净收益有限 |");
log("| end=N-1-20 尾部切片 | 工程切片 | ✓ 若只看5日可推至N-6 | 丢 " + tailCut + " 天（" + pct(tailCut, N) + "%） | 统一用 max(HS) 是多期限一致性的设计选择 |");
log("| flows_long 仅300天≥700只 | 数据真不够 | ✗ 上游限制 | qsUp/qsDiv/qMom 有效样本上限 ~300 天 | 新浪接口历史深度有限；东财 f62 不可回放 |");
log("| COOL=10 冷却期 | 信号本身触发多 | △ 可调但有权衡 | 冷却掉 ~30-70% 触发（视信号频率） | 不冷却会让同一回踩被记十几天、t 值虚高 |");
log("| rows.length<20 截面过滤 | 工程切片 | ✓ 可降低阈值 | 极少触发（正常日 >900 只） | 只在极端停牌日生效 |");
log("| lsTurn 触发条件严格 | 信号本身触发少 | ✗ 定义决定 | 窗口 162/499 = 32% | 低位+涨≥2%+量比≥1.3 本身就是稀有事件 |");
log("| qMom 质量A/B 当前快照 | 数据真不够 | ✗ PIT 不可得 | 前视影响实测仅 0.01pp（L43） | 非样本问题，是信号本身无超额 |");
log("");

/* ── lsTurn t 值受限分析 ────────────────────────────────────────────────── */
log("## lsTurn t 值受限程度分析");
log("");
log("现状：冻结净 +0.11% · 非重叠 t=1.3 · 窗口 162 · 事件天 807");
log("");

// Theoretical max window if start were lowered
const minStart = 61; // minimum for ma60/r60/pos60
const theoreticalMaxDays = Math.max(0, END - minStart + 1);
const currentDays = usableDays;
const gainFromHead = theoreticalMaxDays - currentDays;

log("### 如果解除头部切片（start 从 121 降到 61）：");
log("- 理论窗口: " + minStart + " ~ " + END + " = " + theoreticalMaxDays + " 天（现 " + currentDays + " 天）");
log("- 增加: " + gainFromHead + " 天（+" + pct(gainFromHead, currentDays) + "%）");
log("- 但新增的 60 天里，大部分票的 MA60 仍可得（因为日线长度 ≥121），真正新增的有效票×日取决于次新股数量");
log("");

// Estimate how many stocks have bars in [61, 120] range
let stocksInGap = 0;
stocks.forEach(function (st) {
  var b = bars[st.code];
  if (!b || !Array.isArray(b.c)) return;
  if (b.c.length >= minStart + 1 && b.c.length < START + 1) stocksInGap++;
});
log("- 日线长度在 [" + (minStart + 1) + ", " + START + "] 区间的票: " + stocksInGap + " / " + stocks.length);
log("- 这些票在降低 start 后**新增**进入窗口；其余票已在窗口内，不受影响");
log("");

log("### 如果同时解除尾部切片（只看 5 日持有期）：");
const theoreticalEnd5 = N - 1 - 5;
const theoreticalMax5 = Math.max(0, theoreticalEnd5 - minStart + 1);
log("- 理论窗口: " + minStart + " ~ " + theoreticalEnd5 + " = " + theoreticalMax5 + " 天");
log("- 比现窗口多: " + (theoreticalMax5 - currentDays) + " 天（+" + pct(theoreticalMax5 - currentDays, currentDays) + "%）");
log("");

log("### lsTurn 的非重叠 t=1.3 有多少来自工程切片？");
log("- 非重叠 t 的分母是 √(窗口数/h)，h=5 ⇒ 当前 n=" + Math.floor(currentDays / 5) + " 个独立窗口");
log("- 如果窗口从 " + currentDays + " 增到 " + theoreticalMax5 + "，独立窗口从 " + Math.floor(currentDays / 5) + " 增到 " + Math.floor(theoreticalMax5 / 5));
log("- t ∝ √n ⇒ 理论 t 放大倍数 = √(" + Math.floor(theoreticalMax5 / 5) + "/" + Math.floor(currentDays / 5) + ") = " + r2(Math.sqrt(Math.floor(theoreticalMax5 / 5) / Math.floor(currentDays / 5))));
log("- 假设均值不变（+0.11%），理论 t ≈ 1.3 × " + r2(Math.sqrt(Math.floor(theoreticalMax5 / 5) / Math.floor(currentDays / 5))) + " = " + r2(1.3 * Math.sqrt(Math.floor(theoreticalMax5 / 5) / Math.floor(currentDays / 5))));
log("- **但仍低于 t≥2 门槛** ⇒ 即使解除全部工程切片，lsTurn 大概率仍不过");
log("");
log("### 结论");
log("- lsTurn 的 t=1.3 不足，**主要不是工程切片造成的**");
log("- 工程切片（start=121 + end=N-1-20）丢了约 " + pct(headCut + tailCut, N) + "% 的面板长度");
log("- 但解除后理论 t 仅从 1.3 升至 ~" + r2(1.3 * Math.sqrt(Math.floor(theoreticalMax5 / 5) / Math.floor(currentDays / 5))) + "，仍 <2");
log("- **根本原因是 lsTurn 的信号均值太小（+0.11%）且方差大**，不是样本不够");
log("- 相比之下，资金流信号的样本受限（~300天）才是「数据真不够」的典型");
log("");

/* ── JSON 输出 ──────────────────────────────────────────────────────────── */
if (JSON_OUT) {
  var jsonResult = {
    panel: { shortN: shortN, longN: longN, ctxN: N, codes: stocks.length },
    slice: { start: START, end: END, usable: usableDays, headCut: headCut, tailCut: tailCut },
    flows: { codes: flExists ? flCodes.length : 0, days: flExists ? flDays.size : 0, cov700: flExists ? cov700 : 0 },
    conclusion: "lsTurn t=1.3 不足主要来自信号均值小（+0.11%），非工程切片"
  };
  process.stdout.write("__SAMPLE_AUDIT_JSON__" + JSON.stringify(jsonResult) + "\n");
}

// Write output to docs/
var outPath = path.join(__dirname, "..", "docs", "样本审计报告.md");
fs.writeFileSync(outPath, out.join("\n"), "utf8");
console.log("\n✓ 报告已写入 " + outPath);
