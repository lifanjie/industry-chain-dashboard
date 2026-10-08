#!/usr/bin/env node
/* =============================================================================
 * test_loop_cal_fresh.js — 收盘链产物新鲜度的**日历感知判据**（2026-10-08 新开）
 *
 * 为什么另起一套：`src/core/loop_cal_fresh.js` 是这一格判据的**唯一实现**，而 `loop_observe.js`
 *   贴死长度棘轮（§0 的纪律：热点文件只许拆分、不许加长）⇒ 新逻辑落进新模块，本文件守它。
 *   顺手补上的是**一条真缺陷**（不是"为过门加测试"）：
 *     实测（真数据）2026-10-04~10-07 是**国庆休市**，`picks_data.js` / `picks_log.json` /
 *     `leftside_watch.json` 停在 10-03 —— 它们记的 `barLast` 就是休市前最后一个交易日 2026-09-30。
 *     旧判据（`ageDays = 墙上时钟 ≥ 3 天`）白送 `chain.product-stale` ＋ `chain.step-lag`，
 *     代价是环路第 65/66/67 轮连报 `failed`（失败判据第一条都是「issue 消失：chain.step-lag」），
 *     第 66/67 轮还照这个信号去重跑 `leftside`（那一步的守卫每次正确地 SKIP）。
 *
 * 口径三问（本仓纪律）：
 *   ① **何谓"新鲜"**：产物写完之后**没有落下任何交易日** ⇒ 它记的就是最近那个交易日（休市/周末/未到收盘都算这一档）。
 *   ② **为什么不用 `trading_days.isTradingDay`**：它只覆盖 640 根日线（到 2026-09-30），问 10-07 返回 `null`
 *      —— 长假正好落在这个边界之外，用它等于白修。`dayStateOf` 有公告年的**穷举**休市表，不受此限。
 *   ③ **判不了时偏向谁**：偏"会有交易"（`unknownAsTrading` 默认 true）⇒ **旧行为原样保留**，
 *      绝不制造"以后再也不报超期"的静默漏洞（下面 N2/N3 两条负向用例钉的就是这一格）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const DG = require(P("src", "core", "loop_diag.js"));
const CF = require(P("src", "core", "loop_cal_fresh.js"));
const H = F.makeHarness("Loop Engineering · 产物新鲜度的交易日历口径");
const chk = H.chk, sec = H.sec;

H.begin();

/* 观测时刻固定：2026-10-08 01:20 (+08) —— 国庆长假刚结束、节后首个交易日（10-08）**还没到收盘**。
 * ⚠ 判据不许依赖真钟（本仓规矩：日历与时钟都可注入），否则这一套在别的日子会自己变红。 */
const NOW = Date.parse("2026-10-08T01:20:00+08:00");
const ms = (s) => Date.parse(s + "+08:00");

sec("N0 · 夹具前提：既有回归套件（N262/N267）造「老产物」时贴的**假想观测时刻**必须贴日历");
/* 为什么这一条在我的套件里：`test/test_loop_calendar.js` 撞 `lint` 的 **800 行硬上限**（不许再加长），
 * 而 N262/N267 的夹具要用「最后一个已收盘交易日」当锚 —— 那件事与本节是同一格判据（同一个模块），
 * 所以守卫放这里，`test_loop_calendar.js` 只 require 结果（不自己算第二份日历）。
 * 判据：`lastClose` 判得出、锚点在它之后、且**早于真钟**（否则夹具会造「未来」的产物）。 */
const LC = CF.lastClose(Date.now());
const FIX_NOW = (LC == null) ? (Date.now() - 2 * 3600000) : Math.max(LC + 5 * 60000, Date.now() - 2 * 3600000);
chk("★ N0：`lastClose` 判得出；`FIX_NOW`（过了收盘、又落在真钟之前 2 小时）既**晚于**它、又**早于**真钟（夹具的两条硬前提）",
  LC != null && FIX_NOW > LC && FIX_NOW < Date.now(),
  "lastClose=" + (LC && new Date(LC).toISOString()) + " · fixNow=" + new Date(FIX_NOW).toISOString() + " · realNow=" + new Date().toISOString());
