/* =============================================================================
 * bars_append.js — `bars` 的**只追加当日一根**路径（P4；默认关，`BARS_APPEND=1` 才走）
 *
 * 为什么：`bars` 每天把 2220 只 × 640 根全量重抓（conc 8 实测 52.2s）。而当日那根
 *   **原始价 == 前复权价**（前复权锚在最新价，实测 20 只 0 不一致），所以可以只取"今天一根"追加。
 *
 * 三条必须同时成立（都是实测钉出来的，见 docs/roadmap.md §七百四十三/四十五/四十八）：
 *   ① **单位按板归一**：`market-kline.volume` 是**股**，本地 `v` 是**手** —— 但**科创板 688/689 本地就是股**
 *      （实测 688111/688981 比值 1.00，600036/600519 是 100）⇒ 追加要按板取整，否则 688 的量错 100 倍。
 *   ② **只追加与日历对齐的票**（`ld === 日历末根`）：`ld` 为 null 或更早的（停牌/合并旧缓存留下的）
 *      说明这一只没对齐，硬追加会把错位写进长历史。全池实测 **2232 只里 25 只**属于这一类。
 *   ③ **除权日不走追加**：当日有除权的票要全量重抓（判据 = 东财 `RPT_SHAREBONUS_DET` 的 `EX_DIVIDEND_DATE`）；
 *      只要池内有除权票就**整步回退全量**（简单、慢一次但不会混两个锚）。
 *
 * 回退策略：任何一条不满足 / 拿不到当日行情 / 行数不足 ⇒ 返回 `null`，调用方照旧全量重抓（**失败即回退**）。
 * 判据：`node tools/bars_append_roundtrip.js`（正文逐字节一致，实测 2203/2203）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const DATA = require("../../data_root.js").DATA;
const PR = require("./prev_data_read.js");
const MO = require("../shared/market_of.js");
const ASH = require("./ashare_source.js");

const LONG_NAME = "daily_bars_long.js";
const LONG_C = 640, LONG_V = 640;          /* 与 bars_fetch 的默认长历史一致；不一致时 run() 会回退（比对不上日历长度） */
const isStar = c => /^(688|689)/.test(String(c));

/** `market-kline.volume` → 本地 `v` 的约定（688/689 是股，其余是手；**必须取整**）。 */
function volToLocal(code, v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!isFinite(n)) return null;
  return Math.round(n / 100);   /* ★ 2026-11-15 起本地**统一是手**（科创板的历史已归一）⇒ market-kline 的股一律 ÷100 */
}

/** 当日除权票（失败返回 `null` —— 调用方据此**不许**追加）。 */
async function exDivCodes(day) {
  try {
    const u = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_SHAREBONUS_DET&columns=ALL&filter=" +
      encodeURIComponent("(EX_DIVIDEND_DATE='" + day + "')") + "&pageNumber=1&pageSize=500";
    const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://data.eastmoney.com/" } });
    const j = await r.json();
    const set = new Set();
    ((j && j.result && j.result.data) || []).forEach(x => { if (x.SECURITY_CODE) set.add(String(x.SECURITY_CODE)); });
    return set;
  } catch (e) { return null; }
}

/**
 * 准备"今日一根"。返回 `{map, day}`（map: code → 已追加好的 bar 对象，含 `_d`）或 `null`（调用方回退全量）。
 * @param {{dir:string, codes:string[], day:string, log?:Function, longC?:number, longV?:number}} o
 */
async function prepare(o) {
  const opt = o || {}, log = typeof opt.log === "function" ? opt.log : function () { };
  const dir = opt.dir || DATA, day = opt.day;
  const longC = opt.longC || LONG_C, longV = opt.longV || LONG_V;
  const longPath = path.join(dir, LONG_NAME);
  const bars = PR.readConst(longPath, "DAILY_BARS_LONG"), dates = PR.readArray(longPath, "DATES_LONG");
  if (!day || !dates.length || dates.length !== longC) { log("[bars-append] 日历不可用（" + dates.length + " 天，需 " + longC + "）⇒ 回退全量"); return null; }
  if (dates[dates.length - 1] === day) { log("[bars-append] 当日已在长历史里 ⇒ 不重复追加"); return null; }
  if (dates[dates.length - 1] > day) { log("[bars-append] 日历末根 " + dates[dates.length - 1] + " 已晚于 " + day + " ⇒ 回退全量"); return null; }

  const want = (opt.codes || []).filter(c => bars[c]);
  const r = await ASH.restGet("/v1/market-kline", { date: day, codes: want.map(MO.symbolOf).join(",") });
  const rows = (r.body && r.body.data) || [];
  if (rows.length < want.length * 0.9) { log("[bars-append] 当日行情只回 " + rows.length + "/" + want.length + " 只 ⇒ 回退全量"); return null; }
  /* ★ 日期必须逐行核对：`market-kline` 传了 date 但**没有那天**时可能回别的一天（上游静默回退），
   *   那种行一旦被追加就是把旧 K 线盖到新日期上 —— 行数够也不许用。 */
  const onDay = rows.filter(x => String(x.time || "").slice(0, 10) === day).length;
  if (onDay < rows.length * 0.9) { log("[bars-append] 返回行里只有 " + onDay + "/" + rows.length + " 行是 " + day + "（上游可能回退到别的日期）⇒ 回退全量"); return null; }
  const div = await exDivCodes(day);
  if (!div) { log("[bars-append] 除权清单取不到 ⇒ 保守回退全量"); return null; }
  const inPool = want.filter(c => div.has(c));
  if (inPool.length) { log("[bars-append] 当日有 " + inPool.length + " 只除权（" + inPool.slice(0, 6).join(",") + "）⇒ 回退全量"); return null; }

  const map = {}, stat = { ok: 0, unaligned: 0, noDay: 0 };
  rows.forEach(x => {
    const code = String(x.code || "").replace(/^(sh|sz|bj)/, "");
    const b = bars[code];
    if (!b || b.ld !== dates[dates.length - 1]) { stat.unaligned++; return; }   /* ② 只追加对齐的 */
    const v = volToLocal(code, x.volume);
    if (v == null) { stat.noDay++; return; }
    map[code] = {
      c: (b.c || []).concat([Number(x.close)]), v: (b.v || []).concat([v]),
      o: (b.o || []).concat([Number(x.open)]), h: (b.h || []).concat([Number(x.high)]),
      l: (b.l || []).concat([Number(x.low)]),
      y0: b.y0 == null ? null : b.y0, last: day,
      _d: dates.concat([day]).slice(-longC),                 /* run() 的日历汇总就读它 */
      _keep: { c: (b.c || []).slice(-longC), v: (b.v || []).slice(-longV), o: (b.o || []).slice(-longC), h: (b.h || []).slice(-longC), l: (b.l || []).slice(-longC) }
    };
  });
  const n = Object.keys(map).length;
  if (n < want.length * 0.9) { log("[bars-append] 可追加只数 " + n + "/" + want.length + " 太少 ⇒ 回退全量"); return null; }
  log("[bars-append] 今日一根已备好：可追加 " + n + " 只（未对齐 " + stat.unaligned + " / 无行情 " + stat.noDay + "）· 日期 " + day);
  return { map: map, day: day };
}

module.exports = { LONG_NAME, LONG_C, LONG_V, isStar, volToLocal, exDivCodes, prepare };
