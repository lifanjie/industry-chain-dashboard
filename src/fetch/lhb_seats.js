/* =============================================================================
 * lhb_seats.js — 龙虎榜「营业部席位明细」的唯一取数/解析实现（2026-11-07 新增）
 *
 * 为什么单独一个模块：`/api/lhb` 的逐股聚合接口（RPT_DAILYBILLBOARD_DETAILSNEW）
 *   **只给逐股净买/机构净买，没有营业部**。席位是另一份报表：
 *     · 买入席位 RPT_BILLBOARD_DAILYDETAILSBUY
 *     · 卖出席位 RPT_BILLBOARD_DAILYDETAILSSELL
 *   字段：OPERATEDEPT_NAME / OPERATEDEPT_CODE / BUY / SELL / NET / EXPLANATION / TRADE_ID。
 *
 * 关键口径（都是为了不把"多原因"算成两倍）：
 *   ① **按上榜原因分组**：同一只票可能因多条原因上榜（实测 002086 有 3 条 ⇒ 买/卖各 15 行）。
 *      不同原因下的金额**不能相加**（连续三日 vs 单日会重复），所以按 `TRADE_ID` 分组，由页面选一条看。
 *   ② 同一组内按席位代码去重，**取该侧金额更大的那条**（不求和）。
 *   ③ 缺字段保持 null（不补 0）；没数据是 `empty:true`，取数失败是 `ok:false` —— 两者分开。
 *   ④ 只读、不写数据；10 分钟内存缓存 + 同 key 单飞（抽屉反复打开不重复打上游）。
 *
 * ⚠ 不标「游资」：接口没有游资标签，名字里也没有可判定的口径。页面只写"营业部名称"。
 * ==========================================================================*/
"use strict";
const { getJson } = require("./lhb_live.js")._fetch;
const YOuzi = require("../shared/youzi_seats.js");

const TTL = 10 * 60 * 1000;
const TTL_EMPTY = 60 * 1000;
/* 两份报表的名字只在**这一处**（`lhb_seats_day.js` 的按日批量取数也从这里读，见其抬头）。 */
const REPORTS = { buy: "RPT_BILLBOARD_DAILYDETAILSBUY", sell: "RPT_BILLBOARD_DAILYDETAILSSELL" };
const cache = new Map();      /* day|code -> { at, ttl, res } */
const inflight = new Map();   /* day|code -> Promise */

const num = v => { if (v == null || v === "") return null; const n = Number(v); return isFinite(n) ? n : null; };
const validDay = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
const validCode = c => /^\d{6}$/.test(String(c || ""));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 营业部名归一化：去空白（含全角）+ 去掉「券商法定名 + 城市 + 具体网点」里的城市前缀。
 *  为什么只去这一种：东财与公开名单常一个带「上海」一个不带（如「…上海长宁区江苏路…」vs
 *  「…长宁区江苏路…」）；但「…上海分公司 / …深圳分公司」不能去城市，否则两家会撞成同一键。 */
const CITY = "上海|深圳|北京|广州|杭州|南京|成都|武汉|西安|苏州|宁波|厦门|青岛|济南|长沙|合肥|福州|郑州|天津|重庆";
const BRANCH_CITY_RE = new RegExp("(证券股份有限公司|证券有限责任公司|股份有限公司|有限公司)(" + CITY + ")([\\u4e00-\\u9fa5]+)", "g");
const normName = s => String(s == null ? "" : s).replace(/[\s\u3000]/g, "")
  .replace(BRANCH_CITY_RE, (m, head, city, tail) => (tail === "分公司" || tail === "总部") ? m : head + tail);

/* 名单按归一化名建索引（合并 cats/alias/conf；★ 2026-11-30：同名有 A/B 与 C 记录时取最高层，C 不许覆盖 A/B） */
const CONF_RANK = { A: 3, B: 2, C: 1 };
const SEAT_MAP = (() => {
  const map = {};
  Object.keys(YOuzi.seats).forEach(k => {
    const n = normName(k), v = YOuzi.seats[k];
    const cats = Array.isArray(v) ? v : (v.cats || []);
    const e = map[n] || (map[n] = { cats: [], alias: null, conf: null, tag: null });
    cats.forEach(c => { if (e.cats.indexOf(c) < 0) e.cats.push(c); });
    const conf = (v && v.conf) || "A";
    if ((CONF_RANK[conf] || 0) > (CONF_RANK[e.conf] || 0)) { e.conf = conf; if (v && v.tag) e.tag = v.tag; }
    if (v && v.alias && !e.alias) e.alias = v.alias;
  });
  return map;
})();
/** 公开复盘名单的精确标签：返回 {cats, alias, conf, tag, version} 或 null（未命中不猜）。 */
function tagOf(name) {
  const hit = SEAT_MAP[normName(name)];
  return hit ? { cats: hit.cats.slice(), alias: hit.alias || null, conf: hit.conf || "A", tag: hit.tag || null, version: YOuzi.version } : null;
}

