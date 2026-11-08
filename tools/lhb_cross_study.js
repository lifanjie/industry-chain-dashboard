#!/usr/bin/env node
/* =============================================================================
 * lhb_cross_study.js — H10：龙虎榜 × 涨停板关联（2026-11-08 新增）
 *
 * 预注册：docs/lhb_cross_prereg.md（**先写后跑**；判据不回改）。
 * 样本：data/lhb/market_hist.json（bar 重建涨停事件）∩ data/lhb/lhb_hist/（东财逐日龙虎榜）。
 * 目标：次日仍在涨停池。切分：前 276 天 train / 最后 100 天 hold。
 *
 * 输出：data/lhb/cross_eval.json（`--apply` 才写）；stdout / `--json` 给读数。
 * 纪律：
 *   · 只读历史、不联网；不改 lhb_hist / market_hist；不改 12 列 probV2。
 *   · H10-A 只报「机构买 vs 无榜」的分层差；H10-B 只报「含龙虎榜 vs 不含」的 Brier/ECE。
 *   · 未过线 ⇒ status=failed/insufficient，页面只能显示「未验证」，不许写成次日概率。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const A = require("../src/server/lhb_analysis.js");
const LH = require("./lhb_lhb_study.js");
const CF = require("../src/shared/cli_flags.js");

const MARKET = path.join(DATA, "lhb", "market_hist.json");
const LHB_DIR = path.join(DATA, "lhb", "lhb_hist");
const OUT = path.join(DATA, "lhb", "cross_eval.json");
const HOLDOUT = 100;
const SCHEMA = 1;

const readJson = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } };
const writeJson = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); const t = p + "." + process.pid + ".tmp"; fs.writeFileSync(t, JSON.stringify(o), "utf8"); fs.renameSync(t, p); };
const mean = a => (a && a.length) ? a.reduce((s, x) => s + x, 0) / a.length : null;
const sd = a => { if (!a || a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const num = v => (v != null && isFinite(v) ? +v : null);
const sBucket = s => (s >= 5 ? ">=5" : String(s || 1));
const bucketOf = e => sBucket(e.streak) + "|" + (e.oneWord ? "Y" : "N");

function loadLhb() {
  const out = {};
  let ns = [];
  try { ns = fs.readdirSync(LHB_DIR).filter(n => /^\d{8}\.json$/.test(n)); } catch (e) { return out; }
  ns.forEach(n => {
    const j = readJson(path.join(LHB_DIR, n), null);
    if (!j || !Array.isArray(j.rows)) return;
    const m = {};
    j.rows.forEach(r => { if (r && r.code) m[r.code] = r; });
    if (Object.keys(m).length) out[j.day] = m;
  });
  return out;
}

/** 事件表：每个（涨停日, 代码）一行；lhb 四分组 + 次日 hit */
function collect(market, lhb) {
  const days = (market && market.days) || [];
  const out = [];
  for (let i = 0; i < days.length - 1; i++) {
    const d = days[i], nxt = new Set(((days[i + 1] && days[i + 1].events) || []).map(x => x.code));
    const lm = lhb[d.day];
    if (!lm) continue;                         /* 只取龙虎榜有存档的交易日 */
    /* ★ 2026-11-08 实测：lhb_hist 从 2025-03 起 orgNet 全为 0（机构明细没抓到）⇒
     *   只取「机构字段非零」的天，否则 hold 的机构买 n=0、无法判。判据不变，只是排除无效样本。 */
    const hasOrg = Object.keys(lm).some(c => { const r = lm[c]; return r && r.orgNet != null && +r.orgNet !== 0; });
    if (!hasOrg) continue;
    (d.events || []).forEach(e => {
      if (!e || (e.streak || 0) < 1) return;
      const l = lm[e.code];
      const group = !l ? "无榜" : (l.orgNet == null ? "无机构" : (l.orgNet > 0 ? "机构买" : "机构非买"));
      out.push({ day: d.day, code: e.code, name: e.name, streak: +e.streak || 1, oneWord: !!e.oneWord,
        amount: num(e.amount), orgNet: l && l.orgNet != null ? +l.orgNet : null,
        net: l && l.net != null ? +l.net : null, lhb: group, hit: nxt.has(e.code) ? 1 : 0 });
    });
  }
  return out;
}

/** 留出段：每个 lhb 分组的 n / hit / rate / Wilson 90% CI */
function groupStats(rows) {
  const out = {};
  ["无榜", "机构买", "机构非买", "无机构"].forEach(k => {
    const a = rows.filter(e => e.lhb === k), n = a.length, hit = a.reduce((s, e) => s + e.hit, 0);
    out[k] = { n: n, hit: hit, rate: n ? hit / n : null, ci: n ? A.wilson(hit, n) : null };
  });
  return out;
}

