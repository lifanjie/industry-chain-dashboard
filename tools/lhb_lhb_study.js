#!/usr/bin/env node
/* =============================================================================
 * lhb_lhb_study.js — H6（龙虎榜并入龙头）+ H7（龙头次日涨停校准概率）（2026-11-06 新增）
 *
 * 预注册：docs/lhb_lhb_prereg.md（先写后跑；新样本 2024-04-01~2025-02-28，留出最后 100 天）。
 * 输入：data/lhb/market_hist.json（bar 重建的涨停事件）+ data/lhb/lhb_hist/YYYYMMDD.json（东财龙虎榜）。
 * 输出：data/lhb/lhb_eval.json；stdout 报 H6/H6b/H7 的 n/差值/t/Brier/ECE。
 *
 * 纪律：
 *   · 默认龙头 tie = streak→amount→code（H4 口径）；H6 只把龙虎榜当“确认/非确认”，不改 tie。
 *   · 龙虎榜只有 `orgNet`（机构净买）与 `net`（榜内净买）；**没有**逐营业部游资标签 ⇒ 不写“游资净买”。
 *   · H7 的概率表只用开发段拟合，留出段只评估；精确格 n<20 按 预注册顺序回退。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const A = require("../src/server/lhb_analysis.js");
const CF = require("../src/shared/cli_flags.js");

const HIST = path.join(DATA, "lhb", "market_hist.json");
const LHB_DIR = path.join(DATA, "lhb", "lhb_hist");
const OUT = path.join(DATA, "lhb", "lhb_eval.json");
const SCHEMA = 1;
const HOLDOUT = 100;

const readJson = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } };
const writeJson = (p, o) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const t = p + "." + process.pid + ".tmp";
  fs.writeFileSync(t, JSON.stringify(o), "utf8"); fs.renameSync(t, p);
};
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
const wald = (k, n) => n ? [k / n - 1.645 * Math.sqrt((k / n) * (1 - k / n) / n), k / n + 1.645 * Math.sqrt((k / n) * (1 - k / n) / n)] : null;

function loadLhb() {
  const out = {};
  let ns = [];
  try { ns = fs.readdirSync(LHB_DIR).filter(n => /^\d{8}\.json$/.test(n)); } catch (e) { return out; }
  ns.forEach(n => {
    const j = readJson(path.join(LHB_DIR, n), null);
    if (!j || !Array.isArray(j.rows)) return;
    const m = {};
    j.rows.forEach(r => { m[r.code] = r; });
    out[j.day] = m;
  });
  return out;
}
function leaderOf(ev) {
  return ev.slice().sort((a, b) => (b.streak - a.streak) || (b.amount - a.amount) || String(a.code).localeCompare(String(b.code)))[0];
}
function groupOf(lhb) {
  if (!lhb) return "missing";
  if (lhb.orgNet == null) return "noInst";        /* 有榜但无机构席位：既不是正，也不是“机构净卖” */
  return lhb.orgNet > 0 ? "pos" : "nonpos";
}
function groupNet(lhb) {
  if (!lhb) return "missing";
  return (lhb.net != null && lhb.net > 0) ? "pos" : "nonpos";
}
function twoProp(k1, n1, k2, n2) {
  if (!n1 || !n2) return { diff: null, t: null, p1: n1 ? k1 / n1 : null, p2: n2 ? k2 / n2 : null };
  const p1 = k1 / n1, p2 = k2 / n2, se = Math.sqrt(p1 * (1 - p1) / n1 + p2 * (1 - p2) / n2);
  return { diff: p1 - p2, t: se > 0 ? (p1 - p2) / se : null, p1: p1, p2: p2 };
}
function halfDiff(rows, key) {
  const x = rows.filter(r => r[key] != null).map(r => r[key]);
  const h = Math.floor(x.length / 2);
  if (h < 1) return [null, null];
  return [mean(x.slice(0, h)), mean(x.slice(h))];
}

