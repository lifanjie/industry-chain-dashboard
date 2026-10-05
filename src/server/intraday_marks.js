/* =============================================================================
 * intraday_marks.js — 「**交易日午间口径**的四块标记」的唯一实现（11:30–13:00）
 *
 * 为什么要有它（用户 2026-10-05 点名）：
 *   `picks_view.js` 的四个方案块（📈短线 / 🎯中线 / 🌅左侧交易方案 / 🚀右侧强势回踩）以及它们
 *   在表格行上的标记，**只随收盘链（≥15:05）更新**。于是 11:30 早盘收盘之后、13:00 午盘开盘之前的
 *   一个半小时里，页面上的名单与标记都还是**上一个交易日**的 —— 而那正是要拿它决定下午怎么做的时段。
 *   本模块把「午间该不该更新 + 更新成什么」收成**一个产物**：
 *     `<数据根>/intraday_marks.json`（走 `GET /api/intraday-marks`，与 `/api/side-history` 同一条路：
 *     动态小产物走 API，不必在 STATIC_ALLOW / sw.js DATA_FILES / pack_deploy 三处登记）。
 *
 * ★ 规则**一个字都不在这里**（与 `leftside_watch.js` 同一条纪律）：
 *   短线/中线 = `picks_core.runToday(ctx)`（`--dry` 用的就是它）；
 *   左侧/右侧 = `leftside_core.compute(ctx)`（收盘链 leftside 步用的就是它）。
 *   本模块只做三件**编排**的事：判"该不该做"、把两处结果拼成一份产物、原子写盘。
 *
 * ★ 口径（**必须随产物一起下发**，否则读的人会把它当收盘口径）：
 *   午间这一跑用的是**当日早盘快照**，日线还**没有**当日那根 ⇒ 与 `leftside_core` 的
 *   `staleness.fresh === false`（"盘前口径，用快照价补了一根 ⇒ 清单对**今天**开盘有效"）**同一个口径**。
 *   ⇒ 午间名单与收盘名单**必然不同**，这不是缺陷；收盘链跑完后，界面自动回到「收 X 口径」。
 *
 * ⚠ 判据（`dueMarks`）是**纯函数**，时段/休市/去重全部**注入**（与 `snapshot_schedule.dueSnapshot` 同款）：
 *   本模块**不自带第二份**日历或时段判据，也不猜 —— 判不了（日历缺 / 注入函数没给）一律**不做**。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const TZ = require("../shared/tz.js");

const LUNCH_START = 11 * 60 + 30;   /* 11:30 早盘收盘 */
const LUNCH_END = 13 * 60;          /* 13:00 午盘开盘（右开区间：13:00 整已属下午） */
const OUT_NAME = "intraday_marks.json";
const dayKey = (d) => d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
const codes = (a) => (a || []).map(x => (typeof x === "string" ? x : x && x.code)).filter(Boolean);

/**
 * 该不该在这一刻做一次午间标记（纯函数）。
 * @param {Date} now
 * @param {{closedDay?:Function, lastDay?:string|null}} o  `closedDay(d)`：true=休市 / false=开市 / null=判不了
 * @returns {{kind:"lunch", day:string, mins:number}|null}
 */
function dueMarks(now, o) {
  const c = o || {}, d = now || new Date();
  if (typeof c.closedDay !== "function") return null;      /* 没注入休市判据 ⇒ 不做（宁可不动，也不在节假日乱跑） */
  const closed = c.closedDay(d);
  if (closed === null || closed === undefined) return null; /* 日历判不了 ⇒ 不做（不猜） */
  if (closed === true) return null;                         /* 休市 */
  const mins = d.getHours() * 60 + d.getMinutes();
  if (mins < LUNCH_START || mins >= LUNCH_END) return null; /* 不在午间窗口 */
  const day = dayKey(d);
  return day === (c.lastDay || null) ? null : { kind: "lunch", day: day, mins: mins };
}

/** 生成产物（不写盘）。四块名单全部走既有唯一实现。`opts.ctx` 可注入（测试用，省掉一次 buildCtx）。 */
function build(dir, opts) {
  const o = opts || {};
  const PC = require("../core/picks_core.js");
  const LS = require("../core/leftside_core.js");
  let ctx = o.ctx || null;
  if (!ctx) {
    try { ctx = PC.buildCtx(dir, {}); }
    catch (e) { return { error: "buildCtx 失败：" + e.message }; }
  }
  if (ctx.error) return { error: "上下文缺失：" + ctx.error };
  let today = null, ls = null;
  try { today = PC.runToday(ctx, {}); } catch (e) { return { error: "短线/中线重算失败：" + e.message }; }
  if (!today || today.error) return { error: "短线/中线重算失败：" + ((today && today.error) || "无返回") };
  try { ls = LS.compute(ctx); } catch (e) { return { error: "左侧/右侧重算失败：" + e.message }; }
  if (!ls || ls.error) return { error: "左侧/右侧重算失败：" + ((ls && ls.error) || "无返回") };

  const snapDay = (ctx.snap && ctx.snap.date) ? String(ctx.snap.date).replace(/-/g, "") : null;
  const barLast = (ctx.meta && ctx.meta.last) || null;
  const fresh = String(ls.barLast || "").replace(/[^0-9]/g, "") === String(ls.todayUsed || "").replace(/[^0-9]/g, "");
  const P = (label, list, src, asOf) => ({ label: label, n: list.length, codes: codes(list), asOf: asOf || null, src: src });
  return {
    gen: TZ.isoLocal(),
    window: [LUNCH_START, LUNCH_END],
    session: { snapDay: snapDay, snapTs: (ctx.snap && ctx.snap.ts) || null, barsLast: barLast,
      todayUsed: ls.todayUsed || null, fresh: fresh },
    plans: {
      short: P("📈 短线", today.picks, "picks_core.runToday", today.date),
      mid: P("🎯 中线", today.picksMid, "picks_core.runToday", today.date),
      left: P("🌅 左侧交易方案", ls.turns, "leftside_core.compute", ls.asOf),
      right: P("🚀 右侧强势回踩", ls.rightSide, "leftside_core.compute", ls.asOf)
    },
    /* 口径说明随产物走：界面/健康面/复盘都读这一句，不各自写一份 */
    note: "午间口径：用**当日早盘快照**重算（日线尚未含当日）⇒ 名单与「收 X 口径」**必然不同**，" +
      "这不是故障；收盘链（≥15:05）跑完后界面自动回到收盘口径。" +
      (fresh ? "⚠ 本次日线已含今日（收盘后触发）⇒ 这份其实就是收盘口径。" : ""),
    disclaimer: "四块名单里的规则与证据强度都不由本产物定义：短线/中线见 `picks_data.meta`，左侧/右侧见 " +
      "`leftside_core` 的 disclaimer（均无已验证超额，非买入信号）。本产物只把它们**在午间重算一次**。"
  };
}