/** 一行席位（买/卖两份报表的字段同名）。`tradeId` 是本次上榜记录 id，用于按原因分组。 */
function normSeat(x) {
  return {
    name: String((x && x.OPERATEDEPT_NAME) || ""),
    code: String((x && x.OPERATEDEPT_CODE) || ""),
    stock: String((x && x.SECURITY_CODE) || ""),   /* ★ 按日批量要用它分组（逐股取数时由参数给定，可缺） */
    buy: num(x && x.BUY),
    sell: num(x && x.SELL),
    net: num(x && x.NET),
    reason: String((x && x.EXPLANATION) || ""),
    tradeId: String((x && x.TRADE_ID) || ""),
    youzi: tagOf(x && x.OPERATEDEPT_NAME)
  };
}
function parseSeats(j) {
  const rows = (((j || {}).result || {}).data) || [];
  return rows.map(normSeat).filter(r => r.name);
}
/** 同一侧、同一组内按席位去重：保留该侧金额更大的那条（不跨行求和）。 */
function dedupeSeats(list, side) {
  const by = new Map();
  (list || []).forEach(r => {
    const k = r.code || r.name;
    const cur = by.get(k);
    if (!cur || (r[side] || 0) > (cur[side] || 0)) by.set(k, r);
  });
  return Array.from(by.values());
}
/** 按 `TRADE_ID`（= 上榜原因）分组；组内买/卖各 Top5，组间按金额量级降序。 */
function groupSeats(buyRows, sellRows) {
  const map = new Map();
  function bucket(tradeId, reason) {
    const k = tradeId || reason;
    if (!map.has(k)) map.set(k, { tradeId: tradeId || "", reason: reason || "未注明", buy: [], sell: [] });
    return map.get(k);
  }
  (buyRows || []).forEach(r => bucket(r.tradeId, r.reason).buy.push(r));
  (sellRows || []).forEach(r => bucket(r.tradeId, r.reason).sell.push(r));
  const groups = Array.from(map.values()).map(g => {
    const buy = dedupeSeats(g.buy, "buy").sort((a, b) => (b.buy || 0) - (a.buy || 0)).slice(0, 5);
    const sell = dedupeSeats(g.sell, "sell").sort((a, b) => (b.sell || 0) - (a.sell || 0)).slice(0, 5);
    const buySum = buy.reduce((s, r) => s + (r.buy || 0), 0);
    const sellSum = sell.reduce((s, r) => s + (r.sell || 0), 0);
    return { tradeId: g.tradeId, reason: g.reason, buy: buy, sell: sell, buySum: buySum, sellSum: sellSum };
  });
  groups.sort((a, b) => Math.max(b.buySum, b.sellSum) - Math.max(a.buySum, a.sellSum));
  return groups;
}

function urlOf(day, code, side) {
  const report = side === "sell" ? REPORTS.sell : REPORTS.buy;
  const col = side === "sell" ? "SELL" : "BUY";
  const filter = "(TRADE_DATE='" + day + "')(SECURITY_CODE=\"" + code + "\")";
  return "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=" + report +
    "&columns=ALL&pageSize=100&pageNumber=1&sortColumns=" + col + "&sortTypes=-1" +
    "&filter=" + encodeURIComponent(filter);
}
/** 一侧取数：空响应/异常都重试一次；仍空 ⇒ rows=[]（不是 error），异常 ⇒ error。 */
async function fetchSide(day, code, side) {
  let lastErr = null;
  for (let i = 0; i < 2; i++) {
    try {
      const rows = parseSeats(await getJson(urlOf(day, code, side), 15000));
      lastErr = null;
      if (rows.length) return { rows: rows, error: null };
    } catch (e) {
      lastErr = e && e.message ? e.message : String(e);
    }
    if (i === 0) await sleep(250);
  }
  return { rows: [], error: lastErr };
}

/** 取一只票的席位：买/卖两份报表并行；单侧失败不算整体失败（如实带 errors）。 */
function fetchSeats(day, code) {
  const d = String(day || ""), c = String(code || "");
  if (!validDay(d) || !validCode(c)) return Promise.resolve({ ok: false, error: "参数非法：需要 day=YYYY-MM-DD & code=6位代码" });
  const key = d + "|" + c;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return Promise.resolve(Object.assign({ cached: true }, hit.res));
  if (inflight.has(key)) return inflight.get(key);
  const p = Promise.all([fetchSide(d, c, "buy"), fetchSide(d, c, "sell")]).then(parts => {
    const errs = parts.map(p => p.error).filter(Boolean);
    if (errs.length === 2) return { ok: false, day: d, code: c, error: "席位取数失败：" + errs[0] };
    const groups = groupSeats(parts[0].rows, parts[1].rows);
    const res = { ok: true, day: d, code: c, groups: groups, empty: groups.length === 0,
      partial: errs.length > 0, errors: errs.length ? errs : null, source: "eastmoney" };
    cache.set(key, { at: Date.now(), ttl: groups.length ? TTL : TTL_EMPTY, res: res });
    return res;
  }).finally(() => { inflight.delete(key); });
  inflight.set(key, p);
  return p;
}

module.exports = { fetchSeats: fetchSeats, TTL: TTL, TTL_EMPTY: TTL_EMPTY, REPORTS: REPORTS,
  _pure: { num: num, validDay: validDay, validCode: validCode, normSeat: normSeat, normName: normName, tagOf: tagOf,
    parseSeats: parseSeats, dedupeSeats: dedupeSeats, groupSeats: groupSeats, urlOf: urlOf, REPORTS: REPORTS } };
