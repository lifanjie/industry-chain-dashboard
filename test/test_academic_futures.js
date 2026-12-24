/* test_academic_futures.js — 离线契约测试：academic-research futuresSpot 主源适配器（零网络，注入 http / fallback） */
"use strict";

const path = require("path");
const AF = require(path.join(__dirname, "..", "src", "server", "academic_futures.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}
function rowsFor(codes) {
  const all = {
    hf_CL: { code: "hf_CL", name: "NYMEX原油", price: 81.103, prev_settle: 80.91, open: 80.65, high: 81.53, low: 79.85, bid: 81.04, ask: 81.06, chg: 0.193, pct_chg: 0.23853664565566413, hold: 0, time: "05:59:53", date: "2026-12-19" },
    hf_GC: { code: "hf_GC", name: "COMEX黄金", price: 3672.319, prev_settle: 3734.6, open: 3717.5, high: 3731.8, low: 3644.2, bid: 3675.2, ask: 3675.6, chg: -62.281, pct_chg: -1.667675253, hold: 0, time: "05:59:56", date: "2026-12-19" },
  };
  return codes.map((c) => all[c]).filter(Boolean);
}
function makeHttp(seen, opts) {
  const o = opts || {};
  return { get(urlStr, options, cb) {
    const m = /[?&]codes=([^&]+)/.exec(urlStr); const codes = decodeURIComponent(m ? m[1] : "").split(",").filter(Boolean);
    if (seen) seen.push({ url: urlStr, headers: Object.keys((options && options.headers) || {}).map((x) => x.toLowerCase()) });
    if (o.fail) { const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; }
    const rows = o.empty ? [] : rowsFor(codes);
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify({ ok: true, data: { rows } }))); else if (ev === "end") fn(); return resp; } };
    process.nextTick(() => cb(resp));
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
}
function makeFallback(log, opts) {
  const o = opts || {};
  return (codes, oo) => { (log || []).push({ codes: Array.isArray(codes) ? codes.slice() : codes, opts: oo }); if (o.fail) return Promise.resolve({ ok: false, error: "HTTPS_UPSTREAM_DOWN", items: [], ask: "x" }); const list = Array.isArray(codes) ? codes : String(codes || "").split(","); return Promise.resolve({ ok: true, ts: "2026-12-20T00:00:00.000Z", ask: list.join(","), items: list.map((c) => ({ c, market: c.slice(0, 2), name: "原链路-" + c, price: 3500, prev: 3400, pct: 2.9411764705882355, chg: 100 })), usable: list.length, unsupported: [], missing: [], cached: false }); };
}
function envWith(over) { return Object.assign({ ACADEMIC_FUTURES_PRIMARY: "1", ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_BASE: "http://127.0.0.1:8787" }, over || {}); }

