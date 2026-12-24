/* =============================================================================
 * academic_futures.js — `/api/futures` 行情抓取的 academic 主源（opt-in ACADEMIC_FUTURES_PRIMARY=1）
 *
 * 用户 2026-12-20 决定（数据源替换下一阶段）：`/api/futures`（新浪 hq.sinajs 期货实时快照，30s 缓存、Referer 防盗链）
 *   改为优先取 academic-research 8787 的实时能力 `futuresSpot`（R69 新增，AKShare futures_foreign_realtime_sina）：
 *     GET {ACADEMIC_API_BASE}/api/v1/realtime/futuresSpot?codes=hf_CL,hf_GC      （x-api-key）
 *   data.rows = [{code,name,price,prev_settle,open,high,low,bid,ask,chg,pct_chg,hold,time,date}]
 *   → 映射为 FuturesCore.parse 对齐的 items：{c, market:"hf", name, price, prev, open, high, low, time, date,
 *     hold:null, vol:null, chg, pct, suspect?}（hold/vol 与 hf_ 原解析一致：不写不确定含义的字段）。
 *
 * ACADEMIC_DOMESTIC_FUTURES=1 时境内外合并请求。国内快照必须包含昨结、持仓、成交量和交易日，
 * 仅对缺失代码调用原链。国内品种交易日可能是次日（夜盘）。
 * 开关（默认关）：ACADEMIC_FUTURES_PRIMARY=1；ACADEMIC_API_BASE（默认 http://127.0.0.1:8787）；ACADEMIC_API_KEY 或
 *   ACADEMIC_API_KEY_FILE；ACADEMIC_FUTURES_TIMEOUT_MS（默认 20000）。
 * ==========================================================================*/
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");
const FuturesCore = require("../core/futures_core.js");


const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TIMEOUT_MS = 20000;

let _keyFileCache = { path: "", value: "" };
let _stat = { calls: 0, served: 0, fallbacks: 0, foreign: 0, domestic: 0, lastMs: 0 };
function stat() { return Object.assign({}, _stat); }
function resetMemory() { _keyFileCache = { path: "", value: "" }; _stat = { calls: 0, served: 0, fallbacks: 0, foreign: 0, domestic: 0, lastMs: 0 }; }

function enabled(env) { return String((env || process.env).ACADEMIC_FUTURES_PRIMARY || "") === "1"; }
function baseOf(env) { return String((env || process.env).ACADEMIC_API_BASE || DEFAULT_BASE).replace(/\/+$/, ""); }
function intOf(v, dflt, min, max) { const n = parseInt(v == null ? "" : String(v), 10); if (!isFinite(n) || n < min) return dflt; return max != null && n > max ? max : n; }
function timeoutOf(env) { return intOf((env || process.env).ACADEMIC_FUTURES_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 500, 120000); }
function num(v) { const x = parseFloat(v); return isFinite(x) ? x : null; }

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

function normList(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || "").split(",");
  const out = []; const seen = Object.create(null);
  arr.forEach((x) => { const c = String(x || "").trim(); if (c && !seen[c]) { seen[c] = 1; out.push(c); } });
  return out;
}
function isHf(c) { return /^hf_[A-Za-z0-9]{1,14}$/.test(String(c || "")); }

