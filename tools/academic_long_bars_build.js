#!/usr/bin/env node
"use strict";

/* academic_long_bars_build.js — 用 academic-research 8787 的日K（AKShare 腾讯前复权 qfq，count=640）生成
 * “640 根长历史底座”的**候选文件**（daily_bars_long 结构），默认写到临时候选目录，不覆盖生产文件。
 *
 * 背景：现 <DATA>/daily_bars_long.js 由 src/fetch/bars_fetch.js 生成（腾讯 newfqkline）。本工具是
 *       “数据源替换为 academic-research”的候选生成器：取数走 GET {ACADEMIC_API_BASE}/api/v1/realtime/kline，
 *       口径与 bars_fetch.pack() 相同（**位置对齐**：每只自身最后 n 行按位；价格 r2 两位小数；
 *       成交量 Math.round，688/689 按底座既有习惯 ×100 为“股”、其余为“手”；不足 n 根前向补 null/0；
 *       y0=当年首个交易日 close、ld=末行日期），输出结构同 bars_fetch.renderBars()（DATES_LONG /
 *       BARS_META_LONG / DAILY_BARS_LONG + window.* + module.exports）。
 *
 * 为什么默认只写候选、不覆盖生产：新底座尚未切换；且“按日期对齐（停牌日留 null）”的模式会改变
 * 停牌股的数组位置，现消费者（picks_load.ymdOfCode / picks_factors.charAt / backtest_core 前瞻日）尚不能
 * 安全接受中间 null（见 academic-research 第 45 轮审查）。本工具只实现位置对齐模式（与现底座同口径）。
 *
 * 用法：
 *   node tools/academic_long_bars_build.js --sample 48 --out <file> [--conc 4] [--json]
 *   node tools/academic_long_bars_build.js --pool --out <file> [--conc 4]          # 全池（默认 <DATA>/daily_bars_long.js 的代码）
 *   node tools/academic_long_bars_build.js --codes 600519,000001 --out <file>
 *   --rows-dir <dir>：逐只原始 rows 缓存（默认 <out 所在目录>/rows）；再次运行自动跳过已缓存、可断点续跑；
 *                    --refetch 忽略已有 rows 缓存重取（覆盖缓存）。
 *   --allow-partial：有失败时仍写出（只含成功代码）；默认有失败则不写、退出码 2（重跑即可续传）。
 *   --dates-from base|rows（默认 base）：base=沿用现底座 DATES_LONG（同日候选/对比）；rows=由本次取到的 rows 推导
 *        交易日历（与 bars_fetch 同规则：各股尾部日期并集、保留覆盖 ≥50% 标的的日期、取最后 640 个；不足 640 报错不写）。
 *        跨交易日做“每日刷新”时用 rows（现底座的 DATES_LONG 还是昨天的）。
 *   环境：ACADEMIC_API_BASE（默认 http://127.0.0.1:8787）、ACADEMIC_API_KEY 或 ACADEMIC_API_KEY_FILE
 *        （只用于请求头 x-api-key，不打印、不落盘、不写入候选文件）。
 *   保护：--out 不允许指向 <DATA>/daily_bars_long.js 或 <DATA>/daily_bars.js（生产文件）；写盘为临时文件+rename。
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const http = require("http");
const https = require("https");

const DATA = require("../data_root.js").DATA;
const LONG_N = 640;
const r2 = (v) => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;
const isStar = (code) => /^68[89]/.test(code);
function symOf(code) { return (/^6/.test(code) ? "sh" : /^(0|3)/.test(code) ? "sz" : "bj") + code; }
function isoLocal(d) {
  const t = d || new Date();
  const off = -t.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  return t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate()) + "T" + pad(t.getHours()) + ":" + pad(t.getMinutes()) + ":" + pad(t.getSeconds()) + sign + pad(off / 60) + ":" + pad(off % 60);
}

/* 日历对齐打包（R74 起；与 bars_fetch.pack() 同口径）：下标 i ↔ dates[i]（DATES_LONG），
 * 停牌/缺失日 c/o/h/l=null、v=0（不再把每只股票自己的最后 n 行按位压缩，否则停牌股会与日历错位）。
 * rows 需按 date 升序；不在 dates 窗口内的老行忽略（仅取最后 n 个交易日窗口）。 */
