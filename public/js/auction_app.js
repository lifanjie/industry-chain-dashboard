/* =============================================================================
 * auction_app.js — 竞价选股页（★ 2026-11-18 v5：买卖信号增强）
 *
 * 数据源：PICKS.leftside.pool（grade/pos/volRatio/amountYi/limitHint/stopPrice）· DAILY_BARS（MA/r20）· snapshot（prevClose/high/low/turnover）。
 * 列：评级/获利盘/量比/额/预挂止损；信号 = 综合竞价+基本面+均线位置；打板提示见 auction_daban.js。
 * ==========================================================================*/
"use strict";

/* ---------- 状态 ---------- */
var AW_KEY = "dsh_auction_watch";
var awCodes = [], awNames = {}, awChains = {};
var aucData = null, h1h2Data = null, marketMap = {};
var poolMap = {}, barsMap = {};
var lsTurnsSet = {}, lsRightSet = {}; /* ★ P1：leftside turns / rightSide 代码集 */
var aucFilterKey = "all", aucSearchQ = "";
var aucSortKey = "gapPct", aucSortAsc = false;
/* ★ 2026-11-28：关注池硬上限 100 —— 实测从自选一次导入 2060 只会把 /api/ulist 打爆（1000/1500 只 502、2060 只 431、500 只 10.3s）⇒ 竞价页定位为焦点池；aucErr/_lastAucTs 用于如实展示产物时间。 */
var AUC_MAX = 100, aucErr = null, _lastAucTs = 0;

/* ---------- LS ---------- */
function lsGet(k) { try { return LS.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { LS.setItem(k, v); } catch (e) {} }

/* ---------- syncPush ---------- */
var _syncTimer = null, _syncSig = "";
function syncPushAW() {
  if (_syncTimer) clearTimeout(_syncTimer);
  _syncTimer = setTimeout(function () {
    _syncTimer = null;
    try {
      var sig = JSON.stringify(awCodes);
      if (sig === _syncSig) return; _syncSig = sig;
      fetch("/api/sync", { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: { auctionWatch: awCodes.slice() } })
      }).catch(function () {});
    } catch (e) {}
  }, 600);
}

/* ---------- 代码规范化 ---------- */
function normCode(raw) {
  var c = String(raw || "").trim().replace(/[^0-9a-zA-Z]/g, "");
  c = c.replace(/^(sh|sz|bj)/i, "");
  while (c.length < 6) c = "0" + c;
  return c.length === 6 ? c : "";
}

/* ---------- 数据源加载 ---------- */
function loadPoolData() {
  /* 从 DAILY_BARS 构建 barsMap（预计算 MA/r20）—— 同步可用 */
  try {
    var DB = typeof DAILY_BARS !== "undefined" ? DAILY_BARS : null;
    if (DB) Object.keys(DB).forEach(function (code) {
      var b = DB[code];
      if (!b || !b.c || b.c.length < 5) return;
      var n = b.c.length, c = b.c;
      var ma5 = n >= 5 ? avg(c, n - 5, n) : null;
      var ma10 = n >= 10 ? avg(c, n - 10, n) : null;
      var ma20 = n >= 20 ? avg(c, n - 20, n) : null;
      var ma60 = n >= 60 ? avg(c, n - 60, n) : null;
      var r20 = n >= 21 ? ((c[n - 1] / c[n - 21] - 1) * 100) : null;
      var lastVol = b.v ? b.v[n - 1] : null;
      var avgVol20 = (b.v && n >= 20) ? avg(b.v, n - 20, n) : null;
      var vr = (lastVol && avgVol20 && avgVol20 > 0) ? lastVol / avgVol20 : null;
      barsMap[code] = { ma5: ma5, ma10: ma10, ma20: ma20, ma60: ma60, r20: r20, vr: vr, lastClose: c[n - 1], n: n };
    });
  } catch (e) {}
  /* 从 leftside_watch.json 加载全量池 + turns + rightSide（异步 fetch） */
  fetch("/leftside_watch.json", { credentials: "same-origin" }).then(function (r) {
    return r.ok ? r.json() : null;
  }).then(function (j) {
    if (j && Array.isArray(j.pool)) {
      j.pool.forEach(function (r) { if (r.code) poolMap[r.code] = r; });
    }
    /* ★ P1：缓存 turns / rightSide 代码集，供 renderTable 交叉标记 */
    lsTurnsSet = {}; lsRightSet = {};
    if (j && Array.isArray(j.turns)) j.turns.forEach(function (r) { if (r.code) lsTurnsSet[r.code] = true; });
    if (j && Array.isArray(j.rightSide)) j.rightSide.forEach(function (r) { if (r.code) lsRightSet[r.code] = true; });
    renderTable(); renderKPIs(); renderChips();
  }).catch(function () {});
}
function avg(arr, from, to) { var s = 0; for (var i = from; i < to; i++) s += arr[i]; return s / (to - from); }

/* ---------- 关注池 CRUD ---------- */
function loadAW() {
  try { var v = lsGet(AW_KEY); if (v) awCodes = JSON.parse(v); } catch (e) { awCodes = []; }
  if (!Array.isArray(awCodes)) awCodes = [];
  try {
    if (typeof PRESETS !== "undefined") Object.keys(PRESETS).forEach(function (k) {
      (PRESETS[k].stocks || []).forEach(function (s) {
        awNames[s.code] = s.name;
        if (!awChains[s.code]) awChains[s.code] = k;
      });
    });
  } catch (e) {}
}
function saveAW() { lsSet(AW_KEY, JSON.stringify(awCodes)); syncPushAW(); renderChips(); renderCount(); }
/** 轻量提示条（`.auc-toast` 已在 auction.css）：用于「关注池已满」「导入截断」这类**必须说出来**的事，
 *  不静默截断用户的操作。 */
