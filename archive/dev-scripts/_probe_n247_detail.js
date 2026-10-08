/* 一次性：把 N247 那条判据的三个条件**逐文件、逐条件**打印出来，定位到底哪一条不过（只读）
 * 用法：node archive/dev-scripts/_probe_n247_detail.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const P = (...a) => path.join(ROOT, ...a);
const files = fs.readdirSync(P("src", "fetch")).filter(f => f.endsWith(".js"));
console.log("文件".padEnd(30) + "require.main==" + "  cli_flags 位置".padEnd(14) + " main块前500字符内有".padEnd(20) + " KNOWN");
files.forEach(f => {
  const rel = "src/fetch/" + f;
  const src = fs.readFileSync(P(rel), "utf8");
  const hasMain = /require\.main\s*===\s*module/.test(src);
  if (!hasMain) { console.log(f.padEnd(30) + "（无 require.main 守卫）"); return; }
  const gi = src.indexOf('cli_flags.js');
  const mi = src.indexOf('require.main');
  const win = /require\.main\s*===\s*module[\s\S]{0,500}cli_flags/.test(src);
  const kn = (src.match(/const KNOWN[A-Za-z0-9]*\s*=\s*\[([\s\S]*?)\];/) || [])[1];
  const km = kn ? (kn.match(/--[A-Za-z][A-Za-z-]*/g) || []) : null;
  console.log(f.padEnd(30) + String(hasMain).padEnd(16) + String(gi).padEnd(16) + String(win).padEnd(22) + (km ? km.length : "无"));
});
