/* =============================================================================
 * academic_quote.js — `/api/ulist` 的 A 股实时行情主源：对接 academic-research 数据服务（8787）
 *
 * 目的（用户 2026-12-20）：把 dsh 的行情数据源替换为 academic-research 的统一数据服务。
 *   · 上游：`GET {ACADEMIC_API_BASE}/api/v1/realtime/aShareSpot?limit=6000`
 *     （academic-research 的实时网关：短 TTL 缓存 + 同参数在途合并 + 跨 worker 共享缓存 +
 *      上游并发上限 + stale 降级；只使用开放许可上游，不写归档）。
 *   · 本模块只做：取数（进程内 TTL 缓存 + 同进程 singleflight）、形状/单位转换、响应写出。
 *   · 失败的纪律：任何失败（网络/未配 Key/上游非 ok/形状不认识）⇒ `serve` 返回 false 或抛错，
 *     由 server.js 退回既有链路（东财/腾讯/新浪/付费）—— **不放大故障**。
 *
 * 开关（默认关，与 ulist_paid 同一纪律：要用必须显式开）：
 *   ACADEMIC_QUOTE_PRIMARY=1          启用本主源
 *   ACADEMIC_API_BASE=http://127.0.0.1:8787
 *   ACADEMIC_API_KEY=afk_...          统一 API Key（或 ACADEMIC_API_KEY_FILE 指向仅含 key 的文件）
 *   ACADEMIC_QUOTE_TTL_MS=10000       本进程行情快照缓存 TTL（默认 10s；0 表示不缓存）
 *   ACADEMIC_QUOTE_TIMEOUT_MS=45000   单次 HTTP 超时（全市场快照冷取数实测约 12–14s）
 *   ACADEMIC_QUOTE_LIMIT=6000         请求上游的行数上限（academic 侧 aShareSpot 上限 6000）
 *
 * 单位（与 shared/ulist_row.js 的既有口径一致，别改）：
 *   · 上游 aShareSpot：`volume` 股、`amount` 元、`price/prev_close/open/high/low` 元、`change_pct` %；
 *   · dsh `/api/ulist` 行：`f5` 成交量 = **手**（volume/100）、`f6` 成交额 = **元**、`f18` 昨收、`f17` 今开；
 *   · 开启 ACADEMIC_QUOTE_ENRICH 时补换手率、市值、滚动 PE 及同源资金流，缺失值保持 null（不写 0，
 *     不伪造；资金流等字段留给既有补充层/后续阶段）。
 * ==========================================================================*/
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");
const ROW = require("../shared/ulist_row.js");

const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TIMEOUT_MS = 45000;
const DEFAULT_TTL_MS = 10000;
const DEFAULT_LIMIT = 6000;

let _cache = { at: 0, market: null };
let _inflight = null;
let _stat = { calls: 0, ok: 0, fail: 0, lastMs: 0, lastRows: 0, lastAt: 0 };
let _keyFileCache = { path: "", value: "" };

/** 主源开关：默认关（只有 ACADEMIC_QUOTE_PRIMARY=1 才启用）。 */
function enabled(env) {
  const e = env || process.env;
  return String(e.ACADEMIC_QUOTE_PRIMARY || "") === "1";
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

function ttlOf(env) { return intOf((env || process.env).ACADEMIC_QUOTE_TTL_MS, DEFAULT_TTL_MS, 0, 600000); }
function timeoutOf(env) { return intOf((env || process.env).ACADEMIC_QUOTE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 1000, 180000); }
function limitOf(env) { return intOf((env || process.env).ACADEMIC_QUOTE_LIMIT, DEFAULT_LIMIT, 1, DEFAULT_LIMIT); }

/** 统一 API Key：优先环境变量；否则从 ACADEMIC_API_KEY_FILE 读取（仅运行期内存，不打印/不落盘）。 */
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
  } catch (err) {
    return "";
  }
}

function stat() { return Object.assign({}, _stat); }
function resetCache() { _cache = { at: 0, market: null }; _inflight = null; _keyFileCache = { path: "", value: "" }; }

