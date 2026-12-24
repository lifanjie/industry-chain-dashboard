/* =============================================================================
 * academic_kline.js — `/api/kline`（批量日K → 年初首收 + 近30日收盘 + close60）的 academic 主源
 *
 * 目的（用户 2026-12-20，数据源替换第 5 阶段 + 目标①「历史数据先下载保存再高并发读」）：
 *   · 历史日K 不再每次请求都回源：每只股票取 academic-research 8787 的 `GET /api/v1/realtime/kline?code=<sym>&period=day&count=320`
 *     （ACADEMIC_KLINE_PRIMARY=1 时），把 rows（date/open/high/low/close/volume/amount/turnover）**保存到本地磁盘缓存**
 *     `<DATA>/academic_kline/<code>.json`（可用 ACADEMIC_KLINE_CACHE_DIR 覆盖；默认 TTL 6 小时，ACADEMIC_KLINE_CACHE_TTL_MS）；
 *     之后的 `/api/kline` 请求直接读本地文件（进程内 memory → 磁盘 → 回源），高并发读本地、不再打上游。
 *   · 预下载：`node tools/academic_kline_sync.js --codes 600519,000001`（见该 CLI 头注）可提前把一批股票保存到本地缓存。
 *   · 计算（与 D:\\dsh 原 `/api/kline` 返回形状一致）：`{list:[{code,firstClose,closes,close60,src:"academic-research"}]}`：
 *       firstClose = 该股 rows 中**当前自然年第一条**的 close（无当年数据则用最早一条）；closes = 最近 30 个交易日 close（升序）；
 *       close60 = rows 升序倒数第 61 条 close（不足 61 条为 null）。symbol 由 `src/shared/market_of.js` 的 symbolOf(6位) 生成。
 *   · 失败纪律：无缓存且回源失败 → serve 返回 false 且不写响应（调用方回退原 `serveKlines` 东财/腾讯链路）；
 *     磁盘有旧缓存（即使超过 TTL）而回源失败 → 可用旧数据（标记 stale，不伪造新数据）；不覆盖损坏的缓存文件。
 *   · 开关/配置（默认关）：ACADEMIC_KLINE_PRIMARY=1；ACADEMIC_API_BASE（默认 http://127.0.0.1:8787）；ACADEMIC_API_KEY 或
 *     ACADEMIC_API_KEY_FILE；ACADEMIC_KLINE_CACHE_DIR；ACADEMIC_KLINE_CACHE_TTL_MS（默认 21600000=6h）；ACADEMIC_KLINE_TIMEOUT_MS（默认 30000）；
 *     ACADEMIC_KLINE_COUNT（默认 320，范围 61–320；至少 61 才能算 close60）。
 *   · stale-while-revalidate（opt-in，ACADEMIC_KLINE_SWR=1，默认关）：磁盘缓存已过 TTL 但仍有旧数据时，
 *     立即返回旧 rows（`{cached:true, stale:true, from:"disk-swr"}`）并**后台**回源刷新（同 key 在途只一个；
 *     失败后冷却 ACADEMIC_KLINE_SWR_RETRY_MS，默认 60000ms，冷却期内不重复打上游）；回源成功才原子写盘+更新内存。
 *     回源失败不覆盖旧缓存（保留旧数据，不伪造新数据）。`force:true` 仍走阻塞回源。冷缓存（无磁盘数据）仍阻塞取数。
 * ==========================================================================*/
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { symbolOf } = require("../shared/market_of.js");

let DATA_DIR = "";
try { DATA_DIR = require("../../data_root.js").DATA || ""; } catch (e) { DATA_DIR = ""; }

const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_COUNT = 320;
const MIN_COUNT = 61;

const _mem = new Map();       /* `${dir}|${code}` -> {at, rows} */
const _inflight = new Map();
const _bg = new Map();        /* SWR 后台刷新：mk -> Promise（同一 key 只一个在途） */
const _bgFail = new Map();    /* SWR 后台刷新失败时间：mk -> ms（冷却用，避免上游故障时重复回源） */
let _keyFileCache = { path: "", value: "" };
let _stat = { fetches: 0, fetchOk: 0, fetchFail: 0, memHits: 0, diskHits: 0, staleHits: 0, lastMs: 0, lastRows: 0 };

