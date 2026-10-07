/* =============================================================================
 * intraday_marks.js — 「**盘中口径**的四块标记」的唯一实现（交易日**八槽**，★ 2026-10-06 扩展）
 *
 * 为什么要有它（用户 2026-10-05 点名「11:30–13:00 要重算四块名单」；2026-10-06 点名「盘中也都要更新」）：
 *   `picks_view.js` 的四个方案块（📈短线 / 🎯中线 / 🌅左侧交易方案 / 🚀右侧强势回踩）以及它们
 *   在表格行上的标记，**只随收盘链（≥15:05）更新** ⇒ 盘中看到的全是**上一交易日**的名单。
 *   本模块把「这一槽该不该更新 + 更新成什么」收成**一个产物**：
 *     `<数据根>/intraday_marks.json`（走 `GET /api/intraday-marks`，与 `/api/side-history` 同一条路：
 *     动态小产物走 API，不必在 STATIC_ALLOW / sw.js DATA_FILES / pack_deploy 三处登记）。
 *
 * ★ 规则**一个字都不在这里**（与 `leftside_watch.js` 同一条纪律）：
 *   短线/中线 = `picks_core.runToday(ctx)`（`--dry` 用的就是它）；
 *   左侧/右侧 = `leftside_core.compute(ctx)`（收盘链 leftside 步用的就是它）。
 *   **窗口判据也不在这里**：八槽与"该不该做"是 `intraday_schedule.js`（纯函数，注入日历；判不了就不做）。
 *   本模块只做三件**编排**的事：读快照 ctx、把两处结果拼成一份产物、原子写盘。
 *
 * ★ 口径（**必须随产物一起下发**，否则读的人会把它当收盘口径）：
 *   盘中这一跑用的是**当日快照价**，日线还**没有**当日那根 ⇒ 与 `leftside_core` 的
 *   `staleness.fresh === false`（"盘前口径，用快照价补了一根 ⇒ 清单对**今天**开盘有效"）**同一个口径**。
 *   ⇒ 盘中名单与收盘名单**必然不同**，这不是缺陷；收盘链跑完后，界面自动回到「收 X 口径」。
 *   ★ **相位（`kind`/`slot`/`phase`）也在这份产物里**：九个槽位分属三个阶段（09:20 盘前竞价 / 11:30 午休 /
 *     其余盘中），界面按它印「盘前 / 午休 / 盘中」，不再一律自称盘中（见下方 PHASE/NOTE 表）。
 *   ⚠ **防假新鲜**（`intraday_schedule.staleSnap`）：快照 ts 没变（上游全挂、旧快照被保护）时不重写产物，
 *     否则就是"换了个 gen 时间戳、数据一个字没变"。
 *
 * 完整方案与成本实测见 `docs/定时执行方案.md`（§3-G2 成本 · §4.2-⑤ 本项改动）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const TZ = require("../shared/tz.js");
const Sched = require("./intraday_schedule.js");

const OUT_NAME = "intraday_marks.json";
const codes = (a) => (a || []).map(x => (typeof x === "string" ? x : x && x.code)).filter(Boolean);

/* ★ 2026-10-06（第二轮）：**相位必须随产物一起下发** —— 09:20 那一槽是「盘前（集合竞价）」，不是「盘中」：
 * `kindOf()` 早在判 preopen/lunch/intraday，而 `build()` 原先只发名单不发相位 ⇒ 界面一律印「★ 盘中」，
 * 09:20（开盘前算的）那份自称盘中。口径与名单同源下发（守卫见 `test_phase_windows.js` §2b）。
 * ⚠ lunch 写「午休」：11:30 是休市时段，且「午间口径」是单槽时代对**全部**槽位的旧说法（§3 有静态锁）。 */
const PHASE = { preopen: "盘前", lunch: "午休", intraday: "盘中" };
const NOTE = {
  preopen: "盘前（集合竞价）口径：用 09:15–09:25 刚落的那份快照价重算（日线尚未含当日）⇒ 这份清单对**今天开盘**有效；",
  lunch: "午休口径：用**当日快照价**重算（日线尚未含当日）⇒ 名单与「收 X 口径」**必然不同**，这不是故障；",
  intraday: "盘中口径：用**当日快照价**重算（日线尚未含当日）⇒ 名单与「收 X 口径」**必然不同**，这不是故障；"
};
const NOTE_ANY = "口径未随产物记录（**本次不是按槽位生成的**，例如人工/测试 force 跑）：用**当日快照价**重算 ⇒ " +
  "名单与「收 X 口径」**必然不同**，这不是故障；";