function aucToast(msg) {
  try {
    var t = document.createElement("div"); t.className = "auc-toast"; t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 2600);
  } catch (e) {}
}
function aucAdd(code) {
  code = normCode(code); if (!code || awCodes.indexOf(code) >= 0) return;
  if (awCodes.length >= AUC_MAX) { aucToast("关注池已满 " + AUC_MAX + " 只（竞价页是焦点池，自选不受影响）"); return; }
  awCodes.push(code); saveAW(); renderAll();
}
function aucRemove(code) { var i = awCodes.indexOf(code); if (i >= 0) awCodes.splice(i, 1); saveAW(); renderAll(); }
function aucClearAll() { if (!awCodes.length) return; awCodes = []; saveAW(); renderAll(); }
function aucAddFromInput() {
  var inp = document.getElementById("aucInput"); if (!inp) return;
  var v = inp.value.trim(); if (!v) return;
  v.split(/[,，\s]+/).forEach(function (c) { aucAdd(c); });
  inp.value = ""; inp.focus();
}
function aucImportFromWatch() {
  fetch("/api/sync", { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || !j.data || !j.data.watch) return;
    /* ★ 2026-11-28：先去重成一份清单再按上限加入 —— 旧实现会把 36 条链里所有自选（实测 2060 只）全塞进来，
     *   随后 /api/ulist 直接 431/502。上限是硬约束，截断必须**说出来**（aucToast），不静默。 */
    var all = [], seen = {};
    Object.keys(j.data.watch).forEach(function (p) {
      var codes = j.data.watch[p]; if (!Array.isArray(codes)) return;
      codes.forEach(function (c) { var nc = normCode(c); if (nc && !seen[nc]) { seen[nc] = 1; all.push(nc); } });
    });
    var added = 0;
    all.forEach(function (nc) {
      if (awCodes.length >= AUC_MAX) return;
      if (awCodes.indexOf(nc) < 0) { awCodes.push(nc); added++; }
    });
    if (added > 0) { saveAW(); renderAll(); }
    if (all.length > added) aucToast("自选共 " + all.length + " 只 → 本次加入 " + added + " 只（上限 " + AUC_MAX + "，竞价页是焦点池）");
  }).catch(function () {});
}

/* ---------- 排序 ---------- */
var SORT_KEYS = {
  name: { label: "名称", fn: function (a, b) { return (getName(a) || "").localeCompare(getName(b) || ""); } },
  gapPct: { label: "跳空%", fn: function (a, b) { return numCmp(effGap(a), effGap(b)); } },
  chgPct: { label: "涨跌%", fn: function (a, b) { return numCmp(effChg(a), effChg(b)); } },
  price: { label: "现价", fn: function (a, b) { return numCmp(effPrice(a), effPrice(b)); } },
  mainFlow: { label: "主力", fn: function (a, b) { return numCmp(effFlow(a), effFlow(b)); } },
  amount: { label: "额(亿)", fn: function (a, b) { return numCmp(pk(a).amountYi, pk(b).amountYi); } },
  volRatio: { label: "量比", fn: function (a, b) { return numCmp(effVR(a), effVR(b)); } },
  auctionVolRatio: { label: "竞价量比", fn: function (a, b) { return numCmp(effAuctionVolRatio(a), effAuctionVolRatio(b)); } },
  cancelRate: { label: "撤单率", fn: function (a, b) { var f = function (c) { var s = (c && c.summary) || {}, t = (s.volCancel || 0) + (s.volNoCancel || 0); return t > 0 ? (s.volCancel || 0) / t : null; }; return numCmp(f(a), f(b)); } },
  distLimit: { label: "距涨停", fn: function (a, b) { var f = function (c) { var s = (c && c.summary) || {}, px = effPrice(c); return (s.upPx != null && px) ? (s.upPx - px) / px : null; }; return numCmp(f(a), f(b)); } },
  aucAmt: { label: "竞价额", fn: function (a, b) { var f = function (c) { var s = (c && c.summary) || {}, px = effPrice(c); return (s.volNoCancel != null && px) ? s.volNoCancel * 100 * px : null; }; return numCmp(f(a), f(b)); } },
  grade: { label: "评级", fn: function (a, b) { return gradeOrd(effGrade(a)) - gradeOrd(effGrade(b)); } },
  pos: { label: "获利盘", fn: function (a, b) { return numCmp(effPos(a), effPos(b)); } },
  signal: { label: "信号", fn: function () { return 0; } },
  /* ★ 新增分析字段排序 */
  ma5: { label: "MA5", fn: function (a, b) { return numCmp(effMA5(a), effMA5(b)); } },
  ma10: { label: "MA10", fn: function (a, b) { return numCmp(effMA10(a), effMA10(b)); } },
  ma20: { label: "MA20", fn: function (a, b) { return numCmp(effMA20(a), effMA20(b)); } },
  r20: { label: "r20%", fn: function (a, b) { return numCmp(effR20(a), effR20(b)); } },
  devMA60: { label: "距MA60", fn: function (a, b) { return numCmp(effDevMA60(a), effDevMA60(b)); } },
  turnover: { label: "换手%", fn: function (a, b) { return numCmp(effTurnover(a), effTurnover(b)); } },
  preclose: { label: "昨收", fn: function (a, b) { return numCmp(effPreclose(a), effPreclose(b)); } },
  openPx: { label: "开盘", fn: function (a, b) { return numCmp(effOpen(a), effOpen(b)); } },
  high: { label: "最高", fn: function (a, b) { return numCmp(effHigh(a), effHigh(b)); } },
  low: { label: "最低", fn: function (a, b) { return numCmp(effLow(a), effLow(b)); } },
  amplitude: { label: "振幅", fn: function (a, b) { return numCmp(effAmplitude(a), effAmplitude(b)); } }
};
function gradeOrd(g) { return g === "A" ? 0 : g === "B" ? 1 : g === "C" ? 2 : g === "D" ? 3 : 9; }
function sa(c) { return c.summary || {}; }
function getName(c) { return c.name || awNames[c.code] || ""; }
function numCmp(a, b) { return (a == null ? -9e18 : a) - (b == null ? -9e18 : b); }
function mk(c) { return marketMap[c.code] || {}; }
function pk(c) { return poolMap[c.code] || {}; }
function br(c) { return barsMap[c.code] || {}; }
/* 有效值 */
/* ★ 2026-11-28：跳空 = 09:25 撮合价 vs 昨收，**只在有竞价 summary 时存在**。
 *   旧实现无 summary 时回落当日涨跌幅 ⇒ 「跳空%」列显示的是涨跌、与「高开/低开」筛选（只看 s.gapPct）不一致，
 *   signalOf 还会据此打出「高开」标签。现在如实留空（—），不拿另一个口径冒充。 */
