/* test_academic_px.js — 离线契约测试：/api/px 的 academic-research 价格K线主源适配器（零网络，注入 http） */
"use strict";

const path = require("path");
const AP = require(path.join(__dirname, "..", "src", "server", "academic_px.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}

const minuteRows = [
  { code: "sh600519", time: "2026-12-17 15:00:00", price: 1500, volume: 99900, amount: 1 },
  { code: "sh600519", time: "2026-12-18 09:31:00", price: 1493.54, volume: 140400, amount: 209714256 },
  { code: "sh600519", time: "2026-12-18 09:32:00", price: 1494.2, volume: 50000, amount: 74710000 },
  { code: "sh600519", time: "2026-12-18 15:00:00", price: 1516.44, volume: 3343900, amount: 5044425977 },
];
const quoteRows = [
  { date: "2026-12-18", open: 1490, high: 1522, low: 1486.6, close: 1516.44, volume: 3347004, amount: 5044425977, turnover: 0.27 },
  { date: "2026-12-17", open: 1470, high: 1490, low: 1460, close: 1486.4, volume: 2000000, amount: 3000000000, turnover: 0.19 },
];

(async () => {
  console.log("\n=== 1. 开关与配置 ===");
  chk("默认关（只有 ACADEMIC_PX_PRIMARY=1 才启用）", AP.enabled({}) === false && AP.enabled({ ACADEMIC_PX_PRIMARY: "0" }) === false && AP.enabled({ ACADEMIC_PX_PRIMARY: "1" }) === true);
  chk("默认值：base/ttl/timeout", AP.baseOf({}) === "http://127.0.0.1:8787" && AP.ttlOf({}) === 10000 && AP.timeoutOf({}) === 30000);
  chk("base 去尾斜杠 + key 环境变量优先", AP.baseOf({ ACADEMIC_API_BASE: "http://127.0.0.1:8787/" }) === "http://127.0.0.1:8787" && AP.keyOf({ ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_KEY_FILE: "no-such-file" }) === "afk_unit_test_placeholder");

  console.log("\n=== 2. 纯函数：分钟/日K 行转换 ===");
  const mk = AP.minuteKlines(minuteRows);
  chk("分钟行只取最新交易日（3 行），升序", mk.length === 3 && mk[0].startsWith("2026-12-18 09:31,") && mk[1].startsWith("2026-12-18 09:32,") && mk[2].startsWith("2026-12-18 15:00,"));
  const f0 = mk[0].split(",");
  chk("parseEmPx 口径：f[0]=时间、f[2]=收盘=price、f[1]/f[3]/f[4] 同价、f[5]=volume、f[6]=amount", f0[0] === "2026-12-18 09:31" && f0[2] === "1493.54" && f0[1] === "1493.54" && f0[3] === "1493.54" && f0[4] === "1493.54" && f0[5] === "140400" && f0[6] === "209714256");
  chk("分钟行字段数 11（东财 kline 列数）", f0.length === 11);
  chk("分钟空/非法 → []", AP.minuteKlines([]).length === 0 && AP.minuteKlines([{ time: "x", price: 1 }]).length === 0);
  const dk = AP.dailyKlines(quoteRows);
  const d0 = dk[0].split(",");
  chk("日K 升序（12-17 在前）、f[0]=date、f[2]=close、f[10]=turnover", dk.length === 2 && d0[0] === "2026-12-17" && d0[2] === "1486.4" && d0[5] === "2000000" && d0[6] === "3000000000" && d0[10] === "0.19", d0.join("|"));
  chk("日K 最新一根在最后（1516.44）", dk[1].split(",")[0] === "2026-12-18" && dk[1].split(",")[2] === "1516.44");

  console.log("\n=== 3. serve：URL / 鉴权头 / 形状 / 缓存 ===");
  AP.resetCache();
  let calls = 0; const seen = []; const seenHeaders = [];
  const fakeHttp = { get(urlStr, options, cb) {
    calls++; seen.push(urlStr);
    for (const k of Object.keys((options && options.headers) || {})) seenHeaders.push(k.toLowerCase());
    const isQuote = /\/realtime\/quote/.test(urlStr);
    const payload = isQuote
      ? { ok: true, source: "akshare", data: { rows: quoteRows }, meta: { fetched_at: "2026-12-19T17:00:00Z" } }
      : { ok: true, source: "akshare", data: { rows: minuteRows }, meta: { fetched_at: "2026-12-19T17:00:01Z" } };
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    process.nextTick(() => cb(resp));
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  function fakeRes() { return { headersSent: false, writableEnded: false, status: 0, body: null, headers: null, writeHead(s, h) { this.status = s; this.headers = h; this.headersSent = true; }, end(t) { this.body = t; this.writableEnded = true; } }; }
  const env = { ACADEMIC_PX_PRIMARY: "1", ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_BASE: "http://127.0.0.1:8787", ACADEMIC_PX_TTL_MS: "60000" };
  let res = fakeRes();
  let served = await AP.serve(res, "1.600519", "1", { env, http: fakeHttp });
  let body = JSON.parse(res.body);
  chk("klt=1 → 请求 minute?code=sh600519&period=1&limit=5000 且带 x-api-key", seen[0] === "http://127.0.0.1:8787/api/v1/realtime/minute?code=sh600519&period=1&limit=5000" && seenHeaders.indexOf("x-api-key") >= 0, seen[0]);
  chk("klt=1 写 200：{secid,klt,klines,src,asOf}", served === true && res.status === 200 && body.secid === "1.600519" && body.klt === "1" && body.src === "academic-research" && body.klines.length === 3 && body.asOf === "2026-12-19T17:00:01Z");
  chk("parseEmPx 等价解析（f[0], f[2]）", body.klines.map(l => { const f = l.split(","); return { t: f[0], close: parseFloat(f[2]) }; }).every(p => isFinite(p.close) && p.t.length >= 10));
  res = fakeRes();
  served = await AP.serve(res, "0.000001", "101", { env, http: fakeHttp });
  body = JSON.parse(res.body);
  chk("klt=101 → 请求 quote?code=sz000001&limit=30", seen[1] === "http://127.0.0.1:8787/api/v1/realtime/quote?code=sz000001&limit=30", seen[1]);
  chk("klt=101 写 200：日K 2 行、最新收盘 1516.44", served === true && body.klt === "101" && body.klines.length === 2 && body.klines[1].split(",")[2] === "1516.44");
  res = fakeRes();
  const callsBefore = calls;
  served = await AP.serve(res, "1.600519", "1", { env, http: fakeHttp });
  chk("同 secid+klt TTL 内二次请求命中进程缓存（不再发 HTTP）", served === true && calls === callsBefore && calls === 2 && AP.stat().cacheHits === 1, "calls=" + calls + " cacheHits=" + AP.stat().cacheHits);
  res = fakeRes();
  served = await AP.serve(res, "0.920001", "1", { env, http: fakeHttp });
  chk("北交所代码 920001 → 请求 code=bj920001", served === true && seen[seen.length - 1] === "http://127.0.0.1:8787/api/v1/realtime/minute?code=bj920001&period=1&limit=5000", seen[seen.length - 1]);

  console.log("\n=== 4. 并发在途合并（singleflight）===");
  AP.resetCache(); calls = 0;
  const slowHttp = { get(urlStr, options, cb) {
    calls++;
    const payload = { ok: true, data: { rows: quoteRows }, meta: { fetched_at: "2026-12-19T17:00:00Z" } };
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    setTimeout(() => cb(resp), 30);
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  const r3 = await Promise.all([AP.getPx("1.600519", "101", { env, http: slowHttp }), AP.getPx("1.600519", "101", { env, http: slowHttp }), AP.getPx("1.600519", "101", { env, http: slowHttp })]);
  chk("并发 getPx 合并为 1 次 HTTP", calls === 1 && r3.every(r => r && r.out && r.out.klines.length === 2));

  console.log("\n=== 5. 失败退回 ===");
  AP.resetCache();
  const failHttp = { get() { const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; } };
  res = fakeRes();
  served = await AP.serve(res, "1.600519", "1", { env, http: failHttp, log: () => { } });
  chk("连接失败 → serve=false 且未写响应", served === false && res.headersSent === false);
  let fb1 = 0, fb2 = 0, fb3 = 0;
  const ret0 = AP.tryServe(res, "1.600519", "1", () => { fb1++; }, { env: { ACADEMIC_PX_PRIMARY: "0" }, http: fakeHttp });
  chk("tryServe 未启用：同步调用回退并返回 false", ret0 === false && fb1 === 1);
  res = fakeRes();
  const ret1 = AP.tryServe(res, "1.600519", "1", () => { fb2++; }, { env, http: failHttp, log: () => { } });
  await new Promise(r => setTimeout(r, 60));
  chk("tryServe 启用且取数失败：异步回退到既有链路", ret1 === true && fb2 === 1 && res.headersSent === false);
  res = fakeRes();
  const ret2 = AP.tryServe(res, "1.600519", "1", () => { fb3++; }, { env, http: fakeHttp });
  await new Promise(r => setTimeout(r, 60));
  chk("tryServe 启用且成功：写响应、不调用回退", ret2 === true && fb3 === 0 && res.headersSent === true && JSON.parse(res.body).klines.length === 3);

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
