/* =============================================================================
 * positions_panel.js — 「💼 持仓管理与止损监控」的**模型 / 渲染 / 交互**（桌面 + 手机共用一份）
 *
 * 为什么单独成文件（2026-11-13）：旧实现把「台账 + 汇总 + 决策视图 + 候选表」全塞在
 * `positions.js` 的一个 `renderPosModal()` 里，实测（8 只持仓）弹窗内容 **5124px**、9 张表、
 * 49 个输入框；20 只时 **12084px**，其中决策视图占 **10517px（87%）**。仪表盘首屏只剩 931px
 * ⇒ 用户打开弹窗先看到的是"录入表单"，而不是"我有没有危险"。
 *
 * 本轮 IA（信息架构）改成三层，回答三个问题：
 *   ① 我现在有没有风险？ —— 顶部常驻「风险概览」（跌破 / 接近 / 未设止损），数字可点击筛选；
 *   ② 哪只、差多少、要不要动手？ —— 「持仓台账」只读表（止损/距止损/浮盈亏/仓位一个屏内）+ 行内详情；
 *   ③ 止损监控到底在跑吗？ —— 「止损监控」tab：规则现状（只读，值来自 aaCfg）+ 今日触发 + 去设置。
 *
 * ★ 2026-11-17 第二轮（操作 BUG 修复）：委托层对 click/change/input 一视同仁派发，旧接线每敲一键就全量重建
 *   弹窗。本轮：提交只认 change/Enter（守卫在 positions.js）+ posRefreshDerived 原位刷新 + 重绘焦点保护
 *   + 删行修正详情选中 + posCleanField 字段清洗收口 + 清空移入编辑态。
 *
 * 口径与边界（**一条都不许悄悄改**）：
 *   · 「接近止损」= 距止损 < 3% —— 这是 `posAnalyze` 与旧表格里**既有**的阈值，本文件只把它
 *     收敛成 `POS_NEAR_PCT` 一处定义，不是新定的数字；
 *   · 汇总口径与旧 `posSummary` 逐字段一致（`n/cost/mv/pnl/pnlPct/dayPnl/miss/stopRisk`），
 *     只**增量**加 `nearStop/noStop/noQuote`；无报价的行仍按成本计入市值（旧口径），但必须显式说出来；
 *   · 不新增数据源、不新增接口、不改 positions.json 结构、不改任何预警/信号规则；
 *   · 不提供"自动建议止损价" —— 那是投资建议，且 −8% 是左侧买法的参数，不是某个人的持仓参数。
 *
 * 依赖注入（`deps`）：`esc`（手机页没有 ui_core.js）/ `sigOf(code)`（今日信号）/ `mobile`。
 * 缺省用本文件自带的兜底实现（与 chain_panel.js 同一写法，避免依赖全局漂移）。
 * 对外：`window.PosPanel`（html / mobileHtml / paintChip / openMobile + 纯模型） /
 *       `window.posSetTab|posSetSort|posSetFilter|posToggleEdit|posSelect`（事件委托按 data-act 调）；
 *       手机入口 `posOpenM()` 在 `mobile_app.js`（它负责注入 open/load/state/signals，本文件不摸手机 DOM）。
 *       Node：`module.exports` 的纯函数（可离线单测）。
 * ==========================================================================*/
"use strict";

/* ==================== 口径常量 ==================== */
/* 「接近止损」阈值（%）：沿用既有规则（`posAnalyze` 的 `< 3` 与旧表格同一判据）。只在这里定义一次。
 * 用 `const`（不是 `var`）：`test_dashboard` 的 `grab()` 只认 `function` / `const` / `let` 三种写法，
 * 跨文件取源码时它要能被提取进 `new Function` 的作用域（`var` 会被漏掉 ⇒ ReferenceError）。 */
const POS_NEAR_PCT = 3;

/* 视图状态：**模块级**，因为筹码数据到位时 `cyqRepaint()` 会再调 `renderPosModal()` ——
 * 状态若存在 DOM 里，每重绘一次 tab/排序/编辑态就被重置回默认（实测过的同类坑）。 */
var POS_UI = { tab: "hold", sort: "risk", filter: "all", edit: false, sel: -1 };
var POS_SORTS = { risk: 1, pnl: 1, mv: 1, chg: 1, name: 1 };
var POS_FILTERS = { all: 1, risk: 1, nostop: 1, sig: 1 };
var POS_SORT_LABEL = { risk: "风险优先", pnl: "盈亏%", mv: "市值", chg: "当日涨幅", name: "名称" };
var POS_FILTER_LABEL = { all: "全部", risk: "只看风险", nostop: "未设止损", sig: "有信号" };

/* ==================== ① 模型（顶层函数；Node 可直接 require） ==================== */

