/* =============================================================================
 * academic_minute.js — `/api/txmin` 的分时主源：对接 academic-research 数据服务（8787）
 *
 * 目的（用户 2026-12-20，数据源替换第 2 阶段）：把 dsh 的分时行情（`/api/txmin`）从
 *   直连腾讯 `web.ifzq.gtimg.cn/.../minute/query` 换成 academic-research 的实时网关：
 *     `GET {ACADEMIC_API_BASE}/api/v1/realtime/minute?code=<sh/sz/bj+6位>&period=1&limit=5000`
 *   上游为 AKShare `stock_zh_a_hist_min_sina`（新浪分钟线，开放许可、非东财 push2）；
 *   应答形状转成前端既有 `parseTencentMin` 认识的腾讯分时 JSON（`data[symbol].data.data` +
 *   `data.date`），这样前端无需改动。
 *
 * 转换口径（别改）：
 *   · academic `minute` 行：`{code,time:"YYYY-MM-DD HH:MM:00", price, volume(股), amount(元)}`（升序）；
 *   · 只取**最新一个交易日**的分钟行（实测新浪 period=1 一次返回约 9 个交易日 / 1970 行）；
 *   · 输出条目 `"HHMM price cumVolume"`：`cumVolume` 为**当日累计成交量（手）**（每分钟 volume 股/100 累加），
 *     与腾讯分时第三列口径一致（前端 `parseTencentMin` 只用前两列）；
 *   · 日期列 `date` = `YYYYMMDD`。
 *
 * 开关（默认关，与 academic_quote 同一纪律）：
 *   ACADEMIC_MINUTE_PRIMARY=1        启用本主源
 *   ACADEMIC_API_BASE=http://127.0.0.1:8787
 *   ACADEMIC_API_KEY=afk_...         统一 API Key（或 ACADEMIC_API_KEY_FILE 指向仅含 key 的文件）
 *   ACADEMIC_MINUTE_TTL_MS=10000     本进程每分钟行的缓存 TTL（默认 10s；0 不缓存）
 *   ACADEMIC_MINUTE_TIMEOUT_MS=30000 单次 HTTP 超时
 * 失败纪律：网络/鉴权/上游非 ok/无有效行 → `serve` 返回 false 且不写响应，由调用方退回
 *   既有 `proxyTencent(...)`；`tryServe` 在未启用时直接调用回退（单行接入，不放大故障）。
 * ==========================================================================*/
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");
const { symbolOf } = require("../shared/market_of.js");

const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TTL_MS = 10000;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_PERIOD = "1";
const DEFAULT_LIMIT = 5000;

const _cache = new Map();        /* symbol -> {at, payload} */
const _inflight = new Map();     /* symbol -> Promise */
let _keyFileCache = { path: "", value: "" };
let _stat = { calls: 0, ok: 0, fail: 0, cacheHits: 0, lastMs: 0, lastRows: 0, lastAt: 0 };

function enabled(env) {
  const e = env || process.env;
  return String(e.ACADEMIC_MINUTE_PRIMARY || "") === "1";
}

function baseOf(env) {
  const e = env || process.env;
  return String(e.ACADEMIC_API_BASE || DEFAULT_BASE).replace(/\/+$/, "");
}

function intOf(v, dflt, min, max) {
  const n = parseInt(v == null ? "" : String(v), 10);
  if (!isFinite(n) || n < min) return dflt;
  return max != null && n > max ? max : n;
}

function ttlOf(env) { return intOf((env || process.env).ACADEMIC_MINUTE_TTL_MS, DEFAULT_TTL_MS, 0, 600000); }
function timeoutOf(env) { return intOf((env || process.env).ACADEMIC_MINUTE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 500, 180000); }
function periodOf(env) { const p = String((env || process.env).ACADEMIC_MINUTE_PERIOD || DEFAULT_PERIOD).trim(); return ["1", "5", "15", "30", "60"].includes(p) ? p : DEFAULT_PERIOD; }
function limitOf(env) { return intOf((env || process.env).ACADEMIC_MINUTE_LIMIT, DEFAULT_LIMIT, 1, 5000); }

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

