#!/usr/bin/env node
/* =============================================================================
 * test_day_cache.js — 「按日缓存还能不能用」判据的离线守卫（2026-11-29 新增）
 *
 * 为什么单开（实测事故）：`data/lhb/seal_cache/20261127_limit.json` 写于 **09:25:37**（竞价刚结束）
 *   只有 **10 行**，而当天实际涨停 **417** 只 ⇒ 涨停板页「封板质量」列 **408/417 显示「—」**、
 *   「封板质量≥70」筛选只命中 9 只；同目录 `_lhb_detail.json` 写于同一时刻、**0 行**
 *   （龙虎榜 18:00 才发布）⇒「🏛同花顺榜」徽章 100% 不出现。根因是命中条件只有「同一天」，
 *   没有 TTL / 完整性 / 发布时点校验 ⇒ 当天第一次打开页面就把那天的缓存冻住。
 *
 * 本套件把修好的判据钉死（零网络、零数据依赖）：
 *   ① `atMinute` 的本地时区口径与非法入参；② 事故形态必须判「不可用」；③ 定版后写 / 覆盖够 / 刚取过 三种可用；
 *   ④ 缺字段一律判不可用（不猜）；⑤ `published` 的发布时点；⑥ 负向：阈值被改松时 ② 的形态会被误判（证明判据有牙）。
 *
 * 判据：`node test/test_day_cache.js`（< 1s）
 * ==========================================================================*/
"use strict";
const DC = require("../src/shared/day_cache.js");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const DAY = "20261127";
const at = (min) => DC.atMinute(DAY, min);                       /* 该日某分钟的绝对毫秒（本地口径） */
const iso = (min) => new Date(at(min)).toISOString();            /* 同一时刻的 UTC ISO（模拟 fetchedAt） */
const rows = (n) => new Array(n).fill(0).map((_, i) => ({ symbol: String(i).padStart(6, "0") + ".SZ" }));
const meta = (n, min) => ({ day: DAY, rows: rows(n), fetchedAt: iso(min) });
const AFTER_10MIN = at(9 * 60 + 40);                             /* 09:25 写 ⇒ 10 分钟后的"现在" */
const CLOSE = 15 * 60 + 5, LHB = 18 * 60 + 5;

console.log("=== 1. atMinute：本地时区口径 + 非法入参 ===");
chk("① '20261127' + 15:05 ⇒ 该日 15:05:00.000（本地时区）",
  (() => { const d = new Date(at(CLOSE)); return d.getFullYear() === 2026 && d.getMonth() === 10 && d.getDate() === 27 && d.getHours() === 15 && d.getMinutes() === 5 && d.getSeconds() === 0; })(),
  new Date(at(CLOSE)).toString());
chk("② 非法入参一律 null（不猜）：短日期 / 2月30日 / 负分钟 / 超过 24h / NaN",
  DC.atMinute("2026", CLOSE) === null && DC.atMinute("20260230", CLOSE) === null &&
  DC.atMinute(DAY, -1) === null && DC.atMinute(DAY, 24 * 60 + 1) === null && DC.atMinute(DAY, NaN) === null);
chk("③ 常量口径：封单 15:05 / 龙虎榜 18:05 / 节流 10 分钟 / 覆盖比 0.8",
  DC.CLOSE_FINAL_MIN === CLOSE && DC.LHB_FINAL_MIN === LHB && DC.REFRESH_MS === 10 * 60 * 1000 && DC.RATIO === 0.8);

console.log("\n=== 2. usable：事故形态必须判「不可用」 ===");
chk("④ ★ 事故形态（09:25 写 10 行 / 涨停 417 / 已过 10 分钟）⇒ 不可用",
  DC.usable(meta(10, 9 * 60 + 25), DAY, AFTER_10MIN, { finalMin: DC.CLOSE_FINAL_MIN, expect: 417 }) === false);
chk("⑤ 负向：同一份缓存**把阈值改松到 0.01** 就会被判「可用」⇒ ④ 不是恒真",
  DC.usable(meta(10, 9 * 60 + 25), DAY, AFTER_10MIN, { finalMin: DC.CLOSE_FINAL_MIN, expect: 417, ratio: 0.01 }) === true);
chk("⑥ 负向：同一份缓存**把「现在」提前到写入后 1 分钟** ⇒ 可用（节流生效，不重复打上游）",
  DC.usable(meta(10, 9 * 60 + 25), DAY, at(9 * 60 + 26), { finalMin: DC.CLOSE_FINAL_MIN, expect: 417 }) === true);

console.log("\n=== 3. usable：三种可用情形 ===");
chk("⑦ 写于定版之后（15:06）⇒ 终版可用，哪怕行数很少",
  DC.usable(meta(3, 15 * 60 + 6), DAY, at(20 * 60), { finalMin: DC.CLOSE_FINAL_MIN, expect: 417 }) === true);
