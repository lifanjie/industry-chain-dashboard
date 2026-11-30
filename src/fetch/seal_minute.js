/* =============================================================================
 * seal_minute.js — FTShare 涨停封单数据抓取（2026-11-07 新增，2026-11-07 改版）
 *
 * 数据源：FTShare limit_list API（免费版可用 ✅）
 *   GET https://market.ft.tech/gateway/api/v1/market/data/limit-list
 *   参数：trade_date=YYYYMMDD（必填）、limit_type=up/down/up_break（必填）
 *
 * ⚠ stock_minute_seal（分钟级封单时序）是进阶版接口，免费版返回空。
 *   本模块改用 limit_list（免费版），提供：
 *     · first_limit_up_time  首封时间
 *     · limit_up_break_count 炸板次数
 *     · limit_up_seal_value  封单金额（元）
 *     · limit_up_enter[]     封板时刻列表
 *     · limit_up_break[]     开板时刻列表
 *
 * 凭据：环境变量 FTSHARE_API_KEY（不设则跳过，不报错）
 * 缓存：data/lhb/seal_cache/YYYYMMDD_limit.json（按日缓存，幂等）
 * ==========================================================================*/
"use strict";
const https = require("https");
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");
const DC = require("../shared/day_cache.js");   /* ★ 2026-11-29：按日缓存「还能不能用」的唯一判据（见其抬头：09:25 的 10 行曾被冻一整天） */

const API_BASE = "https://market.ft.tech/gateway/api/v1/market/data/limit-list";
const CACHE_DIR = path.join(DATA, "lhb", "seal_cache");
const TIMEOUT = 30000;

function apiKey() { return process.env.FTSHARE_API_KEY || null; }
function ymd8(day) { return String(day).replace(/\D/g, "").slice(0, 8); }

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
 * 获取某日涨停池封单数据（免费版 limit_list）。
 * @returns {Promise<{ok:boolean, day:string, rows:Array, error?:string, cached?:boolean}>}
 *   rows[]: {symbol, firstSeal, breakCount, sealValue, enterTimes[], breakTimes[]}
 */
async function fetchLimitSeal(day, opts) {
  const d8 = ymd8(day);
  const key = apiKey();
  if (!key) return { ok: false, day: d8, rows: [], error: "FTSHARE_API_KEY 未设置" };

  const cacheFile = path.join(CACHE_DIR, d8 + "_limit.json");
  let cached = null;
  try {
    cached = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (DC.usable(cached, d8, Date.now(), { finalMin: DC.CLOSE_FINAL_MIN, expect: opts && opts.expect })) return { ok: true, day: d8, rows: cached.rows, cached: true };
  } catch (e) { /* no cache */ }

  const url = API_BASE + "?trade_date=" + d8 + "&limit_type=up";
  try {
    const resp = await httpGet(url, key);
    if (!resp || resp.code !== 200) return { ok: false, day: d8, rows: [], error: (resp && resp.message) || "API error" };
    const raw = Array.isArray(resp.data) ? resp.data : [];
    const rows = raw.map(r => ({
      symbol: r.symbol || "",
      firstSeal: r.first_limit_up_time || null,
      breakCount: r.limit_up_break_count != null ? +r.limit_up_break_count : null,
      sealValue: r.limit_up_seal_value != null ? parseFloat(r.limit_up_seal_value) : null,
      enterTimes: Array.isArray(r.limit_up_enter) ? r.limit_up_enter : [],
      breakTimes: Array.isArray(r.limit_up_break) ? r.limit_up_break : [],
      status: r.status || null,
      /* ★ 2026-11-08 扩展：涨停价 + 完整时刻序列（封板质量评分用） */
      limitUpPrice: r.limit_up_price != null ? parseFloat(r.limit_up_price) : null,
      ready: r.ready != null ? !!r.ready : null
    }));
    if (rows.length) try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const tmp = cacheFile + "." + process.pid + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ day: d8, rows: rows, fetchedAt: new Date().toISOString() }), "utf8");
      fs.renameSync(tmp, cacheFile);
    } catch (e) { /* cache write failed, non-fatal */ }
    return { ok: true, day: d8, rows: rows, cached: false };
  } catch (e) {
    /* ★ 2026-11-29：重取失败时回退旧缓存（真实但可能不全）—— 宁可显示部分值，也不要把整列变空 */
    if (cached && Array.isArray(cached.rows) && cached.rows.length) return { ok: true, day: d8, rows: cached.rows, cached: true, stale: true, error: e.message };
    return { ok: false, day: d8, rows: [], error: e.message };
  }
}

/**
 * 返回 code → sealInfo 映射（code 为 6 位裸码）。
 */
