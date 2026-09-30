#!/usr/bin/env node
/* =============================================================================
 * perf_api.js — 看板「服务端端点」延迟探针（只读、零依赖、可复跑）
 *
 * 与 `tools/perf_frontend.js` 配对：那个量浏览器，这个量服务端。
 * 只发 **GET / 只读** 端点，且每个端点跑 N 次取中位数（冷启动那一次单独标出）。
 *
 * 用法：node tools/perf_api.js [端口] [--n=5] [--json]
 *       TEST_USER / TEST_PASS（默认 admin / admin123）
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--json","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/perf_api.js [--json]"); if (_g.exit !== null) process.exit(_g.exit);
const http = require("http");
const argv = process.argv.slice(2);
const PORT = parseInt(argv.find(a => /^\d+$/.test(a)) || "8008", 10);
const N = parseInt((argv.find(a => a.startsWith("--n=")) || "--n=5").split("=")[1], 10) || 5;
const AS_JSON = argv.includes("--json");

const SECIDS = "1.603986,1.688008,1.688123,0.300223,1.688110,1.603893,0.300327,0.002371,1.688012,1.688072";
const SECIDS_BIG = SECIDS + ",1.688120,1.688082,1.688627,0.002409,1.688126,0.300054,1.688019,0.300666,1.688300,1.600667,0.000021,1.600584,0.002156,0.002185,0.301308,1.688525,0.001309,0.300042,0.300475,0.300672,0.300316,0.300236,1.603005,0.300857,1.600641,0.300604,0.300398,0.300975,1.600206,1.688981,1.688347,0.300567,0.300395,1.603688,0.300260,0.002549,0.002008,0.300802,1.600378,0.002971";
const q = encodeURIComponent(SECIDS), qb = encodeURIComponent(SECIDS_BIG);

/* 只列**只读**端点；写端点（/api/ai/news、/api/push/*、/api/sync、/api/positions POST）不入表 */
const ENDPOINTS = [
  ["/api/health", "数据健康（页面横幅）"],
  ["/api/alerts", "预警列表"],
  ["/api/ai", "AI 助手索引"],
  ["/api/ai/formula", "AI 记分卡公式"],
  ["/api/ai/picks?track=short&top=10", "AI 今日入选清单"],
  ["/api/ai/stock?code=600519", "AI 单股一站式"],
  ["/api/ai/factors", "AI 因子证据（IC/四关）"],
  ["/api/ai/bulk", "AI 全池紧凑表"],
  ["/api/ai/bundle", "AI 单文件打包"],
  ["/api/ulist?secids=" + q, "行情+资金流（10 只）"],
  ["/api/ulist?secids=" + qb, "行情+资金流（49 只，手机页规模）"],
  ["/api/fflow?secid=1.600000&klt=101", "单只资金流 K 线"],
  ["/api/kline?secids=" + q, "批量日 K"],
  ["/api/fx", "人民币汇率"],
  ["/api/futures?codes=hf_CL,nf_RB0", "期货行情"],
  ["/api/uskline?symbols=AAPL,MSFT", "美股日 K"],
  ["/api/px?secid=1.600000&klt=101", "单股价格 K 线"],
  ["/api/positions", "持仓（按账号隔离）"],
];

const req = (path, cookie) => new Promise(res => {
  const t = Date.now();
  const r = http.request({ host: "127.0.0.1", port: PORT, path, method: "GET", headers: cookie ? { Cookie: cookie } : {} }, s => {
    let n = 0; s.on("data", c => n += c.length); s.on("end", () => res({ code: s.statusCode, ms: Date.now() - t, len: n }));
  });
  r.on("error", e => res({ code: 0, ms: Date.now() - t, len: 0, err: e.message }));
  r.end();
});
const post = (path, body) => new Promise(res => {
  const d = Buffer.from(JSON.stringify(body));
  const r = http.request({ host: "127.0.0.1", port: PORT, path, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": d.length } }, s => {
    let b = ""; s.setEncoding("utf8"); s.on("data", c => b += c); s.on("end", () => res({ code: s.statusCode, body: b, h: s.headers }));
  });
  r.on("error", e => res({ code: 0, body: e.message })); r.write(d); r.end();
});
const mid = xs => { const s = xs.slice().sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

(async () => {
  const lg = await post("/api/auth/login", { name: process.env.TEST_USER || "admin", pass: process.env.TEST_PASS || "admin123" });
  if (lg.code !== 200) { console.error("登录失败 HTTP " + lg.code); process.exit(2); }
  const ck = ((lg.h["set-cookie"] || [])[0] || "").split(";")[0];
  const rows = [];
  for (const [p, label] of ENDPOINTS) {
    const times = [], cold = (await req(p, ck));
    for (let i = 0; i < N; i++) { const r = await req(p, ck); times.push(r.ms); }
    rows.push({ path: p, label, code: cold.code, cold: cold.ms, med: mid(times), min: Math.min(...times), max: Math.max(...times), kb: +(cold.len / 1024).toFixed(1) });
  }
  if (AS_JSON) { console.log(JSON.stringify(rows, null, 2)); return; }
  console.log(`=== 服务端端点延迟（127.0.0.1:${PORT}，每端点 ${N} 次取中位数）===\n`);
  console.log("  冷启  中位   区间        体积     端点");
  for (const r of rows) {
    const flag = r.med >= 1000 ? "  ⚠" : r.med >= 300 ? "  ·" : "";
    console.log(`  ${String(r.cold).padStart(4)}  ${String(r.med).padStart(4)}  ${(r.min + "-" + r.max).padStart(9)}  ${String(r.kb).padStart(7)} KB  ${r.path.slice(0, 52)}${flag}`);
  }
  console.log("\n  ⚠ = 中位 ≥1s（用户可感知） · = 300ms–1s");
})();
