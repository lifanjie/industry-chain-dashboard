#!/usr/bin/env node
/* _probe_sina_global_fut.js — 探测新浪"全球期货"日K端点（只读，一次性）
 * 用途：黄金/白银/原油的 futMap 主力映射是 hf_GC / hf_SI / hf_CL（COMEX/NYMEX），
 *       国内 AU0/AG0/SC0 只覆盖 10 只 A 股，海外覆盖 28 只。先确认哪条端点能取到。 */
"use strict";
const https = require("https");

const HEADERS = { "Referer": "https://finance.sina.com.cn/", "User-Agent": "Mozilla/5.0" };

/* 候选端点 × 候选 symbol 写法 */
const ENDPOINTS = [
  { name: "InnerFutures(国内)", url: s => `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/InnerFuturesNewService.getDailyKLine?symbol=${s}&num=50` },
  { name: "OuterFutures(海外)", url: s => `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/OuterFuturesNewService.getDailyKLine?symbol=${s}&num=50` },
  { name: "GlobalFuturesService", url: s => `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=${s}&num=50` },
  { name: "GlobalFuturesService(2)", url: s => `https://finance.sina.com.cn/futures/api/openapi.php/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=${s}&num=50` },
  { name: "GlobalFuturesService(3)", url: s => `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=${s}` }
];
const SYMBOLS = ["GC", "hf_GC", "CL", "hf_CL", "SI", "hf_SI", "AU0", "SC0"];

function get(url, timeoutMs) {
  return new Promise(resolve => {
    const req = https.get(url, { headers: HEADERS, timeout: timeoutMs || 8000 }, res => {
      let d = ""; res.on("data", c => (d += c));
      res.on("end", () => resolve({ status: res.statusCode, body: d }));
    });
    req.on("error", e => resolve({ error: e.message }));
    req.on("timeout", () => { req.destroy(); resolve({ error: "timeout" }); });
  });
}

/* JSONP 剥壳：取最后一对 (...) 里的 JSON 数组 */
function parseJsonp(body) {
  if (!body) return null;
  const m = String(body).match(/(\[[\s\S]*\])\s*\)\s*;?\s*$/);
  if (!m) return null;
  try { const a = JSON.parse(m[1]); return Array.isArray(a) ? a : null; } catch (e) { return null; }
}

(async function main() {
  console.log("=== 新浪全球期货端点探测 ===\n");
  const wins = [];
  for (const ep of ENDPOINTS) {
    for (const sym of SYMBOLS) {
      const r = await get(ep.url(sym));
      if (r.error) { console.log(`  ✗ ${ep.name} symbol=${sym} → ${r.error}`); continue; }
      const arr = parseJsonp(r.body);
      if (arr && arr.length) {
        const sample = arr[arr.length - 1];
        console.log(`  ✓ ${ep.name} symbol=${sym} → ${arr.length} bars, 最早=${sample && (sample.d || sample[0])}`);
        wins.push({ ep: ep.name, sym });
      } else {
        const head = String(r.body || "").slice(0, 70).replace(/\s+/g, " ");
        console.log(`  · ${ep.name} symbol=${sym} → status=${r.status} 无数组 | ${head}`);
      }
      await new Promise(r2 => setTimeout(r2, 120));
    }
    console.log("");
  }
  console.log("=== 可用组合 ===");
  if (wins.length) wins.forEach(w => console.log(`  ${w.ep}  ⇐  ${w.sym}`));
  else console.log("  （无）");
})();
