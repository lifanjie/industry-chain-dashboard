/* 一次性：在"破坏态"下复算守卫的两道正则，看它们到底命中什么（只读源码文本） */
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const F = path.join(ROOT, "src", "server", "history_backfill.js");
const hb = fs.readFileSync(F, "utf8");
const codeOnly = hb.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const body = codeOnly.slice(codeOnly.indexOf("async function runFlowGap"));
const worker = body.slice(0, body.indexOf("await Promise.all"));
console.log("worker 长度 " + worker.length);
console.log("含 `await fetchFlowRows(code)` ？ " + /await\s+fetchFlowRows\(code\)/.test(worker));
console.log("含 `await fetchFlowRowsSina(code)` ？ " + /await\s+fetchFlowRowsSina\(code\)/.test(worker));
console.log("codeOnly 里还含 `fetchFlowRows(code)`？ " + /fetchFlowRows\(code\)/.test(codeOnly));
const idx = worker.indexOf("fetchFlowRows");
console.log("worker 里第一处 fetchFlowRows 的上下文：");
console.log(worker.slice(Math.max(0, idx - 120), idx + 160).split("\n").map(l => "  " + l).join("\n"));
