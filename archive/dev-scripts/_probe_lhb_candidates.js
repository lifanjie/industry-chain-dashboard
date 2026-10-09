/* 一次性：把「今天龙虎榜（机构榜）」与池子/涨停对拍，并量补池口径（只读）
 * 用法：node archive/dev-scripts/_probe_lhb_candidates.js
 */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8"));
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8") + "; this.__P=PRESETS;", sb);
const pool = {}; Object.keys(sb.__P).forEach(k => (sb.__P[k].stocks || []).forEach(s => { (pool[s.code] = pool[s.code] || []).push(k + "/" + (s.seg || "")); }));
/* 机构榜（2026-10-09 实测，来自 MCP ashare_lhb：code|name|instBuyAmt|netBuyAmt|netBuyRate） */
const LHB = [
  ["sz300684", "中石科技", 332009150, 115933558, 17.08], ["sz002614", "奥佳华", 98499222, 109395002, 21.88],
  ["sz301697", "贝特利", 68210523, 23767490, 46.23], ["sz002580", "圣阳股份", 54911619, 21702289, 26.89],
  ["sz002188", "中天服务", 53020474, 24417247, 30.32], ["sz002285", "世联行", 52084944, 20146514, 17.9],
  ["sz301699", "洛轴股份", 48858397, 95939715, 39], ["sz002565", "顺灏股份", 47666167, 65051191, 16.09],
  ["sz002384", "东山精密", 43982803, 590062611, 3.9], ["sz000678", "襄阳轴承", 43368956, 88410420, 28.23],
  ["sz002805", "丰元股份", 35442891, 22143002, 8.81], ["sz301190", "善水科技", 30497606, 104833686, 19.25],
  ["sz000850", "华茂股份", 18139809, 9596746, 8.96], ["sz300530", "领湃科技", 14646129, 2948842, 10.31],
  ["sz301686", "中塑股份", 13563596, 1227807, 35.06], ["sz002882", "金龙羽", 9528712, 44350817, 14.08],
  ["sz002316", "亚联发展", 6541882, 8662241, 37.2], ["sz300619", "金银河", 4853639, 2309239, 13.31],
  ["sz300804", "广康生化", 4683165, 17881296, 18.6], ["sz300522", "世名科技", 3976422, 21490996, 9.9],
  ["sz002702", "海欣食品", -3750626, 68036205, 14.39], ["sz002962", "五方光电", -4583592, 93942940, 29.24],
  ["sz002074", "国轩高科", -4919976, 89600851, 6.87], ["sh688196", "卓越新能", -8122961, 15632774, 5.03],
  ["sz301689", "电科思仪", -9937406, 188609805, 34.1], ["sz000513", "丽珠集团", -10315875, 124384900, 6.15],
  ["sh600663", "陆家嘴", -11259135, 41551251, 1], ["sz002490", "山东墨龙", -12423740, 15875426, 12.5],
  ["sh600363", "ST联光", -28592465, 28592465, 15.64], ["sz002881", "美格智能", -30463845, 52552142, 5.49],
  ["sh688578", "艾力斯", -40837441, 52049504, 1.47], ["sz000710", "贝瑞基因", -47877009, 109254923, 26.12],
  ["sh600699", "均胜电子", -52567024, 52567024, 6.13], ["sh600330", "天通股份", -278593798, 321001633, 8.13],
  ["sh688313", "仕佳光子", -334476395, 582376649, 8.1], ["sh688048", "长光华芯", -376867850, 376867850, 7.14],
  ["sh688498", "源杰科技", -1435690238, 1435690238, 4.48]
];
const seen = {};
const rows = LHB.map(([mk, name, instBuy, netBuy, rate]) => {
  const code = mk.slice(2);
  if (seen[code]) return null; seen[code] = 1;
  const s = snap.stocks[code] || {};
  const inPool = !!pool[code];
  const st = /^\*?ST|退/.test(name);
  return { code, name, mk, inPool, st, chg: s.chg, price: s.price, amount: s.amount, mcap: s.fcap, instBuy, netBuy, rate, seg: (pool[code] || []).join(",") };
}).filter(Boolean);
console.log("机构榜去重后 " + rows.length + " 只 · 池内 " + rows.filter(r => r.inPool).length + " · **池外 " + rows.filter(r => !r.inPool).length + "**");
console.log("\n=== 池外的（按机构净买降序）===");
rows.filter(r => !r.inPool).sort((a, b) => b.netBuy - a.netBuy).forEach(r =>
  console.log("  " + r.mk + " " + String(r.name).padEnd(8) + " 净买 " + (r.netBuy / 1e8).toFixed(2) + "亿" +
    " · 涨幅 " + String(r.chg == null ? "?" : r.chg + "%").padEnd(8) + " · 流通 " + (r.mcap ? (r.mcap / 1e8).toFixed(0) + "亿" : "?") +
    (r.st ? " · **ST/退 ⇒ 剔**" : "")));
console.log("\n=== 池内的（这些只更新数据，不加池）===");
rows.filter(r => r.inPool).forEach(r => console.log("  " + r.mk + " " + String(r.name).padEnd(8) + " 已属 " + r.seg));
