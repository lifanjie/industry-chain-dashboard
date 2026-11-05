/* =============================================================================
 * lhb_live.js — 「龙虎榜 / 涨停板 / 晋级看板」的**唯一取数与聚合实现**（2026-11-06 新增页面用）
 *
 * 为什么单独一个模块而不是写进 server.js：
 *   ① server.js 有行数棘轮（只减不增）；② 取数 + 聚合要能被 `test_lhb.js` 用**固定夹具**单测
 *      （网络不可用也必须能验证解析/晋级率口径）。派生的纯函数都在 `_pure` 里导出。
 *
 * 数据源（实测 2026-11-06 全部可通）：
 *   · 涨停池 push2ex `getTopicZTPool`  —— 含 lbc(连板数)/fund(封单)/fbt(首封)/zbc(炸板次数)/hybk(行业)
 *   · 炸板池 push2ex `getTopicZBPool`  —— 封板率 = 涨停 /（涨停 + 炸板）
 *   · 龙虎榜 datacenter `RPT_DAILYBILLBOARD_DETAILSNEW` —— 逐股净买额/买卖额/上榜原因
 *   · 机构明细 datacenter `RPT_ORGANIZATION_TRADE_DETAILS` —— 机构席位净买（按代码并进龙虎榜行）
 *   ⚠ 龙虎榜**收盘后 18:00 左右才发布**：盘中取当天必空 ⇒ 回退到最近有数据的那天并在返回里
 *     用 `lhbDay` / `lhbLag=true` **点名**（绝不把上一交易日的榜单说成今天的）。
 *   ⚠ 晋级率的口径是「昨日的第 N 板今天走到 N+1 板」——**必须同时有昨日与今日两份池**，
 *     缺一天就如实把该日从 series 里去掉（`series[i].promRate=null`），不拿 0 冒充。
 *
 * 缓存：整包 60 秒（与页面刷新节奏一致）；并发请求共享同一个 in-flight promise。
 * ==========================================================================*/
"use strict";
const https = require("https");
const T = require("../shared/trading_days.js");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const TTL = 60 * 1000;
const DAYS = 5;            /* series 覆盖的交易日数（含今天）：5 天足够看趋势，又不会把上游打死 */

let cache = null, cacheAt = 0, inflight = null;

