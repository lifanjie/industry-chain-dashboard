/* 一次性：查 data/presets.js 里 monitor 链的现状（只读） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const t = fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8");
console.log("文件大小 " + t.length);
console.log("`const monitor = {` 的下标 = " + t.indexOf("const monitor = {"));
console.log("`monitor` 出现次数 = " + (t.match(/monitor/g) || []).length);
console.log("`龙虎榜` 出现次数 = " + (t.match(/龙虎榜/g) || []).length);
const i = t.indexOf("const monitor");
if (i >= 0) console.log("上下文：" + JSON.stringify(t.slice(Math.max(0, i - 100), i + 160)));
const j = t.search(/^const /m);
console.log("第一个行首 `const ` 的下标 = " + j + " ⇒ " + JSON.stringify(t.slice(j, j + 40)));
