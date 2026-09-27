#!/usr/bin/env node
/* =============================================================================
 * trading_days.js — **真实交易日历**（唯一真相源：`daily_bars_long.js` 的 `DATES_LONG`）
 *
 * 为什么需要它：`flow.carried`（"最新存档日几乎全是搬移口径"）是不是**问题**，取决于
 * "那天到底有没有新报价" —— 周末/节假日没有新报价 ⇒ 搬移是正确的、不是故障。
 * 之前只能看存档**自己**的标记（`nonTrade` / 自报 `date`），但那两处都是**写的人**判的：
 * 实测 2026-09-25（中秋，周五）**没有** `nonTrade` 标（写它的人只认周末），于是节假日仍会误报。
 * 现在改成问**日历**（`DATES_LONG` 由 `bars_fetch.js` 从各股真实日期并集生成、覆盖 ≥50% 标的才留，
 * 是"精确日期映射与外部数据 join 的唯一依据"，picks 回放也用它）。
 *
 * ⚠ 只读**文件头**，不 require 整个模块：`daily_bars_long.js` 现在 16.9MB，
 *   `require` 实测 **362ms / +89MB RSS**，而日历在第 8 行（~9KB）—— 读头解析实测 **1ms**。
 *   内容新鲜度用 `size:mtime` 做键，变了就重读（等价于 `fresh_require` 的指纹思想，代价小得多）。
 *
 * ⚠ **拿不到日历就返回 `null`，绝不假装"那天不是交易日"**：调用方（观测层）必须自己决定降级路径。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DATA = require("../../data_root.js").DATA;

const FILE = "daily_bars_long.js";
const HEAD_BYTES = 512 * 1024;      /* 日历在第 8 行（~9KB）；512KB 是余量，不是需求 */
const MIN_DAYS = 20;                /* 少于 20 天当作"不可用"：宁可不判，不许误判 */
let cache = null;                   /* {key, dates, set, src} */

function readHead(p) {
  const fd = fs.openSync(p, "r");
  try {
    const b = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, b, 0, HEAD_BYTES, 0);
    return b.toString("utf8", 0, n);
  } finally { fs.closeSync(fd); }
}

/** 载入日历；文件缺 / 解析不到 / 太短 ⇒ `null`（不缓存失败结果，下次再试）。
 *  `root` = **数据根**（默认 `data_root.DATA`）—— 必须与调用方读存档用的是**同一个根**，
 *  否则 `--dir=<别的数据目录>` 或测试夹具会拿"默认数据根的日历"去判"别处的存档"。 */
function load(force, root) {
  const p = path.join(root || DATA, FILE);
  let st;
  try { st = fs.statSync(p); } catch (e) { return null; }
  const key = p + ":" + st.size + ":" + st.mtimeMs;
  if (!force && cache && cache.key === key) return cache;
  let text;
  try { text = readHead(p); } catch (e) { return null; }
  const m = text.match(/const DATES_LONG\s*=\s*\[([^\]]*)\]/);
  if (!m) return null;
  const dates = m[1].split(",").map(s => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
  if (dates.length < MIN_DAYS) return null;
  /* `BARS_META_LONG` 紧跟日历声明（也在文件头里），它带 `gen`（生成本文件的时刻）——
   * 那是日历的**知识边界**：日线在 `gen` 时抓过，所以 ≤ gen 那天为止的交易日历是完整的。
   * ⚠ 别去 `JSON.parse` 整个 meta：它是 JS 对象字面量（键没引号、还嵌了 `src:{}`），只取 `gen` 即可。 */
  let gen = null;
  const mi = text.indexOf("const BARS_META_LONG");
  if (mi >= 0) { const mg = text.slice(mi, mi + 400).match(/\bgen:\s*"([^"]+)"/); if (mg) gen = mg[1]; }
  cache = {
    key: key, dates: dates, set: new Set(dates), gen: gen,
    src: FILE + " 的 DATES_LONG（" + dates.length + " 天：" + dates[0] + "~" + dates[dates.length - 1] +
      (gen ? "，日线生成于 " + gen : "") + "）"
  };
  return cache;
}

/** `20260925` / `2026-09-25` / `2026/09/25` ⇒ `20260925` */
const ymd = (d) => String(d == null ? "" : d).replace(/\D/g, "").slice(0, 8);
const iso = (d) => { const s = ymd(d); return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : null; };

