/* 一次性（2026-09-26 备选池放出来）：核查我在并发写盘环境下的改动是否还在。
 * 用法：node archive/dev-scripts/_probe_pool_edits.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const has = (f, re) => new RegExp(re).test(fs.readFileSync(path.join(ROOT, f), "utf8"));
const rows = [
  ["test/test_render_diff.js", "含我的「备选池」段", "备选池"],
  ["test/test_render_diff.js", "仍用 localStorage 直读（待修）", "localStorage\\.getItem\\('dsh_watch_"],
  ["test/test_render_diff.js", "已改用页面 LS", "LS\\.getItem\\('dsh_watch_"],
  ["public/js/render_table.js", "watchAddAll()", "function watchAddAll\\("],
  ["public/js/render_table.js", "watchAddAllChains()", "function watchAddAllChains\\("],
  ["public/js/mobile_app.js", "watchAddAll()", "function watchAddAll\\("],
  ["public/js/mobile_app.js", "watchAddAllChains()", "function watchAddAllChains\\("],
  ["public/storage_dashboard.html", "watchAllBtn 按钮", "id=\"watchAllBtn\""],
  ["public/storage_dashboard.html", "watchAllChainsBtn 按钮", "id=\"watchAllChainsBtn\""],
  ["public/mobile.html", "watchAllBtn 按钮", "id=\"watchAllBtn\""],
  ["public/mobile.html", "watchAllChainsBtn 按钮", "id=\"watchAllChainsBtn\""],
];
rows.forEach(([f, label, re]) => console.log((has(f, re) ? "✓ " : "✗ ") + f.padEnd(32) + label));