chk("★ N0 负向（守卫不许空转）：「最后一个已收盘交易日之后写的」**不等于**新鲜 —— 交易日里写的老产物照样过期（这正是被打红两次的那条错口径）",
  CF.freshness(ms("2026-09-28T11:00:00"), NOW).freshHoliday === false,
  "09-28 写的产物在 10-08 看 ⇒ freshHoliday=" + CF.freshness(ms("2026-09-28T11:00:00"), NOW).freshHoliday);

sec("N1 · 休市不白报：这一段跨度里**一个已收盘的交易日都没有** ⇒ `freshHoliday`");
const holiday = CF.freshness(ms("2026-10-03T19:07:17"), NOW);   /* ← 真数据的 mtime（leftside_watch.json） */
chk("★ N1（真数据 mtime）：10-03 写的产物到 10-08 看 —— 墙上时钟 4.6 天，但跨度里**没有已收盘交易日** ⇒ `freshHoliday=true`",
  holiday.ageDays > 4 && holiday.freshHoliday === true && holiday.stepsSince === 0,
  JSON.stringify(holiday));
const midHoliday = CF.freshness(ms("2026-10-05T10:00:00"), NOW);
chk("★ N1：长假中段（10-05）写的产物同样新鲜（10-04~10-07 逐日都是 `holiday`，不是「过了 3 天」）",
  midHoliday.freshHoliday === true && midHoliday.unknownDays === 0, JSON.stringify(midHoliday));
const weekend = CF.freshness(ms("2026-10-03T10:00:00"), NOW);   /* 10-03 是长假里的周六：表在周末之前判 ⇒ holiday */
chk("★ N1：长假里的周六周日算**假期**（不是「周末」）—— `dayStateOf` 的既有口径，本模块不另判",
  weekend.freshHoliday === true, JSON.stringify(weekend));

sec("N2 · 负向（守卫不许空转）：**真跨过了交易日** ⇒ 照旧算超期，长假豁免不许把它一起放过");
const missed2 = CF.freshness(ms("2026-09-28T11:00:00"), NOW);   /* 09-29、09-30 两个交易日；10-01~10-07 休市 */
chk("★ N2：09-28 写的产物 ⇒ `freshHoliday=false`、`stepsSince=2`（它确实落下了 09-29 与 09-30 两个交易日没更新）",
  missed2.freshHoliday === false && missed2.stepsSince === 2, JSON.stringify(missed2));
const weekendOnly = CF.freshness(ms("2026-09-27T10:00:00"), NOW);   /* 09-27 周日；09-28/29/30 三个交易日 */
chk("★ N2：周末写的产物 ⇒ 照样过期、`stepsSince=3`（周末不算交易日，但后面的交易日一天都不许漏）",
  weekendOnly.freshHoliday === false && weekendOnly.stepsSince === 3, JSON.stringify(weekendOnly));
chk("★ N2（判据的钳口）：`ageFor()` 在拿得到 `tradingAgeDays` 时**必须**用它，不许退回墙上时钟（否则判据会两套口径）",
  CF.ageFor(Object.assign({ ageDays: 99 }, holiday)) === holiday.tradingAgeDays &&
  CF.ageFor(Object.assign({ ageDays: 99 }, missed2)) === missed2.tradingAgeDays,
  "holiday=" + CF.ageFor(Object.assign({ ageDays: 99 }, holiday)) + " · missed=" + CF.ageFor(Object.assign({ ageDays: 99 }, missed2)));

sec("N3 · 判不了（日历未覆盖的年份 / 坏输入）时**偏向「会有交易」**，不许静默变新鲜");
const far = CF.freshness(ms("2099-01-01T10:00:00"), ms("2099-01-06T10:00:00"));
chk("★ N3：2099 年（无公告 ⇒ `state:\"unknown\"`，周末仍是 `weekend`）⇒ `unknownDays>0` 要点名，且判不了的那些按「会有交易」计 ⇒ **不算新鲜**",
  far.freshHoliday === false && far.unknownDays >= 2, JSON.stringify(far));
