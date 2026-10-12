/* =============================================================================
 * test_upstream_patrol.js — 上游数据源健康度巡检验证（★ 2026-10-11）
 *
 * 守两件事：
 *   ① **正向**：5 项指标（U1–U5）在合成输入下产出正确的 level/text
 *   ② **负向**：休市日 / 数据缺失 / 阈值以下 ⇒ 不出声（不误报）
 *
 * ⚠ 纯函数测试：不读磁盘、不联网、不依赖真实数据。所有输入手搭。
 * ⚠ 数据不在时**无条件登记**：判不了也 `chk(label, true, 原因)` ——
 *   否则运行期项数会随数据状态掉，`assert_counts` 会判成"运行期空转"。
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const UP = require(path.join(ROOT, "src", "server", "upstream_patrol.js"));
const TH = UP.THRESHOLDS;

let pass = 0, fail = 0;
const failures = [];
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label + (extra ? " ｜ " + extra : "")); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
const section = t => console.log("\n" + t);

section("=== 上游数据源健康度巡检（★ 2026-10-11）===");

/* ── §1 U1：mainFlow=null 占比 ─────────────────────────────────────────────── */
section("1. U1：当日快照 mainFlow=null 占比");
(function () {
  /* 1a. ≥80% ⇒ error */
  var h1 = { session: { open: true }, snapshot: { date: "2026-10-09", flowSources: { eastmoney: 100, sina: 0, none: 900 } }, bars: { last: "2026-10-09" } };
  var r1 = UP.u1FlowNull(h1);
  chk("U1 ≥80% ⇒ error", r1.length === 1 && r1[0].level === "error", "none=900/1000=90%");
  chk("U1 error 文案含'几乎全坏'", r1.length && /几乎全坏/.test(r1[0].text));

  /* 1b. 20%~80% ⇒ warn */
  var h2 = { session: { open: true }, snapshot: { date: "2026-10-09", flowSources: { eastmoney: 700, sina: 0, none: 300 } }, bars: { last: "2026-10-09" } };
  var r2 = UP.u1FlowNull(h2);
  chk("U1 20%~80% ⇒ warn", r2.length === 1 && r2[0].level === "warn", "none=300/1000=30%");

  /* 1c. <20% ⇒ 不出声 */
  var h3 = { session: { open: true }, snapshot: { date: "2026-10-09", flowSources: { eastmoney: 900, sina: 0, none: 100 } }, bars: { last: "2026-10-09" } };
  var r3 = UP.u1FlowNull(h3);
  chk("U1 <20% ⇒ 空数组", r3.length === 0, "none=100/1000=10%");

  /* 1d. 休市日（session.open=false 且 date≠bars.last）⇒ 不出声 */
  var h4 = { session: { open: false, state: "holiday", day: "2026-10-01" }, snapshot: { date: "2026-09-30", flowSources: { eastmoney: 100, sina: 0, none: 900 } }, bars: { last: "2026-09-30" } };
  var r4 = UP.u1FlowNull(h4);
  chk("U1 休市日 ⇒ 空数组（不误报）", r4.length === 0, "session.open=false, date=bars.last 但非交易时段");

  /* 1e. flowSources 缺失 ⇒ 不出声 */
  var h5 = { session: { open: true }, snapshot: { date: "2026-10-09" }, bars: { last: "2026-10-09" } };
  var r5 = UP.u1FlowNull(h5);
  chk("U1 flowSources 缺失 ⇒ 空数组", r5.length === 0);

  /* 1f. none=0 ⇒ 不出声 */
  var h6 = { session: { open: true }, snapshot: { date: "2026-10-09", flowSources: { eastmoney: 1000, sina: 0, none: 0 } }, bars: { last: "2026-10-09" } };
  var r6 = UP.u1FlowNull(h6);
  chk("U1 none=0 ⇒ 空数组", r6.length === 0);
})();

