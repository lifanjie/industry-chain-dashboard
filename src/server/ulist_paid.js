/* =============================================================================
 * ulist_paid.js — `/api/ulist` 的**付费行情主源**（付费打底 + 东财补资金流）
 *
 * 为什么（2026-10-08 用户拍板："用付费源作主力，东财有限流不稳定"）：
 *   东财 `push2/ulist.np` 被按连接限流（本仓有多次实测：熔断、板块沿用旧份、抓取全失败）。
 *   付费 `/v1/quote` 可批量（实测 300 只一次、一只不丢）⇒ 拿它做行情**基准**。
 *
 * ★ 为什么不是"纯付费"：`/v1/quote` **没有主力净流入**（付费只有当日 + 5/10/20 日聚合，
 *   没有线级 netamount）⇒ 这一列必须由东财（或新浪）那条路补。
 *   所以本模块做的是**合并**：**付费给行情 + 东财给资金流**，逐行把 `f62/f184/f66/flowSrc`
 *   原样盖上（`flowSrc` 语义本来就是"**资金流**来源"，不是"行情来源"，见 render_table 的注释）。
 *
 * ⚠ 三条纪律：
 *   ① **默认关**（`ASHARE_QUOTE_PRIMARY=1` 才开）—— 活行情路径的改动必须能秒切回去。
 *   ② **付费失败绝不放大故障**：拿不到就返回 null，调用方走既有的腾讯+新浪兜底。
 *   ③ **带缓存**：客户端默认 15 秒轮询，而付费主源按 TTL（默认 5 分钟，用户拍板）复用，
 *      避免把 120 次/分的配额烧在重复请求上（配额的算法见 docs/付费源替换方案.md §4.3）。
 * ==========================================================================*/
"use strict";

const AQ = require("../fetch/ashare_quote.js");
const ROW = require("../shared/ulist_row.js");
const QMETA = require("./quote_meta.js");   /* ★ 2026-12-01：付费缺 f9/f20/f21 ⇒ 东财同响应 / 快照补（唯一实现） */
/** 6 位代码 → `sh/sz/bj` + 代码（唯一实现在 `market_of`；新浪接口按 symbol 取）。 */
const symOf = require("../shared/market_of.js").symbolOf;

/** 付费行情缓存 TTL（毫秒）—— 客户端 15 秒轮询，但付费源按这个节拍刷新。用户拍板 5 分钟。 */
const DEFAULT_TTL_MS = 5 * 60 * 1000;

function ttlOf(env) {
  const e = env || process.env;
  const n = parseInt(e.ASHARE_QUOTE_TTL_MS == null ? "" : e.ASHARE_QUOTE_TTL_MS, 10);
  return (isFinite(n) && n >= 0) ? n : DEFAULT_TTL_MS;
}

/** 主源是否启用（**默认关**，与两个写门禁开关同一纪律：要用先显式开）。 */
function enabled(env) {
  const e = env || process.env;
  return String(e.ASHARE_QUOTE_PRIMARY || "") === "1";
}

/** 进程内缓存：`{ at, rows, flow, flowAt }`
 *   · `rows` = 付费行情（6 位代码 → `rowOf` 形状），`at` = 它的取数时刻
 *   · `flow` = 东财资金流那一份（同键），`flowAt` = 它的取数时刻
 *  ★ 两份**各有各的 TTL**（P3，2026-10-08）：行情按 5 分钟复用；**资金流也必须缓存** ——
 *    否则把客户端切到这条主源后，它 15 秒一次的轮询会变成"每 15 秒问一次东财要 `f62`"，
 *    正好把"东财被限流、要少打它"这个**初衷反过来做**。 */
let _cache = { at: 0, rows: null, flow: null, flowAt: 0 };

/**
 * 拿一份**付费行情**（带缓存），失败返回 `null`（**调用方必须能优雅退回**）。
 * @param {{codes:string[], fetchQuote:Function, pe?:object, mcap?:object, force?:boolean, log?:Function, env?:object}} o
 * @returns {Promise<{rows:object, at:number, calls:number, lost:string[]}|null>}
 */
async function getPaid(o) {
  const opts = o || {};
  const log = typeof opts.log === "function" ? opts.log : function () { };
  const ttl = ttlOf(opts.env), need = (opts.codes || []).map(String);
  /* ★ 2026-12-01：缓存命中要**按代码集**判 —— 旧实现只看时间：缓存了 A 组后请求 B 组会拿 A 组冒充
   *   （真机实测：请求 2 只却回了上一轮的 3 行，请求的那只反而没有）。覆盖不全就重取。 */
  const fresh = _cache.rows && (Date.now() - _cache.at) < ttl && need.every(c => _cache.rows[c]);
  if (fresh && !opts.force) return { rows: _cache.rows, at: _cache.at, calls: 0, lost: [], cached: true };
  if (typeof opts.fetchQuote !== "function") { log("[ulist-paid] 未注入 fetchQuote ⇒ 主源不可用"); return null; }

  const r = await AQ.fetchRows({ codes: opts.codes || [], fetchQuote: opts.fetchQuote, pe: opts.pe, mcap: opts.mcap, log: log });
  if (!r || !r.ok) {
    log("[ulist-paid] 主源取数未到齐（" + String(r && r.reason) + "）；**本轮用既有兜底**，缓存不动");
    return null;                     /* ⚠ 不许拿"残缺的一份"当主源（宁可退回东财/腾讯） */
  }
  _cache = Object.assign({}, _cache, { at: Date.now(), rows: r.rows });
  return { rows: r.rows, at: _cache.at, calls: r.calls, lost: [], cached: false };
}

