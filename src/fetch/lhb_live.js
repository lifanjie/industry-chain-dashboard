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
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));

const https = require("https");
const path = require("path"), { DATA } = require("../../data_root.js"), FR = require("../shared/fresh_require.js");
const T = require("../shared/trading_days.js");
const store = require("../shared/lhb_store.js");
const REASON = require("./zt_reason.js");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const TTL = 60 * 1000;
/* series 覆盖的交易日数（含今天）。⚠ **必须是 6**：series 是"相邻两天算一行"，5 个池只产出 4 行，
 *   而标题写的是「近 5 日情绪」—— 2026-11-06 实测这一版只显示 3 行（11-04~11-06），页面在骗人。 */
const DAYS = 6;

let cache = null, cacheAt = 0, inflight = null;
/* 涨停原因按「日期 + 代码集合」缓存 10 分钟：盘中每 60 秒重取时，代码集合没变就不重复打同花顺 */
let reasonCache = { day: null, key: "", at: 0, res: null };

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
/* ⚠ `Number(null) === 0`：旧版写成 `isFinite(Number(v))` 会把**缺失字段读成 0**（缺价 ⇒ 0 元、缺净买 ⇒ 0 净买），
 *   与「缺失就是 null」的全局口径相反。这里显式挡掉 null / undefined / 空串。 */
const num = v => { if (v == null || v === "") return null; const n = Number(v); return isFinite(n) ? n : null; };
/* 主力净流入注入（唯一实现 + **同日守卫**）：历史回放不许拿今天的资金流去标旧日期。 */
function injectMainFlow(rows, stocks, sameDay) {
  if (!sameDay || !stocks) return 0;
  let n = 0;
  (rows || []).forEach(r => { const ms = stocks[r.code]; if (ms && ms.mainFlow != null) { r.mainFlow = ms.mainFlow; n++; } });
  return n;
}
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
    firstSeal: hhmm(x.fbt), lastSeal: hhmm(x.lbt), breakCnt: num(x.zbc) || 0, amplitude: num(x.zf),
    ind: String(x.hybk || "")
  };
}
/* ★ 2026-11-06：上游还会偶发**同一只票重复多行**（实测 17:22 的 11-05 池把 002088 回了 6 次 ⇒ 晋级率
 *   从 11/84 被放大成 16/84、家数也虚高）。按代码去重：重复时保留连板数更大的那条（信息更全），
 *   并把重复条数如实带给上层（`dups`），不静默吞掉。 */
