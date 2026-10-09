/* 一次性：核对 sw.js 版本与三个改动文件的行数预算（只读） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const sw = fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
console.log("sw.js CACHE = " + (/const CACHE = "([^"]+)"/.exec(sw) || [])[1]);
const base = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "lint_baseline.json"), "utf8")).sizes;
["public/js/picks_side_view.js", "src/core/leftside_core.js", "public/sw.js"].forEach(f => {
  const n = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n").length;
  const b = base[f];
  console.log(f.padEnd(34) + " now " + n + " · base " + (b == null ? "(新)" : b) + " · over " + (b == null ? "?" : (n - b)) +
    (b != null && n - b > 5 ? "  **超容差**" : ""));
});
