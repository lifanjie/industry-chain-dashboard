#!/usr/bin/env node
/* =============================================================================
 * trading_days.js — **真实交易日历**（两半合一：`daily_bars_long.js` 的 `DATES_LONG` 管**过去**、
 *   法定休市表 `HOLIDAY_BLOCKS` 管**今天与将来**；`dayStateOf` / `sessionOf` 是唯一判定）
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

/** `20260925` / `2026-09-25` / `2026/09/25` / `Date` ⇒ `20260925`。
 *  ⚠ `Date` 必须**按本地日历**取年月日（`String(date)` 里混着星期与时区数字，走正则解析会得到垃圾）。 */
const ymd = (d) => {
  if (d instanceof Date) { const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()); }
  return String(d == null ? "" : d).replace(/\D/g, "").slice(0, 8);
};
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
  const firstIsBar = c.gen ? c.gen.slice(0, 10) : last;
  if (s < first) return null;            /* 比日历起点还早 ⇒ 判不了 */
  if (s <= last) return c.set.has(s);    /* ① 日历覆盖范围内：权威 */
  /* ② 日历没覆盖到这一天。**公告过的年份由交易所的休市表定**（那张表是"该关的都列了"的穷举表）：
   *   列了 ⇒ 休市；没列且是工作日 ⇒ 交易日。⚠ 这里**不再用 `gen` 当知识边界**：`BARS_META_LONG.gen`
   *   是"日线文件什么时候生成的"，本机实测是**当天 00:33（开盘前）**，于是**当天**会落进
   *   "抓过 ⇒ 那天没开市"那条老分支被判 false —— 实测 `isTradingDay('20261009')===false` 而
   *   `dayStateOf('2026-10-09')` 靠另一条 `beyondCal` 校正判成 `trading`：**同一模块两条判据对同一天
   *   给相反答案**，而 `isNonTradeDay`/`history_backfill` 只信前者 ⇒ 逐日存档被判"与日历不一致"（N13 真数据整门红）。 */
  if (HOLIDAY_YEARS[s.slice(0, 4)]) {
    if (HOLIDAYS[s]) return false;
    const dow = (date instanceof Date) ? date.getDay() : new Date(s + "T12:00:00").getDay();
    return !(dow === 0 || dow === 6);
  }
  const horizon = c.gen ? c.gen.slice(0, 10) : last;
  if (s <= horizon) return false;        /* ③ 没公告的年份：日历在 horizon 抓过 ⇒ 那天确实没开市 */
  return null;                           /* ④ 其余：判不了 */
}

/* ── 法定休市表（节假日）—— 日历的**另一半**：`DATES_LONG` 只认识过去 ────────────────
 * `DATES_LONG` 是**从已发生的日线里推出来的**："今天是不是节假日"它**答不了**（今天的日线要等收盘后才有）。
 * 于是所有"按星期 + 钟点"的判定在长假里一律误判成"交易中"：实测 2026-10-01（国庆，周四）界面左上角
 * 仍显示「A股 交易中（上午）」，服务端还在每 5 分钟打上游、15:05 照样触发起收盘链。
 * 本表照抄**上交所《2026年部分节假日休市安排》**（2025-12-22 公告；深交所同期同表），只记
 * "哪几天休市"（含首尾）。**没有该年份的表 = `unknown`**（调用方退回旧口径，绝不猜"休市"）。
 * 校对：2026-09-25（中秋，周五）休市 ← 与本仓存档实测的 `nonTrade` 一致（交叉验证通过）。 */
