/* 一次性：把 fetchAll 跑在**隔离的数据根**上（只读真数据、只写临时目录），复现"腾讯降级补回 0 只"
 * 用法：node archive/dev-scripts/_probe_snap_isolated.js [股票数]
 * ⚠ 绝不碰真 data/：DSH_DATA_DIR 指向 os.tmpdir() 下的临时目录，只把 presets.js 拷进去。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-snap-"));
const real = path.join(ROOT, "data", "presets.js");
const src = fs.readFileSync(real, "utf8");
/* 造一份只有 N 只票的 presets（仍是合法 PRESETS 形状） */
const sb = {}; const vm = require("vm"); vm.createContext(sb);
vm.runInContext(src + "; this.__P = PRESETS;", sb);
const N = parseInt(process.argv[2] || "6", 10);
const all = [];
Object.keys(sb.__P).forEach(k => (sb.__P[k].stocks || []).forEach(s => { if (all.length < N) all.push(s); }));
const slim = { chain1: { label: "临时", stocks: all.slice(0, N) } };
fs.writeFileSync(path.join(tmp, "presets.js"), "const PRESETS = " + JSON.stringify(slim) + ";\n", "utf8");
console.log("隔离数据根：" + tmp + " · 票数 " + slim.chain1.stocks.length + "（" + slim.chain1.stocks.map(s => s.code).join(",") + "）");
process.env.DSH_DATA_DIR = tmp;
const SC = require(path.join(ROOT, "src", "server", "snapshot_core.js"));
(async () => {
  const t0 = Date.now();
  const snap = await SC.fetchAll();
  console.log("fetchAll 耗时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
  console.log("count=" + snap.count + " · source=" + snap.source + " · fallbackCount=" + snap.fallbackCount +
    " · blocked=" + snap.blocked + " · dateSrc=" + snap.dateSrc);
  console.log("fail=" + (snap.failed || []).length + " · diag.ok=" + (snap.diag && snap.diag.ok) +
    " · 上游请求数=" + snap.upstreamCalls);
  if (snap.diag && snap.diag.lastErrors) snap.diag.lastErrors.slice(0, 6).forEach(x => console.log("   err: " + x));
  console.log("有行的票：" + Object.keys(snap.stocks || {}).length + " 只" +
    (Object.keys(snap.stocks || {}).length ? "（例 " + JSON.stringify(snap.stocks[Object.keys(snap.stocks)[0]]).slice(0, 150) + "）" : ""));
})();
