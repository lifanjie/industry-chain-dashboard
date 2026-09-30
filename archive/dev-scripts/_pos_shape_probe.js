/* 一次性探针：**能解析但形状不对**的持仓台账会不会被当成"空持仓"（进而被下一次保存覆盖）。
 * 与 N298 修的"解析失败"是**两条不同的路径**：这里 JSON.parse 是成功的。
 * 用完即删。 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const S = require("D:/dsh/src/server/positions_store.js");
const TWO = [{ code: "603893", name: "甲" }, { code: "300058", name: "乙" }];
const cases = [
  ["裸数组 [{...}]（老客户端/老格式）", JSON.stringify(TWO)],
  ["null", "null"],
  ["字符串", JSON.stringify("上面两条持仓")],
  ["数字", "12345"],
  ["未知对象 {\"rows\":[...]}", JSON.stringify({ rows: TWO })],
  ["空对象 {}", "{}"],
  ["accounts 是数组", JSON.stringify({ accounts: TWO })],
  ["accounts 是 null", JSON.stringify({ accounts: null })],
  ["正常 v2（对照）", JSON.stringify({ accounts: { admin: [{ code: "603893" }] } })]
];
let leak = 0;
console.log("判据：文件里含 603893，而 read() 却给出 0 行 ⇒ **必须**有留证（`.shapes-bad` 或 `.corrupt-*`），");
console.log("      否则就是泄漏（下一次保存会把真持仓覆盖成空）。");
for (const [name, txt] of cases) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-shape-"));
  fs.writeFileSync(path.join(d, "positions.json"), txt, "utf8");
  const r = S.create(d).read();
  const rows = Object.values(r.store.accounts || {}).reduce((a, x) => a + (Array.isArray(x) ? x.length : 0), 0);
  const hasReal = txt.indexOf("603893") >= 0;
  const kept = !!(r.quarantined || r.shapeEvidence);
  const leaked = rows === 0 && hasReal && !kept;
  if (leaked) leak++;
  const ev = (r.quarantined ? "corrupt" : "") + (r.shapeEvidence ? (r.quarantined ? "+" : "") + "shapes-bad" : "");
  console.log((leaked ? "✗ 泄漏" : (kept ? "  留证" : "  正常")) + " | ok=" + r.ok + " 迁移=" + (!!r.migrated) +
    " 留证=" + (ev || "无") + " 行数=" + rows + " | " + name);
  fs.rmSync(d, { recursive: true, force: true });
}
console.log("\n泄漏用例数 = " + leak + " / 共 " + cases.length + " 条");
