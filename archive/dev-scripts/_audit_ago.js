"use strict";
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
const PC = require("../../src/core/picks_core.js");
const ctx = PC.buildCtx(DATA, {});
const n = ctx.n;
const log = PC.loadLog(DATA);

console.log("=== 探针：ago 是不是**记录时相对**的坐标？（同一 ago 出现在多个日期） ===");
const byAgo = {};
log.days.forEach(d => {
  const picks = (d.picks || []).concat(d.picksMid || []);
  if (!picks.length || picks[0].ago == null) return;
  const a = picks[0].ago;
  (byAgo[a] = byAgo[a] || []).push(d.date + (d.bf ? "(回放)" : "(实盘)"));
});
const dup = Object.keys(byAgo).filter(a => byAgo[a].length > 1);
console.log("不同 ago 值 " + Object.keys(byAgo).length + " 个 · 出现 ≥2 次的 " + dup.length + " 个");
dup.slice(0, 10).forEach(a => console.log("  ago=" + a + "  → " + byAgo[a].join(", ")));
console.log(dup.length ? "\n★ 同一个 ago 对应多个日期 → ago 是**记录时相对**的偏移，不是稳定的日期坐标" : "\nago 与日期一一对应");

console.log("\n=== verify 怎么用它 ===");
console.log("  verify: i = (n-1) - ago   → 只用 ago，**不看 d.date**");
const live = log.days.filter(d => !d.bf);
console.log("\n实盘日逐个反推：");
live.forEach(d => {
  const a = d.picks[0].ago;
  const i = (n - 1) - a;
  console.log("  " + d.date + " ago=" + a + " → 下标 " + i + " = " + ctx.ymdOf(i) +
    (ctx.ymdOf(i).replace(/-/g, "") === d.date ? "  ✓" : "  ✗ 与自报日期不符"));
});

console.log("\n=== 影响面：verify 会把两天算成同一天吗？ ===");
const i60 = (n - 1) - live[0].picks[0].ago;
const i61 = (n - 1) - live[1].picks[0].ago;
console.log("  20260915 的 picks 落在下标 " + i60 + "（" + ctx.ymdOf(i60) + "）");
console.log("  20260916 的 picks 落在下标 " + i61 + "（" + ctx.ymdOf(i61) + "）");
console.log("  → 两天被算成同一天：" + (i60 === i61));
console.log("\n  含义：给 20260915 那批选股算的前瞻收益，实际是从 20260916 的收盘起算的 ——");
console.log("        它们被多推后了「记录之后新增的 bar 数」那么多天。");

console.log("\n=== 漂移量 = 记录之后新增了多少根 bar ===");
console.log("  当前 n = " + n + "；日志里的 n 分布：" +
  JSON.stringify(log.days.reduce((a, d) => { a[d.n || "?"] = (a[d.n || "?"] || 0) + 1; return a; }, {})));
console.log("  ⇒ 记录时 n=210 的那 59 天，若其间**向后追加**过 k 根 bar，它们的 ago 就整体少算了 k 天；");
console.log("     若只是**向前补历史**，则不受影响。两种扩展在当前数据里同时发生过。");
