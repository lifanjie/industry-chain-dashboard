#!/usr/bin/env node
/* =============================================================================
 * lhb_prob_monitor.js — H7b 校准概率的前瞻复核（2026-11-06 新增）
 *
 * 预注册：docs/lhb_prob_monitor.md（2026-11-09 起 100 个交易日；**不重新拟合** H7b 表）。
 * 每天 21:00 由 `lhb_archive.captureDay(..., syncHistory:true)` 调用 capture：
 *   · 用**冻结的** data/lhb/prob_eval.json 概率表，给当日 streak≥2 的涨停股记 p；
 *   · 同时用**今天**的涨停池给上一份预测打 hit（次日是否仍涨停）；
 *   · 写 data/lhb/prob_forward/YYYYMMDD.json。
 * `--eval` 只读前瞻文件，报已收集天数 / Brier / ECE；不足 100 天只报 collecting。
 *
 * ⚠ 不重新拟合、不改分箱、不改 α、不把前瞻结果拿回去调表。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");
const T = require("../shared/trading_days.js");
const STORE = require("../shared/lhb_store.js");
const A = require("./lhb_analysis.js");
const CF = require("../shared/cli_flags.js");

const TABLE = path.join(DATA, "lhb", "prob_eval.json");
const DIR = path.join(DATA, "lhb", "prob_forward");
const SCHEMA = 1;
const HOLDOUT_MIN_DAYS = 100, HOLDOUT_MIN_ROWS = 500;

const readJson = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } };
function writeJson(p, o) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + "." + process.pid + "." + Math.random().toString(16).slice(2, 8) + ".tmp";
  try { fs.writeFileSync(tmp, JSON.stringify(o), "utf8"); fs.renameSync(tmp, p); }
  catch (e) { try { fs.unlinkSync(tmp); } catch (x) { } throw e; }
}
const fileOf = day => path.join(DIR, String(day).replace(/\D/g, "").slice(0, 8) + ".json");
function list() {
  try { return fs.readdirSync(DIR).filter(n => /^\d{8}\.json$/.test(n)).sort(); } catch (e) { return []; }
}
function oneWord(r) {
  return /一字/.test(String((r && (r.qType || r.limitUpType)) || ""));
}
function binOf(r) {
  const s = r.streak != null ? r.streak : r.lbc;
  if (s == null || s < 1) return null;
  const sb = s >= 5 ? ">=5" : String(s);
  return { streak: s, oneWord: oneWord(r), key: sb + "|" + (oneWord(r) ? "Y" : "N") };
}
function predictRows(rows, table) {
  const by = {}; (table || []).forEach(x => { by[x.key] = x; });
  return (rows || []).map(r => {
    const b = binOf(r);
    if (!b) return null;
    const c = by[b.key] || null;
    return { code: r.code, name: r.name, streak: b.streak, oneWord: b.oneWord, bin: b.key,
      p: c ? c.p : null, n: c ? c.n : 0, ci: c ? c.ci : null, hit: null };
  }).filter(Boolean);
}
function capture(day, opts) {
  const o = opts || {};
  const d = String(day).slice(0, 10);
  const t = readJson(TABLE, null);
  if (!t || !t.table || t.status !== "passed") return { ok: false, error: "H7b prob_eval 未通过/缺失" };
  const s = STORE.load(d);
  if (!s || !s.zt || !s.zt.rows || !s.zt.rows.length) return { ok: false, error: "无当日涨停存档" };

  /* ① 先给上一份预测打 hit（今天是否仍在涨停池）；只写当时 p 有效且尚未打标的行 */
  const prevs = list().map(n => n.slice(0, 8)).filter(x => x < d.replace(/\D/g, "").slice(0, 8));
  const prev = prevs.length ? prevs[prevs.length - 1] : null;
  let labeled = 0;
  if (prev) {
    const pf = readJson(fileOf(prev), null);
    if (pf && Array.isArray(pf.rows)) {
      const cur = new Set(s.zt.rows.map(r => r.code));
      let ch = false;
      pf.rows.forEach(r => { if (r.hit == null && r.p != null) { r.hit = cur.has(r.code) ? 1 : 0; ch = true; labeled++; } });
      if (ch && o.apply) writeJson(fileOf(prev), pf);
    }
  }

  const target = fileOf(d);
  if (!o.force && fs.existsSync(target)) return { ok: true, day: d, skipped: true, labeled: labeled, file: target };
  const rows = predictRows(s.zt.rows, t.table);
  /* ★ v2：同一份前瞻里再记当前模型（stats.probV2）的概率，60 天后按同一判据复核；失败不影响旧 H7b 记录 */
  try {
    const pv = (readJson(path.join(DATA, "lhb", "stats.json"), null) || {}).probV2;
    if (pv && pv.model) { const PM = require("./lhb_prob_model.js"), BR = require("./lhb_events.js").breadthOf(s.zt.rows); rows.forEach((x, i) => { const pr = PM.predictOne(pv.model, PM.liveEventOf(s.zt.rows[i], BR)); if (pr && pr.p != null) { x.p2 = pr.p; x.sampleTo = pv.to; } }); }
  } catch (e) { /* v2 不可用就不记 */ }
  const obj = { schema: SCHEMA, day: d, asOf: new Date().toISOString(),
    table: { from: t.from, to: t.to, status: t.status, brier: t.brier, ece: t.ece },
    rows: rows, count: rows.length };
  if (o.apply) writeJson(target, obj);
  return { ok: true, day: d, applied: !!o.apply, count: rows.length, labeled: labeled, file: target };
}

