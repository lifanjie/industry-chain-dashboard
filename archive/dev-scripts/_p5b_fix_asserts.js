#!/usr/bin/env node
/* tools/dev/_p5b_fix_asserts.js — P5 收尾：把"按裸名查清单/文件"的断言改成容许 src/ 前缀（一次性） */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;
const PLAN = [
  ["test/test_picks.js", [
    ['pack.indexOf(\'"cross_archive.js"\') >= 0', 'pack.indexOf(\'"src/fetch/cross_archive.js"\') >= 0'],
    ['pack.indexOf(\'"news_archive.js"\') >= 0', 'pack.indexOf(\'"src/fetch/news_archive.js"\') >= 0'],
    ['pack.indexOf(\'"news_scan.js"\') >= 0', 'pack.indexOf(\'"src/fetch/news_scan.js"\') >= 0']
  ]]
];
let n = 0;
PLAN.forEach(([rel, subs]) => {
  const p = path.join(ROOT, rel);
  let t = fs.readFileSync(p, "utf8");
  subs.forEach(([a, b]) => { const c = t.split(a).length - 1; if (c) { t = t.split(a).join(b); n += c; console.log("  · " + rel + "：" + c + " 处"); } });
  if (APPLY) fs.writeFileSync(p, t, "utf8");
});
console.log("=== 断言前缀修正：" + n + " 处" + (APPLY ? "（已写回）" : "（试运行）"));
