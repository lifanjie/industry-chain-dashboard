/* 一次性：看某存档日的代码形状与"缺流"那批的市场分布（只读） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const d = path.join(ROOT, "data", "history");
const j = JSON.parse(fs.readFileSync(path.join(d, "20261009.json"), "utf8"));
const codes = Object.keys(j.stocks || {});
console.log("代码样本（前 6）：" + JSON.stringify(codes.slice(0, 6)) + " · 长度集合 " + JSON.stringify([...new Set(codes.map(c => c.length))]));
const pre = {};
codes.forEach(c => { const p = c.slice(0, 3); pre[p] = (pre[p] || 0) + 1; });
const bjish = codes.filter(c => /^(920|8\d{5}|4\d{5})/.test(c));
console.log("按前 3 位分组（前 12）：" + Object.keys(pre).sort((a, b) => pre[b] - pre[a]).slice(0, 12).map(k => k + ":" + pre[k]).join(" "));
console.log("像北证的键 " + bjish.length + " 只：" + bjish.slice(0, 10).join(" "));
const miss = codes.filter(c => j.stocks[c].mainFlow == null);
console.log("缺流 " + miss.length + " 只 · 其中有前缀的：" + miss.filter(c => /[^0-9]/.test(c)).slice(0, 6).join(" ") + " · 6 开头 " + miss.filter(c => c[0] === "6").length +
  " · 0/3 开头 " + miss.filter(c => /^[03]/.test(c)).length + " · 9/8/4 开头 " + miss.filter(c => /^[984]/.test(c)).length);
/* 逐只打印 28 只 */
console.log("逐只：" + miss.map(c => c + "(" + (j.stocks[c].name || "") + ")").join(" "));