function enabled(env) { return String((env || process.env).ACADEMIC_KLINE_PRIMARY || "") === "1"; }
function baseOf(env) { return String((env || process.env).ACADEMIC_API_BASE || DEFAULT_BASE).replace(/\/+$/, ""); }
function intOf(v, dflt, min, max) { const n = parseInt(v == null ? "" : String(v), 10); if (!isFinite(n) || n < min) return dflt; return max != null && n > max ? max : n; }
function ttlOf(env) { return intOf((env || process.env).ACADEMIC_KLINE_CACHE_TTL_MS, DEFAULT_TTL_MS, 0, 30 * 24 * 3600 * 1000); }
function swrOf(env) { return String((env || process.env).ACADEMIC_KLINE_SWR || "") === "1"; }
function swrRetryOf(env) { return intOf((env || process.env).ACADEMIC_KLINE_SWR_RETRY_MS, 60000, 0, 24 * 3600 * 1000); }
function timeoutOf(env) { return intOf((env || process.env).ACADEMIC_KLINE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 500, 180000); }
function countOf(env) { const n = parseInt((env || process.env).ACADEMIC_KLINE_COUNT == null ? "" : String((env || process.env).ACADEMIC_KLINE_COUNT), 10); if (!isFinite(n)) return DEFAULT_COUNT; return Math.min(DEFAULT_COUNT, Math.max(MIN_COUNT, n)); }
function cacheDirOf(env) {
  const e = env || process.env;
  if (e.ACADEMIC_KLINE_CACHE_DIR) return path.resolve(String(e.ACADEMIC_KLINE_CACHE_DIR));
  const base = DATA_DIR || path.join(os.tmpdir(), "dsh-data");
  return path.join(base, "academic_kline");
}
function cacheFile(dir, code6) { return path.join(dir, String(code6) + ".json"); }

function keyOf(env) {
  const e = env || process.env;
  if (e.ACADEMIC_API_KEY) return String(e.ACADEMIC_API_KEY).trim();
  const fp = e.ACADEMIC_API_KEY_FILE ? String(e.ACADEMIC_API_KEY_FILE) : "";
  if (!fp) return "";
  try {
    if (_keyFileCache.path === fp) return _keyFileCache.value;
    const v = fs.readFileSync(fp, "utf8").trim();
    _keyFileCache = { path: fp, value: v };
    return v;
  } catch (err) { return ""; }
}

function stat() { return Object.assign({}, _stat); }
function resetMemory() { _mem.clear(); _inflight.clear(); _bg.clear(); _bgFail.clear(); _keyFileCache = { path: "", value: "" }; _stat = { fetches: 0, fetchOk: 0, fetchFail: 0, memHits: 0, diskHits: 0, staleHits: 0, lastMs: 0, lastRows: 0 }; }

function getJson(urlStr, headers, timeoutMs, httpMod) {
  const lib = httpMod || (/^https:/.test(urlStr) ? https : http);
  return new Promise((resolve, reject) => {
    const req = lib.get(urlStr, { headers: headers || {} }, (r) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (r.statusCode !== 200) { reject(new Error("HTTP " + r.statusCode + " " + text.slice(0, 160))); return; }
        try { resolve(JSON.parse(text)); } catch (e) { reject(new Error("响应不是合法 JSON")); }
      });
    });
    req.on("error", reject);
    if (typeof req.setTimeout === "function") req.setTimeout(timeoutMs, () => { req.destroy(new Error("timeout after " + timeoutMs + "ms")); });
  });
}

function cleanRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) && isFinite(Number(r.close)))
    .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((r) => ({ date: r.date, open: r.open, high: r.high, low: r.low, close: Number(r.close), volume: r.volume, amount: r.amount, turnover: r.turnover == null ? null : r.turnover }));
}

async function fetchKline(code6, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const log = typeof o.log === "function" ? o.log : function () { };
  const symbol = symbolOf(code6);
  const url = baseOf(env) + "/api/v1/realtime/kline?code=" + encodeURIComponent(symbol) + "&period=day&count=" + countOf(env) + (env.ACADEMIC_BARS_PRIMARY === "1" ? "&prefer=akshare_sina" : "");
  const key = keyOf(env);
  const headers = { accept: "application/json" };
  if (key) headers["x-api-key"] = key;
  const t0 = Date.now();
  _stat.fetches += 1;
  try {
    const j = await getJson(url, headers, timeoutOf(env), o.http);
    if (!j || j.ok !== true) {
      const msg = j && j.error ? (j.error.code + ":" + j.error.message) : "ok!=true";
      throw new Error(msg);
    }
    if (env.ACADEMIC_BARS_PRIMARY === "1" && (j.meta?.stale || j.meta?.authorization !== "open-licensed" ||
        j.data?.code !== symbol || j.data?.adj !== "qfq" || j.data?.period !== "day")) throw new Error("拒绝过期或口径不一致的日线");
    const rows = cleanRows(j.data && j.data.rows);
    if (!rows.length) throw new Error("上游 kline 返回 0 行");
    _stat.fetchOk += 1; _stat.lastMs = Date.now() - t0; _stat.lastRows = rows.length;
    return rows;
  } catch (e) {
    _stat.fetchFail += 1; _stat.lastMs = Date.now() - t0;
    log("[kline-academic] 日K取数失败（" + code6 + "）：" + String(e && e.message ? e.message : e).slice(0, 160));
    return null;
  }
}

