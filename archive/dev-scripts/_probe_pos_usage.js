/* 一次性：确认"区间位"在别处是否还需要（只读） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const sr = fs.readFileSync(path.join(ROOT, "public", "js", "sort_registry.js"), "utf8");
const hits = (sr.match(/\{[^{}]*区间位[^{}]*\}/g) || []);
console.log("sort_registry 里带「区间位」的条目：" + (hits.length ? hits.join(" ｜ ").slice(0, 300) : "（无）"));
const rt = fs.readFileSync(path.join(ROOT, "public", "js", "render_table.js"), "utf8");
console.log("render_table 提到「区间位」？ " + /区间位/.test(rt) + " · 提到 pos 字段？ " + /\.pos\b/.test(rt));
const users = fs.readdirSync(path.join(ROOT, "public", "js")).filter(f => /\.js$/.test(f) &&
  fs.readFileSync(path.join(ROOT, "public", "js", f), "utf8").indexOf("pkLeftsideBlock") >= 0);
console.log("调用 pkLeftsideBlock 的页面脚本：" + users.join(", "));
const users2 = fs.readdirSync(path.join(ROOT, "public", "js")).filter(f => /\.js$/.test(f) &&
  fs.readFileSync(path.join(ROOT, "public", "js", f), "utf8").indexOf("pkRightBlock") >= 0);
console.log("调用 pkRightBlock 的页面脚本：" + users2.join(", "));
/* picks_view 的右/左侧接线（确认打印的是同一份行） */
const pv = fs.readFileSync(path.join(ROOT, "public", "js", "picks_view.js"), "utf8");
["pkLeftsideBlock", "pkRightBlock"].forEach(fn => {
  const i = pv.indexOf(fn);
  console.log(fn + " 在 picks_view 的调用：" + (i >= 0 ? pv.slice(Math.max(0, i - 60), i + 60).replace(/\s+/g, " ") : "（没找到）"));
});
