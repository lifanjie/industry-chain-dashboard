/* academic_us.js — DSH /api/us 美股报价的 academic-research 主源适配器（ACADEMIC_US_SPOT_PRIMARY=1）。
 * 调用 8787 realtime/usSpot（sina_us Provider，用户 2026-12-23 确认）；缺失代码仅按缺失集合回退旧源。失败整体回退。 */
"use strict";
const feed = require("../fetch/academic_data.js");
const SUSPECT_PCT = 0.15;

function enabled(env) { return String((env || process.env).ACADEMIC_US_SPOT_PRIMARY || "") === "1"; }

function mapRows(rows, defs) {
  const wanted = new Map((defs || []).filter(x => x && x.c).map(x => [String(x.c).toLowerCase(), x.c]));
  const out = {};
  for (const r of rows || []) {
    if (!r || !wanted.has(String(r.code || "").toLowerCase())) continue;
    const code = wanted.get(String(r.code).toLowerCase());
    const price = Number(r.price), pct = Number(r.change_pct), prev = r.prev_close == null ? null : Number(r.prev_close);
    if (!Number.isFinite(price) || !Number.isFinite(pct) || price <= 0) continue;
    const calc = prev != null && prev > 0 ? (price / prev - 1) * 100 : null;
    out[code] = { code, price, pct, chg: r.change == null ? null : Number(r.change), prevClose: prev,
      mcap: r.market_cap == null ? null : Number(r.market_cap), ts: r.time || "", source: "sina",
      suspect: calc != null && Math.abs(calc - pct) > SUSPECT_PCT, calcPct: calc };
  }
  return out;
}

async function fetchQuotes(meta, fallbackModule, opts) {
  const o = opts || {}, env = o.env || process.env;
  const defs = (meta && meta.usDef) || [];
  if (!enabled(env)) return fallbackModule.fetchQuotes(defs, o);
  try {
    const codes = Array.from(new Set(defs.map(x => x && x.c).filter(Boolean)));
    const j = await (o.request || feed.request)("usSpot", { codes: codes.join(",") });
    if (!j || j.ok !== true || j.source !== "sina_us" || j.meta?.stale ||
        j.meta?.authorization !== "open-licensed" || !Array.isArray(j.data?.rows))
      throw new Error("academic usSpot 来源、授权或结构不符");
    const quotes = mapRows(j.data.rows, defs);
    if (!Object.keys(quotes).length) throw new Error("academic usSpot 无匹配报价");
    const missing = defs.filter(x => x && x.c && !quotes[x.c]).map(x => x.c);
    const errors = [];
    if (missing.length) {
      try {
        const fb = await fallbackModule.fetchQuotes(defs.filter(x => missing.includes(x.c)), Object.assign({}, o, { fresh: Boolean(o.fresh) }));
        for (const [c, q] of Object.entries((fb && fb.quotes) || {})) if (q) quotes[c] = q;
        if (fb && Array.isArray(fb.errors)) errors.push(...fb.errors);
      } catch (e) { errors.push("fallback: " + (e && e.message || e)); }
    }
    return { quotes, source: "sina+fallback", errors, cached: false };
  } catch (e) {
    console.warn("[us-academic] 主源异常（退回既有链路）：" + String(e && e.message || e).slice(0, 160));
    return fallbackModule.fetchQuotes(defs, o);
  }
}

module.exports = { fetchQuotes, mapRows, enabled, SUSPECT_PCT };
