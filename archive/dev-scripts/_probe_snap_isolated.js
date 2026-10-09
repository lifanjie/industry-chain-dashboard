/* 一次性：把 fetchAll 跑在**隔离的数据根**上（只读真数据、只写临时目录），量"降级补回几只"
 * 用法：node archive/dev-scripts/_probe_snap_isolated.js [股票数]
 * ⚠ 绝不碰真 data/：DSH_DATA_DIR 指向 os.tmpdir() 下的临时目录，只把 presets.js 拷进去。
 * ⚠ 2026-10-09 踩过的坑：**绝不 `process.env.DSH_DATA_DIR = tmp`** —— 同一条 shell 里后续的 `npm run check`
 *   会把变量传给子进程，套件于是去读这个临时根（实测 `test_dashboard` 报「覆盖 50/975」整门红）。
 *   ⇒ 父进程 `spawnSync` 自己（`--child`），env 只给那一个子进程。用 `--child` 走"子进程那一半"。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-snap-"));
const N = parseInt((process.argv.slice(2).find(x => /^\d+$/.test(x)) || "6"), 10);
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8") + "; this.__P = PRESETS;", sb);
const all = [];
Object.keys(sb.__P).forEach(k => (sb.__P[k].stocks || []).forEach(s => { if (all.length < N) all.push(s); }));
const slim = { chain1: { label: "临时", stocks: all.slice(0, N) } };
fs.writeFileSync(path.join(tmp, "presets.js"), "const PRESETS = " + JSON.stringify(slim) + ";\n", "utf8");

if (process.argv.indexOf("--child") < 0) {
  console.log("隔离数据根：" + tmp + " · 票数 " + all.length + "（" + all.map(s => s.code).join(",") + "）");
  const r = require("child_process").spawnSync(process.execPath, [__filename, "--child", String(N)],
    { stdio: "inherit", env: Object.assign({}, process.env, { DSH_DATA_DIR: tmp }) });
  process.exit(r.status === null ? 1 : r.status);
}
const SC = require(path.join(ROOT, "src", "server", "snapshot_core.js"));
(async () => {
  console.log("子进程 DSH_DATA_DIR = " + (process.env.DSH_DATA_DIR || "(空！)") + " · data_root.DATA = " + require(path.join(ROOT, "data_root.js")).DATA);
  const t0 = Date.now();
  const snap = await SC.fetchAll();
  console.log("fetchAll 耗时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
  console.log("count=" + snap.count + " · source=" + snap.source + " · fallbackCount=" + snap.fallbackCount +
    " · blocked=" + snap.blocked + " · dateSrc=" + snap.dateSrc);
  console.log("fail=" + (snap.failed || []).length + " · diag.ok=" + (snap.diag && snap.diag.ok) +
    " · 上游请求数=" + snap.upstreamCalls);
  if (snap.diag && snap.diag.lastErrors) snap.diag.lastErrors.slice(0, 4).forEach(x => console.log("   err: " + x));
  console.log("有行的票：" + Object.keys(snap.stocks || {}).length + " 只 · 每行 src = " +
    JSON.stringify((Object.keys(snap.stocks || {}).map(c => snap.stocks[c].src)).reduce((a, s) => (a[s] = (a[s] || 0) + 1, a), {})));
})();
