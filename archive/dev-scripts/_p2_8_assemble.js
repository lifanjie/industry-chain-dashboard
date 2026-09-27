/* 一次性（P2 #8 第 8 步）：把 cut_block 切出的 4 段按源码原顺序拼成 picks_plans.js。
 * 逐字节照搬（只加分隔空行），拼完即 node --check 自证。
 * 用法：node archive/dev-scripts/_p2_8_assemble.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(ROOT, "src", "core", "picks_plans.js");
const PARTS = ["p1", "p2", "p3", "p4"].map(p => path.join(ROOT, "archive", "dev-out", "_p2_8_" + p + ".js"));

let text = fs.readFileSync(OUT, "utf8");
const before = text.split("\n").length;
PARTS.forEach(p => {
  const body = fs.readFileSync(p, "utf8").replace(/\s+$/, "");
  text += "\n" + body + "\n";
});
text += `
module.exports = { init, costPlan, shortHoldGate, stickyPlan, capPlan };
`;
fs.writeFileSync(OUT, text, "utf8");
console.log("已拼装 src/core/picks_plans.js：" + before + " → " + text.split("\n").length + " 行（4 段逐字节照搬）");