/** 某日是不是**真实交易日**：`true`/`false`，**`null` = 判不了**（日历不可用 / 该日超出它的知识边界）。
 *  三段判据（**顺序要紧**）：
 *   ① `≤ 日历末日`        → 直接查集合（**权威，节假日也算**：中秋 09-25 不在集合里 ⇒ 非交易日）；
 *   ② `(末日, gen 那天]`  → 日历是在 `gen` 抓的 ⇒ 那天要开市就必然会进日历 ⇒ **非交易日**；
 *   ③ 其余                 → **`null`（判不了）**，交给调用方降级。
 *  ⚠ ③ 必须是 null 而不是 false：日线还没更新到那天时，"查不到"叫"日历还没覆盖到"，
 *    不叫"那天不是交易日" —— 当成 false 会**把真问题洗成正常**（工作日却拿到陈旧日线时，
 *    搬移会被当成"节假日正常"）。 */
function isTradingDay(date, root) {
  const c = load(false, root);
  if (!c) return null;
  const s = iso(date);
  if (s == null) return null;
  const first = c.dates[0], last = c.dates[c.dates.length - 1];
  const horizon = c.gen ? c.gen.slice(0, 10) : last;
  if (s < first) return null;            /* 比日历起点还早 ⇒ 判不了 */
  if (s <= last) return c.set.has(s);    /* ① 日历覆盖范围内：权威 */
  if (s <= horizon) return false;        /* ② 日历在 horizon 抓过 ⇒ 那天确实没开市 */
  return null;                           /* ③ 知识边界之外：判不了 */
}

function last(root) { const c = load(false, root); return c ? c.dates[c.dates.length - 1] : null; }
/** 落盘时刻是否**早于该日收盘**（A 股 15:00 +08）—— 早于 ⇒ 这份快照的 `price/chg` 是**盘中值**。
 *  ⚠ `ts` 缺失/不可解析 ⇒ **`false`（不判）**：绝不因为"时钟读不到"就宣称它是盘中快照。 */
function isBeforeClose(date, ts) {
  const s = iso(date);
  const t = Date.parse(ts);
  return s != null && isFinite(t) && t < Date.parse(s + "T15:00:00+08:00");
}function dates(root) { const c = load(false, root); return c ? c.dates.slice() : null; }

/** 存档日"**没有当天新报价**"的判定 —— **以日历为准**，日历不可用才退回存档自己的标记。
 *  @param date 存档文件名里的日期（YYYYMMDD）
 *  @param snap 该存档的顶层对象（可能带 `nonTrade` / `date`）
 *  @param root **数据根**（与存档同一处）
 *  @returns {{nonTrade:boolean, src:string}} */
function nonTradeOf(date, snap, root) {
  const t = isTradingDay(date, root);
  if (t === true) return { nonTrade: false, src: "日历：交易日" };
  if (t === false) return { nonTrade: true, src: "日历：非交易日" };
  const arch = !!((snap && snap.nonTrade === true) || (snap && snap.date && ymd(snap.date) !== ymd(date)));
  return { nonTrade: arch, src: arch ? "日历不可用 ⇒ 存档自标" : "日历不可用 ⇒ 无标记" };
}

/** 存档日列表对**交易日历**的覆盖 —— 唯一日历就是本模块，所以"哪几天该有存档"只在这里判一次。
 *  · `trading/covered/missing`：从**首个存档日**到**日历末日**之间的交易日（`isTradingDay === true`）里，
 *    有几个有存档、哪几天**没有**（链停了几天的情形因此可见，而不是只剩"存档 N 天"这种看不出口径的数）；
 *  · `beyond`：`isTradingDay === null`（超出日历知识边界）⇒ **判不了**，**绝不算进 `missing`**（N12 的老纪律）；
 *  · `nonTrade`：有存档、日历判为**非交易日**的（周末/节假日的搬移快照 —— 正常，不是缺）。
 *  @param list 存档日期数组（`YYYYMMDD` 或 `YYYY-MM-DD` 都收）@param root 数据根 */
function coverage(list, root) {
  const days = (list || []).map(d => ymd(d)).filter(Boolean).sort();
  const out = { days: days.length, trading: 0, covered: 0, missing: [], beyond: 0, nonTrade: 0 };
  if (!days.length) return out;
  const have = new Set(days);
  (dates(root) || []).map(d => ymd(d)).forEach(d => {
    if (d < days[0] || isTradingDay(d, root) !== true) return;
    out.trading++;
    if (have.has(d)) out.covered++; else out.missing.push(d);
  });
  days.forEach(d => { const t = isTradingDay(d, root); if (t === null) out.beyond++; else if (t === false) out.nonTrade++; });
  return out;
}

module.exports = {
  load: load, isTradingDay: isTradingDay, last: last, dates: dates, nonTradeOf: nonTradeOf, isBeforeClose: isBeforeClose,
  coverage: coverage,
  ymd: ymd, iso: iso, FILE: FILE, HEAD_BYTES: HEAD_BYTES
};