/** 把上游 aShareSpot 响应转成 `{ byCode: { 6位代码: {...} }, count, fetchedAt, source }`（纯函数）。 */
function mapMarket(payload) {
  const rows = payload && payload.data && Array.isArray(payload.data.rows) ? payload.data.rows : [];
  const byCode = {};
  for (const r of rows) {
    if (!r || typeof r.code !== "string") continue;
    const sym = r.code.trim().toLowerCase();
    if (!/^(sh|sz|bj)\d{6}$/.test(sym)) continue;
    const code = sym.slice(2);
    byCode[code] = {
      code: code, symbol: sym, name: r.name == null ? null : String(r.name),
      price: r.price, change: r.change, change_pct: r.change_pct,
      prev_close: r.prev_close, open: r.open, high: r.high, low: r.low,
      volume: r.volume, amount: r.amount, ticktime: r.ticktime,
      turnover: r.turnover_rate, pe: r.pe_ttm, mcapYi: r.total_market_cap, fcapYi: r.float_market_cap,
      amplitude: r.amplitude, main: r.main_net, mainPct: r.main_pct, xl: r.super_large_net,
      flowSrc: r.main_net == null ? null : r.flow_source,
    };
  }
  return {
    byCode: byCode,
    count: Object.keys(byCode).length,
    fetchedAt: payload && payload.meta ? payload.meta.fetched_at || null : null,
    source: payload && payload.source ? payload.source : null,
  };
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
    if (typeof req.setTimeout === "function") {
      req.setTimeout(timeoutMs, () => { req.destroy(new Error("timeout after " + timeoutMs + "ms")); });
    }
  });
}

/** 真正发一次上游请求；成功写入进程内缓存。失败返回 null（调用方退回既有链路）。 */
async function fetchMarket(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const log = typeof o.log === "function" ? o.log : function () { };
  const url = baseOf(env) + "/api/v1/realtime/aShareSpot?limit=" + limitOf(env) + (env.ACADEMIC_QUOTE_ENRICH === "1" ? "&enrich=dsh" : "");
  const key = keyOf(env);
  const headers = { accept: "application/json" };
  if (key) headers["x-api-key"] = key;
  const t0 = Date.now();
  try {
    const payload = await getJson(url, headers, timeoutOf(env), o.http);
    if (!payload || payload.ok !== true) {
      const err = payload && payload.error ? (payload.error.code + ":" + payload.error.message) : "ok!=true";
      throw new Error(err);
    }
    const market = mapMarket(payload);
    if (!market.count) throw new Error("上游返回 0 行");
    market.meta = payload.meta || {};
    // 新浪现货只带时分秒。只有同一行情源的分钟线与现货价格、时刻一致，才推断该批的交易日。
    if (env.ACADEMIC_QUOTE_ENRICH === "1" && !market.meta.stale && market.byCode["600519"]) {
      try {
        const j = await getJson(baseOf(env) + "/api/v1/realtime/minute?code=sh600519&period=1&limit=5000", headers, timeoutOf(env), o.http);
        const latest = j.data?.rows?.slice().sort((a, b) => b.time.localeCompare(a.time))[0];
        market.tradeDate = verifiedDay(market.byCode["600519"], latest, j);
      } catch { /* 无法交叉确认时不投日期票 */ }
    }
    _cache = { at: Date.now(), market: market };
    _stat.calls += 1; _stat.ok += 1; _stat.lastMs = Date.now() - t0;
    _stat.lastRows = market.count; _stat.lastAt = _cache.at;
    return { market: market, cached: false };
  } catch (e) {
    _stat.calls += 1; _stat.fail += 1; _stat.lastMs = Date.now() - t0;
    log("[ulist-academic] 实时快照取数失败：" + String(e && e.message ? e.message : e).slice(0, 160));
    return null;
  }
}

/**
 * 取全市场快照（进程内 TTL 缓存 + 同进程在途合并）。失败返回 null。
 * @returns {Promise<{market:object, cached:boolean}|null>}
 */
async function getMarket(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const ttl = ttlOf(env);
  if (!o.force && _cache.market && (Date.now() - _cache.at) < ttl) return { market: _cache.market, cached: true };
  if (_inflight) return _inflight;
  _inflight = fetchMarket(Object.assign({}, o, { env: env })).then((r) => { _inflight = null; return r; }, () => { _inflight = null; return null; });
  return _inflight;
}