const injected = CF.freshness(ms("2026-10-03T19:07:17"), NOW, { tradingDays: () => ({ state: "unknown" }) });
chk("★ N3：注入一份「全判不了」的日历 ⇒ 按「每天都是交易日」计 ⇒ `freshHoliday=false`（判不了**绝不**等于新鲜）",
  injected.freshHoliday === false && injected.unknownDays > 0, JSON.stringify(injected));
chk("★ N3：`mtime` 读不出（NaN）⇒ 三格都不硬判（`tradingAgeDays=null`、`freshHoliday=false`、`ageDays=null`）",
  (() => { const b = CF.freshness(NaN, NOW); return b.tradingAgeDays === null && b.freshHoliday === false && b.ageDays === null; })(),
  JSON.stringify(CF.freshness(NaN, NOW)));

sec("N4 · 接线：观测层的 `stale`/`lagging` 按交易日判，而 `ageDays`（墙上时钟）**一个字都不许改**");
/* 夹具：一步的产物写在国庆中段（10-03），墙上时钟 5 天 ⇒ 旧口径必报 stale（阈值 3）＋ lag（阈值 1.5）。
 * ⚠ `now` 与 `products.newest` 都要用同一个固定钟，否则判据会跟着真钟漂。 */
const HOLIDAY_MT = ms("2026-10-03T19:07:17");
const obsHoliday = F.dayObs({
  now: NOW,
  products: {
    newest: HOLIDAY_MT, newestKey: "bars",
    items: [{ key: "bars", label: "日线", products: [], missing: [], newest: HOLIDAY_MT, ageDays: 4.3, lagDays: 4.3, fresh: CF.freshness(HOLIDAY_MT, NOW) }],
    missing: [], stale: [], lagging: [], laggingPending: []
  }
});
const obsFresh = Object.assign({}, obsHoliday, { products: Object.assign({}, obsHoliday.products, { stale: [], lagging: [] }) });
const diagFresh = DG.diagnose(obsFresh, Object.assign({}, F.CTX_OK, { withPicks: false })).issues;
chk("★ N4：观测层已把 `freshHoliday` 的步骤从 `stale`/`lagging` 里剔掉 ⇒ 诊断里**没有** `chain.product-stale` / `chain.step-lag`",
  !diagFresh.filter(i => i.id === "chain.product-stale" || i.id === "chain.step-lag").length,
  JSON.stringify(diagFresh.map(i => i.id)));
const obsStale = Object.assign({}, obsHoliday, { products: Object.assign({}, obsHoliday.products, { stale: ["bars"], lagging: ["bars"] }) });
const diagStale = DG.diagnose(obsStale, Object.assign({}, F.CTX_OK, { withPicks: false })).issues;
const st = diagStale.filter(i => i.id === "chain.product-stale")[0];
chk("★ N4：真超期（注入 `stale:[\"bars\"]`）时，证据里**两个数都印**（墙上时钟 4.3 天 ＋ 交易日 4 天）",
  !!st && /4\.3 天/.test(st.evidence) && /交易日 4 天/.test(st.evidence), st && st.evidence);
chk("★ N4 负向（判据保留）：真老（09-15 写的，距今 23 天）照样满足 `chain.product-ancient`（阈值 7）—— 新口径只抬高**闸门**（`freshHoliday`），没有把年龄判据本身变松",
  CF.ageFor(CF.freshness(ms("2026-09-15T10:00:00"), NOW)) >= 7 && CF.ageFor(holiday) < 7,
  "09-15 写 ⇒ " + CF.ageFor(CF.freshness(ms("2026-09-15T10:00:00"), NOW)) + " 天 · 10-03 写 ⇒ " + CF.ageFor(holiday) + " 天");

/* ⚠ `H.done()` 会 `process.exit` ⇒ 必须在最后一句。 */
H.done();
