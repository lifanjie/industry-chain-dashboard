/* =============================================================================
 * ulist_fallback.js — `/api/ulist` 的降级路径（腾讯行情 + 新浪资金流 + 付费资金流补缺口）
 *
 * 从 `server.js` 搬出来（2026-10-08）：`server.js` **正卡行数棘轮**（基线 1269、容差 5），
 *   而"接上付费补缺口"要 +24 行 ⇒ 按仓规**拆分**而不是抬基线。搬完 `server.js` 只留一行调用。
 *
 * ★ `flowSrc` 必须逐行标出来，这是本模块存在的主要理由：
 *   - 这条路径的 `f62`/`f184` 来自**新浪** MoneyFlow，而 `/api/ulist` 对前端整体仍是 "eastmoney"
 *     （因为请求成功了）⇒ 页面会把新浪口径当成东财口径显示与比较。两者尺度不同
 *     （|mainPct| 中位 8.34 vs 5.23，约 1.6 倍），同一列不可比。详见 资金流口径核查.md §二。
 *   - 补缺口那一层换成**付费 A股数据 API**（`main_net`）时，与新浪同样不可比
 *     （实测 sh600667：东财 f62 = −236,274,089、ashareapi main_net = −241,308,597，差约 2%）
 *     ⇒ 那一层必须改标 `flowSrc:"ashareapi"`，**绝不允许混标成 sina**。
 *
 * ⚠ 依赖一律**注入**（`fetchUrl` / `sinaRows` / `ashareFundFetch`），本模块自己不 require 网络层
 *   ⇒ 离线可测，且不与 `server.js` 反向依赖成环。
 * ==========================================================================*/
"use strict";

const MO = require("../shared/market_of.js");
const ASHARE_FLOW = require("../shared/ashare_flow.js");
/* ★ 行的组装收归 `src/shared/ulist_row.js`（2026-10-08）：付费 `/v1/quote` 那条新主源也要产生
 *   同一种行，两处各写一份必然漂移（f5 手 / f6 元 / f18 昨收，任一处写错就是静默错数）。 */
const ROW = require("../shared/ulist_row.js");
const makeDiffEntry = ROW.makeDiffEntry;
/* ★ P2（2026-10-08）：付费行情**主源**（带 TTL 缓存；默认关，见 `ulist_paid.enabled`）。 */
const ULIST_PAID = require("./ulist_paid.js");

/** 腾讯报价正文 → `{ "600000": [字段…] }`（纯函数，便于离线测）。 */
function parseTencentQuotes(txt) {
  const qmap = {}, re = /v_([a-z]{2}\d{6})="([^"]*)"/g;
  let m;
  while ((m = re.exec(String(txt == null ? "" : txt)))) qmap[m[1].slice(2)] = m[2].split("~");
  return qmap;
}

/** `secids` → 6 位代码数组（纯函数）。见下方原注释：没有点号的输入必须被剔除。 */
function codesOf(secids) {
  return String(secids == null ? "" : secids).split(",").filter(Boolean)
    .map(s => s.split(".")[1]).filter(c => /^\d{6}$/.test(c || ""));
}

/**
 * 处理一次 `/api/ulist` 降级请求。
 * @param {{writeHead:Function, end:Function}} res 响应对象
 * @param {string} secids 逗号分隔的 `1.600000` 形式
 * @param {{fetchUrl:Function, sinaRows:Function, ashareFundFetch?:Function, log?:Function}} dep **注入**
 *        · `fetchUrl(url)` → `{status, buf}`（腾讯报价）
 *        · `sinaRows(symbol, num)` → 新浪资金流行数组
 *        · `ashareFundFetch(symbol)` → 付费 `/v1/fund` 信封；**不给或返回 null 就跳过补缺口**
 */