/** 生成产物（不写盘）。四块名单全部走既有唯一实现。`opts.ctx` 可注入（测试用，省掉一次 buildCtx）；
 *  `opts.kind` / `opts.slot` 由调用方（`refresh`）按**唯一判据** `intraday_schedule.dueSlot` 传进来 —— 本模块不自己判钟点。 */
function build(dir, opts) {
  const o = opts || {};
  const kind = o.kind || null;                     /* "preopen" | "lunch" | "intraday" | null（未按槽位生成） */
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
  /* `rows` = 生成器**原样**给的行（界面拿它渲染名称/现价/涨跌 —— 前端不自己算、也不猜字段）；`codes` 保留（小而稳的索引）。四份实测合计 ≈20KB。 */
  const P = (label, list, src, asOf) => ({ label: label, n: list.length, codes: codes(list), rows: list, asOf: asOf || null, src: src });
  /* `fresh` 有两重成因（收盘链已跑过 / 快照里没有当日新报价），**不许猜是哪一个**（§2b 有断言） */
  const freshWhy = fresh
    ? "⚠ 本次读到的日线**已含快照那一天**（日线末根 = " + (barLast || "—") + "）⇒ 名单与收盘口径同源；" +
      "成因可能是收盘链已跑过，**也可能**是快照里没有当日新报价 —— 本产物不判断是哪一种（要看 `snapDay`/`snapTs` 与上游日志）。"
    : "";
  return {
    gen: TZ.isoLocal(),
    kind: kind,
    slot: o.slot || null,
    phase: kind ? (PHASE[kind] || null) : null,
    /* ★ 2026-10-06（第四轮）：自述必须**含产生它的那一槽** —— 原先发八槽表（`SLOTS`），于是 09:20 那份
     *   （`kind:"preopen"` + `phase:"盘前"`）在同一个对象里说自己"槽位 09:35–14:40"。改用 `ALL_SLOTS`（竞价 + 八槽 = 9）。 */
    slots: Sched.ALL_SLOTS.slice(),
    window: [Sched.ALL_SLOTS[0], Sched.ALL_SLOTS[Sched.ALL_SLOTS.length - 1] + Sched.WINDOW],
    session: { snapDay: snapDay, snapTs: (ctx.snap && ctx.snap.ts) || null, barsLast: barLast,
      todayUsed: ls.todayUsed || null, fresh: fresh, snapCount: (ctx.snap && ctx.snap.count) || null, snapPool: (ctx.snap && ctx.snap.pool) || null },
    plans: {
      short: P("📈 短线", today.picks, "picks_core.runToday", today.date),
      mid: P("🎯 中线", today.picksMid, "picks_core.runToday", today.date),
      left: P("🌅 左侧交易方案", ls.turns, "leftside_core.compute", ls.asOf),
      right: P("🚀 右侧强势回踩", ls.rightSide, "leftside_core.compute", ls.asOf)
    },
    /* 口径说明随产物走：界面/健康面/复盘都读这一句，不各自写一份 */
    note: (NOTE[kind] || NOTE_ANY) + "收盘链（≥15:05）跑完后界面自动回到收盘口径。" + freshWhy,
    disclaimer: "四块名单里的规则与证据强度都不由本产物定义：短线/中线见 `picks_data.meta`，左侧/右侧见 " +
      "`leftside_core` 的 disclaimer（均无已验证超额，非买入信号）。本产物只把它们**在盘中各槽重算一次**。"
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

/* 当天已做过的**唯一实现**（进程内）。⚠ 与 `refresh` 的返回值分开：写盘失败不算"做过了"。 */
let lastKey = null;
/** 手工/测试复位（生产路径不会调）。 */
function reset() { lastKey = null; }

/** 一轮：判槽位 + 生成 + 写盘。`opts.force` 按掉窗口与去重（仅供人工/测试用）。 */
function refresh(dir, opts) {
  const o = opts || {};
  const TD = require("../shared/trading_days.js");
  const now = o.now || new Date();
  const closedDay = (d) => {
    const st = TD.dayStateOf(d, dir).state;
    return st === "holiday" || st === "weekend" ? true : (st === "trading" ? false : null);
  };
  const due = o.force ? null : Sched.dueSlot(now, { closedDay: closedDay, lastKey: lastKey });
  if (!o.force && !due) return { saved: false, reason: Sched.dueReason(now, closedDay, lastKey) };
  /* ★ 相位（`kind`/`slot`）由**唯一判据**给出，随产物一起下发（见文件顶部 PHASE/NOTE 的说明）。
   * `o.force` 时 `due` 为 null ⇒ 如实记 `kind:null`（「本次不是按槽位生成的」），不冒充任何一槽。 */
  const out = build(dir, Object.assign({}, o, { kind: due ? due.kind : null, slot: due ? due.at : null }));
  if (out.error) return { saved: false, error: out.error };
  /* ★ 防假新鲜（唯一判据在 intraday_schedule.staleSnap）：快照没被重写过 ⇒ 不产出"换了时间戳"的名单 */
  const prev = read(dir);
  if (!o.force && prev && !prev.missing && prev.session && Sched.staleSnap(prev.session.snapTs, out.session.snapTs)) {
    return { saved: false, reason: "行情快照未更新（ts 仍是 " + out.session.snapTs + "）⇒ 不重算" };
  }
  let w = null;
  try { w = write(dir, out); } catch (e) { return { saved: false, error: "写盘失败：" + e.message }; }
  if (due) lastKey = due.key;      /* ⚠ 放在写盘**之后**：写失败不算做过了，下一轮还会试。force 轮不改去重键 */
  return { saved: true, slot: due ? due.at : null, kind: due ? due.kind : null, phase: kind2phase(due), path: w.path, bytes: w.bytes,
    counts: { short: out.plans.short.n, mid: out.plans.mid.n, left: out.plans.left.n, right: out.plans.right.n }, snapDay: out.session.snapDay, todayUsed: out.session.todayUsed, snapCount: out.session.snapCount, snapPool: out.session.snapPool };   /* ★ 2026-10-06（第七轮）：日志带上「快照日 / 采用日」⇒ ③ 竞价快照究竟有没有拿到**当日**数据，事后读日志就能判（不必有人在 09:18/09:24 守着）；★ 第九轮补「快照 N/M 只」⇒ 那一份**是不是薄的**也一并可判（原先只有四块名单的条数，看不出基础样本有多大） */
}
/** `due` ⇒ 相位名（供 refresh 的返回值/日志用；唯一来源仍是 PHASE 表）。 */
function kind2phase(due) { return (due && PHASE[due.kind]) || null; }

/** server.js 的挂钩：每 5 分钟看一眼，命中槽位当天每槽一次（`INTRADAY_MARKS_OFF=1` 可关）。 */
function start(dir, log) {
  const lg = log || console.log;
  if (process.env.INTRADAY_MARKS_OFF === "1") { lg("[intraday] INTRADAY_MARKS_OFF=1，盘中口径标记关闭"); return null; }
  const tick = function () {
    let r = null;
    try { r = refresh(dir, {}); } catch (e) { lg("[intraday] 异常：" + e.message); return; }
    if (r.saved) {
      lg("[intraday] " + (r.phase || "口径") + "已生成：" + r.path + "（短线 " + r.counts.short + " / 中线 " + r.counts.mid +
        " / 左侧 " + r.counts.left + " / 右侧 " + r.counts.right + "）· 快照日 " + (r.snapDay || "—") + " · 采用日 " + (r.todayUsed || "—") + " · 快照 " + (r.snapCount == null ? "—" : r.snapCount + (r.snapPool ? "/" + r.snapPool : "")) + " 只");
    } else if (r.error) lg("[intraday] 失败：" + r.error);
    /* `saved:false` 的常态（没到槽位/已做过/休市/快照没更新）**不打印** —— 每 5 分钟刷一行会把 journal 淹掉 */
  };
  const iv = setInterval(tick, 5 * 60000);
  setTimeout(tick, 20000);        /* 启动后补一次：正好落在某一槽的 5 分钟窗口内也能命中 */
  lg("[intraday] 已启用：交易日**竞价一槽 " + Sched.PRE_SLOTS.map(Sched.hhmm).join("/") + "** + 八槽（" + Sched.SLOTS.map(Sched.hhmm).join(" / ") +
    "）各生成一次盘中口径标记（四块：短线/中线/左侧/右侧；INTRADAY_MARKS_OFF=1 可关）");
  return iv;
}

module.exports = { dueMarks: Sched.dueSlot, dueReason: Sched.dueReason, staleSnap: Sched.staleSnap,
  build, write, read, refresh, reset, start, OUT_NAME, PHASE, NOTE, NOTE_ANY };
