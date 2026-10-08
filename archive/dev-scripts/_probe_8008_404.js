/* 一次性：查「8008 上这两个文件 404/401」到底卡在哪一层（只读）
 * 用法：node archive/dev-scripts/_probe_8008_404.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const SP = require(path.join(ROOT, "static_paths.js"));

console.log("=== 1. 页面是否引用 ===");
for (const p of ["public/storage_dashboard.html", "public/mobile.html"]) {
  const s = fs.readFileSync(path.join(ROOT, p), "utf8");
  const src = [...s.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  console.log("  " + p.padEnd(32) + " quote_source.js=" + src.includes("quote_source.js") +
    " · boards_src_note.js=" + src.includes("boards_src_note.js"));
}

console.log("\n=== 2. 静态解析（当前源码）===");
["quote_source.js", "boards_src_note.js", "ui_core.js", "sort_registry.js"].forEach(u => {
  const r = SP.resolveStatic(u);
  console.log("  " + u.padEnd(22) + (r || "(解析不到)") + (r && fs.existsSync(r) ? "  ✓存在" : "  ✗不存在"));
});

console.log("\n=== 3. 匿名请求 8008（401 = 鉴权拦的；404 = 静态层不认这个 URL）===");
const get = (u) => new Promise(res => {
  const req = http.get({ host: "127.0.0.1", port: 8008, path: u, timeout: 6000 }, r => {
    let n = 0; r.on("data", d => { n += d.length; }); r.on("end", () => res({ code: r.statusCode, n: n, ct: r.headers["content-type"] || "" }));
  });
  req.on("error", e => res({ code: 0, err: e.code || e.message }));
  req.on("timeout", () => { req.destroy(); res({ code: 0, err: "timeout" }); });
});
(async () => {
  for (const u of ["/", "/quote_source.js", "/boards_src_note.js", "/ui_core.js", "/sort_registry.js", "/presets.js"]) {
    const r = await get(u);
    console.log("  " + u.padEnd(22) + (r.err ? ("请求失败 " + r.err) : ("HTTP " + r.code + "  " + r.n + "B  " + r.ct)));
  }
  console.log("\n=== 4. 运行中的进程 ===");
  console.log("  server_started.json: pid=" + (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "data", "server_started.json"), "utf8")).pid; } catch (e) { return "?"; } })() +
    " · 8008 实际 pid=22976（2026/10/8 01:30:59 启动）");
  console.log("  quote_source.js / boards_src_note.js 的 mtime = " +
    fs.statSync(path.join(ROOT, "public", "js", "quote_source.js")).mtime.toISOString() + " / " +
    fs.statSync(path.join(ROOT, "src", "core", "boards_src_note.js")).mtime.toISOString());
})();