/** streak×oneWord 分层加权差（两组都有的层才计入）；返回 diff / 层数 / 两组总数 */
function stratDiff(rows, g1, g0) {
  const layers = {};
  let n1 = 0, n0 = 0;
  rows.forEach(e => {
    if (e.lhb !== g1 && e.lhb !== g0) return;
    const k = bucketOf(e), L = layers[k] = layers[k] || { n1: 0, h1: 0, n0: 0, h0: 0 };
    if (e.lhb === g1) { L.n1++; L.h1 += e.hit; n1++; } else { L.n0++; L.h0 += e.hit; n0++; }
  });
  let w = 0, d = 0, used = 0;
  Object.keys(layers).forEach(k => {
    const L = layers[k];
    if (!L.n1 || !L.n0) return;
    const ww = L.n1 + L.n0;
    d += ww * (L.h1 / L.n1 - L.h0 / L.n0); w += ww; used++;
  });
  return { diff: w ? d / w : null, layers: used, n1: n1, n0: n0 };
}

/** 每 5 天取 1 天的分层差，做非重叠 t（n<3 返回 null） */
function nonOverlapT(rows) {
  const byDay = {};
  rows.forEach(e => { (byDay[e.day] = byDay[e.day] || []).push(e); });
  const days = Object.keys(byDay).sort();
  const diffs = [];
  days.forEach((d, i) => {
    if (i % 5 !== 0) return;
    const x = stratDiff(byDay[d], "机构买", "无榜");
    if (x.diff != null) diffs.push(x.diff);
  });
  const n = diffs.length;
  if (n < 3) return { n: n, mean: mean(diffs), t: null };
  const m = mean(diffs), s = sd(diffs);
  return { n: n, mean: m, t: s > 0 ? m / (s / Math.sqrt(n)) : null };
}

function eceOf(preds, events) {
  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  for (let i = 0; i < preds.length; i++) {
    const b = Math.min(9, Math.max(0, Math.floor(preds[i] * 10)));
    bins[b].n++; bins[b].p += preds[i]; bins[b].y += events[i].hit;
  }
  return bins.reduce((s, b) => s + (b.n ? Math.abs(b.p / b.n - b.y / b.n) * b.n / preds.length : 0), 0);
}