function readDisk(dir, code6) {
  try {
    const o = JSON.parse(fs.readFileSync(cacheFile(dir, code6), "utf8"));
    if (!o || o.code !== code6 || !Array.isArray(o.rows) || !o.rows.length || typeof o.fetchedAt !== "number") return null;
    const rows = cleanRows(o.rows);
    return rows.length ? { fetchedAt: o.fetchedAt, rows: rows } : null;
  } catch (e) { return null; }
}

function writeDisk(dir, code6, rows) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const target = cacheFile(dir, code6);
    const tmp = target + "." + process.pid + "." + Math.random().toString(36).slice(2, 8) + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ code: code6, fetchedAt: Date.now(), source: "academic-research", rows: rows }), "utf8");
    fs.renameSync(tmp, target);
    return true;
  } catch (e) { return false; }
}

/**
 * SWR 后台刷新（不阻塞调用方）：同 key 只允许一个在途；失败后冷却 swrRetryOf(env) 毫秒再允许重试；
 * 成功才 writeDisk + 更新内存；失败不覆盖旧缓存（旧数据继续可用）。
 */
function startBackgroundRefresh(code6, mk, o) {
  if (_inflight.has(mk) || _bg.has(mk)) return;
  const env = o.env;
  const failAt = _bgFail.get(mk) || 0;
  const retryMs = swrRetryOf(env);
  if (failAt && Date.now() - failAt < retryMs) return;
  let p;
  p = (async () => {
    try {
      const rows = await fetchKline(code6, { env: env, http: o.http, log: o.log });
      if (rows && rows.length) {
        writeDisk(o.dir, code6, rows);
        _mem.set(mk, { at: Date.now(), rows: rows });
        _bgFail.delete(mk);
      } else {
        _bgFail.set(mk, Date.now());
      }
    } catch (e) {
      _bgFail.set(mk, Date.now());
    } finally {
      if (_bg.get(mk) === p) _bg.delete(mk);
    }
  })();
  _bg.set(mk, p);
  if (p && typeof p.catch === "function") p.catch(() => { });
}

/**
 * 取某只股票日K（memory → disk(TTL) → academic 回源并落盘；回源失败时若磁盘有旧数据则用旧数据）。
 * @returns {Promise<{rows:object[], cached:boolean, stale?:boolean, from?:string}|null>}
 */
async function getRows(code6, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const dir = cacheDirOf(env);
  const ttl = ttlOf(env);
  const mk = dir + "|" + code6;
  const now = Date.now();
  if (!o.force) {
    const m = _mem.get(mk);
    if (m && now - m.at < ttl) { _stat.memHits += 1; return { rows: m.rows, cached: true, from: "memory" }; }
  }
  let staleDisk = null;
  if (!o.force) {
    const d = readDisk(dir, code6);
    if (d && now - d.fetchedAt < ttl) {
      _stat.diskHits += 1;
      _mem.set(mk, { at: d.fetchedAt, rows: d.rows });
      return { rows: d.rows, cached: true, from: "disk" };
    }
    if (d) staleDisk = d;
  }
  /* SWR（opt-in）：TTL 已过但有磁盘旧数据 → 立即返回旧数据 + 后台刷新（不再让调用方等上游） */
  if (staleDisk && swrOf(env)) {
    _stat.staleHits += 1;
    startBackgroundRefresh(code6, mk, { env: env, dir: dir, http: o.http, log: o.log });
    return { rows: staleDisk.rows, cached: true, stale: true, from: "disk-swr" };
  }
  if (_inflight.has(mk)) return _inflight.get(mk);
  const p = (async () => {
    const rows = await fetchKline(code6, Object.assign({}, o, { env: env }));
    if (rows && rows.length) {
      writeDisk(dir, code6, rows);
      _mem.set(mk, { at: Date.now(), rows: rows });
      return { rows: rows, cached: false, from: "upstream" };
    }
    const stale = readDisk(dir, code6);
    if (stale) { _stat.staleHits += 1; return { rows: stale.rows, cached: true, stale: true, from: "disk-stale" }; }
    return null;
  })();
  _inflight.set(mk, p);
  try { return await p; } finally { _inflight.delete(mk); }
}