/**
 * 拿一份**东财资金流**（带自己的 TTL 缓存）。
 * ⚠ 只判"东财回了非空"是不够的（限流时会回一部分）⇒ 返回的 `rows` 可能**只覆盖一部分代码**，
 *   调用方必须自己按**逐只**判缺（`needFlow`），缺的那部分再走新浪。
 * ⚠ **失败/残缺不写缓存**（下一轮还该再试东财），只有"确实拿到了"才记 `flowAt`。
 * @returns {Promise<{rows:object, cached:boolean}>}
 */
async function getFlow(o) {
  const opts = o || {};
  const log = typeof opts.log === "function" ? opts.log : function () { };
  const ttl = ttlOf(opts.env);
  const fresh = _cache.flow && (Date.now() - _cache.flowAt) < ttl;
  if (fresh && !opts.force) return { rows: _cache.flow, cached: true };
  if (typeof opts.fetchFlow !== "function") return { rows: {}, cached: false };

  const rows = await new Promise(resolve => {
    let done = false, timer = null;
    const fin = (r) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);                  /* 别把定时器留到超时（会白占一个 12s 的 handle） */
      resolve(r || {});
    };
    try { opts.fetchFlow(opts.secids, (diff) => fin(indexByCode(diff))); } catch (e) { fin({}); }
    timer = setTimeout(() => fin({}), 12000);          /* 超时不算成功 */
  });
  const got = Object.keys(rows).length;
  if (got) { _cache = Object.assign({}, _cache, { flow: rows, flowAt: Date.now() }); }
  else log("[ulist-paid] 东财资金流本次没拿到（不写缓存，下一轮再试）");
  return { rows: rows, cached: false };
}

/**
 * 把付费行情**盖上**既有行（资金流那几个字段原样保留）。
 * @param {object} paid 6 位代码 → `rowOf` 形状
 * @param {object} flowRows 6 位代码 → `{f62,f184,f66,flowSrc?}`；
 *        `flowSrc` **缺失或 null = 东财**（本仓既有约定，见 `ulist_row.overlayFlow`），`"sina"` = 新浪补的
 * @returns {object} 6 位代码 → 合并后的行
 */
function mergePrices(paid, flowRows) {
  const out = {};
  const p = paid || {}, f = flowRows || {};
  Object.keys(p).forEach(code => {
    const row = Object.assign({}, p[code]);
    const fl = f[code];
    if (fl) {
      /* 只盖**资金流**那几个字段（行情一律用付费的）—— 别把东财的行情盖回来 */
      if (fl.f62 != null) row.f62 = fl.f62;
      if (fl.f184 != null) row.f184 = fl.f184;
      if (fl.f66 != null) row.f66 = fl.f66;
      /* 「有值就必须说清来源」：来源**逐只**取（东财的行没有 flowSrc 字段 ⇒ null） */
      row.flowSrc = (row.f62 != null) ? (fl.flowSrc == null ? null : fl.flowSrc) : null;
    }
    out[code] = row;
  });
  return out;
}

/** 东财 `diff` 数组（`[{f12,f62,…}]`）→ `{ "600000": 行 }`。 */
function indexByCode(diff) {
  const m = {};
  (Array.isArray(diff) ? diff : []).forEach(d => { if (d && d.f12) m[String(d.f12)] = d; });
  return m;
}

/**
 * `/api/ulist` 的**付费主源**整条服务：付费给行情 + 东财给资金流，合并后直接写响应。
 * ⚠ 关键纪律：**资金流绝不能在切主源时静默丢掉** —— 付费 `/v1/quote` 没有 `f62`，
 *   所以这里必须同时拿东财那一份（它只提供 `f62/f184/f66`，行情一律用付费的）。
 *
 * @param {object} res
 * @param {string} secids
 * @param {{fetchPaidQuote:Function, fetchFlow:Function, codes?:string[], force?:boolean, log?:Function, top?:number}} d
 *        · `fetchFlow(secids, cb)` **必传**：异步回调式取东财 `diff`（服务端既有 `proxyEastmoney` 的取数面）
 */