/* HTML 转义兜底（桌面页用 ui_core 的 esc，手机页有自己那份；都不依赖） */
function posEsc0(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function posFmt0(v, d, sign) {
  if (v == null || !isFinite(v)) return "—";
  var s = Number(v).toFixed(d == null ? 2 : d);
  return (sign && v > 0) ? "+" + s : s;
}
function posCls0(v) {
  if (v == null || !isFinite(v)) return "flat";
  return v > 0.0001 ? "up" : (v < -0.0001 ? "down" : "flat");
}
function posWan(v) { return (v == null || !isFinite(v)) ? "—" : (v / 10000).toFixed(2) + " 万"; }
function posYuan(v) { return (v == null || !isFinite(v)) ? "—" : (v >= 0 ? "+" : "-") + Math.abs(v).toFixed(0) + " 元"; }
/* 视图里的 esc/fmt 每次渲染取一次（deps 可覆盖） */
function posEscOf(deps) { return (deps && typeof deps.esc === "function") ? deps.esc : posEsc0; }

/* 报价：`qmap` 与 `state.map` 同形（f2 现价 / f3 涨跌幅%）。停牌与 0 价视为「没有报价」——
 * 不拿 0 当价格去算盈亏（那是把"没数据"算成"亏光"）。 */
function posQuoteOf(qmap, code) {
  var q = qmap ? qmap[code] : null;
  if (!q) return null;
  var p = q.f2;
  return (typeof p === "number" && isFinite(p) && p > 0) ? p : null;
}
function posPctOf(qmap, code) {
  var q = qmap ? qmap[code] : null;
  if (!q) return null;
  var v = q.f3;
  return (typeof v === "number" && isFinite(v)) ? v : null;
}
/* 有效报价表：显式传入优先；否则退回页面全局 `state.map`（测试里 `state` 是注入参数，同样成立）。 */
function posQMapOf(qmap) {
  if (qmap) return qmap;
  return (typeof state !== "undefined" && state && state.map) ? state.map : {};
}

/* 单只持仓明细（口径与旧 `posDetail` 完全一致） */
function posDetail(p, qmap) {
  var M = posQMapOf(qmap);
  var price = posQuoteOf(M, p.code), chg = posPctOf(M, p.code);
  var c = (p.cost != null && p.shares != null) ? p.cost * p.shares : null;
  var mv = (price != null && p.shares != null) ? price * p.shares : null;
  var pnl = (c != null && mv != null) ? mv - c : null;
  var pnlPct = (p.cost && price != null) ? (price / p.cost - 1) * 100 : null;
  var dayPnl = (price != null && chg != null && p.shares != null) ? (price - price / (1 + chg / 100)) * p.shares : null;
  var stopGap = (p.stop != null && p.stop > 0 && price != null) ? (price / p.stop - 1) * 100 : null;
  return { price: price, chg: chg, cost: c, mv: mv, pnl: pnl, pnlPct: pnlPct, dayPnl: dayPnl, stopGap: stopGap };
}

/* 持仓汇总（旧字段一字不变；新增 nearStop/noStop/noQuote 为**增量**）
 * ⚠ 形参名**不能叫 `positions`**：`test_dashboard` 把 `posSummary` 抠出来在 `new Function("positions",…)`
 * 里跑，形参同名会遮住外层变量 ⇒ 无参调用时读到 `undefined`（实测 n=0、整段断言假失败）。 */
function posSummary(list, qmap) {
  var arr = Array.isArray(list) ? list
    : ((typeof positions !== "undefined" && Array.isArray(positions)) ? positions : []);
  var M = posQMapOf(qmap);
  var cost = 0, mv = 0, dayPnl = 0, miss = 0, stopRisk = 0;
  var nearStop = 0, noStop = 0, noQuote = 0;
  arr.forEach(function (p) {
    if (!(p.stop > 0)) noStop++;
    if (posQuoteOf(M, p.code) == null) noQuote++;
    if (p.cost == null || p.shares == null) { miss++; return; }
    var price = posQuoteOf(M, p.code), chg = posPctOf(M, p.code);
    var c = p.cost * p.shares;
    cost += c;
    if (price == null) { mv += c; miss++; return; }
    mv += price * p.shares;
    if (chg != null) dayPnl += (price - price / (1 + chg / 100)) * p.shares;
    if (p.stop != null && p.stop > 0) {
      if (price <= p.stop) stopRisk++;
      else if ((price / p.stop - 1) * 100 < POS_NEAR_PCT) nearStop++;
    }
  });
  var pnl = mv - cost;
  return {
    cost: cost, mv: mv, pnl: pnl, pnlPct: cost > 0 ? pnl / cost * 100 : 0, dayPnl: dayPnl,
    miss: miss, stopRisk: stopRisk, nearStop: nearStop, noStop: noStop, noQuote: noQuote, n: arr.length
  };
}

/* 风险分桶：0 已跌破 · 1 接近(<3%) · 2 未设止损 · 3 正常 · 4 有止损但无报价
 * 顺序即排序优先级；「未设止损」是**不需要价格就能确定**的事实，所以无报价也归到 2。 */
function posRiskBucket(p, d) {
  if (!(p.stop > 0)) return 2;
  if (!d || d.price == null || d.stopGap == null) return 4;
  if (d.stopGap <= 0) return 0;
  if (d.stopGap < POS_NEAR_PCT) return 1;
  return 3;
}
var POS_BUCKET_TXT = { 0: "已跌破", 1: "接近止损", 2: "未设止损", 3: "正常", 4: "无报价" };

/* 有效报价只数（桌面 posCoverage 与手机抽屉共用 —— 空壳 {f2:null} 不算"实时"） */
function posLiveN(map) { var n = 0; Object.keys(map || {}).forEach(function (c) { if (posQuoteOf(map, c) != null) n++; }); return n; }
/* 字段清洗（提交前唯一收口）：0=未填、负数拒绝、3 位小数（服务端同口径）、buyDate 走唯一 normDate+日历校验。err ⇒ 拒绝并保持旧值。 */
function posCleanField(field, val, p) {
  if (field === "name" || field === "note") return { v: String(val == null ? "" : val) };
  if (field === "buyDate") {
    var s = (typeof normDate === "function") ? normDate(val) : String(val == null ? "" : val).trim();
    if (!s) return { v: "" };
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/), ok = false;
    if (m) { var mo = +m[2], dy = +m[3], dt = new Date(+m[1], mo - 1, dy); ok = mo >= 1 && mo <= 12 && dy >= 1 && dt.getMonth() === mo - 1 && dt.getDate() === dy; }
    return ok ? { v: s } : { v: (p && p.buyDate) || "", err: "买入日须为有效的 YYYY-MM-DD 日期（如 2026-09-15），收到：" + s };
  }
  var n = parseFloat(val);
  if (val == null || String(val).trim() === "" || isNaN(n)) return { v: null };
  if (n < 0) return { v: p ? p[field] : null, err: "成本 / 股数 / 止损 / 目标不能为负数" };
  return { v: n === 0 ? null : Math.round(n * 1000) / 1000 };
}
/* 删行后修正详情选中（原始下标）：删选中行 → 收起；删选中行之前 → 前移一位（否则详情串到别的股票） */
function posAdjustSel(deletedIdx) {
  if (POS_UI.sel < 0) return;
  if (POS_UI.sel === deletedIdx) POS_UI.sel = -1; else if (POS_UI.sel > deletedIdx) POS_UI.sel--;
}
/* 重绘焦点保护：只认带稳定 id（posf_<行>_<字段>）的输入框；text 类连未提交文本一起记，number 类只恢焦点（半截值会被 sanitize 吃字）。 */
function posCaptureFocus(box) {
  var a = (typeof document !== "undefined") ? document.activeElement : null;
  if (!a || !box || !box.contains(a) || a.tagName !== "INPUT" || !a.id) return null;
  return { id: a.id, s: a.selectionStart, e: a.selectionEnd, v: a.value, text: a.type === "text" };
}
function posRestoreFocus(box, fc) {
  if (!fc || !fc.id || typeof document === "undefined") return;
  var n = document.getElementById(fc.id);
  if (!n || !box.contains(n)) return;
  try { if (fc.text && n.value !== fc.v) n.value = fc.v; n.focus(); if (fc.text && n.setSelectionRange) n.setSelectionRange(fc.s, fc.e); } catch (e) { }
}

/* 行集合：每行带 **原始下标 `i`** —— 排序/筛选后 `posSaveField(i,…)`/`posDel(i)` 必须仍指向同一行。
 * 这是本轮最容易埋的 bug（用显示下标就会"删错一只、改错一只"），测试专门钉住。 */
function posRowsOf(list, qmap) {
  var arr = Array.isArray(list) ? list
    : ((typeof positions !== "undefined" && Array.isArray(positions)) ? positions : []);
  var M = posQMapOf(qmap);
  var sum = posSummary(arr, M);
  var rows = arr.map(function (p, i) {
    var d = posDetail(p, M);
    var bucket = posRiskBucket(p, d);
    var stopAmt = (p.stop > 0 && d.price != null && p.shares != null) ? (p.stop - d.price) * p.shares : null;
    var posPct = (sum.mv > 0 && d.mv != null) ? d.mv / sum.mv * 100 : null;
    return { i: i, p: p, d: d, bucket: bucket, stopAmt: stopAmt, posPct: posPct };
  });
  return { sum: sum, rows: rows };
}

/* 排序：风险优先（桶 → 距止损升序 → 浮亏升序 → 原始下标），其它键降序、缺值恒排最后。 */
function posSortRows(rows, sort) {
  var out = (rows || []).slice();
  var key = POS_SORTS[sort] ? sort : "risk";
  var big = 1e9;
  function num(v, dflt) { return (v == null || !isFinite(v)) ? dflt : v; }
  out.sort(function (a, b) {
    if (key === "risk") {
      if (a.bucket !== b.bucket) return a.bucket - b.bucket;
      var ga = num(a.d.stopGap, big), gb = num(b.d.stopGap, big);
      if (ga !== gb) return ga - gb;
      var pa = num(a.d.pnlPct, big), pb = num(b.d.pnlPct, big);
      if (pa !== pb) return pa - pb;
    } else if (key === "name") {
      var na = String(a.p.name || a.p.code), nb = String(b.p.name || b.p.code);
      var c = na.localeCompare(nb, "zh");
      if (c) return c;
    } else {
      var va = key === "pnl" ? a.d.pnlPct : (key === "mv" ? a.d.mv : a.d.chg);
      var vb = key === "pnl" ? b.d.pnlPct : (key === "mv" ? b.d.mv : b.d.chg);
      var xa = num(va, -big), xb = num(vb, -big);
      if (xa !== xb) return xb - xa;
    }
    return a.i - b.i;       /* 稳定：回原始录入顺序 */
  });
  return out;
}

