#!/usr/bin/env node
"use strict";
/* 连榜 ≥3 天独立验证（任务2）
 * 预注册文档：docs/连榜预注册.md
 * 判据：P1 留出段净超额 > 0 / P2 非重叠窗口 ≥ 12 / P3 ≥2 市场状态同号
 * 硬约束：不改 src/；严格按预注册判据；样本不足就报样本不足。 */

const path = require("path");
const fs = require("fs");
const ROOT = path.join(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;

/* ── 装载面板与日志 ─────────────────────────────────────────────── */
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Stats = require(path.join(ROOT, "src/core/picks_stats.js"));

console.log("[streak_verify] 装载 ctx …");
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("FATAL: buildCtx 失败:", ctx.error); process.exit(1); }
console.log("[streak_verify] ctx.n =", ctx.n);

console.log("[streak_verify] 计算 panelDays(h=[1]) …");
const panel = PC.panelDays(ctx, { horizons: [1] });
if (panel.error) { console.error("FATAL: panelDays 失败:", panel.error); process.exit(1); }
const panelDaysArr = panel.days;
const D = panelDaysArr.length;
console.log("[streak_verify] 面板有效交易日 D =", D,
  "（dayIdx", panel.start, "→", panel.end, "）");

/* ── 日期映射：ymd → panelDayIndex ─────────────────────────────── */
const ymdToPanelIdx = {};
panelDaysArr.forEach(d => {
  const ymd = ctx.ymdOf(d.i);
  if (ymd) ymdToPanelIdx[ymd] = d.i;
});

/* ── 量能状态（P3 用） ─────────────────────────────────────────── */
console.log("[streak_verify] 计算 volumeStates …");
const volStates = Stats.volumeStates(ctx);
// volStates.byDay: { dayIdx: "缩量"|"中性"|"放量" }

/* ── 读取 picks_log.json，逐日回放 streak ──────────────────────── */
console.log("[streak_verify] 读取 picks_log.json …");
const logPath = path.join(DATA, "picks_log.json");
if (!fs.existsSync(logPath)) { console.error("FATAL: picks_log.json 不存在"); process.exit(1); }
const log = JSON.parse(fs.readFileSync(logPath, "utf8"));
const logDays = log.days || [];
console.log("[streak_verify] 日志天数:", logDays.length);

/* 逐日维护 code → currentStreak，当 streak ≥ 3 时记录事件 */
const events = []; // { date, code, name, streak, panelIdx, fo1, e1, state }
const streakMap = {}; // code → currentStreak

logDays.forEach(ld => {
  const dateStr = String(ld.date); // "20260915"
  const ymd = dateStr.slice(0, 4) + "-" + dateStr.slice(4, 6) + "-" + dateStr.slice(6, 8);
  const panelIdx = ymdToPanelIdx[ymd];
  const picks = ld.picks || [];
  const presentSet = new Set(picks.map(p => p.code));

  // 更新 streak：在榜的 +1，不在榜的归零
  // 先处理在榜的
  picks.forEach(p => {
    const prev = streakMap[p.code] || 0;
    const cur = prev + 1;
    streakMap[p.code] = cur;
    if (cur >= 3 && panelIdx != null) {
      // 找到该股在该日的 fo1
      const dayObj = panelDaysArr.find(d => d.i === panelIdx);
      if (dayObj) {
        const row = dayObj.rows.find(r => r.code === p.code);
        if (row && row.fo1 != null) {
          const state = volStates.byDay[panelIdx] || null;
          events.push({
            date: ymd,
            code: p.code,
            name: p.name || row.name,
            streak: cur,
            panelIdx: panelIdx,
            fo1: row.fo1,
            e1: row.e1,
            state: state
          });
        }
      }
    }
  });
  // 不在榜的归零
  Object.keys(streakMap).forEach(c => {
    if (!presentSet.has(c)) streakMap[c] = 0;
  });
});

console.log("[streak_verify] 总事件数（streak≥3 且有 fo1）:", events.length);

/* ── 样本切分：70/30 ───────────────────────────────────────────── */
const splitIdx = Math.floor(D * 0.7);
const trainDays = panelDaysArr.slice(0, splitIdx);
const holdoutDays = panelDaysArr.slice(splitIdx);
const trainDaySet = new Set(trainDays.map(d => d.i));
const holdoutDaySet = new Set(holdoutDays.map(d => d.i));

const trainEvents = events.filter(e => trainDaySet.has(e.panelIdx));
const holdoutEvents = events.filter(e => holdoutDaySet.has(e.panelIdx));

console.log("[streak_verify] 训练段天数:", trainDays.length, "事件数:", trainEvents.length);
console.log("[streak_verify] 留出段天数:", holdoutDays.length, "事件数:", holdoutEvents.length);

/* ── 统计函数 ──────────────────────────────────────────────────── */
function computeStats(evts, costPct) {
  if (!evts.length) return { n: 0, net: null, winRate: null, mae: null, median: null };
  const costs = evts.map(e => e.fo1 - costPct);
  const net = costs.reduce((a, b) => a + b, 0) / costs.length;
  const wins = costs.filter(x => x > 0).length;
  const winRate = wins / costs.length;
  // MAE: 用 e1（池内超额）作为近似；若没有就用 fo1
  const maes = evts.map(e => e.e1 != null ? e.e1 : e.fo1);
  const mae = maes.length ? Math.min.apply(null, maes) : null;
  // 中位数
  const sorted = costs.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { n: evts.length, net: net, winRate: winRate, mae: mae, median: median };
}

