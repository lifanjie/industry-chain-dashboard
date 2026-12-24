/* =============================================================================
 * academic_px.js — `/api/px` 的单股价格K线主源：对接 academic-research 数据服务（8787）
 *
 * 目的（用户 2026-12-20，数据源替换第 3 阶段）：dsh 的 `/api/px`（图表价格叠加用的单股 K 线）当前由
 *   东财 push2his 提供；本模块把它换成 academic-research 的实时网关：
 *     · klt=1（分时/分钟）  → GET {base}/api/v1/realtime/minute?code=<sym>&period=1&limit=5000
 *        取最新交易日分钟行 → 每行 `YYYY-MM-DD HH:MM,open,close,high,low,volume,amount,...`
 *        （上游分钟行只有 price/volume/amount：open=high=low=close=price；前端 parseEmPx 只取 f[0] 时间 与 f[2] 收盘）
 *     · klt=101（日K）     → GET {base}/api/v1/realtime/quote?code=<sym>&limit=30
 *        最近 30 个交易日（升序）→ 每行 `YYYY-MM-DD,open,close,high,low,volume,amount,...`
 *        ⚠ 只有最近 30 个交易日（上游 quote 上限 30），不是东财的年初至今；仅作 `/api/px` 的回退图线数据。
 *
 * 输出形状与既有 servePx 一致：`{ secid, klt, klines, src:"academic-research", asOf }`（parseEmPx 读取 data.klines）。
 * 开关（默认关）：ACADEMIC_PX_PRIMARY=1；ACADEMIC_API_BASE（默认 http://127.0.0.1:8787）；
 *   ACADEMIC_API_KEY / ACADEMIC_API_KEY_FILE；ACADEMIC_PX_TTL_MS（默认 10000）；ACADEMIC_PX_TIMEOUT_MS（默认 30000）。
 * 失败纪律：网络/鉴权/上游非 ok/0 行 → `serve` 返回 false 且不写响应；`tryServe` 未启用或失败时回退既有 servePx。
 * ==========================================================================*/
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");
const { symbolOf } = require("../shared/market_of.js");

const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TTL_MS = 10000;
const DEFAULT_TIMEOUT_MS = 30000;

const _cache = new Map();       /* symbol|klt -> {at, out} */
const _inflight = new Map();
let _keyFileCache = { path: "", value: "" };
let _stat = { calls: 0, ok: 0, fail: 0, cacheHits: 0, lastMs: 0, lastKey: null };

function enabled(env) { return String((env || process.env).ACADEMIC_PX_PRIMARY || "") === "1"; }
function baseOf(env) { return String((env || process.env).ACADEMIC_API_BASE || DEFAULT_BASE).replace(/\/+$/, ""); }
function intOf(v, dflt, min, max) { const n = parseInt(v == null ? "" : String(v), 10); if (!isFinite(n) || n < min) return dflt; return max != null && n > max ? max : n; }
function ttlOf(env) { return intOf((env || process.env).ACADEMIC_PX_TTL_MS, DEFAULT_TTL_MS, 0, 600000); }
function timeoutOf(env) { return intOf((env || process.env).ACADEMIC_PX_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 500, 180000); }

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
function resetCache() { _cache.clear(); _inflight.clear(); _keyFileCache = { path: "", value: "" }; _stat = { calls: 0, ok: 0, fail: 0, cacheHits: 0, lastMs: 0, lastKey: null }; }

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

/** 纯函数：academic minute 行 → 东财风格 klines 行（只取最新交易日；升序）。 */
function minuteKlines(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && typeof r.time === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(r.time) && isFinite(Number(r.price)))
    .slice().sort((a, b) => a.time.localeCompare(b.time));
  if (!list.length) return [];
  const lastDay = list[list.length - 1].time.slice(0, 10);
  const out = [];
  for (const r of list) {
    if (r.time.slice(0, 10) !== lastDay) continue;
    const price = Number(r.price);
    const t = r.time.slice(0, 16);
    out.push([t, price, price, price, price, Number(r.volume) || 0, Number(r.amount) || 0, 0, 0, 0, ""].join(","));
  }
  return out;
}

