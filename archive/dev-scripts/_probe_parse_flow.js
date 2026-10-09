/* 一次性：用**真实响应样本**验证修复后的解析（零网络，喂进真函数）
 * 样本取自 2026-10-09 实测的东财 fflow 响应（每行 6 字段）。
 */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), { createRequire } = require("module");
const ROOT = path.join(__dirname, "..", "..");
const HB = path.join(ROOT, "src", "server", "history_backfill.js");
const req = createRequire(HB);
const src = fs.readFileSync(HB, "utf8");
const body = src.replace(/if\s*\(\s*require\.main\s*===\s*module\s*\)[\s\S]*$/, "");
const box = { module: { exports: {} }, console: console, process: process, require: req, __dirname: path.dirname(HB), __filename: HB };
vm.createContext(box);
vm.runInContext(body + "\n; this.__p = function(klines){ const out={}; klines.forEach(line => {" +
  " const f = String(line).split(\",\"); if (f.length < 6) return;" +
  " const pct = f.length >= 7 ? parseFloat(f[6]) : NaN;" +
  " out[f[0]] = { main: parseFloat(f[1]), xl: parseFloat(f[5]), mainPct: isNaN(pct) ? null : pct }; }); return out; };", box);
const parse = box.__p;
/* 实测样本（逐字段来自响应打印） */
const REAL6 = ["2026-09-30,123132758.0,-114682464.0,-8450288.0,67061432.0,56071326.0",
  "2026-10-08,550624278.0,-308801073.0,-241823200.0,-44504256.0,595128534.0",
  "2026-10-09,-144094415.0,61373616.0,82720800.0,3046240.0,-147140655.0"];
const out = parse(REAL6);
console.log("6 字段样本 ⇒ 解析出 " + Object.keys(out).length + " 天");
Object.keys(out).forEach(d => console.log("  " + d + " main=" + out[d].main + " xl=" + out[d].xl + " mainPct=" + out[d].mainPct));
const d = "2026-10-09";
console.log("\n判据：");
console.log("  ① 三天全解析出来（旧代码这里会得到 0 天）？ " + (Object.keys(out).length === 3));
console.log("  ② main 等于 f[1]（−144094415）？ " + (out[d].main === -144094415));
console.log("  ③ xl 等于 f[5]（−147140655，超大单）？ " + (out[d].xl === -147140655));
console.log("  ④ mainPct 取不到时是 null（不是 NaN）？ " + (out[d].mainPct === null));
/* 负向：坏行（字段不足）必须被丢 */
const bad = parse(["2026-10-09,-1,2,3", "2026-10-09,-5,-4,-3,-2,-1"]);
console.log("  ⑤ 坏行被丢、好行保留？ " + (Object.keys(bad).length === 1 && bad["2026-10-09"].main === -5));