function buildSeries(rows, dates, code) {
  const n = dates.length; const mult = isStar(code) ? 100 : 1;
  const idx = Object.create(null);
  for (let i = 0; i < n; i++) { const d = String(dates[i]).slice(0, 10); if (idx[d] === undefined) idx[d] = i; }
  const c = new Array(n).fill(null); const o = new Array(n).fill(null); const h = new Array(n).fill(null); const l = new Array(n).fill(null); const v = new Array(n).fill(0);
  let hits = 0;
  for (const r of rows) {
    const d = String(r.date || "").slice(0, 10);
    const i = idx[d];
    if (i === undefined) continue;
    c[i] = r2(r.close); o[i] = r2(r.open); h[i] = r2(r.high); l[i] = r2(r.low);
    v[i] = r.volume == null ? 0 : Math.round(r.volume * mult);
    hits++;
  }
  const year = new Date().getFullYear() + "-01-01";
  let y0 = null;
  for (const r of rows) { if (r.date >= year) { y0 = r2(r.close); break; } }
  const ld = rows.length ? rows[rows.length - 1].date : null;
  return { series: { c, o, h, l, v, y0, ld }, hits };
}

function renderBars(outFile, dates, bars, meta) {
  const codes = Object.keys(bars);
  const lines = codes.map((c) => {
    const b = bars[c]; const j = (a) => JSON.stringify(a);
    return '"' + c + '":{"c":' + j(b.c) + ',"v":' + j(b.v) + ',"o":' + j(b.o) + ',"h":' + j(b.h) + ',"l":' + j(b.l) + ',"y0":' + (b.y0 == null ? "null" : b.y0) + ',"ld":' + (b.ld ? '"' + b.ld + '"' : "null") + "}";
  });
  return "/* daily_bars_long.js — 日线缓存候选（由 academic_long_bars_build.js 于 " + meta.gen + " 生成；数据源：academic-research 8787 realtime/kline 前复权 qfq）\n" +
    " * 股票数 " + codes.length + " | c=最近 " + LONG_N + " 个交易日收盘价(升序)  v=最近 " + LONG_N + " 个交易日成交量  y0=年初首个交易日收盘价  ld=该股末根 K 线的日期\n" +
    " * o/h/l=开/高/低（与 c 同长，两位小数同 bars_fetch.pack 口径）；688/689 的 v 沿底座习惯 ×100 为“股”、其余为“手”\n" +
    " * 位置对齐（每只自身最后 " + LONG_N + " 行按位，与现底座 pack() 同口径）；不足 " + LONG_N + " 根前向补 null(c/o/h/l) / 0(v)\n" +
    " * DATES_LONG=最近 " + dates.length + " 个**真实交易日**（升序，沿用现底座日历；R74 起为日历对齐：停牌/缺失日 c/o/h/l=null、v=0，下标 i ↔ DATES_LONG[i]）\n" +
    " * 候选文件（meta.candidate=true）：不是生产 daily_bars_long.js；切换需另行确认。 */\n" +
    "const DATES_LONG = " + JSON.stringify(dates) + ";\n" +
    "const BARS_META_LONG = " + JSON.stringify(meta) + ";\n" +
    "const DAILY_BARS_LONG = {\n" + lines.join(",\n") + "\n};\n" +
    'if (typeof window !== "undefined") { window.DAILY_BARS_LONG = DAILY_BARS_LONG; window.BARS_META_LONG = BARS_META_LONG; window.DATES_LONG = DATES_LONG; }\n' +
    'if (typeof module !== "undefined" && module.exports) module.exports = { DAILY_BARS_LONG: DAILY_BARS_LONG, BARS_META_LONG: BARS_META_LONG, DATES_LONG: DATES_LONG };\n';
}

