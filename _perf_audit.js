/* 临时：实测首屏资源体积/耗时 + 压缩潜力 + 响应头 */
"use strict";
const http = require("http");
const zlib = require("zlib");
const PORT = 8008;
function req(p, cookie, acceptEncoding) {
  return new Promise((res, rej) => {
    const headers = {};
    if (cookie) headers["Cookie"] = cookie;
    if (acceptEncoding) headers["Accept-Encoding"] = acceptEncoding;
    const t0 = process.hrtime.bigint();
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method: "GET", headers }, s => {
      const chunks = [];
      s.on("data", c => chunks.push(c));
      s.on("end", () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        res({ code: s.statusCode, body: Buffer.concat(chunks), headers: s.headers, ms: ms });
      });
    });
    r.on("error", rej); r.end();
  });
}
(async () => {
  const lg = await req("/api/auth/login", null);
  /* 用 POST 登录拿 cookie */
  const login = await new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify({ name: process.env.TEST_USER || "admin", pass: process.env.TEST_PASS || "admin123" }), "utf8");
    const r = http.request({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": data.length } }, s => {
      let d = ""; s.setEncoding("utf8"); s.on("data", c => d += c);
      s.on("end", () => resolve({ code: s.statusCode, cookie: ((s.headers["set-cookie"] || [])[0] || "").split(";")[0] }));
    });
    r.on("error", reject); r.end(data);
  });
  console.log("登录:", login.code);
  const ck = login.cookie;

  /* 首屏真实加载的资源（顺序即浏览器解析顺序） */
  const assets = [
    "/storage_dashboard.html", "/fin_data.js", "/h1_data.js", "/quality.js", "/presets.js",
    "/character_data.js", "/daily_bars.js", "/alerts_core.js", "/signals_core.js", "/events_data.js",
    "/snapshot_health.js", "/history_core.js", "/us_data.js"
  ];
  let total = 0, totalMs = 0;
  const rows = [];
  for (const a of assets) {
    const r = await req(a, ck);
    total += r.body.length; totalMs += r.ms;
    const gz = zlib.gzipSync(r.body, { level: 6 }).length;
    const br = zlib.brotliCompressSync ? zlib.brotliCompressSync(r.body).length : 0;
    rows.push({ a, kb: r.body.length / 1024, ms: r.ms, gz: gz / 1024, br: br / 1024, cc: r.headers["cache-control"] || "-", ce: r.headers["content-encoding"] || "-" });
  }
  console.log("\n路径".padEnd(28) + "原始KB".padStart(9) + "耗时ms".padStart(9) + "gzip KB".padStart(10) + "br KB".padStart(9) + "  缓存头");
  rows.forEach(r => {
    console.log(r.a.padEnd(28) + r.kb.toFixed(0).padStart(9) + r.ms.toFixed(0).padStart(9) + r.gz.toFixed(0).padStart(10) + r.br.toFixed(0).padStart(9) + "  " + r.cc);
  });
  const gzTotal = rows.reduce((s, r) => s + r.gz, 0);
  const brTotal = rows.reduce((s, r) => s + r.br, 0);
  console.log("\n合计：原始 " + (total / 1024).toFixed(0) + " KB / " + totalMs.toFixed(0) + " ms　gzip " + gzTotal.toFixed(0) + " KB（省 " + (100 - gzTotal / (total / 1024) * 100).toFixed(0) + "%）　brotli " + brTotal.toFixed(0) + " KB（省 " + (100 - brTotal / (total / 1024) * 100).toFixed(0) + "%）");

  /* 压缩协商实测 */
  const g = await req("/daily_bars.js", ck, "gzip, deflate, br");
  console.log("\n带 Accept-Encoding: gzip,br 请求 /daily_bars.js → " + (g.body.length / 1024).toFixed(0) + " KB，Content-Encoding: " + (g.headers["content-encoding"] || "（无，服务端未压缩）"));

  /* 懒加载包体积 */
  console.log("\n懒加载包（按需，不算首屏）：");
  for (const a of ["/history_recent.js", "/backtest_data.js", "/sectors_data.js"]) {
    const r = await req(a, ck);
    const gz = zlib.gzipSync(r.body, { level: 6 }).length;
    console.log("  " + a.padEnd(22) + (r.body.length / 1024).toFixed(0).padStart(6) + " KB（gzip " + (gz / 1024).toFixed(0) + " KB）");
  }

  /* ETag / 304 重验证实测：带 If-None-Match 再请求一次，应为 304 且无 body */
  console.log("\nETag 重验证：");
  const first = await req("/daily_bars.js", ck, "br");
  const et = first.headers["etag"];
  console.log("  首次：" + first.code + " " + (first.body.length / 1024).toFixed(0) + "KB  ETag=" + et);
  const second = await new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port: PORT, path: "/daily_bars.js", headers: { Cookie: ck, "Accept-Encoding": "br", "If-None-Match": et } }, s => {
      let n = 0; s.on("data", c => n += c.length);
      s.on("end", () => resolve({ code: s.statusCode, bytes: n, etag: s.headers["etag"] }));
    });
    r.on("error", reject); r.end();
  });
  console.log("  重验证：" + second.code + " " + second.bytes + " 字节" + (second.code === 304 && second.bytes === 0 ? "  ✓ 未变更不重传" : "  ✗ 预期 304/0 字节"));
  /* 服务端接口体积（JSON 未压缩） */
  console.log("\nAPI 响应体积：");
  for (const a of ["/api/health", "/api/positions", "/api/sync", "/api/alerts", "/api/push/key"]) {
    const r = await req(a, ck);
    console.log("  " + a.padEnd(20) + (r.body.length / 1024).toFixed(1).padStart(7) + " KB  " + (r.headers["content-encoding"] || "未压缩"));
  }
})();
