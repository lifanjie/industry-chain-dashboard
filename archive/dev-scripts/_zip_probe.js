/* _zip_probe.js — 临时探针：读 dist/dashboard-deploy.zip 内若干文件，确认本轮改动真的进包。
 * 用法：node archive/dev-scripts/_zip_probe.js [zip路径] */
"use strict";
const fs = require("fs"), zlib = require("zlib");
const p = process.argv[2] || "dist/dashboard-deploy.zip";
const buf = fs.readFileSync(p);

function entries() {
  let i = buf.length - 22;
  while (i >= 0 && buf.readUInt32LE(i) !== 0x06054b50) i--;
  const n = buf.readUInt16LE(i + 10);
  let pos = buf.readUInt32LE(i + 16);
  const out = [];
  for (let k = 0; k < n; k++) {
    const method = buf.readUInt16LE(pos + 10), csize = buf.readUInt32LE(pos + 20);
    const nl = buf.readUInt16LE(pos + 28), el = buf.readUInt16LE(pos + 30), cl = buf.readUInt16LE(pos + 32);
    const name = buf.slice(pos + 46, pos + 46 + nl).toString("utf8");
    const lho = buf.readUInt32LE(pos + 42);
    out.push({ name, method, csize, lho });
    pos += 46 + nl + el + cl;
  }
  return out;
}
function read(want) {
  for (const e of entries()) {
    if (e.name !== want) continue;
    const lnl = buf.readUInt16LE(e.lho + 26), lel = buf.readUInt16LE(e.lho + 28);
    const start = e.lho + 30 + lnl + lel;
    const data = buf.slice(start, start + e.csize);
    return (e.method === 0 ? data : zlib.inflateRawSync(data));
  }
  return null;
}
const list = entries();
console.log("包内文件数:", list.length);
console.log("关键文件在包内:", ["public/sw.js", "public/js/picks_view.js", "src/core/picks_gates.js",
  "src/core/picks_track.js", "src/core/picks_engine.js", "src/core/picks_cfg.js",
  "src/core/picks_ledger.js", "data/picks_data.js", "tools/pack_deploy.js", "docs/deploy.md"]
  .map(f => f + (list.some(e => e.name === f) ? "✓" : "✗")).join(" "));
console.log();
const sw = read("public/sw.js").toString("utf8");
const m = sw.match(/const CACHE = "([^"]+)"/);
console.log("包内 sw.js 的 CACHE:", m ? m[1] : "(未匹配到)");
const pd = read("data/picks_data.js").toString("utf8");
console.log("包内 picks_data.js:", "entryRisk=" + pd.includes("entryRisk"), "pmom=" + pd.includes("pmom"),
  "L36=" + pd.includes("L36"));
const pt = read("src/core/picks_track.js").toString("utf8");
console.log("包内 picks_track.js:", "enrichRisk=" + pt.includes("function enrichRisk"));
const pv = read("public/js/picks_view.js").toString("utf8");
console.log("包内 picks_view.js:", "pkEntryRisk=" + pv.includes("pkEntryRisk"));
const pg = read("src/core/picks_gates.js").toString("utf8");
console.log("包内 picks_gates.js:", "entryRiskOf=" + pg.includes("function entryRiskOf"));
