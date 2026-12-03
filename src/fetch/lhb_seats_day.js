/* =============================================================================
 * lhb_seats_day.js — 龙虎榜「按日批量席位」的唯一取数/落盘实现（2026-11-30 新增）
 *
 * 为什么需要：`/api/lhb/seats` 一直是**逐股**取（买/卖两份报表），抽屉打开一只 = 2 个上游请求。
 *   东财这两份报表其实支持**只按 TRADE_DATE 过滤**：实测 2026-11-27 一天
 *   BUY 430 行 / SELL 430 行、74 只、129/148 家营业部，**2 个请求、约 0.18 s/页**。
 *   ⇒ 把「一天的全部席位」取一次落盘，抽屉、游资面板、审计工具共用（2 请求/天 vs 2 请求/只）。
 *
 * 口径（与 `lhb_seats.js` 完全同一套，不另写一份）：
 *   · 解析/归一化/分组/去重全部走 `lhb_seats._pure`（parseSeats / groupSeats）；
 *   · 报表名只在 `lhb_seats.REPORTS` 一处；本模块只拼 URL（带日期过滤 + 翻页）。
 *
 * 缓存（`<数据根>/lhb/seats/YYYYMMDD.json`）：
 *   · 可用性判据**复用** `src/shared/day_cache.js`（龙虎榜 18:05 后才算终版；未定版时 10 分钟内不重取）；
 *   · 未到发布时点且无缓存 ⇒ 直接返回 `ok:false`，**不打上游**（页面显示"未发布"）；
 *   · 只存精简行（不含 youzi 标签）⇒ 名单更新后重读即生效；原子写、rows>0 才写。
 *
 * ⚠ 金额口径：不同上榜原因（TRADE_ID）的金额**不能相加**（连续三日 vs 单日会重叠）。
 *   所以按代码分组时保留全部原因；做"每只票一个汇总"时**只取第一组**（金额量级最大的那条原因），
 *   席位维度也只在"每只票只取第一组"之后跨股票求和。
 *
 * 判据：node test/test_lhb_seats_day.js（注入 getJson，零网络）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");
const DC = require("../shared/day_cache.js");
const LiveSeats = require("./youzi_seats_live.js");   /* ★ 2026-12-03：运行时覆盖档（定时同步只写 data/，模块优先、覆盖档补新面孔） */
const Seats = require("./lhb_seats.js");
const Live = require("./lhb_live.js");

const TTL_MS = 10 * 60 * 1000;
const MAX_PAGES = 10;          /* 一天 500 行/页 ⇒ 上限 5000 行，够任何一天 */
const cache = new Map();       /* d8 -> { at, loaded }（进程内，避免每次轮询都读盘） */
const inflight = new Map();    /* d8 -> Promise */

const P = Seats._pure;
const ymd8 = day => { const s = String(day == null ? "" : day).replace(/\D/g, ""); return s.length === 8 ? s : null; };
const dash = d8 => d8.slice(0, 4) + "-" + d8.slice(4, 6) + "-" + d8.slice(6, 8);
const dirOf = dir => dir || path.join(DATA, "lhb", "seats");
const fileOf = (d8, dir) => path.join(dirOf(dir), d8 + ".json");

/** 一整天的买/卖报表 URL（带翻页；报表名从 `lhb_seats.REPORTS` 读）。 */
function urlOfDay(day, side, page) {
  const d = String(day || "").slice(0, 10);
  const col = side === "sell" ? "SELL" : "BUY";
  const report = side === "sell" ? P.REPORTS.sell : P.REPORTS.buy;
  return "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=" + report +
    "&columns=ALL&pageSize=500&pageNumber=" + (page || 1) + "&sortColumns=" + col + "&sortTypes=-1" +
    "&filter=" + encodeURIComponent("(TRADE_DATE='" + d + "')");
}

/** 落盘只存这些字段（youzi 标签在**读取时**现打，名单更新不用重新抓）。 */
const slim = r => ({ name: r.name, code: r.code, stock: r.stock, buy: r.buy, sell: r.sell, net: r.net, reason: r.reason, tradeId: r.tradeId });
function slimRows(rows) { return (rows || []).map(slim); }

