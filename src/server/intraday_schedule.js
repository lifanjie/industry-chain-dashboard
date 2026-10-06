/* =============================================================================
 * intraday_schedule.js — 「**现在该不该做一次盘中标记**」的**唯一实现**（★ 2026-10-06）
 *
 * 为什么要它（用户 2026-10-06 点名：「盘前、盘中、盘后都更新短期/中期/左侧/右侧、消息面、筹码」）：
 *   原先这条节拍只有一个窗口 `[11:30, 13:00)`（`intraday_marks.js` 的 LUNCH_START/LUNCH_END），
 *   于是 09:25–11:30 与 13:00–15:00 这两个**合计四小时**里，页面上的四块名单还是**上一交易日**的。
 *   实测重算一次只要 **0.7s / 365MB 且零上游**（只读 `market_latest.json` + 日线，见 docs/定时执行方案.md §3-G2）
 *   ⇒ 成本从来不是理由，缺的只是"什么时候叫它一声"。
 *
 * 它与 `snapshot_schedule.js` 是**同一种东西**：一个**纯判定**（不 require 任何东西 ⇒ 不会与
 *   `intraday_marks` / `snapshot_core` 成环），时段/休市/去重全部**注入**：
 *     · `closedDay(d)`：true=休市 / false=开市 / **null=判不了**（判不了 ⇒ 一律**不做**，绝不猜）
 *     · `lastKey`     ：已经做过的那一槽（`日|槽位分钟`）—— **只在真写盘之后**才置位
 *
 * 槽位表（本地 +08，交易日）：**八槽**，每槽只在一个 5 分钟窗口内命中一次。
 *   11:30 那一槽就是原来的"午间口径"（保留，kind=lunch）；其余七槽是本轮新增的（kind=intraday）。
 *   ⚠ 为什么是 30 分钟而不是跟快照同步 5 分钟：快照 5 分钟一次，30 分钟内的多次重算只是**用同一批报价
 *     重算同一份名单**，收益为 0；真正决定新鲜度的是快照本身（另有 `staleSnap()` 拦"快照没更新"）。
 * ==========================================================================*/
"use strict";

/* 八槽（分钟数）。11:30 = 早盘收盘那一刻（原来的午间窗口起点），13:05 起是午盘。 */
const SLOTS = [
  9 * 60 + 35,    /* 09:35 开盘后第一次（09:25 集合竞价撮合后 10 分钟） */
  10 * 60 + 5,
  10 * 60 + 35,
  11 * 60 + 30,   /* ← 原「午间口径」那一槽（kind=lunch） */
  13 * 60 + 5,
  13 * 60 + 35,
  14 * 60 + 5,
  14 * 60 + 35
];
const WINDOW = 5;                                  /* 每槽的判据窗口（分钟）= tick 间隔：一槽恰有一次 tick 落进来 */
const LUNCH_SLOT = 11 * 60 + 30;
/* ★ 2026-10-06 ④（用户拍板）：**竞价一槽**（09:20）—— 集合竞价 09:15–09:25 内的那一槽，
 *   产出「盘前口径」的四块名单，好在**开盘前**就有一份"今天开盘有效"的清单（`leftside_core` 的
 *   `staleness.fresh===false` 本来就是那个语义：用快照价补一根 ⇒ 清单对**今天开盘**有效）。
 *   ⚠ 它的价值**取决于源在竞价段给不给参考价** —— 那要 ③ 的实测（见 docs/定时执行方案.md §6 第 1 条）。
 *   拿不到时这一槽照跑，但引擎侧会判"报价与末根相同"⇒ `session.todayUsed === barsLast` ⇒
 *   界面**不会**假标「盘中口径」（那是 `signals_core.liveBarState` 的既有判据，不是这一层编的）。 */
const PRE_SLOTS = [9 * 60 + 20];
const ALL_SLOTS = PRE_SLOTS.concat(SLOTS);
/* ★ 2026-10-06（第六轮）：**同一交易时段内**相邻两槽的最大间隔（分钟；实测 = 55，来自 10:35 → 11:30）。
 *   用途：健康面判"盘中标记是不是停摆了" —— 这个数**必须**由槽位表算出来，不在别处重抄一份钟点表。
 *   ⚠ 午休那一跳（11:30 → 13:05，95 分钟）**不算**：那时段本来就是休市，标记不动是正常的。
 *   ⚠ 竞价槽（09:20）与首槽（09:35）之间只有 15 分钟 ⇒ 不抬高这个上界。 */
