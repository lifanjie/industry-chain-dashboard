#!/usr/bin/env node
/* =============================================================================
 * lhb_regime_study.js — 破板率 regime 择时研究（2026-11-08 新增；**只读本地日线，零爬取**）
 *
 * 背景：P4.1 扩样本 —— 用既有 data/daily_bars_long.js（DATES_LONG = 640 交易日，
 *       2024-03-18 ~ 2026-11-06，全市场前复权 OHLCV）重建市场级涨停/炸板/破板率序列。
 * 预注册：docs/lhb_regime_prereg.md（先写后跑；P5.1 破板率 regime + P5.3 H2 重跑）。
 * 涨停/炸板口径复用 tools/lhb_market_study.js（H4 研究）：
 *   涨停 = 收盘 ≥ 最高−1e-6 且 涨幅 ≥ 板幅−0.5pp；炸板 = 最高触及板幅但未收在板上。
 *   板幅：30/688 → 20%，ST → 5%（剔除，与 hist 口径一致），其余 10%；北交所 4/8/920 剔除。
 *
 * 用法：
 *   node tools/lhb_regime_study.js --apply        # 读 daily_bars_long → regime_hist.json（市场级序列）
 *   node tools/lhb_regime_study.js --eval --json  # P5.1 + P5.3 + 对拍 → regime_eval.json
 *   node tools/lhb_regime_study.js --help
 * ==========================================================================*/
"use strict";
const path = require("path");
const fs = require("fs");
const { DATA } = require("../data_root.js");
const CF = require("../src/shared/cli_flags.js");
const A = require("../src/server/lhb_analysis.js");
const FR = require("../src/shared/fresh_require.js");

const OUT = path.join(DATA, "lhb", "regime_hist.json");
const EVAL = path.join(DATA, "lhb", "regime_eval.json");
const HIST_DIR = path.join(DATA, "lhb", "hist");
const SCHEMA = 1;

function boardPct(code, name) {
  const n = String(name || "").toUpperCase();
  if (/ST|退/.test(n)) return 0.05;
  if (/^(30|688)/.test(code)) return 0.20;
  if (/^(8|920)/.test(code)) return 0.30;
  return 0.10;
}
const isBse = code => /^(4|8|920)/.test(String(code || ""));

function loadBars() {
  const m = FR.freshRequire(path.join(DATA, "daily_bars_long.js"));
  return { D: (m && m.DAILY_BARS_LONG) || {}, DL: (m && m.DATES_LONG) || [], M: (m && m.BARS_META_LONG) || {} };
}
function loadNames() {
  const map = {};
  try {
    const ml = FR.freshRequire(path.join(DATA, "market_latest.json"));
    const st = (ml && ml.stocks) || {};
    for (const c in st) map[c] = (st[c] && st[c].name) || "";
  } catch (e) { /* 无 market_latest 时退化为非 ST 判定 */ }
  return map;
}

/* 读本地日线重建市场级逐日序列（纯本地、不联网） */
function reconstruct() {
  const { D, DL, M } = loadBars();
  const names = loadNames();
  const days = [];
  const streakMap = {};
  let prevZt = 0;
  for (let i = 0; i < DL.length; i++) {
    const day = DL[i];
    let zt = 0, zb = 0, maxStreak = 0;
    const codes = [];
    for (const code in D) {
      if (isBse(code)) continue;
      const s = D[code];
      const c = s.c ? s.c[i] : null, h = s.h ? s.h[i] : null;
      if (c == null || !(c > 0) || h == null || !(h > 0)) continue;          /* 未上市 / 停牌 */
      const p = (i > 0 && s.c) ? s.c[i - 1] : null;
      if (p == null || !(p > 0)) continue;                                   /* 首根 / 缺口 */
      const pct = boardPct(code, names[code]);
      if (pct <= 0.05 + 1e-9) continue;                                      /* ST 剔除（与 hist 一致） */
      const ret = c / p - 1, retH = h / p - 1;
      const hit = ret >= pct - 0.005 && c >= h - 1e-6;
      const broken = retH >= pct - 0.005 && !hit;
      if (hit) {
        streakMap[code] = (streakMap[code] || 0) + 1;
        codes.push(code);
        zt++;
        if (streakMap[code] > maxStreak) maxStreak = streakMap[code];
      } else {
        streakMap[code] = 0;
      }
      if (broken) zb++;
    }
    const promHit = codes.filter(c => (streakMap[c] || 0) >= 2).length;
    days.push({ day: day, zt: zt, zb: zb, maxStreak: maxStreak,
      sealRate: (zt + zb) ? zt / (zt + zb) : null,
      breakRate: (zt + zb) ? zb / (zt + zb) : null,
      promBase: prevZt, promHit: promHit, promRate: prevZt ? promHit / prevZt : null,
      codes: codes });
    prevZt = zt;
  }
  return { days: days, from: DL[0], to: DL[DL.length - 1], n: DL.length, meta: M };
}