function readCache(d8, dir) {
  try {
    const j = JSON.parse(fs.readFileSync(fileOf(d8, dir), "utf8"));
    if (!j || String(j.day || "") !== d8 || !Array.isArray(j.buy) || !Array.isArray(j.sell)) return null;
    return j;
  } catch (e) { return null; }
}
/** 缓存是否可用：形状 + `day_cache` 的唯一判据（终版 / 10 分钟内刚取过）。 */
function usableCache(c, d8, now) {
  if (!c || String(c.day || "") !== d8) return false;
  const buy = c.buyRows || c.buy, sell = c.sellRows || c.sell;
  if (!Array.isArray(buy) || !Array.isArray(sell)) return false;
  const rows = buy.concat(sell);   /* day_cache 判据要一个 rows 数组（覆盖/时点都按它） */
  return DC.usable({ day: c.day, fetchedAt: c.fetchedAt, rows: rows }, d8, now || Date.now(), { finalMin: DC.LHB_FINAL_MIN });
}
function writeCache(d8, out, dir) {
  try {
    const dirp = dirOf(dir);
    fs.mkdirSync(dirp, { recursive: true });
    const file = fileOf(d8, dir), tmp = file + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(out), "utf8");
    fs.renameSync(tmp, file);
    return true;
  } catch (e) { return false; }
}

/** 按代码分组：每只票保留全部上榜原因（金额不相加），组内买/卖 Top5 由 `groupSeats` 决定。 */
function groupsByCode(buyRows, sellRows) {
  const by = {};
  const add = (rows, side) => (rows || []).forEach(r => {
    const stock = r && (r.stock || "");          /* ★ 按日批量必须用 SECURITY_CODE 分组（r.code 是**席位**代码） */
    if (!stock) return;
    const e = by[stock] || (by[stock] = { buy: [], sell: [] });
    e[side].push(r);
  });
  add(buyRows, "buy"); add(sellRows, "sell");
  const out = {};
  Object.keys(by).forEach(code => {
    const g = P.groupSeats(by[code].buy, by[code].sell);
    out[code] = { groups: g, empty: g.length === 0 };
  });
  return out;
}

/** 一天的席位是否带 A/B 标签（标签只认公开名单精确命中；未命中不猜）。 */
function isAB(tag) { return !!(tag && (tag.cats || []).some(c => c === "youzi" || c === "quant") && tag.conf !== "C"); }

/** 单只票的游资汇总：**只取第一组**（金额量级最大的原因）算金额；席位数跨全部原因去重。 */
function youziOfGroups(groups) {
  const list = groups || [];
  const names = {};
  list.forEach(g => g.buy.concat(g.sell).forEach(r => { if (r && r.name) names[r.name] = r.youzi || null; }));
  const all = Object.keys(names);
  const aNames = all.filter(n => isAB(names[n]));
  const cNames = all.filter(n => names[n] && names[n].conf === "C");
  const g0 = list[0] || { buy: [], sell: [] };
  let buyAB = 0, sellAB = 0, topAlias = null, topBuy = -1;
  g0.buy.forEach(r => {
    if (!isAB(r.youzi)) return;
    buyAB += (r.buy || 0);
    if (r.youzi.alias && (r.buy || 0) > topBuy) { topBuy = r.buy || 0; topAlias = r.youzi.alias; }
  });
  g0.sell.forEach(r => { if (isAB(r.youzi)) sellAB += (r.sell || 0); });
  return { aN: aNames.length, cN: cNames.length, buyAB: buyAB, sellAB: sellAB, topAlias: topAlias,
    aliases: Array.from(new Set(aNames.filter(n => names[n].alias).map(n => names[n].alias))) };
}

