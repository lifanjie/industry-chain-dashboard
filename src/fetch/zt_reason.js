/* =============================================================================
 * zt_reason.js — 「涨停原因」的唯一取数实现（2026-11-06 新增）
 *
 * 为什么是**同花顺**而不是东财：东财的涨停池（`push2ex getTopicZTPool`）只有
 *   连板/封单/首封/炸板/行业，**没有原因字段**；`quote.eastmoney.com/ztb` 的 detail.js 里
 *   也搜不到 `reason` / `涨停原因`（2026-11-06 实测）。同花顺 `data.10jqka.com.cn` 的
 *   涨停池返回 `reason_type`（如「“羊”字辈+陶瓷纤维+锂电隔热」）与 `limit_up_type`（换手板/一字板…），
 *   实测 2026-11-06 **32/32** 命中、2026-11-05 **83/83**、2026-01-05 **107/107**。
 *
 * 接口约束（实测）：
 *   · `date` 只认 **8 位** `YYYYMMDD`（带横线会回「date参数不合法」）；
 *   · `limit` 上限 **200**（300 回「limitmust be less than or equal to 200」）⇒ 超过 200 家要翻页；
 *   · `filter=HS,GEM2STAR` 覆盖沪深主板 + 创业板 + 科创板；**不含北交所** ⇒ 北交所票的原因会是 null
 *     （**不猜**，页面如实显示空）；
 *   · 字段：`199112`=代码、`10`=名称、`9001`=涨停原因、`330325`=涨停类型。
 *
 * 失败口径：`ok:false` + 空 map（调用方保留 null，不编原因）；单次重试后再失败才放弃。
 * ==========================================================================*/
"use strict";
const https = require("https");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const FIELDS = "199112,10,9001,330325";
const MAX_PAGES = 3;

function getJson(url, timeout) {
  return new Promise((res, rej) => {
    const r = https.get(url, { headers: { "User-Agent": UA, Referer: "https://data.10jqka.com.cn/" }, timeout: timeout || 15000 }, x => {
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

const ymd = day => String(day).replace(/\D/g, "").slice(0, 8);
const str = v => String(v == null ? "" : v).trim();

/** 纯函数：把一页响应归一成 {total, rows}；status_code!==0 视为失败（不拿空数组冒充"没有原因"）。 */
function parsePage(j) {
  if (!j || j.status_code !== 0) return { ok: false, total: 0, rows: [], error: (j && j.status_msg) || "status_code!=0" };
  const info = (j.data && j.data.info) || [];
  const rows = info.map(x => ({ code: str(x.code), name: str(x.name), reason: str(x.reason_type) || null,
    type: str(x.limit_up_type) || null })).filter(x => x.code);
  return { ok: true, total: (j.data && j.data.page && Number(j.data.page.total)) || rows.length, rows: rows };
}

async function onePage(day, pageIndex) {
  const u = "https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool?page=" + pageIndex + "&limit=200&field=" + FIELDS +
    "&filter=HS,GEM2STAR&order_field=330324&order_type=0&date=" + ymd(day);
  return parsePage(await getJson(u));
}

/** 取一天的原因：最多 3 页；网络/格式失败重试一次。返回 {day, ok, count, withReason, map, rows, error}。 */
async function fetchReasons(day) {
  const d = ymd(day);
  const map = {}, rows = [];
  let total = 0, lastErr = null;
  for (let p = 1; p <= MAX_PAGES; p++) {
    let r = await onePage(d, p).catch(e => ({ ok: false, error: e.message }));
    if (!r.ok) {
      await new Promise(res => setTimeout(res, 300));
      r = await onePage(d, p).catch(e => ({ ok: false, error: e.message }));
    }
    if (!r.ok) { lastErr = r.error; break; }
    total = r.total;
    r.rows.forEach(x => { if (!map[x.code]) { map[x.code] = { reason: x.reason, type: x.type }; rows.push(x); } });
    if (rows.length >= total || !r.rows.length) break;
  }
  const withReason = rows.filter(x => x.reason).length;
  if (lastErr && !rows.length) return { day: d, ok: false, count: 0, withReason: 0, map: {}, rows: [], error: lastErr };
  return { day: d, ok: true, count: rows.length, withReason: withReason, map: map, rows: rows, error: lastErr };
}

/** 把原因并进涨停池行（原地）。只补 reason/limitUpType，不动家数；命中条数如实返回。 */
function applyReasons(rows, res) {
  const m = (res && res.map) || {};
  let hit = 0;
  (rows || []).forEach(r => {
    const x = m[r.code];
    if (x && x.reason) { r.reason = x.reason; if (x.type) r.limitUpType = x.type; hit++; }
    else { r.reason = null; r.limitUpType = null; }
  });
  return { hit: hit, total: (rows || []).length };
}

module.exports = { fetchReasons: fetchReasons, applyReasons: applyReasons, _pure: { parsePage: parsePage, ymd: ymd, applyReasons: applyReasons } };
