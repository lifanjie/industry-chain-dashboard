/* 一次性：打印某套件输出里含「✗」或失败字样的若干行 + 末 30 行（UTF-8） */
"use strict";
const cp = require("child_process"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const name = process.argv[2] || "test_cyq";
const r = cp.spawnSync(process.execPath, [path.join(ROOT, "test", name + ".js")], { encoding: "utf8", cwd: ROOT, maxBuffer: 1 << 26 });
const all = String((r.stdout || "") + (r.stderr || "")).split("\n");
console.log("=== 含 ✗ / 失败 的行 ===");
all.forEach(l => { if (l.indexOf("✗") >= 0 || /失败/.test(l)) console.log("  " + l.trim().slice(0, 300)); });
console.log("\n=== 末 25 行 ===");
console.log(all.slice(-25).map(l => "  " + l.trim().slice(0, 200)).join("\n"));
