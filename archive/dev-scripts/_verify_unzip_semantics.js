/* 一次性：核对清单里那条 unzip 命令的**语义**结果（本机无 unzip ⇒ 在 node 里按同一套通配演算）
 * 判据：解出来的 data/ 文件 == 恰好 3 个入版本文件；picks_data.js / daily_bars_long.js / picks_log.json 必须被挡。
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const b = fs.readFileSync(path.join(ROOT, "dist", "dashboard-deploy.zip"));
const names = [];
for (let i = 0; i < b.length - 4; i++) {
  if (b.readUInt32LE(i) === 0x02014b50) { const len = b.readUInt16LE(i + 28); names.push(b.slice(i + 46, i + 46 + len).toString("utf8")); i += 40 + len; }
}
/* 与 unzip 同语义：先按 -x 的模式排除，再按后面列出的显式路径取回（后面的例外覆盖前面的通配） */
const EXCL = "data/*", INCL = ["data/presets.js", "data/us_data.js", "data/futures_data.js"];
const globToRe = g => new RegExp("^" + g.split("*").map(s => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*") + "$");
const exclRe = globToRe(EXCL);
const extracted = names.filter(n => {
  if (INCL.indexOf(n) >= 0) return true;          /* 例外优先 */
  if (exclRe.test(n)) return false;               /* 被 -x 挡掉 */
  return true;
});
const dataGot = extracted.filter(n => n.indexOf("data/") === 0);
console.log("包内中央目录条目 " + names.length + " 条");
console.log("解出来的 data/ 文件（应恰好 " + INCL.length + " 个）：" + JSON.stringify(dataGot));
const mustBlock = ["data/picks_data.js", "data/picks_log.json", "data/daily_bars_long.js", "data/daily_bars.js", "data/cyq_data.js", "data/history/20261009.json"];
console.log("生成物是否都被挡住：");
mustBlock.forEach(n => {
  const inPkg = names.indexOf(n) >= 0;
  const got = extracted.indexOf(n) >= 0;
  console.log("  " + n.padEnd(30) + (inPkg ? "包内有" : "包内无") + " ⇒ " + (got ? "**解出来了（错）**" : "已挡 ✓"));
});
console.log("非 data/ 的代码文件是否照常解出：" + (extracted.indexOf("server.js") >= 0 && extracted.indexOf("public/sw.js") >= 0 ? "是 ✓" : "**否**"));
