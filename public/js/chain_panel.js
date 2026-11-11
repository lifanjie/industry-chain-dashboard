/* =============================================================================
 * chain_panel.js — 「🔗 链级轮动」面板（模型 / 渲染 / 交互；桌面与手机共用同一份）
 *
 * 为什么单独成文件：旧实现把模型与渲染写在 `dashboard_app.js:453-588`（桌面），
 * 手机又在 `mobile_app.js:560-606` 写了**第二份聚合**（`chainRowsM`）。两边已经注定漂移：
 * 手机没有象限卡 / 环节 / 60 日 / 加权 / 红盘，而桌面把「5日(加权)」「20日红盘」放在主表。
 * 2026-11-11 实测起点：35 条链 / 2289 条目 / 2207 唯一标的 / 154 个链×环节；
 * 当日全池等权 5 日 **+4.64%**，35 条链里 21 条被标「启动」但只有 **13 条**跑赢基准；
 * **19 条**「5 日上涨 + 主力净流出」；排名较昨变化最大 +14（公用事业）/−13（存储）。
 *
 * 本轮做的四件事（**不新增数据源、不新增服务端接口、不改选股/信号/告警**）：
 *   ① 相对基准：`超额 = 链 5 日等权 − 全池唯一标的等权 5 日`，并把「象限里几条真跑赢」写进卡片；
 *   ② 轮动方向：用**截断末根**的同一套 `groupStats` 复算昨日 → 排名差 + 象限迁移；
 *   ③ 任意链拆解：链选择器覆盖 35 条（旧实现只算当前链），环节 + 个股前 8/后 5；
 *   ④ 桌面/手机同源：`ChainPanel.html()` 一份渲染，手机只换列数与表格类。
 *
 * 口径：5/20/60 日 = 本地 `DAILY_BARS`（末日见 `BARS_META.last`）；盘中若报价已进入新的一天，
 * 按**单只价格是否变化**把实时价补成当日一根（"当日是否已在日线里"的唯一判定仍是
 * `Signals.snapHasNewQuote`，本文件不自写日期比较）；「今日/主力」来自实时快照（`state.map`）。
 * 资金背离（5日涨 + 主力流出）是**描述性标记**：未回测、不参与排序/信号/预警。
 *
 * 依赖注入（`deps`）：`PRESETS` / `state` / `esc` / `mobile` / `presetKey` / `barsMeta` /
 * `onSwitch(key)` / `onOpenStock(code)`；缺省读全局（Node 单测可只传纯数据）。
 * 对外：`window.ChainPanel` / `window.chainPanelAct` / `window.renderChainModal`；
 * Node：`module.exports` 的纯函数（可离线单测）。
 * ==========================================================================*/
"use strict";

/* ==================== ① 模型（顶层函数；test_dashboard §8 仍按函数名提取） ==================== */

/** 单只收盘序列（≥21 根才算可用 —— 与旧实现一致） */
function barsCloses(code, bars) {
  const B = bars || (typeof DAILY_BARS !== "undefined" ? DAILY_BARS : null);
  const b = B ? B[code] : null;
  return (b && Array.isArray(b.c) && b.c.length >= 21) ? b.c : null;
}

/** N 日涨跌幅（%）：末根 / 前 N 根 - 1 */
function retN(closes, n) {
  const L = closes.length;
  if (L <= n) return null;
  const a = closes[L - 1 - n], b = closes[L - 1];
  if (!a || !b) return null;
  return (b / a - 1) * 100;
}

/** 序列构造：`truncate`=去掉末根（昨日口径）；`splice`=把实时价补成当日一根。
 *  ⚠ 补不补只看**单只价格**是否与末根不同（与 `Signals.liveBarState` 同一条判据）；
 *    价格相同（停牌 / 0.00% / 休市）⇒ 不补，避免同一根算两遍。 */
function chainSeriesOf(opts) {
  const o = opts || {};
  const trunc = o.truncate === true;
  const splice = o.splice === true;
  const st = (o.state && o.state.map) ? o.state.map : (typeof state !== "undefined" && state ? state.map : {});
  const priceOf = typeof o.priceOf === "function" ? o.priceOf : function (code) {
    const q = st[code] || {};
    return (typeof q.f2 === "number" && q.f2 > 0) ? q.f2 : null;
  };
  return function (code) {
    let c = barsCloses(code, o.bars);
    if (!c) return null;
    if (trunc) c = c.slice(0, -1);
    if (splice) {
      const px = priceOf(code);
      if (px > 0 && Math.abs(px - c[c.length - 1]) > 1e-9) c = c.concat([px]);
    }
    return c;
  };
}

