#!/usr/bin/env node
/* =============================================================================
 * lhb_theme_study.js — 题材持续性 / 主线健康度研究（2026-11-08 新增；**只读 hist 本地档**）
 *
 * 背景：P5.2 —— 对 H1/H8 题材龙头 failed 的补救：不比「单日龙头 vs 单日非龙头」，
 *       改比「主线题材（连续 ≥2 日有 2+ 板梯队）成员 vs 单日爆发题材成员」的次日涨停率。
 * 预注册：docs/lhb_regime_prereg.md §三（先写后跑）。
 * 题材口径复用 lhb_analysis.tagsOfRow（名称梗算题材、通用事件标签剔除）。
 *
 * 用法：
 *   node tools/lhb_theme_study.js --eval --json   # 读 hist → theme_eval.json
 *   node tools/lhb_theme_study.js --help
 * ==========================================================================*/
"use strict";
const path = require("path");
const fs = require("fs");
const { DATA } = require("../data_root.js");
const CF = require("../src/shared/cli_flags.js");
const A = require("../src/server/lhb_analysis.js");

const HIST_DIR = path.join(DATA, "lhb", "hist");
const EVAL = path.join(DATA, "lhb", "theme_eval.json");
const SCHEMA = 1;

function loadHist() {
  const files = fs.readdirSync(HIST_DIR).filter(f => /^\d{8}\.json$/.test(f)).sort();
  const days = files.map(f => {
    const j = JSON.parse(fs.readFileSync(path.join(HIST_DIR, f), "utf8"));
    const day = f.slice(0, 4) + "-" + f.slice(4, 6) + "-" + f.slice(6, 8);
    const rows = (j.rows || []).filter(r => r && r.code && !A.isSt(r.name) && !A.isBse(r.code));
    const themes = {};
    rows.forEach(r => {
      const streak = r.streak != null ? +r.streak : 0;
      if (streak < 2) return;                       /* 龙头资格 = 2 板以上 */
      A.tagsOfRow(r).forEach(t => { (themes[t] = themes[t] || []).push(r.code); });
    });
    Object.keys(themes).forEach(t => { themes[t] = Array.from(new Set(themes[t])); });
    return { day: day, themes: themes, rowSet: new Set(rows.map(r => r.code)) };
  });
  return days;
}

function rate(arr) { return arr.length ? arr.reduce((s, e) => s + e, 0) / arr.length : null; }
function propZ(a, b) {
  const na = a.length, nb = b.length;
  if (!na || !nb) return null;
  const pa = rate(a), pb = rate(b);
  const p = (a.reduce((s, e) => s + e, 0) + b.reduce((s, e) => s + e, 0)) / (na + nb);
  const se = Math.sqrt(p * (1 - p) * (1 / na + 1 / nb));
  return se > 0 ? (pa - pb) / se : null;
}

