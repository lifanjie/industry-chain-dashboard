/* 一次性：腾讯降级抓到的行，字段齐不齐（只读） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const j = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8"));
const codes = Object.keys(j.stocks || {});
const by = {};
codes.forEach(c => { const s = j.stocks[c].src || "?"; (by[s] = by[s] || []).push(c); });
console.log("按 src 分组：" + Object.keys(by).map(k => k + "=" + by[k].length).join(" · "));
["tencent", "eastmoney", "sina"].forEach(src => {
  const arr = by[src] || [];
  if (!arr.length) return;
  const fx = ["amountYi", "price", "chg", "turnover", "mainFlow", "totalMvYi", "volRatio"];
  const miss = {};
  fx.forEach(k => { const n = arr.filter(c => { const v = j.stocks[c][k]; return v === undefined || v === null; }).length; if (n) miss[k] = n; });
  console.log("  " + src.padEnd(10) + " " + arr.length + " 只 · 缺字段：" + (Object.keys(miss).length ? JSON.stringify(miss) : "（全齐）"));
  console.log("    样例：" + JSON.stringify(j.stocks[arr[0]]).slice(0, 260));
});
/* 新抓的腾讯行（非 stale）有多少 */
const fresh = codes.filter(c => j.stocks[c].src === "tencent" && !j.stocks[c].stale);
console.log("\n腾讯来源里**新抓的**（非 stale）" + fresh.length + " 只 · 其中 amountYi 缺 " + fresh.filter(c => j.stocks[c].amountYi == null).length);
const st = codes.filter(c => j.stocks[c].stale);
console.log("stale 占位 " + st.length + " 只 · 其中 amountYi 缺 " + st.filter(c => j.stocks[c].amountYi == null).length);