/* ---------------- H6 ---------------- */
function evalH6(hist, lhb, opts) {
  const days = hist.days || [], rows = [];
  for (let i = 0; i < days.length - 1; i++) {
    const ev = days[i].events || [], nxt = new Set((days[i + 1].events || []).map(x => x.code));
    if (ev.length < 2) continue;
    const L = leaderOf(ev), m = lhb[days[i].day] || {};
    const hit = nxt.has(L.code) ? 1 : 0;
    const base = ev.filter(x => x.code !== L.code);
    const baseRate = base.length ? base.filter(x => nxt.has(x.code)).length / base.length : null;
    rows.push({ day: days[i].day, code: L.code, name: L.name, streak: L.streak, hit: hit,
      baseRate: baseRate, lhb: !!m[L.code], org: groupOf(m[L.code]), net: groupNet(m[L.code]),
      orgNet: m[L.code] ? m[L.code].orgNet : null, netAmt: m[L.code] ? m[L.code].net : null });
  }
  const cut = Math.max(0, rows.length - (opts.holdout || HOLDOUT));
  const hold = rows.slice(cut);
  const out = {};
  for (const [name, key] of [["org", "org"], ["net", "net"]]) {
    const g = { pos: hold.filter(r => r[key] === "pos"), nonpos: hold.filter(r => r[key] === "nonpos"),
      noInst: hold.filter(r => r[key] === "noInst"), missing: hold.filter(r => r[key] === "missing") };
    const c = twoProp(g.pos.filter(r => r.hit).length, g.pos.length, g.nonpos.filter(r => r.hit).length, g.nonpos.length);
    const holdN = hold.filter((_, i) => i % 5 === 0);
    const gp = holdN.filter(r => r[key] === "pos"), gn = holdN.filter(r => r[key] === "nonpos");
    const cn = twoProp(gp.filter(r => r.hit).length, gp.length, gn.filter(r => r.hit).length, gn.length);
    const daily = hold.map(r => r[key] === "pos" ? r.hit : (r[key] === "nonpos" ? r.hit : null)).filter(v => v != null);
    const h = Math.floor(daily.length / 2);
    const halves = h > 0 ? [mean(daily.slice(0, h)), mean(daily.slice(h))] : [null, null];
    const cover = rows.filter(r => r.lhb).length / (rows.length || 1);
    const ok = g.pos.length >= 30 && g.nonpos.length >= 30 && c.diff != null && c.diff >= 0.10 &&
      halves[0] != null && halves[0] > 0 && halves[1] != null && halves[1] > 0 && cn.t != null && Math.abs(cn.t) >= 2 && cover >= 0.80;
    out[name] = { n: { pos: g.pos.length, nonpos: g.nonpos.length, noInst: g.noInst.length, missing: g.missing.length },
      rate: { pos: g.pos.length ? g.pos.filter(r => r.hit).length / g.pos.length : null,
        nonpos: g.nonpos.length ? g.nonpos.filter(r => r.hit).length / g.nonpos.length : null },
      diff: c.diff, t: cn.t, tAll: c.t, halves: halves, coverage: cover,
      status: g.pos.length < 30 || g.nonpos.length < 30 ? "insufficient" : (ok ? "passed" : "failed"),
      failed: [
        g.pos.length < 30 ? "pos n<30" : null, g.nonpos.length < 30 ? "nonpos n<30" : null,
        (c.diff == null || c.diff < 0.10) ? "差值<10pp" : null,
        (halves[0] == null || halves[0] <= 0 || halves[1] == null || halves[1] <= 0) ? "两半不同为正" : null,
        (cn.t == null || Math.abs(cn.t) < 2) ? "非重叠|t|<2" : null,
        cover < 0.80 ? "LHB 覆盖<80%" : null
      ].filter(Boolean) };
  }
  return { rows: rows.length, holdout: hold.length, coverage: rows.filter(r => r.lhb).length / (rows.length || 1), h6: out.org, h6b: out.net };
}

