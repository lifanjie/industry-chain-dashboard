/* =============================================================================
 * day_cache.js — ★「按日缓存还能不能用」的**判据唯一实现**（2026-11-29 新增）
 *
 * 为什么需要（实测事故）：FTShare 的两个按日缓存在**当日数据还没定版**的时刻被写死，之后当天永不更新 ——
 *   `data/lhb/seal_cache/20261127_limit.json` 写于 **09:25:37**（竞价刚结束）只有 **10 行**，
 *   当天实际涨停 **417** 只 ⇒ 涨停板页「封板质量」列 **408/417 显示「—」**、
 *   「封板质量≥70」筛选只命中 9 只；同目录 `_lhb_detail.json` 写于同一时刻、**0 行**
 *   （龙虎榜 18:00 才发布）⇒ 「🏛同花顺榜」徽章 **100% 不出现**。
 *   根因：命中条件只有 `cached.day === 当天`，没有 TTL、没有完整性/发布时点校验，而 `lhb_enrich`
 *   每次 `/api/lhb` 都会调它 ⇒ **当天第一次打开页面（几点都可能）就把那天的缓存冻住**。
 *
 * 判据（两条缓存共用，不再各写一份）：
 *   ① `fetchedAt >= 该日的定版时刻`（封单 15:05 / 龙虎榜 18:05）⇒ **终版**，永远可用；
 *   ② `rows.length >= expect × 0.8` ⇒ **覆盖够用**（`expect` = 当前涨停家数；盘中池子长大后才需要重取）；
 *   ③ `now - fetchedAt < 10 分钟` ⇒ **刚取过**，别再打上游（防重试风暴）。
 *   三条都不成立 ⇒ 不可用 ⇒ 调用方重取（重取即覆盖缓存）。
 *
 * ⚠ 时区：`atMinute` 按**本地时区**构造（与 `tz.isoLocal` 同一套「本地 = 东八区」约定），
 *   `fetchedAt` 是 UTC 的 ISO ⇒ 两者都是绝对毫秒，直接比。
 * ⚠ 判不了（日期/时刻非法）时：`usable` 判**不可用**（会按节流重取，安全侧）；
 *   `published` 判**已发布**（宁可多取一次，也不要把数据永久关掉）。
 * 判据：node test/test_day_cache.js
 * ==========================================================================*/
"use strict";

const CLOSE_FINAL_MIN = 15 * 60 + 5;   /* 封单：收盘 15:00 后定版（留 5 分钟余量） */
const LHB_FINAL_MIN = 18 * 60 + 5;     /* 龙虎榜：约 18:00 发布（留 5 分钟余量） */
const REFRESH_MS = 10 * 60 * 1000;     /* 未定版时最多每 10 分钟重取一次 */
const RATIO = 0.8;                     /* 覆盖达到预期的八成就算够用 */

/** `'20261127'` + `15*60+5` ⇒ 当日 **本地 15:05** 的绝对毫秒；日期/时刻非法 ⇒ null（不猜）。 */
function atMinute(day8, minutes) {
  const s = String(day8 == null ? "" : day8).replace(/\D/g, "").slice(0, 8);
  const m = Number(minutes);
  if (s.length !== 8 || !isFinite(m) || m < 0 || m > 24 * 60) return null;
  const y = +s.slice(0, 4), mo = +s.slice(4, 6), da = +s.slice(6, 8);
  const d = new Date(y, mo - 1, da, Math.floor(m / 60), m % 60, 0, 0);
  if (isNaN(d.getTime())) return null;
  /* 防「20260230」这类被 Date 溢出归一：回读必须与入参一致 */
  return (d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === da) ? d.getTime() : null;
}

/** 按日缓存是否可用。`opt` = { finalMin, expect, ratio, refreshMs }（都可缺省）。 */
function usable(meta, day8, now, opt) {
  const o = opt || {};
  const d8 = String(day8 == null ? "" : day8).replace(/\D/g, "").slice(0, 8);
  if (!meta || String(meta.day || "") !== d8 || !Array.isArray(meta.rows)) return false;
  const at = Date.parse(meta.fetchedAt || "");
  if (!isFinite(at)) return false;
  const cut = atMinute(d8, o.finalMin == null ? CLOSE_FINAL_MIN : o.finalMin);
  if (cut != null && at >= cut) return true;                                    /* ① 定版后写的 = 终版 */
  const expect = Number(o.expect) || 0;
  if (expect > 0 && meta.rows.length >= Math.ceil(expect * (o.ratio == null ? RATIO : o.ratio))) return true;  /* ② 覆盖够 */
  const t = Number(now);
  return isFinite(t) && (t - at) < (o.refreshMs == null ? REFRESH_MS : o.refreshMs);   /* ③ 刚取过 */
}

/** 该日数据是否已到发布时点（龙虎榜 18:05）。判不了 ⇒ true（不挡）。 */
function published(day8, now, finalMin) {
  const cut = atMinute(day8, finalMin == null ? LHB_FINAL_MIN : finalMin);
  if (cut == null) return true;
  const t = Number(now);
  return isFinite(t) ? t >= cut : true;
}

module.exports = { usable: usable, published: published, atMinute: atMinute,
  CLOSE_FINAL_MIN: CLOSE_FINAL_MIN, LHB_FINAL_MIN: LHB_FINAL_MIN, REFRESH_MS: REFRESH_MS, RATIO: RATIO };

if (require.main === module) {
  const now = Date.now();
  console.log("atMinute('20261127', 15*60+5) =", new Date(atMinute("20261127", 15 * 60 + 5)).toString());
  console.log("事故形态（09:25 写 10 行 / 涨停 417）usable =",
    usable({ day: "20261127", rows: new Array(10), fetchedAt: "2026-11-27T01:25:37.109Z" }, "20261127", now, { expect: 417 }));
  console.log("已发布(published, 18:05) =", published("20261127", now, LHB_FINAL_MIN));
}
