/* 调试：把门的判据在这份清单上逐步复现，看每一步的中间量 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const doc = fs.readFileSync(path.join(ROOT, "docs", "上线发布清单.md"), "utf8");
const shipped = ["data/presets.js", "data/us_data.js", "data/futures_data.js"];
const cmds = doc.split(/\r?\n/).filter(l => /unzip\b/.test(l) && /dashboard-deploy/.test(l));
console.log("cmds 行数 " + cmds.length + "（含注释示例）");
const isX = l => /-x\s+['"]?data\/\*/.test(l);
const stripped = l => l.replace(/-x\s+['"]?data\/\*['"]?/g, "");
cmds.forEach((l, i) => {
  console.log(" [" + i + "] -x?=" + isX(l) + " · 剥掉-x后含 data/ 路径?=" + /['"]data\/[^'"]+['"]/.test(stripped(l)) + " · " + l.trim().slice(0, 70));
});
const generic = cmds.filter(isX);
const genericHasList = generic.filter(l => /['"]data\/[^'"]+['"]/.test(stripped(l)));
const excerpt = cmds.filter(l => !isX(l) && /['"]data\/[^'"]+['"]/.test(l));
console.log("generic=" + generic.length + " · genericHasList=" + genericHasList.length + " · excerpt=" + excerpt.length);
console.log("excerpt 内容：" + JSON.stringify(excerpt.map(l => l.trim().slice(0, 80))));
