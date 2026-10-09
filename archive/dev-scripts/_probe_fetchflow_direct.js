/* 一次性：直接调 history_backfill 内部的取流函数，看每只拿到哪个源、有没有当日值（只读，不改存档） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const j = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "history", "20261009.json"), "utf8"));
const gap = Object.keys(j.stocks).filter(c => j.stocks[c].mainFlow == null).slice(0, 12);
/* 内部函数没导出 ⇒ 用 vm 把模块跑起来只取那两个函数（不执行 CLI 分支） */
const src = fs.readFileSync(path.join(ROOT, "src", "server", "history_backfill.js"), "utf8");
const vm = require("vm");
const { createRequire } = require("module");
const HB = path.join(ROOT, "src", "server", "history_backfill.js");
const req = createRequire(HB);   /* ⚠ 必须按**真文件位置**解析它的相对 require（模块体跑在别处会 MODULE_NOT_FOUND） */
const box = { module: { exports: {} }, console: console, process: process, require: req, __dirname: path.dirname(HB), __filename: HB };
box.exports = box.module.exports;
vm.createContext(box);
/* 只跑到 "if (require.main === module)" 之前：把 main 分支替换成空，保留全部函数定义 */
const body = src.replace(/if\s*\(\s*require\.main\s*===\s*module\s*\)[\s\S]*$/, "");
try { vm.runInContext(body + "\n; this.__f = { fetchFlowRows, fetchFlowRowsSina };", box, { filename: "hb_probe.js" }); }
catch (e) { console.log("装载失败：" + e.message); process.exit(1); }
const { fetchFlowRows, fetchFlowRowsSina } = box.__f;
(async () => {
  let em = 0, sina = 0, none = 0;
  for (const c of gap) {
    let a = null, b = null;
    try { a = await fetchFlowRows(c); } catch (e) { /* 抓不到 */ }
    const aHas = !!(a && a["2026-10-09"]);
    try { b = await fetchFlowRowsSina(c); } catch (e) { /* 抓不到 */ }
    const bHas = !!(b && b["2026-10-09"]);
    if (aHas) { if ((a.__src || "") === "eastmoney") em++; else sina++; } else none++;
    console.log(c + " ⇒ fetchFlowRows(东财优先): src=" + ((a && a.__src) || "无") + " 当日=" + (aHas ? "有" : "无") +
      " · Sina: 当日=" + (bHas ? "有" : "无"));
  }
  console.log("\n小结（" + gap.length + " 只）：fetchFlowRows 拿到当日 = " + (em + sina) + "（东财 " + em + " / 新浪 " + sina + "）· 全无 " + none);
})();
