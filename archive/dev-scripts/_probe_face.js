/* 一次性：复现 test_alerts_side §4f 的"好日子"，打印 face 那格的警告文本（只读） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const BCLK = require(path.join(ROOT, "src", "core", "badge_clock.js"));
const d374 = fs.mkdtempSync(path.join(os.tmpdir(), "d374probe-"));
const TOOL = path.join(ROOT, "tools", "side_push_accept.js");
/* 直接用真实数据根跑一次验收工具的 --json，看 face 说什么（真实根最有信息量） */
const r = cp.spawnSync(process.execPath, [TOOL, "--json"], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
console.log("真实根 --json exit=" + r.status);
try {
  const j = JSON.parse(r.stdout);
  (j.rows || []).forEach(x => console.log("  " + (x.ok ? "✓" : "✗") + " " + x.id + " ｜ 想要：" + x.want + " ｜ 实得：" + String(x.got).slice(0, 220)));
} catch (e) { console.log("非 JSON：" + String(r.stdout).slice(0, 300) + String(r.stderr).slice(0, 200)); }
fs.rmSync(d374, { recursive: true, force: true });