/** 一组标的的聚合（链 / 环节共用） */
function groupStats(items, opts) {
  const o = opts || {};
  const stMap = (o.state && o.state.map) ? o.state.map : (typeof state !== "undefined" && state ? state.map : {});
  const seriesOf = typeof o.seriesOf === "function" ? o.seriesOf : chainSeriesOf(o);
  const mk = function () { return { sum: 0, n: 0, wsum: 0, w: 0 }; };
  const A = { d1: mk(), d5: mk(), d20: mk(), d60: mk() };
  const NS = { d1: 1, d5: 5, d20: 20, d60: 60 };
  let flow = 0, flowN = 0, up1 = 0, cnt1 = 0, up20 = 0, cnt20 = 0, up5 = 0, cnt5 = 0, nBars = 0, live1 = 0, liveN = 0, mcN = 0;
  const per = [];
  (items || []).forEach(function (s) {
    const d = stMap[s.code] || {};
    const mc = (d.f20 != null && d.f20 > 0) ? d.f20 : 0;
    if (mc > 0) mcN++;
    const closes = seriesOf(s.code);
    if (closes) {
      nBars++;
      Object.keys(NS).forEach(function (k) {
        const r = retN(closes, NS[k]);
        if (r == null) return;
        const a = A[k];
        a.sum += r; a.n++;
        a.wsum += r * (mc || 1); a.w += (mc || 1);
      });
      const r5 = retN(closes, 5);
      if (r5 != null) {
        cnt5++;
        if (r5 > 0) up5++;
        per.push({ code: s.code, name: s.name || "", r5: r5, d1: retN(closes, 1), flow: d.f62 == null ? null : d.f62 });
      }
      const r20 = retN(closes, 20);
      if (r20 != null) { cnt20++; if (r20 > 0) up20++; }
    }
    if (d.f3 != null) { live1 += d.f3; liveN++; if (d.f3 > 0) up1++; cnt1++; }
    if (d.f62 != null) { flow += d.f62; flowN++; }
  });
  const avg = function (k) { return A[k].n ? A[k].sum / A[k].n : null; };
  /* 市值加权只在**市值覆盖 ≥80%** 时给：页面只对"自选/当前链"拿到 f20，其余链缺市值时
   * 按权重 1 求和会静默退化成等权（看起来像"加权"其实不是）⇒ 宁可显示 —。 */
  const mcOk = (items || []).length > 0 && mcN >= (items || []).length * 0.8;
  const cw = function (k) { return (mcOk && A[k].w) ? A[k].wsum / A[k].w : null; };
  const r5 = avg("d5"), r20 = avg("d20");
  let quad = "—", quadCls = "flat";
  if (r5 != null && r20 != null) {
    if (r5 > 0 && r20 > 0) { quad = "强势"; quadCls = "up"; }
    else if (r5 > 0) { quad = "启动"; quadCls = "up"; }
    else if (r20 > 0) { quad = "退潮"; quadCls = "down"; }
    else { quad = "弱势"; quadCls = "down"; }
  }
  let disp = null;
  if (per.length > 1) {
    const m = per.reduce(function (a, x) { return a + x.r5; }, 0) / per.length;
    disp = Math.sqrt(per.reduce(function (a, x) { return a + (x.r5 - m) * (x.r5 - m); }, 0) / per.length);
  }
  const top = per.slice().sort(function (a, b) { return b.r5 - a.r5; }).slice(0, 8);
  const bottom = per.slice().sort(function (a, b) { return a.r5 - b.r5; }).slice(0, 5);
  return {
    n: (items || []).length, nBars: nBars, mcN: mcN,
    d1: avg("d1"), d5: r5, d20: r20, d60: avg("d60"), cw5: cw("d5"),
    flowN: flowN, flow: flowN ? flow / 1e8 : null,
    up1: cnt1 ? up1 / cnt1 * 100 : null,
    up5: cnt5 ? up5 / cnt5 * 100 : null,
    up20: cnt20 ? up20 / cnt20 * 100 : null,
    live1: liveN ? live1 / liveN : null, liveN: liveN,
    disp: disp, quad: quad, quadCls: quadCls, top: top, bottom: bottom
  };
}

/** 去重（同一条链里同一代码只算一次） */
function uniqStocks(arr) {
  const seen = {}, out = [];
  (arr || []).forEach(function (s) {
    if (s && s.code && !seen[s.code]) { seen[s.code] = 1; out.push(s); }
  });
  return out;
}

/** 全部产业链的当日聚合 */
function chainRows(opts) {
  const o = opts || {};
  const P = o.presets || (typeof PRESETS !== "undefined" ? PRESETS : {});
  const seriesOf = typeof o.seriesOf === "function" ? o.seriesOf : chainSeriesOf(o);
  return Object.keys(P).map(function (k) {
    const items = uniqStocks((P[k] && P[k].stocks) || []);
    return Object.assign({ key: k, label: (P[k] && P[k].label) || k },
      groupStats(items, Object.assign({}, o, { seriesOf: seriesOf })));
  });
}

/** 昨日口径（截断末根；`live` 时原日线本身就是"昨"） */
function chainRowsY(opts) {
  const o = opts || {};
  const seriesOf = chainSeriesOf(Object.assign({}, o, { splice: false, truncate: !o.live }));
  return chainRows(Object.assign({}, o, { seriesOf: seriesOf, live: false }));
}

/** 全池唯一标的等权（相对基准） */
function chainBench(opts) {
  const o = opts || {};
  const P = o.presets || (typeof PRESETS !== "undefined" ? PRESETS : {});
  const seriesOf = typeof o.seriesOf === "function" ? o.seriesOf : chainSeriesOf(o);
  const all = [];
  Object.keys(P).forEach(function (k) { ((P[k] && P[k].stocks) || []).forEach(function (s) { all.push(s); }); });
  const g = groupStats(uniqStocks(all), Object.assign({}, o, { seriesOf: seriesOf }));
  return { d5: g.d5, d20: g.d20, up5: g.up5, n: g.nBars, total: g.n };
}

/** 链内环节强弱 */
function segRowsOf(presetKey, opts) {
  const o = opts || {};
  const P = o.presets || (typeof PRESETS !== "undefined" ? PRESETS : {});
  const by = {};
  uniqStocks(((P[presetKey] || {}).stocks) || []).forEach(function (s) {
    const g = s.seg || "其它";
    (by[g] = by[g] || []).push(s);
  });
  const seriesOf = typeof o.seriesOf === "function" ? o.seriesOf : chainSeriesOf(o);
  return Object.keys(by).map(function (g) {
    return Object.assign({ seg: g }, groupStats(by[g], Object.assign({}, o, { seriesOf: seriesOf })));
  });
}