/* ---------------- H7 ---------------- */
function sBucket(s) { return s >= 5 ? ">=5" : String(s); }
function keyOf(e) { return [sBucket(e.streak), e.oneWord ? "Y" : "N", e.lhb].join("|"); }
function coarse1(e) { return [sBucket(e.streak), e.oneWord ? "Y" : "N"].join("|"); }
function coarse0(e) { return sBucket(e.streak); }
function fit(events) {
  const exact = {}, c1 = {}, c0 = {}, all = { n: 0, hit: 0 };
  events.forEach(e => {
    [exact, c1, c0, all].forEach((m, i) => {
      const k = i === 0 ? keyOf(e) : (i === 1 ? coarse1(e) : (i === 2 ? coarse0(e) : null));
      if (i === 3) { m.n++; m.hit += e.hit; return; }
      const o = m[k] = m[k] || { n: 0, hit: 0 }; o.n++; o.hit += e.hit;
    });
  });
  const p = o => (o.hit + 1) / (o.n + 2);
  const global = p(all);
  const predict = e => {
    const x = exact[keyOf(e)];
    if (x && x.n >= 20) return { p: p(x), n: x.n, hit: x.hit, key: keyOf(e), level: "exact" };
    const y = c1[coarse1(e)];
    if (y && y.n >= 20) return { p: p(y), n: y.n, hit: y.hit, key: coarse1(e), level: "streak+oneWord" };
    const z = c0[coarse0(e)];
    if (z && z.n >= 20) return { p: p(z), n: z.n, hit: z.hit, key: coarse0(e), level: "streak" };
    return { p: global, n: all.n, hit: all.hit, key: "global", level: "global" };
  };
  const table = Object.keys(exact).map(k => ({ key: k, n: exact[k].n, hit: exact[k].hit, p: p(exact[k]), ci: wald(exact[k].hit, exact[k].n) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  return { exact, c1, c0, all, global, predict, table };
}
function evalH7(hist, lhb, opts) {
  const days = hist.days || [], cut = Math.max(0, days.length - (opts.holdout || HOLDOUT));
  const train = [], hold = [];
  for (let i = 0; i < days.length - 1; i++) {
    const ev = days[i].events || [], nxt = new Set((days[i + 1].events || []).map(x => x.code));
    const m = lhb[days[i].day] || {};
    ev.forEach(e => {
      if ((e.streak || 0) < 2) return;
      const l = m[e.code];
      const item = { day: days[i].day, code: e.code, streak: e.streak, oneWord: !!e.oneWord,
        lhb: groupOf(l), hit: nxt.has(e.code) ? 1 : 0 };
      (i < cut ? train : hold).push(item);
    });
  }
  const fitRes = fit(train);
  const global = fitRes.global;
  const bp = [], actual = [], preds = [], groups = {};
  hold.forEach(e => {
    const q = fitRes.predict(e);
    bp.push((q.p - e.hit) ** 2);
    preds.push(q.p); actual.push(e.hit);
    const g = groups[q.level] = groups[q.level] || { n: 0, brier: 0 };
    g.n++; g.brier += (q.p - e.hit) ** 2;
  });
  const brier = mean(bp), baseBrier = mean(hold.map(e => (global - e.hit) ** 2));
  const imp = baseBrier ? (baseBrier - brier) / baseBrier : null;
  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  hold.forEach((e, i) => { const b = Math.min(9, Math.max(0, Math.floor(preds[i] * 10))); bins[b].n++; bins[b].p += preds[i]; bins[b].y += e.hit; });
  const ece = hold.length ? bins.reduce((s, b) => s + (b.n ? Math.abs(b.p / b.n - b.y / b.n) * b.n / hold.length : 0), 0) : null;
  const half = Math.floor(hold.length / 2);
  const hb = (arr) => { const b = mean(arr.map(e => (global - e.hit) ** 2)), m = mean(arr.map(e => (fitRes.predict(e).p - e.hit) ** 2)); return b ? (b - m) / b : null; };
  const h1 = hb(hold.slice(0, half)), h2 = hb(hold.slice(half));
  const ok = hold.length >= 500 && imp != null && imp >= 0.05 && ece != null && ece <= 0.05 && h1 != null && h1 > 0 && h2 != null && h2 > 0;
  return { n: { train: train.length, hold: hold.length }, brier: brier, baseBrier: baseBrier, improvement: imp,
    ece: ece, halves: [h1, h2], status: hold.length < 100 ? "insufficient" : (ok ? "passed" : "failed"),
    failed: [hold.length < 500 ? "hold n<500" : null, (imp == null || imp < 0.05) ? "Brier 改善<5%" : null,
      (ece == null || ece > 0.05) ? "ECE>5pp" : null, (h1 == null || h1 <= 0 || h2 == null || h2 <= 0) ? "两半不同为正" : null].filter(Boolean),
    table: fitRes.table, groups: groups, global: global };
}

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--eval", "--json", "--apply", "--hist", "--lhb-dir", "--holdout", "--help", "-h"];
  const USAGE = "用法：node tools/lhb_lhb_study.js --eval [--json] [--apply] [--hist=...] [--lhb-dir=...] [--holdout=100]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const APPLY = CF.has(argv, "--apply"), JSONOUT = CF.has(argv, "--json");
  const histPath = CF.value(argv, "--hist", HIST);
  const lhbDir = CF.value(argv, "--lhb-dir", LHB_DIR);
  const holdout = parseInt(CF.value(argv, "--holdout", "100"), 10) || HOLDOUT;
  const hist = readJson(histPath, null);
  if (!hist || !hist.days || !hist.days.length) { console.error("✗ 读不到 market_hist：" + histPath); process.exit(2); }
  const lhb = loadLhb();
  if (Object.keys(lhb).length < 100) console.warn("⚠ LHB 历史只有 " + Object.keys(lhb).length + " 天");
  const h6 = evalH6(hist, lhb, { holdout: holdout });
  const h7 = evalH7(hist, lhb, { holdout: holdout });
  const out = { schema: SCHEMA, asOf: new Date().toISOString(), from: hist.from, to: hist.to,
    data: { days: hist.days.length, events: hist.events, failPct: hist.failPct, listed: hist.listed, ok: hist.ok,
      lhbDays: Object.keys(lhb).length }, h6: h6, h7: h7 };
  if (APPLY) writeJson(OUT, out);
  if (JSONOUT) console.log(JSON.stringify(out, null, 1));
  else {
    console.log("=== H6 龙虎榜确认（" + hist.from + " ~ " + hist.to + "）===");
    console.log("数据 " + hist.days.length + " 天 / 事件 " + hist.events + " / fail " + (hist.failPct * 100).toFixed(2) + "% / LHB " + Object.keys(lhb).length + " 天");
    ["h6", "h6b"].forEach(k => {
      const x = h6[k];
      console.log((k === "h6" ? "机构 orgNet" : "榜内 net") + "：" + x.status + " · pos " + (x.rate.pos == null ? "—" : (x.rate.pos * 100).toFixed(1) + "%") + "(n=" + x.n.pos + ") vs nonpos " + (x.rate.nonpos == null ? "—" : (x.rate.nonpos * 100).toFixed(1) + "%") + "(n=" + x.n.nonpos + ") · diff " + (x.diff == null ? "—" : (x.diff * 100).toFixed(1) + "pp") + " · t=" + (x.t == null ? "—" : x.t.toFixed(2)) + " · 覆盖 " + (x.coverage * 100).toFixed(0) + "%" + (x.failed.length ? " · 未过 " + x.failed.join(",") : ""));
    });
    console.log("=== H7 校准概率 ===");
    console.log(h7.status + " · train " + h7.n.train + " / hold " + h7.n.hold + " · Brier " + h7.brier.toFixed(4) + " vs " + h7.baseBrier.toFixed(4) + "（改善 " + (h7.improvement * 100).toFixed(1) + "%）· ECE " + (h7.ece * 100).toFixed(1) + "pp · 两半 " + h7.halves.map(x => (x == null ? "—" : (x * 100).toFixed(1) + "%")).join("/") + (h7.failed.length ? " · 未过 " + h7.failed.join(",") : ""));
  }
}

module.exports = { evalH6: evalH6, evalH7: evalH7, fit: fit };
