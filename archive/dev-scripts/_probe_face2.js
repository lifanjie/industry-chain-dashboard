/* 一次性：复现 §4f 夹具，打印 pushState 的输入输出与 face 的判据（只读） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const BCLK = require(path.join(ROOT, "src", "core", "badge_clock.js"));
const Side = require(path.join(ROOT, "src", "server", "alerts_side.js"));
const SR = require(path.join(ROOT, "src", "core", "side_recent.js"));
const d = fs.mkdtempSync(path.join(os.tmpdir(), "d374p-"));
const DAY = "2026-10-08";
const codes = []; for (let i = 0; i < 12; i++) codes.push("6001" + (100 + i));
const POOL = [codes[0], codes[9], codes[10]];
fs.writeFileSync(path.join(d, "memo.json"), JSON.stringify({ accounts: { admin: { watch: { chain: POOL } } } }));
fs.writeFileSync(path.join(d, "positions.json"), JSON.stringify({ accounts: {} }));
SR.update(d, { asOf: DAY, turns: codes.map((c, i) => ({ code: c, name: "T" + c, limitHint: 10 + i })),
  rightSide: [{ code: codes[1], name: "T" + codes[1], limitHint: 20 }], rightSelect: [] });
const mine = {}; POOL.forEach(c => { mine[c] = 1; });
process.env.ALERT_SIDE_TOP = "8";
const items = Side.collect({ items: [] }, { dir: d, mine: mine }).items;
console.log("collect items=" + items.length + " · 首条键=" + Object.keys(items[0] || {}).join(","));
console.log("  首条 code=" + JSON.stringify(items[0] && items[0].code) + " · rule=" + JSON.stringify(items[0] && items[0].rule));
const good = items.map(x => Object.assign({ wh: "ok" }, x));
fs.writeFileSync(path.join(d, "alerts_log.json"), JSON.stringify({ updated: "x", items: good }));
const st = BCLK.pushState(d, new Date());
console.log("pushState: panelDate=" + JSON.stringify(st.panelDate) + " sentTotal=" + st.sentTotal + " sentForPanel=" + st.sentForPanel +
  " failedForPanel=" + st.failedForPanel + " unrecordedForPanel=" + st.unrecordedForPanel + " dayState=" + st.dayState + " afterClose=" + st.afterClose + " error=" + st.error);
console.log("side_recent 读出：" + JSON.stringify(SR.read(d).days));
/* 真跑一次工具（与测试同一条命令），拿 face 的实际读数 */
const cp = require("child_process");
const r = cp.spawnSync(process.execPath, [path.join(ROOT, "tools", "side_push_accept.js"), "--dir=" + d, "--json"],
  { cwd: ROOT, encoding: "utf8", timeout: 60000, env: Object.assign({}, process.env, { ALERT_WEBHOOK: "" }) });
console.log("工具 exit=" + r.status);
try { const j = JSON.parse(r.stdout);
  j.checks.forEach(c => console.log("  " + (c.ok ? "✓" : "✗") + " " + c.id + " ｜ " + String(c.got).slice(0, 200)));
} catch (e) { console.log("非 JSON：" + String(r.stdout).slice(0, 300) + String(r.stderr).slice(0, 200)); }
fs.rmSync(d, { recursive: true, force: true });
