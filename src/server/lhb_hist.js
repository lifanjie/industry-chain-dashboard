/* =============================================================================
 * lhb_hist.js — 「龙虎榜多日痕迹」的**唯一统计实现**（2026-11-13 新增）
 *
 * 为什么单开：页面只有「今天」这一维。而 `data/lhb/YYYYMMDD.json` 里的逐日存档
 *   已经含**同日**龙虎榜（含机构净买 `orgNet`），把它按代码串起来就能回答
 *   「谁在被连续买」——实测 2026-11-12 窗口 19 个交易日：今日累计机构净买第一是
 *   粤芯半导体 +5.54 亿，而窗口累计第一是宇树科技 **+9.54 亿（今日不在榜）**。
 *
 * 口径（与 `lhb_store` / `lhb_live` 同一套，不新造）：
 *   · 只认 `lhb.day === 文件日` 的**同日**榜单（滞后榜单绝不参与统计）；
 *   · `net` / `orgNet` 缺失**不参与求和、不补 0**：全缺时累计保持 null（页面显示「—」）；
 *   · `n` 计「上榜事实」，与金额是否缺失无关；
 *   · `streak`（连续上榜）按 `trading_days.dates()` 的交易日往前数；遇到"有交易日但无存档"
 *     就截断并置 `gap:true` —— 页面显示「≥N」，绝不把缺档说成"没上榜"；
 *   · 缺口 / 坏档 / 天数全部如实回报，前端不猜。
 *
 * 性能：存档一天只变一次 ⇒ 解析结果按「目录 + 文件数 + 最新日 + mtime 之和」缓存 10 分钟；
 *   `histOf` 是纯函数（夹具可测），`apply` 只做"读档 + 拼当日实时行 + 注入 payload"。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");
const S = require("../shared/lhb_store.js");
const T = require("../shared/trading_days.js");

const DIR = path.join(DATA, "lhb");
const MAX_DAYS = 60;              /* 最多回看 60 个存档日（≈3 个月；再长对"连续在榜"没有增量信息） */
const MAX_TOP = 12;               /* 面板 Top N */
const CACHE_MS = 10 * 60 * 1000;

const num = v => (typeof v === "number" && isFinite(v)) ? v : null;
const dash = s => { const t = String(s == null ? "" : s).replace(/\D/g, ""); return t.length >= 8 ? t.slice(0, 4) + "-" + t.slice(4, 6) + "-" + t.slice(6, 8) : ""; };

/** 目录里有存档的交易日（升序，最多 MAX_DAYS 天）。读不到 ⇒ []（不抛）。 */
function daysOf(dir) {
  try {
    return fs.readdirSync(dir || DIR).filter(n => /^\d{8}\.json$/.test(n))
      .map(n => dash(n.slice(0, 8))).filter(Boolean).sort().slice(-MAX_DAYS);
  } catch (e) { return []; }
}

/** 窗口内的交易日历；`T.dates()` 不可用 ⇒ []（调用方退化为"按存档日"，口径由 `calSrc` 点名）。 */
function calendarOf(from, to) {
  if (!from || !to) return [];
  let ds = [];
  try { ds = T.dates() || []; } catch (e) { ds = []; }
  return ds.filter(d => d && d >= from && d <= to);
}

/* ---------------- 读档（缓存；纯读，不写任何文件） ---------------- */
let cache = { key: "", at: 0, entries: [], bad: [] };

function cacheKey(dir) {
  const days = daysOf(dir);
  let mt = 0;
  days.forEach(d => { try { mt += fs.statSync(S.fileOf(d, dir)).mtimeMs; } catch (e) { /* 文件刚被删：键少一项，下轮自然重建 */ } });
  return (dir || DIR) + "|" + days.length + "|" + (days[days.length - 1] || "") + "|" + Math.round(mt);
}

/** 逐日存档 → `[{day, rows}]`（只留同日榜单）。坏档计入 `bad` 并跳过，不抛。 */
function entriesOf(dir) {
  const d = dir || DIR;
  const key = cacheKey(d);
  const now = Date.now();
  if (cache.key === key && now - cache.at < CACHE_MS) return { entries: cache.entries, bad: cache.bad };
  const entries = [], bad = [];
  daysOf(d).forEach(day => {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(S.fileOf(day, d), "utf8")); } catch (e) { bad.push(day); return; }
    if (!j || j.schema !== 1 || j.day !== day) { bad.push(day); return; }
    const L = j.lhb;
    /* 该日没有同日榜单（未发布/滞后被拒）⇒ 不算坏档，就是那天没数据 */
    if (!L || L.day !== day || !Array.isArray(L.rows) || !L.rows.length) return;
    entries.push({ day: day, rows: L.rows });
  });
  cache = { key: key, at: now, entries: entries, bad: bad };
  return { entries: entries, bad: bad };
}

/**
 * 纯函数：多日统计。
 * @param {Array<{day:string, rows:Array}>} entries 逐日存档（任意顺序；内部会过滤到 ≤ day）
 * @param {{day?:string, codes?:string[], cal?:string[], bad?:number}} opt
 * @returns {{ok:boolean, why?:string, from:?string, to:?string, days:number, gaps:number,
 *            calSrc:string, bad:number, byCode:Object, topOrg:Array, topN:Array, total:number}}
 */
