/* =============================================================================
 * ashare_quote.js — 用付费 A股数据 API 的 `/v1/quote` 做**主表行情主源**（批量取数）
 *
 * 为什么（2026-10-08 用户拍板："用付费源作主力，东财有限流不稳定"）：
 *   东财 `push2/ulist.np` 被按连接限流（本仓有多次实测：熔断、板块沿用旧份、抓取全失败）。
 *   付费 `/v1/quote` 的 `code` 参数**接受逗号分隔的多只** ⇒ 一次就能拿一大片。
 *
 * ★ 四条实测结论（都写进代码里，别凭记忆改）：
 *   ① **分块是正确性要求，不是优化**：975 只一次塞进去**实测只回 966 只、静默丢 9 只**
 *      （点名：sz300365 sz002202 sz002487 sh603606 sh600030 sh601688 sh601995 sz000627 sh920961）。
 *      块大小 300 实测 8355ms / 9000 行 / **300 只一只不丢** ⇒ 默认 300。
 *   ② **必须断言"到齐"**：丢了就单只重试，仍丢则把丢的**如实报出来**（`lost`），绝不假装齐全。
 *   ③ **单位**：`volume` 是**股**（本仓 `f5` 要手 ⇒ /100）；`amount` 是**元**（与 `f6` 同口径，直接用）。
 *   ④ 返回是 `每只 × 30 行` 的**平铺数组**，每行带 `symbol` ⇒ 按 `symbol` 归组取**首行**即最新一根。
 *      首行是当日（实测 `2026-10-08`，与腾讯收盘现价逐字段一致）。
 *
 * ⚠ 本模块**不自己发请求**：`fetchQuote` 由调用方注入（生产注入 `ashare_source.api.quote`）⇒ 离线可测。
 * ==========================================================================*/
"use strict";

const ROW = require("../shared/ulist_row.js");

/** 默认块大小（实测 300 一只不丢；975 一次会丢 9 只）。 */
const DEFAULT_CHUNK = 300;
/** 块上限（再大就接近"整池塞"的丢数区，不许手滑调过头）。 */
const MAX_CHUNK = 400;

function chunkSizeOf(env) {
  const e = env || process.env;
  const n = parseInt(e.ASHARE_QUOTE_CHUNK == null ? "" : e.ASHARE_QUOTE_CHUNK, 10);
  if (!isFinite(n) || n <= 0) return DEFAULT_CHUNK;
  return Math.min(n, MAX_CHUNK);
}

/** 6 位代码 → `sh/sz/bj` + 代码（唯一实现在 `market_of`）。 */
const symOf = require("../shared/market_of.js").symbolOf;
/** 带前缀的 symbol → 6 位代码（`sh600000` → `600000`）。`lost` 对外一律用 6 位代码。 */
const codeOf = s => String(s == null ? "" : s).replace(/^[a-z]{2}/i, "");

/** 把平铺的 `每只×30 行` 归组成 `{ sh600000: [30 行…] }`（纯函数）。 */
function groupBySymbol(rows) {
  const m = {};
  (rows || []).forEach(r => {
    if (!r || !r.symbol) return;
    (m[r.symbol] || (m[r.symbol] = [])).push(r);
  });
  /* 每只内部按日期降序（首行 = 最新）—— 依赖上游顺序会静默取到错的"最新" */
  Object.keys(m).forEach(k => m[k].sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))));
  return m;
}

/**
 * 一组 30 行 → 主表要的那一行（`rowOf` 形状 + 资金流留空等东财/新浪补）。
 * @param {string} code6 6 位代码
 * @param {Array} bars 该只的 30 行（**降序**，[0] 为最新）
 * @param {object} [extra] 额外的资金流字段（`{f62,f184,f66,flowSrc}`）与 `{pe,mcapYi}`
 */
function toRow(code6, bars, extra) {
  const x = extra || {};
  const cur = (bars && bars[0]) || null;
  if (!cur) return null;
  const prev = (bars && bars[1]) || null;
  const last = parseFloat(cur.last), prevClose = prev ? parseFloat(prev.last) : null;
  const chgAmt = (isFinite(last) && prevClose != null && isFinite(prevClose)) ? last - prevClose : null;
  const chg = (chgAmt != null && prevClose) ? (chgAmt / prevClose) * 100 : null;
  return ROW.rowOf({
    code: code6,
    price: isFinite(last) ? last : null,
    chg: chg,
    chgAmt: chgAmt,
    /* volume 是**股** ⇒ /100 转**手**（本仓 f5 的口径） */
    volumeHand: cur.volume == null ? null : parseFloat(cur.volume) / 100,
    /* amount 是**元** ⇒ 与 f6 同口径，直接给 */
    amountYuan: cur.amount,
    turnover: cur.turnover,
    pe: x.pe != null ? x.pe : (cur.pe != null ? cur.pe : null),
    mcapYi: x.mcapYi != null ? x.mcapYi : (cur.mcap != null ? cur.mcap : null),
    prevClose: prevClose,
    open: cur.open, high: cur.high, low: cur.low,
    flowSrc: x.flowSrc, f62: x.f62, f184: x.f184, f66: x.f66
  });
}

