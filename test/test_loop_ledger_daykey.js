#!/usr/bin/env node
/* =============================================================================
 * test_loop_ledger_daykey.js — `staleTradingItem` 的**日键必须按本地日**（凌晨跑不许假警报）
 *
 * 为什么单独一条（2026-10-04 实测的真缺陷）：
 *   `staleTradingItem` 判的是"自最近一轮之后有几个**交易日**没跑"。它比对的 `dates` / `bound` 都是
 *   **本地日**（定时器注释写的是 `Mon..Fri 15:40`，北京时），但 `runDay` 原来是
 *   `new Date(t).toISOString().slice(0,10)` —— 那是 **UTC 日**。凌晨那次跑（本地 00:00~07:59）的
 *   UTC 日**少一天**，于是"当天 16:40 之后"再查时，**已经是本轮那天**的那一天会被算成"漏跑的交易日"。
 *   实测决定性格子：`lastAt=2026-10-02T00:30+08:00` + `now=2026-10-02T18:00+08:00`
 *     · 修前（UTC 日 `20261001`）⇒ **报**「已完整走过 1 个交易日却没跑」  ← 而那 1 天就是本轮自己
 *     · 修后（本地日 `20261002`）⇒ `null`
 *   ⚠ 为什么另开套件：`test_loop_ledger_facts.js` / `test_loop_ledger_view.js` **都贴死 800 行硬上限**。
 * 判据：① 决定性格子必须不报；② 白天/深夜跑同样不报（本地与 UTC 同日那几种）；③ **真该报的仍要报**
 *   （隔了一个完整交易日没跑 ⇒ 必须报，别把修复做成"什么都不报"）；④ 反空转：把日键换回 UTC 必须能**重现**假警报。
 * ==========================================================================*/
"use strict";
const path = require("path");

/* ★ N260：环路套件必须走共享夹具的 `H`（`chk`/`sec`/`done`）——独立写一套会被 N260 判"没有 H.done()"。
 *   `done()` 里是 `process.exit`，所以**它必须是最后一句**，之后的断言都是死代码。 */
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · 台账日键（本地日 vs UTC）");
const chk = H.chk, sec = H.sec;

const DIR = path.resolve(__dirname, "..");
const LB = require(path.join(DIR, "src", "core", "loop_ledger.js"));
const stT = LB.staleTradingItem;

sec("1. `staleTradingItem` 的日键必须按**本地日**");

/* 日历：连续几个交易日（含跨周末），边界给到最后一天 */
const CAL = ["20260929", "20260930", "20261001", "20261002", "20261005"];
const BOUND = "20261005";
const ms = s => Date.parse(s);

/* ① 决定性格子：凌晨跑（本地 10-02 / UTC 10-01）+ 当天 16:40 之后再查 ⇒ **不许报** */
const r1 = stT(CAL, BOUND, "2026-10-02T00:30:00+08:00", ms("2026-10-02T18:00:00+08:00"));
chk("① ★ 凌晨跑（本地 10-02 · UTC 10-01）+ 当天 18:00 查 ⇒ **不报**（那 1 天就是本轮自己）",
  r1 === null, r1 ? "**报了**：" + String(r1).slice(0, 60) : "null ✓");

/* ② 同一轮、更晚再查（次日 17:00）⇒ 真该报 1 天（10-02 之后只剩 10-05 没走完 ⇒ 0；故这里用 10-05 18:00 才报） */
const r2 = stT(CAL, BOUND, "2026-10-02T00:30:00+08:00", ms("2026-10-05T18:00:00+08:00"));
chk("② 同一轮、到 **10-05 18:00** 再查 ⇒ **报**（10-05 已走完而没跑）—— 修复没做成「什么都不报」",
  typeof r2 === "string" && /1 个/.test(r2), r2 ? String(r2).slice(0, 52) : "**没报**（过度修复）");

/* ③ 白天跑 / 深夜跑：本地日与 UTC 日相同那两种 ⇒ 都不报（正常节奏不许被误报） */
const r3a = stT(CAL, BOUND, "2026-10-02T15:40:00+08:00", ms("2026-10-02T18:00:00+08:00"));
const r3b = stT(CAL, BOUND, "2026-10-02T22:40:00+08:00", ms("2026-10-03T10:00:00+08:00"));
chk("③ 白天跑（15:40）/ 深夜跑（22:40）⇒ 都不报（本地与 UTC 同日那两种）",
  r3a === null && r3b === null, "白天=" + JSON.stringify(r3a) + " · 深夜=" + JSON.stringify(r3b));

/* ④ ★ 反空转（不改仓库）：把日键换回 **UTC** 必须能**重现**假警报 ⇒ 证明①不是"恒不报" */
const judge = (dates, calLast, runDay, nowMs) => {
  const bound = String(calLast).replace(/\D/g, "").slice(0, 8);
  let n = 0;
  for (const d of dates) {
    const s = String(d).replace(/\D/g, "").slice(0, 8);
    if (s.length !== 8 || s > bound || s <= runDay) continue;
    const end = Date.parse(s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) + "T16:40:00+08:00");
    if (!isFinite(end) || end > nowMs) continue;
    n++;
  }
  return n <= 0 ? null : "走过 " + n + " 个交易日没跑";
};
const nowCell = ms("2026-10-02T18:00:00+08:00");
const asLocal = judge(CAL, BOUND, "20261002", nowCell);            /* 与修复后的 runDay 同口径 */
const asUtc = judge(CAL, BOUND, "20261001", nowCell);              /* 修复前的 runDay */
chk("④ ★ 反空转：同一格子，日键取**本地** ⇒ 不报；取 **UTC** ⇒ **报**（即①确实在判日键，不是恒 null）",
  asLocal === null && asUtc !== null, "本地=" + JSON.stringify(asLocal) + " · UTC=" + JSON.stringify(asUtc));

/* ⑤ 日键换实现**不许放宽失败分支**：`lastAt` 读不出来时仍须"不判"（同 §N73 / N12 的老纪律）——
 *   这一条与日键无关，但正因为它就在同一个函数里，换日键最容易顺手把早退分支碰坏。 */
chk("⑤ `lastAt` 坏 / 缺 ⇒ **不判**（换日键不许把这条早退分支碰坏）",
  stT(CAL, BOUND, "not-a-time", ms("2026-10-02T18:00:00+08:00")) === null &&
  stT(CAL, BOUND, "", ms("2026-10-02T18:00:00+08:00")) === null &&
  stT(CAL, BOUND, null, ms("2026-10-02T18:00:00+08:00")) === null,
  "坏 / 空串 / null 三种都 null ✓");

/* ★ N260：`H.done()` 必须是**最后一句**（它里面是 process.exit）——它之后不许再有断言 */
H.done();
