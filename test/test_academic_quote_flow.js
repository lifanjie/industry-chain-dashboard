/* test_academic_quote_flow.js — `/api/ulist` 的按请求代码批量资金流补齐（离线本地 mock，无外网） */
"use strict";
const http = require("http");
const assert = require("assert");
const AQ = require("../src/server/academic_quote.js");
const AF = require("../src/server/academic_quote_flow.js");

const aShareRows = [
  { code: "sh600519", name: "贵州茅台", price: 1535.84, change: 5.84, change_pct: 0.38, prev_close: 1530, open: 1530, high: 1540, low: 1525,
    volume: 3046100, amount: 4667530000, ticktime: "15:00:00", turnover_rate: 0.24, pe_ttm: 23.37, total_market_cap: 19199.25,
    float_market_cap: 19199.25, amplitude: 1.05, main_net: 261704000, main_pct: 5.61, super_large_net: null, flow_source: "tencent" },
  { code: "sz000001", name: "平安银行", price: 12.1, change: 0.18, change_pct: 1.51, prev_close: 11.92, open: 11.95, high: 12.15, low: 11.9,
    volume: 100000000, amount: 120000000, ticktime: "15:00:00", turnover_rate: 1.2, pe_ttm: 6.5, total_market_cap: 2340,
    float_market_cap: 2000, amplitude: 2.1, main_net: -33281264, main_pct: -1.8, super_large_net: null, flow_source: "tencent" },
];
const flowRows = {
  sh600519: { code: "sh600519", name: "贵州茅台", main_net: 263015744, main_pct: 5.64, super_large_net: -2191728, flow_source: "eastmoney" },
  sz000001: { code: "sz000001", name: "平安银行", main_net: -33281264, main_pct: -1.8, super_large_net: -57822768, flow_source: "eastmoney" },
};

function chk(name, ok) { assert.equal(!!ok, true, name); }