/* 读取已有底座文件里的 DATES_LONG（以及可选地读 DAILY_BARS_LONG 的代码清单）；vm 沙箱，不用 eval。 */
function loadExistingLong(file) {
  const sb = {}; sb.window = sb; sb.self = sb; sb.globalThis = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(file, "utf8"), sb, { timeout: 180000 });
  if (!Array.isArray(sb.DATES_LONG) || !sb.DATES_LONG.length) throw new Error("底座文件缺少 DATES_LONG：" + file);
  return { dates: sb.DATES_LONG.slice(), bars: sb.DAILY_BARS_LONG || null };
}

function assertSafeOut(out, dataDir) {
  const abs = path.resolve(out);
  const prod = [path.join(dataDir, "daily_bars_long.js"), path.join(dataDir, "daily_bars.js")].map((p) => path.resolve(p));
  if (prod.indexOf(abs) >= 0) throw new Error("拒绝写入生产底座文件（请用候选路径，如 <DATA>/academic_long_bars_candidate/…）：" + abs);
  return abs;
}

function readKey(env) {
  if (env.ACADEMIC_API_KEY) return String(env.ACADEMIC_API_KEY).trim();
  if (env.ACADEMIC_API_KEY_FILE) return fs.readFileSync(env.ACADEMIC_API_KEY_FILE, "utf8").trim();
  return "";
}

function fetchKline(apiBase, key, code, count, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(apiBase + "/api/v1/realtime/kline?code=" + encodeURIComponent(symOf(code)) + "&period=day&count=" + encodeURIComponent(count));
    if (process.env.ACADEMIC_BARS_PRIMARY === "1") u.searchParams.set("prefer", "akshare_sina");
    const mod = u.protocol === "https:" ? https : http;
    const t0 = Date.now();
    const req = mod.get({ host: u.hostname, port: u.port || (u.protocol === "https:" ? 443 : 80), path: u.pathname + u.search, headers: { accept: "application/json", "x-api-key": key } }, (res) => {
      let b = ""; res.on("data", (c) => (b += c));
      res.on("end", () => {
        let j = null; try { j = JSON.parse(b); } catch (e) { /* 非 JSON */ }
        if (res.statusCode !== 200 || !j || j.ok !== true || !j.data || !Array.isArray(j.data.rows)) {
          const e = (j && j.error) || {}; return reject(new Error("status=" + res.statusCode + " " + (e.code || "") + " " + String(e.message || "").slice(0, 160)));
        }
        if (j.meta?.stale || j.data.code !== symOf(code) || j.data.adj !== "qfq" || j.data.units?.volume !== "手(100股)") {
          return reject(new Error("日线快照过期或证券、复权、成交量口径不匹配"));
        }
        const rows = j.data.rows.slice().filter((r) => r && r.date).sort((a, b2) => a.date < b2.date ? -1 : a.date > b2.date ? 1 : 0);
        if (!rows.length) return reject(new Error("空 rows"));
        resolve({ rows, ms: Date.now() - t0, cache: j.meta && j.meta.cache });
      });
    });
    req.on("error", reject);
    req.setTimeout(timeoutMs || 90000, () => req.destroy(new Error("timeout")));
  });
}

const BOOL = ["pool", "json", "help", "refetch", "allow-partial"];
const KNOWN = ["codes", "codes-file", "pool", "out", "rows-dir", "conc", "sample", "limit", "refetch", "allow-partial", "json", "help", "dates-from"];
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") { out.help = true; continue; }
    if (a.startsWith("--")) {
      const k = a.slice(2);
      if (KNOWN.indexOf(k) < 0) { const e = new Error("未知参数：--" + k); e.exitCode = 2; throw e; }   /* ★ R63：未知参数按全仓 CLI 闸门约定退 2（此前退 1；test_loop_cli N248 查到） */
      if (BOOL.indexOf(k) >= 0) { out[k] = true; continue; }
      out[k] = argv[++i];
    } else out._.push(a);
  }
  return out;
}
function help() {
  console.log("用法：node tools/academic_long_bars_build.js (--pool | --codes a,b | --codes-file f) [--sample N] [--limit N] --out <候选文件> [--rows-dir dir] [--conc 4] [--refetch] [--allow-partial] [--dates-from base|rows] [--json]");
  console.log("      用 8787 realtime/kline count=640 生成位置对齐的 daily_bars_long 候选（不写生产文件）；--rows-dir 逐只缓存可断点续跑。");
  console.log("      --dates-from base（默认，沿用现底座 DATES_LONG）| rows（由取到的 rows 推导日历，跨交易日刷新用）。");
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp-" + process.pid + "-" + Date.now();
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
}