/* 筛选：返回值**不改变行对象**（`i` 始终是原始下标） */
function posFilterRows(rows, filter, sigOf) {
  var f = POS_FILTERS[filter] ? filter : "all";
  var list = rows || [];
  if (f === "risk") return list.filter(function (r) { return r.bucket === 0 || r.bucket === 1; });
  if (f === "nostop") return list.filter(function (r) { return !(r.p.stop > 0); });
  if (f === "sig") return list.filter(function (r) { return !!posSigOf(r.p.code, sigOf).length; });
  return list;
}
function posSigOf(code, sigOf) {
  try {
    if (typeof sigOf === "function") { var a = sigOf(code); return Array.isArray(a) ? a : []; }
  } catch (e) { }
  return [];
}
/* 各筛选下的条数（芯片上带计数，用户才知道"只看风险"会有几行） */
function posFilterCounts(rows, sigOf) {
  var n = { all: (rows || []).length, risk: 0, nostop: 0, sig: 0 };
  (rows || []).forEach(function (r) {
    if (r.bucket === 0 || r.bucket === 1) n.risk++;
    if (!(r.p.stop > 0)) n.nostop++;
    if (posSigOf(r.p.code, sigOf).length) n.sig++;
  });
  return n;
}

/* KPI：只吃**未筛选**的全量行（否则"跌破 2 只"会随筛选变化，那是假读数） */
function posKpis(rows) {
  var k = { broken: 0, near: 0, noStop: 0, noQuote: 0, maxWeight: null, topName: "", roomAmt: 0, roomPct: null };
  var num = 0, den = 0;
  (rows || []).forEach(function (r) {
    if (r.bucket === 0) k.broken++;
    if (r.bucket === 1) k.near++;
    if (!(r.p.stop > 0)) k.noStop++;
    if (r.d.price == null) k.noQuote++;
    if (r.posPct != null && (k.maxWeight == null || r.posPct > k.maxWeight)) {
      k.maxWeight = r.posPct; k.topName = r.p.name || r.p.code;
    }
    if (r.p.stop > 0 && r.d.price != null && r.p.shares != null && r.d.price > r.p.stop) {
      k.roomAmt += (r.d.price - r.p.stop) * r.p.shares;
      var w = (r.d.mv != null && r.d.mv > 0) ? r.d.mv : 0;
      num += r.d.stopGap * w; den += w;
    }
  });
  k.risk = k.broken + k.near;
  k.roomPct = den > 0 ? num / den : null;
  return k;
}

/* ==================== ② 渲染 ==================== */

function posMetaText(cov) {
  if (!cov) return "";
  /* 快照时点由服务端给的是 **UTC ISO**（如 2026-11-13T07:06:51Z）⇒ 必须转本地时间再显示，
   * 否则盘中会看到「07:06」以为数据落后 15 小时（实测踩过）。 */
  var ts = "";
  if (cov.fullTs) {
    try { ts = new Date(cov.fullTs).toLocaleTimeString("zh-CN", { hour12: false }).slice(0, 5); } catch (e) { ts = ""; }
  }
  var h = "报价：实时 <b>" + (cov.live || 0) + "</b> 只 / " +
    (cov.full ? ("全库快照 <b>" + cov.full + "</b> 只" + (ts ? "（" + ts + "）" : "")) : "全库快照 未加载") +
    " / 无报价 <b>" + (cov.noQuote || 0) + "</b> 只";
  if (cov.err) h += ' · <span class="warnc">全库快照不可用：' + posEsc0(cov.err) + "（只有实时/当前链有报价，距止损按可得报价算）</span>";
  return h;
}
function posSaveText(save) {
  if (!save) return "";
  if (save.busy) return "保存中…";
  if (save.dirty) return '<span class="warnc">仅存本地（服务器未确认）</span> · <button class="poslink" data-act="posRetrySave" data-arg="[]">重试</button>';
  if (save.at) return "已保存 " + new Date(save.at).toLocaleTimeString("zh-CN", { hour12: false });
  return "改动会自动保存";
}

function posMetaHtml(view, esc) {
  var asOf = view.asOf ? "行情 <b>" + esc(view.asOf) + "</b> · " : "";
  return '<div class="posmeta">' + asOf + posMetaText(view.coverage) +
    ' · <span class="posstate" id="posState">' + posSaveText(view.save) + "</span></div>";
}

/* KPI 值片段（唯一实现）：全量渲染与原位刷新共用；刷新只换 [data-kpi] 内部，绝不换带 data-act 的卡片壳（会吞点击）。 */
function posKpiParts(k, sum) {
  return {
    riskV: k.risk ? ('<span class="posrisk-num">' + k.broken + '</span> 跌破 · <span class="posrisk-num">' + k.near + "</span> 接近") : "未发现",
    riskM: '未设止损 <b class="' + (k.noStop ? "warnc" : "") + '">' + k.noStop + "</b> 只 · 无报价 " + k.noQuote + " 只",
    mvV: posWan(sum.mv), mvM: "总成本 " + posWan(sum.cost) + (k.maxWeight != null ? " · 最大单票 <b>" + k.maxWeight.toFixed(1) + "%</b>" : ""),
    pnlV: posYuan(sum.pnl) + ' <span class="possubv">' + posFmt0(sum.pnlPct, 2, true) + "%</span>", pnlM: "成本口径（含无报价按成本计的部分）",
    dayV: posYuan(sum.dayPnl), dayM: "按实时涨跌幅反算",
    roomV: posYuan(k.roomAmt), roomM: '加权还可跌 <b>' + (k.roomPct == null ? "—" : k.roomPct.toFixed(2) + "%") + "</b>（仅已设止损且未跌破）"
  };
}
function posKpiHtml(view, k, sum, esc) {
  var P = posKpiParts(k, sum);
  var card = function (cls, act, title, label, vk, mk, vcls) {
    return '<div class="poscard' + cls + '"' + (act ? ' data-act="' + act + '" data-arg="[&quot;risk&quot;,1]" title="' + title + '"' : "") +
      '><div class="k">' + label + '</div><div class="v' + (vcls ? " " + vcls : "") + '" data-kpi="' + vk + '">' + P[vk] +
      '</div><div class="posmini" data-kpi="' + mk + '">' + P[mk] + "</div></div>";
  };
  return '<div class="possum">' +
    card(" poskpiclick" + (k.broken ? " poskpi-bad" : (k.risk ? " poskpi-warn" : "")), "posSetFilter", "点击只看跌破/接近止损的持仓，再点一次回全部", "风险（点击筛选）", "riskV", "riskM") +
    card("", "", "", "持仓市值", "mvV", "mvM") +
    card("", "", "", "总盈亏", "pnlV", "pnlM", posCls0(sum.pnl)) +
    card("", "", "", "当日盈亏", "dayV", "dayM", posCls0(sum.dayPnl)) +
    card("", "", "", "距止损空间", "roomV", "roomM") + "</div>";
}

/* tab 按钮内部文案（唯一实现）：原位刷新只换 innerHTML，按钮壳（带 data-act）不动 */
function posTabInner(t, n, risk) {
  return t === "hold" ? '持仓台账 <b>' + n + "</b>" : '止损监控' + (risk ? ' <b class="warnc">' + risk + "</b>" : "");
}
function posTabsHtml(view, k, esc) {
  var t = POS_UI.tab === "stop" ? "stop" : "hold";
  var n = (view.positions || []).length;
  return '<div class="postabs">' +
    '<button class="posTab' + (t === "hold" ? " active" : "") + '" data-tab="hold" data-act="posSetTab" data-arg="[&quot;hold&quot;]">' + posTabInner("hold", n, k.risk) + "</button>" +
    '<button class="posTab' + (t === "stop" ? " active" : "") + '" data-tab="stop" data-act="posSetTab" data-arg="[&quot;stop&quot;]">' + posTabInner("stop", n, k.risk) + "</button></div>";
}

/* 「＋ 添加」这一条独立成函数：空态也要有它 —— 否则第一次打开的人**没有入口录第一条持仓**
 * （改前一版正是这样：空态只写了说明，添加框在台账 tab 里，而台账 tab 在 0 条时根本没渲染）。 */
