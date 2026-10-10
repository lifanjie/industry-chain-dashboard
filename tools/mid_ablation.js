#!/usr/bin/env node
/* mid_ablation.js — 中线准入消融对照实验
 * 逐条关掉中线四条准入（质量A/B · 成交额≥2亿 · 收盘>MA60 · 近5日≤+25%），
 * 看"更严为什么反而更差"。
 *
 * 五组：
 *   A 基线（全开）
 *   B 关「不追高」（maxChg5Pct → Infinity）
 *   C 关「MA60」（aboveMa60 = false）
 *   D 关「质量门槛」（grades 接受所有等级）
 *   E 关「成交额下限」（amountMinYi = 0）
 *
 * 用法：node --max-old-space-size=8192 tools/mid_ablation.js
 * 不改任何 src/ 下的生产代码。
 */
"use strict";
const fs = require("fs");
const path = require("path");

const PC = require("../src/core/picks_core.js");
const Signals = require("../src/core/signals_core.js");

const DR = require("../data_root.js");
const DATA_DIR = DR.DATA;  // D:\dsh\data
const OUT_PATH = path.join(DATA_DIR, "mid_ablation_result.json");

/* ---------- 配置 ---------- */
const HORIZONS = [1, 3, 5, 10, 20];
const TOP_N = 10;
const COST_PCT = 0.30; // 单边成本扣减

/* 五组开关定义 */
const GROUPS = [
  { id: "A", label: "基线(全开)",      grades: ["A","B"], amountMinYi: 2.0, aboveMa60: true,  maxChg5Pct: 25 },
  { id: "B", label: "关·不追高",       grades: ["A","B"], amountMinYi: 2.0, aboveMa60: true,  maxChg5Pct: Infinity },
  { id: "C", label: "关·MA60",         grades: ["A","B"], amountMinYi: 2.0, aboveMa60: false, maxChg5Pct: 25 },
  { id: "D", label: "关·质量门槛",     grades: null,      amountMinYi: 2.0, aboveMa60: true,  maxChg5Pct: 25 },
  { id: "E", label: "关·成交额下限",   grades: ["A","B"], amountMinYi: 0,   aboveMa60: true,  maxChg5Pct: 25 },
];

/* ---------- 辅助：按 dayIdx 求 MA60 / chg5 / amountYi ---------- */
function maAtLocal(bars, code, dayIdx, n) {
  const bb = Signals.barsAt(bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.c) || bb.c.length < n) return null;
  const seg = bb.c.slice(-n);
  if (seg.some(x => x == null || !(x > 0))) return null;
  return seg.reduce((a, x) => a + x, 0) / n;
}

function chgNAtLocal(bars, code, dayIdx, n) {
  const bb = Signals.barsAt(bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.c) || bb.c.length < n + 1) return null;
  const c = bb.c, a = c[c.length - 1 - n], z = c[c.length - 1];
  return (a > 0 && z > 0) ? (z / a - 1) * 100 : null;
}

function amountYiAt(bars, code, dayIdx) {
  const bb = Signals.barsAt(bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.v) || !Array.isArray(bb.c)) return null;
  const vArr = bb.v;
  const cArr = bb.c;
  // v 只覆盖末尾若干天；按绝对索引对齐（同 signals_core.barsAt 逻辑）
  // bb.v 已经是 slice(0, dayIdx+1) 后的结果中对应的段，但 barsAt 返回的 v 已对齐到 c
  // 实际上 barsAt 返回 v[k] 对应 c[k]，取最后一个有效值
  const vi = vArr[vArr.length - 1];
  const ci = cArr[cArr.length - 1];
  if (vi == null || vi <= 0 || ci == null || ci <= 0) return null;
  return vi * 100 * ci / 1e8;
}

/* ---------- 准入判定（本地实现，不走生产 midAdmission）---------- */
function passesMidFilter(row, ctx, dayIdx, cfg) {
  // ① 质量
  if (cfg.grades != null) {
    if (row.grade == null || cfg.grades.indexOf(row.grade) < 0) return false;
  }
  // ② 成交额
  if (cfg.amountMinYi > 0) {
    const amt = amountYiAt(ctx.bars, row.code, dayIdx);
    if (amt == null || amt < cfg.amountMinYi) return false;
  }
  // ③ MA60
  if (cfg.aboveMa60) {
    const m60 = maAtLocal(ctx.bars, row.code, dayIdx, 60);
    const price = (() => {
      const bb = Signals.barsAt(ctx.bars, row.code, dayIdx);
      return bb ? bb.c[bb.c.length - 1] : null;
    })();
    if (m60 == null || price == null || !(price > m60)) return false;
  }
  // ④ 不追高
  if (cfg.maxChg5Pct < Infinity) {
    const c5 = chgNAtLocal(ctx.bars, row.code, dayIdx, 5);
    if (c5 == null || c5 > cfg.maxChg5Pct) return false;
  }
  return true;
}

/* ---------- 统计工具 ---------- */
function statsOf(arr) {
  const vals = arr.filter(x => x != null && isFinite(x));
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  const n = vals.length;
  const sum = vals.reduce((a, x) => a + x, 0);
  const mean = sum / n;
  const median = n % 2 === 1 ? vals[(n - 1) / 2] : (vals[n / 2 - 1] + vals[n / 2]) / 2;
  const win = vals.filter(x => x > 0).length / n;
  const mae = vals[0]; // 最小值（最差超额）
  return { n, mean, median, win, mae };
}

/* ---------- 主流程 ---------- */
console.error("[mid_ablation] 构建 ctx …");
const t0 = Date.now();
const ctx = PC.buildCtx(DATA_DIR);
console.error(`[mid_ablation] ctx 就绪 (${Date.now() - t0}ms)，生成面板 …`);