chk("⑧ 早写但覆盖 ≥80%（417 × 0.8 = 334，实测 470 行）⇒ 够用",
  DC.usable(meta(470, 10 * 60), DAY, AFTER_10MIN, { finalMin: DC.CLOSE_FINAL_MIN, expect: 417 }) === true);
chk("⑨ 边界：正好 80%（334/417）算够用，333 行就不够（证明确实按比例判）",
  DC.usable(meta(334, 9 * 60 + 25), DAY, AFTER_10MIN, { finalMin: DC.CLOSE_FINAL_MIN, expect: 417 }) === true &&
  DC.usable(meta(333, 9 * 60 + 25), DAY, AFTER_10MIN, { finalMin: DC.CLOSE_FINAL_MIN, expect: 417 }) === false);
chk("⑨b 负向：`fetchedAt` 落在「现在之后」（时钟偏移/坏数据）⇒ 按「刚取过」处理（不会陷入重取风暴）",
  DC.usable(meta(333, 20 * 60), DAY, AFTER_10MIN, { finalMin: DC.CLOSE_FINAL_MIN, expect: 417 }) === true);

console.log("\n=== 4. usable：缺字段 / 跨日 一律不可用（不猜） ===");
chk("⑩ day 不匹配、fetchedAt 缺失或非法、rows 非数组 ⇒ 都不可用",
  DC.usable({ day: "20261126", rows: rows(9), fetchedAt: iso(CLOSE) }, DAY, AFTER_10MIN, {}) === false &&
  DC.usable({ day: DAY, rows: rows(9) }, DAY, AFTER_10MIN, {}) === false &&
  DC.usable({ day: DAY, rows: rows(9), fetchedAt: "不是时间" }, DAY, AFTER_10MIN, {}) === false &&
  DC.usable({ day: DAY, rows: null, fetchedAt: iso(CLOSE) }, DAY, AFTER_10MIN, {}) === false &&
  DC.usable(null, DAY, AFTER_10MIN, {}) === false);
chk("⑪ 不知道分母（expect=0）⇒ 只能靠时点判：早写 + 过 10 分钟 ⇒ 不可用（保守重取）",
  DC.usable(meta(10, 9 * 60 + 25), DAY, AFTER_10MIN, {}) === false &&
  DC.usable(meta(10, 9 * 60 + 25), DAY, AFTER_10MIN, { finalMin: DC.CLOSE_FINAL_MIN }) === false);

console.log("\n=== 5. published：龙虎榜 18:05 才发布 ===");
chk("⑫ 18:05 之前 ⇒ 未发布（不打上游）；18:05 之后 ⇒ 已发布",
  DC.published(DAY, at(12 * 60), DC.LHB_FINAL_MIN) === false &&
  DC.published(DAY, at(18 * 60 + 4), DC.LHB_FINAL_MIN) === false &&
  DC.published(DAY, at(18 * 60 + 6), DC.LHB_FINAL_MIN) === true);
chk("⑬ 判不了（坏日期）⇒ 判「已发布」（宁可多取一次，也不把数据永久关掉）",
  DC.published("2026", at(9 * 60), DC.LHB_FINAL_MIN) === true);
chk("⑭ 负向：发布时点写得过早（09:00）时 ⑫ 的第一项会被判「已发布」⇒ 口径确实来自 finalMin",
  DC.published(DAY, at(9 * 60 + 30), 9 * 60) === true);

console.log("\n=== 6. 接线：两个按日缓存都走这一份判据（不许各写一份） ===");
{
  const fs = require("fs"), path = require("path");
  const read = p => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const seal = read("src/fetch/seal_minute.js"), det = read("src/fetch/ftshare_enrich.js");
  chk("⑮ seal_minute 用 DC.usable + CLOSE_FINAL_MIN，且**空表不写盘**（否则空缓存被冻成「当天已取」）",
    /DC\.usable\(/.test(seal) && /DC\.CLOSE_FINAL_MIN/.test(seal) && /if \(rows\.length\) try \{/.test(seal) &&
    /stale: true/.test(seal));
  chk("⑯ ftshare_enrich 用 DC.usable + LHB_FINAL_MIN，且未到发布时点不打上游（pending）",
    /DC\.usable\(/.test(det) && /DC\.LHB_FINAL_MIN/.test(det) && /DC\.published\(/.test(det) && /pending: true/.test(det));
  chk("⑰ 分母接上了：lhb_enrich 把当前涨停家数当 expect 传下去",
    /getSealMap\(day, \{ expect:/.test(read("src/server/lhb_enrich.js")));
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