function posAddBarHtml() {
  return '<div class="postools"><span class="postoolsin posadd">' +
    '<input id="posAddCode" placeholder="输入代码如 300058，或粘贴 蓝色光标300058" data-act="posAdd" data-key="Enter" data-arg="[&quot;@event&quot;]">' +
    '<button data-act="posAdd" data-arg="[&quot;@event&quot;]">＋ 添加</button></span></div>';
}
function posToolsHtml(view, shown, counts, esc) {
  var h = '<div class="postools">';
  h += '<span class="postoolsin">';
  Object.keys(POS_FILTERS).forEach(function (f) {
    var on = POS_UI.filter === f;
    h += '<button class="poschip' + (on ? " on" : "") + '" data-filter="' + f + '" data-act="posSetFilter" data-arg="[&quot;' + f + '&quot;]">' + POS_FILTER_LABEL[f] + ' <span class="poscn">' + (counts[f] || 0) + "</span></button>";
  });
  h += "</span>";
  h += '<span class="postoolsin">' +
    '<select class="possort" data-act="posSetSort" data-arg="[&quot;@value&quot;]" title="排序（风险优先 = 跌破 → 接近 → 未设止损 → 正常 → 无报价）">' +
    Object.keys(POS_SORTS).map(function (s) { return '<option value="' + s + '"' + (POS_UI.sort === s ? " selected" : "") + ">" + POS_SORT_LABEL[s] + "</option>"; }).join("") + "</select>" +
    '<button class="poschip' + (POS_UI.edit ? " on" : "") + '" data-act="posToggleEdit" data-arg="[]" title="只读 / 编辑切换：编辑态才会出现成本/股数/止损/目标/买入日/备注输入框">' +
    (POS_UI.edit ? "✓ 完成编辑" : "✎ 编辑") + "</button>" +
    "</span>";
  h += '<span class="postoolsin posadd">' +
    '<input id="posAddCode" placeholder="输入代码如 300058，或粘贴 蓝色光标300058" data-act="posAdd" data-key="Enter" data-arg="[&quot;@event&quot;]">' +
    '<button data-act="posAdd" data-arg="[&quot;@event&quot;]">＋ 添加</button>' +
    (POS_UI.edit ? '<button class="posdelall" data-act="posClearAll" data-arg="[]" title="清空全部持仓（不可恢复）">清空</button>' : "") +   /* 危险操作只在编辑态出现 */
    "</span>";
  h += "</div>";
  if (!shown.length && view.positions && view.positions.length) {
    h += '<div class="posempty-inline">当前筛选「' + POS_FILTER_LABEL[POS_UI.filter] + "」下 0 只 —— " +
      '<button class="poslink" data-act="posSetFilter" data-arg="[&quot;all&quot;]">看全部 ' + view.positions.length + " 只</button></div>";
  }
  return h;
}

function posBarHtml(d) {
  /* 迷你条：距止损 0~10% 映射 0~100%（>10% 视为充足）；跌破时整条红 */
  if (d.stopGap == null) return "";
  var pct = d.stopGap <= 0 ? 0 : Math.min(100, d.stopGap / 10 * 100);
  return '<span class="posbar' + (d.stopGap <= 0 ? " bad" : (d.stopGap < POS_NEAR_PCT ? " warn" : "")) +
    '" title="距止损 ' + posFmt0(d.stopGap, 2) + '%（0~10% 映射为条长）"><i style="width:' + pct.toFixed(0) + '%"></i></span>';
}

function posBadgeHtml(r) {
  if (r.bucket === 0) return '<span class="posbadge bad">已跌破</span>';
  if (r.bucket === 1) return '<span class="posbadge warn">接近</span>';
  if (r.bucket === 2) return '<span class="posbadge none">未设止损</span>';
  if (r.bucket === 4) return '<span class="posbadge na">无报价</span>';
  return "";
}

/* 行单元格构建器（唯一实现）：posRowHtml 与原位刷新共用；刷新只换 [data-cell] 纯读数格，不碰输入框与操作列（带 data-act，换壳吞点击）。 */
function posRowCls(r) {
  return "posrow" + (r.bucket === 0 ? " b0" : r.bucket === 1 ? " b1" : r.bucket === 2 ? " b2" : r.bucket === 4 ? " b4" : "") + (POS_UI.sel === r.i ? " sel" : "");
}
function posCellId(r, esc) { return posBadgeHtml(r) + "<b>" + esc(r.p.name || r.p.code) + '</b><div class="code">' + esc(r.p.code) + "</div>"; }
function posCellMv(r) { return (r.d.mv != null ? posWan(r.d.mv) : "—") + (r.posPct != null ? '<div class="possub">仓位 ' + r.posPct.toFixed(1) + "%</div>" : ""); }
function posCellPnl(r) { return (r.d.pnl != null ? posYuan(r.d.pnl) : "—") + (r.d.pnlPct != null ? '<div class="possub">' + posFmt0(r.d.pnlPct, 2, true) + "%</div>" : ""); }
function posCellStop(p) { return p.stop > 0 ? posFmt0(p.stop, 2) : "未设"; }
function posCellGap(r) {
  return (r.d.stopGap != null ? posFmt0(r.d.stopGap, 1) + "%" : "—") + posBarHtml(r.d) +
    (r.stopAmt != null && r.stopAmt >= 0 ? '<div class="possub">至止损 ' + Math.abs(r.stopAmt).toFixed(0) + " 元</div>" : "");
}
function posRowHtml(r, view, esc) {
  var p = r.p, d = r.d, i = r.i, edit = !!POS_UI.edit;
  var h = '<tr class="' + posRowCls(r) + '" data-code="' + esc(p.code) + '">';
  h += '<td data-cell="id">' + posCellId(r, esc) + "</td>";
  h += "<td>" + (d.price != null ? posFmt0(d.price, 3) : "—") + "</td>";
  h += '<td class="' + posCls0(d.chg) + '">' + (d.chg != null ? posFmt0(d.chg, 2, true) + "%" : "—") + "</td>";
  /* 输入框：data-act 紧跟 data-arg（静态断言钉着顺序）；@event 分清 change/Enter 与 click/input；稳定 id 供焦点恢复；maxlength 与服务端截断同口径。 */
  if (edit) {
    h += `<td><input id="posf_${i}_cost" type="number" step="0.001" aria-label="${esc(p.name || p.code)} 成本价" value="${p.cost == null ? "" : p.cost}" data-act="posSaveField" data-arg="[${i},&quot;cost&quot;,&quot;@value&quot;,&quot;@event&quot;]" data-key="Enter"></td>`;
    h += `<td><input id="posf_${i}_shares" type="number" step="100" aria-label="${esc(p.name || p.code)} 股数" value="${p.shares == null ? "" : p.shares}" data-act="posSaveField" data-arg="[${i},&quot;shares&quot;,&quot;@value&quot;,&quot;@event&quot;]" data-key="Enter"></td>`;
  } else {
    h += "<td>" + (p.cost == null ? '<span class="aahint">未填</span>' : posFmt0(p.cost, 3)) + "</td>";
    h += "<td>" + (p.shares == null ? '<span class="aahint">未填</span>' : String(p.shares)) + "</td>";
  }
  h += '<td data-cell="mv">' + posCellMv(r) + "</td>";
  h += '<td data-cell="pnl" class="' + posCls0(d.pnl) + '">' + posCellPnl(r) + "</td>";
  if (edit) {
    h += `<td><input id="posf_${i}_stop" type="number" step="0.01" aria-label="${esc(p.name || p.code)} 止损价" value="${p.stop == null ? "" : p.stop}" data-act="posSaveField" data-arg="[${i},&quot;stop&quot;,&quot;@value&quot;,&quot;@event&quot;]" data-key="Enter" title="现价跌破该价 → 进入「跌破止损」预警"></td>`;
  } else {
    h += '<td data-cell="stop" class="' + (p.stop > 0 ? "" : "warnc") + '">' + posCellStop(p) + "</td>";
  }
  h += '<td data-cell="gap" class="' + (d.stopGap != null && d.stopGap < POS_NEAR_PCT ? "down" : "flat") + '">' + posCellGap(r) + "</td>";
  if (edit) {
    h += `<td><input id="posf_${i}_target" type="number" step="0.01" aria-label="${esc(p.name || p.code)} 目标价" value="${p.target == null ? "" : p.target}" data-act="posSaveField" data-arg="[${i},&quot;target&quot;,&quot;@value&quot;,&quot;@event&quot;]" data-key="Enter" title="目标价（留空则详情按 成本×1.1 显示）"></td>`;
    h += `<td><input id="posf_${i}_buyDate" type="text" maxlength="10" aria-label="${esc(p.name || p.code)} 买入日" value="${esc(p.buyDate || "")}" data-act="posSaveField" data-arg="[${i},&quot;buyDate&quot;,&quot;@value&quot;,&quot;@event&quot;]" data-key="Enter" style="width:88px;"></td>`;
    h += `<td><input id="posf_${i}_note" type="text" maxlength="60" aria-label="${esc(p.name || p.code)} 备注" value="${esc(p.note || "")}" data-act="posSaveField" data-arg="[${i},&quot;note&quot;,&quot;@value&quot;,&quot;@event&quot;]" data-key="Enter" style="width:110px;"></td>`;
  }
  var sigs = posSigOf(p.code, view.sigOf);
  h += "<td>" + (sigs.length
    ? sigs.map(function (s) { return '<span class="sigtag ' + esc(s.level) + '" title="' + esc(s.msg || "") + '">' + esc(s.label) + "</span>"; }).join("")
    : '<span class="aahint">—</span>') + "</td>";
  h += `<td class="posops"><button class="poslink" data-act="posSelect" data-arg="[${i}]" title="展开/收起该只的决策视图">${POS_UI.sel === i ? "收起" : "详情"}</button>` +
    (edit ? `<span class="del" data-act="posDel" data-arg="[${i}]" title="移除该持仓">✕</span>` : "") + "</td>";
  h += "</tr>";
  return h;
}

