/* =============================================================================
 * ftshare_enrich.js — FTShare 免费版数据增强（龙虎榜明细 + 资金流向）
 *
 * 数据源：FTShare limit_list / abnormal_trading_details / stock_capital_flows
 *   均为免费版可用接口（2026-11-07 实测确认）
 *
 * 凭据：环境变量 FTSHARE_API_KEY（不设则跳过）
 * 缓存：data/lhb/seal_cache/YYYYMMDD_*.json
 * ==========================================================================*/
"use strict";
const https = require("https");
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");
const DC = require("../shared/day_cache.js");   /* ★ 2026-11-29：按日缓存「还能不能用」的唯一判据（龙虎榜 18:05 才发布） */

const BASE = "https://market.ft.tech/gateway/api/v1/market/data";
const CACHE_DIR = path.join(DATA, "lhb", "seal_cache");
const TIMEOUT = 30000;

function apiKey() { return process.env.FTSHARE_API_KEY || null; }
function ymd8(day) { return String(day).replace(/\D/g, "").slice(0, 8); }

function httpGet(url, key) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "FTSHARE_API_KEY": key, "Content-Type": "application/json" }, timeout: TIMEOUT }, res => {
      let body = ""; res.setEncoding("utf8");
      res.on("data", c => body += c);
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error("HTTP " + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error("JSON parse: " + e.message)); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

function readCache(file) {
  try { return JSON.parse(fs.readFileSync(path.join(CACHE_DIR, file), "utf8")); } catch (e) { return null; }
}
function writeCache(file, data) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const fp = path.join(CACHE_DIR, file);
    const tmp = fp + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
    fs.renameSync(tmp, fp);
  } catch (e) { /* non-fatal */ }
}

/** 龙虎榜明细（abnormal_trading_details） */
async function fetchLhbDetails(day) {
  const d8 = ymd8(day), key = apiKey();
  if (!key) return { ok: false, rows: [], error: "no key" };
  const cacheFile = d8 + "_lhb_detail.json";
  const cached = readCache(cacheFile);
  if (DC.usable(cached, d8, Date.now(), { finalMin: DC.LHB_FINAL_MIN })) return { ok: true, rows: cached.rows, cached: true };
  /* ★ 2026-11-29：未到发布时点就不打上游（09:25 写过的 0 行缓存曾把一整天冻成空，见 day_cache.js 抬头） */
  if (!DC.published(d8, Date.now(), DC.LHB_FINAL_MIN)) return { ok: true, rows: (cached && cached.rows) || [], cached: true, pending: true };
  try {
    const r = await httpGet(BASE + "/abnormal-trading-details?date=" + d8 + "&page_size=200", key);
    const records = (r && r.data && Array.isArray(r.data.records)) ? r.data.records : [];
    const rows = records.map(x => ({
      symbol: x.symbol || "", reason: x.reason || "",
      topBuyers: (x.top_buyers || []).map(b => ({ name: b.name, buy: +b.buy || 0, sell: +b.sell || 0, net: +b.net || 0 })),
      topSellers: (x.top_sellers || []).map(s => ({ name: s.name, buy: +s.buy || 0, sell: +s.sell || 0, net: +s.net || 0 }))
    }));
    writeCache(cacheFile, { day: d8, rows: rows, fetchedAt: new Date().toISOString() });
    return { ok: true, rows: rows, cached: false };
  } catch (e) { return { ok: false, rows: [], error: e.message }; }
}

/** 个股资金流向（stock_capital_flows） */
async function fetchCapitalFlow(day, symbol) {
  const d8 = ymd8(day), key = apiKey();
  if (!key) return { ok: false, data: null, error: "no key" };
  const bare = String(symbol || "").replace(/[^0-9]/g, "");
  const suffix = /^(6|9)/.test(bare) ? ".SH" : ".SZ";
  const sym = bare + suffix;
  const cacheFile = d8 + "_flow_" + bare + ".json";
  const cached = readCache(cacheFile);
  if (cached && cached.day === d8) return { ok: true, data: cached.data, cached: true };
  try {
    const r = await httpGet(BASE + "/stock-capital-flows?date=" + d8 + "&symbol=" + sym, key);
    const records = (r && r.data && Array.isArray(r.data.records)) ? r.data.records : (Array.isArray(r && r.data) ? r.data : []);
    const flow = records.length ? records[0] : null;
    if (flow) writeCache(cacheFile, { day: d8, data: flow, fetchedAt: new Date().toISOString() });
    return { ok: !!flow, data: flow, cached: false };
  } catch (e) { return { ok: false, data: null, error: e.message }; }
}

/** 批量获取多只股票的资金流向（并发限制 5） */
async function fetchCapitalFlowsBatch(day, symbols) {
  const results = {};
  const CONCURRENCY = 5;
  for (let i = 0; i < symbols.length; i += CONCURRENCY) {
    const batch = symbols.slice(i, i + CONCURRENCY);
    const promises = batch.map(sym => fetchCapitalFlow(day, sym).then(r => { results[sym.replace(/[^0-9]/g, "")] = r.data; }));
    await Promise.all(promises);
    if (i + CONCURRENCY < symbols.length) await new Promise(r => setTimeout(r, 200));
  }
  return results;
}

module.exports = { fetchLhbDetails: fetchLhbDetails, fetchCapitalFlow: fetchCapitalFlow, fetchCapitalFlowsBatch: fetchCapitalFlowsBatch, apiKey: apiKey };
