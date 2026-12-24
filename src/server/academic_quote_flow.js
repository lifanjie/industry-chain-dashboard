/* academic_quote_flow.js — `/api/ulist` 的按请求代码批量资金流补齐（academic fundFlowBatch）。
 * 只对本次请求的 diff 代码调用 8787；失败保留原快照资金流，不阻塞行情。 */
"use strict";
const http = require("http");
const https = require("https");
const fs = require("fs");
let _keyFileCache = { path: "", value: "" };

function baseOf(env) { return String((env || process.env).ACADEMIC_API_BASE || "http://127.0.0.1:8787").replace(/\/+$/, ""); }
function timeoutOf(env) {
  const n = parseInt((env || process.env).ACADEMIC_QUOTE_TIMEOUT_MS || "", 10);
  return isFinite(n) && n >= 1000 ? Math.min(180000, n) : 45000;
}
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
    if (typeof req.setTimeout === "function") req.setTimeout(timeoutMs, () => { req.destroy(new Error("timeout after " + timeoutMs + "ms")); });
  });
}

async function enrichDiff(diff, byCode, opts) {
  const o = opts || {}, env = o.env || process.env;
  const log = typeof o.log === "function" ? o.log : function () { };
  if (String(env.ACADEMIC_QUOTE_ENRICH || "") !== "1" || !Array.isArray(diff) || !diff.length) return 0;
  const symbols = [];
  for (const row of diff) { const m = byCode && byCode[row.f12]; if (m && m.symbol) symbols.push(m.symbol); }
  const unique = Array.from(new Set(symbols));
  if (!unique.length) return 0;
  const requestJson = o.getJson || getJson;
  const url = (o.baseOf || baseOf)(env) + "/api/v1/realtime/fundFlowBatch?codes=" + encodeURIComponent(unique.join(","));
  const headers = { accept: "application/json" };
  const key = (o.keyOf || keyOf)(env);
  if (key) headers["x-api-key"] = key;
  try {
    const j = await requestJson(url, headers, (o.timeoutOf || timeoutOf)(env), o.http);
    if (!j || j.ok !== true || !["eastmoney_fundflow", "tencent_fundflow"].includes(j.source) || j.meta?.stale ||
        j.meta?.authorization !== "open-licensed" || !Array.isArray(j.data?.rows))
      throw new Error("academic fundFlowBatch 来源、授权或结构不符");
    const map = new Map();
    for (const r of j.data.rows) if (r && r.code) map.set(String(r.code).toLowerCase(), r);
    let n = 0;
    for (const row of diff) {
      const m = byCode && byCode[row.f12];
      const f = m && map.get(String(m.symbol).toLowerCase());
      if (!f || f.main_net == null || !isFinite(Number(f.main_net))) continue;
      row.f62 = Number(f.main_net);
      row.f184 = f.main_pct == null ? null : Number(f.main_pct);
      row.f66 = f.super_large_net == null ? null : Number(f.super_large_net);
      row.flowSrc = f.flow_source === "tencent" ? "tencent" : "eastmoney";
      n++;
    }
    return n;
  } catch (e) {
    log("[ulist-academic] 资金流批量补齐失败（保留快照口径）：" + String(e && e.message ? e.message : e).slice(0, 160));
    return 0;
  }
}

module.exports = { enrichDiff, baseOf, timeoutOf, keyOf, getJson };
