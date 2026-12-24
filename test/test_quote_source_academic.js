/* test_quote_source_academic.js — 前端行情取数顺序：academic-research 主源时先问 /api/ulist（离线 vm 测试） */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ROOT = path.join(__dirname, "..");

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}
function loadQuoteSource(stubs) {
  const calls = { fetch: [], eastmoney: 0, tencent: 0 };
  const window = {};
  const ctx = {
    window: window,
    visibleStocks: () => [{ code: "600519" }, { code: "000001" }],
    emSecid: (c) => (/^6/.test(c) ? "1." : "0.") + c,
    parseDiff: (j) => { const m = {}; ((j && j.data && j.data.diff) || []).forEach((d) => { if (d && d.f12) m[d.f12] = d; }); return m; },
    fetchJson: async (url) => { calls.fetch.push(url); return stubs.fetch(url); },
    loadEastmoney: async () => { calls.eastmoney++; return { src: "em-rows" }; },
    loadTencent: async () => { calls.tencent++; return { src: "tx-rows" }; },
    console: console,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "public", "js", "quote_source.js"), "utf8"), ctx, { filename: "quote_source.js" });
  return { ctx, calls, window };
}

(async () => {
  console.log("\n=== 1. hasFlow 口径 ===");
  {
    const { ctx } = loadQuoteSource({ fetch: async () => ({ data: { diff: [] } }) });
    chk("academic-research 视为无资金流（不冒充有 flow）", ctx.hasFlow("academic-research") === false);
    chk("tencent 仍为无资金流；eastmoney/ashareapi 仍为有资金流", ctx.hasFlow("tencent") === false && ctx.hasFlow("eastmoney") === true && ctx.hasFlow("ashareapi") === true);
    chk("统一源按行区分 0、负值与缺失", ctx.hasFlow("academic-research",0) && ctx.hasFlow("academic-research",-1) && !ctx.hasFlow("academic-research",null));
    chk("空源为 false", ctx.hasFlow("") === false && ctx.hasFlow(null) === false);
  }

  console.log("\n=== 2. quotePrimary=academic-research → 先问服务端 /api/ulist ===");
  {
    const { ctx, calls, window } = loadQuoteSource({ fetch: async () => ({ data: { priceSrc: "academic-research", metaSrc: null, diff: [{ f12: "600519", f2: 1516.44 }, { f12: "000001", f2: 11.7 }] } }) });
    ctx.setQuotePrimary("academic-research");
    const r = await ctx.loadQuotesBestEffort();
    chk("source=academic-research 且 map 来自服务端", r.source === "academic-research" && r.map["600519"].f2 === 1516.44 && r.map["000001"].f2 === 11.7);
    chk("先请求 /api/ulist（带全部 visible secids）", calls.fetch.length === 1 && calls.fetch[0] === "/api/ulist?secids=1.600519,0.000001", calls.fetch[0]);
    chk("未直连东财/腾讯", calls.eastmoney === 0 && calls.tencent === 0);
    chk("window.__metaSrc 写入（null 也写）", Object.prototype.hasOwnProperty.call(window, "__metaSrc") && window.__metaSrc === null);
  }

  console.log("\n=== 3. 服务端 /api/ulist 失败 → 退回既有直连链路 ===");
  {
    const { ctx, calls } = loadQuoteSource({ fetch: async () => { throw new Error("HTTP 502"); } });
    ctx.setQuotePrimary("academic-research");
    const r = await ctx.loadQuotesBestEffort();
    chk("回退到 loadEastmoney 并返回 eastmoney", r.source === "eastmoney" && r.map.src === "em-rows" && calls.eastmoney === 1, JSON.stringify({ source: r.source, calls }));
    chk("东财也失败 → loadTencent", (await (async () => { const s = loadQuoteSource({ fetch: async () => { throw new Error("x"); } }); s.ctx.setQuotePrimary("academic-research"); s.ctx.loadEastmoney = async () => { throw new Error("em down"); }; const rr = await s.ctx.loadQuotesBestEffort(); return rr.source === "tencent" && s.calls.tencent === 1; })()));
  }

  console.log("\n=== 4. 非 academic/ashareapi 主源保持原路 ===");
  {
    const { ctx, calls } = loadQuoteSource({ fetch: async () => ({ data: { diff: [] } }) });
    ctx.setQuotePrimary("eastmoney");
    const r = await ctx.loadQuotesBestEffort();
    chk("quotePrimary=eastmoney → 不请求 /api/ulist，直接东财", r.source === "eastmoney" && calls.fetch.length === 0 && calls.eastmoney === 1);
    const b = loadQuoteSource({ fetch: async () => ({ data: { priceSrc: "ashareapi", metaSrc: "eastmoney", diff: [{ f12: "600519", f2: 1 }] } }) });
    b.ctx.setQuotePrimary("ashareapi");
    const rb = await b.ctx.loadQuotesBestEffort();
    chk("quotePrimary=ashareapi 仍先问服务端（既有付费主源行为不变）", rb.source === "ashareapi" && b.calls.fetch.length === 1 && b.calls.eastmoney === 0);
  }

  console.log("\n=== 5. 静态不变量 ===");
  {
    const rt = fs.readFileSync(path.join(ROOT, "public", "js", "render_table.js"), "utf8");
    const sw = fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
    const qs = fs.readFileSync(path.join(ROOT, "public", "js", "quote_source.js"), "utf8");
    chk("render_table.js 有 academic-research 来源徽章分支（不冒充东财/付费）", /state\.source === "academic-research"/.test(rt) && /academic-research 统一数据服务/.test(rt));
    chk("sw.js CACHE 已升到 v281 及以上（壳更新后客户端不命中旧缓存）", (function () { const m = sw.match(/const CACHE = "dsh-shell-v(\d+)"/); return !!m && Number(m[1]) >= 281; })());
    chk("quote_source.js：/api/ulist 请求超时 25000ms（冷取全市场约 12–14s，不能被默认 8s 提前中止）", /fetchJson\("\/api\/ulist\?secids=" \+ secids, 25000\)/.test(qs));
    const dash = fs.readFileSync(path.join(ROOT, "public", "js", "dashboard_app.js"), "utf8");
    chk("dashboard_app.js：首屏 refresh 等 loadHealth（先拿到 quotePrimary 再取行情，首屏不直连东财）", /loadHealth\(\)\.then\(function \(\) \{ refresh\(\); \}\)/.test(dash));
    const mb = fs.readFileSync(path.join(ROOT, "public", "js", "mobile_app.js"), "utf8");
    chk("mobile_app.js：首屏 refresh 等 loadHealthM（手机端首屏同样不直连东财）", /loadHealthM\(\)\.then\(function \(\) \{ refresh\(\); \}\)/.test(mb));
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