const HOLIDAY_SRC = "上交所《2026年部分节假日休市安排》(2025-12-22) + 国办发明电〔2026〕10号（2027年，2026-11-05）";
const HOLIDAY_BLOCKS = [
  ["2026-01-01", "2026-01-03", "元旦"], ["2026-02-15", "2026-02-23", "春节"],
  ["2026-04-04", "2026-04-06", "清明节"], ["2026-05-01", "2026-05-05", "劳动节"],
  ["2026-06-19", "2026-06-21", "端午节"], ["2026-09-25", "2026-09-27", "中秋节"],
  ["2026-10-01", "2026-10-07", "国庆节"],
  /* 2027（2026-12-11 补：国办发明电〔2026〕10号，2026-11-05 发布；交易所休市同表。调休上班的 1/31、2/14、5/8、9/26、10/9 都是周末 ⇒ 天然非交易日） */
  ["2027-01-01", "2027-01-03", "元旦"], ["2027-02-05", "2027-02-13", "春节"],
  ["2027-04-03", "2027-04-05", "清明节"], ["2027-05-01", "2027-05-05", "劳动节"],
  ["2027-06-09", "2027-06-09", "端午节"], ["2027-09-15", "2027-09-15", "中秋节"],
  ["2027-10-01", "2027-10-07", "国庆节"]
];
const HOLIDAYS = {};                                        /* "2026-10-01" → {name, note} */
const HOLIDAY_YEARS = {};                                   /* 公告过的年份（**该年未列出的工作日就是交易日**） */
HOLIDAY_BLOCKS.forEach(function (b) {
  HOLIDAY_YEARS[b[0].slice(0, 4)] = true;
  for (const d = new Date(b[0] + "T12:00:00"), e = new Date(b[1] + "T12:00:00"); d <= e; d.setDate(d.getDate() + 1)) {
    HOLIDAYS[iso(d)] = { name: b[2], note: b[2] + "：" + b[0] + " 至 " + b[1] + " 休市" };
  }
});
/** 该日是否在**法定休市表**里（只覆盖公告过的年份；没公告的年份返回 `null` = 不知道） */
function holidayOf(date) { const s = iso(date); return (s && HOLIDAYS[s]) ? HOLIDAYS[s] : null; }

/** 某日的**开市状态** —— 「为什么不开市」的**唯一判定**（节假日表 → 周末 → 日线日历 → 判不了）。
 *  @returns {{state:"holiday"|"weekend"|"trading"|"unknown", why:string, note:string|null, src:string|null}} */
function dayStateOf(date, root) {
  const s = iso(date);
  if (s == null) return { state: "unknown", why: "判不了（日期读不出）", note: null, src: null };
  const hol = HOLIDAYS[s];
  /* 表在周末之前判：长假里的周六周日也属于公告的休市期（徽章该说"国庆假期"而不是"周末休市"） */
  if (hol) return { state: "holiday", why: hol.name + "假期", note: hol.note, src: HOLIDAY_SRC };
  const dow = (date instanceof Date) ? date.getDay() : new Date(s + "T12:00:00").getDay();
  if (dow === 0 || dow === 6) return { state: "weekend", why: "周末休市", note: null, src: "周末（交易所不开市）" };
  const t = isTradingDay(s, root);
  /* ★ 2026-10-09：知识边界（`BARS_META_LONG.gen`）的规则已**收敛进 `isTradingDay` 一处**
   *   （那里分支 ③ 按"公告年的未列出工作日就是交易日"办）—— 这里不再自己算 `beyondCal` 校正，
   *   否则又是"两条判据对同一天给相反答案"。`t === null` 只可能来自"比日历起点还早"或"没公告的年份"。 */
  if (t === true) return { state: "trading", why: "交易日", note: null, src: "日历：DATES_LONG" };
  if (t === false) return { state: "holiday", why: "非交易日", note: s + " 不在日线日历里（节假日或临时休市）", src: "日历：DATES_LONG" };
  /* 判不了（这一天的日线还没生成、或年份没公告）时，**公告年的未列出工作日就是交易日** —— 交易所的休市公告
   * 是"该关的都列了"的穷举表。没公告的年份仍然 `unknown`。 */
  if (HOLIDAY_YEARS[s.slice(0, 4)]) return { state: "trading", why: "交易日", note: null, src: HOLIDAY_SRC + "：该年休市日已穷举" };
  return { state: "unknown", why: "判不了（日历未覆盖到这一天）", note: null, src: null };
}
/** 下一个**交易日**：逐日往后找，碰到判不了的日子就返回 `null`（**不许瞎猜**成交易日） */
function nextOpen(date, root) {
  const d = new Date(date instanceof Date ? date.getTime() : Date.parse(iso(date) + "T12:00:00"));
  if (isNaN(d.getTime())) return null;
  for (let i = 0; i < 40; i++) {
    d.setDate(d.getDate() + 1);
    const st = dayStateOf(d, root).state;
    if (st === "trading") return iso(d);
    if (st === "unknown") return null;
  }
  return null;
}
/** 上一个**交易日**：逐日往前找，碰到判不了的日子就返回 `null`（**不许瞎猜**）。
 *  ★ C4（2026-11-17）：两融"上一交易日"原先是周末启发式（长假里会落在休市日）⇒ 收口到日历。 */