/** 按席位的合计（每只票只取第一组 ⇒ 不同原因的金额不会被重复相加）。 */
function bySeatOf(byCode) {
  const map = new Map();
  Object.keys(byCode || {}).forEach(code => {
    const g = (byCode[code].groups || [])[0];
    if (!g) return;
    g.buy.concat(g.sell).forEach(r => {
      if (!r || !r.name) return;
      const tag = r.youzi || null;
      const e = map.get(r.name) || { name: r.name, tag: tag, buy: 0, sell: 0, n: 0, codes: {} };
      if (tag && !e.tag) e.tag = tag;
      e.buy += r.buy || 0; e.sell += r.sell || 0; e.n++; e.codes[code] = 1;
      map.set(r.name, e);
    });
  });
  const all = Array.from(map.values()).map(x => ({ name: x.name, tag: x.tag,
    buy: x.buy, sell: x.sell, net: x.buy - x.sell, n: x.n, codes: Object.keys(x.codes),
    youzi: isAB(x.tag), lowConf: !!(x.tag && x.tag.conf === "C"), alias: x.tag && x.tag.alias || null,
    cats: x.tag && x.tag.cats || [] }));
  const ab = all.filter(x => x.youzi).sort((a, b) => b.buy - a.buy);
  const low = all.filter(x => x.lowConf).sort((a, b) => b.buy - a.buy);
  return { all: all, ab: ab, low: low };
}

/** 读盘/取数一次，返回 `{ok, day, cached, partial, errors, byCode, buy, sell, fetchedAt}`。 */
async function load(day, opts) {
  const o = opts || {};
  const d8 = ymd8(day);
  if (!d8) return { ok: false, error: "day 非法（需要 YYYY-MM-DD）" };
  const now = o.now == null ? Date.now() : o.now;
  if (!o.force) {
    const mem = cache.get(d8);
    if (mem && now - mem.at < TTL_MS && usableCache(mem.loaded, d8, now)) return Object.assign({}, mem.loaded, { ok: true, cached: true });
    const disk = readCache(d8, o.dir);
    if (usableCache(disk, d8, now)) {
      const loaded = finish(disk, true);
      cache.set(d8, { at: now, loaded: loaded });
      return loaded;
    }
    /* 未到发布时点：**没有缓存**就直接说"未发布"（一个请求都不发）；
     * 有缓存但已过 10 分钟 ⇒ 允许重取（服务端节流，不制造重试风暴）。 */
    if (!DC.published(d8, now, DC.LHB_FINAL_MIN) && !disk) {
      return { ok: false, day: d8, error: "龙虎榜席位未到发布时点（18:05 后）", pending: true };
    }
  }
  if (inflight.has(d8)) return inflight.get(d8);
  const getJson = o.getJson || Live._fetch.getJson;
  const p = (async () => {
    const [b, s] = await Promise.all([fetchSide(d8, "buy", getJson), fetchSide(d8, "sell", getJson)]);
    const errs = [b.error, s.error].filter(Boolean);
    if (!b.rows.length && !s.rows.length && errs.length) {
      return { ok: false, day: d8, error: "席位批量取数失败：" + errs[0] };
    }
    const meta = { schema: 1, day: d8, fetchedAt: new Date(now).toISOString(), source: "eastmoney-bulk",
      buy: slimRows(b.rows), sell: slimRows(s.rows), partial: !!(b.partial || s.partial) };
    if (meta.buy.length + meta.sell.length) writeCache(d8, meta, o.dir);
    const loaded = finish(meta, false);
    cache.set(d8, { at: now, loaded: loaded });
    return loaded;
  })().finally(() => { inflight.delete(d8); });
  inflight.set(d8, p);
  return p;
}

