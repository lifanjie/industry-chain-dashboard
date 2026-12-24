/* =============================================================================
 * academic_flow.js — 日级资金流（`/api/fflow?klt=101` 与 `/api/sflow`）的 academic-research 主源
 *
 * 目的（用户 2026-12-20，数据源替换第 4 阶段）：dsh 的日级主力资金流曲线目前走 东财 fflow（限流时退回新浪 sflow）；
 *   本模块在 `ACADEMIC_FLOW_PRIMARY=1` 时改为调用 academic-research 8787 的实时网关：
 *       GET {ACADEMIC_API_BASE}/api/v1/realtime/fundFlow?code=<sh/sz/bj+6位>&limit=30 （X-API-Key）
 *    上游为 AKShare `stock_fund_flow_individual_hist_em`（近 30 个交易日：日期、主力/小/中/大/超大单净额 元、收盘、涨跌幅、占比…）。
 *   仅替换**日级**资金流（klt=101）与 `/api/sflow`；分钟级资金流曲线（klt=1）academic 暂无等价能力 ⇒ 交给原代理/链路。
 *
 * 输出口径（与前端 market_data.js `fetchFFlowKline` / `serveSflow` 对齐）：
 *   · `/api/fflow?klt=101`：`{ rc:0, data:{ klines:[ "YYYY-MM-DD,main,small,mid,large,super", ... ] }, src:"academic-research" }`（升序，最近 30 个交易日）
 *       前端按 f[0]…f[5] 解析：f[1]=主力净额、f[2]=小单、f[3]=中单、f[4]=大单、f[5]=超大单（元，东财 fflow 同序）。
 *   · `/api/sflow`：`{ list:[ {t:"YYYY-MM-DD", main, super}, ... ], src:"academic-research" }`（**新→旧**，与新浪 sflow 列表一致；前端再 slice(0,30).reverse()）。
 *   · 单位：上游 fields 的 *_net 为元（不做换算）；缺失值保持 null（不写 0）。
 *
 * 开关/配置（默认关）：ACADEMIC_FLOW_PRIMARY=1；ACADEMIC_API_BASE（默认 http://127.0.0.1:8787）；
 *   ACADEMIC_API_KEY 或 ACADEMIC_API_KEY_FILE；ACADEMIC_FLOW_TTL_MS（默认 30000）；ACADEMIC_FLOW_TIMEOUT_MS（默认 30000）；
 *   ACADEMIC_FLOW_LIMIT（默认 30，上限 30）。
 * 失败纪律：网络/鉴权/上游非 ok/0 行 → serve 返回 false 且不写响应；try* 回退既有 `/api/fflow` 东财代理或 `/api/sflow` 新浪链路。
 * ==========================================================================*/
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");
const { symbolOf } = require("../shared/market_of.js");
const minute = require("./academic_flow_minute.js");

const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TTL_MS = 30000;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_LIMIT = 30;

const _cache = new Map();       /* symbol -> {at, rows} */
const _inflight = new Map();
let _keyFileCache = { path: "", value: "" };
let _stat = { calls: 0, ok: 0, fail: 0, cacheHits: 0, lastMs: 0, lastRows: 0, lastAt: 0 };

function enabled(env) { return String((env || process.env).ACADEMIC_FLOW_PRIMARY || "") === "1"; }
function baseOf(env) { return String((env || process.env).ACADEMIC_API_BASE || DEFAULT_BASE).replace(/\/+$/, ""); }
function intOf(v, dflt, min, max) { const n = parseInt(v == null ? "" : String(v), 10); if (!isFinite(n) || n < min) return dflt; return max != null && n > max ? max : n; }
function ttlOf(env) { return intOf((env || process.env).ACADEMIC_FLOW_TTL_MS, DEFAULT_TTL_MS, 0, 600000); }
function timeoutOf(env) { return intOf((env || process.env).ACADEMIC_FLOW_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 500, 180000); }
function limitOf(env) { return intOf((env || process.env).ACADEMIC_FLOW_LIMIT, DEFAULT_LIMIT, 1, 30); }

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

/** 过滤合法日期行并按日期降序（新→旧）。 */
function normalizeRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")))
    .slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/** 纯函数：fundFlow 行 → `/api/sflow` 响应形状（list 新→旧；main=主力净额、super=超大单净额，元）。 */
function buildSflow(rows) {
  const list = normalizeRows(rows).map((r) => ({
    t: r.date,
    main: r.main_net == null ? null : Number(r.main_net),
    super: r.super_large_net == null ? null : Number(r.super_large_net),
  }));
  return { list: list, src: "academic-research" };
}

/** 纯函数：fundFlow 行 → 东财 fflow kline 行（升序；date,main,small,mid,large,super）。 */
function buildFflowKlines(rows) {
  return normalizeRows(rows).slice().reverse().map((r) => [r.date, r.main_net, r.small_net, r.medium_net, r.large_net, r.super_large_net]
    .map((v) => (v == null ? "" : v)).join(","));
}

