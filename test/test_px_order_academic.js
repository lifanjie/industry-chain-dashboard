/* test_px_order_academic.js — 前端 fetchPxKline 取数顺序：本机 /api/px、/api/txmin 优先（离线 vm 测试） */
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

/** 从源文件抽出顶层 `async function fetchPxKline(code, klt) { ... }`（函数体顶层闭括号在行首）。 */
function extractPxFn(file) {
  const src = fs.readFileSync(path.join(ROOT, "public", "js", file), "utf8");
  const m = /async function fetchPxKline\(code, klt\) \{[\s\S]*?\n\}/.exec(src);
  if (!m) throw new Error("fetchPxKline not found in " + file);
  return m[0];
}
function makeHarness(file, handlers) {
  const calls = [];
  const ctx = {
    emSecid: (c) => (/^6/.test(c) ? "1." : "0.") + c,
    pxPrefix: (c) => (/^6/.test(c) ? "sh" : "sz"),
    todayStr: () => "20261220",
    fetchJson: async (url) => { calls.push(url); const h = handlers(url); if (h === undefined) throw new Error("no handler " + url); return h; },
    parseEmPx: (j) => { const k = j && j.data && j.data.klines; if (!Array.isArray(k) || !k.length) throw new Error("no klines"); return k.map((line) => { const f = line.split(","); return { t: f[0], close: parseFloat(f[2]) }; }); },
    parseTencentMin: (j, code) => { const sym = (/^6/.test(code) ? "sh" : "sz") + code; const n = j && j.data && j.data[sym]; const rows = n && n.data && n.data.data; if (!Array.isArray(rows) || !rows.length) throw new Error("no tencent min"); const d = n.data.date; return rows.map((r) => { const f = String(r).split(" "); return { t: d + " " + f[0], close: parseFloat(f[1]) }; }); },
  };
  vm.createContext(ctx);
  vm.runInContext(extractPxFn(file) + "\nthis.fetchPxKline = fetchPxKline;", ctx, { filename: file });
  return { ctx, calls };
}
const EM_MIN = { data: { klines: ["2026-12-20 09:31,1,1493.54,1,1,0,0", "2026-12-20 15:00,1,1516.44,1,1,0,0"] } };
const EM_DAY = { data: { klines: ["2026-12-19,1,1500,1,1,0,0", "2026-12-18,1,1516.44,1,1,0,0"] } };
const TX_MIN = { data: { sh600519: { data: { date: "20261220", data: ["0931 1493.54 1", "1500 1516.44 2"] } } } };

