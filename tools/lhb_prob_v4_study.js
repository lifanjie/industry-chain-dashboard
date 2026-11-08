#!/usr/bin/env node
/* =============================================================================
 * lhb_prob_v4_study.js — 「一字×封单斜率 / 封板质量」三臂对比（2026-11-08）
 *
 * 预注册：docs/lhb_prob_v4_prereg.md（先写后跑）。基线 = 现行 v2（12 列）。
 * 输出：data/lhb/prob_v4_eval.json（不加 --apply 不写盘）
 *
 * 用法：node tools/lhb_prob_v4_study.js --eval [--json] [--apply]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const H = require("../src/server/lhb_history.js");
const P = require("../src/server/lhb_prob_model.js");
const EV = require("../src/server/lhb_events.js");
const CF = require("../src/shared/cli_flags.js");

const OUT = path.join(DATA, "lhb", "prob_v4_eval.json");
const USAGE = "用法：node tools/lhb_prob_v4_study.js --eval [--json] [--apply]";
const f4 = v => v == null ? "—" : (+v).toFixed(4);
const pct = v => v == null ? "—" : (v * 100).toFixed(2) + "%";
const pp = v => v == null ? "—" : (v >= 0 ? "+" : "") + (v * 100).toFixed(2) + "pp";

/** 某一子组的偏差（预测均值 − 实际命中率） */
function groupBias(model, events, filter) {
  const v = events.filter(filter);
  if (!v.length) return { n: 0, bias: null, meanP: null, rate: null };
  let p = 0, h = 0;
  v.forEach(e => { const pr = P.predictOne(model, e); p += (pr && pr.p != null ? pr.p : 0.5); h += e.hit; });
  return { n: v.length, meanP: p / v.length, rate: h / v.length, bias: p / v.length - h / v.length };
}

function run(days, holdout) {
  const ev = EV.buildEvents(days);
  const dayList = Array.from(new Set(ev.map(e => e.day))).sort();
  if (dayList.length < holdout + 30) return { ok: false, error: "天数不足" };
  const cut = dayList[dayList.length - holdout];
  const tr = ev.filter(e => e.day < cut), ho = ev.filter(e => e.day >= cut);
  const base = (tr.reduce((s, e) => s + e.hit, 0) + 1) / (tr.length + 2);
  const out = { ok: true, from: dayList[0], to: dayList[dayList.length - 1], cut: cut,
    n: { train: tr.length, hold: ho.length }, base: base, arms: {} };

  [["base", P.FEATS_V2], ["A", P.FEATS_V4A], ["B", P.FEATS_V4B], ["C", P.FEATS_V4C]].forEach(([id, feats]) => {
    const lam = P.pickLambda(tr, feats);
    const m = P.fitLogit(tr, { l2: lam, feats: feats });
    if (!m) { out.arms[id] = { status: "failed", why: "不收敛" }; return; }
    const r = P.evaluate(m, ho, base);
    const ow = e => e.oneWord;
    const o = { feats: feats.length, lambda: lam, brier: r.brier, improvement: r.improvement, ece: r.ece, halves: r.halves,
      biasOneWord: groupBias(m, ho, ow),
      biasOneWordThin: groupBias(m, ho, e => e.oneWord && e.ratio != null && e.ratio >= 0.01 && e.ratio < 0.03),
      w: {} };
    feats.forEach((k, i) => { if (k === "owlseal" || k === "quality") o.w[k] = m.w[i]; });
    out.arms[id] = o;
  });

  const b = out.arms.base, A = out.arms.A, B = out.arms.B;
  const okA = A && isFinite(A.biasOneWordThin.bias) && Math.abs(A.biasOneWordThin.bias) <= 0.03 &&
    Math.abs(A.biasOneWord.bias) <= 0.03 && A.brier <= 1.01 * b.brier && A.ece <= 0.03 && A.halves[0] > 0 && A.halves[1] > 0;
  const okB = B && B.brier <= 0.98 * b.brier && B.ece <= 0.03 && B.halves[0] > 0 && B.halves[1] > 0;
  out.checks = [
    { id: "A", pass: !!okA, why: "thin-bias " + pp(A && A.biasOneWordThin.bias) + "（需 |·|≤3pp）· 整体一字 " + pp(A && A.biasOneWord.bias) + " · Brier " + f4(A && A.brier) + " vs " + f4(b.brier) },
    { id: "B", pass: !!okB, why: "Brier " + f4(B && B.brier) + " vs base " + f4(b.brier) + "（需 ≤0.98×）· ECE " + pct(B && B.ece) }
  ];
  const C = out.arms.C;
  const okC = okA && okB && C && C.brier <= 0.99 * Math.min(A.brier, B.brier);
  out.checks.push({ id: "C", pass: !!okC, why: "仅当 A、B 都过；Brier " + f4(C && C.brier) + " vs min(A,B) " + f4(Math.min(A.brier, B.brier)) });
  out.decision = { land: okC ? "C" : (okA ? "A" : (okB ? "B" : "none")),
    feats: okC ? P.FEATS_V4C : (okA ? P.FEATS_V4A : (okB ? P.FEATS_V4B : P.FEATS_V2)) };
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const g = CF.apply(argv, ["--eval", "--json", "--apply", "--holdout", "--help", "-h"], USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--help") || CF.has(argv, "-h")) { console.log(USAGE); process.exit(0); }
  const holdout = parseInt(CF.value(argv, "--holdout", "60"), 10) || 60;
  const r = run(H.list(), holdout);
  if (!r.ok) { console.error("✗ " + r.error); process.exit(2); }
  if (CF.has(argv, "--json")) console.log(JSON.stringify(r, null, 1));
  else {
    console.log("=== v4 三臂（" + r.from + " ~ " + r.to + "，cut=" + r.cut + "）===");
    console.log("train " + r.n.train + " / hold " + r.n.hold + " · 基线 " + pct(r.base));
    Object.keys(r.arms).forEach(k => {
      const a = r.arms[k];
      if (a.status) return console.log("  " + k + " ✗ " + a.why);
      console.log("  " + k.padEnd(4) + " " + String(a.feats).padStart(2) + " 列 · Brier " + f4(a.brier) + " · 改善 " + pct(a.improvement) +
        " · ECE " + pct(a.ece) + " · 两半 " + a.halves.map(pct).join("/") +
        " · 一字整体 " + pp(a.biasOneWord.bias) + " · 一字薄封 " + pp(a.biasOneWordThin.bias) + " (n=" + a.biasOneWordThin.n + ")");
    });
    console.log("\n判据（预注册）：");
    r.checks.forEach(x => console.log("  " + (x.pass ? "✓" : "✗") + " " + x.id + " — " + x.why));
    console.log("  ⇒ 落地：" + (r.decision.land === "none" ? "不加（保留 v2 12 列）" : r.decision.land + "（" + r.decision.feats.length + " 列）"));
  }
  if (CF.has(argv, "--apply")) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    const tmp = OUT + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(r, null, 1), "utf8");
    fs.renameSync(tmp, OUT);
    console.log("→ 已写 " + OUT);
  }
}

module.exports = { run: run, groupBias: groupBias };