/** `/api/ulist?secids=` → 6 位代码数组（支持 `1.600519` / `0.000001` / 裸 6 位；去重保序）。 */
function parseCodes(secids) {
  const out = [];
  const seen = {};
  String(secids || "").split(",").forEach((s) => {
    const t = s.trim();
    const m = /^[01]\.(\d{6})$/.exec(t) || /^(\d{6})$/.exec(t);
    if (m && !seen[m[1]]) { seen[m[1]] = 1; out.push(m[1]); }
  });
  return out;
}

/** 用统一行组装器 (shared/ulist_row.js) 把快照映射为 `/api/ulist` 的 diff 数组。 */
function verifiedDay(anchor, latest, j) {
  if (!latest || j.source !== "akshare" || j.meta?.stale || latest.code !== anchor.symbol ||
      !/^\d{4}-\d{2}-\d{2} \d\d:\d\d:\d\d$/.test(latest.time) ||
      !(latest.price > 0) || latest.price !== anchor.price || !anchor.ticktime) return null;
  const day = latest.time.slice(0, 10);
  const tick = Date.parse(day + "T" + anchor.ticktime + "+08:00");
  const diff = tick - Date.parse(latest.time.replace(" ", "T") + "+08:00");
  const afterClose = latest.time.endsWith(" 15:00:00") && diff >= 0 && diff <= 3600000;
  return afterClose || Math.abs(diff) <= 120000 ? day : null;
}

function buildDiff(secids, market) {
  const codes = parseCodes(secids);
  const byCode = (market && market.byCode) || {};
  const diff = [];
  let found = 0;
  for (const code of codes) {
    const r = byCode[code];
    if (!r) { diff.push({ f12: code }); continue; }
    found += 1;
    const row = ROW.rowOf({
      code: code,
      price: r.price, chg: r.change_pct, chgAmt: r.change,
      volumeHand: r.volume == null ? null : Number(r.volume) / 100,   /* 股 → 手（f5 口径） */
      amountYuan: r.amount,                                          /* 元 → 元（f6 口径） */
      turnover: r.turnover, pe: r.pe, mcapYi: r.mcapYi,
      prevClose: r.prev_close, open: r.open, high: r.high, low: r.low,
      f62: r.main, f184: r.mainPct, f66: r.xl, flowSrc: r.flowSrc,
    });
    row.f14 = r.name;
    row.f7 = r.amplitude == null ? null : r.amplitude;
    row.f21 = r.fcapYi == null ? null : Math.round(r.fcapYi * 1e8);
    const tick = market.tradeDate && r.ticktime && row.f2 > 0 && row.f5 > 0
      ? Date.parse(market.tradeDate + "T" + r.ticktime + "+08:00") : NaN;
    row.f124 = Number.isFinite(tick) ? tick / 1000 : null;
    if (row.f2 != null && row.f2 <= 0) row.f2 = null;
    diff.push(row);
  }
  return { diff: diff, found: found, total: codes.length };
}

/**
 * 处理一次 `/api/ulist` 请求（写响应）。返回 true=已写响应；false=未写，由调用方退回既有链路。
 */
async function serve(res, secids, opts) {
  const o = opts || {};
  const log = typeof o.log === "function" ? o.log : function () { };
  const r = await getMarket({ env: o.env, force: o.force, log: log, http: o.http });
  if (!r || !r.market) return false;
  const built = buildDiff(secids, r.market);
  await require("./academic_quote_flow.js").enrichDiff(built.diff, r.market.byCode, { env: o.env, log: log, http: o.http });
  if (!built.total) return false;
  if (!built.found) { log("[ulist-academic] 请求的 " + built.total + " 只均不在上游快照中 ⇒ 退回既有链路"); return false; }
  const body = {
    rc: 0,
    data: {
      total: built.total,
      diff: built.diff,
      priceSrc: "academic-research",
      flowSrc: built.diff.some(row => row.f62 != null) ? "academic-research" : null,
      stale: Boolean(r.market.meta && r.market.meta.stale),
      tradeDate: r.market.tradeDate || null,
      tradeDateSource: r.market.tradeDate ? "minute-confirmed" : null,
      cache: { price: Boolean(r.cached), flow: false },
      asOf: r.market.fetchedAt || null,
    },
  };
  if (res.headersSent || res.writableEnded) return true;
  res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
  return true;
}