/** 全链报告：当日 + 昨日 + 基准 + 覆盖。**纯函数**，不读 DOM / 不发请求。 */
function chainReport(opts) {
  const o = opts || {};
  const P = o.presets || (typeof PRESETS !== "undefined" ? PRESETS : {});
  const stMap = (o.state && o.state.map) ? o.state.map : (typeof state !== "undefined" && state ? state.map : {});
  /* 盘中（live=true）才把实时价补成当日一根；收盘后/休市由价格相同自动跳过 */
  const seriesOf = chainSeriesOf(Object.assign({}, o, { splice: o.live === true }));
  const todayOpts = Object.assign({}, o, { seriesOf: seriesOf });
  const rows = chainRows(todayOpts);
  const yRows = chainRowsY(o);
  const byD5 = function (a, b) {
    return (b.d5 == null ? -1e9 : b.d5) - (a.d5 == null ? -1e9 : a.d5);
  };
  rows.sort(byD5);
  rows.forEach(function (r, i) { r.rank = i + 1; r.rank5 = i + 1; });
  const byFlow = rows.slice().sort(function (a, b) {
    return (b.flow == null ? -1e9 : b.flow) - (a.flow == null ? -1e9 : a.flow);
  });
  byFlow.forEach(function (r, i) { r.rankFlow = i + 1; });
  yRows.sort(byD5);
  yRows.forEach(function (r, i) { r.rank = i + 1; });
  const ym = {};
  yRows.forEach(function (r) { ym[r.key] = r; });
  const bench = chainBench(todayOpts);
  rows.forEach(function (r) {
    const y = ym[r.key];
    r.y5 = y ? y.d5 : null;
    r.y20 = y ? y.d20 : null;
    r.quadPrev = y ? y.quad : null;
    r.rankDelta = (y && y.rank != null && r.rank != null) ? (y.rank - r.rank) : null;
    r.quadMoved = !!(y && r.quad !== "—" && y.quad !== "—" && y.quad !== r.quad);
    r.excess5 = (r.d5 != null && bench.d5 != null) ? r.d5 - bench.d5 : null;
    r.excess20 = (r.d20 != null && bench.d20 != null) ? r.d20 - bench.d20 : null;
    r.divergence = (r.d5 != null && r.flow != null && r.d5 > 0 && r.flow < 0) ? "分发"
      : (r.d5 != null && r.flow != null && r.d5 < 0 && r.flow > 0) ? "承接" : null;
  });
  /* 覆盖：唯一标的 / 有可用日线 / 有主力资金 */
  const all = [];
  Object.keys(P).forEach(function (k) { ((P[k] && P[k].stocks) || []).forEach(function (s) { all.push(s); }); });
  const uniq = uniqStocks(all);
  let barsN = 0, flowN = 0;
  uniq.forEach(function (s) {
    if (barsCloses(s.code, o.bars)) barsN++;
    const q = stMap[s.code];
    if (q && q.f62 != null) flowN++;
  });
  const ySeries = chainSeriesOf(Object.assign({}, o, { splice: false, truncate: !o.live }));
  return {
    rows: rows, yRows: yRows, bench: bench,
    series: { today: seriesOf, y: ySeries },
    pool: { n: uniq.length, barsN: barsN, flowN: flowN },
    live: !!o.live
  };
}

/* ==================== ② 渲染（纯字符串；桌面 / 手机同一份） ==================== */

const CHAIN_UI = { tab: "board", sort: "d5", filter: "all", detail: "" };
let CHAIN_LAST = null;

