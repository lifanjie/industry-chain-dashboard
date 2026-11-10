/* =============================================================================
 * focus_trap.js — 弹窗 / 抽屉的焦点陷阱（桌面与手机共用）
 *
 * 为什么单独一份：桌面 `.modal-mask` 与手机 `.drawer` 是两套 DOM/开关函数，但焦点行为
 * 应该只有一份实现。页面在**最后一个应用脚本之后**加载本文件（此时 openModal / openDrawer /
 * closeModal / closeDrawer 都已定义），由这里统一 patch：
 *   · 打开时记住触发元素，焦点移到容器内第一个可聚焦元素；
 *   · Tab / Shift+Tab 在容器内循环，不跑到页面背景；
 *   · 关闭时焦点回到触发元素。
 * 只接管可见的 `.modal-mask` / `.drawer`；没有可聚焦元素时不做任何事。
 * ==========================================================================*/
(function () {
  "use strict";
  if (window.__focusTrap) return;
  window.__focusTrap = true;
  var FOCUS = 'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  var last = null;
  function visibleBox() {
    var m = Array.prototype.slice.call(document.querySelectorAll(".modal-mask")).filter(function (x) { return getComputedStyle(x).display !== "none"; })[0];
    if (m) return m;
    return Array.prototype.slice.call(document.querySelectorAll(".drawer")).filter(function (x) { return getComputedStyle(x).display !== "none"; })[0] || null;
  }
  function focusFirst(el) {
    if (!el) return;
    var f = el.querySelector(FOCUS);
    if (f) setTimeout(function () { try { f.focus(); } catch (e) { } }, 0);
  }
  function patchOpen(name, targetOf) {
    var orig = window[name];
    if (typeof orig !== "function" || orig.__ft) return;
    var fn = function () {
      last = document.activeElement;
      var out = orig.apply(this, arguments);
      try { focusFirst(targetOf.apply(null, arguments)); } catch (e) { }
      return out;
    };
    fn.__ft = true;
    window[name] = fn;
  }
  function patchClose(name) {
    var orig = window[name];
    if (typeof orig !== "function" || orig.__ft) return;
    var fn = function () {
      var out = orig.apply(this, arguments);
      if (last && document.contains(last)) { try { last.focus(); } catch (e) { } }
      last = null;
      return out;
    };
    fn.__ft = true;
    window[name] = fn;
  }
  /* 手机 openModal(maskId, drawerId) / 桌面 openModal(maskId)；优先把焦点放进抽屉/弹窗本身。 */
  patchOpen("openModal", function (id, drawerId) { return (drawerId && document.getElementById(drawerId)) || document.getElementById(id); });
  /* 用 querySelector：`#drawer` 只存在于手机页；getElementById 会被桌面页的静态缺 id 守卫误报。 */
  patchOpen("openDrawer", function () { return document.querySelector("#drawer"); });
  patchClose("closeModal");
  patchClose("closeDrawer");
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Tab") return;
    var m = visibleBox();
    if (!m) return;
    var f = Array.prototype.slice.call(m.querySelectorAll(FOCUS)).filter(function (x) { return x.offsetParent !== null || x === document.activeElement; });
    if (!f.length) return;
    var a = f[0], b = f[f.length - 1], cur = document.activeElement;
    if (e.shiftKey && (cur === a || !m.contains(cur))) { e.preventDefault(); b.focus(); }
    else if (!e.shiftKey && (cur === b || !m.contains(cur))) { e.preventDefault(); a.focus(); }
  });
})();
