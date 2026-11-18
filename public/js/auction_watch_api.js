/* =============================================================================
 * auction_watch_api.js — 竞价关注池的跨页面最小 API
 *
 * 用途：让 storage_dashboard.html（看板主页）和 auction.html（竞价页）
 *       都能往同一个 localStorage key 写入关注代码并触发服务端同步。
 *
 * 导出：window.AuctionWatchAPI = { add(code), remove(code), list(), has(code) }
 *       window.aucAddFromDash(code)  ← 兼容 render_table.js data-act 调用
 * ==========================================================================*/
"use strict";

var AuctionWatchAPI = (function () {
  var KEY = "dsh_auction_watch";

  function _read() {
    try { var v = LS.getItem(KEY); if (v) return JSON.parse(v); } catch (e) {}
    return [];
  }
  function _write(arr) {
    try { LS.setItem(KEY, JSON.stringify(arr)); } catch (e) {}
  }
  function _sync(arr) {
    /* 防抖：600ms 内多次写只推一次 */
    if (_sync._t) clearTimeout(_sync._t);
    _sync._t = setTimeout(function () {
      _sync._t = null;
      try {
        fetch("/api/sync", {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: { auctionWatch: arr.slice() } })
        }).catch(function () {});
      } catch (e) {}
    }, 600);
  }
  function _norm(raw) {
    var c = String(raw || "").trim().replace(/[^0-9a-zA-Z]/g, "");
    c = c.replace(/^(sh|sz|bj)/i, "");
    while (c.length < 6) c = "0" + c;
    return c.length === 6 ? c : "";
  }

  function add(code) {
    code = _norm(code);
    if (!code) return false;
    var arr = _read();
    if (arr.indexOf(code) >= 0) return false;
    arr.push(code);
    _write(arr);
    _sync(arr);
    return true;
  }
  function remove(code) {
    code = _norm(code);
    if (!code) return false;
    var arr = _read();
    var i = arr.indexOf(code);
    if (i < 0) return false;
    arr.splice(i, 1);
    _write(arr);
    _sync(arr);
    return true;
  }
  function list() { return _read(); }
  function has(code) { return _read().indexOf(_norm(code)) >= 0; }

  return { add: add, remove: remove, list: list, has: has };
})();

window.AuctionWatchAPI = AuctionWatchAPI;

/* 兼容 render_table.js 的 data-act="aucAddFromDash" */
window.aucAddFromDash = function (code) { AuctionWatchAPI.add(code); };
