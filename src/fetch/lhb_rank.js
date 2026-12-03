/* =============================================================================
 * lhb_rank.js — 游资「活跃席位 / 高胜率席位 / 高胜率买入」的**唯一取数实现**（★ 2026-12-03）
 *
 * 为什么要有它：现有游资面板只覆盖**东财席位 + 自维护 A/B/C 名单**，没有胜率读数。ashareapi
 *   专业版提供三份日榜（实测 2026-12-03 专业版可用）：
 *     · `lhb?type=activeseat`  158 个活跃席位（买入额 + 关联个股）
 *     · `lhb?type=winseat`     32 个高胜率席位（winRate 0.5–1.0 + 净额 + 个股）
 *     · `lhb?type=winbuy`      32 只高胜率买入股（净额/涨幅/席位明细 + 每个席位的 winRate）
 *   ⚠ 逐席位 `is_youzi` 标记与机构参与榜是**机构版**专属（`lhb-seats` / `lhb-agency`），专业版调用
 *     会返回「需要机构版」——本模块把它当**单项不可用**记进 errors，不冒充、不重试。
 *
 * 纪律：
 *   · 取数只走 `ashare_source.call`（唯一对外调用口，预算闸/串行/限流分档都在那里）；
 *   · 三份榜单**各自独立失败**（一份挂了不影响另两份）；
 *   · 10 分钟内存缓存 + 同 key 单飞（页面轮询/多人打开不重复打上游；每天实际 3 次调用）；
 *   · 归一化只做"字段转数字/名字归一"，不重算任何口径；金额单位=元、胜率=0–1。
 *
 * 判据：node test/test_lhb_youzi.js（注入假 call，零网络）
 * ==========================================================================*/
"use strict";
const AS = require("./ashare_source.js");
const LHB_SEATS = require("./lhb_seats.js");

const TTL = 10 * 60 * 1000;
const TYPES = ["activeseat", "winseat", "winbuy"];
const cache = new Map();          /* day -> { at, payload } */
const inflight = new Map();       /* day -> Promise */

const num = v => { if (v == null || v === "") return null; const n = Number(v); return isFinite(n) ? n : null; };
const str = v => (v == null ? "" : String(v));
/** 席位名归一：与东财席位用**同一实现**（`lhb_seats._pure.normName`），否则两边的键永远对不上。 */
const seatKey = n => LHB_SEATS._pure.normName(n);

/** 从 `call` 的返回里取行：兼容 rows / data 数组 / data.tables（多表）三种形态。 */
function pickRows(r) {
  if (!r || !r.ok) return [];
  if (Array.isArray(r.rows)) return r.rows;
  const d = r.data;
  if (Array.isArray(d)) return d;
  if (d && Array.isArray(d.tables)) return [].concat.apply([], d.tables);
  if (d && Array.isArray(d.data)) return d.data;
  return [];
}

/** activeseat 一行 → {id,nameKey,name,codes,stocks,buy}（金额元）。 */
function normActive(x) {
  if (!x || !x.name) return null;
  const codes = str(x.code).split(";").map(s => s.trim()).filter(Boolean).map(c => c.replace(/^(sh|sz|bj)/, ""));
  const names = str(x.stockName).split(";").map(s => s.trim()).filter(s => s && s !== "--");
  return { id: str(x.id) || null, name: str(x.name), key: seatKey(x.name), codes: codes, stocks: names, buy: num(x.buyAmt) };
}
/** winseat 一行 → {id,nameKey,name,net,winRate,stocks}（winRate 0–1）。 */
function normWinSeat(x) {
  if (!x || !x.name) return null;
  let list = [];
  try { list = JSON.parse(str(x.stockList) || "[]"); } catch (e) { list = []; }
  return { id: str(x.id) || null, name: str(x.name), key: seatKey(x.name), net: num(x.netAmt), winRate: num(x.winRate),
    stocks: (Array.isArray(list) ? list : []).map(s => ({ code: str(s && s.code).replace(/^(sh|sz|bj)/, ""), name: str(s && s.name) })).filter(s => s.code) };
}
/** winbuy 一行 → {code,name,net,upPct,buyAmt,sellAmt,winNum,branches:[{id,nameKey,name,net,winRate}]}。 */
function normWinBuy(x) {
  if (!x || !x.code) return null;
  let list = [];
  try { list = JSON.parse(str(x.branchList) || "[]"); } catch (e) { list = []; }
  return { code: str(x.code).replace(/^(sh|sz|bj)/, ""), name: str(x.name), net: num(x.netAmt), upPct: num(x.upRate),
    buyAmt: num(x.bAmt), sellAmt: num(x.sAmt), winNum: num(x.winNum),
    branches: (Array.isArray(list) ? list : []).map(b => ({ id: str(b && b.id) || null, name: str(b && b.name), key: seatKey(b && b.name), net: num(b && b.netAmt), winRate: num(b && b.winRate) })).filter(b => b.name) };
}

/**
 * 取一天的三份榜单。`opts.call` 可注入（测试）；`opts.callOpts` 透传（超时等）。
 * @returns {Promise<{ok:boolean, day:string, fetchedAt:number, active:array, winSeats:array, winBuys:array, errors:array}>}
 */
async function fetchDay(day, opts) {
  const o = opts || {}, d = String(day || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, day: d, fetchedAt: Date.now(), active: [], winSeats: [], winBuys: [], errors: [{ type: "day", reason: "day 形状不对（要 YYYY-MM-DD）" }] };
  if (!o.force) {
    const c = cache.get(d);
    if (c && (Date.now() - c.at) < TTL) return c.payload;
    if (inflight.has(d)) return inflight.get(d);
  }
  const call = o.call || AS.call;
  const p = (async () => {
    const out = { ok: false, day: d, fetchedAt: Date.now(), active: [], winSeats: [], winBuys: [], errors: [] };
    const norms = { activeseat: normActive, winseat: normWinSeat, winbuy: normWinBuy };
    const keys = { activeseat: "active", winseat: "winSeats", winbuy: "winBuys" };
    for (const t of TYPES) {
      try {
        const r = await call("request", ["/v1/lhb", { type: t }], o.callOpts);
        if (!r || !r.ok) { out.errors.push({ type: t, reason: (r && r.reason) || "取数失败", state: (r && r.state) || null }); continue; }
        const rows = pickRows(r).map(norms[t]).filter(Boolean);
        if (!rows.length) { out.errors.push({ type: t, reason: "空结果（上游没给行）" }); continue; }
        out[keys[t]] = rows;
      } catch (e) { out.errors.push({ type: t, reason: String((e && e.message) || e) }); }
    }
    out.ok = (out.active.length + out.winSeats.length + out.winBuys.length) > 0;
    out.fetchedAt = Date.now();
    if (out.ok) cache.set(d, { at: Date.now(), payload: out });
    return out;
  })();
  inflight.set(d, p);
  try { return await p; } finally { inflight.delete(d); }
}

/** 把 winSeats 的胜率按**归一化席位名**索引（供面板 join；同名取更高中奖率那条，不求和）。 */
function winRateIndex(rank) {
  const out = {};
  ((rank && rank.winSeats) || []).forEach(s => {
    if (!s || !s.key || s.winRate == null) return;
    if (out[s.key] == null || s.winRate > out[s.key].winRate) out[s.key] = { winRate: s.winRate, net: s.net, name: s.name };
  });
  return out;
}

function reset() { cache.clear(); inflight.clear(); }

module.exports = { fetchDay, pickRows, normActive, normWinSeat, normWinBuy, seatKey, winRateIndex, reset, TTL, TYPES };
