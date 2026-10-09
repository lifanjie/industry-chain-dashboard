/* 一次性：验证"用真 loader 校验候选 presets"这条路是否可行（只读，写临时目录）
 * 用法：node archive/dev-scripts/_probe_loader_harness.js
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const td = fs.mkdtempSync(path.join(os.tmpdir(), "chk-"));
const mini = 'const PRESETS = { a: { label: "x", segOrder: ["s"], stocks: [{ name: "测试", code: "000001", seg: "s", note: "n", def: true }] } };\n';
fs.writeFileSync(path.join(td, "presets.js"), mini, "utf8");
const code = "process.env.DSH_DATA_DIR = " + JSON.stringify(td) + ";" +
  "const SC = require(" + JSON.stringify(path.join(ROOT, "src", "server", "snapshot_core.js")) + ");" +
  "const c = SC.loadCodes(); console.log(JSON.stringify(c));";
const r = cp.spawnSync(process.execPath, ["-e", code], { encoding: "utf8", timeout: 60000 });
console.log("exit = " + r.status);
console.log("stdout = " + String(r.stdout).slice(0, 300));
console.log("stderr 头 = " + String(r.stderr).trim().split("\n").filter(Boolean).slice(0, 3).join(" | "));
/* 直接看 data_root 认哪个根 */
const code2 = "process.env.DSH_DATA_DIR = " + JSON.stringify(td) + ";console.log(require(" + JSON.stringify(path.join(ROOT, "data_root.js")) + ").DATA);";
const r2 = cp.spawnSync(process.execPath, ["-e", code2], { encoding: "utf8", timeout: 30000 });
console.log("data_root.DATA（子进程）= " + String(r2.stdout).trim());
fs.rmSync(td, { recursive: true, force: true });
