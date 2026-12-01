/* =============================================================================
 * paid_quote_src.js — 付费行情的**取数策略**：`/v1/snapshot-batch` 优先，`/v1/quote` 回退
 *   ★ 2026-12-01（用户点名「切换产业链时涨跌幅刷新很慢」）实测：
 *     `/v1/quote`       25 只 **5,102 ms** / 120 只 **4,470 ms**（每只回 30 行 = 750/3,600 行）
 *     `/v1/snapshot-batch` 25 只 **778 ms** / 120 只 **1,543 ms**（每只 1 个对象，35 字段）
 *   ⇒ 主表只要"最新一根"，30 行历史是白拿的；换成批量画像后**快 3–5 倍**，而且它自带
 *     `pe_ttm` / `total_market_cap` / `prev_close`，PE 口径也顺带统一成 TTM。
 *
 * 契约：本模块**只做形状转换**，不发请求 —— 请求函数（`A.api.*`）由调用方注入，
 *   与 `ulist_paid` 的纪律一致（server 层不直接 require 可选 SDK 之外的网络实现）。
 *
 * 单位（照 `ulist_row` 的既有口径，逐一换算，**别改**）：
 *   · `snapshot-batch.volume`  = **手** → `toRow` 会按"股"再 /100 ⇒ 这里先 ×100 抵消
 *   · `snapshot-batch.amount`  = **万元** → ×1e4 变元（`f6`）
 *   · `total_market_cap`       = **亿元** → 由 `toRow` 的 `mcapYi` 再 ×1e8
 *   · `pe_ttm`                 = TTM（与腾讯 `f[39]` 同口径；东财 `f9` 是动态，见 dashboard tip）
 * ==========================================================================*/
"use strict";

const MAX_BATCH = 200;              /* `/v1/snapshot-batch` 单次硬上限（超过 422，厂商实测） */

let _stat = { calls: 0, fallback: 0, lastMs: 0, lastSrc: null, day: null };

function dayOf() { return new Date().toISOString().slice(0, 10); }
function stat() {
  if (_stat.day !== dayOf()) _stat = { calls: 0, fallback: 0, lastMs: 0, lastSrc: null, day: dayOf() };
  return _stat;
}
function _reset() { _stat = { calls: 0, fallback: 0, lastMs: 0, lastSrc: null, day: dayOf() }; }

function chunks(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/**
 * `snapshot-batch` 的 `data[]` → `fetchRows` 认识的"每只若干行（最新在前）"。
 * 每只给**两行**：第 0 行 = 最新价，第 1 行 = 昨收（`ashare_quote.toRow` 用 `bars[1].last` 算涨跌额）。
 * @param {object} j `/v1/snapshot-batch` 原始响应
 * @returns {Array} `[{symbol,date,open,high,low,last,volume,amount,turnover,pe,mcap,pb}]`
 */
function toQuoteRows(j) {
  const out = [];
  const list = (j && Array.isArray(j.data)) ? j.data : [];
  list.forEach(it => {
    if (!it || it.ok === false || !it.data) return;
    const d = it.data;
    const sym = String(d.code || it.code || "");
    if (!/^[a-z]{2}\d{6}$/i.test(sym)) return;
    const day = String(d.time || "").slice(0, 10);
    out.push({ symbol: sym, date: day || "9", open: d.open, high: d.high, low: d.low, last: d.price,
      volume: d.volume == null ? null : Number(d.volume) * 100,     /* 手 → 股（toRow 会再 /100） */
      amount: d.amount == null ? null : Number(d.amount) * 1e4,     /* 万元 → 元 */
      turnover: d.turnover, pe: d.pe_ttm, mcap: d.total_market_cap, pb: d.pb });
    out.push({ symbol: sym, date: "0", last: d.prev_close });      /* 昨收（排序恒在最后） */
  });
  return out;
}

/**
 * **注入给 `AQ.fetchRows` 的 `fetchQuote`**：先试 snapshot-batch，失败/形状不认识就回退 `/v1/quote`。
 * @param {object} A `ashare_source` 模块（提供 `api.snapshotBatch` / `api.quote`）
 * @param {string} csv 逗号分隔的 `sh600000` 列表（`fetchRows` 按 symbol 传）
 * @param {Function} [log]
 * @returns {Promise<{ok:boolean, data:Array, src?:string}>} 与 `/v1/quote` 响应同形的 `{ok,data}` 子集
 */
async function fetchQuote(A, csv, log) {
  const say = typeof log === "function" ? log : function () { };
  const syms = String(csv || "").split(",").map(s => s.trim()).filter(s => /^[a-z]{2}\d{6}$/i.test(s));
  if (!syms.length) return { ok: true, data: [], src: "empty" };
  const st = stat();
  const t0 = Date.now();
  try {
    const rows = [];
    for (const part of chunks(syms, MAX_BATCH)) {
      const j = await A.api.snapshotBatch(part.join(","));
      st.calls++;
      if (!j || j.ok !== true) throw new Error((j && (j.state || j.reason)) || "snapshot-batch 未返回 ok");
      const got = toQuoteRows(j);
      if (!got.length) throw new Error("snapshot-batch 返回 0 行（形状不认识）");
      Array.prototype.push.apply(rows, got);
      /* 整批里掉几只（单只 ok:false）⇒ **整批再补一次**，而不是让 `fetchRows` 逐只重试（那会每个 +0.5~1s） */
      const have = {}; got.forEach(r => { if (r.date !== "0") have[r.symbol] = 1; });
      const miss = part.filter(s => !have[s]);
      if (miss.length && miss.length < part.length) {
        const j2 = await A.api.snapshotBatch(miss.join(","));
        st.calls++;
        if (j2 && j2.ok === true) Array.prototype.push.apply(rows, toQuoteRows(j2));
      }
    }
    st.lastMs = Date.now() - t0;
    st.lastSrc = "snapshot-batch";
    return { ok: true, data: rows, src: "snapshot-batch" };
  } catch (e) {
    st.fallback++;
    st.lastSrc = "quote";
    say("[paid-quote] snapshot-batch 不可用（" + String(e && e.message).slice(0, 90) + "）⇒ 回退 /v1/quote（较慢）");
    const r = await A.api.quote(csv);
    st.lastMs = Date.now() - t0;
    return r;
  }
}

module.exports = { fetchQuote, toQuoteRows, stat, _reset, MAX_BATCH };