(async () => {
  chk("分批上限与备援小批上限为正", AF.MAX_CODES > 60 && AF.FALLBACK_CODES === 60);
  let flowOk = true;
  let flowSource = "eastmoney_fundflow";
  let flowLabel = "eastmoney";
  let rejectLarge = false;
  let requestSizes = [], bseCalls = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    res.setHeader("content-type", "application/json");
    if (u.pathname === "/api/v1/realtime/aShareSpot") {
      res.end(JSON.stringify({ ok: true, source: "akshare", meta: { fetched_at: "2026-12-23T16:00:00Z", authorization: "open-licensed" }, data: { rows: aShareRows } }));
    } else if (u.pathname === "/api/v1/realtime/fundFlowBatch") {
      const codes = String(u.searchParams.get("codes") || "").split(",");
      requestSizes.push(codes.length);
      if (!flowOk || (rejectLarge && codes.length > 60)) { res.statusCode = 502; res.end(JSON.stringify({ ok: false, error: { code: "REALTIME_UPSTREAM_FAILED", message: "rate limited" } })); return; }
      const rows = codes.map((c) => flowRows[c] || (/^sh6\d{5}$/.test(c) ? { code: c, name: "样例", main_net: 100, main_pct: 1, super_large_net: 10 } : null));
      res.end(JSON.stringify({ ok: true, source: flowSource, meta: { authorization: "open-licensed", stale: false },
        data: { rows: rows.filter(Boolean).map((r) => ({ ...r, flow_source: flowLabel })) } }));
    } else if (u.pathname === "/api/v1/realtime/fundFlow") {
      const code = u.searchParams.get("code"); bseCalls.push(code);
      res.end(JSON.stringify({ ok: true, source: "akshare", meta: { authorization: "open-licensed", stale: false },
        data: { rows: [{ date: "2026-12-24", main_net: 3035156, main_net_ratio: 4.82, super_large_net: 1130010 }] } }));
    } else { res.statusCode = 404; res.end("{}"); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const env = { ACADEMIC_QUOTE_PRIMARY: "1", ACADEMIC_QUOTE_ENRICH: "1", ACADEMIC_API_BASE: "http://127.0.0.1:" + server.address().port, ACADEMIC_API_KEY: "test-key", ACADEMIC_QUOTE_TIMEOUT_MS: "5000" };
    const call = async () => {
      AQ.resetCache();
      const res = { headersSent: false, writableEnded: false, writeHead(s, h) { this.status = s; this.headers = h; this.headersSent = true; }, end(b) { this.body = b; this.writableEnded = true; } };
      const ok = await AQ.serve(res, "1.600519,0.000001", { env, force: true });
      return { ok, res, body: JSON.parse(res.body) };
    };
    let r = await call();
    assert.equal(r.ok, true);
    assert.equal(r.res.status, 200);
    assert.equal(r.body.data.flowSrc, "academic-research");
    const rows = Object.fromEntries(r.body.data.diff.map((x) => [x.f12, x]));
    assert.deepEqual([rows["600519"].f62, rows["600519"].f184, rows["600519"].f66, rows["600519"].flowSrc], [263015744, 5.64, -2191728, "eastmoney"]);
    assert.deepEqual([rows["000001"].f62, rows["000001"].f184, rows["000001"].f66, rows["000001"].flowSrc], [-33281264, -1.8, -57822768, "eastmoney"]);
    console.log("  ✓ funding batch overrides f62/f184/f66 and flowSrc=eastmoney (2 rows)");

    flowSource = "tencent_fundflow";
    flowLabel = "tencent";
    r = await call();
    assert.equal(r.ok, true);
    assert.equal(r.body.data.diff[0].flowSrc, "tencent");
    console.log("  ✓ tencent fallback is labeled flowSrc=tencent");
    flowSource = "eastmoney_fundflow";
    flowLabel = "eastmoney";

    flowOk = false;
    r = await call();
    assert.equal(r.ok, true);
    assert.equal(r.res.status, 200);
    const kept = Object.fromEntries(r.body.data.diff.map((x) => [x.f12, x]));
    assert.deepEqual([kept["600519"].f62, kept["600519"].f184, kept["600519"].f66, kept["600519"].flowSrc], [261704000, 5.61, null, "tencent"]);
    console.log("  ✓ batch failure keeps snapshot flow and still serves 200");

    flowOk = true; flowSource = "eastmoney_fundflow"; flowLabel = "eastmoney"; rejectLarge = false;
    const big = Array.from({ length: 1805 }, (_, i) => String(600000 + i));
    const bigDiff = big.map((code) => ({ f12: code }));
    const bigBy = Object.fromEntries(big.map((code) => [code, { symbol: "sh" + code }]));
    requestSizes = [];
    let enriched = await AF.enrichDiff(bigDiff, bigBy, { env });
    assert.equal(enriched, 1805);
    assert.deepEqual(requestSizes, [1200, 605]);
    assert.equal(bigDiff.every((r) => Number.isFinite(r.f66) && r.flowSrc === "eastmoney"), true);
    console.log("  ✓ 1805 只拆成 1200+605，f66 全部补齐且单批 URL 不撞 16KB 上限");

    rejectLarge = true; flowSource = "tencent_fundflow"; flowLabel = "tencent"; requestSizes = [];
    const retryDiff = big.map((code) => ({ f12: code }));
    enriched = await AF.enrichDiff(retryDiff, bigBy, { env });
    assert.equal(enriched, 1805);
    assert.equal(requestSizes[0], 1200);
    assert.equal(requestSizes[1], 60);
    assert.equal(requestSizes.filter((n) => n === 60).length, 30);
    assert.equal(requestSizes.length, 1 + 20 + 1 + 10 + 1);
    assert.equal(requestSizes.at(-1), 5);
    assert.equal(retryDiff.every((r) => Number.isFinite(r.f66) && r.flowSrc === "tencent"), true);
    console.log("  ✓ 大批判失败改 60 只小批（共 33 次），腾讯备援结果逐行标 tencent");

    rejectLarge = false; flowSource = "tencent_fundflow"; flowLabel = "tencent"; requestSizes = []; bseCalls = [];
    const bse = [{ f12: "920021", f66: null }, { f12: "920113", f66: null }];
    const bseBy = { "920021": { symbol: "bj920021" }, "920113": { symbol: "bj920113" } };
    const gotBse = await AF.enrichDiff(bse, bseBy, { env, log: () => {} });
    assert.equal(gotBse, 2);
    assert.deepEqual(bseCalls.slice().sort(), ["bj920021", "bj920113"]);
    assert.deepEqual(bse.map((r) => [r.f66, r.flowSrc]), [[1130010, "eastmoney"], [1130010, "eastmoney"]]);
    console.log("  ✓ 腾讯备援后北交所逐只走公开 fundFlow，f66 补齐并标 eastmoney");
    console.log("✓ academic_quote_flow 全部通过（6 项）");
  } catch (e) {
    console.error("✗", e.stack || e.message);
    process.exitCode = 1;
  } finally {
    server.close();
  }
})();
