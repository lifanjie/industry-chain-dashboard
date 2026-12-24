/* test_academic_minute.js — 离线契约测试：/api/txmin 的 academic-research 分时主源适配器（零网络，注入 http） */
"use strict";

const path = require("path");
const AM = require(path.join(__dirname, "..", "src", "server", "academic_minute.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}

(async () => {
  console.log("\n=== 1. 开关与配置 ===");
  chk("默认关（只有 ACADEMIC_MINUTE_PRIMARY=1 才启用）", AM.enabled({}) === false && AM.enabled({ ACADEMIC_MINUTE_PRIMARY: "0" }) === false && AM.enabled({ ACADEMIC_MINUTE_PRIMARY: "1" }) === true);
  chk("默认值：base/ttl/timeout/period/limit", AM.baseOf({}) === "http://127.0.0.1:8787" && AM.ttlOf({}) === 10000 && AM.timeoutOf({}) === 30000 && AM.periodOf({}) === "1" && AM.limitOf({}) === 5000);
  chk("base 去尾斜杠、limit 封顶、period 非法回退", AM.baseOf({ ACADEMIC_API_BASE: "http://127.0.0.1:8787/" }) === "http://127.0.0.1:8787" && AM.limitOf({ ACADEMIC_MINUTE_LIMIT: "99999" }) === 5000 && AM.periodOf({ ACADEMIC_MINUTE_PERIOD: "7" }) === "1");
  chk("key 环境变量优先", AM.keyOf({ ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_KEY_FILE: "no-such-file" }) === "afk_unit_test_placeholder");

  console.log("\n=== 2. 形状转换（toTencentPayload）===");
  const rows = [
    { code: "sh600519", time: "2026-12-17 15:00:00", price: 1500, volume: 99900, amount: 1 },
    { code: "sh600519", time: "2026-12-18 09:30:00", price: 1517.38, volume: 8100, amount: 1 },
    { code: "sh600519", time: "2026-12-18 09:31:00", price: 1517.5, volume: 12100, amount: 1 },
    { code: "sh600519", time: "2026-12-18 09:32:00", price: 1518, volume: 500, amount: 1 },
    { code: "sh600519", time: "bad", price: 1, volume: 1 },
  ];
  const p = AM.toTencentPayload(rows, "sh600519");
  const node = p && p.data && p.data["sh600519"];
  chk("外层形状 {code:0, data:{symbol:{data:{data,date}}}}", Boolean(p) && p.code === 0 && Boolean(node) && Boolean(node.data));
  chk("只取最新交易日 2026-12-18，date=20261218", JSON.stringify(node.data.data) === JSON.stringify(["0930 1517.38 81", "0931 1517.5 202", "0932 1518 207"]) && node.data.date === "20261218", JSON.stringify(node.data));
  chk("累计成交量按手累加（股/100）", node.data.data[0].split(" ")[2] === "81" && node.data.data[1].split(" ")[2] === "202" && node.data.data[2].split(" ")[2] === "207");
  const p2 = AM.toTencentPayload(rows.slice().reverse(), "sh600519");
  chk("乱序输入也能排成升序", JSON.stringify(p2.data["sh600519"].data.data) === JSON.stringify(node.data.data));
  chk("空数组/全非法 → null", AM.toTencentPayload([], "sh600519") === null && AM.toTencentPayload([{ time: "x", price: 1 }], "sh600519") === null);

  console.log("\n=== 3. serve：请求 URL / 鉴权头 / 缓存 ===");
  AM.resetCache();
  let calls = 0; let seenUrl = ""; const seenHeaders = [];
  const payload = {
    ok: true, mode: "realtime", source: "akshare", params: { code: "sh600519", period: "1", limit: 5000 },
    data: { rows: rows.filter(r => String(r.time).slice(0, 4) === "2026") },
    meta: { fetched_at: "2026-12-19T16:50:40.536Z", cache: "miss" },
  };
  const fakeHttp = { get(urlStr, options, cb) {
    calls++; seenUrl = urlStr;
    for (const k of Object.keys((options && options.headers) || {})) seenHeaders.push(k.toLowerCase());
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    process.nextTick(() => cb(resp));
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  function fakeRes() { return { headersSent: false, writableEnded: false, status: 0, body: null, headers: null, writeHead(s, h) { this.status = s; this.headers = h; this.headersSent = true; }, end(t) { this.body = t; this.writableEnded = true; } }; }
  const env = { ACADEMIC_MINUTE_PRIMARY: "1", ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_BASE: "http://127.0.0.1:8787", ACADEMIC_MINUTE_TTL_MS: "60000" };
  let res = fakeRes();
  let served = await AM.serve(res, "600519", { env, http: fakeHttp });
  let body = JSON.parse(res.body);
  chk("serve 写 200，返回可被 parseTencentMin 识别的形状", served === true && res.status === 200 && body.code === 0 && body.data["sh600519"].data.data.length === 3 && body.data["sh600519"].data.date === "20261218");
  chk("请求 /api/v1/realtime/minute?code=sh600519&period=1&limit=5000 且带 x-api-key", seenUrl === "http://127.0.0.1:8787/api/v1/realtime/minute?code=sh600519&period=1&limit=5000" && seenHeaders.indexOf("x-api-key") >= 0, seenUrl);
  res = fakeRes();
  served = await AM.serve(res, "600519", { env, http: fakeHttp });
  body = JSON.parse(res.body);
  chk("同一只股票 TTL 内二次请求命中进程缓存（calls 仍为 1，不再发 HTTP）", served === true && calls === 1 && Boolean(body.data["sh600519"]) && AM.stat().cacheHits === 1, "calls=" + calls + " cacheHits=" + AM.stat().cacheHits);
  chk("payload 只含请求代码对应的 symbol 键", Object.keys(body.data).length === 1 && Object.keys(body.data)[0] === "sh600519");

  console.log("\n=== 4. 并发在途合并（singleflight）===");
  AM.resetCache(); calls = 0;
  const slowHttp = { get(urlStr, options, cb) {
    calls++;
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    setTimeout(() => cb(resp), 30);
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  const r3 = await Promise.all([AM.getMinute("sh600519", { env, http: slowHttp }), AM.getMinute("sh600519", { env, http: slowHttp }), AM.getMinute("sh600519", { env, http: slowHttp })]);
  chk("并发 getMinute 合并为 1 次 HTTP", calls === 1 && r3.every(r => r && r.payload && r.payload.data["sh600519"]));

  console.log("\n=== 5. 失败退回 ===");
  AM.resetCache();
  const failHttp = { get() { const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; } };
  res = fakeRes();
  served = await AM.serve(res, "600519", { env, http: failHttp, log: () => { } });
  chk("连接失败 → serve=false 且未写响应", served === false && res.headersSent === false);
  let fb1 = 0, fb2 = 0, fb3 = 0;
  const ret0 = AM.tryServe(res, "600519", () => { fb1++; }, { env: { ACADEMIC_MINUTE_PRIMARY: "0" }, http: fakeHttp });
  chk("tryServe 未启用：同步调用回退并返回 false", ret0 === false && fb1 === 1);
  res = fakeRes();
  const ret1 = AM.tryServe(res, "600519", () => { fb2++; }, { env, http: failHttp, log: () => { } });
  await new Promise(r => setTimeout(r, 60));
  chk("tryServe 启用且取数失败：异步回退到既有链路", ret1 === true && fb2 === 1 && res.headersSent === false);
  res = fakeRes();
  const ret2 = AM.tryServe(res, "600519", () => { fb3++; }, { env, http: fakeHttp });
  await new Promise(r => setTimeout(r, 60));
  chk("tryServe 启用且成功：写响应、不调用回退", ret2 === true && fb3 === 0 && res.headersSent === true && JSON.parse(res.body).code === 0);

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
