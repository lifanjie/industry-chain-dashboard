"use strict";
/* 一次性：把"已核实的 ST 系改名"批量写回 presets.js（用完即删）
 * 每条都有官方/权威佐证（见 roadmap §五百零二）：ST人福/ST南都/*ST亿晶/*ST闻泰/*ST天茂/ST华谊/ST东尼/ST荃银/ST亚光。
 * 约束：`{name:"旧名", code:"代码"` 同时命中 + 命中数=1 + 逐条自证。 */
const fs = require("fs");
const P = "D:/dsh/data/presets.js";
let src = fs.readFileSync(P, "utf8");
const before = src;
const MAP = [
  ["600537", "亿晶光电", "*ST亿晶"],
  ["600079", "人福医药", "ST人福"],
  ["300068", "南都电源", "ST南都"],
  ["600745", "闻泰科技", "*ST闻泰"],
  ["000627", "天茂集团", "*ST天茂"],
  ["300027", "华谊兄弟", "ST华谊"],
  ["603595", "东尼电子", "ST东尼"],
  ["300087", "荃银高科", "ST荃银"],
  ["300123", "亚光科技", "ST亚光"]
];
let n = 0;
for (const [code, from, to] of MAP) {
  const needle = '{name:"' + from + '", code:"' + code + '"';
  const cnt = src.split(needle).length - 1;
  if (cnt !== 1) { console.log("✗ " + code + " " + from + "：命中 " + cnt + " 次（预期 1）⇒ 不写盘"); process.exit(1); }
  src = src.replace(needle, '{name:"' + to + '", code:"' + code + '"');
  n++;
  console.log("✓ " + code + " 「" + from + "」→「" + to + "」");
}
for (const [code, from, to] of MAP) {
  if (src.indexOf('{name:"' + to + '", code:"' + code + '"') < 0) { console.log("✗ 自证失败（新串不在）：" + code); process.exit(1); }
  if (src.indexOf('{name:"' + from + '", code:"' + code + '"') >= 0) { console.log("✗ 自证失败（旧串仍在）：" + code); process.exit(1); }
}
fs.writeFileSync(P, src, "utf8");
console.log("\n已写盘：改 " + n + " 处 · 字节 " + before.length + " → " + src.length);