/** 纯函数：academic quote 行（date 降序）→ 东财风格日K行（升序；最近 30 个交易日）。 */
function dailyKlines(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) && isFinite(Number(r.close)))
    .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return list.map((r) => [r.date, Number(r.open), Number(r.close), Number(r.high), Number(r.low), Number(r.volume) || 0, Number(r.amount) || 0, 0, 0, 0, r.turnover == null ? "" : Number(r.turnover)].join(","));
}

async function fetchPx(symbol, klt, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const log = typeof o.log === "function" ? o.log : function () { };
  const key = keyOf(env);
  const headers = { accept: "application/json" };
  if (key) headers["x-api-key"] = key;
  const t0 = Date.now();
  const url = klt === "101"
    ? baseOf(env) + "/api/v1/realtime/quote?code=" + encodeURIComponent(symbol) + "&limit=30"
    : baseOf(env) + "/api/v1/realtime/minute?code=" + encodeURIComponent(symbol) + "&period=1&limit=5000";
  try {
    const j = await getJson(url, headers, timeoutOf(env), o.http);
    if (!j || j.ok !== true) {
      const msg = j && j.error ? (j.error.code + ":" + j.error.message) : "ok!=true";
      throw new Error(msg);
    }
    const rows = j.data && Array.isArray(j.data.rows) ? j.data.rows : [];
    const klines = klt === "101" ? dailyKlines(rows) : minuteKlines(rows);
    if (!klines.length) throw new Error("上游 px 返回 0 个有效行");
    const out = { secid: o.secid || "", klt: klt, klines: klines, src: "academic-research", asOf: (j.meta && j.meta.fetched_at) || null };
    _stat.calls += 1; _stat.ok += 1; _stat.lastMs = Date.now() - t0; _stat.lastKey = symbol + "|" + klt;
    return out;
  } catch (e) {
    _stat.calls += 1; _stat.fail += 1; _stat.lastMs = Date.now() - t0; _stat.lastKey = symbol + "|" + klt;
    log("[px-academic] 价格K线取数失败（" + symbol + " klt=" + klt + "）：" + String(e && e.message ? e.message : e).slice(0, 160));
    return null;
  }
}

async function getPx(secid, klt, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const m = /^[01]\.(\d{6})$/.exec(String(secid || ""));
  if (!m) return null;
  const symbol = symbolOf(m[1]);
  const ck = symbol + "|" + klt;
  const ttl = ttlOf(env);
  const hit = _cache.get(ck);
  if (!o.force && hit && (Date.now() - hit.at) < ttl) { _stat.cacheHits += 1; return { out: hit.out, cached: true }; }
  if (_inflight.has(ck)) return _inflight.get(ck);
  const p = fetchPx(symbol, klt, Object.assign({}, o, { env: env, secid: secid })).then((out) => {
    _inflight.delete(ck);
    if (!out) return null;
    _cache.set(ck, { at: Date.now(), out: out });
    return { out: out, cached: false };
  }, () => { _inflight.delete(ck); return null; });
  _inflight.set(ck, p);
  return p;
}

/** 处理一次 `/api/px` 请求：成功写 200 JSON 并返回 true；失败返回 false 且不写响应。 */
async function serve(res, secid, klt, opts) {
  const k = String(klt || "");
  if (k !== "1" && k !== "101") return false;
  const r = await getPx(secid, k, opts);
  if (!r || !r.out) return false;
  if (res.headersSent || res.writableEnded) return true;
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
  res.end(JSON.stringify(r.out));
  return true;
}

/** 单行接入：未启用 → 调用 fallback 并返回 false；启用 → 异步取数，失败且未写响应 → 调用 fallback；返回 true。 */
function tryServe(res, secid, klt, fallback, opts) {
  const o = opts || {};
  if (!enabled(o.env)) { if (typeof fallback === "function") fallback(); return false; }
  serve(res, secid, klt, o).then((served) => {
    if (!served && !res.headersSent && typeof fallback === "function") fallback();
  }).catch((e) => {
    console.log("[px-academic] 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    if (!res.headersSent && typeof fallback === "function") fallback();
  });
  return true;
}

module.exports = {
  enabled, baseOf, ttlOf, timeoutOf, keyOf, minuteKlines, dailyKlines,
  getPx, fetchPx, serve, tryServe, stat, resetCache, getJson,
  DEFAULT_BASE, DEFAULT_TTL_MS, DEFAULT_TIMEOUT_MS,
};
