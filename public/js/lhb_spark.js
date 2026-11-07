/* =============================================================================
 * lhb_spark.js — 龙虎榜/涨停板详情抽屉的「近30日 K线缩略图」（P2.3，2026-11-08 从 lhb_detail.js 拆出）
 *
 * 为什么单开：lhb_detail.js 贴死长度棘轮（只许拆分、不许加长）。本文件只做一件事：
 * 按 code 取 `/api/kline`（近30日收盘），画一条内联 SVG polyline —— 无外部图表库、CSP 安全。
 * 涨红跌绿走 CSS 类 .up/.down（用 --up/--down 变量），不写死 hex。
 * ==========================================================================*/
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }

  function sparkSvg(closes, w, h) {
    var n = (closes || []).length;
    if (n < 2) return "";
    var min = Math.min.apply(null, closes), max = Math.max.apply(null, closes), range = (max - min) || 1;
    var pts = closes.map(function (v, i) {
      return (2 + (i / (n - 1)) * (w - 4)).toFixed(1) + "," + (h - 2 - ((v - min) / range) * (h - 4)).toFixed(1);
    }).join(" ");
    var cls = closes[n - 1] >= closes[0] ? "up" : "down";
    return "<span class='" + cls + "'><svg width='" + w + "' height='" + h + "' viewBox='0 0 " + w + " " + h + "' preserveAspectRatio='none'><polyline points='" + pts + "' fill='none' stroke='currentColor' stroke-width='1.5'/></svg></span>";
  }
  function secidOf(code) { var c = String(code || ""); return (/^6/.test(c) ? "1." : "0.") + c; }

  var seq = 0;
  function load(row) {
    var s = ++seq;
    function show(msg) { var b = $("dSpark"); if (b) b.innerHTML = "<div class='dnote'>" + esc(msg) + "</div>"; }
    if (!row || !row.code) return show("无代码");
    fetch("/api/kline?secids=" + encodeURIComponent(secidOf(row.code)), { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (s !== seq) return;
        var it = j && j.list && j.list[0];
        if (!it || !it.closes || it.closes.length < 2) return show("走势取不到（停牌 / 新股 / 无数据）");
        var b = $("dSpark"); if (b) b.innerHTML = sparkSvg(it.closes, 280, 60);
      })
      .catch(function () { if (s === seq) show("走势取不到"); });
  }
  function reset() { seq++; }

  window.LhbSpark = { sparkSvg: sparkSvg, secidOf: secidOf, load: load, reset: reset };
})();
