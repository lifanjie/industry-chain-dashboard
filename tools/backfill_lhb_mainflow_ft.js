#!/usr/bin/env node
/* =============================================================================
 * backfill_lhb_mainflow_ft.js — 用 FTShare `stock_capital_flows` 回填「涨停池当日主力净流入」（2026-11-08）
 *
 * 为什么单独存一份：`data/lhb/hist/` 是**冻结的历史池**，上一次把 mainFlow 注入 hist 后
 *   一次全量重建就全没了（2026-11-08 实测 16,822 行里覆盖 0%）⇒ 这次落**独立联接表**
 *   `data/lhb/flow_hist/YYYYMMDD.json`（{code: net_inflow_main}），hist 重建不影响它。
 *
 * 取数：FTShare 免费接口，**逐日逐只**（实测 `?date=&symbol=` 对 2026-06 的历史日也有效）；
 *   不带 symbol 的 `?date=` 只回 200 行（分页上限），所以按池内代码逐只取。
 *
 * 用法：
 *   node tools/backfill_lhb_mainflow_ft.js --stats              # 只看覆盖（只读）
 *   node tools/backfill_lhb_mainflow_ft.js --days=5 --apply     # 回填最近 5 个交易日
 *   node tools/backfill_lhb_mainflow_ft.js --from=2025-11-03 --to=2026-11-06 --apply
 *   node tools/backfill_lhb_mainflow_ft.js --all --dry          # 只打印计划
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");
const { DATA } = require("../data_root.js");
const H = require("../src/server/lhb_history.js");
const CF = require("../src/shared/cli_flags.js");

const DIR = path.join(DATA, "lhb", "flow_hist");
const BASE = "https://market.ft.tech/gateway/api/v1/market/data";
const USAGE = "用法：node tools/backfill_lhb_mainflow_ft.js [--all|--days=N|--from=YYYY-MM-DD --to=YYYY-MM-DD] [--apply] [--dry] [--force] [--conc=6] [--pace=80] [--stats] [--json]";

const d8 = day => String(day || "").replace(/\D/g, "").slice(0, 8);
const fileOf = day => path.join(DIR, d8(day) + ".json");
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return null; } };

function httpGet(url, key) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { FTSHARE_API_KEY: key, "Content-Type": "application/json" }, timeout: 30000 }, res => {
      let body = ""; res.setEncoding("utf8");
      res.on("data", c => body += c);
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error("HTTP " + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error("JSON parse")); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 取一页（page_size=500，接口上限）；失败重试 3 次带退避 —— 并发高时偶发 5xx/限流 */
async function getPage(day, page, key, tries) {
  const n = tries == null ? 3 : tries;
  for (let i = 0; i < n; i++) {
    try {
      const j = await httpGet(BASE + "/stock-capital-flows?date=" + d8(day) + "&page=" + page + "&page_size=500", key);
      const d = j && j.data;
      if (d && Array.isArray(d.records)) return d;
      throw new Error("bad shape");
    } catch (e) {
      if (i === n - 1) return null;
      await sleep(300 * Math.pow(3, i));
    }
  }
  return null;
}

/** 一天的**全市场**主力净流入 → {code: net_inflow_main}；逐页拉（11 页/天，比逐只少 10 倍请求） */
async function dayFlow(day, key, o) {
  const opt = o || {};
  const first = await getPage(day, 1, key);
  if (!first) return { ok: false, rows: null, error: "第 1 页取不到" };
  const map = {};
  const take = d => (d.records || []).forEach(r => {
    const c = String(r.symbol || "").replace(/[^0-9]/g, "").slice(0, 6);
    const v = r.net_inflow_main == null ? null : +r.net_inflow_main;
    if (c && v != null && isFinite(v)) map[c] = v;
  });
  take(first);
  const pages = Math.max(1, Math.min(60, +(first.pages || 1)));
  const conc = Math.max(1, opt.conc || 2);
  for (let p = 2; p <= pages; p += conc) {
    const batch = [];
    for (let k = p; k < Math.min(p + conc, pages + 1); k++) batch.push(k);
    const res = await Promise.all(batch.map(k => getPage(day, k, key)));
    let bad = 0;
    res.forEach(d => { if (!d) bad++; else take(d); });
    if (bad) return { ok: false, rows: null, error: "第 " + batch.join(",") + " 页取不到" };
    await sleep(Math.max(0, opt.pace == null ? 120 : opt.pace));
  }
  return { ok: true, rows: map, pages: pages };
}

/** 逐只取当日 net_inflow_main（单只核对用；批量请用 dayFlow） */
async function flowOf(day, code, key, tries) {
  const bare = String(code).replace(/[^0-9]/g, "");
  const sym = bare + (/^(6|9)/.test(bare) ? ".SH" : ".SZ");
  const n = tries == null ? 3 : tries;
  for (let i = 0; i < n; i++) {
    try {
      const j = await httpGet(BASE + "/stock-capital-flows?date=" + d8(day) + "&symbol=" + sym, key);
      const rec = j && j.data && (Array.isArray(j.data) ? j.data : j.data.records);
      const row = Array.isArray(rec) ? rec[0] : null;
      if (!row || row.net_inflow_main == null) return null;
      const v = +row.net_inflow_main;
      return isFinite(v) ? v : null;
    } catch (e) {
      if (i === n - 1) return null;
      await sleep(300 * Math.pow(3, i));
    }
  }
  return null;
}

function codesOf(day) {
  return ((day && day.rows) || []).filter(r => r && r.code && !r.isBse).map(r => String(r.code));
}