function serve(res, secids, dep) {
  const d = dep || {};
  if (typeof d.fetchUrl !== "function" || typeof d.sinaRows !== "function") {
    res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end('{"error":"ulist fallback 需要注入 fetchUrl 与 sinaRows"}'); return;
  }
  const log = typeof d.log === "function" ? d.log : function () { };
  const codes = codesOf(secids);
  const n = codes.length;
  if (!n) { res.writeHead(400, { "Content-Type": "application/json" }); res.end('{"error":"bad secids"}'); return; }
  /* ★ 2026-10-08（P2）：**付费行情主源**（默认关，`ASHARE_QUOTE_PRIMARY=1` 开）。
   *   带 TTL 缓存（默认 5 分钟，用户拍板）⇒ 客户端 15 秒轮询不会把配额烧在重复请求上。
   *   拿到就用它盖行情；**资金流仍由这条路（东财/新浪）给** —— 付费 `/v1/quote` 没有 f62。
   *   拿不到（未装/未配/未到齐）⇒ 照旧走腾讯+新浪，**绝不放大故障**。 */
  const wantPaid = (d.paidEnabled !== false) && (typeof d.fetchPaidQuote === "function" || d.paidRows);
  const paidP = !wantPaid ? Promise.resolve(null)
    : (d.paidRows ? Promise.resolve(d.paidRows)
      : ULIST_PAID.getPaid({ codes: codes, fetchQuote: d.fetchPaidQuote, pe: d.paidPe, mcap: d.paidMcap, log: log })
        .catch(e => { log("[ulist-paid] 主源异常（退回兜底）：" + (e && e.message)); return null; }));
  const tq = "http://qt.gtimg.cn/q=" + codes.map(c => MO.prefixOf(c) + c).join(",");
  Promise.all([d.fetchUrl(tq), paidP]).then(function (pair) {
    const ten = pair[0], paid = pair[1];
    if (ten.status !== 200) throw new Error("tencent quote fail " + ten.status);
    const qmap = parseTencentQuotes(ten.buf.toString("latin1"));
    const paidRows = (paid && paid.rows) ? paid.rows : null;      /* 6 位代码 → rowOf 形状 */
    if (paid) log("[ulist-paid] 行情用付费源（" + Object.keys(paidRows || {}).length + " 只" + (paid.cached ? "，命中缓存" : "，本轮实取 " + paid.calls + " 次") + "）");
    /* 一行 = 付费行情（有则用；**只换行情字段**）+ 这条路给的资金流（`f62/f184/f66/flowSrc` 原样保留）。
     * ⚠ `flowSrc` 的语义是"**资金流**来源"（见 render_table 的注释）⇒ 行情换付费**不影响**它。
     *   两条口径的组装都走 `ulist_row.overlayFlow`（唯一实现，别在这儿再抄一份）。 */
    const mergeRow = (code, f62, f184, f66) => {
      const base = paidRows ? paidRows[code] : null;
      const row = base ? base : makeDiffEntry(code, qmap[code], null, null, null);
      return ROW.overlayFlow(row, code, { f62: f62, f184: f184, f66: f66 }, "sina");
    };
    const diff = new Array(n), gaps = [];
    let i = 0, completed = 0, finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ rc: 0, data: { total: n, diff: diff.filter(Boolean), priceSrc: paidRows ? "ashareapi" : null } }));
    };
    /* ★ 只补缺口：新浪没回来的那几只才轮到付费 API；上限与口径（含逐行改标 flowSrc）都在
     *   `ashare_flow.fillGaps` 里。975 只全量在标准版 120 次/分下要 ≥19 分钟，追不上 5 分钟的报价节拍。 */
    const fillThenFinish = () => {
      const fn = (process.env.ASHARE_FLOW_OFF === "1" || !gaps.length) ? null : (d.ashareFundFetch || null);
      if (!fn) { finish(); return; }
      ASHARE_FLOW.fillGaps({ gapCodes: gaps, fetchFund: fn, log: log })
        .then(r => {
          if (r.calls) log("[ulist-fallback] 付费资金流补缺口：候选 " + gaps.length + "，实补 " + r.calls + "，成功 " + Object.keys(r.filled).length + (r.remaining ? "，超上限未补 " + r.remaining : ""));
          Object.keys(r.filled).forEach(c => {
            const idx = codes.indexOf(c);
            if (idx < 0 || !diff[idx]) return;
            diff[idx].f62 = r.filled[c].f62;
            diff[idx].f184 = r.filled[c].f184;              /* 付费不给 ⇒ null（不冒充） */
            diff[idx].f66 = r.filled[c].f66;
            diff[idx].flowSrc = "ashareapi";               /* ★ 必须改标：与新浪口径不同源 */
          });
        })
        .catch(e => log("[ulist-fallback] 付费资金流补缺口失败（保留新浪结果）：" + (e && e.message ? e.message : e)))
        .finally(finish);
    };
    const worker = () => {
      if (i >= n) return;
      const idx = i++, code = codes[idx];
      /* ★ 走共享实现：URL 必须带 page/sort/asc，否则新浪忽略 num 回**全部历史**
       *   （实测 1067.4KB / 518ms vs 0.3KB / 159ms，首行数值逐字段相同）。
       *   这条路径每 15 秒被手机页轮询、且逐只调用 ⇒ 漏参数 = 每次刷新白下 52–93MB。 */
      d.sinaRows(MO.symbolOf(code), 1)
        .then(a => {
          let f62 = null, f184 = null, f66 = null;
          if (a[0]) {
            f62 = parseFloat(a[0].netamount) || null;
            f184 = a[0].ratioamount != null ? parseFloat(a[0].ratioamount) * 100 : null;
            f66 = parseFloat(a[0].r0_net) || null;
          }
          if (f62 == null) gaps.push(code);            /* ★ 缺口登记（新浪空 or 失败都算） */
          diff[idx] = mergeRow(code, f62, f184, f66);
        })
        .catch(() => { gaps.push(code); diff[idx] = mergeRow(code, null, null, null); })
        .finally(() => { completed++; if (completed >= n) fillThenFinish(); else worker(); });
    };
    for (let w = 0; w < Math.min(4, n); w++) worker();
  }).catch(e => {
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "ulist fallback fail: " + e.message }));
  });
}

module.exports = { serve, makeDiffEntry, parseTencentQuotes, codesOf };
