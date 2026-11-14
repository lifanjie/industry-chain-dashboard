#!/usr/bin/env node
/* =============================================================================
 * bar_equiv.js — 「增量/付费 前复权日线」与「本地腾讯前复权日线」的**逐位对拍**（2026-11-14）
 *
 * 为什么要有它（P4 的前置）：`market-kline`（1 次 / 固定 500 额度 / 全市场当日一根）是唯一能把
 *   `bars` 从"2220 只 × 640 根全量重取"变成"追加当日一根"的东西，但它**不复权**、也没有 `turnover`。
 *   在动生产路径之前，必须先用数据回答两件事：
 *     ① 付费 `kline-batch(qfq)` 与本地 `daily_bars_long`（腾讯 qfq）**是不是逐位一致**；
 *     ② 当日**原始收盘**是否等于当日**前复权收盘**（前复权以最新价为锚 ⇒ 理论上相等）。
 *   本工具只**读**：本地长历史 + 付费批量（`--n` 只），不写任何文件、不改任何数据。
 *
 * 用法：
 *   node tools/bar_equiv.js                     # 默认抽 50 只（首尾均匀取），对拍 640 根
 *   node tools/bar_equiv.js --n=200             # 抽 200 只（3 次 kline-batch 调用）
 *   node tools/bar_equiv.js --codes=600519,000001
 *   node tools/bar_equiv.js --json              # 机器面
 *   node tools/bar_equiv.js --raw-day=2026-11-13 # 额外验"当日原始 vs 当日前复权"（默认取本地末根日期）
 *
 * 判据（预注册，写进 docs/roadmap.md 才算数）：
 *   价格（open/high/low/close）逐根差 ≤ **0.005 元**、成交量逐根差 **0** 才算"一致"；
 *   一致率必须 **≥99.5% 的 bar 且 100% 的代码**（任何一只代码有 >0 根不一致 ⇒ 该只不算一致）。
 *   本工具**只报告**，不做裁决（裁决要人看数字后拍板）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(process.argv.slice(2), ["--n", "--codes", "--json", "--raw-day", "--help", "-h"],
  "用法：node tools/bar_equiv.js [--n=200] [--codes=600519,000001] [--json] [--raw-day=YYYY-MM-DD]");
if (_g.exit !== null) process.exit(_g.exit);
const argv = process.argv.slice(2);
const has = n => argv.indexOf(n) >= 0;
const valOf = (n, d) => { const a = argv.filter(x => String(x).indexOf(n + "=") === 0)[0]; if (a) return a.slice(n.length + 1); const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !String(argv[i + 1]).startsWith("--") ? argv[i + 1] : d; };
const MO = require(path.join(ROOT, "src", "shared", "market_of.js"));
const A = require(path.join(ROOT, "src", "fetch", "ashare_source.js"));

const N = parseInt(valOf("--n", ""), 10) || 0;
const CODES = (valOf("--codes", "") || "").split(",").map(s => s.trim()).filter(Boolean);
const PRICE_TOL = 0.005;

/** 池子（与运行时同一份 presets.js；去重保序）。 */
function pool() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") +
    "; this.__l=[]; for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s=>this.__l.push(s.code));", sb);
  const seen = {}, out = [];
  (sb.__l || []).forEach(c => { if (!seen[c]) { seen[c] = 1; out.push(c); } });
  return out;
}

/** 付费 qfq（`kline-batch`，90 只/批 —— 60,000 行上限 ÷ 640 根）。 */
async function paidBars(codes) {
  const out = {};
  for (let i = 0; i < codes.length; i += 90) {
    const part = codes.slice(i, i + 90);
    const r = await A.restGet("/v1/kline-batch", { codes: part.map(MO.symbolOf).join(","), count: 640, fq: "qfq" });
    (r.body && r.body.data || []).forEach(it => {
      if (!it || !it.ok || !Array.isArray(it.data)) return;
      const code = String(it.code || "").replace(/^(sh|sz|bj)/, "");
      out[code] = it.data.slice().reverse();      /* 付费是**最新在前** ⇒ 反转成升序 */
    });
  }
  return out;
}

function cmpOne(code, loc, paid, dateIdx) {
  const rows = [];
  (paid || []).forEach(p => {
    const i = dateIdx[p.date];
    if (i == null || i < 0) return;                       /* 本地日历里没有这一天（新股/停牌错位）⇒ 跳过并计数 */
    rows.push({
      d: p.date,
      dc: Math.abs(Number(p.last) - Number(loc.c[i])),
      dv: Math.abs(Number(p.volume) - Number(loc.v[i])),
      do: Math.abs(Number(p.open) - Number(loc.o[i])),
      dh: Math.abs(Number(p.high) - Number(loc.h[i])),
      dl: Math.abs(Number(p.low) - Number(loc.l[i]))
    });
  });
  const bad = rows.filter(r => r.dc > PRICE_TOL || r.do > PRICE_TOL || r.dh > PRICE_TOL || r.dl > PRICE_TOL || r.dv > 0);
  return { code: code, bars: rows.length, bad: bad.length, worst: bad.slice(0, 3) };
}

