#!/usr/bin/env node
/* _probe_global_fut_format.js — 看 GlobalFuturesService 日K的字段格式（只读） */
"use strict";
const https = require("https");
const HEADERS = { "Referer": "https://finance.sina.com.cn/", "User-Agent": "Mozilla/5.0" };
function get(url) {
  return new Promise(resolve => {
    const req = https.get(url, { headers: HEADERS, timeout: 8000 }, res => {
      let d = ""; res.on("data", c => (d += c));
      res.on("end", () => resolve(d));
    });
    req.on("error", e => resolve("ERR:" + e.message));
    req.on("timeout", () => { req.destroy(); resolve("ERR:timeout"); });
  });
}
(async function () {
  for (const sym of ["GC", "SI", "CL"]) {
    const url = `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=${sym}&num=5`;
    const body = await get(url);
    const m = String(body).match(/(\[[\s\S]*\])\s*\)\s*;?\s*$/);
    console.log("=== " + sym + " ===");
    if (!m) { console.log("  无数组:", body.slice(0, 150)); continue; }
    const arr = JSON.parse(m[1]);
    console.log("  bars:", arr.length);
    console.log("  首条类型:", Array.isArray(arr[0]) ? "数组" : typeof arr[0]);
    console.log("  首条:", JSON.stringify(arr[0]));
    console.log("  末条:", JSON.stringify(arr[arr.length - 1]));
  }
})();