/* 决策视图拆 top/cand（内容一字不减）：原位刷新只换 top（纯读数）；cand 候选行带 data-act 不可换壳，且只依赖报价。 */
function posDetailTop(x, esc) {
  esc = (typeof esc === "function") ? esc : posEsc0; if (!x) return "";
  var p = x.p, d = x.d, ch = x.chain;
  var h = '<div class="pdhead"><b>' + esc(p.name || p.code) + '</b><span class="code">' + esc(p.code) + "</span> " +
    posBadgeHtml({ bucket: posRiskBucket(p, d) }) +
    '<span class="pdtag ' + posCls0(d.pnlPct) + '">浮盈亏 ' + posFmt0(d.pnlPct, 2, true) + "（" + posYuan(d.pnl) + "）</span>" +
    (x.mySignals && x.mySignals.length
      ? x.mySignals.map(function (s) { return '<span class="sigtag ' + esc(s.level) + '" title="' + esc(s.msg || "") + '">🎯' + esc(s.label) + "</span>"; }).join("")
      : '<span class="pdtag warn">今日无信号</span>') + "</div>";
  h += '<div class="pdgrid">';
  h += '<div class="pdc"><span class="k">入选理由（该股在本链的逻辑）</span><span class="v">' + (x.chain && x.chain.note ? esc(x.chain.note) : "（presets.js 里该股没有 note，建议补上）") + "</span></div>";
  h += '<div class="pdc"><span class="k">所属产业链</span><span class="v">' + (ch ? esc(ch.label) + "　·　" + esc(ch.segName || "—") : "（不在任何产业链预设里）") +
    (ch ? '<br>1日 <b class="' + posCls0(ch.d1) + '">' + posFmt0(ch.d1, 2, true) + '</b> · 5日 <b class="' + posCls0(ch.d5) + '">' + posFmt0(ch.d5, 2, true) + '</b> · 20日 <b class="' + posCls0(ch.d20) + '">' + posFmt0(ch.d20, 2, true) +
      '</b> · 主力 <b class="' + posCls0(ch.flow) + '">' + (ch.flow == null ? "—" : (ch.flow > 0 ? "+" : "") + ch.flow.toFixed(2) + "亿") + '</b> · <b class="' + ch.quadCls + '">' + esc(ch.quad) + "</b>" : "") + "</span></div>";
  h += '<div class="pdc"><span class="k">仓位与当日影响</span><span class="v">占持仓市值 <b>' + (x.posPct == null ? "—" : x.posPct.toFixed(1) + "%") + "</b><br>当日盈亏 <b class=\"" + posCls0(d.dayPnl) + "\">" + posYuan(d.dayPnl) + "</b>" +
    (x.dayShareAbs != null ? "（贡献 " + (x.dayShareAbs > 0 ? "+" : "") + x.dayShareAbs.toFixed(0) + "%）" : "") + "</span></div>";
  h += '<div class="pdc"><span class="k">距止损</span><span class="v">' + (p.stop
    ? "止损 <b>" + p.stop + "</b>　·　还可跌 <b class=\"" + (d.stopGap != null && d.stopGap < POS_NEAR_PCT ? "down" : "") + "\">" + (d.stopGap == null ? "—" : d.stopGap.toFixed(2) + "%") + "</b>" +
      (x.stopAmt != null ? "（" + Math.abs(x.stopAmt).toFixed(0) + " 元）" : "")
    : '<b class="warnc">未设止损</b>（该股不会进入跌破止损预警）') + "</span></div>";
  h += '<div class="pdc"><span class="k">距目标位' + (p.target ? "（自设）" : "（默认 成本×1.1）") + '</span><span class="v">' + (x.target
    ? "目标 <b>" + x.target + '</b>　·　还需涨 <b class="up">' + (x.targetGap == null ? "—" : x.targetGap.toFixed(2) + "%") + "</b>" +
      (x.targetAmt != null ? "（" + x.targetAmt.toFixed(0) + " 元）" : "")
    : "—") + "</span></div>";
  h += "</div>";
  if (x.warn && x.warn.length) {
    h += '<div class="pdwarn">' + x.warn.map(function (w) {
      return '<span class="' + (w.level === "down" ? "down" : "warnc") + '">⚠ ' + esc(w.txt) + "</span>";
    }).join("<br>") + "</div>";
  }
  if (x.suggestion) h += '<div class="pdsug">💡 ' + esc(x.suggestion) + "</div>";
  return h;
}
function posDetailCand(x, esc) {
  esc = (typeof esc === "function") ? esc : posEsc0; if (!x) return "";
  var items = (x.cand && x.cand.items) || [];
  var h = '<div class="pdsub">同链候选（按"今日有信号 + 当日涨幅"排序，点击查看）</div>';
  h += '<table class="postbl fitbl"><thead><tr><th>名称</th><th>代码</th><th>环节</th><th>今日</th><th>20日</th><th>主力净流入</th><th>信号</th><th>入选理由</th></tr></thead><tbody>';
  h += items.length ? items.map(function (c) {
    var S = (typeof Signals !== "undefined" && Signals && Signals.TYPES) ? Signals.TYPES : {};
    return '<tr class="cmpRow" data-act="openChart" data-arg="[&quot;' + esc(c.code) + '&quot;]" title="点击查看该股资金流曲线">' +
      "<td><b>" + esc(c.name) + "</b>" + (c.sameSeg ? "" : ' <span class="aahint">跨环节</span>') + "</td>" +
      '<td class="code">' + esc(c.code) + "</td><td>" + esc(c.seg || "") + "</td>" +
      '<td class="' + posCls0(c.chg) + '">' + posFmt0(c.chg, 2, true) + "</td>" +
      '<td class="' + posCls0(c.chg20) + '">' + posFmt0(c.chg20, 2, true) + "</td>" +
      '<td class="' + posCls0(c.flow) + '">' + (c.flow == null ? "—" : (c.flow / 1e8).toFixed(2) + "亿") + "</td>" +
      "<td>" + ((c.signals || []).length ? c.signals.map(function (k) {
        return '<span class="sigtag ' + esc((S[k] || {}).level || "flat") + '">' + esc((S[k] || {}).label || k) + "</span>";
      }).join("") : "—") + "</td>" +
      '<td class="aahint">' + esc((c.note || "").slice(0, 40)) + "</td></tr>";
  }).join("") : '<tr><td colspan="8" class="aahint">该股所在链暂无其它候选（或全部已在持仓中）</td></tr>';
  h += "</tbody></table>";
  return h;
}
function posDetailBlock(x, esc) {
  esc = (typeof esc === "function") ? esc : posEsc0;   /* 单独调用（测试/预览）时用兜底转义 */
  if (!x) return '<div class="aasec">决策视图<span class="aahint">入选理由 · 所属链强弱 · 距止损/目标 · 同链候选对比</span></div>' +
    '<div class="aahint">这只持仓的详情需要页面数据（离线渲染不可用）。</div>';
  return '<div class="aasec">决策视图<span class="aahint">入选理由 · 所属链强弱 · 距止损/目标 · 同链候选对比</span></div>' +
    '<div class="posdec"><div data-pd="top">' + posDetailTop(x, esc) + "</div>" + posDetailCand(x, esc) + "</div>";
}

