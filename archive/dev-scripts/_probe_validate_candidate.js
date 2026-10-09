/* 一次性：在被拒候选上手工跑真 loader —— 定位"loader 没读到新代码"到底是谁的锅
 * 用法：node archive/dev-scripts/_probe_validate_candidate.js
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const cand = path.join(os.tmpdir(), "dsh-poolmon-reject.js");
if (!fs.existsSync(cand)) { console.log("没有候选文件（工具没写下被拒的候选）⇒ 先跑一次 tools/pool_monitor.js --apply"); process.exit(1); }
const td = fs.mkdtempSync(path.join(os.tmpdir(), "man-"));
fs.copyFileSync(cand, path.join(td, "presets.js"));
const code = [
  "process.env.DSH_DATA_DIR = " + JSON.stringify(td) + ";",
  "const c = require(" + JSON.stringify(path.join(ROOT, "src", "server", "snapshot_core.js")) + ").loadCodes();",
  "console.log(JSON.stringify({ n: c.length, has546: c.some(x => x.code === '000546'), has058: c.some(x => x.code === '002058'), first: c.slice(0, 3).map(x => x.code) }));"
].join("");
const r = cp.spawnSync(process.execPath, ["-e", code], { encoding: "utf8", timeout: 60000 });
console.log("exit = " + r.status);
console.log("stdout = " + String(r.stdout).trim());
if (r.status !== 0) console.log("stderr 头 = " + String(r.stderr).trim().split("\n").filter(Boolean).slice(0, 3).join(" | "));
console.log("（若 has546=true ⇒ loader 没问题，是我闸门的判据写错了）");
fs.rmSync(td, { recursive: true, force: true });
