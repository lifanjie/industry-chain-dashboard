/* 一次性：打印两个页面的 <script src> 顺序（验证 presets.js 在 render_table.js / mobile_app.js 之前）
 * 用法：node archive/dev-scripts/_check_load_order.js
 */
"use strict";
const fs = require("fs");
for (const p of ["public/storage_dashboard.html", "public/mobile.html"]) {
  const s = fs.readFileSync(p, "utf8");
  const src = [...s.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  const iP = src.findIndex(x => /presets\.js/.test(x));
  const iR = src.findIndex(x => /(render_table|mobile_app|signals_view)\.js/.test(x));
  console.log("\n" + p + "（" + src.length + " 个脚本）");
  console.log("  presets.js @ " + iP + " · 首个消费方 @ " + iR + " ⇒ " + (iP >= 0 && iP < iR ? "✓ 顺序正确" : "**顺序有问题**"));
  console.log("  " + src.join(" "));
}