function effGap(c) { var s = sa(c); return s.gapPct != null ? s.gapPct : null; }
function effChg(c) { var m = mk(c); return m.chg != null ? m.chg : (sa(c).chgPct != null ? sa(c).chgPct : null); }
function effPrice(c) { var m = mk(c); return m.price != null ? m.price : (sa(c).openPx != null ? sa(c).openPx : null); }
function effFlow(c) { var m = mk(c); return m.mainFlow != null ? m.mainFlow / 1e8 : null; }
function effVR(c) { var p = pk(c); return p.volRatio != null ? p.volRatio : (br(c).vr != null ? br(c).vr : null); }
function effGrade(c) { return pk(c).grade || null; }
/* ★ 新增分析字段的有效值提取 */
function effMA5(c) { return br(c).ma5 != null ? br(c).ma5 : null; }
function effMA10(c) { return br(c).ma10 != null ? br(c).ma10 : null; }
function effMA20(c) { return br(c).ma20 != null ? br(c).ma20 : null; }
function effR20(c) { return br(c).r20 != null ? br(c).r20 : null; }
function effDevMA60(c) { var b = br(c), p = effPrice(c); return (b.ma60 != null && p != null && b.ma60 !== 0) ? ((p - b.ma60) / b.ma60 * 100) : null; }
function effTurnover(c) { var m = mk(c); return m.turnover != null ? m.turnover : null; }
function effAuctionVolRatio(c) { var s = sa(c); return s.auctionVolRatio != null ? s.auctionVolRatio : null; }
/* ★ 尾盘选股价格字段 */
function effPreclose(c) { var s = sa(c); return s.preclosePx != null ? s.preclosePx : (mk(c).prevClose != null ? mk(c).prevClose : null); }
function effOpen(c) { var s = sa(c); return s.openPx != null ? s.openPx : null; }
function effHigh(c) { var m = mk(c); return m.high != null ? m.high : null; }
function effLow(c) { var m = mk(c); return m.low != null ? m.low : null; }
function effAmplitude(c) { var h = effHigh(c), l = effLow(c), pc = effPreclose(c); return (h != null && l != null && pc != null && pc !== 0) ? ((h - l) / pc * 100) : null; }
function effPos(c) { var p = pk(c); return p.pos != null ? Math.round(p.pos) : null; }

function aucSetSort(key) {
  if (key === "signal" || key === "spark" || key === "limitStop" || key === "daban") return;
  if (aucSortKey === key) aucSortAsc = !aucSortAsc;
  else { aucSortKey = key; aucSortAsc = false; }
  renderTable();
}

