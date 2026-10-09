/* 一次性：查套件里那段切片到底切到了什么（行号 + 命中） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const hb = fs.readFileSync(path.join(ROOT, "src", "server", "history_backfill.js"), "utf8");
const codeOnly = hb.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const L = codeOnly.split("\n");
L.forEach((l, i) => { if (/runFlowGap|Promise\.all|fetchFlowRows\(code\)|fetchFlowRowsSina\(code\)/.test(l)) console.log((i + 1) + ": " + l.trim().slice(0, 100)); });
const a = codeOnly.indexOf("async function runFlowGap");
const b = codeOnly.indexOf("await Promise.all");
console.log("\nrunFlowGap 下标 " + a + " · 首个 await Promise.all 下标 " + b + (b < a ? " ⇒ **它在 runFlowGap 之前**（切片会切出空串）" : ""));
const worker = codeOnly.slice(a).slice(0, codeOnly.slice(a).indexOf("await Promise.all"));
console.log("切片长度 " + worker.length + " · 命中 fetchFlowRows(code)=" + /await\s+fetchFlowRows\(code\)/.test(worker) + " · 命中 Sina=" + /await\s+fetchFlowRowsSina\(code\)/.test(worker));
console.log("切片里所有 fetchFlow* 行：");
worker.split("\n").forEach((l, i) => { if (/fetchFlow/.test(l)) console.log("  " + l.trim().slice(0, 100)); });
