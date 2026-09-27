/* 一次性：验证"更新数据"的效果 —— 快照是否刷新、是否覆盖备选池全部代码。
 * 用法：node archive/dev-scripts/_verify_snapshot.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ROOT = path.resolve(__dirname, "..", "..");

/* 备选池代码（presets.js 里 def=false） */
const t = fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8");
const sb = { console };
sb.globalThis = sb;
vm.runInNewContext(t + "\n;globalThis.__P=PRESETS;", sb);
const P = sb.__P;
const all = new Set(), alt = new Set();
Object.keys(P).forEach(k => P[k].stocks.forEach(s => { all.add(s.code); if (!s.def) alt.add(s.code); }));

const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8"));
const rows = snap.stocks || snap.data || snap;
const codes = Object.keys(rows);
const miss = [...alt].filter(c => !codes.includes(c));
const ts = snap.ts || snap.updated || snap.gen || "—";
const date = snap.date || "—";
const withPrice = codes.filter(c => rows[c] && rows[c].price != null).length;
console.log("market_latest.json：");
console.log("  ts=" + ts + "　date=" + date + "　代码 " + codes.length + " 只（有价 " + withPrice + "）");
console.log("  全池 " + all.size + " 只 → 覆盖 " + [...all].filter(c => codes.includes(c)).length);
console.log("  备选池 " + alt.size + " 只 → 覆盖 " + (alt.size - miss.length) + (miss.length ? "　缺：" + miss.slice(0, 8).join(",") : "　✓ 全中"));
const jin = rows["002081"];
console.log("  金螳螂 002081：" + (jin ? JSON.stringify({ name: jin.name, preset: jin.preset, seg: jin.seg, price: jin.price, chg: jin.chg }) : "（缺）"));
const pv = fs.existsSync(path.join(ROOT, "data", "market_prev.json"));
console.log("  market_prev.json：" + (pv ? "在，" + Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_prev.json"), "utf8"))).length + " 键" : "无"));
