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

/* ---- 端到端（同一个模块实例，模拟服务端 GET→POST 两步）：
 * 形状坏的文件被读一次（留证 + 按空台账）之后，**紧接着一次保存**要能正常落盘 v2，
 * 且留证文件与原件都不许被动过。用真 HTTP 服务再跑一遍会重复，这里用 store 实例等价覆盖。 */
(async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-shape-e2e-"));
  const P = path.join(d, "positions.json");
  const bad = JSON.stringify({ rows: TWO });
  fs.writeFileSync(P, bad, "utf8");
  const St = S.create(d);
  const r1 = St.read();                                     // = GET /api/positions 的读
  const w = await St.write({ accounts: { admin: [{ code: "600000", name: "新买的" }] } });   // = POST 的写
  const after = fs.readFileSync(P, "utf8");
  const okE2E = r1.ok && !!r1.shapeEvidence && w.ok && /"600000"/.test(after) && /"accounts"/.test(after);
  console.log("\n端到端（GET 读到形状坏 → POST 保存）:");
  console.log((okE2E ? "  ✓ " : "  ✗ ") + "留证后仍能正常保存 v2（当前盘上 = " + JSON.parse(after).accounts.admin.map(x => x.code).join(",") + "）");
  console.log("  " + (fs.readFileSync(r1.shapeEvidence, "utf8") === bad ? "✓" : "✗") + " 留证文件仍是**原来那份坏形状的原样字节**");
  console.log("  " + (fs.existsSync(r1.shapeEvidence) ? "✓" : "✗") + " 保存之后留证文件仍在（" + path.basename(r1.shapeEvidence) + "）");
  fs.rmSync(d, { recursive: true, force: true });
  process.exit(leak === 0 && okE2E ? 0 : 1);
})();
