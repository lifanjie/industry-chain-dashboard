/* =============================================================================
 * us_quotes.js — 隔夜美股报价（独立页 /api/us 的唯一抓取实现；2026-11-06 新增）
 *
 * 为什么不复用 `us_fetch.js`：那个模块走新浪、**MAX_CODES=60**、且不返回市值/时间，
 *   而独立页要一次展示 `US_DEFAULT` 148 条并做市值加权。这里用主看板同一套上游：
 *   腾讯批量（GBK 响应里的数字字段）→ 东财 `push2` 兜底（105.USSKHY / 105.SSNLF 等 OTC）。
 *
 * 纪律：
 *   · 抓不到 ⇒ `quotes[c] = null` / 不设键，**绝不补 0**；调用方按 n 展示；
 *   · 腾讯字段 [3]=现价 [4]=昨收 [30]=时间 [31]=涨跌额 [32]=涨跌幅% [45]=市值；
 *     用 (现价/昨收−1) 反算一遍，与 [32] 差 >0.15pp 标 suspect（页面排除出组均值）；
 *   · 30s 缓存；`fresh` 绕过；单批失败只影响缺的标的。
 * ==========================================================================*/
"use strict";
const https = require("https");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const TTL = 30 * 1000;
const SUSPECT_PCT = 0.15;
const cache = { t: 0, key: "", data: null };

function getText(url) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://gu.qq.com/" }, timeout: 15000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return rej(new Error("HTTP " + r.statusCode)); }
      const b = []; r.on("data", c => b.push(c));
      r.on("end", () => res(Buffer.concat(b).toString("latin1")));
    });
    req.on("error", rej); req.on("timeout", () => { req.destroy(); rej(new Error("timeout")); });
  });
}
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };

/** 纯函数：腾讯 `v_usXXX="..."` → {code: quote}；坏行不产出假数据。 */
function parseTencent(text, codes) {
  const out = {};
  (codes || []).forEach(c => {
    const m = String(text || "").match(new RegExp("v_" + c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '="([^"]*)"'));
    if (!m) return;
    const f = m[1].split("~");
    if (f.length < 33) return;
    const price = num(f[3]), pct = num(f[32]), prev = num(f[4]);
    if (price == null || pct == null) return;
    const calc = (prev != null && prev > 0) ? (price / prev - 1) * 100 : null;
    out[c] = { code: c, price: price, pct: pct, chg: num(f[31]), prevClose: prev,
      mcap: num(f[45]), ts: String(f[30] || ""), source: "tencent",
      suspect: calc != null && Math.abs(calc - pct) > SUSPECT_PCT, calcPct: calc };
  });
  return out;
}

/** 纯函数：东财 ulist diff → {code: quote}；`items` 用来把 f12 匹配回 us 代码。 */
function parseEM(j, items) {
  const out = {};
  const diff = j && j.data && j.data.diff;
  if (!Array.isArray(diff)) return out;
  const want = (items || []).map(x => ({ c: x.c, key: String(x.secid || "").replace(/^[0-9]+\./, "").toUpperCase() }));
  diff.forEach(d => {
    if (!d || d.f12 == null || d.f3 == null) return;
    const key = String(d.f12).toUpperCase();
    const hit = want.find(x => x.key === key || key.endsWith(x.key) || x.key.endsWith(key));
    if (!hit) return;
    out[hit.c] = { code: hit.c, price: num(d.f2), pct: num(d.f3), chg: num(d.f4), prevClose: null,
      mcap: null, ts: "", source: "em", suspect: false, calcPct: null };
  });
  return out;
}

/** items: US_DEFAULT 条目（含 c/src/secid）。返回 {quotes, source, errors, cached}。 */
async function fetchQuotes(items, opts) {
  const o = opts || {};
  const list = [];
  const seen = {};
  (items || []).forEach(x => { if (x && x.c && !seen[x.c]) { seen[x.c] = 1; list.push(x); } });
  const key = list.map(x => x.c).sort().join(",");
  const now = Date.now();
  if (!o.fresh && cache.data && cache.key === key && now - cache.t < TTL) {
    return { quotes: cache.data, source: "cache", errors: [], cached: true };
  }
  const txList = list.filter(x => x.src !== "em" || /^us/i.test(x.c));
  const errs = [];
  let quotes = {};
  if (txList.length) {
    const url = "https://qt.gtimg.cn/q=" + txList.map(x => x.c).join(",");
    try {
      const text = o.fetchText ? await o.fetchText(url) : await getText(url);
      quotes = parseTencent(text, txList.map(x => x.c));
    } catch (e) { errs.push("tencent: " + e.message); }
  }
  const emList = list.filter(x => x.src === "em" && !quotes[x.c]);
  if (emList.length) {
    const secids = emList.map(x => x.secid).join(",");
    const url = "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f12,f14,f2,f3,f4&secids=" + secids;
    try {
      const text = o.fetchText ? await o.fetchText(url) : await getText(url);
      const j = JSON.parse(text);
      const em = parseEM(j, emList);
      Object.keys(em).forEach(c => { if (!quotes[c]) quotes[c] = em[c]; });
    } catch (e) { errs.push("em: " + e.message); }
  }
  if (Object.keys(quotes).length) cache.t = now, cache.key = key, cache.data = quotes;
  return { quotes: quotes, source: "tencent+em", errors: errs, cached: false };
}

module.exports = { fetchQuotes, parseTencent, parseEM, TTL, SUSPECT_PCT };
