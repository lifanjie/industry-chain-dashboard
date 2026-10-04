#!/usr/bin/env node
/* =============================================================================
 * test/_coverage_ratio.js — 「一天算不算覆盖不足」的**比例**：三处实现的一致性探针
 *
 * 为什么单独一个测试辅助模块（2026-10-04）：
 *   这个比例出现在**三处** —— ① `history_backfill.js` 写 `snap.partial`（`count < pool.length * 0.95`）；
 *   ② `history_core.js`（多日对比据此跳过该日）；③ `snapshot_health.js` ⑥（健康面据此报
 *   「N/M 天覆盖不足」，**用户直接读到**）。三处只要有一处漂，用户就会遇到
 *   「多日对比跳过了这天、而健康面说它没问题」（与历史上徽章 489 vs 491 那一类同族）。
 *   ⇒ 把"抠这三个字面比例并比对"收成一个模块，`test_dashboard.js` 里只留一行调用
 *   （`test_dashboard.js` 贴死长度棘轮 3145+5，加不了 20 多行 —— 按纪律**拆出去**，不抬棘轮）。
 *
 * ⚠ 必须精确定位**历史那条**：`snapshot_health.js` 里还有**另一条**用 `0.9` 的判据 ——
 *   第 88 行是**当前快照**的覆盖分级（`< 90%` = error、`90%~100%` = warn），与"历史某天算不算覆盖不足"
 *   不是一回事。第一版正则把它抓了进来、于是判负并显示 `snapshot_health=0.9` ⇒ 判据先抓出了作者的误读。
 *
 * 判据（三段式，2026-10-04 实测）：
 *   ① 原样 ⇒ 三处都是 `0.95`、判过；② 把 `history_core` 改成 `0.9` ⇒ **判负**（显示 `history_core=0.9`）；
 *   ③ 还原后逐字节一致、再审通过。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");

/** 抠出三处比例字面量；读不到 ⇒ 返回 null（**不猜**）。 */
function ratios(root) {
  const grab = (rel, re) => {
    try { return (fs.readFileSync(path.join(root, rel), "utf8").match(re) || [])[1] || null; }
    catch (e) { return null; }
  };
  return {
    backfill: grab("src/server/history_backfill.js", /count < pool\.length \* ([0-9.]+)/),
    historyCore: grab("src/core/history_core.js", /n < pool \* ([0-9.]+)/),
    health: grab("src/core/snapshot_health.js", /x\.count < x\.pool \* ([0-9.]+)/),
  };
}

/** 三处是否一致（且**都读到了** —— 读不到不算一致，也不许当成通过）。 */
function consistent(root) {
  const r = ratios(root);
  return { r: r, ok: !!r.backfill && r.backfill === r.historyCore && r.historyCore === r.health };
}

module.exports = { ratios: ratios, consistent: consistent };
