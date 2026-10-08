/* =============================================================================
 * loop_cal_fresh.js — 收盘链产物**新鲜度**的日历感知判据（2026-10-08）
 *
 * 动机（实测）：2026-10-01~10-07 是**国庆休市**（交易日历 `dayStateOf` 逐日判为
 *   `state:"holiday"`，来源＝上交所《2026年部分节假日休市安排》），而 `picks_data.js` /
 *   `picks_log.json` / `leftside_watch.json` 停在 10-03 —— 它们记的 `barLast` 就是**休市前
 *   最后一个交易日** 2026-09-30。旧判据只量**墙上时钟**（`mtime` 到今天几天）⇒ 白送一个
 *   `chain.product-stale`（阈值 3 天）＋ 一个 `chain.step-lag`。代价实测：环路第 65/66/67 轮
 *   连报 `failed`，失败判据第一条都是「issue 消失：chain.step-lag」，第 66/67 轮还照这个信号
 *   去重跑 `leftside`（那一步的守卫每次正确地 SKIP）。
 *
 * ⚠ 口径（**核心一句**）：产物"新鲜" ＝ **从它写完到"现在"这一段里，一个已收盘的交易日都没有**。
 *   收盘链只在收盘后产出（各步守卫都是"本地 ≥15:05 且当天未生成"）⇒ 这个定义与生成链的节奏同源：
 *     · 长假期间：10-04~10-07 都是 `holiday`、10-03 是假期里的周六 ⇒ 10-03 写的产物**新鲜**（没人该在假期里写它）；
 *     · 周末写的、以及**今天还没到 15:05** 时今天也不算 ⇒ 同上；
 *     · 反过来：交易日里的老产物（例如今天 10:00 看一份 3 天前写的）⇒ 中间落下了已收盘的交易日 ⇒ **照旧过期**。
 *   ⚠ 反面（踩过两次，别再来第三次）：
 *     ① **不许**用"最后一个已收盘交易日"当**边界**去比 mtime —— 那会把"今天已开盘但还没收盘"这一段里
 *        任何老产物都判成新鲜（等于把整条超期判据关掉大半天），既有的 N262/N267 回归夹具当场被打红；
 *     ② **不许**用"写完之后有没有落下交易日"那种事后数数的口径 —— 它会在个股停牌/半天行情这类
 *        无法回放的情形上给出错答案。
 *
 * ⚠ 别的口径，别改"顺手"：
 *   ① **交易日的唯一真相源是 `trading_days.dayStateOf`**（节假日穷举表 → 周末 → 日线日历 → 判不了），
 *      本模块**不自己写第二份**节假日/周末逻辑。
 *   ② `isTradingDay` **不**用于这里：它只覆盖 640 根日线（到 2026-09-30），问 10-07 会返回 `null`；
 *      长假正好落在这个边界之外 —— 用它等于白修。`dayStateOf` 有公告年的穷举表，不受此限。
 *   ③ 判不了（`state:"unknown"`，如没公告的年份）按**偏向"会有交易"**计（那份产物仍算过期），
 *      并单独记 `unknownDays` —— 旧行为原样保留，不制造新的静默漏洞。
 *   ④ `ageDays`（墙上时钟）**一个字都不动**：它对用户是"这份产物是几号写的"，仍然是对的；
 *      错的只是拿它当"该不该催"的判据 ⇒ 判据看 `freshHoliday`。
 * ==========================================================================*/
"use strict";
const TD = require("../shared/trading_days.js");
const DAY_MS = 86400000;
const CLOSE_MIN = 15 * 60 + 5;              /* 与各步守卫同口径：本地 ≥15:05 才算收盘 */

/** `YYYYMMDD`（与 `trading_days.ymd` 同形；读不出 ⇒ null） */
const ymdOf = (t) => {
  const d = new Date(t);
  if (isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, "0");
  return String(d.getFullYear()) + p(d.getMonth() + 1) + p(d.getDate());
};
const isoOf = (s) => (typeof s === "string" && s.length === 8) ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : null;

/** 最后一个**已收盘**的交易日 15:05（时间戳）。
 *  ⚠ **不是判据**（判据是 `freshness` 的"这段跨度里有没有已收盘交易日"），只给**夹具/读数**用：
 *    测试要造一份"确实过期"的产物，就得把它摆在下一个已收盘交易日之前 —— 靠 `now - 3 天` 这种
 *    墙上时钟偏移在长假里会落到"假期中段"，那按口径就是**新鲜**的（2026-10-08 实测踩到）。
 *  @returns {number|null} 判不了（时钟坏 / 日历未公告）⇒ null */