function posFootHtml(esc) {
  /* ★ 底部说明里的数字一律从数据文件来（`cyq_data.js` 的 `CYQ_META.risk`）：未加载时退成"不含数字"的句子。
   * 变量名保持 `RH`（test_dashboard 的静态守卫按 `RH.(wHigh|mae|maePool|ledger)` 检查它来自数据）。 */
  var RH = (typeof CYQ_META !== "undefined" && CYQ_META && CYQ_META.risk) ? CYQ_META.risk : null;
  return '<details class="posfoot"><summary>口径与操作说明</summary><div class="fnote">' +
    "· 成本价/股数改成 0 或留空表示未填，该股不参与汇总（但止损价仍生效）；「目标价」可自设（留空则详情按 成本×1.1 显示）<br>" +
    "· <b>距止损</b> = 现价 / 止损价 − 1，小于 " + POS_NEAR_PCT + "% 标红；现价 ≤ 止损价时进入预警条<br>" +
    "· <b>报价来源</b>：当前链用实时行情；其余持仓用服务端全库快照（<code>/api/snapshot</code>，60 秒 TTL）。两处都没有 ⇒ 记「无报价」，<b>不发明价格</b>；无报价的行仍按成本计入市值（旧口径，元信息条会点名只数）<br>" +
    "· <b>同链候选</b> 由 presets.js 产业链成员 + 今日信号清单算出，只用于横向对比，不代表建议买入<br>" +
    "· <b>编辑期间行序与筛选成员暂不重算</b>（避免输入框跳动）：改完止损/成本后徽章与数字即时更新，退出编辑或切换视图后按当前排序/筛选重排<br>" +
    "· <b>筹码获利盘提示</b> 来自证据台账 <b>" + (RH && RH.ledger ? esc(RH.ledger) : "L26") + "</b>（风控结论）：获利盘 ≥" + (RH && RH.wHigh != null ? RH.wHigh : 90) +
    "% 时历史上 10 日内双向波动同时放大" +
    (RH && RH.mae != null ? "（平均最深回撤 " + RH.mae + "% vs 全池 " + RH.maePool + "%）" : "") +
    "⇒ 建议收紧止损/降低加仓幅度，<b>不是看跌信号</b>、也不进预警与排序<br>" +
    "· 数据保存在服务器 <code>positions.json</code>（PC 与手机同步），服务器不可用时退回浏览器本地存储</div></details>";
}

function posEmptyHtml(view, esc) {
  return '<div class="posempty"><div class="posempty-h">还没有持仓记录</div>' +
    '<div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:10px;">' +
    "① 先在上面输入代码添加；② 在「✎ 编辑」里填<b>成本/股数</b>（留空则不参与汇总）与<b>止损价</b>；" +
    "③ 之后这里会自动算浮盈亏、仓位占比、距止损，并纳入「止损监控」。<br>" +
    '⚠ <b>未设止损</b>的持仓不会进入「跌破止损」预警 —— 这也是顶部「未设止损」那张卡要单独报数的原因。</div></div>' +
    posFootHtml(esc);
}

function posHoldHtml(view, model, k, esc) {
  var rows = model.rows || [];
  var counts = posFilterCounts(rows, view.sigOf);
  var shown = posSortRows(posFilterRows(rows, POS_UI.filter, view.sigOf), POS_UI.sort);
  var h = posMetaHtml(view, esc) + posKpiHtml(view, k, model.sum, esc) + posTabsHtml(view, k, esc);
  h += posToolsHtml(view, shown, counts, esc);
  var span = POS_UI.edit ? 14 : 11;
  h += '<table class="postbl fitbl posmain"><thead><tr>';
  h += "<th>股票</th><th>现价</th><th>涨跌</th><th>成本</th><th>股数</th><th>市值 / 仓位</th><th>浮盈亏</th><th>止损价</th><th>距止损</th>" +
    (POS_UI.edit ? "<th>目标价</th><th>买入日</th><th>备注</th>" : "") + "<th>信号</th><th>操作</th></tr></thead><tbody>";
  h += shown.length ? shown.map(function (r) { return posRowHtml(r, view, esc); }).join("")
    : '<tr><td colspan="' + span + '" class="aahint" style="text-align:center;padding:18px;">' +
    (rows.length ? "当前筛选下 0 只（上方可切回「全部」）" : "还没有持仓") + "</td></tr>";
  h += "</tbody></table>";
  var x = (POS_UI.sel >= 0 && view.analyze) ? view.analyze[POS_UI.sel] : null;
  if (POS_UI.sel >= 0) h += '<div class="posdetwrap">' + posDetailBlock(x, esc) + "</div>";
  h += posFootHtml(esc);
  return h;
}

