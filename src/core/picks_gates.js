/* =============================================================================
 * picks_gates.js — 门槛层：硬性剔除 + **可成交性**（P2 第 10 步从 picks_core.js 拆出，79 行）
 *
 * 内容（原样搬运，逐字节未改）：`hasOHLC`（有没有开高低）· `lockedAt`（一字板：开=高=低）·
 *   `entryOpenAt`（次日开盘能不能买到）· `gatesOf`（硬性剔除 + 一日/中期约束，输出 failCls）·
 *   `passes`（兼容旧调用点）。
 *
 * 为什么这么切：这五个符号回答的是**同一个问题** ——「这只票今天到底能不能买」：
 *   硬性剔除（ST/退市/质量 D/科创板）与可成交性（一字板 / 次日开盘即涨停 / 成交额）必须放在一起看，
 *   否则又会出现"回测里买得到、实盘里买不到"。`--group=…` 量出「② = 0」、③ 只有 `CFG`。
 *
 * ★ 依赖注入：`CFG`（对象本身）+ `limitOf`（涨跌停幅度，它是 `picks_admit` 的符号；
 *   宿主已持有同名别名，所以这里按 ③b 的清单注入而不是 require 回另一个拆分模块 ——
 *   注入项会在 `init` 里被校验，漏了立刻抛错而不是静默用 undefined 去比大小）。
 * ==========================================================================*/
"use strict";

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null, limitOf = null;
const REQUIRED = ["CFG", "limitOf"];
const depValue = { CFG: () => CFG, limitOf: () => limitOf };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  if (deps.limitOf) limitOf = deps.limitOf;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_gates.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}

/* ============================================================================
 * 短线成交性（需要 OHLC —— 只有服务端长历史 daily_bars_long.js 有；短历史回退时一律记 skipped）
 *
 * 为什么短线必须做这三件事：日频选股默认"以收盘价成交"，但短线的一阶摩擦是
 *   ① 次日开盘可能已经涨停 → 根本买不到
 *   ② 持有期内跌停一字 → 卖不掉，持有天数被迫延长
 *   ③ 一字板（开=高=低）→ 当天既不可能是买点也不可能是卖点
 * 不做这三件事，回测会系统性地把"买不到的票"的收益算进去，短线口径下偏差最大。
 * ==========================================================================*/
function hasOHLC(bars, code) {
  const b = bars ? bars[code] : null;
  return !!(b && Array.isArray(b.o) && Array.isArray(b.h) && Array.isArray(b.l) &&
    b.o.length === b.c.length && b.h.length === b.c.length && b.l.length === b.c.length);
}
/* 一字板：开=高=低（全天锁死在一个价位）。dir="up"/"down" 限定方向，其余为任一方向。
 * 返回 true/false；无 OHLC 或数据不足返回 null（调用方必须区别对待，不能当成 false）。 */
function lockedAt(bars, code, dayIdx, dir) {
  const b = bars ? bars[code] : null;
  if (!hasOHLC(bars, code) || dayIdx < 1 || dayIdx >= b.c.length) return null;
  const o = b.o[dayIdx], h = b.h[dayIdx], l = b.l[dayIdx], prev = b.c[dayIdx - 1];
  if (o == null || h == null || l == null || !(prev > 0)) return null;
  if (Math.abs(h - l) > 1e-9) return false;
  const pct = (o / prev - 1) * 100, lim = limitOf(code) - 0.6;
  if (dir === "up") return pct >= lim;
  if (dir === "down") return pct <= -lim;
  return Math.abs(pct) >= lim;
}
/* 次日开盘入场：给价格与可成交性。开盘价已在涨停 → 挂单排在前面的量无法估计，
 * 保守按"买不到"处理（这会让回测**变差**，正是我们要的方向）。 */
function entryOpenAt(bars, code, dayIdx) {
  const b = bars ? bars[code] : null;
  if (!b || !hasOHLC(bars, code)) return { ok: false, price: null, why: "无 OHLC" };
  if (dayIdx + 1 >= b.c.length) return { ok: false, price: null, why: "无次日数据" };
  const o = b.o[dayIdx + 1], prev = b.c[dayIdx];
  if (o == null || !(prev > 0)) return { ok: false, price: null, why: "开盘价缺失" };
  if ((o / prev - 1) * 100 >= limitOf(code) - 0.6) return { ok: false, price: o, why: "次日开盘即涨停，买不到" };
  return { ok: true, price: o, why: null };
}
/* 入场**计划价可行性**：止盈/止损线按规则原意锚在**信号日收盘**，若**次日开盘**已跨过其中一条
 * ⇒ 这笔「次日开盘买入」一建仓就该平（不可成交的那一类）。只做**标记**，不改排序/名单、不引入新参数；计数见 roadmap §一百九十六。 */
