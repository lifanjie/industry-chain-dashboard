/* academic_flow_minute.js — `/api/fflow?klt=1` 分钟资金流的 academic-research 主源适配器。
 * 调用 8787 realtime/fundFlowMinute（eastmoney_minute Provider，用户 2026-12-23 授权；经 academic 统一限流）。
 * 输出 `{rc:0,data:{klines:["YYYY-MM-DD HH:MM,main,small,mid,large,super",...]},src:"academic-research"}`（时间升序，元）。 */
"use strict";
const http = require("http");
const https = require("https");
const fs = require("fs");
const { symbolOf } = require("../shared/market_of.js");

const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TTL_MS = 15000;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_LIMIT = 1000;
const _cache = new Map();
const _inflight = new Map();
let _keyFileCache = { path: "", value: "" };
let _stat = { calls: 0, ok: 0, fail: 0, cacheHits: 0, lastMs: 0, lastRows: 0, lastAt: 0 };

function baseOf(env) { return String((env || process.env).ACADEMIC_API_BASE || DEFAULT_BASE).replace(/\/+$/, ""); }
function intOf(v, dflt, min, max) { const n = parseInt(v == null ? "" : String(v), 10); if (!isFinite(n) || n < min) return dflt; return max != null && n > max ? max : n; }
function ttlOf(env) { return intOf((env || process.env).ACADEMIC_FLOW_MINUTE_TTL_MS, DEFAULT_TTL_MS, 0, 600000); }
function timeoutOf(env) { return intOf((env || process.env).ACADEMIC_FLOW_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 500, 180000); }
function limitOf(env) { return intOf((env || process.env).ACADEMIC_FLOW_MINUTE_LIMIT, DEFAULT_LIMIT, 1, 1000); }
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
function resetCache() { _cache.clear(); _inflight.clear(); _keyFileCache = { path: "", value: "" }; _stat = { calls: 0, ok: 0, fail: 0, cacheHits: 0, lastMs: 0, lastRows: 0, lastAt: 0 }; }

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

/** 纯函数：fundFlowMinute 行 → 东财 fflow kline 行（升序；时间,主力,小单,中单,大单,超大单）。 */
function buildMinuteKlines(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(String(r.time || "")))
    .slice().sort((a, b) => String(a.time).localeCompare(String(b.time)))
    .map((r) => [r.time, r.main_net, r.small_net, r.medium_net, r.large_net, r.super_large_net]
      .map((v) => (v == null ? "" : v)).join(","));
}

async function fetchMinuteFlow(symbol, opts) {
  const o = opts || {}, env = o.env || process.env;
  const log = typeof o.log === "function" ? o.log : function () { };
  const url = baseOf(env) + "/api/v1/realtime/fundFlowMinute?code=" + encodeURIComponent(symbol) + "&limit=" + limitOf(env);
  const headers = { accept: "application/json" };
  const key = keyOf(env);
  if (key) headers["x-api-key"] = key;
  const t0 = Date.now();
  try {
    const j = await getJson(url, headers, timeoutOf(env), o.http);
    if (!j || j.ok !== true) throw new Error(j && j.error ? j.error.code + ":" + j.error.message : "ok!=true");
    const rows = (Array.isArray(j.data && j.data.rows) ? j.data.rows : [])
      .filter((r) => r && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(String(r.time || "")))
      .slice().sort((a, b) => String(a.time).localeCompare(String(b.time)));
    if (!rows.length) throw new Error("上游分钟资金流返回 0 行");
    _cache.set(symbol, { at: Date.now(), rows });
    _stat.calls += 1; _stat.ok += 1; _stat.lastMs = Date.now() - t0; _stat.lastRows = rows.length; _stat.lastAt = Date.now();
    return { rows, cached: false };
  } catch (e) {
    _stat.calls += 1; _stat.fail += 1; _stat.lastMs = Date.now() - t0;
    log("[flow-minute-academic] 分钟资金流取数失败（" + symbol + "）：" + String(e && e.message ? e.message : e).slice(0, 160));
    return null;
  }
}

async function getMinuteFlow(symbol, opts) {
  const o = opts || {}, env = o.env || process.env;
  const hit = _cache.get(symbol);
  if (!o.force && hit && (Date.now() - hit.at) < ttlOf(env)) { _stat.cacheHits += 1; return { rows: hit.rows, cached: true }; }
  if (_inflight.has(symbol)) return _inflight.get(symbol);
  const p = fetchMinuteFlow(symbol, Object.assign({}, o, { env: env })).then((r) => { _inflight.delete(symbol); return r; }, () => { _inflight.delete(symbol); return null; });
  _inflight.set(symbol, p);
  return p;
}

async function serveMinuteFflow(res, secid, opts) {
  const m = /^[01]\.(\d{6})$/.exec(String(secid || ""));
  if (!m) return false;
  const symbol = symbolOf(m[1]);
  const r = await getMinuteFlow(symbol, opts);
  if (!r || !r.rows || !r.rows.length) return false;
  const body = { rc: 0, data: { klines: buildMinuteKlines(r.rows) }, src: "academic-research", secid: secid, klt: "1" };
  if (res.headersSent || res.writableEnded) return true;
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
  return true;
}

module.exports = { buildMinuteKlines, fetchMinuteFlow, getMinuteFlow, serveMinuteFflow, stat, resetCache, ttlOf, timeoutOf, limitOf, baseOf, keyOf };