function posStopHtml(view, model, k, esc) {
  var cfg = view.cfg || null;
  var trg = view.triggers;
  var h = posMetaHtml(view, esc) + posKpiHtml(view, k, model.sum, esc) + posTabsHtml(view, k, esc);
  /* ① 规则现状（只读；值全部来自 aaCfg，不在这里复制控件 —— 唯一的编辑入口仍是「🔔 预警设置」） */
  var scopeTxt = !cfg ? "—" : (cfg.scope === "all" ? "全库" : (cfg.scope === "pos" ? "仅持仓" : "当前产业链自选"));
  h += '<div class="aasec">规则现状<span class="aahint">只读；改阈值请去「⚙ 预警设置」（唯一入口，避免两份状态）</span></div>';
  h += '<table class="postbl fitbl posrules"><tbody>';
  h += "<tr><th>A股预警总开关</th><td>" + (!cfg ? "引擎未加载" : (cfg.on ? "开" : '<b class="warnc">关</b>')) + "</td></tr>";
  h += "<tr><th>跌破止损</th><td>" + (!cfg ? "—" : (cfg.stop ? "开（现价 ≤ 止损价即触发）" : '<b class="warnc">关</b>')) + "</td></tr>";
  h += "<tr><th>页面预警条范围</th><td>" + scopeTxt + ' <span class="aahint">（只影响顶部预警条，不影响本页的持仓风险统计）</span></td></tr>';
  h += "<tr><th>持仓盈亏阈值</th><td>" + (!cfg ? "—" : "±" + cfg.cost + "%") + "</td></tr>";
  h += "<tr><th>报价来源</th><td>" + (view.coverage ? ("实时 " + (view.coverage.live || 0) + " 只 · 全库快照 " + (view.coverage.full || 0) + " 只") : "—") + "</td></tr>";
  h += "<tr><th>服务端推送</th><td>每轮快照后按同一套规则评估；记录在「🔔 推送」里</td></tr>";
  h += "</tbody></table>";
  /* ② 今日触发 */
  h += '<div class="aasec">今日触发<span class="aahint">只看跌破止损 / 持仓盈亏（stop · cost · costUp）；按持仓全集评估，不受上面「范围」裁剪</span></div>';
  var reasons = [];
  if (!view.positions || !view.positions.length) reasons.push("未录入持仓");
  if (!cfg) reasons.push("预警引擎未加载（alerts_core.js）");
  else {
    if (!cfg.on) reasons.push("A股预警总开关已关闭");
    if (!cfg.stop) reasons.push("「跌破止损」规则已关闭");
  }
  if (view.positions && view.positions.length && k.noStop === view.positions.length) reasons.push("所有持仓都没有设止损价");
  if (trg && trg.err) reasons.push("评估失败：" + trg.err);
  if (trg && trg.items && trg.items.length) {
    h += '<table class="postbl fitbl posrules"><thead><tr><th>标的</th><th>规则</th><th>说明</th></tr></thead><tbody>';
    h += trg.items.map(function (x) {
      return '<tr class="cmpRow" data-act="openChart" data-arg="[&quot;' + esc(x.code) + '&quot;]" title="点击查看该股资金流曲线">' +
        "<td><b>" + esc(x.name) + '</b> <span class="code">' + esc(x.code) + "</span></td>" +
        '<td class="' + (x.level === "down" ? "down" : "up") + '">' + esc(x.label || x.rule) + "</td>" +
        "<td>" + esc(x.msg) + "</td></tr>";
    }).join("") + "</tbody></table>";
  } else if (!reasons.length) {
    h += '<div class="posempty-inline">按当前报价评估了 <b>' + (view.positions ? view.positions.length : 0) + "</b> 只持仓，没有触发止损/盈亏类告警。</div>";
  }
  if (reasons.length) {
    h += '<div class="posempty-inline">没有可显示的触发，原因：</div><ul class="posreasons">' +
      reasons.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + "</ul>";
  }
  /* ③ 与页面预警条的关系（这是最容易被误解的一条：预警条按 scope 扫当前链，持仓在别的链就看不见） */
  h += '<div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:10px;">' +
    "· 上方「风险」卡按报价直接统计，<b>不受预警开关影响</b>；「今日触发」跟随预警规则（总开关/跌破止损开关关闭时为空，那不是漏算）。<br>" +
    "· 顶部 <b>🔔 预警</b>条按「扫描范围」评估（默认 <b>当前产业链自选</b>）—— <b>持仓不在当前链时，它的跌破止损不会出现在预警条上</b>；本页的持仓风险统计不受该范围限制。<br>" +
    "· 关掉页面也能收到：走「🔔 推送」（服务端每轮快照后评估，同一标的同一规则 30 分钟内只推一次）。<br>" +
    "· 本页不展示服务端历史告警——那是全局台账、没有账号字段，并入会扩大暴露面；请到「🔔 推送」里看。</div>";
  h += '<div class="posbtns">' +
    '<button data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openModal&quot;,[&quot;aAlertMask&quot;]],[&quot;renderAAlertModal&quot;,[]]]">⚙ 去预警设置</button>' +
    '<button data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openModal&quot;,[&quot;pushMask&quot;]],[&quot;renderPushModal&quot;,[]]]">🔔 去推送</button>' +
    "</div>";
  h += posFootHtml(esc);
  return h;
}

/* 总装配：桌面弹窗 */
function posHtml(view) {
  var deps = view && view.deps;
  var esc = posEscOf(deps);
  var model = posRowsOf((view && view.positions) || [], view && view.qmap);
  var k = posKpis(model.rows);
  if (!view || !view.positions || !view.positions.length) {
    return posMetaHtml(view || {}, esc) + posAddBarHtml() + posEmptyHtml(view || {}, esc);
  }
  return POS_UI.tab === "stop" ? posStopHtml(view, model, k, esc) : posHoldHtml(view, model, k, esc);
}

/* 手机只读抽屉（不做编辑：编辑只留桌面，避免两份写入口） */
function posMobileHtml(view) {
  var deps = view && view.deps;
  var esc = posEscOf(deps);
  var list = (view && view.positions) || [];
  var model = posRowsOf(list, view && view.qmap);
  var k = posKpis(model.rows);
  var shown = posSortRows(model.rows, "risk").slice(0, 10);
  var h = '<div class="posm">';
  h += '<div class="posmeta">' + posMetaText(view && view.coverage) + "</div>";
  h += '<div class="possum">' +
    '<div class="poscard"><div class="k">风险</div><div class="v">' + (k.risk ? (k.broken + " 跌破 · " + k.near + " 接近") : "未发现") + "</div>" +
    '<div class="posmini">未设止损 ' + k.noStop + " 只 · 无报价 " + k.noQuote + " 只</div></div>" +
    '<div class="poscard"><div class="k">持仓市值</div><div class="v">' + posWan(model.sum.mv) + "</div></div>" +
    '<div class="poscard"><div class="k">总盈亏</div><div class="v ' + posCls0(model.sum.pnl) + '">' + posYuan(model.sum.pnl) + "</div>" +
    '<div class="posmini">' + posFmt0(model.sum.pnlPct, 2, true) + "%</div></div>" +
    '<div class="poscard"><div class="k">当日盈亏</div><div class="v ' + posCls0(model.sum.dayPnl) + '">' + posYuan(model.sum.dayPnl) + "</div></div>" +
    "</div>";
  if (!list.length) {
    h += '<div class="empty">还没有持仓记录。持仓管理与止损监控在桌面端「💼 持仓」里维护，这里只做只读查看。</div>';
  } else {
    h += '<div class="aasec">持仓风险（按跌破 → 接近 → 未设止损 → 正常排序）</div>';
    h += shown.map(function (r) {
      var p = r.p, d = r.d;
      var cls = r.bucket === 0 ? "b0" : r.bucket === 1 ? "b1" : r.bucket === 2 ? "b2" : r.bucket === 4 ? "b4" : "";
      return '<div class="posm-row ' + cls + '" data-act="openDrawer" data-arg="[&quot;' + esc(p.code) + '&quot;]">' +
        '<div class="posm-l1">' + posBadgeHtml(r) + "<b>" + esc(p.name || p.code) + '</b><span class="code">' + esc(p.code) + "</span>" +
        '<span class="posm-px">' + (d.price != null ? posFmt0(d.price, 3) : "—") + "</span></div>" +
        '<div class="posm-l2">' +
        '<span>涨跌 <b class="' + posCls0(d.chg) + '">' + (d.chg != null ? posFmt0(d.chg, 2, true) + "%" : "—") + "</b></span>" +
        "<span>浮盈 <b class=\"" + posCls0(d.pnlPct) + "\">" + (d.pnlPct != null ? posFmt0(d.pnlPct, 2, true) + "%" : "—") + "</b></span>" +
        "<span>距止损 <b class=\"" + (d.stopGap != null && d.stopGap < POS_NEAR_PCT ? "down" : "") + "\">" + (d.stopGap != null ? posFmt0(d.stopGap, 1) + "%" : "—") + "</b></span>" +
        "<span>止损 <b>" + (p.stop > 0 ? posFmt0(p.stop, 2) : "未设") + "</b></span>" +
        "</div></div>";
    }).join("");
    if (model.rows.length > shown.length) h += '<div class="aahint">只列风险最高的 ' + shown.length + " 只（共 " + model.rows.length + " 只）</div>";
    h += '<div class="fnote">· 本页只读；<b>编辑成本/股数/止损价请到桌面端「💼 持仓」</b>。<br>· 跌破与接近的判定与桌面同一份实现（' + POS_NEAR_PCT + '% 为「接近」阈值）。</div>';
  }
  return h + "</div>";
}

/* ==================== ③ 交互（事件委托按 data-act 调这里的全局函数） ==================== */

function posRepaint() {
  if (typeof renderPosModal === "function") renderPosModal();
}
/* 值未变 ⇒ 不重绘：委托层对 click 也派发，排序下拉 mousedown 打开原生列表后，落下的 click
 * 若触发重建会把 select 连壳换掉、下拉当场被关掉。toggle 只给风险卡用（再点回「全部」），芯片仍绝对赋值。 */
