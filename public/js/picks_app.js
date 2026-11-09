/* =============================================================================
 * picks_app.js — `/picks` 选股连榜独立页的**页面壳**（2026-11-09）
 *
 * 渲染本体在 `picks_view.js`（桌面弹窗下线后它同时供本页与手机端 PICKS tab 使用），
 * 本文件只做四件事：
 *   ① 深链 `?focus=short|mid|night|left|right|recent|research|all`（未知值回 all，不报错）；
 *   ② 页头一行 KPI（数据日 / 两榜只数 / 重叠率 / 验证等级）—— 监听 `picks:rendered` 事件填写，
 *      因为它由 `picks_view.js` 在每次重渲染后派发（数据可能来自静态包或盘中重算）；
 *   ③ 持仓：`positions.js` 的 `loadPositions()`（作战单按持仓分桶，服务端不碰）；
 *   ④ 主题与「重载数据」按钮。
 *
 * ⚠ 不引入 `chart_view.js`：它依赖看板弹窗 DOM 与 `allStocks()`；个股跳转走
 *   `/storage_dashboard.html?q=<code>` 深链（与 /us、/news 同一套协议）。
 * ==========================================================================*/
"use strict";
(function () {
  var $ = function (id) { return document.getElementById(id); };

  function applyTheme(t) {
    if (window.Theme) Theme.apply(t);
    var b = $("picksTheme");
    if (b) { b.textContent = t === "light" ? "🌙" : "☀️"; b.title = t === "light" ? "切到深色" : "切到浅色"; }
  }

  /* ---------- ① 深链 focus：在 pkBoot 的首轮渲染之前写入（pkFocus 是 picks_view 的全局） ---------- */
  var FOCUS_KEYS = (typeof PK_SEC_KEYS !== "undefined" && Array.isArray(PK_SEC_KEYS))
    ? PK_SEC_KEYS : ["all", "short", "mid", "night", "left", "right", "recent", "research"];
  function focusFromURL() {
    try {
      var f = (new URLSearchParams(location.search).get("focus") || "").trim();
      return FOCUS_KEYS.indexOf(f) >= 0 ? f : "";
    } catch (e) { return ""; }
  }
  var want = focusFromURL();
  if (want && want !== "all") { try { pkFocus = want; } catch (e) { } }

  /* ---------- ② 页头 KPI：数据日 / 两榜 / 重叠 / 验证等级（全部取自数据包，不在前端算口径） ---------- */
  function fillMeta() {
    var el = $("picksMeta");
    if (!el) return;
    var P = null;
    try { P = (typeof pkData !== "undefined" && pkData) ? pkData : ((typeof PICKS !== "undefined") ? PICKS : null); } catch (e) { }
    if (!P) { el.textContent = "数据未加载"; return; }
    var m = P.meta || {}, ts = P.tracks || {}, s = ts.short || {}, mi = ts.mid || {};
    var nOf = function (t) { return (t && t.today && Array.isArray(t.today.picks)) ? t.today.picks.length : null; };
    var ov = P.trackOverlap || {};
    var vl = P.verifyLevel || {};
    var bits = [];
    bits.push("数据日 " + (m.barsLast || "—"));
    if (nOf(s) != null || nOf(mi) != null) bits.push("短线 " + (nOf(s) == null ? "—" : nOf(s)) + " 只 / 中线 " + (nOf(mi) == null ? "—" : nOf(mi)) + " 只");
    if (ov.pct != null) bits.push("两榜重叠 " + (ov.both == null ? "—" : ov.both) + "/" + (ov.shortN == null ? "—" : ov.shortN) + "（" + ov.pct + "%）");
    if (vl.grade) bits.push("验证 " + vl.grade);
    el.textContent = bits.join(" · ");
  }

  applyTheme(window.Theme ? Theme.read() : "dark");
  var th = $("picksTheme");
  if (th) th.addEventListener("click", function () { applyTheme(Theme.toggle()); });

  var rl = $("picksReload");
  if (rl) rl.addEventListener("click", function () {
    if (typeof loadPicks !== "function") return;
    rl.disabled = true; rl.textContent = "…";
    loadPicks(true);
    setTimeout(function () { rl.disabled = false; rl.textContent = "↻ 重载数据"; }, 1200);
  });

  /* ---------- ③ 持仓 + 页头 KPI 接线 ---------- */
  document.addEventListener("picks:rendered", fillMeta);
  if (typeof loadPositions === "function") {
    /* 作战单按持仓分桶：先取持仓再重绘一次（取不到不影响其它块） */
    loadPositions().then(function () {
      if (typeof renderPicksModal === "function") renderPicksModal();
    }).catch(function () { });
  }
  fillMeta();
})();
