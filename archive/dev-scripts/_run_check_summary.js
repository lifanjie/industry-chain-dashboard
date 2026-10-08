/* 一次性：把 check 的全部套件跑一遍并**只打印汇总**（不作门禁，只为拿到一张"哪些绿/哪些红"的表）
 * 用法：node archive/dev-scripts/_run_check_summary.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..", "..");
const pkg = require(path.join(ROOT, "package.json"));
const cmds = pkg.scripts.check.split("&&").map(s => s.trim());
const rows = [];
for (const c of cmds) {
  const t0 = Date.now();
  let out = "", code = 0;
  try { out = execFileSync(c, { cwd: ROOT, shell: true, encoding: "utf8", maxBuffer: 1 << 28 }); }
  catch (e) { code = e.status == null ? -1 : e.status; out = (e.stdout || "") + (e.stderr || ""); }
  const last = out.trim().split("\n").filter(Boolean).pop() || "";
  const n = (out.match(/[✓✗][^\n]*?(\d+)\s*项/g) || []).pop() || "";
  rows.push({ cmd: c, code: code, sec: ((Date.now() - t0) / 1000).toFixed(1), tail: last.slice(0, 90), n: n.slice(0, 30) });
  process.stdout.write((code ? "✗" : "✓") + " " + c.padEnd(46) + rows[rows.length - 1].sec + "s  " + rows[rows.length - 1].tail + "\n");
}
const bad = rows.filter(r => r.code !== 0);
console.log("\n=== 汇总：共 " + rows.length + " 条命令；红 " + bad.length + " 条 ===");
bad.forEach(r => console.log("  ✗ " + r.cmd + "  →  " + r.tail));
