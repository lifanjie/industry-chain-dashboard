/* =============================================================================
 * us_build.js — 隔夜美股 `/api/us` 的 **payload 组装唯一实现**
 *
 * 为什么从 us_api.js 拆出来：
 *   ① `us_api.js` 贴着文件长度棘轮（只许拆分、不许加长），而本轮要加市值/去重/链聚合；
 *   ② `build()` 必须是**纯函数**（可注入 quotes/presets 离线测试），HTTP handler 不该参与计算；
 *   ③ payload 口径（均值、缺失、suspect、去重）只在这里写一次，页面只消费、不重算。
 *
 * 口径（与 docs/us_page_plan.md 同一条纪律）：
 *   · 缺失不补 0；suspect 不进均值/涨跌家数，但如实计数并排除；
 *   · 市值加权只对 **mcap>0** 的样本做；无市值（指数/ETF/东财 OTC）计入 n/up/dn，
 *     但不进加权分子 ⇒ 用 weightedN/exNoMcap 明示，避免"ETF 把均值拉向 0"的旧 BUG；
 *   · 质量/唯一数按**代码**去重；`also` 只产生多组归属，不产生重复行。
 * ==========================================================================*/
"use strict";
const USL = require("./us_links.js");
const USCH = require("./us_chains.js");

const arr = g => (Array.isArray(g) ? g : []);
const num = v => (typeof v === "number" && isFinite(v) ? v : null);
const r2 = v => (v == null ? null : Math.round(v * 100) / 100);

/** 一只美股的视图；`g` = 当前所在组（`also` 展开时会与主组不同），`gs` = 全部归属组。 */
function view(x, q, link, g) {
  const gs = [x.g].concat(arr(x.also)).filter((v, i, a) => v && a.indexOf(v) === i);
  return {
    c: x.c, l: x.l, g: g || x.g, gs: gs, tag: x.tag || null, sub: x.sub || null,
    price: q ? num(q.price) : null, pct: q ? num(q.pct) : null, chg: q ? num(q.chg) : null,
    mcap: q ? num(q.mcap) : null, ts: q ? (q.ts || null) : null,
    suspect: !!(q && q.suspect), source: q ? (q.source || null) : null,
    linksN: link && Array.isArray(link.items) ? link.items.length : 0,
    strength1N: link && Array.isArray(link.items) ? link.items.filter(it => it.strength === 1).length : 0
  };
}

/** 均值/家数口径（唯一实现）：pct 有效且非 suspect 才参与；市值加权只吃 mcap>0。 */
function stats(items) {
  const valid = arr(items).filter(x => x && x.pct != null && isFinite(x.pct) && !x.suspect);
  const n = valid.length;
  const cap = valid.filter(x => x.mcap != null && x.mcap > 0);
  const mcapSum = cap.reduce((s, x) => s + x.mcap, 0);
  const weight = mcapSum > 0 ? "mcap" : "equal";
  let avg = null;
  if (n) avg = weight === "mcap" ? cap.reduce((s, x) => s + x.pct * x.mcap, 0) / mcapSum : valid.reduce((s, x) => s + x.pct, 0) / n;
  return { n: n, avg: r2(avg), weight: weight, weightedN: cap.length, exNoMcap: n - cap.length,
    mcapSum: mcapSum || 0, up: valid.filter(x => x.pct > 0).length, dn: valid.filter(x => x.pct < 0).length };
}