function entryRiskOf(bars, code, dayIdx) {
  const h = CFG.PROFILES.short.hold || { takePct: 8, stopPct: -4 }, b = bars ? bars[code] : null;
  if (!b || !b.c || !b.o || !(dayIdx >= 0) || !(b.c[dayIdx] > 0) || !(b.o[dayIdx + 1] > 0)) return null;
  const c = b.c[dayIdx], o = b.o[dayIdx + 1], take = c * (1 + h.takePct / 100), stop = c * (1 + h.stopPct / 100);
  return (o < take && o > stop) ? null : { gapPct: Math.round((o / c - 1) * 10000) / 100, level: o >= take ? "tookTake" : "tookStop", note: "次日开盘已跨过" + (o >= take ? "止盈 +" + h.takePct + "%" : "止损 " + h.stopPct + "%") + "线" };
}
function gatesOf(m, opts) {
  const o = opts || {};
  const F = CFG.FILTER;
  const out = { pass: false, fails: [], failCls: [], checked: [], skipped: [] };
  const fail = (label, cls) => { out.fails.push(label); out.failCls.push(cls); };
  if (!m) { fail("无数据", "data"); return out; }
  /* —— 硬性剔除（v1 沿用，可回放） —— */
  if (m.price == null || !(m.price > 0)) fail("价格非法", "data");
  if (/ST|退/.test(m.name || "")) fail("ST/退市", "perm");
  if (m.grade === "D") fail("质量 D", "mid");
  if (F.excludeStar) {
    if (/^(688|689)/.test(m.code || "")) fail("科创板688/689", "perm");
    out.checked.push("科创板688/689");
  }
  const lt = limitOf(m.code);
  if (m.chg1 != null && m.chg1 >= lt - 0.6) fail("当日接近涨停", "day");
  out.checked.push("ST/退/价格/质量D/涨停");
  /* —— 盘子**不再做门槛**：大盘股是最好成交的，"只想做中小盘"是风格偏好而不是
   *    可成交性问题。把它当硬门槛会静默砍掉近两成股票池（实测 3173/16632）。
   *    风格以 sizeBand 标签呈现，选择权留给使用者。 —— */
  /* —— 一字涨停（开=高=低 且涨停）→ 当天买不到；这在**短线**里是硬约束，不能当买点推 —— */
  if (m.lockedUp === true) fail("一字涨停（当日买不到）", "day");
  else if (m.lockedUp === false) out.checked.push("一字板可买性");
  else out.skipped.push("一字板可买性（无 OHLC）");
  /* —— 成交额下限（可成交性）：回放只有 v 覆盖的那几天算得出 —— */
  if (m.amountYi != null) {
    out.checked.push("成交额下限");
    if (m.amountYi < F.amountMinYi) fail("成交额 " + m.amountYi + " 亿 < " + F.amountMinYi + "亿", "day");
  } else out.skipped.push("成交额下限");
  /* —— 股性下限**已不再是门槛**：character_data 只有当前值 → 它只能实盘生效，
   *    那正是"回测里没有、实盘里有"的缺陷。s30 继续展示，不再过滤。 —— */
  out.skipped.push("股性下限(已降级为标签)");
  out.pass = out.fails.length === 0;
  /* 派生：hardOut = 有永久/中期约束 → 这只**真出局**；否则只是"今天买不到 / 还没数据"。
   * 报告层必须用这两个字段措辞，不许再统一写成"进不了榜"。 */
  out.hardOut = out.failCls.indexOf("perm") >= 0 || out.failCls.indexOf("mid") >= 0;
  out.softOut = out.fails.length > 0 && !out.hardOut;
  return out;
}
/* 兼容旧调用点：只回答"硬性剔除过不过"（不含实盘专属门槛） */
function passes(m) { return gatesOf(m, { live: false }).pass ? m : null; }

module.exports = { init, hasOHLC, lockedAt, entryOpenAt, entryRiskOf, gatesOf, passes };