async function main(argv, deps) {
  const env = (deps && deps.env) || process.env;
  const args = parseArgs(argv || []);
  if (args.help) { help(); return 0; }
  const dataDir = (deps && deps.dataDir) || DATA;
  const baseFile = (deps && deps.baseFile) || path.join(dataDir, "daily_bars_long.js");
  const out = assertSafeOut(args.out || path.join(dataDir, "academic_long_bars_candidate", "daily_bars_long.candidate.js"), dataDir);
  const rowsDir = path.resolve(args["rows-dir"] || path.join(path.dirname(out), "rows"));
  const conc = Math.max(1, Math.min(8, parseInt(args.conc || "4", 10) || 4));
  const apiBase = env.ACADEMIC_API_BASE || "http://127.0.0.1:8787";
  const key = readKey(env);
  const base = loadExistingLong(baseFile);
  const datesFrom = String(args["dates-from"] || "base").toLowerCase();
  if (datesFrom !== "base" && datesFrom !== "rows") throw new Error("--dates-from 只支持 base | rows");
  /* base：沿用现底座 DATES_LONG（同日候选/对比用）；rows：由本次取到的 rows 推导 —— 与 bars_fetch 同规则：
   * 各股尾部日期取并集，只保留覆盖 ≥50% 标的的日期，排序后截最后 640 个（跨交易日刷新时用这一档，因为
   * 现底座的 DATES_LONG 还是昨天的日历）。推导不足 640 天直接报错（不写一份错的日历）。 */
  const datesFor = (got) => {
    if (datesFrom === "base") { const dd = base.dates.slice(); if (dd.length !== LONG_N) throw new Error("底座 DATES_LONG 长度不是 " + LONG_N + "（实际 " + dd.length + "）：" + baseFile); return dd; }
    const cnt = {};
    for (const rows of got.values()) for (const r of rows) { const d = String(r.date || "").slice(0, 10); if (d) cnt[d] = (cnt[d] || 0) + 1; }
    const need = Math.max(1, Math.floor(got.size * 0.5));
    const dd = Object.keys(cnt).filter((d) => cnt[d] >= need).sort().slice(-LONG_N);
    if (dd.length !== LONG_N) throw new Error("从 rows 推导的交易日历只有 " + dd.length + " 天（需 " + LONG_N + "；覆盖 ≥50% 标的的日期）→ 不写候选");
    return dd;
  };
  if (datesFrom === "base" && base.dates.length !== LONG_N) throw new Error("底座 DATES_LONG 长度不是 " + LONG_N + "（实际 " + base.dates.length + "）：" + baseFile);
  let dates = null; let N = LONG_N;

  let codes;
  if (args.codes) codes = String(args.codes).split(/[\s,]+/).filter(Boolean);
  else if (args["codes-file"]) codes = fs.readFileSync(args["codes-file"], "utf8").split(/[\s,]+/).filter(Boolean);
  else if (base.bars) codes = Object.keys(base.bars).sort();
  else throw new Error("无法确定代码清单：请给 --codes / --codes-file，或保证底座有 DAILY_BARS_LONG");
  codes = Array.from(new Set(codes.map((c) => String(c).trim().toLowerCase().replace(/^(sh|sz|bj)/, "")).filter((c) => /^\d{6}$/.test(c))));
  if (args.sample) { const k = Math.max(1, parseInt(args.sample, 10)); const all = codes; const idx = []; for (let i = 0; i < k; i++) idx.push(Math.floor(i * all.length / k)); codes = Array.from(new Set(idx.map((i) => all[i]))); }
  if (args.limit) codes = codes.slice(0, Math.max(0, parseInt(args.limit, 10) || 0));
  if (!codes.length) throw new Error("代码清单为空");

  fs.mkdirSync(rowsDir, { recursive: true });
  const rowsFile = (code) => path.join(rowsDir, code + ".json");
  const tryCached = (code) => {
    if (args.refetch) return null;
    try { const j = JSON.parse(fs.readFileSync(rowsFile(code), "utf8")); if (j && j.code === code && Array.isArray(j.rows) && j.rows.length) return j.rows; } catch (e) { /* 无缓存/损坏 → 重取 */ }
    return null;
  };
  const got = new Map(); const failed = []; let cached = 0; let next = 0; const t0 = Date.now();
  const fetchOne = (deps && deps.fetchOne) || ((code) => fetchKline(apiBase, key, code, N, 90000));
  async function worker() {
    while (next < codes.length) {
      const code = codes[next++];
      const hit = tryCached(code);
      if (hit) { got.set(code, hit); cached++; continue; }
      try {
        const r = await fetchOne(code);
        if (!r || !Array.isArray(r.rows) || !r.rows.length) throw new Error("空 rows");
        got.set(code, r.rows);
        atomicWrite(rowsFile(code), JSON.stringify({ code, fetchedAt: new Date().toISOString(), rows: r.rows }));
      } catch (e) { failed.push({ code, error: e && e.message ? e.message : String(e) }); if (!args.json) console.log("  ✗ " + code + " " + (e && e.message ? e.message : e)); }
      if (!args.json && ((got.size + failed.length) % 50 === 0 || got.size + failed.length === codes.length)) console.log("  progress got=" + got.size + " failed=" + failed.length + "/" + codes.length + " wall=" + ((Date.now() - t0) / 1000).toFixed(0) + "s");
    }
  }
  await Promise.all(Array.from({ length: conc }, () => worker()));

  const summary = { total: codes.length, ok: got.size, cached, failed: failed.length, bars: 0, lenStat: { eq640: 0, lt640: 0, gt640: 0 }, wallSec: Math.round((Date.now() - t0) / 1000), written: false, out };
  if (failed.length) summary.failures = failed.slice(0, 50);
  if (failed.length && !args["allow-partial"]) {
    if (args.json) console.log(JSON.stringify(summary, null, 2)); else console.log("有失败（" + failed.length + "），未写候选（重跑可续传；或 --allow-partial）：got=" + got.size + "/" + codes.length);
    return 2;
  }
  dates = datesFor(got); N = dates.length;
  const bars = {}; const lenStat = summary.lenStat;
  for (const code of codes) { const rows = got.get(code); if (!rows) continue; bars[code] = buildSeries(rows, dates, code).series; if (rows.length === N) lenStat.eq640++; else if (rows.length < N) lenStat.lt640++; else lenStat.gt640++; }
  /* meta.last = 所有取到代码里最晚的末根日期（同 bars_fetch：lastDate 取各股 last 的最大值） */
  let lastDate = dates[dates.length - 1];
  for (const rows of got.values()) { const d = rows.length ? String(rows[rows.length - 1].date || "").slice(0, 10) : ""; if (d && d > lastDate) lastDate = d; }
  const meta = { gen: isoLocal(), last: lastDate, n: LONG_N, vn: LONG_N, codes: Object.keys(bars).length, src: { academic: Object.keys(bars).length, tencent: 0, sina: 0 }, calendarN: N, calendarFirst: dates[0], calendarLast: dates[dates.length - 1], candidate: true, mode: "calendar", align: "calendar", datesFrom };
  summary.bars = Object.keys(bars).length;
  const text = renderBars(out, dates, bars, meta);
  atomicWrite(out, text);
  summary.written = true; summary.bytes = Buffer.byteLength(text);
  if (args.json) console.log(JSON.stringify(summary, null, 2));
  else console.log("候选写入：" + out + " codes=" + meta.codes + " bytes=" + summary.bytes + " | got=" + got.size + " cached=" + cached + " failed=" + failed.length + " len=" + JSON.stringify(lenStat) + " wall=" + summary.wallSec + "s");
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }).catch((e) => { console.error("[academic_long_bars_build] " + (e && e.message ? e.message : String(e))); process.exitCode = (e && e.exitCode) || 1; });   /* 未知参数 → 2（e.exitCode）；其它错误仍 1 */

module.exports = { main, parseArgs, buildSeries, renderBars, loadExistingLong, assertSafeOut, symOf, isStar, r2, LONG_N };