function getJson(url, timeout) {
  return new Promise((res, rej) => {
    const r = https.get(url, { headers: { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" }, timeout: timeout || 15000 }, x => {
      let d = ""; x.setEncoding("utf8");
      x.on("data", c => d += c);
      x.on("end", () => {
        if (x.statusCode !== 200) return rej(new Error("HTTP " + x.statusCode));
        try { res(JSON.parse(d)); } catch (e) { rej(new Error("JSON 解析失败（" + d.length + " 字节）")); }
      });
    });
    r.on("error", rej);
    r.on("timeout", () => { r.destroy(); rej(new Error("timeout")); });
  });
}

/* ---------------- 纯函数（夹具可测） ---------------- */
const num = v => { const n = Number(v); return isFinite(n) ? n : null; };
const pad2 = n => String(n).padStart(2, "0");
function hhmm(v) {
  const s = String(v == null ? "" : v).replace(/\D/g, "");
  if (s.length < 3) return null;
  const t = s.length <= 4 ? s.padStart(4, "0") : s.padStart(6, "0").slice(0, 6);
  return t.length === 4 ? t.slice(0, 2) + ":" + t.slice(2) : t.slice(0, 2) + ":" + t.slice(2, 4);
}
function boardOf(code) {
  if (/^68/.test(code)) return "star";
  if (/^30/.test(code)) return "gem";
  if (/^(4|8|9)/.test(code)) return "bj";
  return "main";
}
function normZt(x) {
  const code = String(x.c || "");
  return {
    code: code, name: String(x.n || ""), board: boardOf(code),
    pct: num(x.zdp), price: num(x.p) == null ? null : num(x.p) / 1000,
    lbc: num(x.lbc) || 1, fund: num(x.fund), amount: num(x.amount),
    turnover: num(x.hs), floatCap: num(x.ltsz),
    firstSeal: hhmm(x.fbt), lastSeal: hhmm(x.lbt), breakCnt: num(x.zbc) || 0,
    ind: String(x.hybk || ""),
    ztStat: x.zttj ? { days: num(x.zttj.days), ct: num(x.zttj.ct) } : null
  };
}
function normZb(x) {
  const code = String(x.c || "");
  return {
    code: code, name: String(x.n || ""), board: boardOf(code),
    pct: num(x.zdp), price: num(x.p) == null ? null : num(x.p) / 1000,
    ztp: num(x.ztp) == null ? null : num(x.ztp) / 1000,
    amount: num(x.amount), turnover: num(x.hs), floatCap: num(x.ltsz),
    firstSeal: hhmm(x.fbt), breakCnt: num(x.zbc) || 0, amplitude: num(x.zf),
    ind: String(x.hybk || "")
  };
}
function parsePool(j, kind) {
  const pool = (((j || {}).data || {}).pool) || [];
  const rows = pool.map(kind === "zb" ? normZb : normZt);
  return { day: String((((j || {}).data || {}).qdate) || ""), count: num((((j || {}).data || {}).tc)) == null ? rows.length : num(j.data.tc), rows: rows };
}
/** 龙虎榜逐股聚合：同一只票可能有多条「上榜原因」⇒ 取净买额绝对值最大那条为主行，原因去重并列 */
function parseLhb(j) {
  const rows = (((j || {}).result || {}).data) || [];
  const by = {};
  rows.forEach(x => {
    const c = String(x.SECURITY_CODE || "");
    if (!c) return;
    const net = num(x.BILLBOARD_NET_AMT), buy = num(x.BILLBOARD_BUY_AMT), sell = num(x.BILLBOARD_SELL_AMT);
    if (!by[c]) by[c] = { code: c, name: String(x.SECURITY_NAME_ABBR || ""), board: boardOf(c),
      pct: num(x.CHANGE_RATE), close: num(x.CLOSE_PRICE), turnover: num(x.TURNOVERRATE),
      floatCap: num(x.FREE_MARKET_CAP), amount: num(x.ACCUM_AMOUNT),
      net: net, buy: buy, sell: sell, dealAmt: num(x.BILLBOARD_DEAL_AMT), reasons: [], orgNet: null, orgSeats: null };
    const r = by[c];
    r.reasons.push(String(x.EXPLANATION || x.EXPLAIN || "").trim());
    if (Math.abs(net || 0) > Math.abs(r.net || 0)) { r.net = net; r.buy = buy; r.sell = sell; r.dealAmt = num(x.BILLBOARD_DEAL_AMT); }
  });
  const out = Object.keys(by).map(k => {
    const r = by[k];
    r.reasons = r.reasons.filter((v, i, a) => v && a.indexOf(v) === i);
    return r;
  });
  return out;
}
function parseOrg(j) {
  const rows = (((j || {}).result || {}).data) || [];
  const by = {};
  rows.forEach(x => {
    const c = String(x.SECURITY_CODE || "");
    if (!c) return;
    const net = num(x.NET_BUY_AMT);
    if (!by[c] || Math.abs(net || 0) > Math.abs(by[c].orgNet || 0)) {
      by[c] = { orgNet: net, orgSeats: (num(x.BUY_TIMES) || 0) + (num(x.SELL_TIMES) || 0), orgReason: String(x.EXPLANATION || "") };
    }
  });
  return by;
}
/** 晋级：昨日的第 N 板 → 今天的第 N+1 板（同一代码；断板后再涨停 lbc 会重置 ⇒ 不算晋级） */
function promote(prevRows, curRows) {
  const cur = {};
  (curRows || []).forEach(r => { cur[r.code] = r; });
  const by = {}, codes = [];
  let base = 0, hit = 0;
  (prevRows || []).forEach(r => {
    const b = by[r.lbc] = by[r.lbc] || { lbc: r.lbc, n: 0, promoted: 0, codes: [] };
    b.n++; base++;
    const t = cur[r.code];
    if (t && t.lbc === r.lbc + 1) { b.promoted++; hit++; b.codes.push(t.code); codes.push(t.code); }
  });
  const byLbc = Object.keys(by).map(k => by[k]).sort((a, b) => b.lbc - a.lbc);
  return { base: base, hit: hit, rate: base ? hit / base : null, byLbc: byLbc, promotedCodes: codes };
}
/** 标出今日池里哪些是「晋级来的」（prevLbc 来自昨日池） */
function markPromoted(todayRows, prevRows) {
  const prev = {};
  (prevRows || []).forEach(r => { prev[r.code] = r; });
  return (todayRows || []).map(r => {
    const p = prev[r.code];
    const promoted = !!(p && r.lbc === p.lbc + 1);
    return Object.assign({}, r, { promoted: promoted, prevLbc: p ? p.lbc : null });
  });
}
function seriesOf(dayPools) {
  const out = [];
  for (let i = 1; i < dayPools.length; i++) {
    const a = dayPools[i - 1], b = dayPools[i];
    const pr = promote(a.zt.rows, b.zt.rows);
    const zt = b.zt.rows.length, zb = b.zb.rows.length;
    out.push({ date: b.day, zt: zt, zb: zb, sealRate: (zt + zb) ? zt / (zt + zb) : null,
      baseN: pr.base, promN: pr.hit, promRate: pr.rate });
  }
  return out;
}

/* ---------------- 取数 ---------------- */
const emYmd = day => String(day).replace(/\D/g, "");
const dash = day => { const s = String(day).replace(/\D/g, ""); return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8); };
const ymdLocal = d => d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());