/* 只读前瞻文件；p 无效/未打标的行不计 */
function evalRows(files) {
  const rows = []; let days = 0;
  (files || []).forEach(f => {
    const j = readJson(f, null);
    if (!j || !Array.isArray(j.rows)) return;
    const valid = j.rows.filter(r => r.p != null && r.hit != null);
    if (!valid.length) return;
    days++;
    valid.forEach(r => rows.push(r));
  });
  const n = rows.length;
  const brier = n ? rows.reduce((s, r) => s + (r.p - r.hit) ** 2, 0) / n : null;
  const t = readJson(TABLE, null), global = t && t.global;
  const base = n && global != null ? rows.reduce((s, r) => s + (global - r.hit) ** 2, 0) / n : null;
  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  rows.forEach(r => { const b = Math.min(9, Math.max(0, Math.floor(r.p * 10))); bins[b].n++; bins[b].p += r.p; bins[b].y += r.hit; });
  const ece = n ? bins.reduce((s, b) => s + (b.n ? Math.abs(b.p / b.n - b.y / b.n) * b.n / n : 0), 0) : null;
  const half = Math.floor(rows.length / 2);
  const hb = arr => {
    if (!arr.length || global == null) return null;
    const b = arr.reduce((s, r) => s + (global - r.hit) ** 2, 0) / arr.length;
    const m = arr.reduce((s, r) => s + (r.p - r.hit) ** 2, 0) / arr.length;
    return b ? (b - m) / b : null;
  };
  const imp = base ? (base - brier) / base : null;
  const h1 = hb(rows.slice(0, half)), h2 = hb(rows.slice(half));
  const collecting = days < HOLDOUT_MIN_DAYS || n < HOLDOUT_MIN_ROWS;
  const ok = !collecting && imp != null && imp >= 0.05 && ece != null && ece <= 0.05 && h1 != null && h1 > 0 && h2 != null && h2 > 0;
  return { schema: 1, asOf: new Date().toISOString(), days: days, n: n, brier: brier, baseBrier: base, improvement: imp,
    ece: ece, halves: [h1, h2], remainingDays: Math.max(0, HOLDOUT_MIN_DAYS - days),
    status: collecting ? "collecting" : (ok ? "passed" : "failed"),
    failed: collecting ? [] : [n < HOLDOUT_MIN_ROWS ? "n<500" : null, (imp == null || imp < 0.05) ? "Brier 改善<5%" : null,
      (ece == null || ece > 0.05) ? "ECE>5pp" : null, (h1 == null || h1 <= 0 || h2 == null || h2 <= 0) ? "两半不同为正" : null].filter(Boolean) };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--capture", "--day", "--apply", "--force", "--eval", "--json", "--help", "-h"];
  const USAGE = "用法：node src/server/lhb_prob_monitor.js --capture [--day=YYYY-MM-DD] [--apply] [--force] | --eval [--json]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const JSONOUT = CF.has(argv, "--json");
  if (CF.has(argv, "--capture")) {
    const day = CF.value(argv, "--day", T.last() || new Date().toISOString().slice(0, 10));
    const r = capture(day, { apply: CF.has(argv, "--apply"), force: CF.has(argv, "--force") });
    if (JSONOUT) console.log(JSON.stringify(r, null, 1));
    else console.log(r.ok ? (r.skipped ? "已存在（" + r.file + "）" : (r.applied ? "✓ 写 " + r.count + " 行 → " + r.file : "dry-run：" + r.count + " 行（加 --apply 落盘）")) : "✗ " + r.error);
    process.exit(r.ok ? 0 : 1);
  }
  if (CF.has(argv, "--eval")) {
    const files = list().map(n => path.join(DIR, n));
    const r = evalRows(files);
    if (JSONOUT) console.log(JSON.stringify(r, null, 1));
    else console.log("前瞻复核：" + r.status + " · " + r.days + "/" + HOLDOUT_MIN_DAYS + " 天 · " + r.n + " 行" +
      (r.status === "collecting" ? "（还差 " + r.remainingDays + " 天）" : " · Brier " + r.brier.toFixed(4) + " vs " + r.baseBrier.toFixed(4) + " · 改善 " + (r.improvement * 100).toFixed(1) + "% · ECE " + (r.ece * 100).toFixed(1) + "pp"));
    process.exit(0);
  }
  console.error(USAGE); process.exit(2);
}

module.exports = { capture: capture, evalRows: evalRows, predictRows: predictRows, binOf: binOf, DIR: DIR, TABLE: TABLE };
