/* =============================================================================
 * academic_fx.js — `/api/fx` 取数的 academic 主源（opt-in ACADEMIC_FX_PRIMARY=1）
 *
 * 用户 2026-12-20 决策（R72）：「允许：把 Sina hq FX 端点注册为 academic 新 provider（用户确认）」。
 *   academic 8787 实时能力 `fxSpot`（R73 新增，provider = sina_fx；同一上游 hq.sinajs.cn/list=fx_susdcnh,fx_susdcny）：
 *     GET {ACADEMIC_API_BASE}/api/v1/realtime/fxSpot            （x-api-key）
 *     data.rows = [{pair:"cnh"|"cny", name, time:"HH:MM:SS", price, prev, chg, pct}]
 *   → 映射为 D:\dsh /api/fx 原响应形状：{cnh:{time,price,chg,pct}, cny:{time,price,chg,pct}}（与 serveFx 原链路一致）。
 *
 * 失败纪律：未启用 → 原 serveFx 链路不变；enabled 时主源失败 → 调用方回退原 serveFx(res, fresh, true)（不伪造数据）。
 * 开关（默认关）：ACADEMIC_FX_PRIMARY=1；ACADEMIC_API_BASE（默认 http://127.0.0.1:8787）；ACADEMIC_API_KEY 或 ACADEMIC_API_KEY_FILE；
 *   ACADEMIC_FX_TIMEOUT_MS（默认 15000）。
 * ==========================================================================*/
"use strict";

const http = require("http");
const https = require("https");
const fs = require("fs");

const DEFAULT_BASE = "http://127.0.0.1:8787";
const DEFAULT_TIMEOUT_MS = 15000;

let _keyFileCache = { path: "", value: "" };
let _stat = { calls: 0, served: 0, fallbacks: 0, lastMs: 0 };
function stat() { return Object.assign({}, _stat); }
function resetMemory() { _keyFileCache = { path: "", value: "" }; _stat = { calls: 0, served: 0, fallbacks: 0, lastMs: 0 }; }

function enabled(env) { return String((env || process.env).ACADEMIC_FX_PRIMARY || "") === "1"; }
function baseOf(env) { return String((env || process.env).ACADEMIC_API_BASE || DEFAULT_BASE).replace(/\/+$/, ""); }
function timeoutOf(env) {
  const n = parseInt((env || process.env).ACADEMIC_FX_TIMEOUT_MS || "", 10);
  return isFinite(n) && n >= 500 && n <= 60000 ? n : DEFAULT_TIMEOUT_MS;
}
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

/** 取 academic fxSpot → 映射为 D:/dsh /api/fx 形状；失败抛错（调用方回退原链路）。 */
async function fetchFx(fresh, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const url = baseOf(env) + "/api/v1/realtime/fxSpot" + (fresh ? "?fresh=1" : "");
  const headers = { Accept: "application/json" };
  const key = keyOf(env);
  if (key) headers["x-api-key"] = key;
  const t0 = Date.now();
  _stat.calls += 1;
  try {
    const j = await getJson(url, headers, timeoutOf(env), o.http);
    if (!j || j.ok !== true || !j.data || !Array.isArray(j.data.rows)) throw new Error("academic fxSpot 响应不符合预期");
    const out = {};
    j.data.rows.forEach((row) => {
      if (!row) return;
      const k = String(row.pair || "").trim();
      if (k !== "cnh" && k !== "cny") return;
      out[k] = { time: row.time ? String(row.time) : "", price: num(row.price), chg: num(row.chg), pct: num(row.pct) };
    });
    if (!out.cnh && !out.cny) throw new Error("academic fxSpot 无可用报价行");
    _stat.served += 1; _stat.lastMs = Date.now() - t0;
    return out;
  } catch (e) {
    _stat.fallbacks += 1;
    throw e;
  }
}

/** server.js 用：enabled 时发起取数并返回 true（成功→ctx.store(ctx.send(data))；失败→ctx.fallback()）；未启用返回 false。 */
function tryServe(fresh, ctx) {
  if (!enabled()) return false;
  fetchFx(!!fresh).then((data) => { ctx.store(data); ctx.send(data); }).catch((e) => {
    console.log("[fx-academic] 主源异常（退回既有链路）：" + (e && e.message ? e.message : e));
    ctx.fallback();
  });
  return true;
}

module.exports = { enabled, baseOf, timeoutOf, fetchFx, tryServe, stat, resetMemory };