function lastClose(nowMs, deps) {
  const dayState = (deps && deps.tradingDays) || ((d) => TD.dayStateOf(d));
  const now = new Date(nowMs);
  if (isNaN(now.getTime())) return null;
  const today = ymdOf(nowMs);
  const base = Date.parse(isoOf(today) + "T15:05:00");
  if (isNaN(base)) return null;
  const st = (dayState(now) || {}).state;
  if (st === "trading" && (now.getHours() * 60 + now.getMinutes()) >= CLOSE_MIN) return base;   /* 今天已收盘 */
  /* 从"昨天 15:05"往回退（不能用今天：它还没收盘，`state` 同样是 trading ⇒ 会把边界算到今天） */
  for (let t = base - DAY_MS, i = 0; i < 400; i++, t -= DAY_MS) {
    const s = (dayState(new Date(t)) || {}).state;
    if (s === "trading") return t;
    if (s === "unknown") return null;
  }
  return null;
}

/** 一步产物按**交易日**算有多旧。纯函数、可注入交易日历。
 *  @param {number} mtimeMs 产物 mtime
 *  @param {number} nowMs   观测时刻
 *  @param {object} [deps]  测试注入面：`{ tradingDays }`
 *  @returns {{tradingAgeDays:number|null, ageDays:number|null, freshHoliday:boolean, stepsSince:number, unknownDays:number}} */
function freshness(mtimeMs, nowMs, deps) {
  const o = deps || {};
  const dayState = o.tradingDays || ((d) => TD.dayStateOf(d));
  const raw = (nowMs - mtimeMs) / DAY_MS;
  const base = { tradingAgeDays: null, ageDays: isFinite(raw) ? Math.round(raw * 10) / 10 : null, freshHoliday: false, stepsSince: 0, unknownDays: 0 };
  const fromYmd = ymdOf(mtimeMs), isoFrom = isoOf(fromYmd);
  if (isoFrom == null || !isFinite(raw)) return base;        /* 时钟读不出 ⇒ 不硬判（退回旧口径） */
  /* 逐**自然日**走一遍，问日历：从产物写完到"现在"这一段里，**有没有一个已收盘的交易日**。
   *   · 有 ⇒ 这份产物本该在那天收盘后被刷新却没有 ⇒ **过期**（照旧按墙上时钟比阈值）；
   *   · 没有 ⇒ 它写的就是最近那个交易日之后的状态（长假 / 周末 / 今天还没到 15:05）⇒ **新鲜**。
   * ⚠ 一天的"已收盘"判定：**今天**要过 15:05 才算，**过去的日子**一整天都算（当天的收盘早过了）。
   * ⚠ 判不了（`state:"unknown"`）⇒ 记 `unknownDays` 并按"会有交易"计 —— 偏向"可能有交易日落下"，
   *   即**旧行为原样保留**，绝不制造"以后再也不报超期"的静默漏洞（负向用例钉着这一格）。 */
  let stepsSince = 0, unknownDays = 0;
  let day = Date.parse(isoFrom + "T12:00:00");
  const isToday = ymdOf(nowMs) === fromYmd;
  const nowDate = new Date(nowMs);
  const todayClosed = (nowDate.getHours() * 60 + nowDate.getMinutes()) >= CLOSE_MIN;
  for (let guard = 0; guard < 400; guard++) {
    day += DAY_MS;
    if (day > nowMs) break;
    const d = new Date(day), st = (dayState(d) || {}).state;
    if (st === "unknown") unknownDays++;
    const closed = (st === "trading") || (st === "unknown");
    if (closed && !(isToday && !todayClosed && ymdOf(d.getTime()) === ymdOf(nowMs))) stepsSince++;
  }
  return {
    tradingAgeDays: isFinite(Math.floor(raw)) ? Math.max(0, Math.floor(raw)) : null,   /* 读数：整自然日数（墙上时钟口径，与 ageDays 同源） */
    ageDays: base.ageDays,
    freshHoliday: stepsSince === 0,
    stepsSince: stepsSince,
    unknownDays: unknownDays
  };
}

/** 判据用的年龄：拿得到 `tradingAgeDays` 就用它，拿不到退回 `ageDays`（读数缺失时**不许**当"新鲜"） */
const ageFor = (it) => (it && it.tradingAgeDays != null) ? it.tradingAgeDays : (it ? it.ageDays : null);

module.exports = { freshness, lastClose, ageFor, ymdOf, DAY_MS };