/* ---------- 筛选 ---------- */
function aucSetFilter(f) {
  aucFilterKey = f || "all";
  var chips = document.querySelectorAll("#aucFilters .auc-chip");
  for (var i = 0; i < chips.length; i++) {
    var arg = (chips[i].getAttribute("data-arg") || "").replace(/[\[\]"]/g, "");
    var active = arg === aucFilterKey;
    var extraCls = active && arg === "buy" ? " buy-on" : active && arg === "sell" ? " sell-on" : active ? " on" : "";
    chips[i].className = "auc-chip" + extraCls;
  }
  renderTable();
}
function aucTtl() { return (typeof MarketClock !== "undefined" && MarketClock.ttlParam) ? MarketClock.ttlParam("auction", new Date()) : ""; }
function todayYmd() { var d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
function dabanX(c) { var s = c.summary || {}, p = pk(c), b = br(c), price = effPrice(c), cv = (s.volCancel || 0) + (s.volNoCancel || 0); return { noAuc: !!c._noAuc, isLimitUp: !!s.isLimitUp, isLimitDown: !!s.isLimitDown, gapPct: effGap(c), price: price, upPx: s.upPx, cancelRate: cv > 0 ? (s.volCancel || 0) / cv : null, avr: s.auctionVolRatio != null ? s.auctionVolRatio : null, vr: p.volRatio != null ? p.volRatio : (b.vr != null ? b.vr : null), prevAmtYi: p.amountYi != null ? p.amountYi : null, aucAmtYi: (s.volNoCancel != null && price) ? s.volNoCancel * 100 * price / 1e8 : null, trendTxt: (window.AuctionSpark && AuctionSpark.trendOf) ? AuctionSpark.trendOf(c.rows, c.summary).txt : "", r20: b.r20 != null ? b.r20 : null, devMA20: (price != null && b.ma20 > 0) ? (price / b.ma20 - 1) * 100 : null }; }
function passFilter(c) {
  var s = c.summary || {};
  if (aucFilterKey === "all") return true;
  if (aucFilterKey === "gapUp") return s.gapPct != null && s.gapPct > 0;
  if (aucFilterKey === "gapDown") return s.gapPct != null && s.gapPct < 0;
  if (aucFilterKey === "limitUp") return !!s.isLimitUp;
  if (aucFilterKey === "limitDown") return !!s.isLimitDown;
  if (aucFilterKey === "buy") return signalOf(c).dir === "buy";
  if (aucFilterKey === "sell") return signalOf(c).dir === "sell";
  if (aucFilterKey === "daban") return !!(window.AuctionDaban && AuctionDaban.pass(dabanX(c)));
  return true;
}
function passSearch(c) {
  if (!aucSearchQ) return true;
  var q = aucSearchQ.toLowerCase();
  return (c.code || "").indexOf(q) >= 0 || (getName(c) || "").toLowerCase().indexOf(q) >= 0;
}

/* ---------- 综合信号（v5 增强） ---------- */
function signalOf(c) {
  var s = c.summary || {}, m = mk(c), p = pk(c), b = br(c);
  var price = effPrice(c), gap = effGap(c), chg = effChg(c);
  var grade = p.grade, vr = effVR(c), pos = effPos(c);
  var ma20 = b.ma20, r20 = b.r20;
  var devMA20 = (price != null && ma20 != null && ma20 > 0) ? ((price / ma20 - 1) * 100) : null;
  var limitHint = p.limitHint, stopPrice = p.stopPrice;
  var isAB = grade === "A" || grade === "B";

  /* 硬规则（最高优先级） */
  if (s.isLimitUp) return { txt: "🔴 触涨停", cls: "sig-buy", dir: "buy", tip: "竞价触及涨停价 · 强势看涨 · 但追高风险大，开盘追高需谨慎" };
  if (s.isLimitDown) return { txt: "🟢 触跌停", cls: "sig-sell", dir: "sell", tip: "竞价触及跌停价 · 弱势看跌 · 恐慌抛售，企稳后或有低吸机会" };
  if (grade === "D") return { txt: "⛔ D级回避", cls: "sig-sell", dir: "sell", tip: "评级D · 质量最差档 · 不建议任何操作" };

  var parts = [];
  /* 竞价方向 */
  if (gap != null) {
    if (gap > 3) parts.push({ t: "大幅高开", c: "bull" });
    else if (gap > 1) parts.push({ t: "高开", c: "bull" });
    else if (gap < -3) parts.push({ t: "大幅低开", c: "bear" });
    else if (gap < -1) parts.push({ t: "低开", c: "bear" });
  } else if (chg != null) {
    if (chg > 5) parts.push({ t: "大涨", c: "bull" });
    else if (chg > 0) parts.push({ t: "上涨", c: "bull" });
    else if (chg < -5) parts.push({ t: "大跌", c: "bear" });
    else if (chg < 0) parts.push({ t: "下跌", c: "bear" });
  }
  /* 量能 */
  if (vr != null) {
    if (vr > 2) parts.push({ t: "显著放量", c: "bull" });
    else if (vr > 1.5) parts.push({ t: "放量", c: "" });
    else if (vr < 0.5) parts.push({ t: "显著缩量", c: "bear" });
    else if (vr < 0.7) parts.push({ t: "缩量", c: "" });
  }
  /* 均线位置 */
  if (devMA20 != null) {
    if (devMA20 > 15) parts.push({ t: "远离MA20", c: "bear" });
    else if (devMA20 < -10) parts.push({ t: "超跌MA20", c: "bull" });
  }
  /* 20日涨幅 */
  if (r20 != null) {
    if (r20 > 30) parts.push({ t: "20日+" + Math.round(r20) + "%追高", c: "bear" });
    else if (r20 < -15) parts.push({ t: "20日" + Math.round(r20) + "%超跌", c: "bull" });
  }
  /* 预挂价接近 */
  var nearLimit = limitHint && price && Math.abs(price - limitHint) / limitHint < 0.01;
  if (nearLimit) parts.push({ t: "🎯近预挂价", c: "" });

  if (!parts.length) return { txt: "⚪ 观望", cls: "", dir: "neutral", tip: "无显著信号 · 等待更明确的方向" };

  /* ★ 方向判定（bull=看涨 / bear=看跌，与价格方向脱钩） */
  var hasBull = parts.some(function (x) { return x.c === "bull"; });
  var hasBear = parts.some(function (x) { return x.c === "bear"; });
  var dir = "neutral", emoji = "📊", cls = "";

  /* 买入/看涨信号：低位+量能配合+质量达标 */
  var buyLow = (gap != null && gap < -1) || (devMA20 != null && devMA20 < -10) || (r20 != null && r20 < -15);
  var buyStrong = (gap != null && gap > 1) && (vr != null && vr > 1.5) && isAB && (r20 == null || r20 < 10);
  if (buyLow && isAB && !hasBear) { dir = "buy"; emoji = "🔴"; cls = "sig-buy"; }
  else if (buyStrong) { dir = "buy"; emoji = "🔴"; cls = "sig-buy"; }
  else if (nearLimit && isAB) { dir = "buy"; emoji = "🔴"; cls = "sig-buy"; }
  /* 回避/看跌信号 */
  else if ((gap != null && gap > 3) && (r20 != null && r20 > 30)) { dir = "sell"; emoji = "🟢"; cls = "sig-sell"; }
  else if ((devMA20 != null && devMA20 > 15) && (vr != null && vr > 2)) { dir = "sell"; emoji = "🟢"; cls = "sig-sell"; }
  else if (hasBear && !hasBull) { dir = "sell"; emoji = "🟢"; cls = "sig-sell"; }
  else if (hasBull && !hasBear) { emoji = "🔥"; cls = "up"; }

  /* 操作建议 */
  var advice = "";
  if (dir === "buy") {
    if (buyLow) advice = "低吸机会：关注开盘后企稳确认再介入";
    else if (buyStrong) advice = "强势启动：竞价放量高开，关注回踩不破均价线";
    else if (nearLimit) advice = "预挂价附近：可挂限价单等待成交";
  } else if (dir === "sell") {
    if (gap != null && gap > 3 && r20 != null && r20 > 30) advice = "高位追涨风险：短期涨幅过大，谨慎追入";
    else if (devMA20 != null && devMA20 > 15) advice = "过热警惕：远离均线，回调概率大";
    else advice = "偏空信号：暂不介入，等待企稳";
  }

  var txt = emoji + " " + parts.map(function (x) { return x.t; }).join("·");
  var tip = parts.map(function (x) { return x.t; }).join(" + ");
  if (grade) tip += " | 评级" + grade;
  if (pos != null) tip += " | 获利盘" + pos + "%";
  if (advice) tip += "\n→ " + advice;
  return { txt: txt, cls: cls, dir: dir, tip: tip };
}

/* ---------- 工具函数 ---------- */
function aucCls(v) { return v == null ? "" : (v > 0 ? "up" : (v < 0 ? "down" : "")); }
function pctFmt(v) { return v == null ? "—" : (v > 0 ? "+" : "") + (Math.round(v * 100) / 100).toFixed(2) + "%"; }
function numFmt(v) { return v == null ? "—" : String(Math.round(v * 100) / 100); }
function flowFmt(v) { return v == null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(2); }
function gradeBadge(g) {
  if (!g) return '<span class="auc-grade none">—</span>';
  return '<span class="auc-grade g' + g + '">' + g + '</span>';
}
function posHtml(v) {
  if (v == null) return "—";
  var cls = v > 80 ? "pos-high" : v < 30 ? "pos-low" : "";
  return '<span class="' + cls + '">' + v + '%</span>';
}
function vrHtml(v) {
  if (v == null) return "—";
  var cls = v > 2 ? "vr-hot" : v > 1.5 ? "vr-warm" : v < 0.7 ? "vr-cold" : "";
  return '<span class="' + cls + '">' + v.toFixed(2) + '</span>';
}
function limitStopHtml(limit, stop, price) {
  if (!limit && !stop) return "—";
  var nearLimit = limit && price && Math.abs(price - limit) / limit < 0.01;
  var h = '<span class="auc-limit' + (nearLimit ? " near" : "") + '">' + (limit ? numFmt(limit) : "—") + '</span>';
  h += ' / <span class="auc-stop">' + (stop ? numFmt(stop) : "—") + '</span>';
  return h;
}

/* ---------- KPI ---------- */
function renderKPIs() {
  var box = document.getElementById("aucKPIs"); if (!box) return;
  var n = awCodes.length, dateStr = aucData && aucData.date ? aucData.date : "尚未生成";
  var chgSum = 0, chgN = 0, limitUpN = 0, limitDownN = 0;
  if (aucData && aucData.candidates) {
    var map = {}; aucData.candidates.forEach(function (c) { map[c.code] = c; });
    awCodes.forEach(function (code) {
      var c = map[code], s = c && c.summary;
      if (s && s.isLimitUp) limitUpN++;
      if (s && s.isLimitDown) limitDownN++;
    });
  }
  awCodes.forEach(function (code) {
    var m = marketMap[code];
    if (m && m.chg != null) { chgSum += m.chg; chgN++; }
  });
  var chgAvg = chgN > 0 ? (chgSum / chgN) : null;
  var h1h2N = h1h2Data && h1h2Data.ok ? (h1h2Data.count || 0) : 0;
  /* 统计 A/B 级数量 */
  var abN = 0;
  awCodes.forEach(function (code) { var g = poolMap[code] && poolMap[code].grade; if (g === "A" || g === "B") abN++; });
  /* ★ P2：放量/缩量统计（纯前端，复用 effVR） */
  var hotN = 0, coldN = 0;
  awCodes.forEach(function (code) {
    var p = poolMap[code]; if (!p) return;
    var vr = p.volRatio;
    if (vr != null) { if (vr > 2) hotN++; else if (vr < 0.5) coldN++; }
  });
  /* ★ 买入/回避信号统计 */
  var buyN = 0, sellN = 0;
  awCodes.forEach(function (code) {
    var c = aucData && aucData.candidates ? aucData.candidates.find(function (x) { return x.code === code; }) : null;
    if (!c) c = { code: code, name: awNames[code] || "", summary: null, rows: null, _noAuc: true };
    var sig = signalOf(c);
    if (sig.dir === "buy") buyN++;
    else if (sig.dir === "sell") sellN++;
  });
  /* ★ 竞价量能异常度统计（今日 volTotal / 近3日竞价量均值；≥1.5 放量 / ≤0.5 缩量） */
  var aucVolUpN = 0, aucVolDnN = 0;
  awCodes.forEach(function (code) {
    var c = aucData && aucData.candidates ? aucData.candidates.find(function (x) { return x.code === code; }) : null;
    var r = c && c.summary ? c.summary.auctionVolRatio : null;
    if (r != null) { if (r >= 1.5) aucVolUpN++; else if (r <= 0.5) aucVolDnN++; }
  });
  var cards = [
    { val: n, label: "关注只数", cls: "" },
    { val: dateStr, label: "竞价日期", cls: "" },
    { val: chgAvg == null ? "—" : pctFmt(chgAvg), label: "涨跌均值", cls: aucCls(chgAvg) },
    { val: limitUpN + "/" + limitDownN, label: "触涨停/跌停", cls: limitUpN > 0 ? "up" : "" },
    { val: hotN + "/" + coldN, label: "放量/缩量", cls: hotN > 0 ? "up" : (coldN > 0 ? "down" : "") },
    { val: aucVolUpN + "/" + aucVolDnN, label: "竞价放量/缩量", cls: aucVolUpN > 0 ? "up" : (aucVolDnN > 0 ? "down" : "") },
    { val: buyN, label: "🔴 买入信号", cls: buyN > 0 ? "sig-buy-text" : "" },
    { val: sellN, label: "🟢 回避信号", cls: sellN > 0 ? "sig-sell-text" : "" },
    { val: abN + "/" + n, label: "A·B级占比", cls: abN > 0 ? "accent" : "" },
    { val: h1h2N, label: "H1/H2", cls: h1h2N > 0 ? "accent" : "" }
  ];
  var h = "";
  cards.forEach(function (c) { h += '<div class="auc-kpi"><b class="' + c.cls + '">' + esc(String(c.val)) + '</b><span>' + c.label + '</span></div>'; });
  box.innerHTML = h;
}

/* ---------- 计数 + 芯片 ---------- */
function renderCount() { var el = document.getElementById("aucCount"); if (el) el.textContent = awCodes.length + " 只"; }
function renderChips() {
  var box = document.getElementById("aucChips"); if (!box) return;
  if (!awCodes.length) { box.innerHTML = '<span class="auc-chip-empty">输入代码添加，或从看板主表「🔔」加入，或点「从自选导入」</span>'; return; }
  var h = "";
  awCodes.forEach(function (code) {
    var chain = awChains[code] || "", g = poolMap[code] && poolMap[code].grade;
    h += '<span class="auc-chip-item">' + (g ? gradeBadge(g) + " " : "") + esc(awNames[code] || code) +
      ' <span class="auc-chip-code">' + esc(code) + '</span>' +
      (chain ? '<span class="auc-chip-chain">' + esc(chain) + '</span>' : '') +
      '<button class="auc-chip-del" data-act="aucRemove" data-arg="[&quot;' + code + '&quot;]">✕</button></span>';
  });
  box.innerHTML = h;
}

/* ---------- 竞价对比表（v5：12 列 + 双行表头） ---------- */
/** 单元格统一出口：列类名 `c-<key>` 是窄屏收列的**唯一依据**（不用 nth-child —— 列序一变就整体错位，
 *  这是 limitup 表 2026-11-13 踩过的坑）。 */
function td(v, key, cls) { return '<td class="c-' + key + (cls ? " " + cls : "") + '">' + v + '</td>'; }
function renderTable() {
  var box = document.getElementById("aucTableView"); if (!box) return;
  if (!awCodes.length) { box.innerHTML = '<div class="auc-empty">竞价关注池为空<br><span class="why">展开上方「竞价关注池」添加股票</span></div>'; return; }
  var aucMap = {};
  if (aucData && aucData.candidates) aucData.candidates.forEach(function (c) { aucMap[c.code] = c; if (c.name) awNames[c.code] = c.name; });
  var rows = awCodes.map(function (code) {
    var c = aucMap[code];
    return c || { code: code, name: awNames[code] || "", summary: null, rows: null, _noAuc: true };
  });
  rows = rows.filter(function (c) { return passFilter(c) && passSearch(c); });
  if (!rows.length) {
    box.innerHTML = '<div class="auc-empty">筛选后 0 只<br><span class="why">关注池 ' + awCodes.length + ' 只，当前筛选/搜索条件命中 0 只</span></div>';
    return;
  }
  var sk = SORT_KEYS[aucSortKey];
  if (sk) rows.sort(function (a, b) { var r = sk.fn(a, b); return aucSortAsc ? r : -r; });

  /* 双行表头 */
  var h = '<table class="auc-table"><thead>';
  h += '<tr><th colspan="10" class="auc-th-group">竞价实时</th><th colspan="17" class="auc-th-group">决策参考</th><th rowspan="2"></th></tr>';
  h += '<tr>';
  var cols = [
    { key: "name", label: "名称", group: "rt" },
    { key: "preclose", label: "昨收", group: "rt" },
    { key: "openPx", label: "开盘", group: "rt" },
    { key: "price", label: "现价", group: "rt" },
    { key: "high", label: "最高", group: "rt" },
    { key: "low", label: "最低", group: "rt" },
    { key: "gapPct", label: "跳空%", group: "rt" },
    { key: "chgPct", label: "涨跌%", group: "rt" },
    { key: "mainFlow", label: "主力(亿)", group: "rt", tip: "当日主力净流入（东财 f62，约 5 分钟刷新）；空值 = 这一行没抓到，不是 0" },
    { key: "spark", label: "轨迹", group: "rt", tip: "09:15–09:25 竞价分时（每分钟价 + 累计量），不是整日走势" },
    { key: "grade", label: "评级", group: "ref", tip: "产业链左侧池的买入评级 A/B/C/D（D = 不碰）" },
    { key: "pos", label: "获利盘", group: "ref", tip: "筹码获利比例（日线收盘口径）" },
    { key: "volRatio", label: "量比", group: "ref", tip: "当日量比（与昨日同期均量比）" },
    { key: "auctionVolRatio", label: "竞价量比", group: "ref", tip: "竞价段成交量 ÷ 昨日同期均量" },
    { key: "cancelRate", label: "撤单率", group: "ref", tip: "09:15–09:25 撤单量 ÷（撤单 + 未撤）；>30% 常是假单/试盘" },
    { key: "distLimit", label: "距涨停", group: "ref", tip: "现价距涨停价还有多少（服务端 upPx 口径，不按板幅重算）" },
    { key: "aucAmt", label: "竞价额(亿)", group: "ref", tip: "只算竞价段未撤单成交额，与「额」（全天）不同" },
    { key: "amount", label: "额(亿)", group: "ref", tip: "当日成交额（全天），与「竞价额」不是一回事" },
    { key: "turnover", label: "换手%", group: "ref", tip: "当日换手率" },
    { key: "amplitude", label: "振幅%", group: "ref", tip: "当日振幅（高−低）/昨收" },
    { key: "r20", label: "r20%", group: "ref", tip: "近 20 日涨幅" },
    { key: "devMA60", label: "距MA60", group: "ref", tip: "现价相对 MA60 的偏离（负数 = 在均线下方）" },
    { key: "ma5", label: "MA5", group: "ref" },
    { key: "ma10", label: "MA10", group: "ref" },
    { key: "ma20", label: "MA20", group: "ref" },
    { key: "daban", label: "打板", group: "ref", tip: "板相（距涨停）+ 打板质量（量能/撤单/形态）：可打 / 盯板 / 观察 / 无板相 / 回避；描述性提示，非收益承诺" },
    { key: "signal", label: "信号", group: "ref", tip: "综合竞价 + 评级 + 均线的描述性提示；不是买卖建议" },
    { key: "limitStop", label: "预挂/止损", group: "ref", tip: "预挂限价 / 止损价（左侧池口径）" }
  ];
  cols.forEach(function (col) {
    var sorted = aucSortKey === col.key;
    h += '<th class="c-' + col.key + (sorted ? ' sorted' : '') + (col.tip ? '" title="' + col.tip + '' : '') + '" data-act="aucSort" data-arg="[&quot;' + col.key + '&quot;]">' + col.label +
      (sorted ? (aucSortAsc ? " ↑" : " ↓") : "") + '</th>';
  });
  h += '</tr></thead><tbody>';

  /* ★ P0：板块联动统计 —— 同链 ≥2 只 = 板块级信号 */
  var chainCount = {};
  rows.forEach(function (c) { var ch = awChains[c.code]; if (ch) chainCount[ch] = (chainCount[ch] || 0) + 1; });

  rows.forEach(function (c) {
    var s = c.summary || {}, m = mk(c), p = pk(c), b = br(c);
    var sig = signalOf(c);
    var price = effPrice(c), gap = effGap(c), chg = effChg(c), flow = effFlow(c);
    var grade = p.grade, pos = effPos(c), vr = effVR(c), avr = effAuctionVolRatio(c), amt = p.amountYi;
    var trd = trendOf(c.rows, c.summary);
    var limitHint = p.limitHint, stopPrice = p.stopPrice;
    var rowCls = [];
    if (s.isLimitUp) rowCls.push("row-limitup");
    if (s.isLimitDown) rowCls.push("row-limitdown");
    if (grade === "D") rowCls.push("row-grade-d");
    if (c._noAuc) rowCls.push("auc-missing");   /* ★ 2026-11-28：无竞价轨迹的行必须与「值为空」区分开 */
    var chain = awChains[c.code] || "";
    var isLink = chain && chainCount[chain] >= 2;

    h += '<tr' + (rowCls.length ? ' class="' + rowCls.join(" ") + '"' : '') + ' title="' + esc(c._noAuc ? "竞价产物里没有这只（产物生成时不在候选，下一交易日 09:26 起纳入）" : (sig.tip || "")) + '">';
    /* 竞价实时组（10列） */
    var preclose = effPreclose(c), openPx = effOpen(c), high = effHigh(c), low = effLow(c);
    h += td('<span class="auc-name">' + esc(getName(c) || "—") + '</span>' +
      (c._noAuc ? '<span class="auc-missing-tag" title="竞价产物只覆盖生成时刻的候选；这只不在其中 ⇒ 下一交易日 09:26 起自动纳入">无轨迹</span>' : '') +
      (chain ? '<span class="auc-chain-tag">' + esc(chain) + (isLink ? ' 🔗' + chainCount[chain] : '') + '</span>' : '') +
      '<span class="auc-code">' + esc(c.code) + '</span>', "name");
    h += td(numFmt(preclose), "preclose");
    h += td(numFmt(openPx), "openPx");
    h += td(numFmt(price), "price");
    h += td(numFmt(high), "high");
    h += td(numFmt(low), "low");
    h += td(pctFmt(gap), "gapPct", aucCls(gap));
    h += td(pctFmt(chg), "chgPct", aucCls(chg));
    h += td(flowFmt(flow), "mainFlow", aucCls(flow));
    h += td(sparkSvg(c.rows, 140, 32, c.summary) + (trd.txt ? '<div class="auc-trend ' + trd.cls + '">' + esc(trd.txt) + '</div>' : ''), "spark", "auc-spark-cell");
    /* 决策参考组（14列） */
    h += td(gradeBadge(grade), "grade");
    h += td(posHtml(pos), "pos");
    h += td(vrHtml(vr), "volRatio");
    h += td(avr != null ? avr.toFixed(2) + "×" : "—", "auctionVolRatio", aucCls(avr != null ? avr - 1 : null));
    var _cv = (s.volCancel || 0) + (s.volNoCancel || 0), _cr = _cv > 0 ? (s.volCancel || 0) / _cv : null, _dl = (s.upPx != null && price) ? (s.upPx - price) / price * 100 : null, _aa = (s.volNoCancel != null && price) ? s.volNoCancel * 100 * price / 1e8 : null;
    h += td(_cr == null ? "—" : Math.round(_cr * 100) + "%", "cancelRate", _cr == null ? "" : (_cr >= 0.3 ? "down" : (_cr >= 0.1 ? "warn" : "")));
    h += td(_dl == null ? "—" : (Math.round(_dl * 10) / 10) + "%", "distLimit", _dl == null ? "" : (_dl < 3 ? "down" : (_dl < 8 ? "warn" : "")));
    h += td(_aa == null ? "—" : _aa.toFixed(2), "aucAmt");
    h += td(amt != null ? amt.toFixed(1) : "—", "amount");
    /* ★ 新增分析字段 */
    var turnover = effTurnover(c);
    var r20 = effR20(c);
    var devMA60 = effDevMA60(c);
    var ma5 = effMA5(c), ma10 = effMA10(c), ma20 = effMA20(c);
    h += td(turnover != null ? turnover.toFixed(2) : "—", "turnover");
    var amplitude = effAmplitude(c);
    h += td(amplitude != null ? amplitude.toFixed(2) + "%" : "—", "amplitude");
    h += td(r20 != null ? r20.toFixed(1) + "%" : "—", "r20", aucCls(r20));
    h += td(devMA60 != null ? devMA60.toFixed(1) + "%" : "—", "devMA60", aucCls(devMA60));
    h += td(ma5 != null ? ma5.toFixed(2) : "—", "ma5");
    h += td(ma10 != null ? ma10.toFixed(2) : "—", "ma10");
    h += td(ma20 != null ? ma20.toFixed(2) : "—", "ma20");
    /* ★ P1：leftside/rightside 交叉标记 */
    var crossBadges = "";
    if (lsTurnsSet[c.code]) crossBadges += '<span class="auc-cross auc-cross-turn" title="左侧预告（预挂限价已生成）">🎯</span>';
    if (lsRightSet[c.code]) crossBadges += '<span class="auc-cross auc-cross-right" title="右侧强势回踩">🚀</span>';
    h += td(window.AuctionDaban ? AuctionDaban.html(dabanX(c)) : "—", "daban", "auc-daban");
    h += td(sig.txt + crossBadges, "signal", "auc-signal " + sig.cls);
    h += td(limitStopHtml(limitHint, stopPrice, price), "limitStop", "auc-ls");
    h += td('<button class="auc-copy" data-act="aucCopyCode" data-arg="[&quot;' + c.code + '&quot;]" title="复制代码">📋</button>' +
      '<button class="auc-del" data-act="aucRemove" data-arg="[&quot;' + c.code + '&quot;]" title="移出关注池">✕</button>', "actions", "auc-actions");
    h += '</tr>';
  });
  h += '</tbody></table>';
  /* ★ 2026-11-28：产物覆盖度必须显性 —— 关注池里 11/12 只没有轨迹时，界面不能装成「值就是空」。
   *   gen 形如 `2026-11-27T09:31:18+08:00`，切片成 `11-27 09:31`；缺的票下一交易日 09:26 自动纳入。 */
  var covN = 0;
  awCodes.forEach(function (code) { var c = aucMap[code]; if (c && c.summary) covN++; });
  var genStr = aucData && aucData.gen ? String(aucData.gen).replace("T", " ").slice(5, 16) : "—";
  var meta = '<div class="auc-meta-bar">' + (aucErr ? '<b class="down">⚠ ' + esc(aucErr) + ' · </b>' : '') +
    esc(aucData && aucData.partial ? ("进行中 " + (aucData.captureAt || "") + " 快照（竞价未结束，非完整轨迹）") : (aucData && aucData.date ? (aucData.date === todayYmd() ? aucData.date : aucData.date + "（上一交易日轨迹，今日 09:26 后更新）") : "—")) + ' · 候选 ' + (aucData ? aucData.n + '/' + aucData.requested : "—") +
    ' · 竞价产物 ' + esc(genStr) + ' · 覆盖 ' + covN + '/' + awCodes.length + ' 只 · 行情 ' + awCodes.filter(function (c) { return marketMap[c]; }).length + '/' + awCodes.length + ' · 均线 ' + awCodes.filter(function (c) { return barsMap[c] && barsMap[c].ma20 != null; }).length + '/' + awCodes.length + (covN < awCodes.length ? '（缺 ' + (awCodes.length - covN) + '）' : '') +
    (rows.length < awCodes.length ? ' · 筛选后 ' + rows.length + '/' + awCodes.length : '') +
    ' · 描述性数据，非买卖信号</div>';
  if (aucData && covN < awCodes.length) meta += '<div class="auc-meta-bar why">缺失的票不在 ' + esc(aucData.date || "—") + ' 09:26 生成的候选里（产物只覆盖当时的盘中名单/持仓/关注池）⇒ 下一交易日 09:26 自动纳入</div>';
  box.innerHTML = meta + h;
  if (window.AuctionColView) window.AuctionColView.apply(box.querySelector(".auc-table"));
}

/* ---------- 数据加载 ---------- */
function loadAuctionMarks(cb) {
  fetch("/api/auction-marks", { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    aucData = (j && j.ok && Array.isArray(j.candidates)) ? j : null;
    aucErr = aucData ? null : ((j && j.error) || "竞价产物加载失败");
    _lastAucTs = Date.now();
    renderTable(); renderKPIs(); updateMeta(); if (cb) cb();
  }).catch(function () { aucData = null; aucErr = "竞价产物加载失败"; renderTable(); renderKPIs(); updateMeta(); if (cb) cb(); });
}
function marketSig(m) {
  var ks = Object.keys(m).sort(), out = [];
  for (var i = 0; i < ks.length; i++) { var v = m[ks[i]] || {}; out.push(ks[i] + ":" + [v.price, v.chg, v.mainFlow, v.prevClose, v.high, v.low, v.turnover].join(",")); }
  return out.join("|");
}
function loadMarketLatest(cb) {
  /* 只取关注池行情（/api/ulist 按 secids 给价，与主看板同源），不再全市场拉 /api/snapshot 再遍历；字段与旧映射同口径：f2 现价/f3 涨跌%/f62 主力(元)/f18 昨收/f15 高/f16 低/f8 换手% */
  if (!awCodes.length) { if (cb) cb(); return; }
  var secids = awCodes.slice(0, AUC_MAX).map(function (c) { return emSecid(c); }).join(",");
  fetch("/api/ulist?secids=" + secids + (typeof aucTtl === "function" ? aucTtl() : ""), { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    var next = {};
    if (j && j.data && Array.isArray(j.data.diff)) {
      j.data.diff.forEach(function (d) {
        if (d && d.f12) next[d.f12] = { price: d.f2, chg: d.f3, mainFlow: d.f62, prevClose: d.f18, high: d.f15, low: d.f16, turnover: d.f8 };
      });
    }
    var changed = marketSig(next) !== marketSig(marketMap);
    marketMap = next;
    _lastMarketTs = Date.now();
    if (changed) { renderTable(); renderKPIs(); }
    updateMeta(); if (cb) cb();
  }).catch(function () { if (cb) cb(); });
}
function loadH1H2() {
  fetch("/api/h1h2-alerts", { credentials: "same-origin" }).then(function (r) { return r.json(); }).then(function (d) { _lastH1H2Ts = Date.now(); renderH1H2(d); }).catch(function (e) {
    var box = document.getElementById("aucH1H2View");
    if (box) box.innerHTML = '<div class="pkhd why">H1/H2 加载失败</div>';
    updateMeta();
  });
}

/* ---------- 页头 ---------- */
var _lastMarketTs = 0, _lastH1H2Ts = 0;
function updateMeta() {
  var el = document.getElementById("aucMeta"); if (!el) return;
  var ago = function (ts) { return Math.round((Date.now() - ts) / 1000); };
  var bits = ["关注池 " + awCodes.length + " 只"];
  if (aucData && aucData.date) bits.push("竞价 " + aucData.date); else bits.push("竞价 尚未生成");
  if (h1h2Data && h1h2Data.ok && h1h2Data.count > 0) bits.push("H1/H2 " + h1h2Data.count + " 只"); else bits.push("H1/H2 暂无");
  if (_lastMarketTs) { bits.push("行情 " + ago(_lastMarketTs) + "秒前"); bits.push("信号 " + ago(_lastMarketTs) + "秒前"); }
  if (_lastH1H2Ts) bits.push("H1/H2 " + ago(_lastH1H2Ts) + "秒前");
  if (_lastAucTs) bits.push("竞价产物 " + ago(_lastAucTs) + "秒前");
  el.textContent = bits.join(" · ");
}

/* ---------- 全局 ---------- */
function reloadAll() { loadAuctionMarks(); loadMarketLatest(); loadH1H2(); }
function renderAll() { renderTable(); renderKPIs(); renderChips(); renderCount(); updateMeta(); if (h1h2Data) renderH1H2(h1h2Data); }

/* ---------- event_delegate ---------- */
window.aucAddFromInput = aucAddFromInput;
window.aucRemove = aucRemove;
window.aucSort = aucSetSort;
window.aucReload = reloadAll;
window.aucAdd = aucAdd;
window.aucImportFromWatch = aucImportFromWatch;
window.aucClearAll = aucClearAll;
window.aucFilter = aucSetFilter;
/* ★ P3：复制代码到剪贴板（零后端依赖的"加入自选"替代方案） */
window.aucCopyCode = function (code) {
  code = String(code || "").trim();
  if (!code) return;
  try {
    navigator.clipboard.writeText(code).then(function () {
      var toast = document.createElement("div");
      toast.className = "auc-toast";
      toast.textContent = "✓ 已复制 " + code;
      document.body.appendChild(toast);
      setTimeout(function () { toast.remove(); }, 1500);
    }).catch(function () {});
  } catch (e) {}
};

/* ---------- 主题 ---------- */
function applyTheme(t) {
  if (window.Theme) Theme.apply(t);
  var b = document.getElementById("aucTheme");
  if (b) { b.textContent = t === "light" ? "🌙" : "☀️"; b.title = t === "light" ? "切到深色" : "切到浅色"; }
}

/* 竞价页刷新节拍 = `MarketClock.pollMs("auction", …)`（**唯一实现**在 market_clock.js；三页共用一份相位判定）。
 * 模块缺失时退回 60s —— 宁可多取一次，也不自作聪明地停掉刷新。 */
function aucRefreshIv() {
  return (typeof MarketClock !== "undefined" && MarketClock.pollMs) ? MarketClock.pollMs("auction", new Date()) : 60000;
}

/* ---------- 初始化 ---------- */
/** 历史遗留的大关注池（例如旧版「从自选导入」塞进 2060 只）收窄到上限 —— **明说**，不静默丢。 */
function aucTrimPool() {
  if (awCodes.length <= AUC_MAX) return;
  var was = awCodes.length;
  awCodes = awCodes.slice(0, AUC_MAX);
  saveAW();
  aucToast("关注池从 " + was + " 只收窄为 " + AUC_MAX + " 只（竞价页是焦点池；自选不受影响）");
}
function aucBoot() {
  var metaEl = document.getElementById("aucMeta");
  try {
    loadAW();
    aucTrimPool();
    loadPoolData();
    renderCount(); renderChips(); renderKPIs();
    reloadAll(); updateMeta();
    var inp = document.getElementById("aucInput");
    if (inp) inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); aucAddFromInput(); } });
    var search = document.getElementById("aucSearch");
    if (search) search.addEventListener("input", function () { aucSearchQ = search.value.trim(); renderTable(); });
    applyTheme(window.Theme ? Theme.read() : "dark");
    var th = document.getElementById("aucTheme");
    if (th) th.addEventListener("click", function () { applyTheme(Theme.toggle()); });
    var rl = document.getElementById("aucReload");
    if (rl) rl.addEventListener("click", reloadAll);
    if (!awCodes.length) {
      fetch("/api/sync", { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.data || !Array.isArray(j.data.auctionWatch)) return;
        awCodes = j.data.auctionWatch; aucTrimPool(); lsSet(AW_KEY, JSON.stringify(awCodes)); renderAll();
      }).catch(function () {});
    }
    if (metaEl) metaEl.textContent = "就绪 · 关注池 " + awCodes.length + " 只";
    /* ★ 节拍 = MarketClock.pollMs（唯一实现）：09:15–10:00 与 14:30–15:00 为 15s、其余交易时段 60s、休市 0；
     *   ★ 2026-11-28：产物每天 09:26 后生成一次，页面发现不是今天的就自动重取（aucMarksStale）。 */
    var _aucRefreshTimer = null;
    function aucTick() {
      var iv = aucRefreshIv();
      if (iv === 0) { _aucRefreshTimer = setTimeout(aucTick, 60000); return; }
      if (document.hidden) { _aucRefreshTimer = setTimeout(aucTick, iv); return; }   /* ★ 2026-12-03：后台标签页不取数（不白烧付费额度），回前台后下一次 tick 自动补 */
      loadMarketLatest();
      loadH1H2();
      if (typeof aucMarksStale === "function" && aucMarksStale(new Date(), aucData && aucData.date, aucData && aucData.partial, aucData && aucData.captureAt)) loadAuctionMarks();
      _aucRefreshTimer = setTimeout(aucTick, iv);
    }
    _aucRefreshTimer = setTimeout(aucTick, 15000);
  } catch (e) {
    if (metaEl) metaEl.textContent = "⚠ 初始化异常：" + (e && e.message || e);
    console.error("[auction] boot error:", e);
  }
}
aucBoot();
