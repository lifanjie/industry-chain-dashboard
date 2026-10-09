/* 一次性：查 §⑩ 第二条为什么没命中（只读） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const mob = fs.readFileSync(path.join(ROOT, "public", "js", "mobile_app.js"), "utf8");
const NEED1 = 'const marketOf = code => code.startsWith("6") ? "1." : "0.";';
console.log("字符串命中 marketOf 行？ " + (mob.indexOf(NEED1) >= 0));
console.log("含 kline/get?secid= ？ " + (mob.indexOf("kline/get?secid=") >= 0));
const re = /const marketOf = code => code\.startsWith\("6"\) \? "1\." : "0\.";/;
console.log("正则命中？ " + re.test(mob));
console.log("marketOf 次数 " + (mob.match(/marketOf/g) || []).length + " · kline/get 次数 " + (mob.match(/kline\/get/g) || []).length);
const i = mob.indexOf("const marketOf");
console.log("该行原文：" + JSON.stringify(mob.slice(i, i + 70)));
