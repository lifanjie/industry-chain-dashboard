/* 一次性：核 `.r5` 是不是"行级 class 家族"里的漏网之鱼（只读）
 * 手法：列表里出现的 class 组合 → 与 CSS 规则对拍（不猜）。
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const css = fs.readFileSync(path.join(ROOT, "public", "css", "mobile.css"), "utf8");
console.log("=== mobile.css 里的 .rN / .cyqsum 规则 ===");
["r", "r1", "r2", "r3", "r4", "r5", "r6", "cyqsum", "mi", "card"].forEach(c => {
  const re = new RegExp("\\." + c + "(?![\\w-])[^{]*\\{[^}]*\\}", "g");
  const m = css.match(re);
  console.log(("." + c).padEnd(10) + (m ? m.length + " 条： " + m[0].replace(/\s+/g, " ").slice(0, 88) : "（无）"));
});
console.log("\n=== mobile_app.js 里所有 class=\"r…\" 的用法 ===");
const js = fs.readFileSync(path.join(ROOT, "public", "js", "mobile_app.js"), "utf8").split("\n");
js.forEach((l, i) => {
  const m = l.match(/class="([^"]*)"/g);
  if (!m) return;
  m.forEach(x => { if (/r\d|\br\b/.test(x)) console.log((i + 1) + ": " + x.slice(0, 90) + "   ‖ " + l.trim().slice(0, 70)); });
});
