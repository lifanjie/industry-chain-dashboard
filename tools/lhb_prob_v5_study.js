#!/usr/bin/env node
/* =============================================================================
 * lhb_prob_v5_study.js — base(12 列) vs v5(封单比分桶 + 一字交互)（2026-11-08）
 *
 * 预注册：docs/lhb_prob_v5_prereg.md（先写后跑）。输出 data/lhb/prob_v5_eval.json（--apply 才写）。
 * 用法：node tools/lhb_prob_v5_study.js --eval [--json] [--apply]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const H = require("../src/server/lhb_history.js");
const P = require("../src/server/lhb_prob_model.js");
const EV = require("../src/server/lhb_events.js");
const CF = require("../src/shared/cli_flags.js");

const OUT = path.join(DATA, "lhb", "prob_v5_eval.json");
const USAGE = "用法：node tools/lhb_prob_v5_study.js --eval [--json] [--apply]";
const f4 = v => v == null ? "—" : (+v).toFixed(4);
const pct = v => v == null ? "—" : (v * 100).toFixed(2) + "%";
const pp = v => v == null ? "—" : (v >= 0 ? "+" : "") + (v * 100).toFixed(2) + "pp";

function buckets() {
  return [
    ["一字|1-3%", e => e.oneWord && e.ratio != null && e.ratio >= 0.01 && e.ratio < 0.03],
    ["非一字|3-6%", e => !e.oneWord && e.ratio != null && e.ratio >= 0.03 && e.ratio < 0.06]
  ];
}
function groupStats(model, events, f) {
  const v = events.filter(f);
  if (!v.length) return { n: 0 };
  let p = 0, h = 0;
  v.forEach(e => { const pr = P.predictOne(model, e); p += pr && pr.p != null ? pr.p : 0.5; h += e.hit; });
  return { n: v.length, meanP: p / v.length, rate: h / v.length, bias: p / v.length - h / v.length };
}

function run(days, holdout) {
  const ev = EV.buildEvents(days);
  const dayList = Array.from(new Set(ev.map(e => e.day))).sort();
  const cut = dayList[dayList.length - holdout];
  const tr = ev.filter(e => e.day < cut), ho = ev.filter(e => e.day >= cut);
  const base = (tr.reduce((s, e) => s + e.hit, 0) + 1) / (tr.length + 2);
  const out = { ok: true, from: dayList[0], to: dayList[dayList.length - 1], cut: cut,
    n: { train: tr.length, hold: ho.length }, arms: {} };
  [["base", P.FEATS], ["v5", P.FEATS_V5]].forEach(([id, feats]) => {
    const lam = P.pickLambda(tr, feats);
    const m = P.fitLogit(tr, { l2: lam, feats: feats });
    if (!m) { out.arms[id] = { status: "failed" }; return; }
    const r = P.evaluate(m, ho, base);
    out.arms[id] = { feats: feats.length, lambda: lam, brier: r.brier, improvement: r.improvement, ece: r.ece, halves: r.halves,
      groups: buckets().reduce((o, [k, f]) => { o[k] = groupStats(m, ho, f); return o; }, {}) };
  });
  const b = out.arms.base, v = out.arms.v5;
  const gs = Object.keys(v.groups).map(k => [k, v.groups[k]]);
  const worst = Math.max(...gs.map(([, g]) => Math.abs(g.bias || 0)));
  const ok = worst <= 0.05 && v.brier <= 1.0 * b.brier && v.ece <= 0.03 && v.halves[0] > 0 && v.halves[1] > 0;
  out.checks = [
    { id: "buckets", pass: worst <= 0.05, why: gs.map(([k, g]) => k + " " + pp(g.bias) + "(n=" + g.n + ")").join(" · ") + "（需 |·|≤5pp）" },
    { id: "brier", pass: v.brier <= 1.0 * b.brier, why: f4(v.brier) + " vs base " + f4(b.brier) + "（需 ≤1.00×）" },
    { id: "ece", pass: v.ece <= 0.03, why: pct(v.ece) },
    { id: "halves", pass: v.halves[0] > 0 && v.halves[1] > 0, why: v.halves.map(pct).join(" / ") }
  ];
  out.decision = { land: ok, feats: ok ? P.FEATS_V5 : P.FEATS };
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const g = CF.apply(argv, ["--eval", "--json", "--apply", "--holdout", "--help", "-h"], USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--help") || CF.has(argv, "-h")) { console.log(USAGE); process.exit(0); }
  const holdout = parseInt(CF.value(argv, "--holdout", "60"), 10) || 60;
  const r = run(H.list(), holdout);
  if (CF.has(argv, "--json")) console.log(JSON.stringify(r, null, 1));
  else {
    console.log("=== base vs v5（" + r.from + " ~ " + r.to + "，cut=" + r.cut + "）===");
    ["base", "v5"].forEach(k => {
      const a = r.arms[k];
      if (a.status) return;
      console.log("  " + k.padEnd(4) + " " + String(a.feats).padStart(2) + " 列 · Brier " + f4(a.brier) + " · 改善 " + pct(a.improvement) +
        " · ECE " + pct(a.ece) + " · 两半 " + a.halves.map(pct).join("/"));
      Object.keys(a.groups).forEach(gk => { const x = a.groups[gk]; if (x.n) console.log("       " + gk.padEnd(12) + " n=" + x.n + " 预测 " + pct(x.meanP) + " / 实际 " + pct(x.rate) + " 差 " + pp(x.bias)); });
    });
    console.log("\n判据：");
    r.checks.forEach(x => console.log("  " + (x.pass ? "✓" : "✗") + " " + x.id + " — " + x.why));
    console.log("  ⇒ " + (r.decision.land ? "落地 v5（" + r.decision.feats.length + " 列）" : "不落地（保留 12 列）"));
  }
  if (CF.has(argv, "--apply")) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    const tmp = OUT + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(r, null, 1), "utf8");
    fs.renameSync(tmp, OUT);
    console.log("→ 已写 " + OUT);
  }
}

module.exports = { run: run };
