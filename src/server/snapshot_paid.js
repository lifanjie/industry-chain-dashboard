/* =============================================================================
 * snapshot_paid.js — 付费行情 → **快照行**（`market_latest.json` 的 `stocks[code]` 形状）
 *
 * 为什么要有它（2026-10-08，P3 之后实测发现）：P1–P3 只覆盖了**看板那条实时行情路**；
 *   而**快照**（写 `market_latest.json` 与逐日存档的那条）仍完全建在东财 push2 上。
 *   实测证据（`data/market_latest.json`）：`source="eastmoney+tencent"`、`blocked=true`、
 *   `upstreamCalls=6`、`fallbackCount=975`、`flowSources={eastmoney:975…}` 且 `carriedFlow=975`
 *   ⇒ 东财被限流时，**全库 975 只的行情都退回腾讯**、资金流还是**沿用旧日**的。
 *   ⇒ "付费源当主力"在快照这一层**还没发生**。
 *
 * 本模块只做**形状转换**（不给快照加新字段）：付费 `/v1/quote` 的字段与腾讯报价串口径不同，
 *   换算规则与 `src/shared/ulist_row.js` 一致（那里是"手/元"口径的唯一实现）：
 *   · `f5` 成交量 = **手**（付费 `volume` 是**股** ⇒ /100）
 *   · `f6` 成交额 = **元**（付费 `amount` 就是元）
 *   · `mcap` 用付费的 `total_market_cap`（**已是亿元** ⇒ ×1e8 得元，与快照其余地方同口径）
 *
 * ⚠ 不做的两件事（**别在这里偷偷补**）：
 *   ① 不补 `pe` —— 付费 `/v1/quote` 没有 PE；逐只 `/v1/snapshot` 有，但 975 只 ≈19 分钟，
 *      属**日频离线**任务，不在 5 分钟快照里做（方案 §3.4）。
 *   ② 不改资金流口径 —— `mainFlow` 仍由调用方（东财 f62 / 新浪）填，本模块 `mainFlowSrc` 一律 null。
 * ==========================================================================*/
"use strict";

const AQ = require("../fetch/ashare_quote.js");
const ASH = require("../fetch/ashare_source.js");
const MO = require("../shared/market_of.js");
const fs = require("fs");
const path = require("path");

/** 取数是否启用（**默认关**；与 `/api/ulist` 的付费主源同一个开关，避免出现两个真相）。 */
function enabled(env) {
  const e = env || process.env;
  return String(e.ASHARE_QUOTE_PRIMARY || "") === "1";
}

/** 配了 Key 没有（**不联网**、不读文件，只读环境变量）。见 `tryPrimary` 抬头的三条实测理由。 */
function hasKey(env) {
  return !!(ASH.apiKey(env) || "").length;
}

/**
 * 快照行的 **PE 口径**：付费 `/v1/quote` **没有** PE 字段（实测字段只有
 * `symbol/date/open/last/high/low/volume/amount/turnover` —— 9 个），所以 `toSnapRow` 一律 `pe=null`。
 *
 * ★ P5（2026-10-08）**实测出的负向判据 —— 将来补 PE 必须读这一条**：
 *   能用的是 `/v1/snapshot`（逐只，约 0.6–1.5s），它同时给三个 PE：`pe_dynamic` / `pe_static` / `pe_ttm`。
 *   拿本机生产快照的 `pe`（走腾讯行情串 `f[39]`）与这三个逐只对拍，**13/13 全部等于 `pe_ttm`**
 *   （先 3 只、后 10 只分散样本，`pe_dynamic`/`pe_static` **0/13**）：
 *
 *   | 代码 | 本机 `pe` | `pe_dynamic` | `pe_static` | `pe_ttm` |
 *   |---|---|---|---|---|
 *   | 600667 | 79.30 | 54.85 (−31%) | 77.25 | **79.30** ✅ |
 *   | 600519 | 19.28 | 17.63 (−9%) | 19.07 | **19.28** ✅ |
 *   | 000001 | 5.26 | 4.45 (−15%) | 5.36 | **5.26** ✅ |
 *   | 600079 | 15.42 | 11.77 (−24%) | 16.87 | **15.42** ✅ |
 *   | 601212 | **−90.06** | **+257.13（符号相反！）** | −54.61 | **−90.06** ✅ |
 *   | 603212 | −24.74 | −620.72 | −18.45 | **−24.74** ✅ |
 *   | 688449 | 39.92 | 23.26 (−42%) | 170.04 | **39.92** ✅ |
 *
 *   ⇒ **只有 `pe_ttm` 是 `pe` 的正确替换**；`pe_dynamic` 实测**最大相对偏差 2409%**，且会把
 *     亏损股/盈利股的**符号颠倒**（601212：本机 −90 而 dynamic +257）—— 拿它替换等于把整列换掉。
 *   ⚠ 坑在名字上：本文件与 `snapshot_core.FIELDS` 的注释都写着 `f9 市盈率(动)`，
 *     **前端列头也写着「PE(动)」**（`dashboard_app.js` 的 `{k:"pe", l:"PE(动)"}` / `sort_registry` 的
 *     `基"pe"`），而**实际存的/显示的是 TTM** —— 照标签去映射 `pe_dynamic` 就会把整列
 *     **静默换成另一个指标**（本仓把这一类叫"静默口径漂移"）。
 *     ⚠ 另注：**列头标签本身就是错的**（该叫 TTM），属同一族的既有问题，本轮只留证、不改文案
 *     （改标签会让所有人以为"数字变了"，得配一次说明）。
 *     这也是本文件**故意不补 PE** 的原因之一：口径没钉死之前宁缺勿错。
 */