/* 读全市场 market_hist.json（lhb_market_study.js --apply 产物，含炸板/破板率）→ 同 reconstruct 形状 */
function loadFullMarket() {
  const p = path.join(DATA, "lhb", "market_hist.json");
  if (!fs.existsSync(p)) throw new Error("没有 market_hist.json（先跑 tools/lhb_market_study.js --apply）");
  const m = JSON.parse(fs.readFileSync(p, "utf8"));
  if (!m || !Array.isArray(m.days)) throw new Error("market_hist.json 形状不对");
  let prevZt = 0;
  const days = m.days.map(d => {
    const ev = d.events || [];
    const zt = d.n != null ? d.n : ev.length;
    const zb = d.zb != null ? d.zb : 0;
    const promHit = ev.filter(e => (e.streak || 0) >= 2).length;
    const out = { day: d.day, zt: zt, zb: zb,
      breakRate: d.breakRate != null ? d.breakRate : ((zt + zb) ? zb / (zt + zb) : null),
      maxStreak: ev.reduce((mx, e) => Math.max(mx, e.streak || 0), 0),
      promBase: prevZt, promHit: promHit, promRate: prevZt ? promHit / prevZt : null,
      codes: ev.map(e => e.code) };
    prevZt = zt;
    return out;
  });
  return { days: days, from: m.from, to: m.to, n: days.length, meta: m.meta || {}, full: true };
}

/* 对拍：重建涨停家数 vs 10jqka hist 涨停家数（246 天重叠段） */
function compareHist(recon) {
  const map = {}; recon.days.forEach(d => { map[d.day] = d.zt; });
  let files = [];
  try { files = fs.readdirSync(HIST_DIR).filter(f => /^\d{8}\.json$/.test(f)).sort(); } catch (e) { /* 无 hist */ }
  const pairs = [];
  files.forEach(f => {
    const day = f.slice(0, 4) + "-" + f.slice(4, 6) + "-" + f.slice(6, 8);
    if (map[day] == null) return;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(HIST_DIR, f), "utf8"));
      const histZt = (j.count != null && isFinite(j.count)) ? j.count : (j.rows || []).length;
      pairs.push({ day: day, recon: map[day], hist: histZt, diff: map[day] - histZt });
    } catch (e) { /* 坏文件跳过 */ }
  });
  const abs = pairs.map(p => Math.abs(p.diff));
  const meanAbs = abs.length ? abs.reduce((s, x) => s + x, 0) / abs.length : null;
  const maxAbs = abs.length ? Math.max.apply(null, abs) : null;
  const medAbs = abs.length ? A.quantile(abs.slice().sort((a, b) => a - b), 0.5) : null;
  /* Pearson 相关 */
  const mx = pairs.map(p => p.recon), my = pairs.map(p => p.hist);
  const mxm = A.mean(mx), mym = A.mean(my);
  let cov = 0, vx = 0, vy = 0;
  pairs.forEach(p => { cov += (p.recon - mxm) * (p.hist - mym); vx += (p.recon - mxm) ** 2; vy += (p.hist - mym) ** 2; });
  const corr = (vx > 0 && vy > 0) ? cov / Math.sqrt(vx * vy) : null;
  return { n: pairs.length, meanAbsDiff: meanAbs, medianAbsDiff: medAbs, maxAbsDiff: maxAbs, corr: corr, pairs: pairs };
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