function dedupeByCode(rows) {
  const at = {}, out = [], dups = [];
  (rows || []).forEach(r => {
    const i = at[r.code];
    if (i == null) { at[r.code] = out.length; out.push(r); return; }
    dups.push(r.code);
    if ((r.lbc || 0) > (out[i].lbc || 0)) out[i] = r;
  });
  return { rows: out, dups: dups };
}
function parsePool(j, kind) {
  const pool = (((j || {}).data || {}).pool) || [];
  const mapped = pool.map(kind === "zb" ? normZb : normZt);
  const dd = dedupeByCode(mapped);
  return { day: String((((j || {}).data || {}).qdate) || ""),
    count: num((((j || {}).data || {}).tc)) == null ? dd.rows.length : num(j.data.tc),
    rows: dd.rows, dups: dd.dups.length, dupCodes: dd.dups.slice(0, 5) };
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
/** 晋级：昨日的第 N 板 → 今天的第 N+1 板（同一代码；断板后再涨停 lbc 会重置 ⇒ 不算晋级）。
 *  另外两个打板复盘必看的量也在这里算（只此一处）：
 *   · fresh  = 今日**新首板**（lbc=1 且昨日不在涨停池）
 *   · broken = 昨日涨停今日没晋级（= base − hit），与 fresh 一起构成"退潮 / 修复"读数 */
function promote(prevRows, curRows) {
  const prev = {}, cur = {};
  (prevRows || []).forEach(r => { prev[r.code] = r; });
  (curRows || []).forEach(r => { cur[r.code] = r; });
  const by = {}, codes = [];
  let base = 0, hit = 0, fresh = 0;
  (curRows || []).forEach(r => { if (r.lbc === 1 && !prev[r.code]) fresh++; });
  (prevRows || []).forEach(r => {
    const b = by[r.lbc] = by[r.lbc] || { lbc: r.lbc, n: 0, promoted: 0, codes: [] };
    b.n++; base++;
    const t = cur[r.code];
    if (t && t.lbc === r.lbc + 1) { b.promoted++; hit++; b.codes.push(t.code); codes.push(t.code); }
  });
  const byLbc = Object.keys(by).map(k => by[k]).sort((a, b) => b.lbc - a.lbc);
  return { base: base, hit: hit, fresh: fresh, broken: base - hit,
    rate: base ? hit / base : null, byLbc: byLbc, promotedCodes: codes };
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
/* series 一行 = 一个交易日。⚠ **取数失败必须留成 null，不许当 0**：
 *   2026-11-06 16:58 实测上游 push2ex 对 11-05 返回了 200 + 空池，旧版把那天显示成「涨停 0 家 / 封板率 0%」，
 *   而真实是 84 家 / 63.6% —— 一个 60 秒的缓存窗口里，页面在给出假的情绪读数。
 *   现在：该日 `missing:true` 且 zt/zb/sealRate 全为 null；前一日缺失时该行的晋级三列也为 null（`gapPrev`）。 */
/* 一份池「不可用于统计」的判据：取数失败 / 残缺响应（行数 < tc）—— 两者都不能当 0 或部分集合用 */
const badPool = p => !!(p && (p.missing || p.partial));
function seriesOf(dayPools) {
  const out = [];
  for (let i = 1; i < dayPools.length; i++) {
    const a = dayPools[i - 1], b = dayPools[i];
    if (badPool(b.zt) || badPool(b.zb)) {
      out.push({ date: b.day, missing: true, zt: null, zb: null, sealRate: null,
        baseN: null, promN: null, promRate: null });
      continue;
    }
    const zt = b.zt.rows.length, zb = b.zb.rows.length;
    const sealRate = (zt + zb) ? zt / (zt + zb) : null;
    if (badPool(a.zt) || badPool(a.zb)) {
      out.push({ date: b.day, zt: zt, zb: zb, sealRate: sealRate,
        baseN: null, promN: null, promRate: null, gapPrev: true });
      continue;
    }
    const pr = promote(a.zt.rows, b.zt.rows);
    out.push({ date: b.day, zt: zt, zb: zb, sealRate: sealRate,
      baseN: pr.base, promN: pr.hit, promRate: pr.rate, fresh: pr.fresh, broken: pr.broken });
  }
  return out;
}
/** 一天龙虎榜的合计：净买/买入/卖出/机构净买 + 买卖家数。
 *  ⚠ 缺失字段**不参与求和、也不补 0**：一只 net=null 的票不能把合计拉成 0，
 *    全为 null 时 net/orgNet 保持 null（页面显示「—」，与「净买 0」区分）。
 *  这是 `lhbSeries` 与页面 KPI 的**唯一求和实现**（前端不在第二处再算一遍口径）。 */
function sumLhb(rows) {
  const list = rows || [];
  const out = { count: list.length, net: null, buy: null, sell: null, orgNet: null,
    orgCount: 0, netBuy: 0, netSell: 0, orgBuy: 0, orgSell: 0 };
  let n = 0, b = 0, s = 0, o = 0, hasN = false, hasB = false, hasS = false, hasO = false;
  list.forEach(r => {
    const x = num(r && r.net); if (x != null) { n += x; hasN = true; if (x > 0) out.netBuy++; else if (x < 0) out.netSell++; }
    const y = num(r && r.buy); if (y != null) { b += y; hasB = true; }
    const z = num(r && r.sell); if (z != null) { s += z; hasS = true; }
    const q = num(r && r.orgNet); if (q != null) { o += q; hasO = true; out.orgCount++; if (q > 0) out.orgBuy++; else if (q < 0) out.orgSell++; }
  });
  if (hasN) out.net = n;
  if (hasB) out.buy = b;
  if (hasS) out.sell = s;
  if (hasO) out.orgNet = o;
  return out;
}
/** 近 N 日龙虎榜序列：一天一行。`byDay[d]` = 该日的同日榜单（`{rows:[…]}`）。
 *  ⚠ 没存档 ⇒ `missing:true` 且所有数值为 **null**（不是 0 家、不是 0 亿）。 */
function lhbSeriesOf(days, byDay) {
  return (days || []).map(d => {
    const L = byDay && byDay[d];
    if (!L || !Array.isArray(L.rows)) {
      return { day: d, missing: true, count: null, net: null, buy: null, sell: null,
        orgNet: null, orgCount: null, netBuy: null, netSell: null, orgBuy: null, orgSell: null };
    }
    return Object.assign({ day: d, missing: false }, sumLhb(L.rows));
  });
}
/** 环比：今日 vs 上一交易日（任一侧缺失/为 null ⇒ 该项 null，前端不画假箭头） */
function deltaOf(cur, prev) {
  if (!cur || !prev) return null;
  const d = (a, b) => (num(a) == null || num(b) == null) ? null : num(a) - num(b);
  return { zt: d(cur.zt, prev.zt), zb: d(cur.zb, prev.zb),
    sealRate: d(cur.sealRate, prev.sealRate), promRate: d(cur.promRate, prev.promRate) };
}

/* ---------------- 取数 ---------------- */
const emYmd = day => String(day).replace(/\D/g, "");
const dash = day => { const s = String(day).replace(/\D/g, ""); return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8); };
const ymdLocal = d => d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());

