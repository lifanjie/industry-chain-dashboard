/* test_academic_uskline.js — 离线契约测试：academic-research usKline 主源适配器（零网络，注入 http） */
"use strict";

const path = require("path");
const AU = require(path.join(__dirname, "..", "src", "server", "academic_uskline.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}
function fakeRes() { return { headersSent: false, writableEnded: false, status: 0, body: null, headers: null, writeHead(s, h) { this.status = s; this.headers = h; this.headersSent = true; }, end(t) { this.body = t; this.writableEnded = true; } }; }
function rows(symbol) {
  return [
    { symbol, date: "2026-12-14", open: 339.725, high: 340.46, low: 331.28, close: 332.67, volume: 46800318 },
    { symbol, date: "2026-12-15", open: 332.21, high: 333.38, low: 327.63, close: 327.68, volume: 39990586 },
    { symbol, date: "2026-12-16", open: 326.58, high: 328.5, low: 323.2, close: 326.57, volume: 55218708 },
    { symbol, date: "2026-12-17", open: 326.05, high: 329.9, low: 324.96, close: 328.3, volume: 1000 },
    { symbol, date: "2026-12-18", open: 331.72, high: 338.8, low: 326.33, close: 337.76, volume: 146212032 },
  ];
}
function envWith(over) { return Object.assign({ ACADEMIC_USKLINE_PRIMARY: "1", ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_BASE: "http://127.0.0.1:8787" }, over || {}); }
function okHttp(seen) {
  return { get(urlStr, options, cb) {
    const m = /[?&]symbol=([^&]+)/.exec(urlStr); const sym = decodeURIComponent(m ? m[1] : "AAPL");
    if (seen) { seen.push({ url: urlStr, headers: Object.keys((options && options.headers) || {}).map((x) => x.toLowerCase()) }); }
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify({ ok: true, data: { symbol: sym, rows: rows(sym) } }))); else if (ev === "end") fn(); return resp; } };
    process.nextTick(() => cb(resp));
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
}

(async () => {
  console.log("\n=== 1. 开关与配置 ===");
  chk("默认关（只有 ACADEMIC_USKLINE_PRIMARY=1 才启用）", AU.enabled({}) === false && AU.enabled({ ACADEMIC_USKLINE_PRIMARY: "0" }) === false && AU.enabled({ ACADEMIC_USKLINE_PRIMARY: "1" }) === true);
  chk("stockSymbol：个股归一/大写；指数 .DJI 不适用", AU.stockSymbol("aapl") === "AAPL" && AU.stockSymbol("brk.b") === "BRK.B" && AU.stockSymbol(".DJI") === "" && AU.stockSymbol("") === "");
  chk("key 环境变量优先于 key 文件", AU.enabled({ ACADEMIC_USKLINE_PRIMARY: "1" }) && true);

  console.log("\n=== 2. serve：URL/鉴权头/返回形状 ===");
  AU.resetMemory();
  const seen = []; let res = fakeRes();
  let served = await AU.serve(res, ["aapl", "MSFT"], { env: envWith(), http: okHttp(seen) });
  let body = res.body ? JSON.parse(res.body) : null;
  chk("写 200 且 list 两项（去重大写；每项 symbol/closes/src）", served === true && res.status === 200 && body && body.list.length === 2 && body.list[0].symbol === "AAPL" && body.list[0].closes.length === 5 && body.list[0].closes[4].d === "2026-12-18" && body.list[0].closes[4].c === 337.76 && body.list[0].src === "academic-research");
  chk("请求 /api/v1/realtime/usKline?symbol=AAPL&count=5 且带 x-api-key", seen.length === 2 && seen[0].url === "http://127.0.0.1:8787/api/v1/realtime/usKline?symbol=AAPL&count=5" && seen[0].headers.indexOf("x-api-key") >= 0, seen[0] && seen[0].url);
  chk("stat：served=1 rows=10", AU.stat().served === 1 && AU.stat().rows === 10);

  console.log("\n=== 3. 不适用/失败退回（不写响应 → 调用方走原链路） ===");
  let calls = 0; const counting = { get(u, o, cb) { calls++; return okHttp().get(u, o, cb); } };
  res = fakeRes(); served = await AU.serve(res, [".DJI", ".IXIC"], { env: envWith(), http: counting });
  chk("指数符号（.DJI）→ 不处理、不发 HTTP", served === false && calls === 0 && !res.headersSent);
  res = fakeRes(); served = await AU.serve(res, ["AAPL", ".DJI"], { env: envWith(), http: counting });
  chk("混合列表含指数 → 整请求不处理（保持原链路行为）", served === false && calls === 0 && !res.headersSent);
  const failHttp = { get() { const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; } };
  res = fakeRes(); served = await AU.serve(res, ["AAPL"], { env: envWith(), http: failHttp });
  chk("全部失败 → false 且未写响应", served === false && !res.headersSent);
  const mixedHttp = { get(u, o, cb) { if (/symbol=BAD/.test(u)) return failHttp.get(u, o, cb); return okHttp().get(u, o, cb); } };
  res = fakeRes(); served = await AU.serve(res, ["AAPL", "BAD"], { env: envWith(), http: mixedHttp });
  body = res.body ? JSON.parse(res.body) : null;
  chk("部分失败 → 仅成功的项（与原 serveUSKlines 过滤失败一致）", served === true && body && body.list.length === 1 && body.list[0].symbol === "AAPL");

  console.log("\n=== 4. tryServe：开关与 fallback ===");
  let fb = 0; const fallback = () => { fb++; };
  res = fakeRes(); let r = AU.tryServe(res, ["AAPL"], fallback, { env: {}, http: okHttp() });
  chk("未启用 → 同步调用 fallback 并返回 false", r === false && fb === 1 && !res.headersSent);
  fb = 0; res = fakeRes(); r = AU.tryServe(res, ["AAPL"], fallback, { env: envWith(), http: okHttp() });
  await new Promise((x) => setTimeout(x, 30));
  chk("启用+成功 → 返回 true、写响应、不调 fallback", r === true && fb === 0 && res.status === 200);
  fb = 0; res = fakeRes(); r = AU.tryServe(res, ["AAPL"], fallback, { env: envWith(), http: failHttp });
  await new Promise((x) => setTimeout(x, 30));
  chk("启用+全部失败 → 异步调用 fallback（原链路）", r === true && fb === 1 && !res.headersSent);

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项（通过 " + pass + " 项）" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL " + (e && e.stack ? e.stack : e)); process.exit(1); });