async function serve(res, secids, d) {
  const opts = d || {};
  const log = typeof opts.log === "function" ? opts.log : function () { };
  const codes = opts.codes || String(secids || "").split(",").map(s => String(s).replace(/^\d+\./, "")).filter(c => /^\d{6}$/.test(c));
  const n = codes.length;
  const write = (obj) => {
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    res.end(JSON.stringify(obj));
  };

  /* ★ 2026-12-01：取价与取资金流**并行**（旧实现串行 ⇒ 冷缓存切链多等一次东财往返）；`flowP` 先起、`paid` 先等，付费失败就挂 `.catch` 丢掉它 */
  const flowP = getFlow({ secids: secids, fetchFlow: opts.fetchFlow, force: opts.force, env: opts.env, log: log });
  const paid = await getPaid({ codes: codes, fetchQuote: opts.fetchPaidQuote, pe: opts.pe, mcap: opts.mcap, force: opts.force, log: log });
  if (!paid || !paid.rows || !Object.keys(paid.rows).length) { flowP.catch(function () { }); return false; }     /* 交给既有链路 */

  /* 资金流判据是「**每只都有**」而不是「东财回了非空」—— 实测东财限流时会回一部分（本机快照：连续 6 批连接层失败后才止损）
   *   ⇒ 只看"非空"会让缺的那些**静默留空**（页面只显示"—"，没人知道是东财没给还是本来就没有）。
   *   ⚠ 来源必须**逐只**记（`流.flowSrc`）：东财给了的那几只标 null（= 东财）、新浪补的标 "sina"；
   *     用一个整体标志会把东财的资金流谎报成新浪口径。 */
  const flowRes = await flowP;
  /* ★ 2026-12-01：先用**快照**里同口径的主力净额做种子（≤5 分钟，`flowSeed`）—— 东财限流时新浪补 100+ 只要 2–3s；种子之后仍缺的才走新浪 */
  let flowRows = Object.assign({}, (typeof opts.flowSeed === "function" ? opts.flowSeed(codes) : null) || {}, flowRes.rows || {});
  const missAll = codes.filter(c => !(flowRows[c] && flowRows[c].f62 != null)), needFlow = missAll.slice(0, 150);
  if (needFlow.length) log("[ulist-paid] ⚠ 东财资金流缺 " + missAll.length + "/" + codes.length + " 只（限流常见）⇒ 试新浪补齐" + (missAll.length > needFlow.length ? "（**超上限，只补前 150 只**，其余如实留空）" : ""));

  /* ★ 第三层：东财缺的那些问新浪 —— 与既有降级链路**同一口径**（`ulist_row.parseSinaFlow` 唯一实现）；实测（2026-10-08）东财 push2 正在限流（`socket hang up`，快照连续 6 批连接层失败）⇒ 这是主源可用所必需的。★ 2026-12-01：**上限 150 只**（与 `snapshot_core.FLOW_MAX` 同一种止损）—— 竞价页会传上千只，旧实现 `Promise.all` 会一次并发上千个新浪请求。 */
  if (needFlow.length && typeof opts.sinaRows === "function") {
    let got = 0;
    await Promise.all(needFlow.map(c => Promise.resolve()
      .then(() => opts.sinaRows(symOf(c), 1))
      .then(a => { const f = ROW.parseSinaFlow(a && a[0]); if (f.f62 != null) { flowRows[c] = { f62: f.f62, f184: f.f184, f66: f.f66, flowSrc: "sina" }; got++; } })
      .catch(() => { })));
    log("[ulist-paid] 新浪补回 " + got + "/" + needFlow.length + " 只" + (got ? "（逐行标 sina）" : "（仍为空，如实标 null）"));
  }

  const mergedAll = mergePrices(paid.rows, flowRows), merged = {};
  /* ★ 2026-12-01：只回**请求的那几只**（付费缓存可能覆盖更大集合 ⇒ 多出来的码会让前端拿到没请求的行） */
  codes.forEach(c => { if (mergedAll[c]) merged[c] = mergedAll[c]; });
  const body = toBody(merged, n);
  body.data.priceSrc = "ashareapi";
  /* ★ 2026-12-01：付费没有 f9/f20/f21 ⇒ 从东财同响应 / 最近快照补（`metaSrc` 说清用的是哪一口） */
  body.data.metaSrc = QMETA.apply(merged, codes, flowRows, opts);
  /* 响应级口径：全到=东财；有新浪补的=sina 混合；一只都没拿到=null（**如实**） */
  body.data.flowSrc = needFlow.length === 0 ? "eastmoney" : (needFlow.some(c => flowRows[c] && flowRows[c].f62 != null) ? "sina" : null);
  /* ★ P3：把**缓存命中**如实报出去 —— 运维据此判断"这一列是刚取的还是 5 分钟前的"，
   *   也便于配额归因（客户端 15 秒轮询时这里应该几乎全是 `cached`）。 */
  body.data.cache = { price: !!paid.cached, flow: !!flowRes.cached };
  write(body);
  return true;
}

/** 把 `{code: 行}` 转成 `/api/ulist` 的响应体（与东财那条路同一个契约）。 */
function toBody(rows, total) {
  const diff = Object.keys(rows || {}).map(k => rows[k]).filter(Boolean);
  return { rc: 0, data: { total: total == null ? diff.length : total, diff: diff } };
}

/** 测试/运维用：清缓存（下一个请求会真去取）。 */
function _resetCache() { _cache = { at: 0, rows: null }; }

module.exports = { getPaid, getFlow, mergePrices, indexByCode, serve, toBody, enabled, ttlOf, _resetCache, DEFAULT_TTL_MS, rowOf: ROW.rowOf };