const { academicRows, fromAcademicPool, fromAcademicLhb, fromAcademicOrg } =
  require("./academic_feeds.js").lhbAdapter({dash, emYmd, parsePool, parseLhb, parseOrg});

async function fetchPool(day, kind) {
  const rows = await academicRows(kind === "zb" ? "brokenBoard" : "limitUp", day);
  if (rows) return fromAcademicPool(rows, kind, day);
  const u = "https://push2ex.eastmoney.com/getTopic" + (kind === "zb" ? "ZB" : "ZT") + "Pool" +
    "?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=500&sort=fbt%3Aasc&date=" + emYmd(day);
  return parsePool(await getJson(u), kind);
}
/* ★ 2026-11-06：上游 push2ex 会**偶发 200 + 空池**（不是 HTTP 错误、也没有 error 字段），
 *   还会返回**行数少于 `tc`（应有总数）的残缺响应**（实测 17:27 的 11-05 只回 79/84 行，
 *   直接把「昨日基数」算小）。旧版两种都当成正常数据、还缓存 60 秒。
 *   ⇒ 空池或「行数 + 重复数 < tc」都重试一次；仍不行则标 `missing/partial`，页面如实说「取数失败」，
 *   **绝不拿 0 或残缺集合冒充**。 */
async function fetchPoolSafe(day, kind) {
  let last = null;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetchPool(day, kind);
      const short = num(r.count) != null && r.count > r.rows.length + (r.dups || 0);
      if (r.rows.length && !short) return r;
      last = Object.assign({}, r, short ? { partial: true, expected: r.count, got: r.rows.length } : {});
    } catch (e) { last = { day: day, rows: [], error: e.message }; }
    if (i === 0) await new Promise(res => setTimeout(res, 250));
  }
  return Object.assign({}, last, { day: day, missing: true });
}
async function fetchLhb(day) {
  const rows = await academicRows("lhb", day);
  if (rows && rows.some(r => r.net_buy != null)) return { day, rows: fromAcademicLhb(rows), source: "academic-research" };
  const u = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_DAILYBILLBOARD_DETAILSNEW" +
    "&columns=ALL&pageSize=500&pageNumber=1&filter=" + encodeURIComponent("(TRADE_DATE='" + dash(day) + "')");
  const j = await getJson(u);
  return { day: day, rows: parseLhb(j) };
}
const fetchLhbSafe = day => require("./academic_feeds.js").fetchLhbSafe(day, fetchLhb);
async function fetchOrg(day) {
  const rows = await academicRows("lhbAgency", day);
  if (rows) return fromAcademicOrg(rows);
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
  /* series 用到的日子：day 之前最近 (DAYS-1) 个交易日 + day 本身。
   * ⚠ 必须**严格早于 day** 再取：旧版写 `ds.filter(x => x <= day)`，当 day 已在日线里时只取到 5 个池，
   *   series（相邻两天一行）就只有 4 行 —— 「近 5 日情绪」少一天（实测 2026-11-06 只有 3 行）。 */
  const hist = ds.filter(x => x < day);
  const days = hist.slice(Math.max(0, hist.length - (DAYS - 1)));
  days.push(day);
  return { day: day, days: days, today: today, lastBar: lastBar };
}