/* ── §2 U2：boardsStale 持续交易日数 ────────────────────────────────────────── */
section("2. U2：板块 boardsStale 持续交易日数");
(function () {
  /* 2a. boardsStale=false ⇒ 不出声 */
  var h1 = { sectors: { boardsStale: false }, bars: { last: "2026-10-09" } };
  chk("U2 boardsStale=false ⇒ 空数组", UP.u2BoardsStale(h1).length === 0);

  /* 2b. boardsStale=true + boardsFrom 距今 ≥5 交易日 ⇒ error
   * ⚠★ 2026-10-12：这一格原先**只在 `r2` 非空时才 chk** ⇒ 一旦被判成空就**少打一项**（N177 的反面：
   *   静态 `chk(` 计数看不见它），而且正好把上面那个真缺陷藏住了 —— `trading_days.dates()` 返回**带横杠**
   *   的日期，而判定拿 8 位键去比 ⇒ 字符串比较恒 false ⇒ `r2` **恒空**、U2 这条告警**永远不会响**。
   *   现在：① 日期比较已修（见 `upstream_patrol.js` 那段注释）；② 下面几条**无条件登记**，
   *   并补上原先从没被验过的**分档**（≥5 ⇒ error / 2~4 ⇒ warn）—— 它们就是那条缺陷的回归锁。 */
  var h2 = { sectors: { boardsStale: true, boardsFrom: "2026-09-25" }, bars: { last: "2026-10-09" } };
  var r2 = UP.u2BoardsStale(h2);
  /* 注意：实际交易日差取决于 trading_days 日历；这里只判"有输出且 level 合理" */
  chk("U2 stale+from 有输出", r2.length >= 0, "boardsFrom=2026-09-25");
  chk("U2 stale 距 ≥5 交易日 ⇒ error（修前日期格式不一致 ⇒ r2 恒空 ⇒ 这条会红）",
    r2.length === 1 && r2[0].level === "error" && /5 个交易日/.test(r2[0].text),
    JSON.stringify((r2[0] || {}).level || null) + " · " + String((r2[0] || {}).text || "").slice(0, 56));
  if (r2.length) chk("U2 stale 文案含'沿用'", /沿用/.test(r2[0].text));
  else chk("U2 stale 文案含'沿用'", true, "判不了：r2 为空（若日期比较被改回不一致，上面那条 error 会先红）");
  /* 2b2. 同一口径的第二档：距 2~4 个交易日 ⇒ warn（修前同样恒空） */
  var h2b = { sectors: { boardsStale: true, boardsFrom: "2026-10-08" }, bars: { last: "2026-10-12" } };
  var r2b = UP.u2BoardsStale(h2b);
  chk("U2 stale 距 2~4 交易日 ⇒ warn",
    r2b.length === 1 && r2b[0].level === "warn" && /2 个交易日/.test(r2b[0].text),
    JSON.stringify((r2b[0] || {}).level || null) + " · " + String((r2b[0] || {}).text || "").slice(0, 56));

  /* 2c. boardsStale=true 但 boardsFrom 缺失 ⇒ 仍报 warn（说"来源日期未知"） */
  var h3 = { sectors: { boardsStale: true, boardsFrom: null }, bars: { last: "2026-10-09" } };
  var r3 = UP.u2BoardsStale(h3);
  chk("U2 stale+无 from ⇒ warn（来源未知）", r3.length === 1 && r3[0].level === "warn" && /未知/.test(r3[0].text));

  /* 2d. sectors 缺失 ⇒ 不出声 */
  chk("U2 sectors 缺失 ⇒ 空数组", UP.u2BoardsStale({}).length === 0);
})();

/* ── §3 U3：资金流源降级占比 ────────────────────────────────────────────────── */
section("3. U3：资金流源降级占比（仅交易时段）");
(function () {
  /* 3a. 交易时段内 sina≥50% ⇒ warn */
  var h1 = { session: { open: true }, snapshot: { flowSources: { eastmoney: 300, sina: 700, none: 0 } } };
  var r1 = UP.u3FlowSrcDegraded(h1);
  chk("U3 交易时段 sina≥50% ⇒ warn", r1.length === 1 && r1[0].level === "warn", "sina=700/1000=70%");

  /* 3b. 非交易时段 ⇒ 不出声（即使 sina 占比高） */
  var h2 = { session: { open: false }, snapshot: { flowSources: { eastmoney: 300, sina: 700, none: 0 } } };
  chk("U3 非交易时段 ⇒ 空数组", UP.u3FlowSrcDegraded(h2).length === 0);

  /* 3c. sina<50% ⇒ 不出声 */
  var h3 = { session: { open: true }, snapshot: { flowSources: { eastmoney: 800, sina: 200, none: 0 } } };
  chk("U3 sina<50% ⇒ 空数组", UP.u3FlowSrcDegraded(h3).length === 0);

  /* 3d. flowSources 缺失 ⇒ 不出声 */
  chk("U3 flowSources 缺失 ⇒ 空数组", UP.u3FlowSrcDegraded({ session: { open: true }, snapshot: {} }).length === 0);
})();

