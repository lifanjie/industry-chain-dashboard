#!/usr/bin/env node
/* =============================================================================
 * lhb_prob_study.js — H7b：龙头候选次日涨停的简单校准概率（2026-11-06 新增）
 *
 * 预注册：docs/lhb_prob_prereg.md（2023-06-01~2024-03-31 新样本；streak × oneWord；Laplace α=1）。
 * 输入：data/lhb/market_hist.json（bar 重建涨停事件）
 * 输出：data/lhb/prob_eval.json（Brier/ECE/两半 + 概率表）
 *
 * ⚠ 只对 streak≥2 的涨停股给概率；1 板不显示。日线口径/当前上市样本；不是交易建议。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const A = require("../src/server/lhb_analysis.js");
const CF = require("../src/shared/cli_flags.js");

const HIST = path.join(DATA, "lhb", "market_hist.json");
const OUT = path.join(DATA, "lhb", "prob_eval.json");
const SCHEMA = 1;
const HOLDOUT = 100;
const readJson = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } };
const writeJson = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); const t = p + "." + process.pid + ".tmp"; fs.writeFileSync(t, JSON.stringify(o), "utf8"); fs.renameSync(t, p); };
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
const sb = s => s >= 5 ? ">=5" : String(s);
const keyOf = e => sb(e.streak) + "|" + (e.oneWord ? "Y" : "N");
const key0 = e => sb(e.streak);
function fit(events) {
  const ex = {}, c0 = {}, all = { n: 0, hit: 0 };
  events.forEach(e => {
    const k = keyOf(e); (ex[k] = ex[k] || { n: 0, hit: 0 }); ex[k].n++; ex[k].hit += e.hit;
    const s = key0(e); (c0[s] = c0[s] || { n: 0, hit: 0 }); c0[s].n++; c0[s].hit += e.hit;
    all.n++; all.hit += e.hit;
  });
  const p = o => (o.hit + 1) / (o.n + 2);
  const global = p(all);
  const predict = e => {
    const x = ex[keyOf(e)];
    if (x && x.n >= 20) return { p: p(x), n: x.n, hit: x.hit, key: keyOf(e), level: "exact" };
    const y = c0[key0(e)];
    if (y && y.n >= 20) return { p: p(y), n: y.n, hit: y.hit, key: key0(e), level: "streak" };
    return { p: global, n: all.n, hit: all.hit, key: "global", level: "global" };
  };
  const table = Object.keys(ex).map(k => ({ key: k, n: ex[k].n, hit: ex[k].hit, p: p(ex[k]), ci: A.wilson(ex[k].hit, ex[k].n), level: "exact" }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  return { ex, c0, all, global, predict, table };
}
function evalProb(hist, opts) {
  const days = hist.days || [];
  const cut = Math.max(0, days.length - (opts.holdout || HOLDOUT));
  const train = [], hold = [];
  for (let i = 0; i < days.length - 1; i++) {
    const ev = days[i].events || [], nxt = new Set((days[i + 1].events || []).map(x => x.code));
    ev.forEach(e => {
      if ((e.streak || 0) < 1) return;
      const item = { day: days[i].day, code: e.code, streak: e.streak, oneWord: !!e.oneWord, hit: nxt.has(e.code) ? 1 : 0 };
      (i < cut ? train : hold).push(item);
    });
  }
  const F = fit(train), global = F.global;
  const preds = hold.map(e => F.predict(e));
  const brier = mean(preds.map((q, i) => (q.p - hold[i].hit) ** 2));
  const base = mean(hold.map(e => (global - e.hit) ** 2));
  const imp = base ? (base - brier) / base : null;
  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  preds.forEach((q, i) => { const b = Math.min(9, Math.max(0, Math.floor(q.p * 10))); bins[b].n++; bins[b].p += q.p; bins[b].y += hold[i].hit; });
  const ece = hold.length ? bins.reduce((s, b) => s + (b.n ? Math.abs(b.p / b.n - b.y / b.n) * b.n / hold.length : 0), 0) : null;
  const h = Math.floor(hold.length / 2);
  const hb = arr => {
    if (!arr.length) return null;
    const b = mean(arr.map(e => (global - e.hit) ** 2)), m = mean(arr.map(e => (F.predict(e).p - e.hit) ** 2));
    return b ? (b - m) / b : null;
  };
  const h1 = hb(hold.slice(0, h)), h2 = hb(hold.slice(h));
  const ok = hold.length >= 500 && imp != null && imp >= 0.05 && ece != null && ece <= 0.05 && h1 != null && h1 > 0 && h2 != null && h2 > 0;
  return { schema: SCHEMA, asOf: new Date().toISOString(), from: hist.from, to: hist.to,
    data: { days: days.length, events: hist.events, failPct: hist.failPct, listed: hist.listed, ok: hist.ok },
    n: { train: train.length, hold: hold.length }, brier: brier, baseBrier: base, improvement: imp, ece: ece,
    halves: [h1, h2], status: hold.length < 100 ? "insufficient" : (ok ? "passed" : "failed"),
    failed: [hold.length < 500 ? "hold n<500" : null, (imp == null || imp < 0.05) ? "Brier 改善<5%" : null,
      (ece == null || ece > 0.05) ? "ECE>5pp" : null, (h1 == null || h1 <= 0 || h2 == null || h2 <= 0) ? "两半不同为正" : null].filter(Boolean),
    table: F.table, global: global };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--eval", "--apply", "--json", "--hist", "--holdout", "--help", "-h"];
  const USAGE = "用法：node tools/lhb_prob_study.js --eval [--apply] [--json] [--hist=...] [--holdout=100]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const hist = readJson(CF.value(argv, "--hist", HIST), null);
  if (!hist || !hist.days || !hist.days.length) { console.error("✗ 读不到 market_hist"); process.exit(2); }
  const r = evalProb(hist, { holdout: parseInt(CF.value(argv, "--holdout", "100"), 10) || HOLDOUT });
  if (CF.has(argv, "--apply")) writeJson(OUT, r);
  if (CF.has(argv, "--json")) console.log(JSON.stringify(r, null, 1));
  else {
    console.log("=== H7b 简单校准概率（" + r.from + " ~ " + r.to + "）===");
    console.log(r.status + " · train " + r.n.train + " / hold " + r.n.hold + " · Brier " + r.brier.toFixed(4) + " vs " + r.baseBrier.toFixed(4) + "（改善 " + (r.improvement * 100).toFixed(1) + "%）· ECE " + (r.ece * 100).toFixed(1) + "pp · 两半 " + r.halves.map(x => x == null ? "—" : (x * 100).toFixed(1) + "%").join("/") + (r.failed.length ? " · 未过 " + r.failed.join(",") : ""));
    r.table.slice(0, 8).forEach(x => console.log("  " + x.key + " · n=" + x.n + " · " + (x.p * 100).toFixed(1) + "%"));
  }
}
module.exports = { evalProb: evalProb, fit: fit, keyOf: keyOf };