async function fetchPool(day, kind) {
  const u = "https://push2ex.eastmoney.com/getTopic" + (kind === "zb" ? "ZB" : "ZT") + "Pool" +
    "?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=" + emYmd(day);
  return parsePool(await getJson(u), kind);
}
async function fetchLhb(day) {
  const u = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_DAILYBILLBOARD_DETAILSNEW" +
    "&columns=ALL&pageSize=500&pageNumber=1&filter=" + encodeURIComponent("(TRADE_DATE='" + dash(day) + "')");
  const j = await getJson(u);
  return { day: day, rows: parseLhb(j) };
}
async function fetchOrg(day) {
  const u = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ORGANIZATION_TRADE_DETAILS" +
    "&columns=ALL&pageSize=500&pageNumber=1&filter=" + encodeURIComponent("(TRADE_DATE='" + dash(day) + "')");
  return parseOrg(await getJson(u));
}

/** 今天该看哪一天：交易日且已过 09:15 才用今天；否则用日线里最后一根（收盘链的日期） */
function pickDay(now) {
  const d = now || new Date();
  /* 统一成 `YYYY-MM-DD`（日线日历 `T.dates()` 就是这个格式；全模块只认这一种，避免 8 位/带横线混用） */
  const today = dash(ymdLocal(d));
  const mins = d.getHours() * 60 + d.getMinutes();
  const ds = T.dates() || [];
  const lastBar = ds.length ? ds[ds.length - 1] : null;
  let trading = false;
  try { trading = !!T.isTradingDay(today); } catch (e) { trading = false; }
  const day = (trading && mins >= 9 * 60 + 15) ? today : (lastBar || today);
  /* series 用到的日子：日历（日线）里 <= day 的最后几天 + day 本身 */
  const hist = ds.filter(x => x <= day);
  const days = [];
  hist.slice(Math.max(0, hist.length - (DAYS - 1))).forEach(x => days.push(x));
  if (days[days.length - 1] !== day) days.push(day);
  return { day: day, days: days, today: today, lastBar: lastBar };
}