/** 东财时段（美东；未判美股节假日 —— 页面原样标注，不冒充交易日历）。 */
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
  const def = arr(meta && meta.usDef);
  const groups = arr(meta && meta.groups);
  const subDef = (meta && meta.sub && meta.sub.sub) || [];
  const presetsData = o.presets || (meta && meta.presets) || null;
  if (!def.length) return { ok: false, error: "us_data.js 无 US_DEFAULT" };

  const linkInfo = USL.enrich(meta && meta.usMap, presetsData);
  const linkOf = c => linkInfo.links[c] || null;
  const all = def.map(x => view(x, q[x.c], linkOf(x.c), x.g));

  /* 组：`also` 展开 → 同一只票可出现在多个组；质量/唯一数仍按代码去重。 */
  const inGroup = (x, g) => x.g === g || arr(x.also).indexOf(g) >= 0;
  const outGroups = groups.filter(g => g.g !== "idx").map(g => {
    const items = def.filter(x => inGroup(x, g.g)).map(x => view(x, q[x.c], linkOf(x.c), g.g));
    const st = stats(items);
    const subs = [];
    const sd = subDef.find(z => z.group === g.g);
    if (sd && Array.isArray(sd.items)) {
      sd.items.forEach(s => {
        const si = items.filter(x => x.sub === s.s);
        if (!si.length) return;
        const ss = stats(si);
        subs.push({ s: s.s, l: s.l, n: ss.n, ok: si.filter(x => x.price != null).length,
          avg: ss.avg, weight: ss.weight, weightedN: ss.weightedN, exNoMcap: ss.exNoMcap,
          mcapSum: ss.mcapSum, items: si });
      });
    }
    return { ...st, g: g.g, icon: g.icon, l: g.l, ok: items.filter(x => x.price != null).length,
      missing: items.filter(x => x.price == null).length,
      linksN: items.reduce((s, x) => s + (x.linksN || 0), 0),
      strength1N: items.reduce((s, x) => s + (x.strength1N || 0), 0),
      subs: subs, items: items };
  });

  const idx = groups.find(g => g.g === "idx") || { g: "idx", icon: "📊", l: "指数" };
  const idxItems = all.filter(x => x.g === "idx");
  const idxStats = stats(idxItems);
  const indices = { ...idxStats, g: "idx", icon: idx.icon, l: idx.l, n: idxItems.length,
    ok: idxItems.filter(x => x.price != null).length, items: idxItems };

  const alerts = arr(meta && meta.alerts).map(a => {
    const pct = q[a.c] ? num(q[a.c].pct) : null;
    return { c: a.c, l: a.l, th: a.th, pct: pct, triggered: pct != null && pct <= a.th,
      icon: a.icon || "🚨", link: a.link || null, jump: a.jump || null, tip: a.tip || null };
  });

  /* 链：把美股锚聚合到 37 条 A 股产业链（默认视图的数据层）。 */
  const members = USCH.membership(meta && meta.usMap, presetsData);
  const gaps = (meta && meta.chainGaps) || USCH.GAPS;
  const chains = presetsData ? USCH.rows(members, presetsData, q, stats, gaps) : [];
  const gapsOut = chains.filter(c => !c.n).map(c => ({ key: c.key, l: c.l, icon: c.icon, reason: c.gap }));

  /* 质量：按**唯一代码**计（防 usNVDA 这类重复行把 n 撑大）。 */
  const uniq = {};
  def.forEach(x => { if (x && x.c && !uniq[x.c]) uniq[x.c] = x; });
  const codes = Object.keys(uniq);
  const missing = codes.filter(c => !(q[c] && q[c].price != null));
  const qs = codes.map(c => q[c]).filter(Boolean);
  const suspect = qs.filter(x => x.suspect).map(x => x.code);
  const mcapN = qs.filter(x => x.mcap != null && x.mcap > 0).length;
  const em = qs.filter(x => x.source === "em").length;
  const quality = { n: codes.length, rows: def.length, ok: codes.length - missing.length,
    missing: missing.length, missingCodes: missing, suspect: suspect.length, suspectCodes: suspect,
    mcapN: mcapN, mcapMissing: codes.length - mcapN, em: em,
    sources: Array.from(new Set(qs.map(x => x.source).filter(Boolean))),
    nameMissing: linkInfo.nameMissing, fallbackLinks: linkInfo.fallback, links: linkInfo.items,
    asOf: new Date().toISOString(), cache: o.cache || null };
  const ok = quality.ok > 0;

  return {
    ok: ok,
    asOf: new Date().toISOString(),
    session: etNow(o.now),
    counts: {
      groups: outGroups.length, rows: def.length, unique: codes.length, defaults: def.length,
      links: Object.keys(linkInfo.links).length, chains: chains.length,
      coveredChains: chains.filter(c => c.n > 0).length, gaps: gapsOut.length
    },
    indices: indices, groups: outGroups, chains: chains, gaps: gapsOut,
    alerts: alerts, links: linkInfo.links,
    selfAnchor: (meta && meta.selfAnchor) || {},
    quality: quality,
    error: ok ? null : "无任何美股报价（上游全失败）"
  };
}

module.exports = { build, stats, view, etNow };
