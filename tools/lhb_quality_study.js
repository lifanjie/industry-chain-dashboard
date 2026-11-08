#!/usr/bin/env node
/* =============================================================================
 * lhb_quality_study.js — 「封板质量」与「次日两种口径」的只读诊断（2026-11-08 新增）
 *
 * 为什么单独一个工具：`tools/lhb_dim_study.js` 只回答「质量能不能提升 Brier」，
 * 回答不了用户真正困惑的那件事 —— 「封板质量高，次日概率却低，合不合理？」
 *   · 口径 A：次日**仍涨停率**（与页面「次日概率」同一目标）
 *   · 口径 B：次日**开盘买入 → 收盘**（可成交收益，隔夜溢价在开盘兑现）
 * 两个口径结论可以相反；本工具把两组读数并排打出来，避免把「概率」与「收益」混为一谈。
 *
 * 输入：`lhb_history.list()` + `lhb_events.buildEvents()`（与概率模型**同一份事件表**）
 *       + `data/daily_bars_long.js`（有 o/h/l/c；`--no-ret` 可跳过收益口径）
 * 输出：stdout（默认）或 `data/lhb/quality_eval.json`（`--apply`）。
 *
 * ⚠ 只读：不改 `data/lhb/hist/`、不联网；`--apply` 只写一个派生评估文件。
 * ⚠ 探索性诊断，不是模型变更判据；模型/评分要改必须另写预注册（docs/lhb_dim_prereg.md §七）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const H = require("../src/server/lhb_history.js");
const EV = require("../src/server/lhb_events.js");
const A = require("../src/server/lhb_analysis.js");
const CF = require("../src/shared/cli_flags.js");

const OUT = path.join(DATA, "lhb", "quality_eval.json");
const USAGE = "用法：node tools/lhb_quality_study.js [--json] [--apply] [--no-ret] [--help]";

const qb = v => (v == null || !isFinite(v) ? "unknown" : (v >= 70 ? "强封" : (v >= 40 ? "一般" : "弱封")));
const QB = ["强封", "一般", "弱封", "unknown"];
const mean = a => (a && a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const med = a => {
  if (!a || !a.length) return null;
  const b = a.slice().sort((x, y) => x - y), m = b.length >> 1;
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
};
const pct = v => (v == null ? "—" : (v * 100).toFixed(1) + "%");
const num = v => (v == null ? "—" : v.toFixed(2));

/** 分档统计（hit 用全样本；收益只用有次日日线的子集） */
function bucketStat(rows, ret) {
  const n = rows.length;
  const hit = rows.reduce((s, e) => s + (e.hit ? 1 : 0), 0);
  const r = ret ? rows.filter(e => e.ret) : [];
  const ioc = r.map(e => e.ret.ioc), gap = r.map(e => e.ret.gap);
  return {
    n: n, hit: hit, rate: n ? hit / n : null, ci: n ? A.wilson(hit, n) : null,
    withRet: r.length, gapMean: mean(gap), gapMedian: med(gap),
    iocMean: mean(ioc), iocMedian: med(ioc),
    winRate: r.length ? ioc.filter(x => x > 0).length / r.length : null,
    down3Rate: r.length ? ioc.filter(x => x <= -0.03).length / r.length : null
  };
}

/** 读日线（与 picks 侧同一份长历史）：返回 { index: day→i, bars } 或 null */
function loadBars() {
  try {
    const DB = require(path.join(DATA, "daily_bars_long.js"));
    const days = DB.DATES_LONG, bars = DB.DAILY_BARS_LONG;
    if (!Array.isArray(days) || !bars) return null;
    const idx = new Map(days.map((d, i) => [d, i]));
    return { idx: idx, bars: bars, last: days[days.length - 1] };
  } catch (e) {
    return null;
  }
}

/** 给事件补次日收益（gap = 次日开盘/信号日收盘；ioc = 次日收盘/次日开盘） */
function attachRet(events, db) {
  if (!db) return events;
  events.forEach(e => {
    const b = db.bars[e.code];
    const i = db.idx.get(e.day);
    if (!b || i == null || i + 1 >= db.idx.size) return;
    const o1 = b.o && b.o[i + 1], c1 = b.c && b.c[i + 1], c0 = b.c && b.c[i];
    if (o1 == null || c1 == null || c0 == null || !o1 || !c0) return;
    e.ret = { gap: o1 / c0 - 1, ioc: c1 / o1 - 1 };
  });
  return events;
}