/** 把 `code6` 数组切成块（纯函数）。 */
function chunksOf(codes, size) {
  const out = [], n = size || DEFAULT_CHUNK;
  for (let i = 0; i < codes.length; i += n) out.push(codes.slice(i, i + n));
  return out;
}

/**
 * 批量取行情 → `{ "600000": {f2…f12…}, … }`。
 * @param {{codes:string[], fetchQuote:Function, chunk?:number, pe?:object, mcap?:object, log?:Function, retryLost?:boolean}} o
 *        · `codes` **6 位代码**数组（内部转 `sh/sz/bj`）
 *        · `fetchQuote(symbolsCsv)` **必传**（注入 `ashare_source.api.quote`）
 *        · `pe` / `mcap` 可选：本地补 PE、市值（`{ "600000": 54.85 }`）
 * @returns {Promise<{rows:object, ok:boolean, calls:number, lost:string[], reason:string|null}>}
 *          `lost` 是**拼了重试仍然没到的 6 位代码**（**调用方必须处理，不许当没看见**）
 */
async function fetchRows(o) {
  const opts = o || {};
  const codes = (opts.codes || []).filter(c => /^\d{6}$/.test(String(c)));
  const log = typeof opts.log === "function" ? opts.log : function () { };
  const empty = (reason) => ({ rows: {}, ok: false, calls: 0, lost: codes.slice(), reason: reason });
  if (typeof opts.fetchQuote !== "function") return empty("fetchRows 需要注入 fetchQuote（唯一发请求的地方在调用方）");
  if (!codes.length) return { rows: {}, ok: true, calls: 0, lost: [], reason: null };

  const size = Math.min(opts.chunk || chunkSizeOf(), MAX_CHUNK);
  const parts = chunksOf(codes, size);
  const bySymbol = {};
  let calls = 0;

  /* ⚠ 返回**真的到货**的那几只（不是请求的那几只）—— 整批里掉数据是实测会发生的，
   *   拿"请求清单"当"到货清单"会让丢数**永远检测不出来**（本模块开发中就踩过这一处：
   *   975→966 却报 ok:true，因为 missing 恒为空）。 */
  const pull = async (part) => {
    const want = part.map(symOf);
    calls++;
    const r = await opts.fetchQuote(want.join(","));
    if (!r || r.ok !== true) {
      log("[ashare-quote] 块失败（" + part.length + " 只）：" + String((r && r.state) || "?") + (r && r.reason ? "（" + String(r.reason).slice(0, 80) + "）" : ""));
      return [];
    }
    const rows = Array.isArray(r.data) ? r.data : [];
    /* 一次调用给的是 `{symbol, date, …}` 的数组；认不出来就如实记（不猜字段） */
    if (!rows.length || !rows[0] || !rows[0].symbol) { log("[ashare-quote] 块返回形状不认识（rows=" + rows.length + "）"); return []; }
    const g = groupBySymbol(rows);
    Object.keys(g).forEach(k => { bySymbol[k] = g[k]; });
    return want.filter(s => bySymbol[s]);            /* ← 只有**真到**的才算到货 */
  };

  /* ① 分块拉。⚠ `missing` 里存的是**带前缀的 symbol**（`sh600001`）—— `pull()` 按 symbol 报告到货，
   *   比较必须在**同一口径**上做（开发中踩过：拿 6 位代码去比 symbol ⇒ 每次都"全丢"）。 */
  let missing = [];
  for (const part of parts) {
    const got = await pull(part);
    const gotSet = {};
    got.forEach(s => { gotSet[s] = 1; });
    part.map(symOf).forEach(s => { if (!gotSet[s]) missing.push(s); });
  }

  /* ② 对丢掉的**单只重试一次**（实测整批里有几只就是会掉；单只请求是可靠的）。
   *   `retryLost:false` 关掉它 —— 那是给"复现整批丢数"的测试用的，生产**不要**关。 */
  if (missing.length && opts.retryLost !== false) {
    log("[ashare-quote] 首批丢了 " + missing.length + " 只，单只重试：" + missing.slice(0, 8).join(",") + (missing.length > 8 ? "…" : ""));
    const still = [];
    for (const sym of missing) {
      const got = await pull([codeOf(sym)]);
      if (!got.length || !bySymbol[sym]) still.push(sym);
    }
    missing = still;
  }

  /* ③ 组装行（缺 PE/市值从本地补；资金流一律留空，由东财/新浪那条路补） */
  const rows = {};
  codes.forEach(c => {
    const bars = bySymbol[symOf(c)];
    if (!bars || !bars.length) return;
    const extra = {
      pe: opts.pe ? opts.pe[c] : null,
      mcapYi: opts.mcap ? opts.mcap[c] : null
    };
    const row = toRow(c, bars, extra);
    if (row) rows[c] = row;
  });

  const ok = missing.length === 0;
  /* 对外 `lost` 一律**6 位代码**（内部按 symbol 比较；别把两种口径混着给调用方） */
  const lost = missing.map(codeOf);
  return { rows: rows, ok: ok, calls: calls, lost: lost, reason: ok ? null : ("有 " + lost.length + " 只（含单只重试）仍未取到") };
}

module.exports = { fetchRows, toRow, groupBySymbol, chunksOf, chunkSizeOf, symOf, DEFAULT_CHUNK, MAX_CHUNK };
