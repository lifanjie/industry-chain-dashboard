/* =============================================================================
 * auction_colview.js — 竞价选股表「列预设」（★ 2026-12-02）
 *
 * 为什么要有它：27 列在 1920 下要横拖 53px、字号 125% 要拖 402px；而"现在该看哪几列"是随场景变的
 *   （盘前看竞价实时、盘中看判断数据）。这里只做**显示开关**：隐藏列，不动数据、不动排序、不发请求。
 *
 * 三档的键必须与 auction_app.js 的 `cols` 键一致；键名对不上时**只多显示、不隐藏**（宁可多一列，不许空白）。
 * 存量值非法 ⇒ 回落「标准」；默认档按宽度选（≤1100 → 精简），并存进 `dsh_auc_colset`。
 * ==========================================================================*/
(function () {
  "use strict";
  var KEY = "dsh_auc_colset";
  var PRESETS = {
    "精简": ["name", "price", "gapPct", "chgPct", "mainFlow", "grade", "daban", "signal", "limitStop", "cancelRate"],
    "标准": ["name", "openPx", "price", "gapPct", "chgPct", "mainFlow", "spark", "grade", "pos", "volRatio", "amount", "turnover", "daban", "signal", "limitStop", "cancelRate", "distLimit"],
    "全列": null
  };
  var cur = null, listeners = [];
  function read() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function write(v) { try { localStorage.setItem(KEY, v); } catch (e) { /* 隐私模式：只在本次会话生效 */ } }
  /** 当前档位：存量值非法 ⇒ 回落「标准」（绝不允许筛成空白）。 */
  function name() {
    if (cur && PRESETS.hasOwnProperty(cur)) return cur;
    var v = read();
    if (v && PRESETS.hasOwnProperty(v)) { cur = v; return v; }
    cur = (typeof innerWidth === "number" && innerWidth <= 1100) ? "精简" : "标准";
    return cur;
  }
  /** 从 `c-<key>` 类名取列键（表头与单元格都带这个类，见 auction_app.js 的 td()/th）。 */
  function keyOf(el) {
    var cl = el && el.classList; if (!cl) return null;
    for (var i = 0; i < cl.length; i++) { var c = cl[i]; if (c.length > 2 && c.indexOf("c-") === 0) return c.slice(2); }
    return null;
  }
  /** 按当前档位设显隐；table 取不到就静默返回（页面可能还没渲染）。 */
  function apply(table) {
    if (!table || !table.querySelectorAll) return;
    var keep = PRESETS[name()], set = null;
    if (keep) { set = {}; keep.forEach(function (k) { set[k] = 1; }); }
    Array.prototype.forEach.call(table.querySelectorAll("th,td"), function (el) {
      var k = keyOf(el); if (!k) return;
      el.style.display = (!set || set[k]) ? "" : "none";
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-colset]"), function (b) {
      if (b.classList) b.classList.toggle("on", b.getAttribute("data-colset") === name());
    });
    listeners.forEach(function (fn) { try { fn(name()); } catch (e) { /* 观察者自己的错不该拖垮表格 */ } });
  }
  /** 切换档位（页面用 `data-act="aucColSet"` 委托过来）。 */
  function aucColSet(n) {
    if (!PRESETS.hasOwnProperty(n)) return;
    cur = n; write(n); apply(document.querySelector(".auc-table"));
  }
  window.aucColSet = aucColSet;
  window.AuctionColView = { apply: apply, name: name, set: aucColSet, presets: Object.keys(PRESETS), onChange: function (fn) { listeners.push(fn); } };
})();