/** 事件表：与概率模型同一份（lhb_events.buildEvents；含 quality/openNum 修补/breadth） */
function collect() {
  const days = H.list();
  if (!days.length) return { ok: false, error: "读不到 data/lhb/hist/*.json" };
  const ev = EV.buildEvents(days);
  if (!ev.length) return { ok: false, error: "事件表为空" };
  return { ok: true, events: ev, days: days };
}

function study(events, withRet) {
  const db = withRet ? loadBars() : null;
  if (withRet) attachRet(events, db);
  const all = events.slice();
  const out = {
    schema: 1, asOf: new Date().toISOString(),
    window: { from: all[0] && all[0].day, to: all[all.length - 1] && all[all.length - 1].day, days: new Set(all.map(e => e.day)).size },
    n: { all: all.length, withRet: all.filter(e => e.ret).length },
    retSource: withRet ? (db ? "data/daily_bars_long.js" : "缺失 ⇒ 只输出次日涨停率") : "跳过（--no-ret）",
    qualityCoverage: all.length ? all.filter(e => e.quality != null).length / all.length : null,
    buckets: [], byType: [], byStreak: [], dayFixed: null
  };

  QB.forEach(k => {
    const rows = all.filter(e => qb(e.quality) === k);
    if (!rows.length) return;
    out.buckets.push(Object.assign({ quality: k }, bucketStat(rows, withRet)));
  });

  /* 按封板类型 × 质量（只看 n≥30 的格，避免小样本误读） */
  const types = Array.from(new Set(all.map(e => e.type || "unknown")));
  types.forEach(t => {
    QB.forEach(k => {
      const rows = all.filter(e => (e.type || "unknown") === t && qb(e.quality) === k);
      if (rows.length < 30) return;
      out.byType.push(Object.assign({ type: t, quality: k }, bucketStat(rows, withRet)));
    });
  });

  /* 按板数桶 × 质量 */
  const sb = n => (n == null ? "unknown" : (n <= 1 ? "1" : (n === 2 ? "2" : (n === 3 ? "3" : ">=4"))));
  ["1", "2", "3", ">=4"].forEach(s => {
    QB.forEach(k => {
      const rows = all.filter(e => sb(e.streak) === s && qb(e.quality) === k);
      if (rows.length < 30) return;
      out.byStreak.push(Object.assign({ streak: s, quality: k }, bucketStat(rows, withRet)));
    });
  });

  /* 同日固定效应：同一天里强封 vs 非强封（避免「强封集中在情绪好日」把差异算到质量头上） */
  const byDay = {};
  all.forEach(e => { (byDay[e.day] = byDay[e.day] || []).push(e); });
  let dayHitWins = 0, dayHitLosses = 0, hitDiffs = [];
  let dayIocWins = 0, dayIocLosses = 0, iocDiffs = [];
  Object.keys(byDay).forEach(d => {
    const arr = byDay[d];
    const s = arr.filter(e => qb(e.quality) === "强封"), o = arr.filter(e => qb(e.quality) !== "强封");
    if (s.length >= 2 && o.length >= 2) {
      const diff = (s.reduce((x, e) => x + (e.hit ? 1 : 0), 0) / s.length) - (o.reduce((x, e) => x + (e.hit ? 1 : 0), 0) / o.length);
      hitDiffs.push(diff);
      if (diff > 0) dayHitWins++; else if (diff < 0) dayHitLosses++;
    }
    if (withRet) {
      const sr = s.filter(e => e.ret), or = o.filter(e => e.ret);
      if (sr.length >= 3 && or.length >= 3) {
        const diff = mean(sr.map(e => e.ret.ioc)) - mean(or.map(e => e.ret.ioc));
        iocDiffs.push(diff);
        if (diff > 0) dayIocWins++; else if (diff < 0) dayIocLosses++;
      }
    }
  });
  out.dayFixed = {
    hitDays: hitDiffs.length, hitWins: dayHitWins, hitLosses: dayHitLosses,
    hitMeanDiff: mean(hitDiffs), hitMedianDiff: med(hitDiffs),
    iocDays: iocDiffs.length, iocWins: dayIocWins, iocLosses: dayIocLosses,
    iocMeanDiff: mean(iocDiffs), iocMedianDiff: med(iocDiffs)
  };
  return out;
}