function prevOf(date, root) {
  const d = new Date(date instanceof Date ? date.getTime() : Date.parse(iso(date) + "T12:00:00"));
  if (isNaN(d.getTime())) return null;
  for (let i = 0; i < 40; i++) {
    d.setDate(d.getDate() - 1);
    const st = dayStateOf(d, root).state;
    if (st === "trading") return iso(d);
    if (st === "unknown") return null;
  }
  return null;
}
/** 当前（或给定时刻）的**开市态** —— `/api/health` 下发、界面徽章与健康面都读这一份。
 *  `open` = 「现在该不该抓行情」：早上 **09:25–11:30** + 下午 **13:00–15:05**（含 15:05 那一分钟），且当天不是
 *  周末/节假日；另给 `midday`（是否午休）供界面说清"为什么现在不抓"。`unknown` 一律**退回旧口径**（按星期+钟点）。
 *  ★ 2026-10-09 修：原来是一整段 09:25–15:05、**没有午休** ⇒ 一天逐 5 分钟跑 `dueSnapshot`，**11:35–12:55 共 17 个
 *  槽位**被排成 `in-session`（午休每 5 分钟白打一遍 975 只上游，越打越容易被限流），`open` 在午休也报 true。 */
function sessionOf(now, root) {
  const d = now || new Date();
  const st = dayStateOf(d, root);
  const mins = d.getHours() * 60 + d.getMinutes();
  const closed = st.state === "holiday" || st.state === "weekend";
  const amOpen = mins >= 9 * 60 + 25 && mins <= 11 * 60 + 30;
  const pmOpen = mins >= 13 * 60 && mins <= 15 * 60 + 5;
  const midday = mins > 11 * 60 + 30 && mins < 13 * 60;
  return Object.assign({ day: iso(d), open: !closed && (amOpen || pmOpen), midday: !closed && midday,
    nextOpen: closed ? nextOpen(d, root) : null }, st);
}

function last(root) { const c = load(false, root); return c ? c.dates[c.dates.length - 1] : null; }
/** 落盘时刻是否**早于该日收盘**（A 股 15:00 +08）—— 早于 ⇒ 这份快照的 `price/chg` 是**盘中值**。
 *  ⚠ `ts` 缺失/不可解析 ⇒ **`false`（不判）**：绝不因为"时钟读不到"就宣称它是盘中快照。 */
function isBeforeClose(date, ts) {
  const s = iso(date);
  const t = Date.parse(ts);
  return s != null && isFinite(t) && t < Date.parse(s + "T15:00:00+08:00");
}
function dates(root) { const c = load(false, root); return c ? c.dates.slice() : null; }
/** 日历的**知识边界**（"日线抓过到哪一天"）：`BARS_META_LONG.gen` 的日期部分（`YYYYMMDD`），取不到返回 null。
 *  ⚠ 为什么必须有它：`DATES_LONG` **只到已收盘那根 K 线为止**（10-08 抓的日线里没有 10-09），
 *  于是"日历里没有"这件事对**未来**的日子毫无信息量 —— 见 `dayStateOf` 里那段等长守卫的说明。 */
