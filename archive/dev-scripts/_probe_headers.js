/* 一次性：把活服务上所有"选股/连榜"相关表格的**表头**抓出来（只读）
 * 用法：node archive/dev-scripts/_probe_headers.js
 */
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const sid = Object.keys(JSON.parse(fs.readFileSync(path.join(DATA, "sessions.json"), "utf8")).sessions)[0];
const get = p => new Promise(res => {
  const req = http.get({ host: "127.0.0.1", port: 8008, path: p, timeout: 25000, headers: { Cookie: "dsh_sid=" + sid } }, r => {
    let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => res(d));
  });
  req.on("timeout", () => { req.destroy(); res(""); }); req.on("error", () => res(""));
});
(async () => {
  for (const p of ["/api/picks_data", "/api/leftside_watch", "/api/ai/news-board"]) {
    const b = await get(p);
    console.log("── " + p + " ⇒ " + (b ? b.length + "B" : "取不到"));
    if (!b) continue;
    try { const j = JSON.parse(b); console.log("   顶层键: " + Object.keys(j).slice(0, 14).join(", ")); }
    catch (e) { console.log("   （非 JSON）" + b.slice(0, 80)); }
  }
  /* 前端源码里所有含「区间位/环节/类别」的表头行 —— 一次列全，避免我猜 */
  console.log("\n── public/js 里所有含「区间位」「环节」「类别」「类型」的表头 ──");
  fs.readdirSync(path.join(ROOT, "public", "js")).filter(f => /\.js$/.test(f)).forEach(f => {
    const s = fs.readFileSync(path.join(ROOT, "public", "js", f), "utf8");
    s.split("\n").forEach((l, i) => {
      if (/<th>/.test(l) && /区间位|环节|类别|类型/.test(l)) console.log("  " + f + ":" + (i + 1) + " " + l.trim().slice(0, 150));
    });
  });
})();