const COST = 0.30; // 往返成本 %

const trainStats = computeStats(trainEvents, COST);
const holdoutStats = computeStats(holdoutEvents, COST);

/* ── P2: 非重叠窗口数（h=1 下 = 留出段内有事件的天数去重） ────── */
const holdoutEventDays = new Set(holdoutEvents.map(e => e.panelIdx));
const indepWindows = holdoutEventDays.size;

/* ── P3: ≥2 个市场状态同号 ─────────────────────────────────────── */
const stateGroups = {};
holdoutEvents.forEach(e => {
  const s = e.state || "未知";
  if (!stateGroups[s]) stateGroups[s] = [];
  stateGroups[s].push(e.fo1 - COST);
});
const stateResults = {};
let positiveStates = 0;
Object.keys(stateGroups).forEach(s => {
  const arr = stateGroups[s];
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  stateResults[s] = { n: arr.length, net: mean };
  if (mean > 0) positiveStates++;
});
const p3Pass = positiveStates >= 2;

/* ── 三态判定 ──────────────────────────────────────────────────── */
const p1Pass = holdoutStats.net != null && holdoutStats.net > 0;
const p2Pass = indepWindows >= 12;

let verdict, verdictDetail;
if (holdoutEvents.length === 0) {
  verdict = "样本不足";
  verdictDetail = "留出段内无 streak≥3 事件";
} else if (!p2Pass) {
  verdict = "样本不足";
  verdictDetail = "非重叠窗口 " + indepWindows + " < 12（还差 " + (12 - indepWindows) + " 个交易日）";
} else if (p1Pass && p2Pass && p3Pass) {
  verdict = "过";
  verdictDetail = "P1✓ P2✓ P3✓";
} else {
  verdict = "不过";
  const fails = [];
  if (!p1Pass) fails.push("P1(净超额=" + (holdoutStats.net != null ? holdoutStats.net.toFixed(3) : "null") + "%≤0)");
  if (!p2Pass) fails.push("P2(窗口=" + indepWindows + "<12)");
  if (!p3Pass) fails.push("P3(正状态=" + positiveStates + "<2)");
  verdictDetail = fails.join("; ");
}

/* ── 输出 ──────────────────────────────────────────────────────── */
console.log("\n═══════════════════════════════════════════════════════");
console.log("  连榜 ≥3 天独立验证结果");
console.log("═══════════════════════════════════════════════════════");
console.log("面板有效交易日 D =", D);
console.log("切分点: 前", trainDays.length, "天训练 / 后", holdoutDays.length, "天留出");
console.log("成本扣除:", COST, "% 往返");
console.log("");
console.log("【训练段】事件数:", trainStats.n,
  "  净超额:", trainStats.net != null ? trainStats.net.toFixed(3) + "%" : "N/A",
  "  胜率:", trainStats.winRate != null ? (trainStats.winRate * 100).toFixed(1) + "%" : "N/A",
  "  MAE:", trainStats.mae != null ? trainStats.mae.toFixed(3) + "%" : "N/A",
  "  中位数:", trainStats.median != null ? trainStats.median.toFixed(3) + "%" : "N/A");
console.log("【留出段】事件数:", holdoutStats.n,
  "  净超额:", holdoutStats.net != null ? holdoutStats.net.toFixed(3) + "%" : "N/A",
  "  胜率:", holdoutStats.winRate != null ? (holdoutStats.winRate * 100).toFixed(1) + "%" : "N/A",
  "  MAE:", holdoutStats.mae != null ? holdoutStats.mae.toFixed(3) + "%" : "N/A",
  "  中位数:", holdoutStats.median != null ? holdoutStats.median.toFixed(3) + "%" : "N/A");
console.log("");
console.log("P1 留出段净超额 > 0:", p1Pass ? "✓ (" + (holdoutStats.net || 0).toFixed(3) + "%)" : "✗");
console.log("P2 非重叠窗口 ≥ 12:", p2Pass ? "✓ (" + indepWindows + ")" : "✗ (" + indepWindows + ")");
console.log("P3 ≥2 市场状态同号:", p3Pass ? "✓ (" + positiveStates + " 态为正)" : "✗ (" + positiveStates + " 态为正)");
console.log("  状态分布:", JSON.stringify(stateResults));
console.log("");
console.log("★★★ 三态结论:", verdict, "★★★");
console.log("   ", verdictDetail);
console.log("═══════════════════════════════════════════════════════");

/* ── 写出 JSON ─────────────────────────────────────────────────── */
const result = {
  generatedAt: new Date().toISOString(),
  panelDays: D,
  splitPoint: splitIdx,
  trainDays: trainDays.length,
  holdoutDays: holdoutDays.length,
  costPct: COST,
  train: trainStats,
  holdout: holdoutStats,
  indepWindows: indepWindows,
  marketStates: stateResults,
  positiveStates: positiveStates,
  p1Pass: p1Pass,
  p2Pass: p2Pass,
  p3Pass: p3Pass,
  verdict: verdict,
  verdictDetail: verdictDetail,
  totalEvents: events.length,
  trainEvents: trainEvents.length,
  holdoutEvents: holdoutEvents.length
};

const outPath = path.join(DATA, "streak_verify_result.json");
fs.writeFileSync(outPath, JSON.stringify(result, null, 2), "utf8");
console.log("\n结果已写入:", outPath);