function histOf(entries, opt) {
  const o = opt || {};
  const list = (entries || []).filter(e => e && dash(e.day) && Array.isArray(e.rows))
    .map(e => ({ day: dash(e.day), rows: e.rows }))
    .sort((a, b) => (a.day < b.day ? -1 : 1));
  const day = dash(o.day) || (list.length ? list[list.length - 1].day : "");
  const win = day ? list.filter(e => e.day <= day) : list;
  const base = { ok: false, from: null, to: null, days: 0, gaps: 0, calSrc: "archive", bad: o.bad || 0,
    byCode: {}, topOrg: [], topN: [], total: 0 };
  if (!win.length) return Object.assign(base, { why: "没有可用的同日龙虎榜存档" });

  const from = win[0].day, to = win[win.length - 1].day;
  const byDay = {};
  win.forEach(e => { byDay[e.day] = e.rows; });
  const cal = (Array.isArray(o.cal) && o.cal.length) ? o.cal.filter(d => d >= from && d <= to) : win.map(e => e.day);
  const gaps = cal.filter(d => !byDay[d]).length;
  const codes = (Array.isArray(o.codes) && o.codes.length) ? o.codes : null;
  const want = codes ? {} : null;
  if (codes) codes.forEach(c => { if (c) want[c] = 1; });

  const acc = {};
  win.forEach(e => {
    e.rows.forEach(r => {
      if (!r || !r.code) return;
      const a = acc[r.code] = acc[r.code] || { code: r.code, name: "", n: 0, net: null, org: null, orgN: 0, first: null, last: null };
      a.n++;
      if (!a.name && r.name) a.name = String(r.name);
      const net = num(r.net), org = num(r.orgNet);
      if (net != null) a.net = (a.net == null ? 0 : a.net) + net;
      if (org != null) { a.org = (a.org == null ? 0 : a.org) + org; a.orgN++; }
      if (!a.first || e.day < a.first) a.first = e.day;
      if (!a.last || e.day > a.last) a.last = e.day;
    });
  });

  /* 连续：从窗口末日往前逐交易日；缺档处截断（≥N）而不是当成"没上榜" */
  Object.keys(acc).forEach(code => {
    let s = 0, gap = false, unknown = false;
    for (let i = cal.length - 1; i >= 0; i--) {
      const rows = byDay[cal[i]];
      if (!rows) { if (s === 0) unknown = true; else gap = true; break; }
      if (!rows.some(r => r && r.code === code)) break;
      s++;
    }
    acc[code].streak = unknown ? null : s;
    acc[code].gap = gap;
  });

  const all = Object.keys(acc).map(k => acc[k]);
  const byCode = {};
  all.forEach(a => { if (!want || want[a.code]) byCode[a.code] = a; });

  const onToday = codes ? want : null;
  const topOrg = all.filter(a => a.org != null && a.orgN > 0)
    .sort((a, b) => (b.org - a.org) || (b.n - a.n))
    .slice(0, MAX_TOP)
    .map(a => ({ code: a.code, name: a.name, n: a.n, org: a.org, last: a.last, onToday: onToday ? !!onToday[a.code] : null }));
  const topN = all.slice().sort((a, b) => (b.n - a.n) || (Math.abs(b.net || 0) - Math.abs(a.net || 0)))
    .slice(0, MAX_TOP)
    .map(a => ({ code: a.code, name: a.name, n: a.n, net: a.net, last: a.last, onToday: onToday ? !!onToday[a.code] : null }));

  return { ok: true, from: from, to: to, days: win.length, gaps: gaps,
    calSrc: (Array.isArray(o.cal) && o.cal.length) ? "calendar" : "archive",
    bad: o.bad || 0, byCode: byCode, topOrg: topOrg, topN: topN, total: all.length };
}

/**
 * 注入 `payload.lhb.hist`。窗口终点 = **页面显示的那个榜单日**（不是"今天"），
 * 当日榜单尚未归档时用 payload 里的实时行当最后一天（同源，不重复计数）。
 * @param {{lhb:Object}} payload
 * @param {{dir?:string}} [opt]
 */
function apply(payload, opt) {
  const o = opt || {};
  const lb = payload && payload.lhb;
  if (!lb) return null;
  if (!lb.day) { lb.hist = { ok: false, why: "上游未返回同日榜单（可能未到发布日）", from: null, to: null,
    days: 0, gaps: 0, calSrc: "archive", bad: 0, byCode: {}, topOrg: [], topN: [], total: 0 }; return lb.hist; }
  const day = dash(lb.day);
  const pack = entriesOf(o.dir);
  /* `opt.entries` / `opt.cal` 是**测试注入面**（夹具确定性）；生产路径只用存档 + 实时行。 */
  const entries = Array.isArray(o.entries) ? o.entries.slice() : pack.entries.filter(e => e.day < day);
  const rows = Array.isArray(lb.rows) ? lb.rows : [];
  if (rows.length && !entries.some(e => dash(e.day) === day)) entries.push({ day: day, rows: rows });
  const cal = (Array.isArray(o.cal) && o.cal.length) ? o.cal : calendarOf(entries.length ? entries[0].day : day, day);
  lb.hist = histOf(entries, { day: day, codes: rows.map(r => r && r.code).filter(Boolean), cal: cal, bad: pack.bad.length });
  return lb.hist;
}

module.exports = { apply: apply, histOf: histOf, daysOf: daysOf, entriesOf: entriesOf, calendarOf: calendarOf,
  DIR: DIR, MAX_DAYS: MAX_DAYS, MAX_TOP: MAX_TOP, _cacheReset: function () { cache = { key: "", at: 0, entries: [], bad: [] }; } };
