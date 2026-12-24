/* test_flow_order_academic.js — 前端 fetchFFlowKline 日级资金流本机 /api/fflow 优先（离线 vm 测试） */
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
function extractFlowFn(file) {
  const src = fs.readFileSync(path.join(ROOT, "public", "js", file), "utf8");
  const m = /async function fetchFFlowKline\(code, klt\) \{[\s\S]*?\n\}/.exec(src);
  if (!m) throw new Error("fetchFFlowKline not found in " + file);
  return m[0];
}
function makeHarness(file, handlers) {
  const calls = [];
  const ctx = {
    EM_FLOW_KL: "https://push2.eastmoney.com/api/qt/stock/fflow/kline/get",
    emSecid: (c) => (/^6/.test(c) ? "1." : "0.") + c,
    fetchJson: async (url) => { calls.push(url); const h = handlers(url); if (h === undefined) throw new Error("no handler " + url); return h; },
  };
  vm.createContext(ctx);
  vm.runInContext(extractFlowFn(file) + "\nthis.fetchFFlowKline = fetchFFlowKline;", ctx, { filename: file });
  return { ctx, calls };
}
const LOCAL_KL = { data: { klines: ["2026-12-17,1,2,3,4,5", "2026-12-18,-137194160,-98481,137292640,-148344848,11150688"] } };
const EM_KL = { data: { klines: ["2026-12-17,10,20,30,40,50", "2026-12-18,-137194160,-98481,137292640,-148344848,11150688"] } };
const SFLOW = { list: [{ t: "2026-12-18", main: 3, super: 4 }, { t: "2026-12-17", main: 1, super: 2 }] };

(async () => {
  console.log("\n=== 1. market_data.js：日级 klt=101 本机 /api/fflow 优先 ===");
  {
    const { ctx, calls } = makeHarness("market_data.js", (u) => (/^\/api\/fflow\?/.test(u) ? LOCAL_KL : undefined));
    const r = await ctx.fetchFFlowKline("600519", 101);
    chk("首先请求本机 /api/fflow?lmt=0&secid=1.600519&klt=101…（不直连东财）", calls.length === 1 && /^\/api\/fflow\?lmt=0&secid=1\.600519&klt=101/.test(calls[0]), calls[0]);
    chk("解析出 main/small/mid/large/super（元）", r.length === 2 && r[1].t === "2026-12-18" && r[1].main === -137194160 && r[1].small === -98481 && r[1].mid === 137292640 && r[1].large === -148344848 && r[1].super === 11150688);

    const h2 = makeHarness("market_data.js", (u) => (/^\/api\/fflow\?/.test(u) ? undefined : (/^https:\/\/push2his\.eastmoney\.com\/api\/qt\/stock\/fflow\/kline\/get\?/.test(u) ? EM_KL : undefined)));
    const r2 = await h2.ctx.fetchFFlowKline("600519", 101);
    chk("/api/fflow 失败 → 回退东财 host101 直连并解析", h2.calls.length === 2 && /^https:\/\/push2his\.eastmoney\.com\/api\/qt\/stock\/fflow\/kline\/get\?/.test(h2.calls[1]) && r2[0].main === 10 && r2[1].main === -137194160, JSON.stringify(h2.calls));

    const h3 = makeHarness("market_data.js", (u) => (/^\/api\/sflow\?code=600519$/.test(u) ? SFLOW : undefined));
    const r3 = await h3.ctx.fetchFFlowKline("600519", 101);
    chk("本机 /api/fflow 与东财直连都失败 → 走 /api/sflow（新→旧再反转为升序）", h3.calls.length === 3 && h3.calls[2] === "/api/sflow?code=600519" && r3.length === 2 && r3[0].t === "2026-12-17" && r3[0].main === 1 && r3[1].t === "2026-12-18" && r3[1].main === 3 && r3[0].super === 2, JSON.stringify(h3.calls));
  }

  console.log("\n=== 2. market_data.js：分钟级 klt=1 本机 /api/fflow 优先（失败回退东财直连）===");
  {
    const { ctx, calls } = makeHarness("market_data.js", (u) => (/^\/api\/fflow\?/.test(u) ? LOCAL_KL : undefined));
    const r = await ctx.fetchFFlowKline("600519", 1);
    chk("klt=1 先请求本机 /api/fflow（不直连东财）", calls.length === 1 && /^\/api\/fflow\?lmt=0&secid=1\.600519&klt=1/.test(calls[0]) && r[1].main === -137194160, calls[0]);
    const h2 = makeHarness("market_data.js", (u) => (/^\/api\/fflow\?/.test(u) ? undefined : (/^https:\/\/push2\.eastmoney\.com\/api\/qt\/stock\/fflow\/kline\/get\?/.test(u) ? EM_KL : undefined)));
    await h2.ctx.fetchFFlowKline("600519", 1);
    chk("klt=1 本机失败 → 回退东财直连", h2.calls.length === 2 && /^https:\/\/push2\.eastmoney\.com\/api\/qt\/stock\/fflow\/kline\/get\?/.test(h2.calls[1]), JSON.stringify(h2.calls));
  }

  console.log("\n=== 3. mobile_app.js：日级同样本机优先 ===");
  {
    const { ctx, calls } = makeHarness("mobile_app.js", (u) => (/^\/api\/fflow\?/.test(u) ? LOCAL_KL : undefined));
    const r = await ctx.fetchFFlowKline("600519", 101);
    chk("mobile klt=101 首先请求本机 /api/fflow（不直连东财）", calls.length === 1 && /^\/api\/fflow\?/.test(calls[0]) && r[1].main === -137194160, calls[0]);
    const h2 = makeHarness("mobile_app.js", (u) => (/^\/api\/fflow\?/.test(u) ? undefined : (/^\/api\/sflow\?code=600519$/.test(u) ? SFLOW : undefined)));
    const r2 = await h2.ctx.fetchFFlowKline("600519", 101);
    chk("mobile /api/fflow 与东财失败 → /api/sflow 兜底", h2.calls.length === 3 && r2[0].t === "2026-12-17" && r2[1].main === 3, JSON.stringify(h2.calls));
  }

  console.log("\n=== 4. 静态不变量 ===");
  {
    const md = fs.readFileSync(path.join(ROOT, "public", "js", "market_data.js"), "utf8");
    const mb = fs.readFileSync(path.join(ROOT, "public", "js", "mobile_app.js"), "utf8");
    const sw = fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
    const fn = (s) => (/async function fetchFFlowKline\(code, klt\) \{[\s\S]*?\n\}/.exec(s) || [""])[0];
    const f1 = fn(md), f2 = fn(mb);
    chk("market_data.fetchFFlowKline 内 /api/fflow 在 host101 直连之前", f1.indexOf("fetchJson(\"/api/fflow?\"") >= 0 && f1.indexOf("fetchJson(\"/api/fflow?\"") < f1.indexOf("host101 + \"?\""));
    chk("mobile_app.fetchFFlowKline 同样本机优先", f2.indexOf("fetchJson(\"/api/fflow?\"") >= 0 && f2.indexOf("fetchJson(\"/api/fflow?\"") < f2.indexOf("host101 + \"?\""));
    chk("sw.js CACHE 已升到 v281 及以上", (function () { const m = sw.match(/const CACHE = "dsh-shell-v(\d+)"/); return !!m && Number(m[1]) >= 281; })());
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