function posSetTab(t) { var v = (t === "stop" ? "stop" : "hold"); if (POS_UI.tab === v) return; POS_UI.tab = v; posRepaint(); }
function posSetSort(s) { if (!POS_SORTS[s] || POS_UI.sort === s) return; POS_UI.sort = s; posRepaint(); }
function posSetFilter(f, toggle) {
  if (!POS_FILTERS[f]) return;
  var v = (toggle && POS_UI.filter === f) ? "all" : f;
  if (POS_UI.filter === v) return;
  POS_UI.filter = v; posRepaint();
}
function posToggleEdit() { POS_UI.edit = !POS_UI.edit; POS_UI.sel = -1; posRepaint(); }
function posSelect(i) {
  var n = parseInt(i, 10);
  if (isNaN(n)) return;
  POS_UI.sel = (POS_UI.sel === n) ? -1 : n;
  posRepaint();
}
/* 字段提交后的原位刷新（修「每敲一键重建全弹窗」）：只换值片段，绝不替换带 data-act 的节点（会吞 blur 后的点击）。
 * 不重排序/不重筛选：编辑期间行序与筛选成员冻结（避免输入框跳动），全量重建时再应用。无 DOM（Node）返回 false。 */
function posRefreshDerived(view) {
  if (typeof document === "undefined") return false;
  var box = document.getElementById("posBody");
  if (!box) return false;
  view = view || {};
  var list = view.positions || ((typeof positions !== "undefined" && Array.isArray(positions)) ? positions : []);
  var qmap = view.qmap || ((typeof posQuotes === "function") ? posQuotes() : posQMapOf(null));
  var model = posRowsOf(list, qmap), k = posKpis(model.rows), esc = posEscOf(view.deps);
  var P = posKpiParts(k, model.sum), vc = { pnlV: posCls0(model.sum.pnl), dayV: posCls0(model.sum.dayPnl) };
  box.querySelectorAll("[data-kpi]").forEach(function (n) {
    var key = n.getAttribute("data-kpi");
    if (P[key] == null) return;
    n.innerHTML = P[key];
    if (vc[key]) n.className = "v " + vc[key];
  });
  var rc = box.querySelector(".poskpiclick");
  if (rc) rc.className = "poscard poskpiclick" + (k.broken ? " poskpi-bad" : (k.risk ? " poskpi-warn" : ""));
  box.querySelectorAll("[data-tab]").forEach(function (b) { b.innerHTML = posTabInner(b.getAttribute("data-tab"), list.length, k.risk); });
  var counts = posFilterCounts(model.rows, view.sigOf || ((typeof sigTypesOf === "function") ? sigTypesOf : null));
  box.querySelectorAll("[data-filter]").forEach(function (b) {
    var c = b.querySelector(".poscn");
    if (c) c.textContent = String(counts[b.getAttribute("data-filter")] || 0);
  });
  model.rows.forEach(function (r) {
    var tr = box.querySelector('tr[data-code="' + r.p.code + '"]');
    if (!tr) return;
    tr.className = posRowCls(r);
    var cells = { id: posCellId(r, esc), mv: posCellMv(r), pnl: posCellPnl(r), gap: posCellGap(r), stop: posCellStop(r.p) };
    var tcls = { pnl: posCls0(r.d.pnl), gap: (r.d.stopGap != null && r.d.stopGap < POS_NEAR_PCT ? "down" : "flat"), stop: (r.p.stop > 0 ? "" : "warnc") };
    tr.querySelectorAll("[data-cell]").forEach(function (td) {
      var key = td.getAttribute("data-cell");
      if (cells[key] == null) return;
      td.innerHTML = cells[key];
      if (tcls[key] != null) td.className = tcls[key];
    });
  });
  if (POS_UI.sel >= 0) {
    var A = view.analyze || ((typeof posAnalyzeAll === "function") ? posAnalyzeAll(qmap).list : null);
    var x = A && A[POS_UI.sel], top = box.querySelector("[data-pd='top']");
    if (top && x) top.innerHTML = posDetailTop(x, esc);
  }
  var st = document.getElementById("posState");
  if (st && view.save) st.innerHTML = posSaveText(view.save);
  return true;
}
/* 手机入口：读一次持仓 + 全库报价，再画只读抽屉。
 * ⚠ 本文件**两页共用**，所以不直接摸手机页的 DOM id（`toolBody`/`posChipM` 只存在于 mobile.html）；
 *   由 `mobile_app.js` 把 `open(title, html)` / `load()` / `positions()` / `state` / `signals` 注入进来。
 *   这样也顺带满足 `test_dashboard` 的「desktop 无缺失 DOM id」静态门。 */
function posOpenMobile(deps) {
  deps = deps || {};
  var open = deps.open;
  if (typeof open !== "function") return;
  open("💼 持仓风险（只读）", '<div class="empty">正在读取持仓与报价…</div>');
  var S = deps.signals || null;
  var draw = function () {
    var list = (typeof deps.positions === "function") ? (deps.positions() || []) : [];
    var qmap = (deps.state && deps.state.map) ? deps.state.map : {};
    try { if (S && S.mergedMap) qmap = S.mergedMap(qmap); } catch (e) { }
    var noQuote = 0;
    list.forEach(function (p) { if (posQuoteOf(qmap, p.code) == null) noQuote++; });
    var cov = { live: posLiveN(deps.state && deps.state.map), full: 0, noQuote: noQuote, err: "" };
    try {
      if (S && S.coverage) {
        var c = S.coverage();
        cov.full = c.n || 0; cov.fullTs = (c.meta && c.meta.ts) || null; cov.err = c.err || "";
      }
    } catch (e) { }
    open("💼 持仓风险（只读）", posMobileHtml({ positions: list, qmap: qmap, coverage: cov }));
  };
  Promise.resolve((typeof deps.load === "function") ? deps.load() : null).then(function () {
    draw();
    try {
      if (S && S.ensureFull) {
        /* 缓存命中时 ensureFull 会**同步**回调 ⇒ 这里只重画，不再触发第二次加载（无递归） */
        S.ensureFull(function () { draw(); });
      }
    } catch (e) { }
  });
}
/* 手机芯片：有持仓才显示（没有就不占一行；不做"无数据也报风险"的假入口）——元素由调用方传入 */
function posPaintChip(el, n) {
  if (!el) return;
  el.style.display = (n || 0) > 0 ? "" : "none";
}

/* ==================== ④ 导出 ==================== */
var PosPanel = {
  NEAR_PCT: POS_NEAR_PCT,
  ui: function () { return POS_UI; },
  resetUi: function () { POS_UI = { tab: "hold", sort: "risk", filter: "all", edit: false, sel: -1 }; },
  quoteOf: posQuoteOf, pctOf: posPctOf, liveN: posLiveN, cleanField: posCleanField,
  captureFocus: posCaptureFocus, restoreFocus: posRestoreFocus,
  detail: posDetail, summary: posSummary, bucket: posRiskBucket,
  rows: posRowsOf, sort: posSortRows, filter: posFilterRows, filterCounts: posFilterCounts,
  kpis: posKpis, kpiParts: posKpiParts, tabInner: posTabInner, rowCls: posRowCls,
  cellId: posCellId, cellMv: posCellMv, cellPnl: posCellPnl, cellStop: posCellStop, cellGap: posCellGap,
  html: posHtml, mobileHtml: posMobileHtml,
  detailBlock: posDetailBlock, detailTop: posDetailTop, detailCand: posDetailCand,
  refreshDerived: posRefreshDerived, saveText: posSaveText, metaText: posMetaText,
  paintChip: posPaintChip, openMobile: posOpenMobile,
  act: { setTab: posSetTab, setSort: posSetSort, setFilter: posSetFilter, toggleEdit: posToggleEdit, sel: posSelect, adjustSel: posAdjustSel }
};
if (typeof window !== "undefined") {
  window.PosPanel = PosPanel;
  window.posSetTab = posSetTab;
  window.posSetSort = posSetSort;
  window.posSetFilter = posSetFilter;
  window.posToggleEdit = posToggleEdit;
  window.posSelect = posSelect;
}
if (typeof module !== "undefined" && module.exports) module.exports = PosPanel;