const panel = PC.panelDays(ctx, { horizons: HORIZONS });
if (panel.error) { console.error("面板错误：", panel.error); process.exit(1); }

const totalDays = panel.days.length;
console.error(`[mid_ablation] 面板就绪：${totalDays} 个交易日，horizons=[${panel.horizons}]`);

/* 对每组 × 每日计算 top10 池内超额 */
const results = {};

for (const grp of GROUPS) {
  console.error(`[mid_ablation] 跑组 ${grp.id} (${grp.label}) …`);
  const byH = {};
  for (const h of HORIZONS) byH[h] = []; // 每日的池内超额

  for (const day of panel.days) {
    const rows = day.rows;
    if (!rows || !rows.length) { for (const h of HORIZONS) byH[h].push(null); continue; }

    // 先过滤出通过准入的候选（与 h 无关的部分只做一次）
    const admitted = [];
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      if (r.entryBlocked === true) continue;
      if (!passesMidFilter(r, ctx, day.i, grp)) continue;
      admitted.push(r);
    }

    for (const h of HORIZONS) {
      // 当日全池 fo{h} 均值（基准）
      const mktMean = day.mkt && day.mkt[h] ? day.mkt[h].mean : null;

      // 从已过滤的候选中取有 fo{h} 的
      const candidates = [];
      for (let k = 0; k < admitted.length; k++) {
        if (admitted[k]["fo" + h] != null) candidates.push(admitted[k]);
      }

      if (candidates.length < TOP_N) {
        byH[h].push(null);
        continue;
      }

      // 取 top 10（已按 scoreRank 排好序，candidates 保持了原序）
      const top = candidates.slice(0, TOP_N);
      const foVals = top.map(r => r["fo" + h]).filter(x => x != null && isFinite(x));
      if (!foVals.length) { byH[h].push(null); continue; }

      const topMean = foVals.reduce((a, x) => a + x, 0) / foVals.length;
      // 池内超额 = top10 均值 − 全池均值
      const excess = (mktMean != null && isFinite(mktMean)) ? topMean - mktMean : null;
      byH[h].push(excess);
    }
  }

  // 汇总
  const summary = {};
  for (const h of HORIZONS) {
    const arr = byH[h];
    const valid = arr.filter(x => x != null && isFinite(x));
    const st = statsOf(valid);
    const nonOverlap = st ? Math.floor(st.n / h) : 0;
    summary[h] = st ? {
      days: st.n,
      excess_mean: +(st.mean.toFixed(4)),
      excess_net: +((st.mean - COST_PCT).toFixed(4)),
      median: +(st.median.toFixed(4)),
      winRate: +(st.win.toFixed(4)),
      mae: +(st.mae.toFixed(4)),
      nonOverlapWindows: nonOverlap,
    } : { days: 0, excess_mean: null, excess_net: null, median: null, winRate: null, mae: null, nonOverlapWindows: 0 };
  }
  results[grp.id] = { label: grp.label, config: grp, summary };
}

/* ---------- 输出 JSON ---------- */
const outObj = { generatedAt: new Date().toISOString(), totalDays, horizons: HORIZONS, groups: results };
fs.writeFileSync(OUT_PATH, JSON.stringify(outObj, null, 2), "utf8");
console.error(`[mid_ablation] JSON 已写 → ${OUT_PATH}`);

/* ---------- 输出 Markdown 表格 ---------- */
console.log("");
console.log(`# 中线准入消融对照实验`);
console.log("");
console.log(`- 面板交易日数：**${totalDays}**`);
console.log(`- Top N = ${TOP_N}，成本扣减 = ${COST_PCT}%`);
console.log(`- 池内超额 = top10 fo{h} 均值 − 当日全池 fo{h} 均值`);
console.log(`- 净超额 = 超额均值 − ${COST_PCT}%`);
console.log("");

// 每个期限一张表
for (const h of HORIZONS) {
  console.log(`## ${h} 日持有期`);
  console.log("");
  console.log("| 组 | 说明 | 有效天数 | 超额均值% | 净超额% | 中位数% | 胜率 | MAE% | 非重叠窗口 |");
  console.log("|---|---|---|---|---|---|---|---|---|");
  for (const grp of GROUPS) {
    const s = results[grp.id].summary[h];
    const fmt = (v, pct) => v == null ? "—" : (pct ? (v * 100).toFixed(2) : v.toFixed(2));
    console.log(`| ${grp.id} | ${grp.label} | ${s.days} | ${fmt(s.excess_mean)} | ${fmt(s.excess_net)} | ${fmt(s.median)} | ${fmt(s.winRate, true)} | ${fmt(s.mae)} | ${s.nonOverlapWindows} |`);
  }
  console.log("");
}

// 汇总表（20日重点）
console.log("## 汇总（20 日持有期 · 关键指标）");
console.log("");
console.log("| 组 | 有效天数 | 超额均值% | 净超额% | 胜率 | MAE% | 非重叠窗口 |");
console.log("|---|---|---|---|---|---|---|");
for (const grp of GROUPS) {
  const s = results[grp.id].summary[20];
  const fmt = (v, pct) => v == null ? "—" : (pct ? (v * 100).toFixed(2) : v.toFixed(2));
  console.log(`| ${grp.id} ${grp.label} | ${s.days} | ${fmt(s.excess_mean)} | ${fmt(s.excess_net)} | ${fmt(s.winRate, true)} | ${fmt(s.mae)} | ${s.nonOverlapWindows} |`);
}
console.log("");
console.log("---");
console.log(`*Generated at ${outObj.generatedAt} by tools/mid_ablation.js*`);