async function doBuild() {
  const asOf = new Date().toISOString();
  const { day, days } = pickDay();
  const pairs = await Promise.all(days.map(d => Promise.all([
    fetchPool(d, "zt").catch(e => ({ day: d, rows: [], error: e.message })),
    fetchPool(d, "zb").catch(e => ({ day: d, rows: [], error: e.message }))
  ])));
  const pools = pairs.map((p, i) => ({ day: days[i], zt: p[0], zb: p[1] }));
  const cur = pools[pools.length - 1];
  if (!cur || !cur.zt.rows.length) {
    const errs = pools.map(p => p.zt.error).filter(Boolean);
    return { ok: false, asOf: asOf, day: day, days: days, error: "涨停池取不到" + (errs.length ? "：" + errs[0] : "（返回 0 行）"),
      source: "eastmoney" };
  }
  const prev = pools.length > 1 ? pools[pools.length - 2] : { day: null, zt: { rows: [] }, zb: { rows: [] } };
  const pr = promote(prev.zt.rows, cur.zt.rows);
  const ztRows = markPromoted(cur.zt.rows, prev.zt.rows).sort((a, b) => (b.lbc - a.lbc) || (a.firstSeal || "99:99").localeCompare(b.firstSeal || "99:99"));
  const zbRows = cur.zb.rows.slice().sort((a, b) => (b.breakCnt - a.breakCnt) || (b.pct - a.pct));
  const sealRate = (cur.zt.rows.length + cur.zb.rows.length) ? cur.zt.rows.length / (cur.zt.rows.length + cur.zb.rows.length) : null;

  /* 龙虎榜：从 day 往回找最近一个**已发布**的交易日（最多回溯 days + 4 天） */
  let lhb = { day: null, rows: [] }, tried = [];
  const ds = T.dates() || [];
  const back = ds.filter(x => x <= day).slice(-6).reverse();
  for (const d of (back.indexOf(day) >= 0 ? back : [day].concat(back))) {
    tried.push(d);
    try {
      const r = await fetchLhb(d);
      if (r.rows.length) { lhb = r; break; }
    } catch (e) { /* 换更早一天 */ }
  }
  let lhbOrg = {};
  if (lhb.day) { try { lhbOrg = await fetchOrg(lhb.day); } catch (e) { lhbOrg = {}; } }
  const lhbRows = lhb.rows.map(r => {
    const o = lhbOrg[r.code];
    return Object.assign({}, r, { orgNet: o ? o.orgNet : null, orgSeats: o ? o.orgSeats : null });
  }).sort((a, b) => Math.abs(b.net || 0) - Math.abs(a.net || 0));

  return {
    ok: true, asOf: asOf, day: day, prevDay: prev.day || null, days: days,
    zt: { count: ztRows.length, rows: ztRows },
    zb: { count: zbRows.length, rows: zbRows },
    stats: {
      ztCount: ztRows.length, zbCount: zbRows.length, sealRate: sealRate,
      maxLbc: ztRows.reduce((m, r) => Math.max(m, r.lbc), 0),
      prom: { base: pr.base, hit: pr.hit, rate: pr.rate, byLbc: pr.byLbc }
    },
    series: seriesOf(pools),
    lhb: { day: lhb.day, lag: !!(lhb.day && lhb.day !== day), count: lhbRows.length, rows: lhbRows, tried: tried },
    source: "东方财富 push2ex / datacenter（涨停池 · 炸板池 · 龙虎榜）"
  };
}

function build(opts) {
  const now = Date.now();
  if (!(opts && opts.noCache) && cache && now - cacheAt < TTL) return Promise.resolve(Object.assign({ cached: true }, cache));
  if (inflight) return inflight;
  inflight = doBuild().then(j => {
    if (j && j.ok) { cache = j; cacheAt = Date.now(); }
    return j;
  }).finally(() => { inflight = null; });
  return inflight;
}

module.exports = { build: build, _pure: { hhmm: hhmm, num: num, normZt: normZt, normZb: normZb,
  parsePool: parsePool, parseLhb: parseLhb, parseOrg: parseOrg, promote: promote, markPromoted: markPromoted,
  seriesOf: seriesOf, pickDay: pickDay, boardOf: boardOf },
/* ★ 2026-11-06：取数函数也导出给 `src/server/chain_fill.js`（补链要的是**同一份** URL/解析，
 *   不许在第二个地方再抄一遍涨停池/龙虎榜的接口 —— 抄了就一定会漂）。 */
  _fetch: { fetchPool: fetchPool, fetchLhb: fetchLhb, fetchOrg: fetchOrg, getJson: getJson }, TTL: TTL };