/** 纯函数：academic `minute` 行数组 → 腾讯分时形状（只取最新交易日；累计成交量 手）。失败返回 null。 */
function toTencentPayload(rows, symbol) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter(r => r && typeof r.time === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(r.time) && isFinite(Number(r.price)))
    .slice()
    .sort((a, b) => a.time.localeCompare(b.time));
  if (!list.length) return null;
  const lastDay = list[list.length - 1].time.slice(0, 10);
  const dayRows = list.filter(r => r.time.slice(0, 10) === lastDay);
  const out = [];
  let cumHands = 0;
  for (const r of dayRows) {
    const hhmm = r.time.slice(11, 13) + r.time.slice(14, 16);
    cumHands += Math.max(0, Math.round((Number(r.volume) || 0) / 100));
    out.push(hhmm + " " + Number(r.price) + " " + cumHands);
  }
  if (!out.length) return null;
  const payload = { code: 0, data: {} };
  payload.data[symbol] = { data: { data: out, date: lastDay.replace(/-/g, "") } };
  return payload;
}

/** 极简 JSON GET（零依赖；测试可注入 http 模块）。 */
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

async function fetchMinute(symbol, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const log = typeof o.log === "function" ? o.log : function () { };
  const url = baseOf(env) + "/api/v1/realtime/minute?code=" + encodeURIComponent(symbol) + "&period=" + periodOf(env) + "&limit=" + limitOf(env);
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
    const rows = j.data && Array.isArray(j.data.rows) ? j.data.rows : [];
    const payload = toTencentPayload(rows, symbol);
    if (!payload) throw new Error("上游分时返回 0 个有效行");
    _cache.set(symbol, { at: Date.now(), payload: payload });
    _stat.calls += 1; _stat.ok += 1; _stat.lastMs = Date.now() - t0; _stat.lastRows = rows.length; _stat.lastAt = Date.now();
    return { payload: payload, cached: false };
  } catch (e) {
    _stat.calls += 1; _stat.fail += 1; _stat.lastMs = Date.now() - t0;
    log("[txmin-academic] 分时取数失败（" + symbol + "）：" + String(e && e.message ? e.message : e).slice(0, 160));
    return null;
  }
}

/** 取某只股票的分时（进程内 TTL 缓存 + 同进程在途合并）；失败返回 null。 */
async function getMinute(symbol, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const ttl = ttlOf(env);
  const hit = _cache.get(symbol);
  if (!o.force && hit && (Date.now() - hit.at) < ttl) { _stat.cacheHits += 1; return { payload: hit.payload, cached: true }; }
  if (_inflight.has(symbol)) return _inflight.get(symbol);
  const p = fetchMinute(symbol, Object.assign({}, o, { env: env })).then((r) => { _inflight.delete(symbol); return r; }, () => { _inflight.delete(symbol); return null; });
  _inflight.set(symbol, p);
  return p;
}

/** 处理一次 `/api/txmin?code=` 请求：成功写 200 JSON 并返回 true；失败/未命中返回 false 且不写响应。 */
async function serve(res, code, opts) {
  const o = opts || {};
  const c6 = String(code || "").trim();
  if (!/^\d{6}$/.test(c6)) return false;
  let symbol;
  try { symbol = symbolOf(c6); } catch (e) { return false; }
  const r = await getMinute(symbol, o);
  if (!r || !r.payload) return false;
  if (res.headersSent || res.writableEnded) return true;
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
  res.end(JSON.stringify(r.payload));
  return true;
}

/**
 * 供 server.js 单行接入：未启用（或未传 fallback）→ 直接调用 fallback；启用时异步取数，失败且尚未写响应 → 调用 fallback。
 * @returns {boolean} true=已接管（异步写响应或回退）
 */
function tryServe(res, code, fallback, opts) {
  const o = opts || {};
  if (!enabled(o.env)) { if (typeof fallback === "function") fallback(); return false; }
  serve(res, code, o).then((served) => {
    if (!served && !res.headersSent && typeof fallback === "function") fallback();
  }).catch((e) => {
    console.log("[txmin-academic] 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    if (!res.headersSent && typeof fallback === "function") fallback();
  });
  return true;
}

module.exports = {
  enabled, baseOf, ttlOf, timeoutOf, periodOf, limitOf, keyOf, toTencentPayload,
  getMinute, fetchMinute, serve, tryServe, stat, resetCache, getJson,
  DEFAULT_BASE, DEFAULT_TTL_MS, DEFAULT_TIMEOUT_MS, DEFAULT_PERIOD, DEFAULT_LIMIT,
};
