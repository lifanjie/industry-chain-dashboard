"use strict";
/* 一次性：把已核实的**公司真改名**写回 data/presets.js（用完即删）
 * 约束：只替换 `{name:"旧名", code:"代码"` 这一整串（name 与 code 必须同时命中），
 *       逐条核对"这一行原本确实长这样"，替换后逐条回读自证；不做任何正则模糊匹配。 */
const fs = require("fs");
const P = "D:/dsh/data/presets.js";
const MAP = [
  ["300223", "北京君正", "君正股份"],   // 有正式《变更公司证券简称的公告》
  ["688347", "华虹公司", "华虹宏力"],
  ["300548", "博创科技", "长芯博创"],
  ["601567", "三星医疗", "三星电气"],
  ["300682", "朗新集团", "朗新科技"],
  ["000975", "银泰黄金", "山金国际"],
  ["600259", "广晟有色", "中稀有色"],
  ["603501", "韦尔股份", "豪威集团"],
  ["002739", "万达电影", "儒意电影"],
  ["002639", "雪人股份", "雪人集团"],
  ["000713", "丰乐种业", "国投丰乐"],
  ["600801", "华新水泥", "华新建材"]
];
let src = fs.readFileSync(P, "utf8");
const before = src;
let n = 0;
for (const [code, from, to] of MAP) {
  const needle = '{name:"' + from + '", code:"' + code + '"';
  const repl = '{name:"' + to + '", code:"' + code + '"';
  const cnt = src.split(needle).length - 1;
  if (cnt !== 1) { console.log("✗ " + code + " " + from + "：命中 " + cnt + " 次（预期 1）⇒ 跳过，需要人看"); continue; }
  src = src.replace(needle, repl);
  n++;
  console.log("✓ " + code + " 「" + from + "」→「" + to + "」");
}
if (n !== MAP.length) { console.log("\n有 " + (MAP.length - n) + " 条没改成 ⇒ **不写盘**"); process.exit(1); }
/* 自证：写盘前逐条确认新串在、**旧名不再作为 name 字段**出现（注释/note 里保留"原名"是有意的） */
for (const [code, from, to] of MAP) {
  if (src.indexOf('{name:"' + to + '", code:"' + code + '"') < 0) { console.log("✗ 自证失败（新串不在）：" + code); process.exit(1); }
  if (src.indexOf('{name:"' + from + '", code:"' + code + '"') >= 0) { console.log("✗ 自证失败（旧 name 字段仍在）：" + code + " " + from); process.exit(1); }
}
fs.writeFileSync(P, src, "utf8");
console.log("\n已写盘：改 " + n + " 条 · 字节 " + before.length + " → " + src.length);