/* P5.1 破板率 regime 择时（low/mid/high 三分位，阈值只用训练段） */
function evalRegime(recon, opts) {
  const o = opts || {}, holdout = o.holdoutDays || 120;
  const days = recon.days;
  const cut = Math.max(0, days.length - holdout);
  const nextSets = days.map(d => new Set(d.codes));
  const evs = [];
  for (let i = 0; i < days.length - 1; i++) {
    const d = days[i];
    if (d.breakRate == null || !d.codes.length) continue;
    const ns = nextSets[i + 1];
    d.codes.forEach(c => evs.push({ idx: i, hit: ns.has(c) ? 1 : 0 }));
  }
  const trainDays = days.slice(0, cut).filter(d => d.breakRate != null);
  const brs = trainDays.map(d => d.breakRate).sort((a, b) => a - b);
  if (brs.length < 30) return { status: "insufficient", reason: "训练段破板率天数 <30", n: brs.length };
  const q1 = A.quantile(brs, 1 / 3), q2 = A.quantile(brs, 2 / 3);
  const bucket = br => (br == null ? null : (br <= q1 ? "low" : (br <= q2 ? "mid" : "high")));
  const g = { low: [], mid: [], high: [] };
  evs.forEach(e => { if (e.idx >= cut) { const b = bucket(days[e.idx].breakRate); if (b) g[b].push(e.hit); } });
  const nLow = g.low.length, nMid = g.mid.length, nHigh = g.high.length;
  if (nLow < 100 || nHigh < 100) return { status: "insufficient", reason: "low/high 档事件 <100", nLow: nLow, nHigh: nHigh,
    q: [q1, q2], rLow: rate(g.low), rMid: rate(g.mid), rHigh: rate(g.high) };
  const rLow = rate(g.low), rMid = rate(g.mid), rHigh = rate(g.high);
  const z = propZ(g.low, g.high);
  const uncond = rate(evs.filter(e => e.idx >= cut).map(e => e.hit));
  const half = a => { const m = Math.floor(a.length / 2); return [rate(a.slice(0, m)), rate(a.slice(m))]; };
  const lh = half(g.low), hh = half(g.high);
  const d1 = (lh[0] != null && hh[0] != null) ? lh[0] - hh[0] : null;
  const d2 = (lh[1] != null && hh[1] != null) ? lh[1] - hh[1] : null;
  const excess = (rLow != null && uncond != null) ? rLow - uncond : null;
  const criteria = [
    { key: "low vs high |z| ≥ 2", ok: z != null && Math.abs(z) >= 2, v: z },
    { key: "两半同为正(low−high)", ok: d1 != null && d2 != null && d1 > 0 && d2 > 0, v: [d1, d2] },
    { key: "low 相对无条件超额 > 0", ok: excess != null && excess > 0, v: excess }
  ];
  const failed = criteria.filter(c => !c.ok).map(c => c.key);
  return { status: failed.length ? "failed" : "passed", q: [q1, q2], nLow: nLow, nMid: nMid, nHigh: nHigh,
    rLow: rLow, rMid: rMid, rHigh: rHigh, zLowHigh: z, uncond: uncond, excess: excess,
    halfLow: lh, halfHigh: hh, diffHalves: [d1, d2], criteria: criteria, failed: failed };
}

