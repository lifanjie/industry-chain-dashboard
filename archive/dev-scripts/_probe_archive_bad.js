/* 一次性：复刻 snapshot_health ⑥ 的判据，点名到底哪几天"覆盖不足"、为什么（只读）
 * 用法：node archive/dev-scripts/_probe_archive_bad.js
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const dir = path.join(ROOT, "data", "history");
const files = fs.readdirSync(dir).filter(f => /^\d{8}\.json$/.test(f)).sort();
const all = files.map(f => {
  const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  return { f: f, nonTrade: j.nonTrade === true, partial: j.partial === true, partialReason: j.partialReason || null,
    count: j.count, pool: j.pool, rows: Object.keys(j.stocks || {}).length, date: j.date };
});
const trade = all.filter(x => !x.nonTrade);
const bad = trade.filter(x => x.partial || (typeof x.pool === "number" && typeof x.count === "number" && x.count < x.pool * 0.95));
console.log("存档 " + all.length + " 天 · 交易日 " + trade.length + " · 非交易日 " + (all.length - trade.length));
console.log("按 snapshot_health ⑥ 判据『覆盖不足』的：" + bad.length);
bad.forEach(x => console.log("  " + x.f + " partial=" + x.partial + " count=" + x.count + " pool=" + x.pool + " 行=" + x.rows +
  " date=" + x.date + (x.partialReason ? " 理由=" + String(x.partialReason).slice(0, 60) : "")));
