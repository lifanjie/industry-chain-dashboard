/* 一次性：picks_data.js 的分块体积 + 找重复字符串（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const f = path.join(ROOT, "data", "picks_data.js");
const txt = fs.readFileSync(f, "utf8");
console.log("文件 " + txt.length + " B · 预算 " + (224 * 1024) + " B · 超 " + (txt.length - 224 * 1024) + " B");
const sb = {}; vm.createContext(sb);
vm.runInContext(txt + "; this.P = PICKS;", sb);
const P = sb.P;
const top = Object.keys(P);
const sizes = top.map(k => [k, JSON.stringify(P[k] || null).length]).sort((a, b) => b[1] - a[1]);
console.log("\n顶层键体积（前 14）：");
sizes.slice(0, 14).forEach(([k, n]) => console.log("  " + k.padEnd(18) + String(n).padStart(9) + " B"));
console.log("合计 " + sizes.reduce((s, x) => s + x[1], 0) + " B");
/* 找"多次重复的大字符串"（真正的冗余候选） */
const m = {};
const s = JSON.stringify(P);
const re = /"[^"]{80,}"/g; let x;
while ((x = re.exec(s))) { const k = x[0]; m[k] = (m[k] || 0) + 1; }
const dups = Object.keys(m).filter(k => m[k] > 1).sort((a, b) => (m[b] * b.length) - (m[a] * a.length)).slice(0, 6);
console.log("\n重复的长字符串（>80 字符，出现 >1 次）—— 浪费 = 长度×次数：");
if (!dups.length) console.log("  （没有）");
dups.forEach(k => console.log("  ×" + m[k] + " · 单条 " + k.length + " B · 共浪费约 " + (k.length * (m[k] - 1)) + " B · " + k.slice(0, 70).replace(/\n/g, " ")));