const chainEsc0 = function (s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
};
const chainNum = function (v) { return (typeof v === "number" && isFinite(v)) ? v : null; };
const chainPct = function (v) { return v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%"; };
const chainPp = function (v) { return v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "pp"; };
const chainYi = function (v) { return v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "亿"; };
const chainCls = function (v) { return v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat")); };
const chainRatio = function (v) { return v == null ? "—" : v.toFixed(0) + "%"; };
const chainShort = function (s) { return String(s == null ? "" : s).replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, ""); };

/** 依赖归一化：缺省读全局；Node 单测可只传纯数据 */
function chainDeps(deps) {
  const o = deps || {};
  let st = o.state || (typeof state !== "undefined" ? state : { map: {} });
  /* 全库行情：页面只对 `visibleStocks()` 拉实时报价（当前链 32 只），链级资金/今日若只看
   * `state.map` 会有 34 条链恒为 —。`SignalsData`（今日信号的全库源，两页都加载）已经缓存了
   * `/api/snapshot` 的全量快照（实测 2203/2207）⇒ 直接**复用同一份**，不新增请求、不另建管道。 */
  try {
    if (typeof SignalsData !== "undefined" && SignalsData && typeof SignalsData.mergedMap === "function") {
      const cov = typeof SignalsData.coverage === "function" ? SignalsData.coverage() : null;
      if (cov && cov.n > 0) st = Object.assign({}, st, { map: SignalsData.mergedMap(st.map || {}) });
    }
  } catch (e) { }
  const P = o.PRESETS || o.presets || (typeof PRESETS !== "undefined" ? PRESETS : {});
  const escFn = typeof o.esc === "function" ? o.esc : chainEsc0;
  let live = o.live;
  if (live == null) {
    try {
      if (typeof Signals !== "undefined" && Signals && typeof Signals.snapHasNewQuote === "function" &&
        typeof DAILY_BARS !== "undefined" && DAILY_BARS) {
        const q = {};
        Object.keys((st && st.map) || {}).forEach(function (c) {
          const x = st.map[c];
          if (x && x.f2 > 0) q[c] = { price: x.f2 };
        });
        live = !!Signals.snapHasNewQuote(DAILY_BARS, q);
      }
    } catch (e) { live = false; }
  }
  return {
    PRESETS: P, state: st, esc: escFn, mobile: o.mobile === true,
    bars: o.bars || null,
    presetKey: o.presetKey || chainPresetKey(),
    barsMeta: o.barsMeta || (typeof BARS_META !== "undefined" ? BARS_META : null),
    onSwitch: typeof o.onSwitch === "function" ? o.onSwitch : null,
    onOpenStock: typeof o.onOpenStock === "function" ? o.onOpenStock : null,
    live: live === true
  };
}

/** 当前链 key（桌面 state.preset；手机从同一份 LS 读） */
function chainPresetKey() {
  try { if (typeof state !== "undefined" && state && state.preset) return state.preset; } catch (e) { }
  try {
    if (typeof LS !== "undefined" && LS && LS.getItem) { const p = LS.getItem("dsh_preset"); if (p) return p; }
  } catch (e) { }
  return "";
}

/** 数据时点条：日线末日 / 行情刷新 / 覆盖 / 基准 */
function chainMetaLine(rep, d) {
  const bm = d.barsMeta || null;
  const parts = [];
  if (bm && bm.last) {
    const t = bm.gen ? String(bm.gen).slice(11, 16) : "";
    parts.push("日线 " + bm.last + (t ? " " + t : "") + "（" + (bm.n || "?") + " 根）");
  } else {
    parts.push("日线未加载");
  }
  let hhmm = "";
  try {
    const q = (d.state && d.state.lastOk) ? new Date(d.state.lastOk) : null;
    if (q) hhmm = ("0" + q.getHours()).slice(-2) + ":" + ("0" + q.getMinutes()).slice(-2);
  } catch (e) { }
  if (hhmm) parts.push("行情刷新 " + hhmm);
  parts.push("覆盖 日线 " + rep.pool.barsN + "/" + rep.pool.n + " · 资金 " + rep.pool.flowN + "/" + rep.pool.n);
  const b = rep.bench;
  const bstr = b.d5 == null ? "基准 —"
    : "基准（池内等权）5日 " + chainPct(b.d5) + " · 20日 " + chainPct(b.d20) + " · 5日红盘 " + chainRatio(b.up5);
  return '<div class="secmeta">数据时点：' + d.esc(parts.join(" · ")) + "　|　" + d.esc(bstr) + "</div>";
}

/** 4 张象限卡（含较昨与"跑赢基准"条数） */
function chainCards(rep, d) {
  const Q = [
    { key: "强势", def: "5日/20日双正", cls: "up" },
    { key: "启动", def: "5日转正、20日仍负", cls: "up" },
    { key: "退潮", def: "20日正、5日转负", cls: "down" },
    { key: "弱势", def: "双负", cls: "down" }
  ];
  const listOf = function (q) {
    return rep.rows.filter(function (r) { return r.quad === q; });
  };
  const countOf = function (q) { return listOf(q).length; };
  const yCountOf = function (q) { return rep.yRows.filter(function (r) { return r.quad === q; }).length; };
  const beatOf = function (q) {
    return listOf(q).filter(function (r) { return r.excess5 != null && r.excess5 > 0; }).length;
  };
  const namesOf = function (q) {
    const a = listOf(q).sort(function (x, y) {
      return (y.d5 == null ? -1e9 : y.d5) - (x.d5 == null ? -1e9 : x.d5);
    }).slice(0, 3).map(function (r) { return chainShort(r.label); });
    return a.length ? a.join("、") : "—";
  };
  let h = '<div class="possum">';
  Q.forEach(function (x) {
    const n = countOf(x.key);
    const dn = (rep.yRows.length === rep.rows.length) ? (n - yCountOf(x.key)) : null;
    const delta = dn == null ? "" : (dn === 0 ? "较昨 持平" : "较昨 " + (dn > 0 ? "+" : "") + dn);
    const beat = rep.bench.d5 == null ? "" : "跑赢基准 " + beatOf(x.key) + " 条";
    h += '<div class="poscard"><div class="k">' + x.key + "（" + x.def + '）</div><div class="v ' + x.cls + '">' +
      n + ' 条</div><div class="code">' + d.esc([delta, beat].filter(Boolean).join(" · ")) + "</div>" +
      '<div class="code">' + d.esc(namesOf(x.key)) + "</div></div>";
  });
  h += "</div>";
  if (rep.yRows.length !== rep.rows.length) {
    h += '<div class="fnote">⚠ 昨日口径不完整（有链缺昨日序列）⇒ 「较昨」只对能算的链显示 —，不是 0。</div>';
  }
  return h;
}

function chainTabsHtml() {
  const t = function (k, label, hint) {
    return '<button class="secTab' + (CHAIN_UI.tab === k ? " active" : "") + '" role="tab" aria-selected="' +
      (CHAIN_UI.tab === k ? "true" : "false") + '" data-act="chainPanelAct" data-arg="[&quot;tab&quot;,&quot;' + k +
      '&quot;]" title="' + hint + '">' + label + "</button>";
  };
  return '<div class="sectabs" role="tablist">' +
    t("board", "📊 轮动榜", "各条产业链的 5/20/60 日强弱、相对基准、资金与轮动方向") +
    t("detail", "🔍 链内拆解", "任意一条链的环节强弱 + 个股贡献（前 8 / 后 5）") + "</div>";
}

function chainSortOf(r, key) {
  if (key === "d20") return r.d20;
  if (key === "d60") return r.d60;
  if (key === "today") return r.live1 != null ? r.live1 : r.d1;
  if (key === "flow") return r.flow;
  if (key === "up5") return r.up5;
  return r.d5;
}

function chainView(rep) {
  let rows = rep.rows.slice();
  if (CHAIN_UI.filter === "strong") rows = rows.filter(function (r) { return r.quad === "强势"; });
  else if (CHAIN_UI.filter === "start") rows = rows.filter(function (r) { return r.quad === "启动"; });
  else if (CHAIN_UI.filter === "fade") rows = rows.filter(function (r) { return r.quad === "退潮"; });
  else if (CHAIN_UI.filter === "weak") rows = rows.filter(function (r) { return r.quad === "弱势"; });
  else if (CHAIN_UI.filter === "beat") rows = rows.filter(function (r) { return r.excess5 != null && r.excess5 > 0; });
  else if (CHAIN_UI.filter === "div") rows = rows.filter(function (r) { return r.divergence != null; });
  const key = CHAIN_UI.sort;
  if (key === "name") {
    rows.sort(function (a, b) { return String(a.label).localeCompare(String(b.label), "zh"); });
  } else {
    rows.sort(function (a, b) {
      const x = chainSortOf(a, key), y = chainSortOf(b, key);
      if (x == null && y == null) return 0;
      return (y == null ? -1e9 : y) - (x == null ? -1e9 : x);
    });
  }
  return rows;
}

function chainToolbar(rep) {
  const opt = function (v, cur, label) {
    return '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + label + "</option>";
  };
  const rows = chainView(rep);
  const miss = rep.rows.filter(function (r) { return r.rankDelta == null; }).length;
  return '<div class="secfilter">' +
    '<select class="secsel" data-act="chainPanelAct" data-arg="[&quot;sort&quot;,&quot;@value&quot;]" title="排序（降序；「名称」升序）">' +
    opt("d5", CHAIN_UI.sort, "按 5 日") + opt("d20", CHAIN_UI.sort, "按 20 日") + opt("d60", CHAIN_UI.sort, "按 60 日") +
    opt("today", CHAIN_UI.sort, "按今日") + opt("flow", CHAIN_UI.sort, "按主力净流入") + opt("up5", CHAIN_UI.sort, "按 5 日红盘") +
    opt("name", CHAIN_UI.sort, "按名称") + "</select>" +
    '<select class="secsel" data-act="chainPanelAct" data-arg="[&quot;filter&quot;,&quot;@value&quot;]" title="只看某一类">' +
    opt("all", CHAIN_UI.filter, "全部") + opt("strong", CHAIN_UI.filter, "强势") + opt("start", CHAIN_UI.filter, "启动") +
    opt("fade", CHAIN_UI.filter, "退潮") + opt("weak", CHAIN_UI.filter, "弱势") +
    opt("beat", CHAIN_UI.filter, "跑赢基准") + opt("div", CHAIN_UI.filter, "资金背离") + "</select>" +
    '<button class="secbtn" data-act="chainPanelAct" data-arg="[&quot;csv&quot;]" title="导出当前排序/筛选下的全部行">⬇ CSV</button>' +
    '<span class="secmore">共 <b>' + rep.rows.length + "</b> 条 · 显示 <b>" + rows.length + "</b>" +
    (miss ? " · " + miss + " 条缺昨日序列 ⇒ 「较昨」为 —" : "") + "</span></div>";
}

function chainMainTable(rep, d) {
  const rows = chainView(rep);
  const mobile = d.mobile;
  const bd = rep.bench.d5 == null ? "" : "；基准 " + chainPct(rep.bench.d5);
  let h = '<table class="' + (mobile ? "mtbl" : "postbl fitbl") + ' chainmain"><thead><tr>' +
    "<th>产业链</th>" +
    (mobile ? "" : '<th title="链内唯一标的数（悬停看有效日线 / 资金覆盖）">只数</th>') +
    '<th title="链内成分股等权 5 日涨幅">5日</th>' +
    '<th title="5 日涨幅 − 全池唯一标的等权 5 日' + bd + '">超额</th>' +
    "<th>20日</th>" + (mobile ? "" : "<th>60日</th>") +
    (mobile ? "" : '<th title="实时涨跌幅（快照）；无行情时回退日线末两根">今日</th>') +
    (mobile ? "" : '<th title="链内 5 日上涨家数占比；链内分化见拆解页">5日红盘</th>') +
    '<th title="主力净流入合计（亿）；≈ 覆盖不足；⚠ 价涨资金流出">主力</th>' +
    (mobile ? '<th title="象限 + 较昨排名变化">象限/较昨</th>' : "<th>象限</th>") +
    (mobile ? "" : '<th title="与上一交易日同口径的排名变化 + 象限迁移">较昨</th>') + "</tr></thead><tbody>";
  if (!rows.length) {
    h += '<tr><td colspan="' + (mobile ? 6 : 11) + '" class="flat">0 条符合当前筛选（换回「全部」或改排序即可）</td></tr>';
  }  rows.forEach(function (r) {
    const cur = r.key === d.presetKey;
    const todayV = r.live1 != null ? r.live1 : r.d1;
    const coverTip = "链内 " + r.n + " 只 · 有效日线 " + r.nBars + " · 有资金流 " + r.flowN +
      (r.nBars < r.n ? "（" + (r.n - r.nBars) + " 只无可用日线）" : "");
    const flowText = r.flow == null ? "—"
      : (r.divergence === "分发" ? "⚠" : "") + (r.flowN && r.flowN < r.n * 0.8 ? "≈" : "") + chainYi(r.flow);
    const flowTip = r.flow == null ? "本轮没有主力资金数据（不是 0）"
      : "主力净流入合计 " + chainYi(r.flow) + " · 覆盖 " + r.flowN + "/" + r.n + " 只" +
      (r.divergence === "分发" ? "\\n⚠ 5 日上涨但主力净流出（派发嫌疑；描述性标记，未回测）" : "");
    const rd = r.rankDelta;
    const dTxt = rd == null ? "—" : (rd > 0 ? "↑" + rd : (rd < 0 ? "↓" + (-rd) : "—"));
    const mv = r.quadMoved ? '<span class="dbadge ' + (r.quad === "强势" || r.quad === "启动" ? "drev" : "dweak") +
      '" title="较昨日象限：' + d.esc(r.quadPrev || "—") + " → " + d.esc(r.quad) + '">→' + d.esc(r.quad) + "</span>" : "";
    const rowTip = "点击看「" + chainShort(r.label) + "」的链内拆解 · " +
      "5日 " + chainPct(r.d5) + "（超额 " + chainPp(r.excess5) + "）· 20日 " + chainPct(r.d20) +
      (r.y5 == null ? " · 昨日序列不足" : " · 昨日 5日 " + chainPct(r.y5) + "（排名 " + (r.rank - (rd || 0)) + "）");
    let tds = "<td><b>" + d.esc(r.label) + "</b>" + (cur ? ' <span class="code">当前</span>' : "") + "</td>" +
      (mobile ? "" : '<td title="' + d.esc(coverTip) + '">' + r.n + "</td>") +
      '<td class="' + chainCls(r.d5) + '"><b>' + chainPct(r.d5) + "</b></td>" +
      '<td class="xspct ' + chainCls(r.excess5) + '" title="' + d.esc("相对全池等权 5 日" + bd) + '">' + chainPp(r.excess5) + "</td>" +
      '<td class="' + chainCls(r.d20) + '">' + chainPct(r.d20) + "</td>" +
      (mobile ? "" : '<td class="' + chainCls(r.d60) + '">' + chainPct(r.d60) + "</td>") +
      (mobile ? "" : '<td class="' + chainCls(todayV) + '" title="' + d.esc(r.live1 != null ? "实时涨跌幅（快照）" : "无行情 ⇒ 日线末两根") + '">' + chainPct(todayV) + "</td>") +
      (mobile ? "" : '<td class="flat">' + chainRatio(r.up5) + "</td>") +
      '<td class="' + chainCls(r.flow) + '" title="' + d.esc(flowTip) + '">' + flowText + "</td>" +
      (mobile
        ? '<td class="' + r.quadCls + '">' + r.quad + ' <span class="' + (rd == null ? "flat" : (rd > 0 ? "up" : (rd < 0 ? "down" : "flat"))) + '">' + dTxt + "</span></td>"
        : '<td class="' + r.quadCls + '">' + r.quad + "</td>" +
          '<td class="' + (rd == null ? "flat" : (rd > 0 ? "up" : (rd < 0 ? "down" : "flat"))) + '">' + dTxt + mv + "</td>");
    h += '<tr class="secrow' + (cur ? " curchain" : "") + '" data-act="chainPanelAct" data-arg="[&quot;detail&quot;,&quot;' +
      d.esc(r.key) + '&quot;]" title="' + d.esc(rowTip) + '">' + tds + "</tr>";
  });
  h += "</tbody></table>";
  return h;
}

function chainDetailKpis(row, rep) {
  const card = function (k, v, cls, sub) {
    return '<div class="poscard"><div class="k">' + k + '</div><div class="v ' + (cls || "") + '">' + v + "</div>" +
      (sub ? '<div class="code">' + sub + "</div>" : "") + "</div>";
  };
  return '<div class="possum chainkpi">' +
    card("5 日（等权）", chainPct(row.d5), chainCls(row.d5),
      "市值加权 " + (row.cw5 == null ? "—（市值覆盖不足）" : chainPct(row.cw5)) + (row.y5 == null ? "" : " · 昨 " + chainPct(row.y5))) +
    card("超额（对全池 5 日）", chainPp(row.excess5), chainCls(row.excess5),
      "基准 " + chainPct(rep.bench.d5)) +
    card("20 日", chainPct(row.d20), chainCls(row.d20), row.y20 == null ? "" : "昨 " + chainPct(row.y20)) +
    card("60 日", chainPct(row.d60), chainCls(row.d60), "本地日线 " + row.nBars + "/" + row.n + " 只") +
    card("主力净流入", chainYi(row.flow), chainCls(row.flow), "覆盖 " + row.flowN + "/" + row.n + " 只") +
    card("红盘 / 分化", chainRatio(row.up5), "flat",
      "5日上涨 " + chainRatio(row.up5) + " · 20日 " + chainRatio(row.up20) + " · 分化 " + (row.disp == null ? "—" : row.disp.toFixed(1) + "pp")) +
    "</div>";
}

function chainDetailStocks(row, d) {
  const rows = function (list, title, hint) {
    let h = '<div class="aasec">' + title + '<span class="aahint">' + hint + "</span></div>";
    if (!list || !list.length) return h + '<div class="' + (d.mobile ? "empty" : "fempty") + '">（无）</div>';
    h += '<table class="' + (d.mobile ? "mtbl" : "postbl fitbl") + '"><thead><tr><th>名称</th>' +
      (d.mobile ? "" : "<th>代码</th>") + "<th>5日</th>" +
      (d.mobile ? "" : "<th>今日</th>") + "<th>主力</th></tr></thead><tbody>";
    list.forEach(function (x) {
      const q = (d.state.map || {})[x.code] || {};
      const todayV = q.f3 != null ? q.f3 : x.d1;
      const flowV = q.f62 != null ? q.f62 / 1e8 : x.flow;
      h += '<tr class="secrow" data-act="chainPanelAct" data-arg="[&quot;stock&quot;,&quot;' + d.esc(x.code) +
        '&quot;]" title="点击看该股资金流曲线"><td>' + d.esc(x.name || x.code) + "</td>" +
        (d.mobile ? "" : '<td class="code">' + d.esc(x.code) + "</td>") +
        '<td class="' + chainCls(x.r5) + '">' + chainPct(x.r5) + "</td>" +
        (d.mobile ? "" : '<td class="' + chainCls(todayV) + '">' + chainPct(todayV) + "</td>") +
        '<td class="' + chainCls(flowV) + '">' + chainYi(flowV) + "</td></tr>";
    });
    return h + "</tbody></table>";
  };
  return rows(row.top, "领涨前 8（按 5 日）", "点行看个股资金流曲线") +
    rows(row.bottom, "拖累后 5（按 5 日）", "同一批成分股里 5 日最弱的");
}

function chainDetail(rep, d) {
  const key = CHAIN_UI.detail || d.presetKey || (rep.rows[0] && rep.rows[0].key) || "";
  const row = rep.rows.filter(function (r) { return r.key === key; })[0] || rep.rows[0];
  if (!row) return '<div class="fempty">无产业链数据</div>';
  const opts = function (v, cur, label) {
    return '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + label + "</option>";
  };
  let h = '<div class="secfilter">' +
    '<select class="secsel" data-act="chainPanelAct" data-arg="[&quot;detail&quot;,&quot;@value&quot;]" title="选择要拆解的产业链">';
  rep.rows.forEach(function (r) { h += opts(r.key, key, chainShort(r.label) + "（" + r.n + " 只）"); });
  h += "</select>" +
    '<button class="secbtn" data-act="chainPanelAct" data-arg="[&quot;switch&quot;,&quot;' + d.esc(row.key) +
    '&quot;]" title="把看板切到这条产业链（关闭面板）">↗ 切到该链看板</button>' +
    '<span class="secmore">当前：<b>' + d.esc(chainShort(row.label)) + "</b> · 象限 " + row.quad +
    (row.quadMoved ? "（较昨 " + d.esc(row.quadPrev || "—") + " → " + row.quad + "）" : "") + "</span></div>";
  h += chainDetailKpis(row, rep);
  const segs = segRowsOf(row.key, { presets: d.PRESETS, state: d.state, seriesOf: rep.series.today })
    .sort(function (a, b) { return (b.d5 == null ? -1e9 : b.d5) - (a.d5 == null ? -1e9 : a.d5); });
  h += '<div class="aasec">链内环节强弱<span class="aahint">共 ' + segs.length + " 个环节 · 按 5 日排序</span></div>";
  if (!segs.length) {
    h += '<div class="' + (d.mobile ? "empty" : "fempty") + '">该链没有环节标注</div>';
  } else {
    h += '<table class="' + (d.mobile ? "mtbl" : "postbl fitbl") + '"><thead><tr><th>环节</th><th>只数</th><th>5日</th>' +
      (d.mobile ? "" : "<th>20日</th>") + "<th>主力</th>" + (d.mobile ? "" : "<th>5日红盘</th>") + "</tr></thead><tbody>";
    segs.forEach(function (s) {
      h += "<tr><td>" + d.esc(s.seg) + "</td><td>" + s.n + '</td><td class="' + chainCls(s.d5) + '"><b>' + chainPct(s.d5) + "</b></td>" +
        (d.mobile ? "" : '<td class="' + chainCls(s.d20) + '">' + chainPct(s.d20) + "</td>") +
        '<td class="' + chainCls(s.flow) + '">' + chainYi(s.flow) + "</td>" +
        (d.mobile ? "" : '<td class="flat">' + chainRatio(s.up5) + "</td>") + "</tr>";
    });
    h += "</tbody></table>";
  }
  h += chainDetailStocks(row, d);
  return h;
}

function chainNote(rep, d) {
  const b = rep.bench;
  const start = rep.rows.filter(function (r) { return r.quad === "启动"; });
  const startBeat = start.filter(function (r) { return r.excess5 != null && r.excess5 > 0; }).length;
  const bd = b.d5 == null ? "" : "（今日基准 <b>" + chainPct(b.d5) + "</b>）";
  const dynamic = b.d5 == null ? "" :
    "今天「启动」<b>" + start.length + "</b> 条里只有 <b>" + startBeat + "</b> 条跑赢全池" + bd +
    " —— 普涨日绝对阈值会虚高，<b>先看「超额」再看见象限</b>。";
  return '<div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:10px;">' +
    "· <b>口径</b>：涨幅=链内成分股<b>等权</b>（同代码只算一次）；<b>超额</b>=链 5 日 − 全池唯一标的等权 5 日；" +
    "5/20/60 日来自<b>本地日线</b>" + (d.barsMeta && d.barsMeta.last ? "（末日 " + d.esc(d.barsMeta.last) + "）" : "") +
    "，若行情已进入新的一天，会把<b>实时价补成当日一根</b>；「今日/主力」来自实时快照。<br>" +
    "· <b>象限</b>=5 日/20 日符号的<b>绝对</b>判据（强势=双正 / 启动=5日转正 / 退潮=5日转负 / 弱势=双负）。" + dynamic + "<br>" +
    "· <b>较昨</b>=与上一交易日同口径的<b>排名差</b>（↑ 上升 / ↓ 下降）+ 象限迁移；昨日序列不足 22 根的链显示 —。<br>" +
    "· <b>⚠ 派发</b>=5 日上涨但主力净流出（另有反向「承接」）；<b>≈</b>=资金覆盖不足 80%。这些是<b>描述性标记</b>，" +
    "未经回测，<b>不参与排序、信号与预警</b>。<br>" +
    "· <b>操作</b>：点任一行看该链的<b>链内拆解</b>（哪个环节/哪只票在涨），拆解页可「切到该链看板」；" +
    "同一批链的<b>板块口径</b>见「🌐 资金纵深」的「链 → 板块」，筹码口径见「🧱 筹码」。</div>";
}

function chainBodyHtml(rep, d) {
  let h = chainMetaLine(rep, d);
  h += chainCards(rep, d);
  h += chainTabsHtml();
  h += '<div class="secgrp" data-grp="board"' + (CHAIN_UI.tab === "board" ? "" : " hidden") + ">" +
    chainToolbar(rep) + chainMainTable(rep, d) + "</div>";
  h += '<div class="secgrp" data-grp="detail"' + (CHAIN_UI.tab === "detail" ? "" : " hidden") + ">" +
    chainDetail(rep, d) + "</div>";
  h += chainNote(rep, d);
  return h;
}

/* ==================== ③ 交互 / 导出 / 入口 ==================== */

function chainBuild(deps) {
  const d = chainDeps(deps);
  const rep = chainReport({ presets: d.PRESETS, state: d.state, live: d.live, bars: d.bars });
  return { html: chainBodyHtml(rep, d), rep: rep, deps: d };
}

function chainRenderLast() {
  if (!CHAIN_LAST) return;
  const b = chainBuild(CHAIN_LAST.deps);
  CHAIN_LAST.rep = b.rep;
  CHAIN_LAST.el.innerHTML = b.html;
}

function chainCsvOf(rep) {
  const rows = chainView(rep);
  const head = ["产业链", "只数", "5日%", "超额pp", "20日%", "60日%", "今日%", "5日红盘%", "主力净流入亿", "资金覆盖", "象限", "较昨排名差", "象限迁移"];
  const q = function (v) {
    const s = String(v == null ? "" : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = rows.map(function (r) {
    const todayV = r.live1 != null ? r.live1 : r.d1;
    return [chainShort(r.label), r.n, r.d5 == null ? "" : r.d5.toFixed(2), r.excess5 == null ? "" : r.excess5.toFixed(2),
      r.d20 == null ? "" : r.d20.toFixed(2), r.d60 == null ? "" : r.d60.toFixed(2),
      todayV == null ? "" : todayV.toFixed(2), r.up5 == null ? "" : r.up5.toFixed(0),
      r.flow == null ? "" : r.flow.toFixed(2), r.flowN + "/" + r.n, r.quad,
      r.rankDelta == null ? "" : r.rankDelta,
      r.quadMoved ? (r.quadPrev + "→" + r.quad) : ""].map(q).join(",");
  });
  return [head.join(",")].concat(lines).join("\r\n");
}

function chainExportCsv() {
  if (!CHAIN_LAST || !CHAIN_LAST.rep) return;
  const bm = CHAIN_LAST.deps.barsMeta;
  const day = (bm && bm.last) ? String(bm.last).replace(/-/g, "") : "export";
  const blob = new Blob(["\ufeff" + chainCsvOf(CHAIN_LAST.rep)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "链级轮动_" + day + ".csv";
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (e) { } a.remove(); }, 0);
}

function chainPanelAct(kind, val) {
  switch (String(kind || "")) {
    case "tab": CHAIN_UI.tab = (val === "detail") ? "detail" : "board"; break;
    case "sort": CHAIN_UI.sort = String(val || "d5"); break;
    case "filter": CHAIN_UI.filter = String(val || "all"); break;
    case "detail": CHAIN_UI.detail = String(val || ""); CHAIN_UI.tab = "detail"; break;
    case "switch":
      if (CHAIN_LAST && CHAIN_LAST.deps && CHAIN_LAST.deps.onSwitch) CHAIN_LAST.deps.onSwitch(String(val || ""));
      return;
    case "stock":
      if (CHAIN_LAST && CHAIN_LAST.deps && CHAIN_LAST.deps.onOpenStock) CHAIN_LAST.deps.onOpenStock(String(val || ""));
      return;
    case "csv": chainExportCsv(); return;
    case "reload": chainRenderLast(); return;
    default: return;
  }
  chainRenderLast();
}

/** 每次**打开**面板时回到「轮动榜」并让拆解页默认当前看板链；排序/筛选保留（用户偏好）。
 *  ⚠ 只给「打开」用：面板头部的「↻ 重算」走 `renderChainModal`，不该把 tab 跳走。 */
function chainResetView() {
  CHAIN_UI.detail = "";
  CHAIN_UI.tab = "board";
}

/** 工具栏入口（页面按钮直接调它；旧的 `@open` 两段式不再用于链级轮动） */
function openChainPanel() {
  chainResetView();
  if (typeof openModal === "function") openModal("chainMask");
  renderChainModal();
}

/** 桌面入口（保持全局同名：`↻ 重算` 与页面接线都走它） */
function renderChainModal() {
  const box = document.getElementById("chainBody");
  if (!box) return;
  ChainPanel.render(box, {
    mobile: false,
    PRESETS: (typeof PRESETS !== "undefined" ? PRESETS : {}),
    state: (typeof state !== "undefined" ? state : { map: {} }),
    esc: (typeof esc === "function" ? esc : chainEsc0),
    presetKey: chainPresetKey(),
    barsMeta: (typeof BARS_META !== "undefined" ? BARS_META : null),
    onSwitch: function (k) {
      try {
        if (typeof closeModal === "function") closeModal();
        if (typeof setPreset === "function") setPreset(k);
      } catch (e) { }
    },
    onOpenStock: function (c) {
      try {
        if (typeof closeModal === "function") closeModal();
        if (typeof openChart === "function") openChart(c);
      } catch (e) { }
    }
  });
  /* 首开时全库快照可能还没到（信号条通常已经触发过一次）⇒ 到了再重渲一次，别让 34 条链停在 — */
  try {
    if (typeof SignalsData !== "undefined" && SignalsData && typeof SignalsData.ensureFull === "function") {
      const cov = typeof SignalsData.coverage === "function" ? SignalsData.coverage() : null;
      if (!cov || cov.n === 0) SignalsData.ensureFull(function () { chainRenderLast(); });
    }
  } catch (e) { }
}

const ChainPanel = {
  html: function (deps) { return chainBuild(deps).html; },
  render: function (el, deps) {
    if (!el) return null;
    const b = chainBuild(deps);
    CHAIN_LAST = { el: el, deps: b.deps, rep: b.rep };
    el.innerHTML = b.html;
    return b.rep;
  },
  report: chainReport,
  rows: chainRows,
  segs: segRowsOf,
  bench: chainBench,
  csvOf: chainCsvOf,
  act: chainPanelAct,
  resetView: chainResetView,
  _rerender: chainRenderLast,
  _state: CHAIN_UI
};
if (typeof window !== "undefined") {
  window.ChainPanel = ChainPanel;
  window.chainPanelAct = chainPanelAct;
  window.renderChainModal = renderChainModal;
}
if (typeof module !== "undefined" && module.exports) module.exports = ChainPanel;
