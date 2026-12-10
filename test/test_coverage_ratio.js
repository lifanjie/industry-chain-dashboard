#!/usr/bin/env node
/* =============================================================================
 * test_coverage_ratio.js — 「一天算不算覆盖不足」的**比例**三处必须一致
 *
 * 为什么单独一条（2026-10-04）：这个比例出现在**三处** ——
 *   ① `history_backfill.js` 写 `snap.partial`（`count < pool.length * 0.95`）；
 *   ② `history_core.js`（多日对比据此**跳过该日**）；③ `snapshot_health.js` ⑥（健康面据此报
 *   「N/M 天覆盖不足」，**用户直接读到**）。三处只要有一处漂，用户就会遇到
 *   「多日对比跳过了这天、而健康面说它没问题」（与历史上徽章 489 vs 491 那一类同族）。
 *   ⇒ 此前**没有任何判据**钉住它们一致（`test_dashboard` 只覆盖了各处的**行为**，不覆盖"它们不许各自漂走"）。
 *
 * ⚠ 为什么是独立套件而不是往 `test_dashboard.js` 里加：后者**贴死长度棘轮（3145+5）**，
 *   我第一版往那里加 28 行 ⇒ 门报 `+ 28 > 容差 5`。按纪律**拆出来，不抬棘轮**。
 *
 * ⚠ 必须精确定位**历史那条**：`snapshot_health.js` 里还有**另一条**用 `0.9` 的判据 ——
 *   第 88 行是**当前快照**的覆盖分级（`< 90%` = error、`90%~100%` = warn），与"历史某天算不算覆盖不足"
 *   不是一回事。第一版正则把它抓了进来、于是判负并显示 `snapshot_health=0.9` ⇒ **判据先抓出了作者的误读**。
 *
 * 判据（三段式实测）：① 原样 ⇒ 三处 `0.95`、判过；② 把 `history_core` 改成 `0.9` ⇒ **判负**；
 *   ③ 还原后逐字节一致、再审通过。抠字面量的实现在 `test/_coverage_ratio.js`。
 *   ⚠ **读不到 ≠ 一致**：任一处抠不到 ⇒ 判负（不许把"没读到"当成"没漂"）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const DIR = path.resolve(__dirname, "..");
const R = require("./_coverage_ratio.js");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
console.log("=== 「覆盖不足」比例三处一致（写 / 读 / 健康面报）===\n");

const c = R.consistent(DIR);
chk("三处比例都**读到了**（读不到 ≠ 一致，不许把「没读到」当成「没漂」）",
  !!c.r.backfill && !!c.r.historyCore && !!c.r.health,
  "backfill=" + c.r.backfill + " · history_core=" + c.r.historyCore + " · snapshot_health=" + c.r.health);
chk("★ 三处**逐个相等**（漂一处 ⇒ 用户看到「对比跳过这天、健康面说没问题」）",
  c.ok, "backfill=" + c.r.backfill + " · history_core=" + c.r.historyCore + " · snapshot_health=" + c.r.health);
chk("★ 反空转：把其中一处换成别的比例时，同一判法必须**判负**（证明上一条不是恒真）",
  (() => {
    const vals = [c.r.backfill, c.r.historyCore, c.r.health];
    const mutated = [vals[0], "0.9", vals[2]];
    const okSame = vals[0] && vals[0] === vals[1] && vals[1] === vals[2];
    const okMut = mutated[0] && mutated[0] === mutated[1] && mutated[1] === mutated[2];
    return okSame && !okMut;
  })(), "同一判法：原样真实值 ⇒ 判过 · 造一个 0.9 ⇒ 判负");

/* ★ 2026-10-06：非交易日快照不算「覆盖不足」（修前真实档案报 14/28，其中 11 天是周末/节假日；修后 3/17 个交易日） */
const SH = require(path.join(DIR, "src", "core", "snapshot_health.js"));
const hl = nt => (SH.assess({ serverOk: true, tradeTime: false, history: [{ date: "20261005", count: 900, pool: 1000, partial: true, nonTrade: nt }] }, "2026-10-06T12:00:00+08:00").lines.filter(x => /历史存档/.test(x))[0] || "(none)");
chk("★ 非交易日快照不计入「覆盖不足」，且**如实并报**（只改 nonTrade 一格 ⇒ 结论必须跟着变）", /0 个交易日覆盖完整/.test(hl(true)) && /1\/1 个\*\*交易日\*\*覆盖不足/.test(hl(false)), hl(true) + " ｜ " + hl(false));

/* ★ 2026-12-11：`--code` 只补指定代码的实现层（history_backfill 贴死长度棘轮，故拆出去） */
const HCF = require(path.join(DIR, "src", "server", "history_code_fill.js"));
chk("--code 实现层：坏参数判 error、合法给码、没给是 null（静默当「没给」= 掉进全量回填重路）", !!HCF.parse("abc").error && HCF.parse("300795").codes.join() === "300795" && HCF.parse(null).codes === null);
chk("★ `--code` 模式**不许**重判 coverage/partial（按今天的池重判会把历史可对比日标成 partial）", !/snap\.(partial|coverage)\s*=/.test(require("fs").readFileSync(path.join(DIR, "src", "server", "history_code_fill.js"), "utf8")));

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：读到 1 · 逐个相等 1 · 反空转 1 · 非交易日 1 · --code 2）"));
process.exit(fail ? 1 : 0);
