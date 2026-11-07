#!/usr/bin/env node
/* =============================================================================
 * lhb_path_study.js — P1.4 连板路径（连续板 vs 间歇板）留出检验（2026-11-08 新增）
 *
 * 预注册：docs/lhb_path_prereg.md（先写后跑；判据不回改）。
 * 输入：data/lhb/hist/*.json（同花顺 246 天涨停池，行内 days/boards = 「N天M板」）
 * 输出：data/lhb/path_eval.json（连续 vs 间歇 晋级率 / z / 两半 / verdict）
 *
 * ⚠ 只读历史、不联网；P1.3 板块热度因「行业涨幅历史仅 21 天 + hist 无东财行业字段」而 blocked，见预注册。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const CF = require("../src/shared/cli_flags.js");

const HIST_DIR = path.join(DATA, "lhb", "hist");
const OUT = path.join(DATA, "lhb", "path_eval.json");
const SCHEMA = 1;
const HOLDOUT = 120;

const readJson = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } };
const writeJson = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); const t = p + "." + process.pid + ".tmp"; fs.writeFileSync(t, JSON.stringify(o), "utf8"); fs.renameSync(t, p); };

/* ---------------- 事件收集：streak≥2 且 days/boards 齐全 ---------------- */
function collectEvents() {
  let files = [];
  try { files = fs.readdirSync(HIST_DIR).filter(f => /^\d{8}\.json$/.test(f)).sort(); } catch (e) { return []; }
  const days = files.map(f => readJson(path.join(HIST_DIR, f), null)).filter(j => j && j.day && Array.isArray(j.rows));
  const events = [];
  for (let i = 0; i < days.length - 1; i++) {
    const d = days[i], nxt = days[i + 1];
    const nset = new Set((nxt.rows || []).map(r => r.code));
    (d.rows || []).filter(r => !r.isSt && !r.isBse && (r.streak || 0) >= 2 && r.days != null && r.boards != null).forEach(r => {
      events.push({ day: d.day, code: r.code, streak: r.streak, days: r.days, boards: r.boards,
        path: r.days === r.boards ? "连续" : "间歇", hit: nset.has(r.code) ? 1 : 0 });
    });
  }
  return events;
}

/* ---------------- 纯评估：连续 vs 间歇 晋级率 + z + 两半 ---------------- */
function evalPath(events, opts) {
  const holdout = (opts && opts.holdout) || HOLDOUT;
  const evs = events.slice().sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const days = Array.from(new Set(evs.map(e => e.day)));
  const cut = Math.max(0, days.length - holdout);
  const trainSet = new Set(days.slice(0, cut));
  const train = [], hold = [];
  evs.forEach(e => (trainSet.has(e.day) ? train : hold).push(e));

  const agg = arr => {
    const c = { n: 0, hit: 0 }, i = { n: 0, hit: 0 };
    arr.forEach(e => { if (e.path === "连续") { c.n++; c.hit += e.hit; } else { i.n++; i.hit += e.hit; } });
    return { consec: c, inter: i };
  };
  const rate = a => a.n ? a.hit / a.n : null;
  const diffOf = a => (rate(a.consec) == null || rate(a.inter) == null) ? null : rate(a.consec) - rate(a.inter);
  const zOf = a => {
    const pc = rate(a.consec), pi = rate(a.inter);
    if (pc == null || pi == null) return null;
    const pp = (a.consec.hit + a.inter.hit) / (a.consec.n + a.inter.n);
    const se = Math.sqrt(pp * (1 - pp) * (1 / a.consec.n + 1 / a.inter.n));
    return se > 0 ? (pc - pi) / se : null;
  };

  const tr = agg(train), ho = agg(hold);
  const holdDays = Array.from(new Set(hold.map(e => e.day))).sort();
  const mid = Math.floor(holdDays.length / 2);
  const h1 = agg(hold.filter(e => holdDays.indexOf(e.day) < mid));
  const h2 = agg(hold.filter(e => holdDays.indexOf(e.day) >= mid));
  const d1 = diffOf(h1), d2 = diffOf(h2);

  const holdDiff = diffOf(ho), holdZ = zOf(ho);
  const bothPositive = d1 != null && d2 != null && d1 > 0 && d2 > 0;
  const enough = ho.consec.n >= 100 && ho.inter.n >= 100;
  const passed = enough && holdDiff != null && holdDiff > 0 && holdZ != null && Math.abs(holdZ) >= 2 && bothPositive;

  return {
    schema: SCHEMA, asOf: new Date().toISOString(),
    window: { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, holdout: holdout },
    n: { train: train.length, hold: hold.length },
    train: { consecN: tr.consec.n, interN: tr.inter.n, consecRate: rate(tr.consec), interRate: rate(tr.inter), diff: diffOf(tr), z: zOf(tr) },
    hold: { consecN: ho.consec.n, interN: ho.inter.n, consecRate: rate(ho.consec), interRate: rate(ho.inter), diff: holdDiff, z: holdZ },
    halves: { d1: d1, d2: d2, bothPositive: bothPositive },
    criteria: { enough: enough, consecGtInter: holdDiff != null && holdDiff > 0, absZge2: holdZ != null && Math.abs(holdZ) >= 2, bothPositive: bothPositive },
    status: !enough ? "insufficient" : (passed ? "passed" : "failed"),
    failed: [!enough ? "hold n<100" : null, (holdDiff == null || holdDiff <= 0) ? "连续未高于间歇" : null,
      (holdZ == null || Math.abs(holdZ) < 2) ? "|z|<2" : null, !bothPositive ? "两半不同为正" : null].filter(Boolean)
  };
}

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--eval", "--apply", "--json", "--holdout", "--help", "-h"];
  const USAGE = "用法：node tools/lhb_path_study.js --eval [--apply] [--json] [--holdout=120]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const holdout = parseInt(CF.value(argv, "--holdout", String(HOLDOUT)), 10) || HOLDOUT;
  const events = collectEvents();
  if (!events.length) { console.error("✗ 读不到 streak≥2 且 days/boards 齐全的事件"); process.exit(2); }
  const r = evalPath(events, { holdout: holdout });
  if (CF.has(argv, "--apply")) writeJson(OUT, r);
  if (CF.has(argv, "--json")) console.log(JSON.stringify(r, null, 1));
  else {
    console.log("=== P1.4 连板路径（连续板 vs 间歇板）· " + r.window.from + " ~ " + r.window.to + " ===");
    console.log("train " + r.n.train + " / hold " + r.n.hold + "（连续 " + r.hold.consecN + " / 间歇 " + r.hold.interN + "）");
    const pct = x => x == null ? "—" : (x * 100).toFixed(1) + "%";
    console.log("连续晋级率 " + pct(r.hold.consecRate) + " vs 间歇 " + pct(r.hold.interRate) + " · 差 " + (r.hold.diff == null ? "—" : (r.hold.diff * 100).toFixed(1) + "pp") + " · z=" + (r.hold.z == null ? "—" : r.hold.z.toFixed(2)));
    console.log("两半 " + (r.halves.d1 == null ? "—" : (r.halves.d1 * 100).toFixed(1) + "pp") + " / " + (r.halves.d2 == null ? "—" : (r.halves.d2 * 100).toFixed(1) + "pp"));
    console.log(r.status + (r.failed.length ? " · 未过 " + r.failed.join(",") : ""));
  }
}

module.exports = { evalPath: evalPath, collectEvents: collectEvents, HOLDOUT: HOLDOUT };