const PE_SEMANTICS = "pe_ttm";   /* ← 将来做日频补 PE 时，**只能**取付费的这一个字段 */

/** 6 位代码 → 快照行。字段名/单位与 `snapshot_core.txRow` **逐项对齐**（那边有注释说明）。 */
function toSnapRow(code, row, meta) {
  const r = row || {};
  const m = meta || {};
  return {
    name: m.name || code,
    price: r.f2 != null ? r.f2 : null,
    chg: r.f3 != null ? r.f3 : null,
    chgAmt: r.f4 != null ? r.f4 : null,
    vol: r.f5 != null ? r.f5 : null,                    /* 手 */
    amount: r.f6 != null ? r.f6 : null,                 /* 元 */
    turnover: r.f8 != null ? r.f8 : null,
    /* PE：付费 quote 没有 ⇒ 取 `ashare_pe.js` 日频任务补的 **`pe_ttm`** 缓存（口径来历见文件抬头，
     *   反例：`pe_dynamic` 最高偏 2409% 且会颠倒符号）。**补不到就如实 null**（宁可空着，不许拿别的字段顶）。 */
    pe: m.pe != null ? m.pe : null,
    high: r.f15 != null ? r.f15 : null,
    low: r.f16 != null ? r.f16 : null,
    open: r.f17 != null ? r.f17 : null,
    prevClose: r.f18 != null ? r.f18 : null,
    mcap: m.mcapYi != null ? m.mcapYi * 1e8 : null,
    fcap: m.fcapYi != null ? m.fcapYi * 1e8 : null,        /* P3：日频静态列（亿元 → 元，与其余快照同口径） */
    mainFlow: null, xlFlow: null, mainPct: null,        /* 资金流仍由调用方填 */
    preset: m.preset, seg: m.seg,
    src: "ashareapi",
    mainFlowSrc: null
  };
}

/** 两个日频缓存（都由 `src/fetch/ashare_pe_batch.js` 写；**这里只读、不取数**）。⚠ 故意不 require 那个模块：
 *  它 → `ashare_pe` → `snapshot_core` → 本模块，会成环；只读同名文件即可（格式由那边定义）。 */
const PE_FILE = "pe_ttm.json";
const STATIC_FILE = "static_cols.json";            /* P3：{code:{m:总市值亿, f:流通市值亿}} */
function readCache(name, dir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(dir || require("../../data_root.js").DATA, name), "utf8")); return (j && j.values) || {}; }
  catch (e) { return {}; }
}
const loadPeMap = (dir) => readCache(PE_FILE, dir);
const loadStaticMap = (dir) => readCache(STATIC_FILE, dir);

/**
 * 批量取付费行情并转成快照行。
 * @param {Array<{code:string,name?:string,preset?:string,seg?:string}>} codes
 * @param {{fetchQuote:Function, mcap?:object, peMap?:object, dataDir?:string, log?:Function}} d
 *        `fetchQuote` 由调用方注入（本模块不联网）；`peMap` 供测试注入，生产不传（读数据根里的 `pe_ttm.json`）
 * @returns {Promise<{rows:object, ok:boolean, calls:number, lost:string[], reason:string|null}>}
 *          `rows` = 6 位代码 → 快照行（与 `snapshot_core` 的 `out.stocks` 同形）
 */
