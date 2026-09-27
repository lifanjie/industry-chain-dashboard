/* 验证 saveResult 的历史存档写入策略（含"开盘前不写"守卫）。
 * 用替换全局 Date 的方式注入时间，不需要改被测代码。 */
const fs = require("fs"), path = require("path"), os = require("os");
const SC = require("../../src/server/snapshot_core.js");
const RealDate = Date;

function installFake(iso) {
  const fixed = new RealDate(iso).getTime();
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(fixed); else super(...a); }
    static now() { return fixed; }
  }
  global.Date = FakeDate;
}
function restore() { global.Date = RealDate; }

const CASES = [
  ["2026-09-16T00:51:00", null, "周三凌晨启动：正是伪 0916 的成因，绝不能写"],
  ["2026-09-16T03:00:00", null, "周三开盘前"],
  ["2026-09-16T09:30:00", "20260916", "周三盘中"],
  ["2026-09-16T15:30:00", "20260916", "周三收盘后"],
  ["2026-09-17T01:00:00", null, "周四凌晨：仍是 0916 的截面"],
  ["2026-09-17T15:30:00", "20260917", "周四收盘后"],
  ["2026-09-19T00:30:00", null, "周六凌晨"],
  ["2026-09-19T14:00:00", "20260919", "周六白天（既有行为：写当天并标 nonTrade）"],
];

let bad = 0;
for (const [iso, expect, note] of CASES) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scw_"));
  const stocks = {};
  for (let i = 0; i < 600; i++) stocks["60000" + String(i).padStart(3, "0")] = { name: "T" + i, price: 10 + i / 100 };
  installFake(iso);
  let err = null;
  try {
    SC.saveResult({ ts: iso, stocks: stocks, count: 600, failed: [] }, tmp, true);
  } catch (e) { err = e; }
  restore();

  const hdir = path.join(tmp, "history");
  const got = fs.existsSync(hdir) ? fs.readdirSync(hdir).map(f => f.replace(".json", "")) : [];
  const ok = expect === null ? got.length === 0 : (got.length === 1 && got[0] === expect);
  if (!ok) bad++;
  console.log("  " + (ok ? "✓" : "✗") + " " + iso + " → history " +
    (got.length ? got.join(",") : "（未写）") +
    (ok ? "" : "   期望 " + (expect || "（未写）")) + (err ? "  异常:" + err.message : "") + "   " + note);
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log("\n" + (bad ? "✗ 失败 " + bad + " 项" : "✓ 全部通过（" + CASES.length + " 项）"));
process.exit(bad ? 1 : 0);
