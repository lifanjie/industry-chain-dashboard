#!/usr/bin/env node
"use strict";
/* =============================================================================
 * archive/dev-scripts/_flow_check.js — 一次性探针（2026-09-26）
 *
 * 目的：确认"连续净流入/净流出 = 0 只"是**规则真的没命中**，还是存档里根本没有资金流数据
 *   （后者才是缺陷：条件看着有、永远为空）。做法：按前端同一套逻辑建索引，再用
 *   `Signals.flowStreak` 逐票数天数，打印天数分布与阈值。
 *
 * 用法：node archive/dev-scripts/_flow_check.js
 * ==========================================================================*/
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "..", "..");
const load = f => new Function(fs.readFileSync(path.join(DIR, "data", f), "utf8") + "; return " + f.replace(/\.js$/, "").replace(/[^A-Za-z0-9_]/g, "") + ";")();
const HR = (() => {
  const src = fs.readFileSync(path.join(DIR, "data", "history_recent.js"), "utf8");
  return new Function(src + "; return HISTORY_RECENT;")();
})();
const HC = require(path.join(DIR, "src", "core", "history_core.js"));
const SG = require(path.join(DIR, "src", "core", "signals_core.js"));
const maxCount = HR.reduce((a, d) => Math.max(a, d.count || 0), 0);
const snaps = HR.map(d => ({
  date: d.date, partial: d.partial === true, coverage: { pool: maxCount },
  stocks: Object.keys(d.rows || {}).reduce((o, c) => {
    const r = d.rows[c];
    o[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
    return o;
  }, {})
}));
const idx = HC.buildIndex(snaps);
/* 注意：索引元素的字段是 `byCode`（不是 stocks） */
const codes = Object.keys(idx[idx.length - 1].byCode);
const thr = SG.CFG.flowYi * 1e8;
const dist = {};
let inN = 0, outN = 0, zeroFlow = 0;
codes.forEach(c => {
  const fs2 = SG.flowStreak(idx, c, thr);
  const d = fs2.days + "|" + fs2.sign;
  dist[d] = (dist[d] || 0) + 1;
  if (fs2.days >= SG.CFG.streak) { if (fs2.sign > 0) inN++; else if (fs2.sign < 0) outN++; }
});
/* 最新一天的资金流字段是否有值（若整列 0/缺失，就是数据问题而不是规则问题） */
const last = idx[idx.length - 1];
let withFlow = 0, zero = 0;
codes.forEach(c => { const f = last.byCode[c].mainFlow; if (f == null) return; if (Math.abs(f) < 1) zero++; else withFlow++; });
console.log("存档 " + HR.length + " 天（索引 " + idx.length + " 天，" + idx.map(d => d.date + (d.partial ? "(partial)" : "")).join(",") + "）");
console.log("末截面标的数 " + codes.length + " ｜ 阈值 flowYi=" + SG.CFG.flowYi + "亿 ｜ 需连续 " + SG.CFG.streak + " 天");
console.log("最新一天 mainFlow：有值且非 0 " + withFlow + " 只 ｜ 恰好为 0 " + zero + " 只");
console.log("满足连续流入 " + inN + " 只 ｜ 连续流出 " + outN + " 只");
console.log("天数|方向 分布（前 12）：" + Object.keys(dist).sort((a, b) => dist[b] - dist[a]).slice(0, 12).map(k => k + ":" + dist[k]).join("  "));
const sample = codes.slice(0, 5).map(c => c + "=" + JSON.stringify(SG.flowStreak(idx, c, thr)));
console.log("抽样：" + sample.join(" ｜ "));
