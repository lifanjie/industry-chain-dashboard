/* 一次性：跑指定的几个套件，只打印它们的汇总行（UTF-8 直读，不经 PowerShell 重定向） */
"use strict";
const cp = require("child_process"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const suites = process.argv.slice(2);
suites.forEach(s => {
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "test", s + ".js")], { encoding: "utf8", cwd: ROOT, maxBuffer: 1 << 26 });
  const lines = String((r.stdout || "") + (r.stderr || "")).split("\n");
  const sum = lines.filter(l => /项通过|项失败/.test(l)).slice(-1)[0] || "(没有汇总行)";
  const bad = lines.filter(l => /^✗/.test(l)).slice(0, 3);
  console.log(s + " ⇒ exit " + r.status + " · " + sum.trim());
  bad.forEach(b => console.log("    " + b.trim().slice(0, 170)));
});
