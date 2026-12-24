/* =============================================================================
 * futures_fetch.js — 期货行情抓取（Node 端专用；server.js 与 alerts_server.js 共用）
 *
 * 为什么单独成模块：上游抓取（新浪 hq.sinajs + Referer 防盗链 + GBK 解码 + 30s 缓存）
 * 原本只写在 server.js 的 /api/futures 里。期货告警需要**同一份行情、同一份缓存**——
 * 各写一遍就会出现"面板显示一个价、告警按另一个价判定"的漂移，而且限流会翻倍。
 *
 * 浏览器不使用本文件（前端走 /api/futures 代理）。
 * 依赖：futures_core.js（三套字段布局的解析）
 *
 * 关键约束：`fetchText` 可注入，便于离线测试缓存与解析链路而不打网络。
 * ==========================================================================*/
"use strict";
const https = require("https");
const FuturesCore = require("../core/futures_core.js");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const TTL = 30000;        // 上游缓存：期货盘中变化快，30s 是"够新"与"别被限流"的折中
const MAX_CODES = 60;

/* 默认抓取：返回 Buffer（需要自己按 GBK 解码） */
function getBuf(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: Object.assign({ "User-Agent": UA }, headers), timeout: timeoutMs || 12000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      const c = []; r.on("data", d => c.push(d));
      r.on("end", () => resolve(Buffer.concat(c)));
    });
    req.on("timeout", () => req.destroy(new Error("超时")));
    req.on("error", reject);
  });
}
function decode(buf) {
  /* 新浪该接口是 GBK（含中文品种名）。环境未编入 ICU 时退回 latin1 ——
   * 数字与代码都是 ASCII，解析仍可用，只是名称会乱码。 */
  try { return new TextDecoder("gbk").decode(buf); } catch (e) { return buf.toString("latin1"); }
}

/* 代码规范化：去空、去重、逐个过 futures_core 的白名单、限量 */
function normalizeCodes(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || "").split(",");
  const seen = Object.create(null), out = [];
  list.forEach(s => {
    const c = String(s).trim();
    if (!c || seen[c] || !FuturesCore.codeOk(c)) return;
    seen[c] = 1;
    if (out.length < MAX_CODES) out.push(c);
  });
  return out;
}

const cache = new Map();   // key = 规范化代码串 → { ts, data }

/* 抓取并解析。返回 { ok, ts, ask, items, usable, unsupported, missing, error } —— 不抛异常。
 * opts.fresh     : true 忽略缓存
 * opts.fetchText : 注入的抓取函数 (url) => Promise<string>，离线测试用
 * opts.ttl       : 覆盖缓存时长（测试用） */
async function fetchQuotes(codes, opts) {
  if (!opts?.fetchText && process.env.ACADEMIC_FUTURES_PRIMARY === "1")
    return require("./academic_futures.js").fetchQuotes(normalizeCodes(codes), {...opts, fallback:fetchLegacy});
  return fetchLegacy(codes, opts);
}
async function fetchLegacy(codes, opts) {
  const o = opts || {};
  const list = normalizeCodes(codes);
  if (!list.length) return { ok: false, error: "no valid codes", items: [], ask: "" };
  const key = list.join(",");
  const hit = cache.get(key);
  const ttl = o.ttl != null ? o.ttl : TTL;
  if (!o.fresh && hit && Date.now() - hit.ts < ttl) {
    return Object.assign({}, hit.data, { cached: true });
  }
  try {
    const text = o.fetchText
      ? await o.fetchText(key)
      : decode(await getBuf("https://hq.sinajs.cn/list=" + key, { Referer: "https://finance.sina.com.cn/" }));
    const items = FuturesCore.parse(text);
    const got = Object.create(null);
    items.forEach(x => { got[x.c] = 1; });
    const data = {
      ok: true, ts: new Date().toISOString(), ask: key, items: items,
      usable: FuturesCore.usable(items).length,
      unsupported: items.filter(x => x.unsupported).map(x => x.c),
      missing: list.filter(c => !got[c]),
      cached: false
    };
    cache.set(key, { ts: Date.now(), data: data });
    if (cache.size > 40) cache.delete(cache.keys().next().value);   // 简单容量上限
    return data;
  } catch (e) {
    /* 保留上一次成功的缓存：上游抖动时告警与面板都退回最近一次已知值，而不是变成空 */
    if (hit) return Object.assign({}, hit.data, { cached: true, stale: true, error: e.message });
    return { ok: false, error: e.message, items: [], ask: key };
  }
}

module.exports = { fetchQuotes, fetchLegacy, normalizeCodes, decode, getBuf, TTL, MAX_CODES };