/** 一侧取数：第 1 页拿到 `pages` 后把余下页取完（单页失败 ⇒ 保留已得 + partial）。 */
async function fetchSide(d8, side, getJson) {
  const day = dash(d8);
  let first = null, err = null;
  for (let i = 0; i < 2; i++) {
    try { first = await getJson(urlOfDay(day, side, 1), 15000); err = null; break; }
    catch (e) { err = e && e.message ? e.message : String(e); if (i === 0) await new Promise(r => setTimeout(r, 250)); }
  }
  if (!first) return { rows: [], error: err || "取数失败", partial: false };
  let rows = P.parseSeats(first);
  const pages = Math.max(1, Math.min(MAX_PAGES, Number(((first || {}).result || {}).pages) || 1));
  let partial = false;
  for (let pg = 2; pg <= pages; pg++) {
    let j = null, e2 = null;
    for (let i = 0; i < 2; i++) {
      try { j = await getJson(urlOfDay(day, side, pg), 15000); e2 = null; break; }
      catch (e) { e2 = e && e.message ? e.message : String(e); if (i === 0) await new Promise(r => setTimeout(r, 250)); }
    }
    if (!j) { partial = true; err = e2 || "翻页失败"; break; }
    rows = rows.concat(P.parseSeats(j));
  }
  return { rows: rows, error: null, partial: partial };
}

/** 组装成对外的 loaded（youzi 标签在这里现打，缓存里没有）。`buy/sell` 是**行数**，行本身在 buyRows/sellRows。 */
function finish(meta, cached) {
  const buy = (meta.buy || []).map(r => Object.assign({}, r, { youzi: P.tagOf(r.name) || LiveSeats.tagOf(r.name) }));
  const sell = (meta.sell || []).map(r => Object.assign({}, r, { youzi: P.tagOf(r.name) || LiveSeats.tagOf(r.name) }));
  const byCode = groupsByCode(buy, sell);
  return { ok: true, day: meta.day, fetchedAt: meta.fetchedAt, cached: !!cached, partial: !!meta.partial,
    errors: null, buy: buy.length, sell: sell.length, rows: buy.length + sell.length,
    buyRows: buy, sellRows: sell, byCode: byCode, source: "eastmoney-bulk" };
}

/** 单只票（与 `/api/lhb/seats` 同形）。找不到该股 ⇒ ok:true + empty（不是 error）。 */
async function groupFor(day, code, opts) {
  const o = opts || {};
  const d = String(day || ""), c = String(code || "");
  if (!P.validDay(d) || !P.validCode(c)) return { ok: false, error: "参数非法：需要 day=YYYY-MM-DD & code=6位代码" };
  const r = await load(d, o);
  if (!r || !r.ok) {
    if (r && r.pending) return { ok: true, day: d8Of(d), code: c, groups: [], empty: true, pending: true,
      partial: false, errors: [r.error || "席位未发布"], source: "eastmoney-bulk", youzi: youziOfGroups([]), rows: 0 };
    return { ok: false, day: d8Of(d), code: c, error: (r && r.error) || "批量席位不可用" };
  }
  const hit = r.byCode[c];
  const groups = hit ? hit.groups : [];
  return { ok: true, day: d8Of(d), code: c, groups: groups, empty: groups.length === 0,
    partial: !!r.partial, errors: null, source: "eastmoney-bulk", cached: !!r.cached,
    youzi: youziOfGroups(groups), rows: (r.buy || 0) + (r.sell || 0) };
}
const d8Of = d => { const s = String(d).replace(/\D/g, ""); return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8); };

/** 一天的全部汇总（游资面板 / 审计工具用）。 */
async function summary(day, opts) {
  const r = await load(day, opts);
  if (!r || !r.ok) return r;
  const seats = bySeatOf(r.byCode);
  return { ok: true, day: r.day, cached: !!r.cached, partial: !!r.partial,
    stocks: Object.keys(r.byCode).length, rows: r.rows,
    ab: seats.ab, low: seats.low, byCode: r.byCode };
}

module.exports = { load: load, groupFor: groupFor, summary: summary, fileOf: fileOf,
  TTL_MS: TTL_MS, MAX_PAGES: MAX_PAGES,
  _pure: { ymd8: ymd8, dash: d8Of, urlOfDay: urlOfDay, slim: slim, slimRows: slimRows, groupsByCode: groupsByCode,
    usableCache: usableCache, bySeatOf: bySeatOf, youziOfGroups: youziOfGroups, isAB: isAB } };
