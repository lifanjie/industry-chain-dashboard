#!/usr/bin/env node
/* =============================================================================
 * lhb_prob_v3_study.js — 「v2(12列) vs v3(+主力净流入)」同一留出对比（2026-11-08）
 *
 * 预注册：docs/lhb_prob_v3_prereg.md（先写后跑；判据在那张表里）。
 * 输入：data/lhb/hist/*.json + data/lhb/flow_hist/*.json（tools/backfill_lhb_mainflow_ft.js 生成）
 * 输出：data/lhb/prob_v3_eval.json（不加 --apply 不写盘）
 *
 * 用法：
 *   node tools/lhb_prob_v3_study.js --eval [--json] [--apply] [--from=2026-01-05]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const H = require("../src/server/lhb_history.js");
const P = require("../src/server/lhb_prob_model.js");
const EV = require("../src/server/lhb_events.js");
const CF = require("../src/shared/cli_flags.js");

const OUT = path.join(DATA, "lhb", "prob_v3_eval.json");
const USAGE = "用法：node tools/lhb_prob_v3_study.js --eval [--json] [--apply] [--from=YYYY-MM-DD] [--holdout=60]";
const f4 = v => v == null ? "—" : (+v).toFixed(4);
const pct = v => v == null ? "—" : (v * 100).toFixed(2) + "%";

function run(days, from, holdout) {
  const sub = days.filter(d => d.day >= from);
  const ev = EV.buildEvents(sub);
  const dayList = Array.from(new Set(ev.map(e => e.day))).sort();
  if (dayList.length < holdout + 30) return { ok: false, error: "天数不足（" + dayList.length + "）" };
  const cut = dayList[dayList.length - holdout];
  const train = ev.filter(e => e.day < cut), hold = ev.filter(e => e.day >= cut);
  const cover = ev.length ? ev.filter(e => e.flow != null).length / ev.length : 0;
  const base = (train.reduce((s, e) => s + e.hit, 0) + 1) / (train.length + 2);
  const out = { ok: true, from: dayList[0], to: dayList[dayList.length - 1], cut: cut,
    days: dayList.length, n: { train: train.length, hold: hold.length }, flowCover: cover, base: base, cands: {} };

  [["v2", P.FEATS_V2], ["v3", P.FEATS_V3]].forEach(([id, feats]) => {
    const lam = P.pickLambda(train, feats);
    const m = P.fitLogit(train, { l2: lam, feats: feats });
    if (!m) { out.cands[id] = { status: "failed", failed: ["不收敛"] }; return; }
    const r = P.evaluate(m, hold, base);
    const o = { label: id === "v2" ? "12 列（现行）" : "13 列（+主力净流入）", feats: feats.length, lambda: lam,
      brier: r.brier, baseBrier: r.baseBrier, improvement: r.improvement, ece: r.ece, halves: r.halves };
    if (id === "v3") {
      const i = feats.indexOf("lflow");
      o.wFlow = m.w[i];
      /* 3 折 walk-forward：lflow 系数方向稳定吗 */
      const signs = [];
      for (let k = 1; k <= 3; k++) {
        const c2 = dayList[Math.floor(dayList.length * k / 4)];
        const tr2 = ev.filter(e => e.day < c2);
        if (tr2.length < 500) continue;
        const m2 = P.fitLogit(tr2, { l2: lam, feats: feats });
        if (m2) signs.push(m2.w[i]);
      }
      o.walk = signs;
    }
    out.cands[id] = o;
  });

  const v2 = out.cands.v2, v3 = out.cands.v3;
  const okCover = cover >= 0.9;
  const signs = (v3 && v3.walk) || [];
  const sameSign = signs.length >= 2 && signs.every(x => (x > 0) === (signs[0] > 0));
  const pass = !!(v2 && v3 && v2.brier && v3.brier && okCover &&
    v3.brier <= 0.98 * v2.brier && v3.ece <= 0.03 &&
    v3.halves[0] > 0 && v3.halves[1] > 0 && sameSign);
  out.checks = [
    { id: "cover", pass: okCover, why: "lflow 覆盖 " + pct(cover) + "（需 ≥90%）" },
    { id: "brier", pass: !!(v2 && v3 && v3.brier <= 0.98 * v2.brier), why: f4(v3 && v3.brier) + " vs v2 " + f4(v2 && v2.brier) + "（需 ≤0.98×）" },
    { id: "ece", pass: !!(v3 && v3.ece <= 0.03), why: pct(v3 && v3.ece) + "（需 ≤3pp）" },
    { id: "halves", pass: !!(v3 && v3.halves[0] > 0 && v3.halves[1] > 0), why: v3 ? v3.halves.map(pct).join(" / ") : "—" },
    { id: "walk", pass: sameSign, why: "lflow 3 折 " + signs.map(x => x.toFixed(3)).join(" / ") + "（需同号）" }
  ];
  out.decision = { keepFlow: pass, kind: pass ? "v3" : "v2" };
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const g = CF.apply(argv, ["--eval", "--json", "--apply", "--from", "--holdout", "--help", "-h"], USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--help") || CF.has(argv, "-h")) { console.log(USAGE); process.exit(0); }
  const days = H.list();
  const from = CF.value(argv, "--from", "2026-01-05");
  const holdout = parseInt(CF.value(argv, "--holdout", "60"), 10) || 60;
  const r = run(days, from, holdout);
  if (!r.ok) { console.error("✗ " + r.error); process.exit(2); }
  if (CF.has(argv, "--json")) console.log(JSON.stringify(r, null, 1));
  else {
    console.log("=== v2 vs v3（窗口 " + r.from + " ~ " + r.to + "，cut=" + r.cut + "）===");
    console.log("事件 train " + r.n.train + " / hold " + r.n.hold + " · lflow 覆盖 " + pct(r.flowCover) + " · 基线 " + pct(r.base));
    Object.keys(r.cands).forEach(k => {
      const c = r.cands[k];
      if (c.status === "failed") return console.log("  " + k + " ✗ " + c.failed.join(","));
      console.log("  " + k + " " + String(c.label).padEnd(20) + " Brier " + f4(c.brier) + " · 改善 " + pct(c.improvement) +
        " · ECE " + pct(c.ece) + " · 两半 " + c.halves.map(pct).join(" / ") + (c.wFlow != null ? " · w[lflow] " + c.wFlow.toFixed(4) : ""));
    });
    console.log("\n判据（预注册）：");
    r.checks.forEach(x => console.log("  " + (x.pass ? "✓" : "✗") + " " + x.id + " — " + x.why));
    console.log("  ⇒ " + (r.decision.keepFlow ? "加这一列（v3）" : "不加这一列（保留 v2 12 列）"));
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