async function fetchFlow(symbol, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const log = typeof o.log === "function" ? o.log : function () { };
  const url = baseOf(env) + "/api/v1/realtime/fundFlow?code=" + encodeURIComponent(symbol) + "&limit=" + limitOf(env);
  const key = keyOf(env);
  const headers = { accept: "application/json" };
  if (key) headers["x-api-key"] = key;
  const t0 = Date.now();
  try {
    const j = await getJson(url, headers, timeoutOf(env), o.http);
    if (!j || j.ok !== true) {
      const msg = j && j.error ? (j.error.code + ":" + j.error.message) : "ok!=true";
      throw new Error(msg);
    }
    const rows = normalizeRows(j.data && Array.isArray(j.data.rows) ? j.data.rows : []);
    if (!rows.length) throw new Error("上游资金流返回 0 行");
    _cache.set(symbol, { at: Date.now(), rows: rows });
    _stat.calls += 1; _stat.ok += 1; _stat.lastMs = Date.now() - t0; _stat.lastRows = rows.length; _stat.lastAt = Date.now();
    return { rows: rows, cached: false };
  } catch (e) {
    _stat.calls += 1; _stat.fail += 1; _stat.lastMs = Date.now() - t0;
    log("[flow-academic] 日级资金流取数失败（" + symbol + "）：" + String(e && e.message ? e.message : e).slice(0, 160));
    return null;
  }
}

async function getFundFlow(symbol, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const ttl = ttlOf(env);
  const hit = _cache.get(symbol);
  if (!o.force && hit && (Date.now() - hit.at) < ttl) { _stat.cacheHits += 1; return { rows: hit.rows, cached: true }; }
  if (_inflight.has(symbol)) return _inflight.get(symbol);
  const p = fetchFlow(symbol, Object.assign({}, o, { env: env })).then((r) => { _inflight.delete(symbol); return r; }, () => { _inflight.delete(symbol); return null; });
  _inflight.set(symbol, p);
  return p;
}

/** `/api/fflow?klt=101`：成功写 200 JSON 返回 true；klt≠101 / 失败返回 false（不写响应）。 */
async function serveFflow(res, secid, klt, opts) {
  if (String(klt) === "1") return minute.serveMinuteFflow(res, secid, opts);
  if (String(klt) !== "101") return false;
  const m = /^[01]\.(\d{6})$/.exec(String(secid || ""));
  if (!m) return false;
  const symbol = symbolOf(m[1]);
  const r = await getFundFlow(symbol, opts);
  if (!r || !r.rows || !r.rows.length) return false;
  const body = { rc: 0, data: { klines: buildFflowKlines(r.rows) }, src: "academic-research", secid: secid, klt: "101" };
  if (res.headersSent || res.writableEnded) return true;
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
  return true;
}

/** `/api/sflow?code=`：成功写 200 JSON 返回 true；失败返回 false（不写响应）。 */
async function serveSflow(res, code, opts) {
  const c6 = String(code || "").trim();
  if (!/^\d{6}$/.test(c6)) return false;
  const symbol = symbolOf(c6);
  const r = await getFundFlow(symbol, opts);
  if (!r || !r.rows || !r.rows.length) return false;
  const body = Object.assign({}, buildSflow(r.rows), { code: c6 });
  if (res.headersSent || res.writableEnded) return true;
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
  return true;
}

/** server.js 单行接入（/api/fflow）：仅 academic 启用且 klt=101 时接管；否则同步调用 fallback（原 proxyEastmoney）。 */
function tryFflow(res, secid, klt, fallback, opts) {
  const o = opts || {};
  if (!enabled(o.env) || (String(klt) !== "101" && String(klt) !== "1")) { if (typeof fallback === "function") fallback(); return false; }
  serveFflow(res, secid, klt, o).then((served) => {
    if (!served && !res.headersSent && typeof fallback === "function") fallback();
  }).catch((e) => {
    console.log("[flow-academic] /api/fflow 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    if (!res.headersSent && typeof fallback === "function") fallback();
  });
  return true;
}

/** server.js 单行接入（/api/sflow）：未启用时同步 fallback（原 serveSflow 新浪）；启用时异步取数，失败回退。 */
function trySflow(res, code, fallback, opts) {
  const o = opts || {};
  if (!enabled(o.env)) { if (typeof fallback === "function") fallback(); return false; }
  serveSflow(res, code, o).then((served) => {
    if (!served && !res.headersSent && typeof fallback === "function") fallback();
  }).catch((e) => {
    console.log("[flow-academic] /api/sflow 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    if (!res.headersSent && typeof fallback === "function") fallback();
  });
  return true;
}

module.exports = {
  enabled, baseOf, ttlOf, timeoutOf, limitOf, keyOf, normalizeRows, buildSflow, buildFflowKlines,
  getFundFlow, fetchFlow, serveFflow, serveSflow, tryFflow, trySflow, stat, resetCache, getJson,
  DEFAULT_BASE, DEFAULT_TTL_MS, DEFAULT_TIMEOUT_MS, DEFAULT_LIMIT,
};
