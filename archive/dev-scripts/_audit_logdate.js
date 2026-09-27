const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* 缺陷探针：日志里存的 date 与它的 ago 反推出来的交易日是否一致？
 *
 * 为什么这是真问题：连榜的「跨度/缺口」、界面上显示的日期、以及任何按日聚合的读数，
 * 都直接读 `d.date`；而前瞻收益走 `ago → i`。两者**必须指向同一天**，
 * 否则"日期"与"收益"就是两套坐标。
 * 历史背景：`backfill()` 早期用**自然日回推**生成日期（不跳周末/假期），
 * 后来才改成真实交易日历（DATES_LONG）。那批旧记录里的 date 可能整体是错的。 */
"use strict";
const PC = require("../../src/core/picks_core.js");
const ctx = PC.buildCtx(DATA, {});
const n = ctx.n;
const log = PC.loadLog(DATA);

const norm = s => String(s || "").replace(/[^0-9]/g, "").slice(0, 8);
const fmt = ymd => String(ymd || "").replace(/-/g, "");

console.log("=== 日志日期 vs ago 反推日期 ===");
console.log("bars=" + n + " 末根=" + ctx.meta.last + " 日志 " + log.days.length + " 日\n");

let ok = 0, bad = 0, noAgo = 0;
const badRows = [];
log.days.forEach(d => {
  const picks = (d.picks || []).concat(d.picksMid || []);
  if (!picks.length) { noAgo++; return; }
  const ago = picks[0].ago;
  if (ago == null) { noAgo++; return; }
  const i = (n - 1) - ago;
  const implied = fmt(ctx.ymdOf(i));
  if (implied === norm(d.date)) ok++;
  else { bad++; if (badRows.length < 15) badRows.push({ date: d.date, bf: !!d.bf, ago: ago, idx: i, implied: implied }); }
});
console.log("一致 " + ok + " · 不一致 " + bad + " · 无 ago " + noAgo);
if (badRows.length) {
  console.log("\n不一致样例：");
  console.log("  存的 date   bf     ago   反推下标   反推日期");
  badRows.forEach(r => console.log("  " + r.date + "   " + (r.bf ? "回放" : "实盘") + "  " +
    String(r.ago).padStart(4) + "   " + String(r.idx).padStart(7) + "   " + r.implied));
}

/* 顺带：连榜跨度/缺口是拿 date 算的，如果 date 错位，跨度也会错 */
const ld = PC.listDays(log.days, { listField: "picks", rule: PC.CFG.rule });
const rows = PC.streaks(log.days, { listField: "picks", rule: PC.CFG.rule });
console.log("\n=== 连榜读数（受 date 影响的那些列） ===");
console.log("可测量日志 " + ld.days.length + " 日 · 当前在榜 " + rows.filter(r => r.isCurrent).length + " 只");
console.log("跨度/缺口样例（前 5）：");
rows.slice(0, 5).forEach(r => console.log("  " + (r.name || r.code) + " 连榜 " + r.streak +
  " 天 · 跨度 " + r.spanDays + " · 缺口 " + r.gaps + " · 最近 " + r.lastDate));

/* 再顺带：日志里各天的 n 是否一致（不一致本身没问题，但要看得出两代记录） */
const ns = {};
log.days.forEach(d => { ns[d.n || "?"] = (ns[d.n || "?"] || 0) + 1; });
console.log("\n日志各天的 n 分布：" + JSON.stringify(ns));
const rules = {};
log.days.forEach(d => { rules[d.rule || "?"] = (rules[d.rule || "?"] || 0) + 1; });
console.log("日志各天的 rule 分布：" + JSON.stringify(rules));
const bfs = { live: 0, replay: 0 };
log.days.forEach(d => { d.bf ? bfs.replay++ : bfs.live++; });
console.log("实盘日 " + bfs.live + " · 回放日 " + bfs.replay);

console.log("\n" + "=".repeat(60));
console.log(bad === 0 ? "✓ 日志日期与 ago 反推一致（无缺陷）"
  : "✗ 发现缺陷：" + bad + "/" + (ok + bad) + " 天的 date 与 ago 反推不一致");