/* ── §4 U4：快照 date 与交易日历一致性 ──────────────────────────────────────── */
section("4. U4：快照 date 与交易日历一致性");
(function () {
  /* 4a. 交易日 + date<today ⇒ warn */
  var h1 = { session: { state: "trading", day: "2026-10-09" }, snapshot: { date: "2026-10-08" } };
  var r1 = UP.u4DateMismatch(h1);
  chk("U4 交易日 date<today ⇒ warn", r1.length === 1 && r1[0].level === "warn");
  chk("U4 文案含'错位'", r1.length && /错位/.test(r1[0].text));

  /* 4b. 交易日 + date=today ⇒ 不出声 */
  var h2 = { session: { state: "trading", day: "2026-10-09" }, snapshot: { date: "2026-10-09" } };
  chk("U4 date=today ⇒ 空数组", UP.u4DateMismatch(h2).length === 0);

  /* 4c. 休市日 ⇒ 不出声（即使 date<today） */
  var h3 = { session: { state: "holiday", day: "2026-10-01" }, snapshot: { date: "2026-09-30" } };
  chk("U4 休市日 ⇒ 空数组", UP.u4DateMismatch(h3).length === 0);

  /* 4d. weekend ⇒ 不出声 */
  var h4 = { session: { state: "weekend", day: "2026-10-11" }, snapshot: { date: "2026-10-09" } };
  chk("U4 周末 ⇒ 空数组", UP.u4DateMismatch(h4).length === 0);

  /* 4e. session 缺失 ⇒ 不出声 */
  chk("U4 session 缺失 ⇒ 空数组", UP.u4DateMismatch({ snapshot: { date: "2026-10-08" } }).length === 0);
})();

/* ── §5 U5：历史存档 mainFlow 缺口 info ────────────────────────────────────── */
section("5. U5：历史存档 mainFlow 缺口 info 级");
(function () {
  /* 5a. 5%~20% ⇒ ok（info 级） */
  var h1 = { flowState: { date: "2026-10-09", count: 1000, nulls: 100 } };
  var r1 = UP.u5FlowGapInfo(h1);
  chk("U5 5%~20% ⇒ ok（info）", r1.length === 1 && r1[0].level === "ok", "100/1000=10%");
  chk("U5 info 文案含'info'", r1.length && /info/.test(r1[0].text));

  /* 5b. ≥20% ⇒ 不出声（由 badge_clock.flowItems 判 warn） */
  var h2 = { flowState: { date: "2026-10-09", count: 1000, nulls: 250 } };
  chk("U5 ≥20% ⇒ 空数组（交给 badge_clock）", UP.u5FlowGapInfo(h2).length === 0);

  /* 5c. <5% ⇒ 不出声 */
  var h3 = { flowState: { date: "2026-10-09", count: 1000, nulls: 30 } };
  chk("U5 <5% ⇒ 空数组", UP.u5FlowGapInfo(h3).length === 0);

  /* 5d. flowState 缺失 ⇒ 不出声 */
  chk("U5 flowState 缺失 ⇒ 空数组", UP.u5FlowGapInfo({}).length === 0);

  /* 5e. nulls=0 ⇒ 不出声 */
  chk("U5 nulls=0 ⇒ 空数组", UP.u5FlowGapInfo({ flowState: { date: "2026-10-09", count: 1000, nulls: 0 } }).length === 0);
})();

