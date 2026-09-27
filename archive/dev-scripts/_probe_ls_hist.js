/* 一次性：查两件事（排查 render_diff 里 5c/5d 的三条红）
 *   ① localStorage 的命名空间包装器 LS（我的新断言直接读 localStorage 键名，可能是错的）
 *   ② history_recent.js（多日快照包）到底有几天、声明名是什么
 * 用法：node archive/dev-scripts/_probe_ls_hist.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");

console.log("=== ① LS 包装器 ===");
["public/js/ui_core.js", "public/js/dashboard_app.js", "public/js/mobile_app.js", "public/js/auth_app.js"].forEach(f => {
  const t = fs.readFileSync(path.join(ROOT, f), "utf8");
  const m = t.match(/(?:const|var|let)\s+LS\s*=\s*[\s\S]{0,300}?;/);
  if (m) console.log("--- " + f + " ---\n" + m[0].slice(0, 300));
  if (/function\s+LSKey|LS_PREFIX|dsh:/.test(t)) {
    const l = t.split("\n").filter(x => /LSKey|LS_PREFIX|"dsh:"/.test(x)).slice(0, 4);
    l.forEach(x => console.log("    " + x.trim().slice(0, 140)));
  }
});

console.log("\n=== ② history_recent.js ===");
const p = path.join(ROOT, "data", "history_recent.js");
const t = fs.readFileSync(p, "utf8");
console.log("大小 " + fs.statSync(p).size + " 字节，mtime " + fs.statSync(p).mtime.toISOString());
console.log("前 220 字：" + t.slice(0, 220).replace(/\n/g, " | "));
const decl = t.match(/(?:const|var|let)\s+([A-Z_]+)\s*=/g);
console.log("顶层声明：" + (decl || []).join(" "));
const dates = [...new Set([...t.matchAll(/"(20\d{6})"/g)].map(x => x[1]))].sort();
console.log("出现的 8 位日期（去重 " + dates.length + "）：" + dates.slice(-8).join(","));