/** 纯函数：按 D:\dsh `/api/kline` 的契约从日K rows 计算 {code, firstClose, closes(最近30), close60, src}。 */
function computeKline(code6, rows, nowMs) {
  const list = cleanRows(rows);
  if (!list.length) return null;
  const year = String(new Date(nowMs || Date.now()).getFullYear());
  const y0 = list.find((r) => String(r.date).startsWith(year));
  const closes = list.slice(-30).map((r) => r.close);
  return {
    code: String(code6),
    firstClose: y0 ? y0.close : list[0].close,
    closes: closes,
    close60: list.length > 60 ? list[list.length - 61].close : null,
    src: "academic-research",
  };
}

function parseSecids(secids) {
  const out = []; const seen = {};
  (Array.isArray(secids) ? secids : String(secids || "").split(",")).forEach((s) => {
    const m = /^[01]\.(\d{6})$/.exec(String(s).trim());
    if (m && !seen[m[1]]) { seen[m[1]] = 1; out.push(m[1]); }
  });
  return out;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length); let next = 0;
  async function worker() {
    for (;;) {
      const i = next++; if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit || 1, items.length)) }, () => worker()));
  return out;
}

/** 处理 `/api/kline`：成功写 `{list:[...], src:"academic-research"}` 返回 true；全部失败返回 false 不写响应。 */
async function serve(res, secids, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const codes = parseSecids(secids);
  if (!codes.length) return false;
  const results = await mapLimit(codes, o.concurrency || 2, async (code6) => {
    const r = await getRows(code6, { env: env, http: o.http, log: o.log, force: o.force });
    if (!r || !r.rows || !r.rows.length) return null;
    return computeKline(code6, r.rows);
  });
  const list = results.filter(Boolean);
  if (!list.length) return false;
  if (res.headersSent || res.writableEnded) return true;
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ list: list, src: "academic-research" }));
  return true;
}

/** server.js 单行接入：未启用 → fallback（原 serveKlines）；启用 → 异步取数，失败且未写响应 → fallback；返回 true。 */
function tryServe(res, secids, fallback, opts) {
  const o = opts || {};
  if (!enabled(o.env)) { if (typeof fallback === "function") fallback(); return false; }
  serve(res, secids, o).then((served) => {
    if (!served && !res.headersSent && typeof fallback === "function") fallback();
  }).catch((e) => {
    console.log("[kline-academic] 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    if (!res.headersSent && typeof fallback === "function") fallback();
  });
  return true;
}

/**
 * 预下载/同步一批股票的日K到本地磁盘缓存（供 CLI 或后台提前保存历史数据）。
 * @param {string[]} codes 6 位代码（或带 sh/sz/bj 前缀）
 * @returns {Promise<{total:number, synced:number, skipped:number, failed:number, rows:number, errors:object[]}>}
 */
async function syncCodes(codes, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const dir = cacheDirOf(env);
  const ttl = o.force ? 0 : ttlOf(env);
  const list = [];
  const seen = {};
  (codes || []).forEach((c) => {
    const s = String(c || "").trim().toLowerCase().replace(/^(sh|sz|bj)/, "");
    if (/^\d{6}$/.test(s) && !seen[s]) { seen[s] = 1; list.push(s); }
  });
  let synced = 0, skipped = 0, failed = 0, rows = 0; const errors = [];
  for (const code6 of list) {
    if (!o.force) {
      const d = readDisk(dir, code6);
      if (d && Date.now() - d.fetchedAt < ttl) { skipped += 1; rows += d.rows.length; continue; }
    }
    const fetched = await fetchKline(code6, { env: env, http: o.http, log: o.log });
    if (fetched && fetched.length) {
      writeDisk(dir, code6, fetched); synced += 1; rows += fetched.length;
    } else {
      failed += 1; errors.push({ code: code6, error: "fetch failed" });
    }
    if (typeof o.onProgress === "function") o.onProgress({ code: code6, synced: synced, skipped: skipped, failed: failed, done: synced + skipped + failed, total: list.length });
  }
  return { total: list.length, synced: synced, skipped: skipped, failed: failed, rows: rows, dir: dir, errors: errors };
}

module.exports = {
  enabled, baseOf, ttlOf, timeoutOf, countOf, swrOf, swrRetryOf, cacheDirOf, cacheFile, keyOf, cleanRows, computeKline, parseSecids,
  fetchKline, getRows, readDisk, writeDisk, serve, tryServe, syncCodes, stat, resetMemory, getJson,
  DEFAULT_BASE, DEFAULT_TTL_MS, DEFAULT_TIMEOUT_MS, DEFAULT_COUNT,
};
