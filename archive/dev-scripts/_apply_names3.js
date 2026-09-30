"use strict";
/* 一次性：把"带 ST 标记的真改名"写回 presets.js（用完即删）
 * 每条都有官方公告（见 roadmap §五百零二）：
 *   300212 易华录 → *ST易录（央广网：4月30日起简称变更为 *ST易录）
 *   688066 航天宏图 → *ST航图（cnfin 公告标题即 *ST航图）
 *   002542 中化岩土 → *ST中岩（证券时报：4月21日起实施退市风险警示）
 *   300352 北信源 → ST信源（央广网：5月6日起实施其他风险警示）
 * 约束：`{name:"旧名", code:"代码"` 必须同时命中；同名多行（300212 有两条链）要**逐行替换**并计数。 */
const fs = require("fs");
const P = "D:/dsh/data/presets.js";
let src = fs.readFileSync(P, "utf8");
const before = src;
const PATCH = [
  { code: "300212", from: "易华录", to: "*ST易录", expect: 2 },
  { code: "688066", from: "航天宏图", to: "*ST航图", expect: 1 },
  { code: "002542", from: "中化岩土", to: "*ST中岩", expect: 1 },
  { code: "300352", from: "北信源", to: "ST信源", expect: 1 }
];
let total = 0;
for (const p of PATCH) {
  const needle = '{name:"' + p.from + '", code:"' + p.code + '"';
  const cnt = src.split(needle).length - 1;
  if (cnt !== p.expect) { console.log("✗ " + p.code + " " + p.from + "：命中 " + cnt + " 次（预期 " + p.expect + "）⇒ 不写盘"); process.exit(1); }
  src = src.split(needle).join('{name:"' + p.to + '", code:"' + p.code + '"');
  total += cnt;
  console.log("✓ " + p.code + " 「" + p.from + "」→「" + p.to + "」（" + cnt + " 处，均有官方公告）");
}
/* 自证 */
for (const p of PATCH) {
  if (src.indexOf('{name:"' + p.to + '", code:"' + p.code + '"') < 0) { console.log("✗ 自证失败（新串不在）：" + p.code); process.exit(1); }
  if (src.indexOf('{name:"' + p.from + '", code:"' + p.code + '"') >= 0) { console.log("✗ 自证失败（旧串仍在）：" + p.code); process.exit(1); }
}
fs.writeFileSync(P, src, "utf8");
console.log("\n已写盘：改 " + total + " 处 · 字节 " + before.length + " → " + src.length);
