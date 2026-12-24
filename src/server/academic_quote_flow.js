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

const MAX_CODES = 1200;       /* academic 东财契约上限 1800；留出 URL 编码余量，1200 只约 13KB，不撞 Node 16KB 请求头上限 */
const FALLBACK_CODES = 60;    /* academic 腾讯备援的单次上限；失败后切到这小批才能触发备援 */
const BSE_CONCURRENCY = 4;    /* 北交所备援逐只 fundFlow，公开学术源，限并发避免扇出 */

function batchesOf(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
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
  const headers = { accept: "application/json" };
  const key = (o.keyOf || keyOf)(env);
  if (key) headers["x-api-key"] = key;

  async function ask(codes) {
    const url = (o.baseOf || baseOf)(env) + "/api/v1/realtime/fundFlowBatch?codes=" + encodeURIComponent(codes.join(","));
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
  }

  let done = 0;
  for (const part of batchesOf(unique, MAX_CODES)) {
    try {
      done += await ask(part);
    } catch (e) {
      if (part.length <= FALLBACK_CODES) {
        log("[ulist-academic] 资金流补齐失败（保留快照口径）：" + String(e && e.message ? e.message : e).slice(0, 160));
        continue;
      }
      log("[ulist-academic] " + part.length + " 只批量补齐失败，改按 " + FALLBACK_CODES + " 只小批重试以启用备援");
      /* 大请求失败后先探一个小批；若小批也失败，不把其余代码继续打向上游。 */
      for (const tiny of batchesOf(part, FALLBACK_CODES)) {
        try { done += await ask(tiny); }
        catch (e2) {
          log("[ulist-academic] 小批重试仍失败，本段保留快照口径：" + String(e2 && e2.message ? e2.message : e2).slice(0, 160));
          break;
        }
      }
    }
  }
  /* 腾讯备援明确跳过北交所；对缺失 f66 的 bj 代码用 academic 已有的公开 fundFlow（东财单股，无需新授权）逐只补。 */
  const bse = diff.filter(row => {
    const m = byCode && byCode[row.f12];
    return m && /^bj/i.test(String(m.symbol || "")) && row.f66 == null;
  });
  async function fillBse(row) {
    const m = byCode[row.f12];
    const url = (o.baseOf || baseOf)(env) + "/api/v1/realtime/fundFlow?code=" + encodeURIComponent(m.symbol) + "&limit=1";
    const j = await requestJson(url, headers, (o.timeoutOf || timeoutOf)(env), o.http);
    if (!j || j.ok !== true || j.meta?.stale || j.meta?.authorization !== "open-licensed" || !Array.isArray(j.data?.rows))
      throw new Error("academic fundFlow(BSE) 来源、授权或结构不符");
    const f = j.data.rows[0];
    if (!f || f.main_net == null || f.super_large_net == null || !isFinite(Number(f.main_net)) || !isFinite(Number(f.super_large_net)))
      throw new Error("academic fundFlow(BSE) 缺 main_net/super_large_net");
    row.f62 = Number(f.main_net);
    row.f184 = f.main_net_ratio == null ? null : Number(f.main_net_ratio);
    row.f66 = Number(f.super_large_net);
    row.flowSrc = "eastmoney";
    return 1;
  }
  if (bse.length) {
    let bseDone = 0, bseFail = 0;
    /* 先只探 1 只：东财冷却时不要对 46 只逐一放大失败请求。 */
    try { bseDone += await fillBse(bse[0]); done++; }
    catch (e) { bseFail = bse.length; }
    if (bseDone) {
      let bi = 1;
      const worker = async () => {
        while (bi < bse.length) {
          const row = bse[bi++];
          try { bseDone += await fillBse(row); done++; }
          catch (e) { bseFail++; }
        }
      };
      await Promise.all(Array.from({ length: Math.min(BSE_CONCURRENCY, bse.length - 1) }, () => worker()));
    }
    if (bseDone) log("[ulist-academic] 北交所资金流逐只补齐 " + bseDone + "/" + bse.length + "（fundFlow）");
    if (bseFail) log("[ulist-academic] 北交所资金流补齐失败 " + bseFail + "/" + bse.length + "（保留原口径）");
  }
  return done;
}

module.exports = { enrichDiff, baseOf, timeoutOf, keyOf, getJson, MAX_CODES, FALLBACK_CODES, BSE_CONCURRENCY, batchesOf };