/* 冻结口径：历史日永远可读档；当天要等本地 **15:05**（收盘定盘）之后才冻结。
 *   P1 的「同日 3 次构建一致」靠它：15:05 前仍实时（盘中该变），之后不再回打上游池。 */
function frozenDay(day, today, now) {
  if (!day || !today) return false;
  if (day < today) return true;
  if (day !== today) return false;
  const d = now || new Date();
  return d.getHours() * 60 + d.getMinutes() >= 15 * 60 + 5;
}
function prevTradingDay(day) {
  const ds = (T.dates() || []).filter(x => x < day);
  return ds.length ? ds[ds.length - 1] : null;
}
/* 这一天的池能不能读档：必须已冻结、文件里 zt/zb 都有效、且不是被强制实时的那一天 */
function snapFor(day, today, frozen, o) {
  if (o.forceLive) return null;
  if (day === o.day && o.forceLiveTarget) return null;
  if (day === today ? !frozen : !(day < today)) return null;
  const s = store.load(day);
  if (!s) return null;
  return (store._pure.poolOk(s.zt) && store._pure.poolOk(s.zb)) ? s : null;
}

async function doBuild(opts) {
  const o = opts || {};
  const asOf = new Date().toISOString();
  let day, days;
  if (o.day) {
    day = dash(o.day);
    if (!day) return { ok: false, asOf: asOf, error: "day 非法：" + o.day };
    const prev = o.prevDay ? dash(o.prevDay) : prevTradingDay(day);
    /* 回填/单日构建：只带**已归档**的前一日/前两日（不拿实时前一日凑）。
     *   为什么：存档的 stats 要能被 `lhb_archive --verify` 用同样的档重算出来（P2）；
     *   拿实时前一日算出来的 stats.prev 在回放时必然对不上（2026-11-06 实测 10-27 就是这条）。 */
    const p1 = prev ? store.load(prev) : null;
    const prevA = (p1 && store._pure.poolOk(p1.zt) && store._pure.poolOk(p1.zb)) ? prev : null;
    const prev2 = prevA ? prevTradingDay(prevA) : null;
    const p2 = prev2 ? store.load(prev2) : null;
    const prev2A = (p2 && store._pure.poolOk(p2.zt) && store._pure.poolOk(p2.zb)) ? prev2 : null;
    days = (o.days && o.days.length) ? o.days.map(dash) : [prev2A, prevA, day].filter(Boolean);
  } else {
    const pd = pickDay();
    day = pd.day; days = pd.days;
  }
  const today = dash(ymdLocal(new Date()));
  const frozen = frozenDay(day, today, new Date());
  const snaps = days.map(d => snapFor(d, today, frozen, Object.assign({ day: day }, o)));
  const pairs = await Promise.all(days.map((d, i) => snaps[i]
    ? [snaps[i].zt, snaps[i].zb]
    : Promise.all([fetchPoolSafe(d, "zt"), fetchPoolSafe(d, "zb")])));
  const pools = pairs.map((p, i) => ({ day: days[i],
    zt: Object.assign({}, p[0], { source: snaps[i] ? "archive" : "live" }),
    zb: Object.assign({}, p[1], { source: snaps[i] ? "archive" : "live" }) }));
  const cur = pools[pools.length - 1];
  if (!cur || !cur.zt.rows.length || badPool(cur.zt)) {
    const errs = pools.map(p => p.zt.error).filter(Boolean);
    const why = cur && cur.zt.partial ? "（上游只返回 " + cur.zt.got + "/" + cur.zt.expected + " 行，已重试）"
      : (errs.length ? "：" + errs[0] : (cur && cur.zt.missing ? "（上游返回空池，已重试）" : "（返回 0 行）"));
    return { ok: false, asOf: asOf, day: day, days: days, error: "涨停池取不到" + why, source: "eastmoney" };
  }

  /* 涨停原因：只给数据日；存档已有全部原因就不再打同花顺（按日期+代码集合缓存 10 分钟） */
  const snapCur = snaps[snaps.length - 1];
  /* 龙虎榜与「涨停原因」是**两条独立上游** ⇒ 并行发起（实测冷启省约 0.2–0.4 s）。
   * 口径不变：存档里有同日榜单就直接用；否则回溯最近已发布（当天/快照指定日精确）。 */
  const lhbP = (async () => {
    let lhb = { day: null, rows: [] }, tried = [], lhbSource = "live";
    if (snapCur && snapCur.lhb && snapCur.lhb.day === day && !o.forceLiveTarget) { lhb = snapCur.lhb; lhbSource = "archive"; tried = lhb.tried || []; }
    else {
      const ds = T.dates() || [], back = ds.filter(x => x <= day).slice(-6).reverse();
      const tryDays = o.exactLhb ? [day] : (back.indexOf(day) >= 0 ? back : [day].concat(back));
      for (const d of tryDays) { tried.push(d); const r = await fetchLhbSafe(d); if (r.rows.length) { lhb = r; break; } }
    }
    return { lhb: lhb, tried: tried, lhbSource: lhbSource };
  })();
  let reasonMeta = (snapCur && snapCur.reasons) || null;
  /* ★ 2026-11-08 修：把原因取数从"涨停池缺原因才进"改成"只要有需要就取"，
   *   否则涨停池全有原因时炸板池永远不被补（实测 11-06 炸板14只与涨停0重叠）。 */
  const ztNeedReason = !cur.zt.rows.every(r => r.reason);
  const zbNeedReason = cur.zb && cur.zb.rows && cur.zb.rows.length && !cur.zb.rows.every(r => r.reason);
  if (ztNeedReason || zbNeedReason) {
    const key = cur.zt.rows.map(r => r.code).sort().join(",");
    let res = (reasonCache.day === day && reasonCache.key === key && Date.now() - reasonCache.at < 10 * 60 * 1000) ? reasonCache.res : null;
    if (!res) { res = await REASON.fetchReasons(day); reasonCache = { day: day, key: key, at: Date.now(), res: res }; }
    /* ★ 2026-11-08 修：只有炸板池需要补原因时，涨停池的 matched 也要保留（否则 #ztNote 显示「原因 0/32」，
     *   而存档 reasons.meta 明明是 32/32）。优先用存档的元信息，旧存档没带就按行里已有 reason 数。 */
    const knownZt = ztNeedReason ? 0 : (snapCur && snapCur.reasons && snapCur.reasons.matched != null ? snapCur.reasons.matched : cur.zt.rows.filter(r => r.reason).length);
    const filled = ztNeedReason ? REASON.applyReasons(cur.zt.rows, res) : { hit: knownZt, total: cur.zt.rows.length };
    /* 炸板池也补上同花顺原因/封板类型等字段（按 code 匹配，同一份数据） */
    if (cur.zb && cur.zb.rows) REASON.applyReasons(cur.zb.rows, res);
    reasonMeta = { ok: !!res.ok, count: res.count || 0, withReason: res.withReason || 0,
      matched: filled.hit, total: filled.total, error: res.error || null };
  }

  const prev = pools.length > 1 ? pools[pools.length - 2]
    : { day: null, zt: { rows: [], missing: true }, zb: { rows: [], missing: true } };
  const prevOk = !badPool(prev.zt) && !badPool(prev.zb);
  const pr = promote(prev.zt.rows, cur.zt.rows);
  const ztRows = markPromoted(cur.zt.rows, prev.zt.rows).sort((a, b) => (b.lbc - a.lbc) || (a.firstSeal || "99:99").localeCompare(b.firstSeal || "99:99"));
  const zbRows = cur.zb.rows.slice().sort((a, b) => (b.breakCnt - a.breakCnt) || (b.pct - a.pct));
  /* ★ 2026-11-30 修：旧写法 `require("fresh_require")(path.join(DATA, …))` 是**裸 require 且未声明 path/DATA**
   *   ⇒ 每天/每次都在这里 ReferenceError 被 catch 吞掉（实测 /api/lhb 226 行 **0 行**有 mainFlow，
   *   「主力流入」筛选与「主力」徽章从未生效）。现在补 require，并**只注入同日快照** ——
   *   历史回放（`day` 早于快照日）绝不能拿今天的资金流去标 11-27 的行。 */
  try {
    const ML = FR.freshRequire(path.join(DATA, "market_latest.json"));
    const snapDay = ML && ML.ts ? dash(ymdLocal(new Date(ML.ts))) : null;
    if (snapDay === day) injectMainFlow(ztRows, ML.stocks, true) + injectMainFlow(zbRows, ML.stocks, true);
  } catch (e) { /* market_latest 不可用时静默跳过 */ }
  const sealRate = (cur.zt.rows.length + cur.zb.rows.length) ? cur.zt.rows.length / (cur.zt.rows.length + cur.zb.rows.length) : null;
  const series = seriesOf(pools);
  const sCur = series[series.length - 1] || null;
  const sPrev = series.length >= 2 ? series[series.length - 2] : null;

  const lhbRes = await lhbP, lhb = lhbRes.lhb, tried = lhbRes.tried, lhbSource = lhbRes.lhbSource;
  let lhbRows = lhb.rows;
  if (lhbSource === "live" && lhb.day) {
    let org = {};
    try { org = await fetchOrg(lhb.day); } catch (e) { org = {}; }
    lhbRows = lhb.rows.map(r => {
      const x = org[r.code];
      return Object.assign({}, r, { orgNet: x ? x.orgNet : null, orgSeats: x ? x.orgSeats : null });
    });
  }
  lhbRows = lhbRows.slice().sort((a, b) => Math.abs(b.net || 0) - Math.abs(a.net || 0));

  /* 近 5 日龙虎榜：当日用本次合并过机构席位的 lhbRows；历史日**只读同日存档**（`store.load`）。
   * 拿不到存档就留 missing —— 不拿"没有这一天"当 0 家，也不回打上游（列表页不该为 5 天各打一次接口）。 */
  const lhbByDay = {};
  days.forEach(d => {
    if (d === lhb.day) { lhbByDay[d] = { rows: lhbRows }; return; }
    const s = store.load(d);
    lhbByDay[d] = (s && s.lhb && s.lhb.day === d) ? s.lhb : null;
  });
  const lhbSeries = lhbSeriesOf(days.slice(-5), lhbByDay);
  const lhbSummary = sumLhb(lhbRows);

  const stats = {
    ztCount: ztRows.length, zbCount: zbRows.length, sealRate: sealRate,
    maxLbc: ztRows.reduce((m, r) => Math.max(m, r.lbc), 0),
    /* prevMissing：昨日池取不到时，晋级率/新首板/断板**都是算不出来的**（不是 0） */
    prom: { base: prevOk ? pr.base : null, hit: prevOk ? pr.hit : null, rate: prevOk ? pr.rate : null,
      fresh: prevOk ? pr.fresh : null, broken: prevOk ? pr.broken : null,
      byLbc: prevOk ? pr.byLbc : [], prevMissing: !prevOk },
    prev: sPrev ? { date: sPrev.date, zt: sPrev.zt, zb: sPrev.zb, sealRate: sPrev.sealRate,
      promN: sPrev.promN, baseN: sPrev.baseN, promRate: sPrev.promRate, missing: !!sPrev.missing } : null,
    delta: deltaOf(sCur, sPrev)
  };

  /* —— 落盘：只在「已冻结 + 池有效」时写；store 自己保证幂等/原子/不覆盖有效旧档 —— */
  let saveRes = null;
  if (!o.noSave && frozen && !badPool(cur.zt) && !badPool(cur.zb)) {
    saveRes = store.save(day, {
      source: "eastmoney+10jqka", zt: cur.zt, zb: cur.zb,
      /* 存**合并过机构席位**的那份（lhbRows），不是上游原始 lhb —— 否则档案里没有 orgNet/orgSeats */
      lhb: (lhb.day === day ? Object.assign({}, lhb, { rows: lhbRows, count: lhbRows.length }) : null),
      stats: stats, reasons: reasonMeta
    }, { force: !!o.forceSave });
  }

  return {
    ok: true, asOf: asOf, day: day, prevDay: prev.day || null, days: days,
    zt: { count: ztRows.length, rows: ztRows, dups: cur.zt.dups || 0, source: cur.zt.source, reasons: reasonMeta },
    zb: { count: zbRows.length, rows: zbRows, dups: cur.zb.dups || 0, source: cur.zb.source },
    stats: stats,
    series: series,
    lhb: { day: lhb.day, lag: !!(lhb.day && lhb.day !== day), sameDay: !!(lhb.day && lhb.day === day),
      count: lhbRows.length, rows: lhbRows, tried: tried, source: lhbSource, summary: lhbSummary },
    lhbSeries: lhbSeries,
    archive: { frozen: frozen, saved: !!(saveRes && saveRes.changed), file: saveRes && saveRes.file,
      error: saveRes && saveRes.error },
    source: "东方财富 push2ex / datacenter + 同花顺涨停原因（涨停池 · 炸板池 · 龙虎榜）"
  };
}