(async () => {
  const all = pool();
  let codes = CODES.length ? CODES : all;
  if (!CODES.length && N > 0) {                      /* 首尾均匀抽样，避免只碰到同一类票 */
    const step = Math.max(1, Math.floor(all.length / N));
    codes = [];
    for (let i = 0; i < all.length && codes.length < N; i += step) codes.push(all[i]);
  }
  if (codes.length > 400 && !CODES.length && !N) codes = codes.slice(0, 50);
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8") + `
    ; this.__out = { dates: DATES_LONG.slice(), bars: {} };
    for (const c of ${JSON.stringify(codes)}) { const b = DAILY_BARS_LONG[c]; if (b) this.__out.bars[c] = { c: b.c, v: b.v, o: b.o, h: b.h, l: b.l, ld: b.ld }; }`,
  sb, { timeout: 120000 });
  const loc = sb.__out;
  const dateIdx = {};
  loc.dates.forEach((d, i) => { dateIdx[d] = i; });

  const paid = await paidBars(codes);
  const results = [], missing = [];
  codes.forEach(c => {
    if (!loc.bars[c] || !paid[c]) { missing.push(c); return; }
    results.push(cmpOne(c, loc.bars[c], paid[c], dateIdx));
  });

  const barsTotal = results.reduce((a, r) => a + r.bars, 0);
  const badTotal = results.reduce((a, r) => a + r.bad, 0);
  const badCodes = results.filter(r => r.bad > 0);
  const pas = results.filter(r => r.bad === 0).length;
  const rate = barsTotal ? (barsTotal - badTotal) / barsTotal : 0;

  /* 附加：当日"原始 vs 前复权"（前复权锚定在最新价 ⇒ 应当逐位相等） */
  let rawDay = null;
  const refDay = valOf("--raw-day", null) || (loc.dates[loc.dates.length - 1] || null);
  if (refDay) {
    const r = await A.restGet("/v1/market-kline", { date: refDay, codes: codes.slice(0, 20).map(MO.symbolOf).join(",") });
    const rows = (r.body && r.body.data) || [];
    const diffs = [];
    rows.forEach(x => {
      const code = String(x.code || "").replace(/^(sh|sz|bj)/, "");
      const b = loc.bars[code]; const i = dateIdx[x.time];
      if (!b || i == null) return;
      const d = Math.abs(Number(x.close) - Number(b.c[i]));
      if (d > PRICE_TOL) diffs.push({ code: code, raw: Number(x.close), qfq: Number(b.c[i]), d: +d.toFixed(4) });
    });
    rawDay = { date: refDay, rows: rows.length, mismatch: diffs.length, sample: diffs.slice(0, 5) };
  }

  if (has("--json")) {
    console.log(JSON.stringify({ codes: results.length, missing: missing.length, bars: barsTotal, badBars: badTotal, badCodes: badCodes.length, rate: +rate.toFixed(6), rawDay: rawDay, fails: badCodes.slice(0, 10) }, null, 2));
    process.exit(0);
  }
  console.log("=== 前复权日线逐位对拍（本地腾讯 vs 付费 kline-batch qfq）===");
  console.log("代码 " + results.length + " 只（缺数据 " + missing.length + "）· 对拍 bar " + barsTotal + " 根");
  console.log("一致代码 " + pas + "/" + results.length + " · 不一致 bar " + badTotal + " · bar 一致率 " + (rate * 100).toFixed(3) + "%");
  if (badCodes.length) {
    console.log("\n不一致的代码（最多 10 只）：");
    badCodes.slice(0, 10).forEach(r => console.log("  " + r.code + "：坏 " + r.bad + "/" + r.bars + " 根 · 例 " + JSON.stringify(r.worst)));
  }
  if (missing.length) console.log("\n缺数据（本地/付费有一边没有）：" + missing.slice(0, 10).join(",") + (missing.length > 10 ? " …" : ""));
  if (rawDay) console.log("\n当日原始 vs 前复权（" + rawDay.date + "）：抽样 " + rawDay.rows + " 只 · 不一致 " + rawDay.mismatch + (rawDay.sample.length ? " · 例 " + JSON.stringify(rawDay.sample) : ""));
  console.log("\n判据（预注册）：价格逐根 ≤" + PRICE_TOL + " 元、量逐根 0 差；一致率 ≥99.5% bar 且 100% 代码。本工具只报告、不裁决。");
})();