function coverage() {
  const days = H.list();
  const out = { days: 0, have: 0, rows: 0, expect: 0, worst: [] };
  days.forEach(d => {
    const f = readJson(fileOf(d.day));
    const codes = codesOf(d);
    if (!codes.length) return;
    out.days++; out.expect += codes.length;
    if (!f || !f.rows) { out.worst.push({ day: d.day, pct: 0 }); return; }
    const n = codes.filter(c => f.rows[c] != null).length;
    out.rows += n; out.have++;
    if (n / codes.length < 0.9) out.worst.push({ day: d.day, pct: n / codes.length });
  });
  out.pct = out.expect ? out.rows / out.expect : null;
  out.worst = out.worst.slice(-10);
  return out;
}

async function run(days, o) {
  const key = process.env.FTSHARE_API_KEY;
  if (!key) { console.error("✗ 缺 FTSHARE_API_KEY（在 .env 里；先 `set -a; . ./.env; set +a`）"); process.exit(2); }
  const t0 = Date.now();
  let doneDays = 0, wroteRows = 0, failed = 0, skipped = 0;
  for (let i = 0; i < days.length; i++) {
    const d = days[i], codes = codesOf(d);
    if (!codes.length) continue;
    const target = fileOf(d.day);
    const old = readJson(target);
    if (old && old.rows && !o.force) {
      const have = codes.filter(c => old.rows[c] != null).length;
      if (have / codes.length >= 0.9) { skipped++; continue; }
    }
    if (o.dry) { console.log("· 计划 " + d.day + "：" + codes.length + " 只"); continue; }
    const got = await dayFlow(d.day, key, o);
    if (!got.ok) { console.log("✗ " + d.day + " " + got.error + "（整天不写，重跑即可续）"); continue; }
    const rows = {};
    codes.forEach(c => { if (got.rows[c] != null) rows[c] = got.rows[c]; });
    const bad = codes.length - Object.keys(rows).length;
    failed += bad;
    if (o.apply) {
      /* 失败超过 20% 不落盘（宁可重跑，也不要一张半截的联接表） */
      if (bad / codes.length > 0.2) { console.log("✗ " + d.day + " 失败 " + bad + "/" + codes.length + " >20% ⇒ 不写"); continue; }
      fs.mkdirSync(DIR, { recursive: true });
      const obj = { schema: 1, day: d.day, source: "ftshare:stock_capital_flows", asOf: new Date().toISOString(),
        field: "net_inflow_main", count: Object.keys(rows).length, fail: bad, rows: rows };
      const tmp = target + "." + process.pid + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(obj), "utf8");
      fs.renameSync(tmp, target);
    }
    wroteRows += Object.keys(rows).length; doneDays++;
    if ((i + 1) % 10 === 0 || i === days.length - 1) {
      console.log("· " + (i + 1) + "/" + days.length + " 天 · 累计 " + wroteRows + " 行 · 失败 " + failed +
        " · " + ((Date.now() - t0) / 1000).toFixed(0) + "s");
    }
  }
  return { ok: true, days: doneDays, rows: wroteRows, failed: failed, skipped: skipped, dry: !!o.dry,
    sec: Math.round((Date.now() - t0) / 1000) };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const g = CF.apply(argv, ["--all", "--days", "--from", "--to", "--apply", "--dry", "--force", "--conc", "--pace", "--stats", "--json", "--help", "-h"], USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--help") || CF.has(argv, "-h")) { console.log(USAGE); process.exit(0); }
  if (CF.has(argv, "--stats")) {
    const c = coverage();
    if (CF.has(argv, "--json")) console.log(JSON.stringify(c, null, 1));
    else {
      console.log("=== flow_hist 覆盖 ===");
      console.log("历史 " + c.days + " 天 · 有档案 " + c.have + " 天 · 行 " + c.rows + "/" + c.expect +
        "（" + (c.pct == null ? "—" : (c.pct * 100).toFixed(1) + "%") + "）");
      if (c.worst.length) console.log("覆盖 <90% 的最近几天：" + c.worst.map(x => x.day + " " + (x.pct * 100).toFixed(0) + "%").join(" · "));
    }
    process.exit(0);
  }
  let days = H.list();
  if (!CF.has(argv, "--all")) {
    const from = CF.value(argv, "--from", ""), to = CF.value(argv, "--to", "");
    const n = parseInt(CF.value(argv, "--days", "0"), 10);
    if (from || to) days = days.filter(d => (!from || d.day >= from) && (!to || d.day <= to));
    else if (n > 0) days = days.slice(-n);
    else days = days.slice(-5);
  }
  const o = { apply: CF.has(argv, "--apply"), dry: CF.has(argv, "--dry") || !CF.has(argv, "--apply"),
    force: CF.has(argv, "--force"), conc: Math.max(1, parseInt(CF.value(argv, "--conc", "6"), 10) || 6),
    pace: Math.max(0, parseInt(CF.value(argv, "--pace", "80"), 10) || 80) };
  run(days, o).then(r => {
    console.log((r.dry ? "（dry-run）" : "✓") + " 天 " + r.days + " · 行 " + r.rows + " · 失败 " + r.failed + " · 跳过 " + r.skipped + " · " + r.sec + "s");
    process.exit(0);
  }).catch(e => { console.error("✗ " + (e && e.message || e)); process.exit(1); });
}

module.exports = { flowOf: flowOf, dayFlow: dayFlow, codesOf: codesOf, coverage: coverage, DIR: DIR };