async function fetchAcademic(foreign, o) {
  const env = o.env || process.env;
  const url = baseOf(env) + "/api/v1/realtime/futuresSpot?codes=" + encodeURIComponent(foreign.join(","));
  const headers = { Accept: "application/json" };
  const key = keyOf(env);
  if (key) headers["x-api-key"] = key;
  const j = await getJson(url, headers, timeoutOf(env), o.http);
  if (!j || j.ok !== true || !j.data || !Array.isArray(j.data.rows)) throw new Error("academic futuresSpot 响应不符合预期");
  if (env.ACADEMIC_DOMESTIC_FUTURES === "1" && (j.meta?.authorization !== "open-licensed" || j.meta?.stale))
    throw new Error("期货快照过期或许可状态未知");
  const want = Object.create(null); foreign.forEach((c) => { want[c] = 1; });
  const items = [];
  j.data.rows.forEach((r) => {
    if (!r) return;
    const c = String(r.code || "").trim();
    if (!want[c]) return;
    const price = num(r.price);
    if (price === null || !price) return;
    const prev = num(r.prev_settle);
    const domestic = c.startsWith("nf_");
    const exchanges = { shfe:"上期所", cffex:"中金所", dce:"大商所", czce:"郑商所", gfex:"广期所", ine:"上期能源" };
    if (domestic && (!(prev > 0) || !exchanges[r.exchange] || !r.name || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) ||
        !/^\d\d:\d\d:\d\d$/.test(r.time) || ![r.open,r.high,r.low,r.hold,r.volume].every(Number.isFinite))) return;
    const item = {
      c, market: domestic ? "nf" : "hf", name: r.name === null || r.name === undefined ? "" : String(r.name),
      price, prev, open: num(r.open), high: num(r.high), low: num(r.low),
      time: r.time ? String(r.time) : "", date: r.date ? String(r.date) : "",
      hold: domestic ? r.hold : null, vol: domestic ? r.volume : null,
      ...(domestic ? { exchange: exchanges[r.exchange], layout:r.exchange==="cffex" ? "cffex" : "commodity",
        ...(r.exchange==="cffex" ? {} : {fullName:r.name}) } : {}),
      chg: prev !== null && prev > 0 ? price - prev : null,
      pct: prev !== null && prev > 0 ? (price / prev - 1) * 100 : null,
    };
    if (item.pct !== null && Math.abs(item.pct) > FuturesCore.SUSPECT_PCT) item.suspect = true;
    items.push(item);
  });
  return items;
}

/** 与原 FuturesFetch.fetchQuotes 同形返回；未启用/不适用/失败 → 原链路 fallback。 */
async function fetchQuotes(codes, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const fallback = o.fallback;
  const list = normList(codes);
  const orig = () => fallback(codes, { fresh: !!o.fresh });
  if (!enabled(env) || !list.length) return orig();
  const foreign = list.filter(isHf);
  const domestic = env.ACADEMIC_DOMESTIC_FUTURES === "1";
  const requested = domestic ? list.filter(c=>isHf(c) || /^nf_[A-Z]{1,3}0$/.test(c)).sort() : foreign;
  if (!requested.length) return orig();
  const t0 = Date.now();
  _stat.calls += 1;
  try {
    const hfItems = await fetchAcademic(requested, o);
    const received = new Set(hfItems.map(item=>item.c));
    const other = list.filter(c => domestic ? !received.has(c) : !isHf(c));
    if (!hfItems.length) throw new Error("academic futuresSpot 无可用行");
    let otherData = null;
    if (other.length) {
      try { otherData = await fallback(other, { fresh: !!o.fresh }); }
      catch (err) { if (!domestic) throw err; otherData = {ok:false,items:[]}; }
      if (!domestic && (!otherData || otherData.ok === false)) throw new Error("国内子集原链路失败：" + ((otherData && otherData.error) || "unknown"));
    }
    const byCode = Object.create(null);
    hfItems.forEach((x) => { byCode[x.c] = x; });
    ((otherData && otherData.items) || []).forEach((x) => { if (x && other.includes(x.c)) byCode[x.c] = x; });
    const items = []; const got = Object.create(null);
    list.forEach((c) => { if (byCode[c]) { items.push(byCode[c]); got[c] = 1; } });
    const data = {
      ok: true, ts: new Date().toISOString(), ask: list.join(","), items,
      usable: FuturesCore.usable(items).length,
      unsupported: items.filter((x) => x.unsupported).map((x) => x.c),
      missing: list.filter((c) => !got[c]),
      cached: false,
      src: "academic-research",
      academic_codes: received.size, fallback_codes: other.length,
      ...(domestic ? { fallback_symbols: other, stale: !!otherData?.stale } : {}),
    };
    _stat.served += 1; _stat.foreign += foreign.length; _stat.domestic += list.length - foreign.length; _stat.lastMs = Date.now() - t0;
    return data;
  } catch (e) {
    _stat.fallbacks += 1;
    console.log("[futures-academic] 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    return orig();
  }
}

module.exports = { enabled, baseOf, timeoutOf, fetchQuotes, stat, resetMemory, isHf, normList };
