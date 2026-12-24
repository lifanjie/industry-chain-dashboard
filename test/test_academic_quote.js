/* test_academic_quote.js — 离线契约测试：academic-research 实时行情主源适配器（零网络，注入 http） */
"use strict";

const path = require("path");
const AQ = require(path.join(__dirname, "..", "src", "server", "academic_quote.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}

(async () => {
  console.log("\n=== 1. 开关与配置 ===");
  chk("默认关（只有 ACADEMIC_QUOTE_PRIMARY=1 才启用）", AQ.enabled({}) === false && AQ.enabled({ ACADEMIC_QUOTE_PRIMARY: "0" }) === false);
  chk("=1 才开", AQ.enabled({ ACADEMIC_QUOTE_PRIMARY: "1" }) === true);
  chk("base 去尾部斜杠", AQ.baseOf({ ACADEMIC_API_BASE: "http://127.0.0.1:8787/" }) === "http://127.0.0.1:8787");
  chk("ttl/timeout/limit 默认与上限", AQ.ttlOf({}) === 10000 && AQ.timeoutOf({}) === 45000 && AQ.limitOf({}) === 6000 && AQ.limitOf({ ACADEMIC_QUOTE_LIMIT: "99999" }) === 6000 && AQ.ttlOf({ ACADEMIC_QUOTE_TTL_MS: "0" }) === 0);
  chk("key 环境变量优先", AQ.keyOf({ ACADEMIC_API_KEY: "afk_test_value", ACADEMIC_API_KEY_FILE: "no-such-file" }) === "afk_test_value");

  console.log("\n=== 2. 形状映射（mapMarket）===");
  const payload = {
    ok: true, mode: "realtime", source: "akshare", meta: { fetched_at: "2026-12-20T00:00:00Z" },
    data: { rows: [
      { code: "sh600519", name: "贵州茅台", price: 1516.44, change: 30.04, change_pct: 2.021, prev_close: 1486.4, open: 1490, high: 1522, low: 1486.6, volume: 3347004, amount: 5044425977 },
      { code: "SZ000001", name: "平安银行", price: 11.2, change: -0.1, change_pct: -0.88, prev_close: 11.3, open: 11.25, high: 11.3, low: 11.15, volume: 1000000, amount: 11200000 },
      { code: "bad", price: 1 },
      { code: "bj920001", name: "北交所样例", price: 5, change: 0.1, change_pct: 2.04, prev_close: 4.9, open: 4.95, high: 5.05, low: 4.9, volume: 10000, amount: 50000 },
    ] },
  };
  const m = AQ.mapMarket(payload);
  chk("3 行有效；大小写归一、非法代码剔除", m.count === 3 && m.byCode["600519"].symbol === "sh600519" && m.byCode["000001"].name === "平安银行" && Boolean(m.byCode["920001"]));
  chk("fetchedAt/source 带出", m.fetchedAt === "2026-12-20T00:00:00Z" && m.source === "akshare");

  console.log("\n=== 3. /api/ulist 行契约（单位、空值、缺失代码）===");
  chk("parseCodes 去重/格式", JSON.stringify(AQ.parseCodes("1.600519, 0.000001,600519,1.999999")) === '["600519","000001","999999"]');
  const d = AQ.buildDiff("1.600519,0.000001,1.999999", m);
  const a = d.diff[0], miss = d.diff[2];
  chk("found/total/diff 长度", d.found === 2 && d.total === 3 && d.diff.length === 3);
  chk("价格/涨跌/今开/昨收/高/低", a.f2 === 1516.44 && a.f3 === 2.021 && a.f4 === 30.04 && a.f17 === 1490 && a.f18 === 1486.4 && a.f15 === 1522 && a.f16 === 1486.6 && a.f12 === "600519");
  chk("成交量 股→手（/100）、成交额 元 直接", a.f5 === 33470.04 && a.f6 === 5044425977, "f5=" + a.f5 + " f6=" + a.f6);
  chk("上游没有的字段一律 null（不写 0）", a.f8 === null && a.f9 === null && a.f20 === null && a.f62 === null && a.f184 === null && a.f66 === null && a.flowSrc === null);
  chk("未匹配代码 → {f12}", JSON.stringify(miss) === '{"f12":"999999"}');
  const bdiff = AQ.buildDiff("0.000001", m).diff[0];
  chk("负涨跌幅保留；平安银行单位换算", bdiff.f3 === -0.88 && bdiff.f5 === 10000 && bdiff.f6 === 11200000);

  console.log("\n=== 4. serve：请求 URL / 鉴权头 / TTL 缓存 ===");
  AQ.resetCache();
  let calls = 0; const seenHeaders = []; let seenUrl = "";
  const fakeHttp = { get(urlStr, options, cb) {
    calls++; seenUrl = urlStr;
    for (const k of Object.keys((options && options.headers) || {})) seenHeaders.push(k.toLowerCase());
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    process.nextTick(() => cb(resp));
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  function fakeRes() { return { headersSent: false, writableEnded: false, status: 0, body: null, headers: null, writeHead(s, h) { this.status = s; this.headers = h; this.headersSent = true; }, end(t) { this.body = t; this.writableEnded = true; } }; }
  const env = { ACADEMIC_QUOTE_PRIMARY: "1", ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_BASE: "http://127.0.0.1:8787", ACADEMIC_QUOTE_TTL_MS: "60000" };
  let res = fakeRes();
  let served = await AQ.serve(res, "1.600519,0.000001,1.999999", { env, http: fakeHttp });
  let body = JSON.parse(res.body);
  chk("写响应 200，priceSrc=academic-research，total/diff 正确", served === true && res.status === 200 && body.data.priceSrc === "academic-research" && body.data.total === 3 && body.data.diff.length === 3);
  chk("请求 /api/v1/realtime/aShareSpot?limit=6000 且带 x-api-key", seenUrl === "http://127.0.0.1:8787/api/v1/realtime/aShareSpot?limit=6000" && seenHeaders.indexOf("x-api-key") >= 0, seenUrl);
  chk("首轮 cache.price=false、asOf 带出", body.data.cache.price === false && body.data.asOf === "2026-12-20T00:00:00Z");
  res = fakeRes();
  served = await AQ.serve(res, "1.600519", { env, http: fakeHttp });
  body = JSON.parse(res.body);
  chk("TTL 内第二次命中进程缓存（不再发 HTTP）", served === true && calls === 1 && body.data.cache.price === true && body.data.diff.length === 1 && body.data.diff[0].f12 === "600519");

  console.log("\n=== 5. 并发在途合并（singleflight）===");
  AQ.resetCache(); calls = 0;
  const slowHttp = { get(urlStr, options, cb) {
    calls++;
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    setTimeout(() => cb(resp), 30);
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  const results = await Promise.all([AQ.getMarket({ env, http: slowHttp }), AQ.getMarket({ env, http: slowHttp }), AQ.getMarket({ env, http: slowHttp })]);
  chk("并发 getMarket 合并为 1 次 HTTP", calls === 1 && results.every(r => r && r.market && r.market.count === 3));

  console.log("\n=== 6. 失败退回（不写响应 → 调用方走既有链路）===");
  AQ.resetCache();
  const failHttp = { get() { const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; } };
  res = fakeRes();
  served = await AQ.serve(res, "1.600519", { env, http: failHttp, log: () => { } });
  chk("连接失败 → serve=false 且未写响应", served === false && res.headersSent === false);
  res = fakeRes();
  served = await AQ.serve(res, "1.999999", { env, http: slowHttp, log: () => { } });
  chk("请求代码全不在快照 → serve=false 且未写响应", served === false && res.headersSent === false);

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