/** H10 评估（纯函数；events 来自 collect） */
function evalCross(events, opts) {
  const holdout = (opts && opts.holdout) || HOLDOUT;
  const list = (events || []).slice().sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const days = Array.from(new Set(list.map(e => e.day)));
  const cut = Math.max(0, days.length - holdout);
  const trainSet = new Set(days.slice(0, cut));
  const train = list.filter(e => trainSet.has(e.day));
  const hold = list.filter(e => !trainSet.has(e.day));
  const all = groupStats(list), holdGroups = groupStats(hold);
  const diff = stratDiff(hold, "机构买", "无榜");
  const half = Math.floor(hold.length / 2);
  const h1 = stratDiff(hold.slice(0, half), "机构买", "无榜");
  const h2 = stratDiff(hold.slice(half), "机构买", "无榜");
  const t = nonOverlapT(hold);
  const coverage = list.length ? list.filter(e => e.lhb !== "无榜").length / list.length : null;

  /* H10-B：4 分组表 vs 不含龙虎榜（streak×oneWord），同一 fit 实现（lhb_lhb_study.fit） */
  const train4 = train.map(e => ({ streak: e.streak, oneWord: e.oneWord, lhb: e.lhb, hit: e.hit }));
  const train3 = train.map(e => ({ streak: e.streak, oneWord: e.oneWord, lhb: "-", hit: e.hit }));
  const f4 = LH.fit(train4), f3 = LH.fit(train3);
  const hp = hold.map(e => ({ streak: e.streak, oneWord: e.oneWord, lhb: e.lhb, hit: e.hit }));
  const p4 = hp.map(e => f4.predict(e).p), p3 = hp.map(e => f3.predict(e).p);
  const b4 = hp.length ? mean(hp.map((e, i) => (p4[i] - e.hit) ** 2)) : null;
  const b3 = hp.length ? mean(hp.map((e, i) => (p3[i] - e.hit) ** 2)) : null;
  const imp = (b3 && b4 != null) ? (b3 - b4) / b3 : null;
  const ece = hp.length ? eceOf(p4, hp) : null;
  const hb = arr => {
    if (!arr.length) return null;
    const x4 = arr.map(e => f4.predict(e).p), x3 = arr.map(e => f3.predict(e).p);
    const q4 = mean(arr.map((e, i) => (x4[i] - e.hit) ** 2)), q3 = mean(arr.map((e, i) => (x3[i] - e.hit) ** 2));
    return q3 ? (q3 - q4) / q3 : null;
  };
  const ph1 = hb(hp.slice(0, half)), ph2 = hb(hp.slice(half));

  const A = {
    n1: diff.n1, n0: diff.n0, diff: diff.diff, layers: diff.layers,
    halves: [h1.diff, h2.diff], t: t.t, tDays: t.n, coverage: coverage,
    ok: diff.n1 >= 50 && diff.n0 >= 50 && diff.diff != null && diff.diff >= 0.05 &&
      h1.diff != null && h1.diff > 0 && h2.diff != null && h2.diff > 0 && t.t != null && Math.abs(t.t) >= 2
  };
  const B = {
    n: hp.length, brier4: b4, brier3: b3, improvement: imp, ece: ece, halves: [ph1, ph2],
    ok: hp.length >= 500 && imp != null && imp >= 0.02 && ece != null && ece <= 0.05 &&
      ph1 != null && ph1 > 0 && ph2 != null && ph2 > 0
  };
  const insufficient = hp.length < 500 || diff.n1 < 50 || diff.n0 < 50;
  const failed = [];
  if (diff.n1 < 50) failed.push("机构买 n<50");
  if (diff.n0 < 50) failed.push("无榜 n<50");
  if (diff.diff == null || diff.diff < 0.05) failed.push("分层差<5pp");
  if (!(h1.diff > 0 && h2.diff > 0)) failed.push("两半不同为正");
  if (t.t == null || Math.abs(t.t) < 2) failed.push("非重叠|t|<2");
  if (hp.length < 500) failed.push("hold n<500");
  if (imp == null || imp < 0.02) failed.push("Brier 改善<2%");
  if (ece == null || ece > 0.05) failed.push("ECE>5pp");
  if (!(ph1 > 0 && ph2 > 0)) failed.push("概率两半不同为正");
  const status = insufficient ? "insufficient" : (A.ok && B.ok ? "passed" : "failed");

  return {
    schema: SCHEMA, asOf: new Date().toISOString(),
    window: { from: days[0] || null, to: days[days.length - 1] || null, days: days.length, holdout: holdout },
    data: { events: list.length, train: train.length, hold: hold.length, lhbDays: new Set(list.map(e => e.day)).size,
      orgDays: new Set(list.filter(e => e.orgNet != null && e.orgNet !== 0).map(e => e.day)).size,
      coverage: coverage, orgBuyN: diff.n1, noLhbN: diff.n0 },
    groups: { all: all, hold: holdGroups },
    diff: { label: "机构买 vs 无榜（streak×oneWord 分层加权）", n1: diff.n1, n0: diff.n0, layers: diff.layers,
      diff: diff.diff, halves: [h1.diff, h2.diff], tNonOverlap: t.t, tDays: t.n, coverage: coverage },
    prob: { label: "streak×oneWord×lhb4 vs streak×oneWord", n: hp.length, brier4: b4, brier3: b3,
      improvement: imp, ece: ece, halves: [ph1, ph2] },
    criteria: { A: A, B: B }, status: status, failed: failed
  };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--eval", "--json", "--apply", "--holdout", "--help", "-h"];
  const USAGE = "用法：node tools/lhb_cross_study.js --eval [--json] [--apply] [--holdout=100]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--help") || CF.has(argv, "-h")) { console.log(USAGE); process.exit(0); }
  const market = readJson(MARKET, null);
  if (!market || !market.days || !market.days.length) { console.error("✗ 读不到 market_hist：" + MARKET); process.exit(2); }
  const lhb = loadLhb();
  const events = collect(market, lhb);
  if (!events.length) { console.error("✗ 事件为空（market_hist 与 lhb_hist 无交集？）"); process.exit(2); }
  const holdout = parseInt(CF.value(argv, "--holdout", String(HOLDOUT)), 10) || HOLDOUT;
  const r = evalCross(events, { holdout: holdout });
  if (CF.has(argv, "--apply")) writeJson(OUT, r);
  if (CF.has(argv, "--json")) console.log(JSON.stringify(r, null, 1));
  else {
    const pct = v => (v == null ? "—" : (v * 100).toFixed(1) + "%");
    const pp = v => (v == null ? "—" : (v * 100).toFixed(1) + "pp");
    console.log("=== H10 龙虎榜 × 涨停板（" + r.window.from + " ~ " + r.window.to + " · " + r.window.days + " 天）===");
    console.log("事件 " + r.data.events + "（train " + r.data.train + " / hold " + r.data.hold + "）· LHB 覆盖 " + pct(r.data.coverage) +
      " · 机构买 n=" + r.diff.n1 + " / 无榜 n=" + r.diff.n0);
    console.log("A 分层差（机构买 vs 无榜）：" + pp(r.diff.diff) + " · 层 " + r.diff.layers +
      " · 两半 " + r.diff.halves.map(pp).join("/") + " · 非重叠 t=" + (r.diff.tNonOverlap == null ? "—" : r.diff.tNonOverlap.toFixed(2)) +
      "（" + r.diff.tDays + " 天）· " + (r.criteria.A.ok ? "过" : "不过"));
    console.log("B 概率（含龙虎榜 vs 不含）：Brier " + (r.prob.brier4 == null ? "—" : r.prob.brier4.toFixed(4)) +
      " vs " + (r.prob.brier3 == null ? "—" : r.prob.brier3.toFixed(4)) + "（改善 " + pct(r.prob.improvement) + "）· ECE " + pp(r.prob.ece) +
      " · 两半 " + r.prob.halves.map(pp).join("/") + " · " + (r.criteria.B.ok ? "过" : "不过"));
    console.log("⇒ " + r.status + (r.failed.length ? " · 未过：" + r.failed.join("、") : ""));
  }
}

module.exports = { evalCross: evalCross, collect: collect, loadLhb: loadLhb };
