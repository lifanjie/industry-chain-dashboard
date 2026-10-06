/* =============================================================================
 * night_schedule.js — 「**现在该不该生成 / 重算明日作战单**」的唯一判定（★ 2026-10-06，用户拍板 ①）
 *
 * 两个窗口（本地 +08，都是"当天一次"）：
 *   · **夜窗**（≥22:00）：A股已收盘、期货夜盘已开、美股刚开盘/盘前 ⇒ 当晚出"次日预览"（原行为，一字未改）。
 *   · **早窗**（06:00–09:15，本轮新增）：美股**整场**与国内夜盘**整场**都已收 ⇒ 用完整的外部层**重算一次**。
 *     为什么要它（实测口径）：`night_core.js` 自己的注释写着 22:00 是"美股 22:00 前后刚开盘/盘前"——
 *     即夜窗那份的隔夜档位/联动标签只覆盖美股的头 30 分钟；`cross_core.sessionOf()` 也会如实把它标成
 *     「今晚盘中（指数在更新）」。早窗那份拿到的是**整场收盘**，标记为「上一交易时段」。
 *     ⚠ 外部层**仍然不参与排序、不改分数**（那条纪律没变）——早窗只让它**更完整**，不改名单。
 *
 * 判定是**纯函数**（不 require 任何东西 ⇒ 不会与 `night_core` 成环）：时窗由这里给，去重由调用方注入 `lastKey`。
 * 与 `snapshot_schedule.js` / `intraday_schedule.js` 同一种东西（本仓的"每个节拍一个纯判定模块"）。
 * ==========================================================================*/
"use strict";

const SLOTS = [
  { key: "am", from: 6 * 60, to: 9 * 60 + 15, label: "早窗 06:00–09:15" },
  { key: "pm", from: 22 * 60, to: 24 * 60, label: "夜窗 ≥22:00" }
];
const dayKey = (d) => d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
const slotAt = (mins) => SLOTS.filter(x => mins >= x.from && mins < x.to)[0] || null;

/**
 * 该不该在这一刻生成 / 重算（纯函数）。
 * @param {Date} now
 * @param {{lastKey?:string|null}} o `lastKey` = 已经做过的那一槽（`日|槽`）
 * @returns {{kind:"am"|"pm", key:string, label:string, day:string}|null}
 */
function dueSlot(now, o) {
  const c = o || {}, d = now || new Date();
  const s = slotAt(d.getHours() * 60 + d.getMinutes());
  if (!s) return null;
  const key = dayKey(d) + "|" + s.key;
  return key === (c.lastKey || null) ? null : { kind: s.key, key: key, label: s.label, day: dayKey(d) };
}

/** 「为什么没做」——说清是**不在窗口**还是**本槽已做过**（都不是失败）。`lastKey` 同 `dueSlot`。 */
function dueReason(now, lastKey) {
  const d = now || new Date();
  const mins = d.getHours() * 60 + d.getMinutes();
  const s = slotAt(mins);
  if (!s) {
    if (mins < SLOTS[0].from) return "未到 06:00（早窗之前、夜窗更远）";
    if (mins < SLOTS[1].from) return "已过早窗（" + SLOTS[0].label + " 结束于 09:15），夜窗要 ≥22:00";
    return "不在生成窗口";
  }
  return (dayKey(d) + "|" + s.key) === (lastKey || null) ? "本槽（" + s.label + "）当天已经生成过一次" : "在本槽窗口内";
}

module.exports = { dueSlot, dueReason, SLOTS, dayKey };
