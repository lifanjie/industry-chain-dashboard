/* 校验 tradingDayOf：历史存档命名取"数据所属交易日"而非墙钟日期 */
const S = require("../../src/server/snapshot_core.js");
const cases = [
  ["2026-09-16T00:51:00", "2026-09-15", "凌晨启动：数据仍是上一交易日收盘截面"],
  ["2026-09-16T08:00:00", "2026-09-15", "开盘前"],
  ["2026-09-16T09:30:00", "2026-09-16", "盘中"],
  ["2026-09-16T15:30:00", "2026-09-16", "收盘后"],
  ["2026-09-16T23:59:00", "2026-09-16", "当日深夜"],
  ["2026-09-17T01:00:00", "2026-09-16", "次日凌晨 → 归到 0916"],
  ["2026-09-19T00:30:00", "2026-09-18", "周六凌晨 → 顺延到周五"],
  ["2026-09-21T01:00:00", "2026-09-18", "周一凌晨 → 跨周末顺延到周五"],
  ["2026-09-06T14:00:00", "2026-09-06", "周日白天：保持原行为（不移动）"],
];
const fmt = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const WD = ["日", "一", "二", "三", "四", "五", "六"];
let bad = 0;
for (const [inp, want, note] of cases) {
  const d = new Date(inp);
  const got = fmt(S.tradingDayOf(d));
  const ok = got === want;
  if (!ok) bad++;
  console.log("  " + (ok ? "✓" : "✗") + " " + inp + " (周" + WD[d.getDay()] + ") → " + got +
    (ok ? "" : "  期望 " + want) + "   " + note);
}
/* 回归：凌晨与开盘前不得被判为交易时段 */
const w = [["2026-09-16T00:51:00", false], ["2026-09-16T09:30:00", true], ["2026-09-19T10:00:00", false]];
for (const [inp, want] of w) {
  const got = S.inTradingWindow(new Date(inp));
  if (got !== want) bad++;
  console.log("  " + (got === want ? "✓" : "✗") + " inTradingWindow(" + inp + ") = " + got);
}
console.log("\n" + (bad ? "✗ 失败 " + bad + " 项" : "✓ 全部通过（" + (cases.length + w.length) + " 项）"));
process.exit(bad ? 1 : 0);