/* P5.3 H2 趋势条件分布重跑（640 天序列，复用 lhb_analysis.marketEval） */
function evalH2(recon, opts) {
  const daily = recon.days.map(d => ({ day: d.day, zt: d.zt, promRate: d.promRate }));
  return A.marketEval(daily, { holdoutDays: (opts && opts.holdoutDays) || 120 });
}

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + "." + process.pid + "." + Math.random().toString(16).slice(2, 8) + ".tmp";
  try { fs.writeFileSync(tmp, JSON.stringify(obj), "utf8"); fs.renameSync(tmp, p); }
  catch (e) { try { fs.unlinkSync(tmp); } catch (x) { } throw e; }
}

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--apply", "--eval", "--full", "--json", "--help", "-h", "--holdout"];
  const USAGE = "用法：node tools/lhb_regime_study.js [--apply] [--eval] [--full] [--json] [--holdout=120]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const empty = CF.emptyValued(argv, ["--holdout"]);
  if (empty.length) { console.error("✗ 显式空值：" + empty.join("、") + "\n" + USAGE); process.exit(2); }
  const APPLY = CF.has(argv, "--apply");
  const AS_JSON = CF.has(argv, "--json");
  const HOLDOUT = Math.max(1, parseInt(CF.value(argv, "--holdout", "120"), 10) || 120);

  try {
    if (CF.has(argv, "--eval")) {
      const FULL = CF.has(argv, "--full");
      const recon = FULL ? loadFullMarket() : reconstruct();
      const cmp = compareHist(recon);
      const p51 = evalRegime(recon, { holdoutDays: HOLDOUT });
      const h2 = evalH2(recon, { holdoutDays: HOLDOUT });
      const out = { schema: SCHEMA, asOf: new Date().toISOString(), from: recon.from, to: recon.to, n: recon.n, full: !!FULL,
        compare: { n: cmp.n, meanAbsDiff: cmp.meanAbsDiff, medianAbsDiff: cmp.medianAbsDiff, maxAbsDiff: cmp.maxAbsDiff, corr: cmp.corr },
        p51: p51, h2: h2 };
      if (APPLY) writeJson(EVAL, out);
      if (AS_JSON) {
        console.log(JSON.stringify(out, null, 1));
      } else {
        console.log("=== P4.1 对拍（" + (FULL ? "全市场重建" : "池级重建") + " vs 10jqka hist，" + cmp.n + " 天重叠）===");
        console.log("涨停家数 平均差 " + (cmp.meanAbsDiff == null ? "—" : cmp.meanAbsDiff.toFixed(1)) +
          " / 中位差 " + (cmp.medianAbsDiff == null ? "—" : cmp.medianAbsDiff.toFixed(1)) +
          " / 最大差 " + (cmp.maxAbsDiff == null ? "—" : cmp.maxAbsDiff) +
          " / 相关 r=" + (cmp.corr == null ? "—" : cmp.corr.toFixed(3)));
        console.log("\n=== P5.1 破板率 regime 择时（" + recon.from + " ~ " + recon.to + "，holdout " + HOLDOUT + " 天）===");
        console.log("破板率三分位（训练段阈值）: low ≤ " + (p51.q ? (p51.q[0] * 100).toFixed(1) + "%" : "—") +
          " ≤ mid ≤ " + (p51.q ? (p51.q[1] * 100).toFixed(1) + "%" : "—") + " ≤ high");
        console.log("hold 档事件：low " + (p51.nLow || 0) + " / mid " + (p51.nMid || 0) + " / high " + (p51.nHigh || 0));
        if (p51.rLow != null) {
          console.log("次日晋级率：low " + (p51.rLow * 100).toFixed(1) + "% vs mid " + (p51.rMid * 100).toFixed(1) +
            "% vs high " + (p51.rHigh * 100).toFixed(1) + "%（无条件 " + (p51.uncond * 100).toFixed(1) + "%）");
          console.log("low−high 差 " + ((p51.rLow - p51.rHigh) * 100).toFixed(1) + "pp · z=" + (p51.zLowHigh == null ? "—" : p51.zLowHigh.toFixed(2)) +
            " · 超额(low−无条件) " + (p51.excess == null ? "—" : (p51.excess * 100).toFixed(1) + "pp"));
          console.log("两半 low−high 差：" + (p51.diffHalves && p51.diffHalves[0] != null ? (p51.diffHalves[0] * 100).toFixed(1) + "pp / " + (p51.diffHalves[1] * 100).toFixed(1) + "pp" : "—"));
        }
        console.log("结论：" + p51.status + (p51.failed && p51.failed.length ? "（未过：" + p51.failed.join("；") + "）" : ""));
        console.log("\n=== P5.3 H2 趋势条件分布（640 天）===");
        console.log("状态 " + h2.status + " · n=" + h2.n + " · MAE " + (h2.mae == null ? "—" : h2.mae.toFixed(1)) +
          " vs 基线 " + (h2.baselineMae == null ? "—" : h2.baselineMae.toFixed(1)) +
          " · 改善 " + (h2.improvement == null ? "—" : (h2.improvement * 100).toFixed(1) + "%"));
        if (APPLY) console.log("→ " + EVAL);
      }
      process.exit(0);
    }

    const recon = reconstruct();
    if (APPLY) {
      const slim = { schema: SCHEMA, asOf: new Date().toISOString(), from: recon.from, to: recon.to, n: recon.n,
        meta: recon.meta,
        days: recon.days.map(d => ({ day: d.day, zt: d.zt, zb: d.zb, maxStreak: d.maxStreak,
          sealRate: d.sealRate, breakRate: d.breakRate, promBase: d.promBase, promHit: d.promHit, promRate: d.promRate, codes: d.codes })) };
      writeJson(OUT, slim);
    }
    const c0 = recon.days[0], cL = recon.days[recon.days.length - 1];
    if (AS_JSON) {
      console.log(JSON.stringify({ ok: true, applied: APPLY, from: recon.from, to: recon.to, n: recon.n,
        first: c0, last: cL }, null, 1));
    } else {
      console.log("=== P4.1 市场级序列重建（" + recon.from + " ~ " + recon.to + "，" + recon.n + " 天）===");
      console.log("首日 " + c0.day + "：涨停 " + c0.zt + " / 炸板 " + c0.zb + " / 破板率 " + (c0.breakRate == null ? "—" : (c0.breakRate * 100).toFixed(1) + "%"));
      console.log("末日 " + cL.day + "：涨停 " + cL.zt + " / 炸板 " + cL.zb + " / 破板率 " + (cL.breakRate == null ? "—" : (cL.breakRate * 100).toFixed(1) + "%"));
      if (APPLY) console.log("→ " + OUT); else console.log("（dry-run；加 --apply 落盘）");
    }
    process.exit(0);
  } catch (e) { console.error("✗ " + (e && e.message || e)); process.exit(1); }
}

module.exports = { reconstruct: reconstruct, loadFullMarket: loadFullMarket, evalRegime: evalRegime, evalH2: evalH2, compareHist: compareHist, boardPct: boardPct, OUT: OUT, EVAL: EVAL };
