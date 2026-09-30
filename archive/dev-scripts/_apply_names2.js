"use strict";
/* 一次性：按已核实结论修 presets.js（用完即删）
 * ① 301223 金沃股份 → 300984（深交所公告：证券代码 300984 证券简称 金沃股份；腾讯/新浪均确认有行情）
 * ② 300024 新松机器人 → 机器人（腾讯/新浪两源一致）
 * 约束与前一轮同一套：`{name:"旧名", code:"旧代码"` 必须同时命中且命中数=1；改完逐条自证。 */
const fs = require("fs"), vm = require("vm");
const P = "D:/dsh/data/presets.js";
let src = fs.readFileSync(P, "utf8");
const before = src;
const PATCH = [
  { from: '{name:"金沃股份", code:"301223"', to: '{name:"金沃股份", code:"300984"', note: "代码写错：301223 是中荣股份" },
  { from: '{name:"新松机器人", code:"300024"', to: '{name:"机器人", code:"300024"', note: "简称变更（两个独立源一致）" }
];
/* 新代码不许与池子里已有条目撞车 */
const sb = {}; vm.createContext(sb);
vm.runInContext(src + "; this.__P = PRESETS;", sb);
const pool = sb.__P;
const used = {};
Object.keys(pool).forEach(k => (pool[k].stocks || []).forEach(s => { used[s.code] = (used[s.code] || []).concat(k); }));
if (used["300984"]) { console.log("✗ 300984 已被池子占用：" + used["300984"].join(",") + " ⇒ 不写盘"); process.exit(1); }

let n = 0;
for (const p of PATCH) {
  const cnt = src.split(p.from).length - 1;
  if (cnt !== 1) { console.log("✗ " + p.from + " 命中 " + cnt + " 次（预期 1）⇒ 不写盘"); process.exit(1); }
  src = src.replace(p.from, p.to);
  n++;
  console.log("✓ " + p.from.slice(1, 26) + " → " + p.to.slice(1, 26) + "   （" + p.note + "）");
}
for (const p of PATCH) {
  if (src.indexOf(p.to) < 0) { console.log("✗ 自证失败（新串不在）：" + p.to); process.exit(1); }
  if (src.indexOf(p.from) >= 0) { console.log("✗ 自证失败（旧串仍在）：" + p.from); process.exit(1); }
}
fs.writeFileSync(P, src, "utf8");
console.log("\n已写盘：改 " + n + " 条 · 字节 " + before.length + " → " + src.length);
