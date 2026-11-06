/* =============================================================================
 * us_api.js — 隔夜美股独立页 `/api/us` 的 payload 组装（2026-11-06 新增）
 *
 * 输入：`us_quotes.fetchQuotes` 的报价 + `us_map.readUsMap(DATA)` 的元数据。
 * 输出：分组（市值加权/等权、缺失计数）、指数、预警、美股→A 股链接、quality、美东时段。
 *
 * 纪律：缺失不补 0；suspect 不进组均值；链接/预警只复述 `us_data.js`，不新增预测。
 * `build()` 是纯函数（可注入 quotes 做离线测试），`handle()` 只负责读元数据/抓价/转发。
 * ==========================================================================*/
"use strict";
const USM = require("../core/us_map.js");
const Q = require("../fetch/us_quotes.js");

const GROUPS = g => (Array.isArray(g) ? g : []);
const num = v => (typeof v === "number" && isFinite(v) ? v : null);

function view(x, q) {
  return { c: x.c, l: x.l, g: x.g, tag: x.tag || null, sub: x.sub || null,
    price: q ? num(q.price) : null, pct: q ? num(q.pct) : null, chg: q ? num(q.chg) : null,
    mcap: q ? num(q.mcap) : null, ts: q ? (q.ts || null) : null,
    suspect: !!(q && q.suspect), source: q ? (q.source || null) : null };
}
function stats(items) {
  const qs = items.filter(x => x.pct != null && !x.suspect);
  const n = qs.length;
  const sum = qs.reduce((s, x) => s + x.pct, 0);
  const mcapSum = qs.reduce((s, x) => s + (x.mcap != null && x.mcap > 0 ? x.mcap : 0), 0);
  const wsum = qs.reduce((s, x) => s + (x.mcap != null && x.mcap > 0 ? x.pct * x.mcap : 0), 0);
  const weight = mcapSum > 0 ? "mcap" : "equal";
  return { n: n, avg: n ? (weight === "mcap" ? wsum / mcapSum : sum / n) : null, weight: weight,
    up: qs.filter(x => x.pct > 0).length, dn: qs.filter(x => x.pct < 0).length };
}
function etNow(now) {
  const d = now instanceof Date ? now : new Date(now || Date.now());
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short",
      hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
    const get = t => (parts.find(p => p.type === t) || {}).value;
    const wd = get("weekday"), hh = +get("hour"), mm = +get("minute");
    const mins = hh * 60 + mm;
    let status = "closed";
    if (wd !== "Sat" && wd !== "Sun") {
      if (mins >= 9 * 60 + 30 && mins < 16 * 60) status = "regular";
      else if (mins >= 4 * 60 && mins < 9 * 60 + 30) status = "pre";
      else if (mins >= 16 * 60 && mins < 20 * 60) status = "after";
    }
    const label = { regular: "美股盘中", pre: "美股盘前", after: "美股盘后", closed: "美股休市" }[status];
    return { status: status, label: label, et: wd + " " + String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0"),
      note: "美东时间；未判美股节假日" };
  } catch (e) { return { status: "unknown", label: "时段未知", et: null, note: "Intl 不可用" }; }
}
function build(quotes, meta, opts) {
  const o = opts || {};
  const q = quotes || {};
  const def = GROUPS(meta && meta.usDef);
  const groups = GROUPS(meta && meta.groups);
  const subDef = (meta && meta.sub && meta.sub.sub) || [];
  if (!def.length) return { ok: false, error: "us_data.js 无 US_DEFAULT" };
  const all = def.map(x => view(x, q[x.c]));
  const outGroups = groups.filter(g => g.g !== "idx").map(g => {
    const items = all.filter(x => x.g === g.g);
    const st = stats(items);
    const subs = [];
    const sd = subDef.find(z => z.group === g.g);
    if (sd && Array.isArray(sd.items)) {
      sd.items.forEach(s => {
        const si = items.filter(x => x.sub === s.s);
        if (!si.length) return;
        const ss = stats(si);
        subs.push({ s: s.s, l: s.l, n: ss.n, ok: si.filter(x => x.pct != null).length, avg: ss.avg, weight: ss.weight, items: si });
      });
    }
    return { ...st, g: g.g, icon: g.icon, l: g.l, n: items.length, ok: items.filter(x => x.price != null).length,
      missing: items.filter(x => x.price == null).length, subs: subs, items: items };
  });
  const idx = groups.find(g => g.g === "idx") || { g: "idx", icon: "📊", l: "指数" };
  const idxItems = all.filter(x => x.g === "idx");
  const indices = { ...stats(idxItems), g: "idx", icon: idx.icon, l: idx.l, n: idxItems.length,
    ok: idxItems.filter(x => x.price != null).length, items: idxItems };
  const alerts = (meta && meta.alerts || []).map(a => {
    const x = all.find(z => z.c === a.c);
    const pct = x ? x.pct : null;
    return { c: a.c, l: a.l, th: a.th, pct: pct, triggered: pct != null && pct <= a.th,
      icon: a.icon || "🚨", link: a.link || null, jump: a.jump || null, tip: a.tip || null };
  });
  const links = {};
  const map = (meta && meta.usMap) || {};
  Object.keys(map).forEach(c => {
    const m = map[c] || {};
    links[c] = { p: m.p || null, items: Array.isArray(m.items) ? m.items : [] };
  });
  const missing = all.filter(x => x.price == null).map(x => x.c);
  const suspect = all.filter(x => x.suspect).map(x => x.c);
  const em = all.filter(x => x.source === "em").length;
  const quality = { n: all.length, ok: all.filter(x => x.price != null).length, missing: missing.length,
    missingCodes: missing, suspect: suspect.length, suspectCodes: suspect, em: em,
    sources: Array.from(new Set(all.map(x => x.source).filter(Boolean))),
    asOf: new Date().toISOString(), cache: o.cache || null };
  const ok = quality.ok > 0;
  return { ok: ok, asOf: new Date().toISOString(), session: etNow(o.now),
    counts: { groups: outGroups.length, defaults: all.length, links: Object.keys(links).length, alerts: alerts.length },
    indices: indices, groups: outGroups, alerts: alerts, links: links,
    selfAnchor: (meta && meta.selfAnchor) || {}, quality: quality,
    error: ok ? null : "无任何美股报价（上游全失败）" };
}
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}
function handle(req, res) {
  let meta = null;
  try { meta = USM.readUsMap(require("../../data_root.js").DATA); } catch (e) { meta = { error: e.message }; }
  if (!meta || !meta.usDef) return send(res, 502, { ok: false, error: "us_data.js 读取失败：" + ((meta && meta.error) || "无 US_DEFAULT") });
  const fresh = /(?:^|[?&])fresh=1(?:&|$)/.test(String(req.url || ""));
  Q.fetchQuotes(meta.usDef, { fresh: fresh }).then(r => {
    const payload = build(r.quotes, meta, { now: new Date(), cache: r.cached ? "hit" : "miss" });
    if (r.errors && r.errors.length) payload.upstreamErrors = r.errors;
    send(res, payload.ok ? 200 : 502, payload);
  }).catch(e => send(res, 502, { ok: false, error: "报价抓取失败：" + (e && e.message || e) }));
}
module.exports = { build: build, handle: handle, etNow: etNow, stats: stats };