function calendarThrough(root) {
  const c = load(false, root);
  if (!c || !c.gen) return null;
  const m = String(c.gen).match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? (m[1] + m[2] + m[3]) : null;
}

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

/** 给**逐日存档**盖「非交易日」戳 —— 这是这一条规则的**唯一实现**（两个写入方都调它）。
 *  为什么必须有：存档的两个写入方（`snapshot_core.saveResult` 的 `keep` 分支、`history_backfill.writeCoverage`）
 *  各自写自己那份 `nonTrade/partial/partialReason` 时**只有一处真的盖了**（回填路径）；
 *  快照路径从不盖章 ⇒ 节假日/周末的搬移快照与日历对不上，`test_loop_calendar` 的 N13（真数据）反复红，
 *  而且当天手工补好、下次重启快照又把它覆盖回去（2026-10-01 实测）。
 *  @param snap 该存档的顶层对象（**就地**改） @param date 存档日（`YYYYMMDD` / `YYYY-MM-DD` / 文件名 / 完整路径都收）
 *  @param knownNonTrade 调用方**已经**判出"非交易日"时传 true（例：`history_backfill.isNonTradeDay` 对日历判不了的日子
 *    会退回周末口径 —— 那是它有意的降级，这里不替它推翻）；不传则由日历判，`null`（判不了）**不盖章**
 *  @param root 数据根（读日线日历用；不传 = 默认数据根，与改动前的 `isTradingDay(d)` 同根）。公告过的节假日/周末**不需要**它。
 *  @returns {boolean} 盖了戳 ⇒ true；交易日或**判不了** ⇒ false（不猜） */
function stampNonTrade(snap, date, knownNonTrade, root) {
  if (!snap) return false;
  /* 先剥目录与 `.json`：直接拿路径喂 `ymd()` 会把路径里的数字当日期（`D:/dsh2/…/20261001.json` ⇒ `22026100`） */
  const d = ymd(String(date == null ? "" : date).replace(/^.*[\\/]/, "").replace(/\.json$/, ""));
  if (d.length !== 8) return false;
  /* ★ N326 修（2026-10-01，三态普查红）：判「非交易日」必须走 `dayStateOf` —— 本模块的**唯一判定**
   *   （节假日表 → 周末 → 日线日历 → 判不了），而不是只问日历那一半。
   *   只问 `isTradingDay` 的实测后果：它**只读** `daily_bars_long.js`，文件缺/还没生成 ⇒ `null` ⇒
   *   **公告过的**国庆 10-01 也盖不上戳（`test_badge_clock` N326 在「未生成/部署」两态红、本机绿，
   *   项数 71 → 70）。而快照路径最需要盖戳的场景（换机、新部署、日线还没抓）恰好就是"日历文件缺失"。
   *   公告表与周末口径都不依赖那个文件 ⇒ 与徽章/健康面（`sessionOf`）自此同一份判据。
   *   `unknown`（没公告的年份 且 日历判不了）仍**不盖章**：判不了就不猜。 */
  const st = dayStateOf(d, root).state;
  const nt = knownNonTrade === true || st === "holiday" || st === "weekend";
  if (!nt) return false;
  snap.partial = true;
  snap.nonTrade = true;
  snap.partialReason = "非交易日快照（周末/节假日），不代表完整交易日截面";
  return true;
}

module.exports = {
  load: load, isTradingDay: isTradingDay, last: last, dates: dates, nonTradeOf: nonTradeOf, isBeforeClose: isBeforeClose,
  coverage: coverage, dayStateOf: dayStateOf, holidayOf: holidayOf, nextOpen: nextOpen, prevOf: prevOf, sessionOf: sessionOf,
  stampNonTrade: stampNonTrade,
  HOLIDAY_BLOCKS: HOLIDAY_BLOCKS, HOLIDAY_SRC: HOLIDAY_SRC,
  ymd: ymd, iso: iso, FILE: FILE, HEAD_BYTES: HEAD_BYTES
};