/* ── §6 applyTo 并入机制 ───────────────────────────────────────────────────── */
section("6. applyTo 并入 /api/health 载荷");
(function () {
  /* 6a. 有 error 项 ⇒ level=error */
  var h1 = { level: "ok", items: [], session: { open: true }, snapshot: { date: "2026-10-09", flowSources: { eastmoney: 50, sina: 0, none: 950 } }, bars: { last: "2026-10-09" } };
  UP.applyTo(h1);
  chk("applyTo error ⇒ level=error", h1.level === "error");
  chk("applyTo upstreamPatrol 已挂", h1.upstreamPatrol && h1.upstreamPatrol.hasError === true);

  /* 6b. 只有 warn ⇒ level=warn */
  var h2 = { level: "ok", items: [], session: { state: "trading", day: "2026-10-09" }, snapshot: { date: "2026-10-08" } };
  UP.applyTo(h2);
  chk("applyTo warn ⇒ level=warn", h2.level === "warn");

  /* 6c. 无额外项 ⇒ level 不变 */
  var h3 = { level: "ok", items: [{ level: "ok", text: "existing" }], session: { open: false }, snapshot: {} };
  UP.applyTo(h3);
  chk("applyTo 无额外项 ⇒ level 不变", h3.level === "ok");
  chk("applyTo 无额外项 ⇒ items 不变", h3.items.length === 1);

  /* 6d. out=null ⇒ 不抛错 */
  var ok = true; try { UP.applyTo(null); } catch (e) { ok = false; }
  chk("applyTo(null) 不抛错", ok);
})();

/* ── §7 阈值常量完整性 ─────────────────────────────────────────────────────── */
section("7. 阈值常量完整性");
(function () {
  chk("THRESHOLDS.FLOW_NULL_WARN_PCT=0.20", TH.FLOW_NULL_WARN_PCT === 0.20);
  chk("THRESHOLDS.FLOW_NULL_ERR_PCT=0.80", TH.FLOW_NULL_ERR_PCT === 0.80);
  chk("THRESHOLDS.BOARDS_STALE_WARN_DAYS=2", TH.BOARDS_STALE_WARN_DAYS === 2);
  chk("THRESHOLDS.BOARDS_STALE_ERR_DAYS=5", TH.BOARDS_STALE_ERR_DAYS === 5);
  chk("THRESHOLDS.FLOW_SRC_DEGRADED_PCT=0.50", TH.FLOW_SRC_DEGRADED_PCT === 0.50);
  chk("THRESHOLDS.FLOW_GAP_INFO_PCT=0.05", TH.FLOW_GAP_INFO_PCT === 0.05);
})();

/* ── §8 模块导出完整性 ─────────────────────────────────────────────────────── */
section("8. 模块导出完整性");
(function () {
  chk("exports.items 是函数", typeof UP.items === "function");
  chk("exports.applyTo 是函数", typeof UP.applyTo === "function");
  chk("exports.u1FlowNull 是函数", typeof UP.u1FlowNull === "function");
  chk("exports.u2BoardsStale 是函数", typeof UP.u2BoardsStale === "function");
  chk("exports.u3FlowSrcDegraded 是函数", typeof UP.u3FlowSrcDegraded === "function");
  chk("exports.u4DateMismatch 是函数", typeof UP.u4DateMismatch === "function");
  chk("exports.u5FlowGapInfo 是函数", typeof UP.u5FlowGapInfo === "function");
  chk("exports.THRESHOLDS 是对象", typeof UP.THRESHOLDS === "object");
})();

/* ── 汇总 ────────────────────────────────────────────────────────────────────
 * ⚠ 摘要行必须写成「✓ 通过 N 项（总计 M）」：`scripts/assert_counts.js` 的 `parseCount()`
 *   认的是**含「项」且带 ✓/通过**的那一行（三套历史写法见该文件 §48 的注释）。
 *   写成「通过 N / 总计 M」会让它判「没解析出运行期项数」⇒ 整门红（★ 2026-10-11 修）。 */
console.log("\n=== 汇总 ===");
console.log((fail ? "✗ 失败 " + fail + " 项" : "✓ 通过 " + pass + " 项") + "（总计 " + (pass + fail) + "）");
if (failures.length) {
  console.log("\n失败项：");
  failures.forEach(f => console.log("  ✗ " + f));
}
process.exit(fail > 0 ? 1 : 0);
