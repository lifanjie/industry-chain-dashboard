/* 一次性（P2 #7 第 7 步）：把 cut_block 切出的 8 段按**源码原顺序**拼成 picks_factors.js。
 * 逐字节照搬（只加分隔空行），拼完即 `node --check` 自证。
 * 用法：node archive/dev-scripts/_p2_7_assemble.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(ROOT, "src", "core", "picks_factors.js");

const PARTS = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]
  .map(p => path.join(ROOT, "archive", "dev-out", "_p2_7_" + p + ".js"));

let text = fs.readFileSync(OUT, "utf8");
const before = text.split("\n").length;
PARTS.forEach(p => {
  const body = fs.readFileSync(p, "utf8").replace(/\s+$/, "");
  text += "\n" + body + "\n";
});
text += `
module.exports = { init, charAt, EXTRA_FACTORS, extraFactors, IC_FACTORS, verdictIC, factorIC, charCheck, compositeIC };
`;
fs.writeFileSync(OUT, text, "utf8");
const lines = text.split("\n").length;
console.log("已拼装 " + path.relative(ROOT, OUT) + "：" + before + " → " + lines + " 行（8 段逐字节照搬）");
