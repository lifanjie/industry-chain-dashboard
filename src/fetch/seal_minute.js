/* =============================================================================
 * seal_minute.js — FTShare 分钟封单金额抓取（2026-11-07 新增）
 *
 * 数据源：FTShare stock-minute-seal API
 *   GET https://api.ftshare.com/api/v2/market/data/stock-minute-seal
 *   参数：trade_date=YYYYMMDD（必填）、symbol=代码（可选，不传返回全部）
 *   响应：每分钟最后一条有效行情的封单金额（元），按时间升序
 *
 * 凭据：环境变量 FTSHARE_API_KEY（不设则跳过，不报错）
 * 缓存：data/lhb/seal_cache/YYYYMMDD.json（按日缓存，幂等）
 *
 * ⚠ 免费版限时活动期间不限调用次数；结束后每日 1,000 次额度。
 *   本模块默认只在收盘链中按需调用，不做高频轮询。
 * ==========================================================================*/
"use strict";
const https = require("https");
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");

const API_BASE = "https://market.ft.tech/gateway/api/v2/market/data/stock-minute-seal";
const CACHE_DIR = path.join(DATA, "lhb", "seal_cache");
const TIMEOUT = 30000;

/** 从环境变量读取 API Key；未设返回 null */
function apiKey() {
  return process.env.FTSHARE_API_KEY || null;
}

/** 日期格式 YYYY-MM-DD → YYYYMMDD */
function ymd8(day) { return String(day).replace(/\D/g, "").slice(0, 8); }

/** HTTP GET with API key header */
function httpGet(url, key) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { "FTSHARE_API_KEY": key, "Content-Type": "application/json" },
      timeout: TIMEOUT
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => body += chunk);
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error("HTTP " + res.statusCode + ": " + body.slice(0, 200)));
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error("JSON parse error: " + e.message)); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

/**
 * 获取某日某只股票的分钟封单数据。
 * @param {string} day - 交易日 YYYY-MM-DD 或 YYYYMMDD
 * @param {string} [code] - 股票代码（6位裸码或带后缀如 600519.SH）；不传返回全部
 * @returns {Promise<{ok:boolean, day:string, stocks:Array, error?:string, cached?:boolean}>}
 */
async function fetchSealMinute(day, code) {
  const d8 = ymd8(day);
  const key = apiKey();
  if (!key) return { ok: false, day: d8, stocks: [], error: "FTSHARE_API_KEY 未设置" };

  // 检查缓存
  const cacheFile = path.join(CACHE_DIR, d8 + (code ? "_" + code.replace(/\./g, "") : "_all") + ".json");
  try {
    const cached = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (cached && cached.day === d8 && Array.isArray(cached.stocks)) {
      return { ok: true, day: d8, stocks: cached.stocks, cached: true };
    }
  } catch (e) { /* no cache */ }

  // 构建 URL
  let url = API_BASE + "?trade_date=" + d8;
  if (code) {
    // 转换裸码为 FTShare 格式（6位.SH/.SZ）
    const bare = String(code).replace(/[^0-9]/g, "");
    if (bare.length === 6) {
      const suffix = /^(6|9)/.test(bare) ? ".SH" : ".SZ";
      url += "&symbol=" + bare + suffix;
    } else {
      url += "&symbol=" + code;
    }
  }

  try {
    const resp = await httpGet(url, key);
    if (!resp || resp.code !== 0) {
      return { ok: false, day: d8, stocks: [], error: (resp && resp.message) || "API returned non-zero code" };
    }
    const stocks = (resp.data && resp.data.stocks) || [];
    // 写缓存
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const tmp = cacheFile + "." + process.pid + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ day: d8, stocks: stocks, fetchedAt: new Date().toISOString() }), "utf8");
      fs.renameSync(tmp, cacheFile);
    } catch (e) { /* cache write failed, non-fatal */ }
    return { ok: true, day: d8, stocks: stocks, cached: false };
  } catch (e) {
    return { ok: false, day: d8, stocks: [], error: e.message };
  }
}

/**
 * 从缓存或 API 获取某日全部封单数据，返回 code → minutes[] 映射。
 * minutes[] 每项：{ minute: "HH:MM", direction: "up"/"down", seal_amount_yuan: string }
 */
async function getSealMap(day, code) {
  const r = await fetchSealMinute(day, code);
  if (!r.ok || !r.stocks.length) return {};
  const map = {};
  r.stocks.forEach(s => {
    if (s.symbol && Array.isArray(s.minutes)) map[s.symbol] = s.minutes;
  });
  return map;
}

/**
 * 计算封单趋势摘要：首封时刻、末封时刻、峰值封单、谷值封单、趋势方向。
 * @param {Array} minutes - [{minute, direction, seal_amount_yuan}]
 * @returns {{firstMin:string, lastMin:string, peakYuan:number, troughYuan:number, trend:"增厚"|"变薄"|"波动"|null, points:number}}
 */
function summarizeSealTrend(minutes) {
  if (!minutes || !minutes.length) return { firstMin: null, lastMin: null, peakYuan: 0, troughYuan: 0, trend: null, points: 0 };
  const upMins = minutes.filter(m => m.direction === "up");
  if (!upMins.length) return { firstMin: null, lastMin: null, peakYuan: 0, troughYuan: 0, trend: null, points: 0 };
  const amounts = upMins.map(m => parseFloat(m.seal_amount_yuan) || 0);
  const peak = Math.max.apply(null, amounts);
  const trough = Math.min.apply(null, amounts);
  const first = upMins[0].minute;
  const last = upMins[upMins.length - 1].minute;
  // 趋势：比较前半段均值 vs 后半段均值
  let trend = null;
  if (amounts.length >= 4) {
    const mid = Math.floor(amounts.length / 2);
    const avg1 = amounts.slice(0, mid).reduce((s, v) => s + v, 0) / mid;
    const avg2 = amounts.slice(mid).reduce((s, v) => s + v, 0) / (amounts.length - mid);
    if (avg2 > avg1 * 1.1) trend = "增厚";
    else if (avg2 < avg1 * 0.9) trend = "变薄";
    else trend = "波动";
  }
  return { firstMin: first, lastMin: last, peakYuan: peak, troughYuan: trough, trend: trend, points: amounts.length };
}

module.exports = { fetchSealMinute: fetchSealMinute, getSealMap: getSealMap, summarizeSealTrend: summarizeSealTrend, apiKey: apiKey };