function evalTheme(opts) {
  const o = opts || {}, holdout = o.holdoutDays || 120;
  const days = loadHist();
  const cut = Math.max(0, days.length - holdout);
  const nextSets = days.map(d => d.rowSet);
  const main = [], burst = [];
  for (let i = 1; i < days.length - 1; i++) {
    const d = days[i], prev = days[i - 1], ns = nextSets[i + 1];
    const allTags = new Set([...Object.keys(d.themes), ...Object.keys(prev.themes)]);
    allTags.forEach(t => {
      const cur = d.themes[t] || [];
      const prevN = (prev.themes[t] || []).length;
      if (cur.length < 2) return;
      const kind = prevN >= 2 ? "main" : "burst";
      cur.forEach(code => { (kind === "main" ? main : burst).push({ idx: i, hit: ns.has(code) ? 1 : 0 }); });
    });
  }
  const hm = main.filter(e => e.idx >= cut).map(e => e.hit);
  const hb = burst.filter(e => e.idx >= cut).map(e => e.hit);
  const nMain = hm.length, nBurst = hb.length;
  if (nMain < 100 || nBurst < 100) {
    const rm = rate(hm), rb = rate(hb);
    return { status: "insufficient", reason: "主线/单日爆发 样本 <100", nMain: nMain, nBurst: nBurst,
      rMain: rm, rBurst: rb, uplift: (rm != null && rb != null) ? rm - rb : null, z: propZ(hm, hb),
      totalDays: days.length, trainDays: cut, holdDays: days.length - cut };
  }
  const rMain = rate(hm), rBurst = rate(hb);
  const z = propZ(hm, hb);
  const half = a => { const m = Math.floor(a.length / 2); return [rate(a.slice(0, m)), rate(a.slice(m))]; };
  const mh = half(hm), bh = half(hb);
  const d1 = (mh[0] != null && bh[0] != null) ? mh[0] - bh[0] : null;
  const d2 = (mh[1] != null && bh[1] != null) ? mh[1] - bh[1] : null;
  const criteria = [
    { key: "主线 vs 单日爆发 |z| ≥ 2", ok: z != null && Math.abs(z) >= 2, v: z },
    { key: "两半同为正(main−burst)", ok: d1 != null && d2 != null && d1 > 0 && d2 > 0, v: [d1, d2] }
  ];
  const failed = criteria.filter(c => !c.ok).map(c => c.key);
  return { status: failed.length ? "failed" : "passed", nMain: nMain, nBurst: nBurst,
    rMain: rMain, rBurst: rBurst, uplift: rMain - rBurst, z: z,
    halfMain: mh, halfBurst: bh, diffHalves: [d1, d2], criteria: criteria, failed: failed,
    totalDays: days.length, trainDays: cut, holdDays: days.length - cut };
}

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + "." + process.pid + "." + Math.random().toString(16).slice(2, 8) + ".tmp";
  try { fs.writeFileSync(tmp, JSON.stringify(obj), "utf8"); fs.renameSync(tmp, p); }
  catch (e) { try { fs.unlinkSync(tmp); } catch (x) { } throw e; }
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--eval", "--apply", "--json", "--help", "-h", "--holdout"];
  const USAGE = "用法：node tools/lhb_theme_study.js [--eval] [--json] [--holdout=120]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const empty = CF.emptyValued(argv, ["--holdout"]);
  if (empty.length) { console.error("✗ 显式空值：" + empty.join("、") + "\n" + USAGE); process.exit(2); }
  const AS_JSON = CF.has(argv, "--json");
  const HOLDOUT = Math.max(1, parseInt(CF.value(argv, "--holdout", "120"), 10) || 120);

  try {
    if (CF.has(argv, "--eval")) {
      const r = evalTheme({ holdoutDays: HOLDOUT });
      const out = { schema: SCHEMA, asOf: new Date().toISOString(), holdout: HOLDOUT, p52: r };
      if (CF.has(argv, "--apply")) writeJson(EVAL, out);
      if (AS_JSON) {
        console.log(JSON.stringify(out, null, 1));
      } else {
        console.log("=== P5.2 题材持续性（" + (r.totalDays || "—") + " 天 hist，holdout " + HOLDOUT + " 天）===");
        console.log("hold 事件：主线 " + (r.nMain || 0) + " / 单日爆发 " + (r.nBurst || 0));
        if (r.rMain != null) {
          console.log("次日涨停率：主线 " + (r.rMain * 100).toFixed(1) + "% vs 单日爆发 " + (r.rBurst * 100).toFixed(1) +
            "% · 差 " + (r.uplift * 100).toFixed(1) + "pp · z=" + (r.z == null ? "—" : r.z.toFixed(2)));
          console.log("两半差：" + (r.diffHalves && r.diffHalves[0] != null ? (r.diffHalves[0] * 100).toFixed(1) + "pp / " + (r.diffHalves[1] * 100).toFixed(1) + "pp" : "—"));
        }
        console.log("结论：" + r.status + (r.failed && r.failed.length ? "（未过：" + r.failed.join("；") + "）" : ""));
      }
      process.exit(0);
    }
    const days = loadHist();
    console.log("hist 天数 " + days.length + "（" + (days[0] && days[0].day) + " ~ " + (days[days.length - 1] && days[days.length - 1].day) + "）");
    console.log("（dry-run；加 --eval 跑 P5.2 评估）");
    process.exit(0);
  } catch (e) { console.error("✗ " + (e && e.message || e)); process.exit(1); }
}

module.exports = { loadHist: loadHist, evalTheme: evalTheme, EVAL: EVAL };