/** 供 server.js 单行接入：serve 失败/异常且尚未写响应时调用 fallback（既有 ulist 降级链路）。 */
function serveWithFallback(res, secids, fallback, opts) {
  return serve(res, secids, opts).then((served) => {
    if (!served && !res.headersSent && typeof fallback === "function") fallback();
  }).catch((e) => {
    console.log("[ulist-academic] 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    if (!res.headersSent && typeof fallback === "function") fallback();
  });
}

/** 单行接入用：开启时异步处理并返回 true（由 fallback 兜底）；未开启返回 false 交给后续链路。 */
function tryServe(res, secids, fallback, opts) {
  if (!enabled(opts && opts.env)) return false;
  serveWithFallback(res, secids, fallback, opts);
  return true;
}

module.exports = {
  enabled, baseOf, ttlOf, timeoutOf, limitOf, keyOf, mapMarket, buildDiff, verifiedDay, parseCodes,
  getMarket, fetchMarket, serve, serveWithFallback, tryServe, stat, resetCache, getJson,
  DEFAULT_BASE, DEFAULT_TIMEOUT_MS, DEFAULT_TTL_MS, DEFAULT_LIMIT,
};

module.exports.fillSnapshot = async function (codes, out, voteDate, expectedDay) {
  let remaining = codes;
  if (process.env.ACADEMIC_SNAPSHOT_PRIMARY === "1") {
    const hit = await getMarket({ log: console.log });
    if (hit && !hit.market.meta.stale && hit.market.tradeDate &&
        hit.market.tradeDate.replace(/-/g, "") === expectedDay()) {
      const meta = new Map(codes.map(x => [x.code, x]));
      const rows = buildDiff(codes.map(x => x.code).join(","), hit.market).diff;
      /* 基础快照只带腾讯/新浪主力；同源 f66 要按代码批量补齐后才能写进存档。 */
      await require("./academic_quote_flow.js").enrichDiff(rows, hit.market.byCode, { log: console.log });
      for (const r of rows) {
        const x = meta.get(r.f12);
        if (!x || !r.f14 || !(r.f2 > 0)) continue;
        out.stocks[r.f12] = {
          name: r.f14, price: r.f2, chg: r.f3, chgAmt: r.f4, vol: r.f5, amount: r.f6,
          turnover: r.f8, pe: r.f9, high: r.f15, low: r.f16, open: r.f17, prevClose: r.f18,
          mcap: r.f20, fcap: r.f21, mainFlow: r.f62, xlFlow: r.f66, mainPct: r.f184,
          mainFlowSrc: r.flowSrc, preset: x.preset, seg: x.seg, src: "academic-research"
        };
        // 同一批现货只有一次独立的日期确认，不给推算时间重复投票。
      }
      remaining = codes.filter(x => !out.stocks[x.code]);
      out.academicCount = codes.length - remaining.length;
      out.academicAsOf = hit.market.fetchedAt;
      if (out.academicCount) {
        out.academicTradeDate = hit.market.tradeDate;
        voteDate(out, hit.market.tradeDate.replace(/-/g, ""));
      }
    }
  }
  return remaining;
};

module.exports.flowSourceCounts = function (stocks) {
  const c = {eastmoney:0, sina:0, ftshare: 0, none:0, missing:0, suspended:0, total:0};
  for (const row of Object.values(stocks || {})) {
    const r = row || {};
    c.total++;
    if ((Array.isArray(r) ? r[3] : r.mainFlow) == null) {
      c.missing++;
      if (!(Number(Array.isArray(r) ? r[2] : r.vol) > 0)) c.suspended++;
    }
    const src = ["eastmoney","sina","ftshare","tencent"].includes(r.mainFlowSrc) ? r.mainFlowSrc : "none";
    c[src] = (c[src] || 0) + 1;
  }
  return c;
};
