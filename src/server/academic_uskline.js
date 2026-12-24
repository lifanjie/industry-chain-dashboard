/* =============================================================================
 * academic_uskline.js — `/api/uskline`（美股日K 近 5 日收盘 sparkline）的 academic 主源（opt-in）
 *
 * 目的（用户 2026-12-20 决定，数据源替换下一阶段）：把 D:\dsh 的 `/api/uskline`（原链路：新浪
 *   US_MinKService.getDailyK，直连 + 10 分钟内存缓存 + 4 并发）改为优先取 academic-research 8787
 *   的实时能力 `usKline`（R68 新增，AKShare stock_us_hist_sina）：
 *     GET {ACADEMIC_API_BASE}/api/v1/realtime/usKline?symbol=AAPL&count=5    （x-api-key）
 *   响应 data.rows = [{symbol,date,open,high,low,close,volume}]（按日期升序）→ 取最后 5 条映射为
 *   原 `/api/uskline` 的返回形状：`{list:[{symbol, closes:[{d,c}]}]}`（外加 src:"academic-research"）。
 *   `fresh=1` 不做特殊处理：academic 网关自身有 TTL 缓存（usKline ttl 600000ms）；不绕过网关缓存。
 *
 * 默认支持美股个股。ACADEMIC_US_INDEX_PRIMARY=1 时另接入 .DJI、.IXIC、.INX、.NDX 四个指数。
 * 失败纪律：未启用 / 符号不适用 / 全部取数失败 → fallback（原链路）；不伪造数据。
 * 开关（默认关）：ACADEMIC_USKLINE_PRIMARY=1；ACADEMIC_API_BASE（默认 http://127.0.0.1:8787）；
 *   ACADEMIC_API_KEY 或 ACADEMIC_API_KEY_FILE；ACADEMIC_USKLINE_TIMEOUT_MS（默认 20000）；
 *   ACADEMIC_USKLINE_COUNT（默认 5，范围 1–30）；ACADEMIC_USKLINE_CONCURRENCY（默认 2，范围 1–4）。
 * ==========================================================================*/
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");

const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_COUNT = 5;

let _keyFileCache = { path: "", value: "" };
let _stat = { calls: 0, served: 0, fallbacks: 0, rows: 0, lastMs: 0 };
function stat() { return Object.assign({}, _stat); }
function resetMemory() { _keyFileCache = { path: "", value: "" }; _stat = { calls: 0, served: 0, fallbacks: 0, rows: 0, lastMs: 0 }; }

function enabled(env) { return String((env || process.env).ACADEMIC_USKLINE_PRIMARY || "") === "1"; }
function baseOf(env) { return String((env || process.env).ACADEMIC_API_BASE || DEFAULT_BASE).replace(/\/+$/, ""); }
function intOf(v, dflt, min, max) { const n = parseInt(v == null ? "" : String(v), 10); if (!isFinite(n) || n < min) return dflt; return max != null && n > max ? max : n; }
function timeoutOf(env) { return intOf((env || process.env).ACADEMIC_USKLINE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 500, 120000); }
function countOf(env) { return intOf((env || process.env).ACADEMIC_USKLINE_COUNT, DEFAULT_COUNT, 1, 30); }
function concOf(env) { return intOf((env || process.env).ACADEMIC_USKLINE_CONCURRENCY, 2, 1, 4); }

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
    req.setTimeout(timeoutMs, () => { req.destroy(new Error("timeout " + timeoutMs + "ms")); });
  });
}

/** 美股个股符号（字母开头；允许 . - 与数字，≤12 长度）。前导点（指数 .DJI 等）→ false。 */
function stockSymbol(raw) {
  const s = String(raw || "").trim().toUpperCase();
  return /^[A-Z][A-Z0-9.\-]{0,11}$/.test(s) ? s : "";
}

async function fetchOne(symbol, o) {
  const env = o.env || process.env;
  const url = baseOf(env) + "/api/v1/realtime/usKline?symbol=" + encodeURIComponent(symbol) + "&count=" + countOf(env);
  const headers = { Accept: "application/json" };
  const key = keyOf(env);
  if (key) headers["x-api-key"] = key;
  const j = await getJson(url, headers, timeoutOf(env), o.http);
  if (!j || j.ok !== true || !j.data || !Array.isArray(j.data.rows)) throw new Error("academic usKline 响应不符合预期");
  if (env.ACADEMIC_US_INDEX_PRIMARY === "1" && (j.meta?.stale || j.meta?.authorization !== "open-licensed" ||
      j.data.symbol !== symbol || j.data.period !== "daily" || j.data.adjust !== "" ||
      j.data.rows.some(r=>r.symbol !== symbol))) throw new Error("美股日线过期或代码不匹配");
  const rows = j.data.rows.filter((r) => r && typeof r.date === "string" && r.close != null && Number(r.close) > 0 && isFinite(Number(r.close))).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (!rows.length) throw new Error("academic usKline 无 rows");
  return { symbol, closes: rows.map((r) => ({ d: String(r.date), c: Number(r.close) })), src: "academic-research" };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length); let next = 0;
  async function worker() {
    for (;;) {
      const i = next++; if (i >= items.length) return;
      try { out[i] = await fn(items[i], i); } catch (e) { out[i] = null; }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit || 1, items.length)) }, () => worker()));
  return out;
}

/** 处理 `/api/uskline`：任何符号不适用→ 返回 false（调用方走原链路）；否则取数，至少一条成功即写 `{list}`。 */
async function serve(res, symbols, opts) {
  const o = opts || {};
  const arr = (Array.isArray(symbols) ? symbols : String(symbols || "").split(",")).map((x) => String(x || "").trim()).filter(Boolean);
  if (!arr.length) return false;
  const syms = [];
  const indices = (o.env || process.env).ACADEMIC_US_INDEX_PRIMARY === "1";
  for (const s of arr) {
    const ok = stockSymbol(s) || (indices && /^\.(DJI|IXIC|INX|NDX)$/.test(s.toUpperCase()) && s.toUpperCase());
    if (!ok) return false;
    if (!syms.includes(ok)) syms.push(ok);
  }
  const t0 = Date.now();
  _stat.calls += 1;
  const got = await mapLimit(syms, concOf(o.env), (s) => fetchOne(s, o));
  const list = got.filter(Boolean);
  if (!list.length || (indices && list.length !== syms.length)) { _stat.fallbacks += 1; return false; }
  _stat.served += 1; _stat.rows += list.reduce((a, x) => a + x.closes.length, 0); _stat.lastMs = Date.now() - t0;
  if (res.headersSent || res.writableEnded) return true;
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ list, src: "academic-research" }));
  return true;
}

/** server.js 单行接入：未启用/不适用 → fallback（原 serveUSKlines）；启用 → 异步取数，失败且未写响应 → fallback；返回 true。 */
function tryServe(res, symbols, fallback, opts) {
  const o = opts || {};
  if (!enabled(o.env)) { if (typeof fallback === "function") fallback(); return false; }
  serve(res, symbols, o).then((served) => {
    if (!served && !res.headersSent && typeof fallback === "function") fallback();
  }).catch((e) => {
    console.log("[uskline-academic] 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    if (!res.headersSent && typeof fallback === "function") fallback();
  });
  return true;
}

module.exports = { enabled, serve, tryServe, stat, resetMemory, stockSymbol };