(async () => {
  console.log("\n=== 1. market_data.js：分时(klt=1) 本机优先 ===");
  {
    const { ctx, calls } = makeHarness("market_data.js", (u) => (/^\/api\/px\?/.test(u) ? EM_MIN : undefined));
    const r = await ctx.fetchPxKline("600519", 1);
    chk("先请求本机 /api/px?secid=1.600519…，解析出收盘价", calls.length === 1 && /^\/api\/px\?secid=1\.600519&klt=1/.test(calls[0]) && r[0].close === 1493.54 && r[1].close === 1516.44, calls[0]);
    chk("未直连东财/腾讯", calls.every((u) => u.startsWith("/api/")), JSON.stringify(calls));

    const h2 = makeHarness("market_data.js", (u) => (/^\/api\/px\?/.test(u) ? undefined : (/^\/api\/txmin\?code=600519$/.test(u) ? TX_MIN : undefined)));
    const r2 = await h2.ctx.fetchPxKline("600519", 1);
    chk("/api/px 失败 → 次选本机 /api/txmin（不直连）", h2.calls.length === 2 && h2.calls[1] === "/api/txmin?code=600519" && r2[0].close === 1493.54 && r2[1].close === 1516.44, JSON.stringify(h2.calls));

    const h3 = makeHarness("market_data.js", (u) => (/^\/api\//.test(u) ? undefined : (/^https:\/\/push2his\.eastmoney\.com/.test(u) ? EM_MIN : undefined)));
    const r3 = await h3.ctx.fetchPxKline("600519", 1);
    chk("本机两者都失败 → 回退东财直连", h3.calls.length === 3 && /^https:\/\/push2his\.eastmoney\.com\/api\/qt\/stock\/kline\/get\?secid=1\.600519/.test(h3.calls[2]) && r3[0].close === 1493.54, JSON.stringify(h3.calls));
  }

  console.log("\n=== 2. market_data.js：日级(klt=101) 本机优先 ===");
  {
    const { ctx, calls } = makeHarness("market_data.js", (u) => (/^\/api\/px\?/.test(u) ? EM_DAY : undefined));
    const r = await ctx.fetchPxKline("600519", 101);
    chk("先请求本机 /api/px?secid=1.600519&klt=101…（不直连东财）", calls.length === 1 && /^\/api\/px\?secid=1\.600519&klt=101/.test(calls[0]) && r[1].close === 1516.44, calls[0]);
    const h2 = makeHarness("market_data.js", (u) => (/^\/api\/px\?/.test(u) ? undefined : EM_DAY));
    const r2 = await h2.ctx.fetchPxKline("600519", 101);
    chk("/api/px 失败 → 回退东财直连", h2.calls.length === 2 && /^https:\/\/push2his\.eastmoney\.com/.test(h2.calls[1]) && r2[0].close === 1500, JSON.stringify(h2.calls));
  }

  console.log("\n=== 3. mobile_app.js：同样的本机优先顺序 ===");
  {
    const { ctx, calls } = makeHarness("mobile_app.js", (u) => (/^\/api\/px\?/.test(u) ? EM_MIN : undefined));
    const r = await ctx.fetchPxKline("000001", 1);
    chk("mobile klt=1 先请求本机 /api/px?secid=0.000001…", calls.length === 1 && /^\/api\/px\?secid=0\.000001&klt=1/.test(calls[0]) && r.length === 2, calls[0]);
    const h2 = makeHarness("mobile_app.js", (u) => (/^\/api\/px\?/.test(u) ? EM_DAY : undefined));
    const r2 = await h2.ctx.fetchPxKline("000001", 101);
    chk("mobile klt=101 先请求本机 /api/px（不直连）", h2.calls.length === 1 && /^\/api\/px\?secid=0\.000001&klt=101/.test(h2.calls[0]) && r2[0].close === 1500, h2.calls[0]);
    const h3 = makeHarness("mobile_app.js", (u) => (/^\/api\//.test(u) ? undefined : TX_MIN));
    const r3 = await h3.ctx.fetchPxKline("600519", 1);
    chk("mobile 本机失败 → 回退东财直连→腾讯直连（push2his/腾讯调用点仍在）", h3.calls.length === 4 && /^https:\/\/push2his\.eastmoney\.com/.test(h3.calls[2]) && /^https:\/\/web\.ifzq\.gtimg\.cn/.test(h3.calls[3]) && r3.length === 2, JSON.stringify(h3.calls));
  }

  console.log("\n=== 4. 静态不变量 ===");
  {
    const md = fs.readFileSync(path.join(ROOT, "public", "js", "market_data.js"), "utf8");
    const mb = fs.readFileSync(path.join(ROOT, "public", "js", "mobile_app.js"), "utf8");
    const sw = fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
    const fn = (s) => (/async function fetchPxKline\(code, klt\) \{[\s\S]*?\n\}/.exec(s) || [""])[0];
    const fm = fn(md), fb = fn(mb);
    chk("market_data.fetchPxKline 内 /api/px 在 push2his 之前、/api/txmin 在 tencent 分时之前", fm.indexOf("/api/px?") >= 0 && fm.indexOf("/api/px?") < fm.indexOf("push2his.eastmoney.com") && fm.indexOf("/api/txmin?code=") < fm.indexOf("web.ifzq.gtimg.cn"));
    chk("mobile_app.fetchPxKline 同样本机优先", fb.indexOf("/api/px?") >= 0 && fb.indexOf("/api/px?") < fb.indexOf("push2his.eastmoney.com") && fb.indexOf("/api/txmin?code=") < fb.indexOf("web.ifzq.gtimg.cn"));
    chk("sw.js CACHE 已升到 v281 及以上", (function () { const m = sw.match(/const CACHE = "dsh-shell-v(\d+)"/); return !!m && Number(m[1]) >= 281; })());
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