/** 原子写（先 tmp 再 rename）：半截文件比"没更新"更难查。 */
function write(dir, out) {
  const p = path.join(dir, OUT_NAME), tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(out, null, 1), "utf8");
  fs.renameSync(tmp, p);
  return { saved: true, path: p, bytes: fs.statSync(p).size };
}

/** 读产物：缺失/坏 ⇒ `{missing:true, why}`（**不猜**，也不抛）。 */
function read(dir) {
  const p = path.join(dir, OUT_NAME);
  try {
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    if (!j || !j.plans) return { missing: true, why: "形状不像（缺 plans）" };
    return j;
  } catch (e) { return { missing: true, why: e.message }; }
}

/* 当天只做一次的**唯一实现**（进程内）。⚠ 与 `refresh` 的返回值分开：写盘失败不算"做过了"。 */
let lastDay = null;
/** 手工/测试复位（生产路径不会调）。 */
function reset() { lastDay = null; }

/** 一轮：判窗口 + 生成 + 写盘。`opts.force` 按掉窗口与去重（仅供人工/测试用）。 */
function refresh(dir, opts) {
  const o = opts || {};
  const TD = require("../shared/trading_days.js");
  const now = o.now || new Date();
  const closedDay = (d) => {
    const st = TD.dayStateOf(d, dir).state;
    return st === "holiday" || st === "weekend" ? true : (st === "trading" ? false : null);
  };
  if (!o.force) {
    const due = dueMarks(now, { closedDay: closedDay, lastDay: lastDay });
    if (!due) return { saved: false, reason: dueReason(now, closedDay) };
  }
  const out = build(dir, o);
  if (out.error) return { saved: false, error: out.error };
  let w = null;
  try { w = write(dir, out); } catch (e) { return { saved: false, error: "写盘失败：" + e.message }; }
  lastDay = dayKey(now);            /* ⚠ 放在写盘**之后**：写失败不算做过了，下一轮还会试 */
  return { saved: true, day: lastDay, path: w.path, bytes: w.bytes,
    counts: { short: out.plans.short.n, mid: out.plans.mid.n, left: out.plans.left.n, right: out.plans.right.n } };
}
/** 「为什么没做」——说清是**没到窗口**、**已做过**还是**休市**，别让人以为是失败。 */
function dueReason(now, closedDay) {
  const closed = closedDay(now);
  if (closed === true) return "休市日不生成午间标记";
  if (closed === null) return "日历判不了这一天（不猜）⇒ 不生成";
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins < LUNCH_START) return "未到 11:30（早盘还没收完）";
  if (mins >= LUNCH_END) return "已过 13:00（午间窗口结束）";
  if (lastDay === dayKey(now)) return "今天（" + lastDay + "）午间已经生成过一次";
  return "不在午间窗口";
}

/** server.js 的挂钩：每 5 分钟看一眼，命中窗口当天只做一次（`INTRADAY_MARKS_OFF=1` 可关）。 */
function start(dir, log) {
  const lg = log || console.log;
  if (process.env.INTRADAY_MARKS_OFF === "1") { lg("[intraday] INTRADAY_MARKS_OFF=1，午间口径标记关闭"); return null; }
  const tick = function () {
    let r = null;
    try { r = refresh(dir, {}); } catch (e) { lg("[intraday] 异常：" + e.message); return; }
    if (r.saved) {
      lg("[intraday] 午间口径已生成：" + r.path + "（短线 " + r.counts.short + " / 中线 " + r.counts.mid +
        " / 左侧 " + r.counts.left + " / 右侧 " + r.counts.right + "）");
    } else if (r.error) lg("[intraday] 失败：" + r.error);
    /* `saved:false` 的常态（没到窗口/已做过/休市）**不打印** —— 每 5 分钟刷一行会把 journal 淹掉 */
  };
  const iv = setInterval(tick, 5 * 60000);
  setTimeout(tick, 20000);        /* 启动后补一次：11:30~13:00 之间重启服务正好补上 */
  lg("[intraday] 已启用：交易日 11:30–13:00 生成一次午间口径标记（四块：短线/中线/左侧/右侧；INTRADAY_MARKS_OFF=1 可关）");
  return iv;
}

module.exports = { dueMarks, dueReason, build, write, read, refresh, reset, start,
  LUNCH_START, LUNCH_END, OUT_NAME };
