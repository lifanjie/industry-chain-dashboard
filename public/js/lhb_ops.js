/* =============================================================================
 * lhb_ops.js — 龙虎榜页的「多日痕迹面板 + 工具栏操作」（2026-11-13 新增）
 *
 * 分工（与 lhb_app.js 的边界）：
 *   · 取数/筛选/排序仍全在 lhb_app.js；本文件**不重算任何口径**，只消费
 *     `S.data.lhb.hist`（服务端 `src/server/lhb_hist.js` 的唯一实现）。
 *   · 本文件负责三件事：① 多日痕迹面板；② 工具栏「清空筛选 / 复制 / 导出」；
 *     ③ KPI 卡点击 = 点对应的已绑定芯片（不复制 app 的筛选逻辑）。
 *   · 行点开详情仍走 `LhbDetail.open`（lhb_app.js 调 `onDrawer` 让我们追加一块）。
 *
 * 纪律：
 *   · 不猜数：`hist.ok=false` / `days<3` / 窗口内 0 条 三种情形各给**不同理由**，不画 0；
 *   · `streak` 有缺档时显示「≥N」（服务端给 `gap`），不把"缺档"说成"没上榜"；
 *   · 不写 localStorage、不 eval、不发请求；所有文本过 esc()。
 * ==========================================================================*/
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var mounted = false, state = null, rerender = null;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function yi(v) { var n = num(v); if (n == null) return "—"; var s = (n / 1e8).toFixed(2); return s === "-0.00" ? "0.00" : s; }
  function cls(v) { var n = num(v); return n == null ? "" : (n > 0 ? "up" : (n < 0 ? "down" : "flat")); }
  function tag(kind, text, title) { return "<span class='tag " + kind + "'" + (title ? " title='" + esc(title) + "'" : "") + ">" + esc(text) + "</span>"; }

  /* ---------------- 纯函数（套件在 vm 里直接调，不需要真实 DOM） ---------------- */
  /* KPI 卡 → 它等价于哪个已绑定控件（点芯片，而不是复制一份筛选实现）。
   * `__limitup__` = 不是筛选，而是跳去涨停板页（涨停家数是"背景"，不在本页筛）。 */
  var KPI = { count: "fltAll", net: "onlyNetBuy", org: "onlyOrg", zt: "__limitup__" };
  function kpiTarget(k) { return KPI[k] || null; }

  /** 今日榜单股 × 窗口痕迹：只留 `byCode` 命中的行（没命中 = 窗口内没记录，不补 0）。 */
  function histRowsOf(rows, hist, key) {
    if (!rows || !hist || !hist.ok || !hist.byCode) return [];
    var out = [];
    rows.forEach(function (r) { if (r && r.code && hist.byCode[r.code]) out.push({ row: r, h: hist.byCode[r.code] }); });
    var k = key || "n";
    out.sort(function (a, b) {
      if (k === "org") return ((b.h.org == null ? -Infinity : b.h.org) - (a.h.org == null ? -Infinity : a.h.org)) || (b.h.n - a.h.n);
      if (k === "net") return ((b.h.net == null ? -Infinity : b.h.net) - (a.h.net == null ? -Infinity : a.h.net)) || (b.h.n - a.h.n);
      return (b.h.n - a.h.n) || ((b.h.org == null ? -Infinity : b.h.org) - (a.h.org == null ? -Infinity : a.h.org));
    });
    return out;
  }
  /** 连续数文案：缺档时只说"至少 N"（服务端的 gap 标）。 */
  function streakText(h) {
    if (!h || h.streak == null) return "—";
    return (h.gap ? "≥" : "") + h.streak;
  }
  /** 覆盖口径：天数/起止/缺档/日历来源/坏档，一句说完（页面不另写一份）。 */
  function covText(hist) {
    if (!hist) return "多日存档未生成";
    if (!hist.ok) return hist.why || "多日存档不可用";
    var s = "窗口 = 存档内 " + hist.days + " 个交易日（" + esc(hist.from) + " ~ " + esc(hist.to) + "）· 不是固定 20 日";
    if (hist.gaps) s += " · 其中 " + hist.gaps + " 个交易日无存档（连续数在那里截断，显示「≥N」）";
    if (hist.calSrc === "archive") s += " · 交易日历不可用，按存档日计";
    if (hist.bad) s += " · 坏档 " + hist.bad + " 个已跳过";
    return s;
  }
  /** 空表理由：判不了 / 没存档 / 窗口内 0 条 必须分开说。 */
  function panelEmpty(hist, n) {
    if (!hist) return "多日存档未生成（data/lhb/ 里还没有同日龙虎榜存档）";
    if (!hist.ok) return hist.why || "多日存档不可用";
    if (!n) return "今日上榜股在窗口内都没有可统计的同日榜单记录";
    return "";
  }
  /** 有机构数据的天数（`orgN`）—— 累计机构净买只由这些天求和，别让读者以为是全窗口。 */
  function orgDaysText(h) { return h && h.orgN != null ? h.orgN + " 天有机构数据" : "机构数据 —"; }

  /* ---------------- 渲染：多日痕迹面板 ---------------- */
  function rowA(x) {
    var r = x.row, h = x.h;
    return "<tr data-code='" + esc(r.code) + "' tabindex='0' title='点击在下方榜单定位'>" +
      "<td class='c-name'>" + tag("chain", r.name || h.name || "—") + "<span class='hcode'>" + esc(r.code) + "</span></td>" +
      "<td class='c-n'><b>" + h.n + "</b></td>" +
      "<td class='c-streak' title='" + esc(h.gap ? "有交易日缺档 ⇒ 只能说至少这么多天" : "含当日、往前连续在榜的交易日数") + "'>" + streakText(h) + "</td>" +
      "<td class='c-last sub'>" + esc((h.last || "—").slice(5)) + "</td>" +
      "<td class='c-net " + cls(h.net) + "' title='" + esc("首末：" + (h.first || "—") + " ~ " + (h.last || "—")) + "'>" + (h.net == null ? "—" : yi(h.net)) + "</td>" +
      "<td class='c-org " + cls(h.org) + "' title='" + esc(orgDaysText(h)) + "'>" + (h.org == null ? "—" : yi(h.org)) + "</td>" +
      "<td class='c-today " + cls(r.net) + "'>" + yi(r.net) + "</td>" +
      "</tr>";
  }
  function rowB(x) {
    var on = x.onToday === true;
    return "<tr" + (on ? " data-code='" + esc(x.code) + "' tabindex='0' title='今日也在榜 · 点击定位'" : "") + ">" +
      "<td class='c-name'>" + tag(on ? "chain" : "lag", on ? "在榜" : "不在榜", on ? "今日榜单里有它" : "窗口内累计，但今日不在榜") +
      esc(x.name || "—") + "<span class='hcode'>" + esc(x.code) + "</span></td>" +
      "<td class='c-n'>" + x.n + "</td>" +
      "<td class='c-org " + cls(x.org) + "'>" + (x.org == null ? "—" : yi(x.org)) + "</td>" +
      "<td class='c-last sub'>" + esc((x.last || "—").slice(5)) + "</td>" +
      "</tr>";
  }
  function tableHtml(id, head, body, emptyText) {
    return "<div class='tblwrap histwrap'><table id='" + id + "' class='histtbl'><thead><tr>" +
      head.map(function (h) { return "<th class='" + h[0] + "'>" + h[1] + "</th>"; }).join("") +
      "</tr></thead><tbody>" + (body || ("<tr><td colspan='" + head.length + "' class='empty'>" + esc(emptyText) + "</td></tr>")) +
      "</tbody></table></div>";
  }
  function panelHtml(S) {
    var d = S && S.data;
    if (!d) return "<div class='empty'>加载中…</div>";
    if (!d.ok) return "<div class='empty'>没有数据（取数失败或未到发布日）</div>";
    var lb = d.lhb || {}, hist = lb.hist, rows = lb.rows || [];
    var list = histRowsOf(rows, hist, "n");
    var why = panelEmpty(hist, list.length);
    var aHead = [["c-name", "名称 / 代码"], ["c-n", "上榜次数"], ["c-streak", "连续"], ["c-last", "最近"],
      ["c-net", "累计净买(亿)"], ["c-org", "累计机构(亿)"], ["c-today", "今日净买(亿)"]];
    var bHead = [["c-name", "名称 / 代码"], ["c-n", "上榜"], ["c-org", "累计机构(亿)"], ["c-last", "最近"]];
    var aBody = list.map(rowA).join("");
    var bBody = (hist && hist.ok ? (hist.topOrg || []) : []).map(rowB).join("");
    return "<div class='hgrid'>" +
      "<div class='hblock'><div class='hsub'>今日上榜股 · 窗口内痕迹 <span class='sub'>点一行在下方榜单定位；累计机构只对有机构数据的天求和</span></div>" +
      tableHtml("histTblA", aHead, aBody, why) + "</div>" +
      "<div class='hblock'><div class='hsub'>窗口累计机构净买 Top 12 <span class='sub'>不限今日 · 只描述资金痕迹，不是推荐</span></div>" +
      tableHtml("histTblB", bHead, bBody, (hist && hist.ok) ? "窗口内没有带机构数据的上榜记录" : why) + "</div>" +
      "</div>";
  }

  /* ---------------- 抽屉里的「多日上榜」块 ---------------- */
  function sheet(items) {
    return "<div class='dgrid'>" + items.map(function (x) {
      return "<div class='dcell'><span>" + esc(x[0]) + "</span><b" + (x[2] ? " class='" + x[2] + "'" : "") + ">" + x[1] + "</b></div>";
    }).join("") + "</div>";
  }
  function onDrawer(row) {
    var body = $("dBody");
    if (!body || !row) return;
    var old = $("dHist");
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var hist = state && state.data && state.data.lhb && state.data.lhb.hist;
    var h = (hist && hist.ok && hist.byCode) ? hist.byCode[row.code] : null;
    var el = document.createElement("div");
    el.id = "dHist";
    if (!h) {
      el.innerHTML = "<h3>多日上榜</h3><div class='dnote'>" +
        esc(hist && !hist.ok ? (hist.why || "多日存档不可用") : "窗口内没有该股的同日榜单记录（不代表没上过榜：窗口只覆盖存档内的交易日）") + "</div>";
    } else {
      el.innerHTML = "<h3>多日上榜</h3>" + sheet([
        ["窗口内上榜", h.n + " 次", ""],
        ["连续在榜", streakText(h) + " 天", h.gap ? "sub" : ""],
        ["累计净买", (h.net == null ? "—" : (h.net > 0 ? "+" : "") + yi(h.net) + " 亿"), cls(h.net)],
        ["累计机构净买", (h.org == null ? "—" : (h.org > 0 ? "+" : "") + yi(h.org) + " 亿"), cls(h.org)],
        ["首次 / 最近", (h.first || "—").slice(5) + " / " + (h.last || "—").slice(5), ""],
        ["机构数据", h.orgN != null ? h.orgN + " / " + h.n + " 天" : "—", ""]
      ]) + "<div class='dnote' style='margin-top:6px'>" + esc(covText(hist)) + "</div>";
    }
    var foot = body.querySelector(".dfoot");
    if (foot) body.insertBefore(el, foot); else body.appendChild(el);
  }

  /* ---------------- 工具栏操作（点芯片 / 清空 / 导出） ---------------- */
  function flash(btn, text, back) {
    if (!btn) return;
    btn.textContent = text;
    setTimeout(function () { btn.textContent = back; }, 1400);
  }
  function locate(code) {
    var q = $("q");
    if (!q || !code) return;
    q.value = code;
    q.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function crossOn() {
    return ["crossZt", "crossZb"].some(function (id) { var b = $(id); return b && b.classList.contains("on"); });
  }
  function syncControls(S) {
    var any = !!(S && ((S.q || "") !== "" || (S.flt || "") !== "")) || crossOn();
    var c = $("btnClearFlt");
    if (c) c.hidden = !any;
    Array.prototype.forEach.call(document.querySelectorAll("[data-kpi]"), function (el) {
      var k = el.getAttribute("data-kpi"), on = false;
      if (S && k === "net") on = S.flt === "netBuy";
      else if (S && k === "org") on = S.flt === "orgBuy";
      else if (S && k === "count") on = !S.flt;
      el.classList.toggle("on", on);
    });
  }
  function clearAll() {
    var q = $("q");
    if (q && q.value) { q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); }
    var all = $("fltAll");
    if (all && !all.classList.contains("on")) all.click();
    ["crossZt", "crossZb"].forEach(function (id) { var b = $(id); if (b && b.classList.contains("on")) b.click(); });
  }
  function handleKpi(k) {
    var t = kpiTarget(k);
    if (t === "__limitup__") { location.href = "/limitup"; return; }
    var btn = t ? $(t) : null;
    if (!btn) return;
    btn.click();
    if (t === "fltAll") {
      var q = $("q");
      if (q && q.value) { q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); }
    }
  }
  function doExport(kind) {
    var tbl = $("lhbTbl"), TE = window.TableExport;
    if (!tbl || !TE) return;
    var rows = TE.tableRows(tbl);
    if (rows.length < 2) return;
    if (kind === "copy") {
      TE.copyText(TE.toTsv(rows)).then(function (ok) { flash($("btnCopy"), ok ? "✓ 已复制" : "✗ 复制失败", "⧉ 复制"); });
    } else {
      var day = (state && state.data && state.data.lhb && state.data.lhb.day) || "nodate";
      TE.download("lhb-" + day + "-" + TE.stamp() + ".csv", TE.csvWithBom(rows));
    }
  }

  /* ---------------- 事件（document 级委托：面板每次重画都不丢） ---------------- */
  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var kpi = t.closest("[data-kpi]");
    if (kpi) { handleKpi(kpi.getAttribute("data-kpi")); return; }
    var id = t.closest("button, a");
    if (id && id.id === "btnClearFlt") { clearAll(); return; }
    if (id && id.id === "btnCopy") { doExport("copy"); return; }
    if (id && id.id === "btnCsv") { doExport("csv"); return; }
    var tr = t.closest("#histBox tr[data-code]");
    if (tr) locate(tr.getAttribute("data-code"));
  }
  function onKey(e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    var t = e.target;
    if (!t || !t.closest) return;
    var kpi = t.closest("[data-kpi]");
    if (kpi) { e.preventDefault(); handleKpi(kpi.getAttribute("data-kpi")); return; }
    var tr = t.closest("#histBox tr[data-code]");
    if (tr) { e.preventDefault(); locate(tr.getAttribute("data-code")); }
  }

  /* ---------------- 对外 ---------------- */
  function render(S) {
    if (S) state = S;
    if (!state) return;
    syncControls(state);
    var box = $("histBox");
    if (box) box.innerHTML = panelHtml(state);
    if (window.LhbYouzi) window.LhbYouzi.render(state);   /* 今日游资席位（只读消费 lhb.youzi） */
    var note = $("histNote");
    if (note) {
      var dd = state.data;
      var hist = dd && dd.lhb && dd.lhb.hist;
      note.textContent = dd ? covText(hist) : "";
    }
  }
  function mount(opts) {
    if (mounted) return;
    state = (opts && opts.state) || null;
    rerender = (opts && opts.rerender) || null;
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    mounted = true;
    render(state);
  }

  window.LhbOps = { mount: mount, render: render, onDrawer: onDrawer,
    _pure: { kpiTarget: kpiTarget, histRowsOf: histRowsOf, streakText: streakText, covText: covText,
      panelEmpty: panelEmpty, orgDaysText: orgDaysText, panelHtml: panelHtml },
    _state: function () { return { mounted: mounted, state: state, rerender: rerender }; } };
})();
