/* 一次性：一个进程内完成"破坏 → 复算守卫正则 → 还原"，杜绝跨命令的状态错位 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const F = path.join(ROOT, "src", "server", "history_backfill.js");
const GOOD = "flow = await fetchFlowRows(code);";
const BAD = "flow = await fetchFlowRowsSina(code);";
const guard = hb => {
  const codeOnly = hb.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const body = codeOnly.slice(codeOnly.indexOf("async function runFlowGap"));
  const worker = body.slice(0, body.indexOf("await Promise.all"));
  return { ok: /await\s+fetchFlowRows\(code\)/.test(worker) && !/await\s+fetchFlowRowsSina\(code\)/.test(worker),
    hit: /await\s+fetchFlowRows\(code\)/.test(worker), hitSina: /await\s+fetchFlowRowsSina\(code\)/.test(worker), len: worker.length };
};
const orig = fs.readFileSync(F, "utf8");
console.log("原始状态：含修复行？ " + (orig.indexOf(GOOD) >= 0) + " · 含旧写法？ " + (orig.indexOf(BAD) >= 0) + " · 守卫=" + JSON.stringify(guard(orig)));
const broken = orig.split(GOOD).join(BAD);
console.log("破坏后（内存里替换 " + (orig.split(GOOD).length - 1) + " 处）");
fs.writeFileSync(F, broken, "utf8");
const onDisk = fs.readFileSync(F, "utf8");
console.log("  落盘复核：含旧写法？ " + (onDisk.indexOf(BAD) >= 0) + " · 守卫=" + JSON.stringify(guard(onDisk)));
fs.writeFileSync(F, orig, "utf8");
console.log("还原后：含修复行？ " + (fs.readFileSync(F, "utf8").indexOf(GOOD) >= 0) + " · 守卫=" + JSON.stringify(guard(fs.readFileSync(F, "utf8"))));
