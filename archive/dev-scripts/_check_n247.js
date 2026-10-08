/* 一次性：复刻 test_loop_cli.js §44 的三条判据，逐条告诉我是哪一条不过（只读）
 * 用法：node archive/dev-scripts/_check_n247.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const P = (...a) => path.join(__dirname, "..", "..", ...a);
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
const dirs = ["src/core", "src/fetch", "src/server", "scripts", "tools"];
const isEntry = (d, src) => /^src\//.test(d) ? /process\.argv\.slice\(2\)/.test(strip(src)) : /require\.main\s*===\s*module/.test(strip(src));
const entries = dirs.reduce((a, d) => a.concat(fs.readdirSync(P(d)).filter(f => f.endsWith(".js") && isEntry(d, fs.readFileSync(P(d, f), "utf8"))).map(f => d + "/" + f)), []);
const gated = rel => { const s = fs.readFileSync(P(rel), "utf8"); return /require\("[^"]*cli_flags\.js"\)/.test(s) || /const KNOWN[A-Za-z0-9]*\s*=\s*\[/.test(s); };
const knownOf = rel => { const m = fs.readFileSync(P(rel), "utf8").match(/const KNOWN[A-Za-z0-9]*\s*=\s*\[([\s\S]*?)\];/); return m ? (m[1].match(/--[A-Za-z][A-Za-z-]*/g) || []) : null; };
const fetch = entries.filter(p => /^src\/fetch\//.test(p));
console.log("入口总数", entries.length, "· fetch 入口", fetch.length);
fetch.forEach(p => {
  const src = fs.readFileSync(P(p), "utf8");
  const g = gated(p), k = (knownOf(p) || []).length, inMain = /require\.main\s*===\s*module[\s\S]{0,500}cli_flags/.test(src);
  console.log("  " + (g && k > 0 && inMain ? "✓" : "✗") + " " + p.padEnd(30) + "gated=" + g + " KNOWN=" + k + " main块内=" + inMain);
});
console.log("fetch 名单含 news_feed:", fetch.indexOf("src/fetch/news_feed.js") >= 0);
