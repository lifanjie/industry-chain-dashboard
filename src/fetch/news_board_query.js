/* news_board_query.js — 消息面板的筛选/分页/回吐（从 news_archive.boardPayload 拆出，2026-10-11）
 * 纯函数、零 IO、零依赖 data_root；只被 news_archive.js 消费。
 * 设计目标：让 news_archive.js 不因查询条件增长而撞文件长度棘轮。 */
"use strict";
const DayKey = require("../shared/day_key.js");
const ymd = s => DayKey.compactOf(s);
const lc = v => String(v || "").toLowerCase();
const toArr = v => (v == null ? [] : (Array.isArray(v) ? v : [v])).map(lc).filter(Boolean);

/** 解析 opts → 归一化后的筛选条件对象（一次算完，filter + active 回吐共用） */
function parseFilter(o) {
  return {
    kinds: toArr(o.kind), sentiments: toArr(o.sentiment), impacts: toArr(o.impact),
    codeEq: (o.code == null ? null : String(o.code).replace(/\s/g, "")),
    q: (o.q == null ? null : lc(o.q)), qRaw: (o.q == null ? null : o.q),
    dFrom: ymd(o.dateFrom) || null, dTo: ymd(o.dateTo) || null
  };
}

/** 按 f 过滤 all（保持原序）。未知/非法字段已在 parseFilter 里归一化成"不筛"。 */
function applyFilter(all, f) {
  return all.filter(x => {
    if (!x) return false;
    if (f.kinds.length && f.kinds.indexOf(lc(x.kind || "news")) < 0) return false;
    if (f.sentiments.length && f.sentiments.indexOf(lc(x.sentiment || "neutral")) < 0) return false;
    if (f.impacts.length && f.impacts.indexOf(lc(x.impact || "mid")) < 0) return false;
    if (f.codeEq && String(x.code || "") !== f.codeEq) return false;
    if (f.dFrom || f.dTo) { const dk = ymd(x.date); if (!dk || (f.dFrom && dk < f.dFrom) || (f.dTo && dk > f.dTo)) return false; }
    if (f.q) {
      const h = lc(x.title||"")+"\u0000"+lc(x.source||"")+"\u0000"+lc(x.note||"")+"\u0000"+lc(x.code||"")+"\u0000"+lc(x.name||"");
      if (h.indexOf(f.q) < 0) return false;
    }
    return true;
  });
}

/** 分页：want=false 时返全量（与旧版一致）；want=true 时按 page/pageSize 切片。 */
function paginate(items, o) {
  const want = (typeof o.page === "number" && isFinite(o.page) && o.page >= 1);
  if (!want) return { items: items, pagination: null };
  const size = Math.max(1, Math.min(200, Math.floor(Number(o.pageSize) || 50)));
  const total = items.length, pages = Math.max(1, Math.ceil(total / size));
  const no = Math.max(1, Math.min(pages, Math.floor(o.page)));
  const s = (no - 1) * size;
  return { items: items.slice(s, s + size), pagination: { page: no, pageSize: size, total: total, totalPages: pages } };
}

/** 把实际生效的筛选条件组装成可回吐的对象；无生效条件时返回 null。 */
function activeOf(f) {
  const pairs = [["kind",f.kinds],["sentiment",f.sentiments],["impact",f.impacts],
    ["code",f.codeEq],["q",f.qRaw],["dateFrom",f.dFrom],["dateTo",f.dTo]];
  const af = pairs.filter(([,v]) => v != null && (!Array.isArray(v) || v.length)).reduce((a,[k,v]) => (a[k]=v,a), {});
  return Object.keys(af).length ? af : null;
}

/** 把 URLSearchParams 解析成 boardPayload 的 opts 对象（server.js 用）。
 * 未知/非法参数一律忽略；空值/NaN 也忽略（不传给 boardPayload）。 */
function parseQuery(sp) {
  const arr = k => { const v = sp.get(k); return v == null ? undefined : v.split(",").map(s => s.trim()).filter(Boolean); };
  const num = k => { const v = sp.get(k); if (v == null) return undefined; const n = Number(v); return isFinite(n) ? n : undefined; };
  const str = k => { const v = sp.get(k); return v == null ? undefined : v; };
  const o = {};
  const kind = arr("kind"); if (kind && kind.length) o.kind = kind;
  const sentiment = arr("sentiment"); if (sentiment && sentiment.length) o.sentiment = sentiment;
  const impact = arr("impact"); if (impact && impact.length) o.impact = impact;
  const code = str("code"); if (code != null) o.code = code;
  const q = str("q"); if (q != null) o.q = q;
  const dateFrom = str("dateFrom"); if (dateFrom != null) o.dateFrom = dateFrom;
  const dateTo = str("dateTo"); if (dateTo != null) o.dateTo = dateTo;
  const page = num("page"); if (page != null) o.page = page;
  const pageSize = num("pageSize"); if (pageSize != null) o.pageSize = pageSize;
  return o;
}

module.exports = { parseFilter, applyFilter, paginate, activeOf, parseQuery, lc, toArr, ymd };
