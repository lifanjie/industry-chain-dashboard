/* 一次性：列出部署包中央目录里的文件名，确认是全量包（只读） */
"use strict";
const fs = require("fs");
const p = "dist/dashboard-deploy.zip";
const b = fs.readFileSync(p);
let names = [];
for (let i = 0; i < b.length - 4; i++) {
  if (b.readUInt32LE(i) === 0x02014b50) {
    const len = b.readUInt16LE(i + 28);
    const nm = b.slice(i + 46, i + 46 + len).toString("utf8");
    names.push(nm);
    i += 40 + len;
  }
}
console.log("包 " + p + " · " + (b.length / 1048576).toFixed(2) + " MB · 中央目录 " + names.length + " 条");
["server.js", "src/server/close_chain.js", "public/sw.js", "data/daily_bars_long.js", "data/cyq_bars_long.js", "data/picks_data.js", "data/picks_log.json"].forEach(k => {
  console.log("  " + (names.indexOf(k) >= 0 ? "含" : "不含") + " " + k);
});
const sw = names.filter(n => /sw\.js$/.test(n));
console.log("sw.js 条目：" + JSON.stringify(sw));
const dataN = names.filter(n => n.indexOf("data/") === 0).length;
console.log("data/ 条目数 " + dataN + "（解压必须带 -x 'data/*'）");