async function getSealMap(day, opts) {
  const r = await fetchLimitSeal(day, opts);
  if (!r.ok) return {};
  const map = {};
  r.rows.forEach(row => {
    const bare = (row.symbol || "").replace(/[^0-9]/g, "");
    if (bare.length === 6) map[bare] = row;
  });
  return map;
}

/**
 * 基于封单数据推断开板意图（补充 tOpenIntent 的第 6 维度）。
 * 利用 limit_list 的 enterTimes/breakTimes/sealValue 做更精确的判断。
 */
function enrichIntent(sealInfo, existingIntent) {
  if (!sealInfo || !existingIntent) return existingIntent;
  // 如果已有明确意图且封单数据一致，不覆盖
  // 这里只做增强：当现有意图是"中性"时，用封单数据尝试细化
  if (existingIntent !== "中性") return existingIntent;
  const bc = sealInfo.breakCount;
  const sv = sealInfo.sealValue;
  if (bc != null && sv != null) {
    if (bc <= 1 && sv >= 5e7) return "被动";  // 单次开板 + 封单≥5千万 → 洗盘
    if (bc >= 3 && sv < 3e7) return "主动";   // 多次开板 + 封单<3千万 → 出货
  }
  return existingIntent;
}

/**
 * ★ 2026-11-08：封板质量评分（0-100，越高越强）。
 * 基于 FTShare limit-list 的 enterTimes/breakTimes 时刻序列计算：
 *   · 封板持续占比（最后封板到收盘 / 全天交易时长）— 权重 40%
 *   · 平均开板时长（秒，越短越强）— 权重 30%
 *   · 封板次数（越少越强，1次=满分）— 权重 20%
 *   · 炸板次数（0次=满分）— 权重 10%
 * 返回 null 表示数据不足无法评分。
 */
function sealQuality(sealInfo) {
  if (!sealInfo || !sealInfo.enterTimes || !sealInfo.enterTimes.length) return null;
  const enters = sealInfo.enterTimes;
  const breaks = sealInfo.breakTimes || [];
  /* 解析 HH:MM:SS → 秒数（从 09:30 起算） */
  function parseSec(t) {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(t || ""));
    if (!m) return null;
    return (+m[1]) * 3600 + (+m[2]) * 60 + (m[3] ? +m[3] : 0);
  }
  const CLOSE_SEC = 15 * 3600;       /* 15:00 */
  const OPEN_SEC = 9 * 3600 + 30 * 60; /* 09:30 */
  const DAY_SEC = CLOSE_SEC - OPEN_SEC; /* 19800 秒 */

  /* ① 封板持续占比：最后一次封板到收盘 */
  const lastEnter = parseSec(enters[enters.length - 1]);
  if (lastEnter == null) return null;
  const sealDuration = Math.max(0, CLOSE_SEC - lastEnter);
  const sealPct = sealDuration / DAY_SEC;  /* 0~1 */
  const scoreSeal = Math.min(100, sealPct * 100);  /* 全天封=100, 尾盘封=低 */

  /* ② 平均开板时长：每次 break→下一次 enter 的时间差 */
  let avgBreakSec = 0, breakPairs = 0;
  for (let i = 0; i < breaks.length; i++) {
    const bSec = parseSec(breaks[i]);
    /* 找 break 之后最近的 enter */
    for (let j = 0; j < enters.length; j++) {
      const eSec = parseSec(enters[j]);
      if (eSec != null && bSec != null && eSec > bSec) {
        avgBreakSec += (eSec - bSec);
        breakPairs++;
        break;
      }
    }
  }
  const avgBreak = breakPairs > 0 ? avgBreakSec / breakPairs : 0;
  /* 开板<60秒=满分，>600秒=0分 */
  const scoreBreak = avgBreak <= 0 ? 100 : Math.max(0, 100 - (avgBreak / 6));

  /* ③ 封板次数（1次=100，每多一次扣20） */
  const scoreEnter = Math.max(0, 100 - (enters.length - 1) * 20);

  /* ④ 炸板次数（0次=100，每多一次扣25） */
  const bc = sealInfo.breakCount != null ? sealInfo.breakCount : breaks.length;
  const scoreBc = Math.max(0, 100 - bc * 25);

  /* 加权综合 */
  const score = Math.round(scoreSeal * 0.4 + scoreBreak * 0.3 + scoreEnter * 0.2 + scoreBc * 0.1);
  return { score: Math.min(100, Math.max(0, score)), sealPct: +(sealPct * 100).toFixed(1), avgBreakSec: Math.round(avgBreak), enterCount: enters.length, breakCount: bc };
}

module.exports = { fetchLimitSeal: fetchLimitSeal, getSealMap: getSealMap, enrichIntent: enrichIntent, sealQuality: sealQuality, apiKey: apiKey };