function build(opts) {
  const o = opts || {};
  const now = Date.now();
  if (!o.noCache && !o.forceLive && !o.day && cache && now - cacheAt < TTL) return Promise.resolve(Object.assign({ cached: true }, cache));
  if (o.day) return doBuild(o);
  if (inflight) return inflight;
  inflight = doBuild(o).then(j => {
    if (j && j.ok) { cache = j; cacheAt = Date.now(); }
    return j;
  }).finally(() => { inflight = null; });
  return inflight;
}

/* 人工/回填入口：抓**指定日**并落盘（已冻结才写）。
 *   · 默认：已有有效存档就直接用（只补 LHB/原因），保证 stats 与存档池同源；
 *   · `{force:true}`：强制重抓**并允许覆盖**存档池（人工修正用，CLI `--force` 才这么传）。
 * 与 `build()` 共用同一个 `doBuild`，不另写一套解析。 */
function snapshot(day, opts) {
  const force = !!(opts && opts.force);
  return doBuild(Object.assign({}, opts, {
    day: day, forceLiveTarget: force, forceSave: force, exactLhb: true, noCache: true
  }));
}

module.exports = { build: build, snapshot: snapshot,
  _pure: { fromAcademicPool, fromAcademicLhb, hhmm: hhmm, num: num, normZt: normZt, normZb: normZb,
    parsePool: parsePool, dedupeByCode: dedupeByCode, parseLhb: parseLhb, parseOrg: parseOrg, promote: promote, markPromoted: markPromoted,
    seriesOf: seriesOf, deltaOf: deltaOf, sumLhb: sumLhb, lhbSeriesOf: lhbSeriesOf, badPool: badPool, pickDay: pickDay, boardOf: boardOf,
    frozenDay: frozenDay, prevTradingDay: prevTradingDay, snapFor: snapFor, dash: dash, injectMainFlow: injectMainFlow },
/* ★ 2026-11-06：取数函数也导出给 `src/server/chain_fill.js`（补链要的是**同一份** URL/解析，
 *   不许在第二个地方再抄一遍涨停池/龙虎榜的接口 —— 抄了就一定会漂）。 */
  _fetch: { fetchPool: fetchPool, fetchPoolSafe: fetchPoolSafe, fetchLhb: fetchLhb, fetchLhbSafe: fetchLhbSafe,
    fetchOrg: fetchOrg, getJson: getJson, fetchReasons: REASON.fetchReasons, applyReasons: REASON.applyReasons },
  TTL: TTL, DAYS: DAYS };