const SESSION_GAP = (function () {
  const maxIn = (a) => { let m = 0; for (let i = 1; i < a.length; i++) m = Math.max(m, a[i] - a[i - 1]); return m; };
  const am = PRE_SLOTS.concat(SLOTS.filter((s) => s <= LUNCH_SLOT));
  const pm = SLOTS.filter((s) => s > LUNCH_SLOT);
  return Math.max(maxIn(am), maxIn(pm), WINDOW);
})();
const kindOf = (slot) => PRE_SLOTS.indexOf(slot) >= 0 ? "preopen" : (slot === LUNCH_SLOT ? "lunch" : "intraday");
const dayKey = (d) => d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

/**
 * 该不该在这一刻做一次盘中标记（纯函数）。
 * @param {Date} now
 * @param {{closedDay?:Function, lastKey?:string|null}} o
 * @returns {{kind:"preopen"|"lunch"|"intraday", slot:number, at:string, key:string, day:string}|null}
 */
function dueSlot(now, o) {
  const c = o || {}, d = now || new Date();
  if (typeof c.closedDay !== "function") return null;          /* 没注入休市判据 ⇒ 不做（宁可不动，也不在节假日乱跑） */
  const closed = c.closedDay(d);
  if (closed === null || closed === undefined) return null;     /* 日历判不了 ⇒ 不做（不猜） */
  if (closed === true) return null;                             /* 休市 */
  const mins = d.getHours() * 60 + d.getMinutes();
  const slot = ALL_SLOTS.filter(s => mins >= s && mins < s + WINDOW)[0];
  if (slot == null) return null;                                /* 不在任何槽位的窗口内 */
  const key = dayKey(d) + "|" + slot;
  return key === (c.lastKey || null) ? null
    : { kind: kindOf(slot), slot: slot, at: hhmm(slot), key: key, day: dayKey(d) };
}

/**
 * ★ **防假新鲜**：快照的 `ts` 与上一份产物里记的是同一个 ⇒ 这次重算只会**换掉 gen 时间戳、数据一个字没变**。
 * 为什么必须拦：上游全失败时 `snapshot_core.saveResult` **拒绝**用 0 只覆盖（保护旧快照），而四块重算读的
 *   就是那份**没被重写**的旧快照 ⇒ 页面会显示一份"盘中 14:35 口径"、价格却停在上一次成功抓取的那一刻。
 * ⚠ 判据**只比 ts**：它答的是"快照文件有没有被重写过"，**不是**"价格有没有变"（价格比较要另做内容指纹，本模块不做）。
 * @param {string|null} prevSnapTs 上一份产物里的 `session.snapTs`
 * @param {string|null} curSnapTs  这一次读到的快照 ts
 */
function staleSnap(prevSnapTs, curSnapTs) {
  return !!(prevSnapTs && curSnapTs && prevSnapTs === curSnapTs);
}

/** 「为什么没做」——说清是**没到槽位**、**已做过**还是**休市**，别让人以为是失败。
 *  @param {Date} now @param {Function} closedDay 同 `dueSlot` 的注入面
 *  @param {string|null} lastKey 已经做过的那一槽（`日|槽位分钟`）—— 与 `night_schedule.dueReason` 同款
 *  ⚠ ★ 2026-10-06：**没有它就会说假话**。实测（10-08 彩排，14:35 第二次调用）：本槽明明在窗口里、
 *    只是已经做过，旧实现却报「不在任何槽位的 5 分钟窗口内」—— 排查时会把"已做过"读成"钟点不对"。 */
function dueReason(now, closedDay, lastKey) {
  const d = now || new Date();
  const closed = (typeof closedDay === "function") ? closedDay(d) : undefined;
  if (closed === true) return "休市日不生成盘中标记";
  if (closed === null || closed === undefined) return "日历判不了这一天（不猜）⇒ 不生成";
  const mins = d.getHours() * 60 + d.getMinutes();
  if (mins < ALL_SLOTS[0]) return "未到 " + hhmm(ALL_SLOTS[0]) + "（竞价那一槽之前）";
  if (mins >= ALL_SLOTS[ALL_SLOTS.length - 1] + WINDOW) return "已过 " + hhmm(ALL_SLOTS[ALL_SLOTS.length - 1] + WINDOW) + "（当天最后一槽已过）";
  const slot = ALL_SLOTS.filter(s => mins >= s && mins < s + WINDOW)[0];
  if (slot != null) return (dayKey(d) + "|" + slot) === (lastKey || null)
    ? "本槽（" + hhmm(slot) + "）当天已经生成过一次"
    : "在本槽（" + hhmm(slot) + "）的窗口内";
  return "不在任何槽位的 5 分钟窗口内（竞价 " + PRE_SLOTS.map(hhmm).join("/") + " + 八槽：" + SLOTS.map(hhmm).join(" / ") + "）";
}

module.exports = { dueSlot, dueReason, staleSnap, SLOTS, PRE_SLOTS, ALL_SLOTS, SESSION_GAP, WINDOW, LUNCH_SLOT, kindOf, hhmm };
