/* 一次性：核"当天存档会不会被后续快照覆盖"（只读观察，不改数据）
 * 判据：记录 (mtime, mtime2) 与行数/缺口 在两个时刻是否变化。
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const H = path.join(ROOT, "data", "history", "20261009.json");
const M = path.join(ROOT, "data", "market_latest.json");
const snap = () => {
  const j = JSON.parse(fs.readFileSync(H, "utf8"));
  const codes = Object.keys(j.stocks || {});
  const m = JSON.parse(fs.readFileSync(M, "utf8"));
  return { hMtime: fs.statSync(H).mtime.toISOString().slice(11, 19), mMtime: fs.statSync(M).mtime.toISOString().slice(11, 19),
    ts: j.ts, miss: codes.filter(c => j.stocks[c].mainFlow == null).length, rows: codes.length,
    backfill: j._backfill ? "有" : "无", mTs: m.ts };
};
const a = snap();
console.log("T0 " + new Date().toTimeString().slice(0, 8) + "：" + JSON.stringify(a));
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  for (let i = 1; i <= 3; i++) {
    await wait(180000);
    const b = snap();
    const changed = JSON.stringify(b) !== JSON.stringify(a);
    console.log("T" + i + " " + new Date().toTimeString().slice(0, 8) + "：" + JSON.stringify(b) + (changed ? "  ← **变了**" : "  （未变）"));
  }
  console.log("\n结论口径：若 mtime 每 ~5 分钟前进 ⇒ 当天存档是**滚动覆盖**的（补写只在当天最后一次写入后才有意义）");
})();
