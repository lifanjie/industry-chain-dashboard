/* test_academic_flow.js — 离线契约测试：日级资金流 /api/fflow?klt=101 与 /api/sflow 的 academic 主源（零网络，注入 http） */
"use strict";

const path = require("path");
const AF = require(path.join(__dirname, "..", "src", "server", "academic_flow.js"));
const AFM = require(path.join(__dirname, "..", "src", "server", "academic_flow_minute.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}

const flowRows = [
  { date: "2026-11-09", main_net: 14648544, small_net: -73551, medium_net: -14575008, large_net: -44817280, super_large_net: 59465824, close: 1419.39 },
  { date: "2026-12-18", main_net: -137194160, small_net: -98481, medium_net: 137292640, large_net: -148344848, super_large_net: 11150688, close: 1516.44 },
  { date: "2026-12-17", main_net: 25000000, small_net: 1000, medium_net: -2000000, large_net: 31000000, super_large_net: -6000000, close: 1486.4 },
];

(async () => {
  console.log("\n=== 1. 开关与配置 ===");
  chk("默认关（只有 ACADEMIC_FLOW_PRIMARY=1 才启用）", AF.enabled({}) === false && AF.enabled({ ACADEMIC_FLOW_PRIMARY: "0" }) === false && AF.enabled({ ACADEMIC_FLOW_PRIMARY: "1" }) === true);
  chk("默认 base/ttl/timeout/limit", AF.baseOf({}) === "http://127.0.0.1:8787" && AF.ttlOf({}) === 30000 && AF.timeoutOf({}) === 30000 && AF.limitOf({}) === 30 && AF.limitOf({ ACADEMIC_FLOW_LIMIT: "999" }) === 30);
  chk("key 环境变量优先", AF.keyOf({ ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_KEY_FILE: "no-such-file" }) === "afk_unit_test_placeholder");

  console.log("\n=== 2. 纯函数：buildSflow / buildFflowKlines ===");
  const s = AF.buildSflow(flowRows);
  chk("sflow：按日期新→旧（12-18, 12-17, 11-09）", s.list.map((x) => x.t).join(",") === "2026-12-18,2026-12-17,2026-11-09" && s.src === "academic-research");
  chk("sflow：main=主力净额、super=超大单净额（元）", s.list[0].main === -137194160 && s.list[0].super === 11150688 && s.list[2].main === 14648544 && s.list[2].super === 59465824);
  const k = AF.buildFflowKlines(flowRows);
  chk("fflow klines：按日期升序（11-09 在前、12-18 在最后）", k.length === 3 && k[0].startsWith("2026-11-09,") && k[2].startsWith("2026-12-18,"));
  chk("fflow 行：date,main,small,mid,large,super（东财 fflow 同序）", k[2] === "2026-12-18,-137194160,-98481,137292640,-148344848,11150688", k[2]);
  chk("空行/坏日期过滤", AF.buildSflow([{}, { date: "bad", main_net: 1 }]).list.length === 0 && AF.buildFflowKlines([]).length === 0);
  chk("缺失值保持空（不写 0）", AF.buildFflowKlines([{ date: "2026-12-18", main_net: null, small_net: 1, medium_net: 2, large_net: 3, super_large_net: 4 }])[0] === "2026-12-18,,1,2,3,4");

  console.log("\n=== 3. serveFflow / serveSflow：URL / 鉴权头 / 形状 / 缓存 ===");
  AF.resetCache();
  let calls = 0; const seen = []; const seenHeaders = [];
  const payload = { ok: true, source: "akshare", data: { rows: flowRows }, meta: { fetched_at: "2026-12-19T17:20:00Z" } };
  const minuteRows = [
    { time: "2026-12-23 09:32", main_net: 2500000, small_net: -500000, medium_net: -2000000, large_net: 1400000, super_large_net: 1100000 },
    { time: "2026-12-23 09:31", main_net: 1200000, small_net: -200000, medium_net: -1000000, large_net: 900000, super_large_net: 300000 },
  ];
  chk("minute 纯函数：按时间升序、六列，缺失保持空", AFM.buildMinuteKlines(minuteRows).join("|") === "2026-12-23 09:31,1200000,-200000,-1000000,900000,300000|2026-12-23 09:32,2500000,-500000,-2000000,1400000,1100000" && AFM.buildMinuteKlines([{ time: "2026-12-23 09:31", main_net: null, small_net: 1, medium_net: 2, large_net: 3, super_large_net: 4 }])[0] === "2026-12-23 09:31,,1,2,3,4");
  const fakeHttp = { get(urlStr, options, cb) {
    calls++; seen.push(urlStr);
    for (const kk of Object.keys((options && options.headers) || {})) seenHeaders.push(kk.toLowerCase());
    const bodyPayload = /fundFlowMinute/.test(urlStr) ? { ok: true, source: "eastmoney_minute", data: { rows: minuteRows }, meta: { fetched_at: "2026-12-23T07:00:00Z" } } : payload;
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(bodyPayload))); else if (ev === "end") fn(); return resp; } };
    process.nextTick(() => cb(resp));
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  function fakeRes() { return { headersSent: false, writableEnded: false, status: 0, body: null, writeHead(s, h) { this.status = s; this.headers = h; this.headersSent = true; }, end(t) { this.body = t; this.writableEnded = true; } }; }
  const env = { ACADEMIC_FLOW_PRIMARY: "1", ACADEMIC_API_KEY: "afk_unit_test_placeholder", ACADEMIC_API_BASE: "http://127.0.0.1:8787", ACADEMIC_FLOW_TTL_MS: "60000" };
  let res = fakeRes();
  let served = await AF.serveFflow(res, "1.600519", "101", { env, http: fakeHttp });
  let body = JSON.parse(res.body);
  chk("fflow 请求 /api/v1/realtime/fundFlow?code=sh600519&limit=30 且带 x-api-key", seen[0] === "http://127.0.0.1:8787/api/v1/realtime/fundFlow?code=sh600519&limit=30" && seenHeaders.indexOf("x-api-key") >= 0, seen[0]);
  chk("fflow 写 200：{rc:0,data:{klines},src}，升序 3 行", served === true && res.status === 200 && body.rc === 0 && body.src === "academic-research" && body.data.klines.length === 3 && body.data.klines[0].startsWith("2026-11-09,") && body.data.klines[2].startsWith("2026-12-18,"));
  res = fakeRes();
  served = await AF.serveSflow(res, "600519", { env, http: fakeHttp });
  body = JSON.parse(res.body);
  chk("sflow 写 200：{list:[{t,main,super}],src} 新→旧，且命中已取过的同代码缓存（不再发 HTTP）", served === true && calls === 1 && body.src === "academic-research" && body.list.length === 3 && body.list[0].t === "2026-12-18" && body.list[0].main === -137194160 && body.list[2].t === "2026-11-09", "calls=" + calls);
  res = fakeRes();
  served = await AF.serveSflow(res, "000001", { env, http: fakeHttp });
  chk("另一只股票单独取数（calls=2）", served === true && calls === 2 && seen[1] === "http://127.0.0.1:8787/api/v1/realtime/fundFlow?code=sz000001&limit=30", seen[1]);
  res = fakeRes();
  served = await AF.serveFflow(res, "1.600519", "1", { env, http: fakeHttp });
  body = JSON.parse(res.body);
  chk("fflow klt=1（分钟级）由 minute 适配器接管：请求 /api/v1/realtime/fundFlowMinute，升序 2 行",
    served === true && seen[2] === "http://127.0.0.1:8787/api/v1/realtime/fundFlowMinute?code=sh600519&limit=1000" &&
    body.klt === "1" && body.rc === 0 && body.data.klines.length === 2 && body.data.klines[0].startsWith("2026-12-23 09:31,"), seen[2]);

  console.log("\n=== 4. 并发在途合并（singleflight）===");
  AF.resetCache(); calls = 0;
  const slowHttp = { get(urlStr, options, cb) {
    calls++;
    const resp = { statusCode: 200, on(ev, fn) { if (ev === "data") fn(Buffer.from(JSON.stringify(payload))); else if (ev === "end") fn(); return resp; } };
    setTimeout(() => cb(resp), 30);
    return { on() { return this; }, setTimeout() { }, destroy() { } };
  } };
  const r3 = await Promise.all([AF.getFundFlow("sh600519", { env, http: slowHttp }), AF.getFundFlow("sh600519", { env, http: slowHttp }), AF.getFundFlow("sh600519", { env, http: slowHttp })]);
  chk("并发 getFundFlow 合并为 1 次 HTTP", calls === 1 && r3.every((r) => r && r.rows.length === 3));

  console.log("\n=== 5. 失败/未启用回退 ===");
  AF.resetCache();
  const failHttp = { get() { const req = { on(ev, fn) { if (ev === "error") process.nextTick(() => fn(new Error("ECONNREFUSED"))); return req; }, setTimeout() { }, destroy() { } }; return req; } };
  res = fakeRes();
  served = await AF.serveFflow(res, "1.600519", "101", { env, http: failHttp, log: () => { } });
  chk("连接失败 → serveFflow=false 且未写响应", served === false && res.headersSent === false);
  res = fakeRes();
  served = await AF.serveSflow(res, "600519", { env, http: failHttp, log: () => { } });
  chk("连接失败 → serveSflow=false 且未写响应", served === false && res.headersSent === false);

  let fb = 0;
  const r0 = AF.tryFflow(res, "1.600519", "101", () => { fb++; }, { env: { ACADEMIC_FLOW_PRIMARY: "0" }, http: fakeHttp });
  chk("tryFflow 未启用：同步回退（原东财代理）返回 false", r0 === false && fb === 1);
  fb = 0;
  res = fakeRes();
  const r1 = AF.tryFflow(res, "1.600519", "1", () => { fb++; }, { env, http: fakeHttp });
  await new Promise((r) => setTimeout(r, 60));
  chk("tryFflow 启用+klt=1 成功：转 academic 分钟资金流、不回调回退", r1 === true && fb === 0 && res.headersSent === true && JSON.parse(res.body).data.klines.length === 2);
  fb = 0; res = fakeRes();
  const r2 = AF.tryFflow(res, "1.600519", "101", () => { fb++; }, { env, http: failHttp, log: () => { } });
  await new Promise((r) => setTimeout(r, 60));
  chk("tryFflow 启用+klt=101 但取数失败：异步回退", r2 === true && fb === 1 && res.headersSent === false);
  fb = 0; res = fakeRes();
  const r3b = AF.tryFflow(res, "1.600519", "101", () => { fb++; }, { env, http: fakeHttp });
  await new Promise((r) => setTimeout(r, 60));
  chk("tryFflow 启用+klt=101 成功：写响应、不回调回退", r3b === true && fb === 0 && res.headersSent === true && JSON.parse(res.body).data.klines.length === 3);

  fb = 0; res = fakeRes();
  const s0 = AF.trySflow(res, "600519", () => { fb++; }, { env: { ACADEMIC_FLOW_PRIMARY: "0" }, http: fakeHttp });
  chk("trySflow 未启用：同步回退（原新浪链路）返回 false", s0 === false && fb === 1);
  fb = 0; res = fakeRes();
  const s1 = AF.trySflow(res, "000002", () => { fb++; }, { env, http: failHttp, log: () => { } });
  await new Promise((r) => setTimeout(r, 60));
  chk("trySflow 启用但取数失败：异步回退", s1 === true && fb === 1 && res.headersSent === false);
  fb = 0; res = fakeRes();
  const s2 = AF.trySflow(res, "600519", () => { fb++; }, { env, http: fakeHttp });
  await new Promise((r) => setTimeout(r, 60));
  chk("trySflow 启用且成功：写响应、不回调回退", s2 === true && fb === 0 && res.headersSent === true && JSON.parse(res.body).list.length === 3);

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