(async () => {
  console.log("\n=== 1. 开关与代码规则 ===");
  chk("默认关（ACADEMIC_FUTURES_PRIMARY=1 才启用）", AF.enabled({}) === false && AF.enabled({ ACADEMIC_FUTURES_PRIMARY: "0" }) === false && AF.enabled({ ACADEMIC_FUTURES_PRIMARY: "1" }) === true);
  chk("isHf：hf_CL 真；nf_RB0 假；hf_ 非法字符假", AF.isHf("hf_CL") === true && AF.isHf("nf_RB0") === false && AF.isHf("hf_A B") === false);
  chk("normList 去空去重保序", JSON.stringify(AF.normList("hf_CL, ,hf_GC,hf_CL")) === '["hf_CL","hf_GC"]');

  console.log("\n=== 2. 纯外盘：academic 取数 + 映射为 FuturesCore 形状 ===");
  const seen = []; AF.resetMemory();
  let fb = []; let r = await AF.fetchQuotes(["hf_CL", "hf_GC"], { env: envWith(), http: makeHttp(seen), fallback: makeFallback(fb) });
  const it = r.items[0];
  chk("ok/src/items 2/usable 2/missing 0；fallback 未调用", r.ok === true && r.src === "academic-research" && r.items.length === 2 && r.usable === 2 && r.missing.length === 0 && fb.length === 0 && r.cached === false);
  chk("item 映射：c/market/name/price/prev/open/high/low/time/date/hold/vol", it.c === "hf_CL" && it.market === "hf" && it.name === "NYMEX原油" && it.price === 81.103 && it.prev === 80.91 && it.open === 80.65 && it.high === 81.53 && it.low === 79.85 && it.time === "05:59:53" && it.date === "2026-12-19" && it.hold === null && it.vol === null);
  chk("chg/pct 由 price 与 prev 计算（0.193 / 0.2385%）", Math.abs(it.chg - 0.193) < 1e-9 && Math.abs(it.pct - 0.23853664565566413) < 1e-9);
  chk("请求 /api/v1/realtime/futuresSpot?codes=hf_CL%2Chf_GC 且带 x-api-key", seen.length === 1 && seen[0].url === "http://127.0.0.1:8787/api/v1/realtime/futuresSpot?codes=hf_CL%2Chf_GC" && seen[0].headers.indexOf("x-api-key") >= 0, seen[0] && seen[0].url);
  chk("stat：served=1 foreign=2 domestic=0", AF.stat().served === 1 && AF.stat().foreign === 2 && AF.stat().domestic === 0);

  console.log("\n=== 3. 混合 hf_ + nf_：academic 取 hf_ 子集 + 原链路取 nf_ 子集并合并 ===");
  fb = []; const seen3 = [];
  r = await AF.fetchQuotes(["hf_CL", "nf_RB0", "hf_GC"], { env: envWith(), http: makeHttp(seen3), fallback: makeFallback(fb) });
  chk("items 3 个按请求顺序 c=[hf_CL,nf_RB0,hf_GC]；academic_codes=2 fallback_codes=1", r.ok === true && r.items.map((x) => x.c).join(",") === "hf_CL,nf_RB0,hf_GC" && r.academic_codes === 2 && r.fallback_codes === 1);
  chk("fallback 只被要求 nf_ 子集（1 次）", fb.length === 1 && JSON.stringify(fb[0].codes) === '["nf_RB0"]');
  chk("usable=3（hf 来自 academic、nf 来自原链路）", r.usable === 3 && r.items[1].name === "原链路-nf_RB0" && r.items[0].name === "NYMEX原油");

  console.log("\n=== 4. 不适用/失败 → 原链路 fallback ===");
  fb = []; const seen4 = []; r = await AF.fetchQuotes(["nf_RB0", "nf_AU0"], { env: envWith(), http: makeHttp(seen4), fallback: makeFallback(fb) });
  chk("纯国内 nf_ → 不调 academic HTTP，直接 fallback 原 codes", fb.length === 1 && JSON.stringify(fb[0].codes) === '["nf_RB0","nf_AU0"]' && seen4.length === 0 && r.items.length === 2);
  fb = []; r = await AF.fetchQuotes(["hf_CL"], { env: envWith(), http: makeHttp([], { fail: true }), fallback: makeFallback(fb) });
  chk("academic 网络失败 → fallback 整个请求（原 codes）", fb.length === 1 && JSON.stringify(fb[0].codes) === '["hf_CL"]' && r.ok === true && r.items[0].c === "hf_CL");
  fb = []; r = await AF.fetchQuotes(["hf_CL"], { env: envWith(), http: makeHttp([], { empty: true }), fallback: makeFallback(fb) });
  chk("academic 返回空 rows → fallback 整个请求", fb.length === 1 && r.items[0].c === "hf_CL");
  fb = []; r = await AF.fetchQuotes(["hf_CL"], { env: {}, http: makeHttp([]), fallback: makeFallback(fb) });
  chk("未启用 → fallback（一次）", fb.length === 1 && r.ok === true && r.src === undefined);
  fb = []; let k5 = 0; const flaky = (codes) => { fb.push({ codes: Array.isArray(codes) ? codes.slice() : codes }); k5++; if (k5 === 1) return Promise.resolve({ ok: false, error: "HTTPS_UPSTREAM_DOWN", items: [] }); const list = codes; return Promise.resolve({ ok: true, items: list.map((c) => ({ c, market: c.slice(0, 2), price: 3500, prev: 3400, name: "原链路-" + c })), usable: list.length, missing: [], unsupported: [] }); };
  r = await AF.fetchQuotes(["hf_CL", "nf_RB0"], { env: envWith(), http: makeHttp([]), fallback: flaky });
  chk("国内子集失败 → 整个请求回退原链路（fallback 两次：先 nf_ 再全量）", fb.length === 2 && JSON.stringify(fb[1].codes) === '["hf_CL","nf_RB0"]' && r.ok === true && r.items.length === 2 && r.items[0].name === "原链路-hf_CL");

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项（通过 " + pass + " 项）" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL " + (e && e.stack ? e.stack : e)); process.exit(1); });
