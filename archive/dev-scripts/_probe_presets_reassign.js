/* 一次性：查 presets.js 里 PRESETS 是否被二次赋值/删除（只读） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const file = process.argv[2] || path.join(ROOT, "data", "presets.js");
const t = fs.readFileSync(file, "utf8");
console.log("文件 " + file + " · 大小 " + t.length);
console.log("`PRESETS` 出现次数 = " + (t.match(/PRESETS/g) || []).length);
(t.match(/^[^\n]*PRESETS[^\n]*$/gm) || []).slice(0, 12).forEach((l, i) => console.log("  " + (i + 1) + ": " + l.trim().slice(0, 110)));
const sb = {}; vm.createContext(sb);
vm.runInContext(t + "\n; this.__P = PRESETS; this.__K = Object.keys(PRESETS);", sb);
console.log("解析后链数 = " + sb.__K.length + " · monitor 在？ " + (sb.__K.indexOf("monitor") >= 0));
console.log("链键：" + sb.__K.join(", "));