function print(r) {
  console.log("=== 封板质量 × 次日两种口径（" + r.window.from + " ~ " + r.window.to + " · " + r.window.days + " 天）===");
  console.log("事件 " + r.n.all + " · 有次日日线 " + r.n.withRet + " · quality 覆盖 " + pct(r.qualityCoverage) + " · 收益源：" + r.retSource);
  console.log("\n分档（口径 A = 次日仍涨停；口径 B = 次日开盘买 → 收盘）：");
  console.log("  档位      n     次日涨停率(90%CI)         次日开盘溢价      开盘→收盘(中位)   胜率    ≤-3%");
  r.buckets.forEach(b => {
    console.log("  " + b.quality.padEnd(4) + " " + String(b.n).padStart(6) +
      "   " + (pct(b.rate) + " [" + pct(b.ci && b.ci[0]) + "," + pct(b.ci && b.ci[1]) + "]").padEnd(24) +
      (b.withRet ? pct(b.gapMean) : "—").padStart(10) +
      (b.withRet ? pct(b.iocMean) + " (" + pct(b.iocMedian) + ")" : "—").padStart(20) +
      (b.withRet ? pct(b.winRate) : "—").padStart(8) +
      (b.withRet ? pct(b.down3Rate) : "—").padStart(8));
  });
  if (r.byType.length) {
    console.log("\n按封板类型（n≥30）：");
    r.byType.forEach(x => console.log("  " + x.type.padEnd(4) + "｜" + x.quality + " n=" + x.n +
      " 次日涨停 " + pct(x.rate) + " · 开盘→收盘 " + (x.withRet ? pct(x.iocMean) : "—") + " · 胜率 " + (x.withRet ? pct(x.winRate) : "—")));
  }
  if (r.byStreak.length) {
    console.log("\n按板数（n≥30）：");
    r.byStreak.forEach(x => console.log("  " + x.streak + "板｜" + x.quality + " n=" + x.n +
      " 次日涨停 " + pct(x.rate) + " · 开盘→收盘 " + (x.withRet ? pct(x.iocMean) : "—")));
  }
  const d = r.dayFixed;
  console.log("\n同日固定效应（强封 vs 非强封）：");
  console.log("  次日涨停率：有 " + d.hitDays + " 天可判 · 强封更高 " + d.hitWins + " / 更低 " + d.hitLosses +
    " · 平均差 " + (d.hitMeanDiff == null ? "—" : (d.hitMeanDiff > 0 ? "+" : "") + (d.hitMeanDiff * 100).toFixed(2) + "pp"));
  if (d.iocDays) console.log("  开盘→收盘：有 " + d.iocDays + " 天可判 · 强封更好 " + d.iocWins + " / 更差 " + d.iocLosses +
    " · 平均差 " + (d.iocMeanDiff > 0 ? "+" : "") + (d.iocMeanDiff * 100).toFixed(2) + "pp");
  console.log("\n读法：口径 A 与口径 B 结论可以相反 —— 「质量高」不等于「次日收益高」，也不等于「次日涨停概率低」。");
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--json", "--apply", "--no-ret", "--help", "-h"];
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--help") || CF.has(argv, "-h")) { console.log(USAGE); process.exit(0); }
  const c = collect();
  if (!c.ok) { console.error("✗ " + c.error); process.exit(2); }
  const r = study(c.events, !CF.has(argv, "--no-ret"));
  if (CF.has(argv, "--apply")) {
    const tmp = OUT + "." + process.pid + ".tmp";
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(r, null, 1), "utf8");
    fs.renameSync(tmp, OUT);
  }
  if (CF.has(argv, "--json")) console.log(JSON.stringify(r, null, 1));
  else print(r);
}

module.exports = { study: study, collect: collect, qb: qb };