async function fetchSnapRows(codes, d) {
  const opts = d || {};
  const log = typeof opts.log === "function" ? opts.log : function () { };
  const metas = {};
  (codes || []).forEach(x => { if (x && x.code) metas[x.code] = x; });
  const need = Object.keys(metas);
  if (!need.length) return { rows: {}, ok: true, calls: 0, lost: [], reason: null };

  const fq = opts.fetchQuote || (csv => ASH.api.quote(csv));   /* ★ 生产缺省：官方 SDK（此前无人注入 ⇒ 配了 Key 也静默 0 只） */
  const r = await AQ.fetchRows({ codes: need, fetchQuote: fq, pe: opts.pe, mcap: opts.mcap, log: log });
  /* PE 缓存只读一次（`opts.peMap` 供测试注入；生产走数据根里的 pe_ttm.json） */
  const peMap = opts.peMap || loadPeMap(opts.dataDir);
  const stMap = opts.staticMap || loadStaticMap(opts.dataDir);   /* P3：市值/流通市值（亿元；缓存缺失就是空对象 ⇒ 如实 null） */
  const rows = {};
  Object.keys(r.rows || {}).forEach(code => {
    const st = stMap[code] || {};
    const row = toSnapRow(code, r.rows[code], Object.assign({}, metas[code], { mcapYi: (opts.mcap && opts.mcap[code] != null) ? opts.mcap[code] : st.m, fcapYi: st.f, pe: peMap[code] }));
    if (row.price != null) rows[code] = row;             /* 没有价的行不留（宁可判定为"没抓到"） */
  });
  const got = Object.keys(rows).length;
  if (got !== need.length) log("[snapshot-paid] 付费行情到 " + got + "/" + need.length + " 只" + (r.lost && r.lost.length ? "（丢 " + r.lost.length + "，含单只重试）" : ""));
  return { rows: rows, ok: got === need.length, calls: r.calls || 0, lost: r.lost || [], reason: r.reason };
}

/**
 * 把付费拿到的行**应用**到快照对象上（只做"盖章 + 记账"这四件事，避免调用方为它写好几行）。
 * @param {object} out 快照对象（`{stocks, source, …}`）
 * @param {{rows:object, calls:number}} r `fetchSnapRows` 的返回
 * @returns {number} 应用的行数
 */
function applyRows(out, r, opts) {
  const keys = Object.keys((r && r.rows) || {});
  keys.forEach(c => { out.stocks[c] = r.rows[c]; });
  if (keys.length) { out.source = (opts && opts.append && out.source && out.source !== "ashareapi") ? out.source + "+ashareapi" : "ashareapi"; out.paidRows = keys.length; out.upstreamCalls = r.calls || 0; }
  return keys.length;
}

/**
 * 快照**兜底**入口：只在东财与腾讯都没有行时由调用方调用（配了 Key 才走，否则 0ms 返回 0）。
 * ⚠ 2026-11-12 反转（原 `tryPrimary`）：付费 `/v1/quote` 没有 PE/市值/流通市值，而
 *   `pe_ttm.json` 与 `fin_data.mcap` 现在都空、`fcap` 还进选股 ⇒ 当主源会把三列整列变空。
 *   `snapshot_core` 因此把它挪到腾讯降级**之后**，只补"两边都没抓到"的代码。
 * @param {object} out 快照对象
 * @param {Array} codes 失败代码（字符串或 `{code,name,preset,seg}`）
 * @param {object} cfg `fetchAll` 的注入面（`fetchQuote`/`mcap`/`log`/`fetchSnapRows`）
 * @returns {Promise<number>} 盖上的行数（0 = 没走付费，调用方按老路径继续）
 */
async function tryFallback(out, codes, cfg) {
  const c = cfg || {};
  /* 注入 `cfg.get`（snapshot_core 的离线注入面）⇒ 测试调用，不碰上游（与 FTShare 那层同一纪律）。 */
  if (typeof c.fetchSnapRows !== "function" && typeof c.get === "function") return 0;
  const list = (codes || []).map(x => (typeof x === "string" ? { code: x } : x)).filter(x => x && x.code);
  const fn = c.fetchSnapRows || ((hasKey(c.env) || enabled(c.env)) ? ((cs, cc) => fetchSnapRows(cs, { fetchQuote: cc.fetchQuote, peMap: cc.peMap, dataDir: cc.dataDir, mcap: cc.mcap, log: cc.log })) : null);
  if (typeof fn !== "function" || !list.length) return 0;
  return applyRows(out, await fn(list, c), { append: true });
}

module.exports = { enabled, hasKey, toSnapRow, fetchSnapRows, applyRows, tryFallback, loadPeMap, loadStaticMap, PE_SEMANTICS, PE_FILE, STATIC_FILE, symOf: MO.symbolOf };
