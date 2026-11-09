/* =============================================================================
 * news_app.js — `/news` 消息面独立页的**页面壳**（2026-11-09）
 *
 * 职责只有四件（渲染本体在 `news_view.js`，本文件不拼任何业务 HTML）：
 *   ① 主题（theme_core 的唯一入口，与全站同键 dsh_theme）；
 *   ② 刷新按钮（重新取 /api/ai/news-board 与 news-feed 台账）；
 *   ③ 窄屏时用手机口径渲染（mtbl / 抽屉跳转），宽屏用桌面口径；
 *   ④ 启动一次渲染。
 *
 * 失败态由 NewsView 自己说清（哪种数据读不到），这里不吞错、也不假装成功。
 * ==========================================================================*/
"use strict";
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function applyTheme(t) {
    if (window.Theme) Theme.apply(t);
    var b = $("newsTheme");
    if (b) { b.textContent = t === "light" ? "🌙" : "☀️"; b.title = t === "light" ? "切到深色" : "切到浅色"; }
  }
  function isMobile() { return false; }   /* 本页始终用桌面表格类（.postbl.longtxt 自带换行；手机端横向滚动由 .nv-main 兜） */
  function load(force) {
    if (!window.NewsView) {
      var box = $("newsRoot");
      if (box) box.innerHTML = '<div class="fempty">news_view.js 未加载（检查 STATIC_ALLOW / 脚本顺序）</div>';
      return null;
    }
    return window.NewsView.render("newsRoot", { mobile: isMobile(), force: !!force });
  }

  applyTheme(window.Theme ? Theme.read() : "dark");
  var th = $("newsTheme");
  if (th) th.addEventListener("click", function () { applyTheme(Theme.toggle()); });
  var rf = $("newsRefresh");
  if (rf) rf.addEventListener("click", function () {
    rf.disabled = true; rf.textContent = "…";
    Promise.resolve(load(true)).then(function () { rf.disabled = false; rf.textContent = "↻ 刷新"; });
  });
  /* 不再按视口切换表格类：窄屏用 .nv-main 的横向滚动兜（切换表格类会让表格在两种样式间跳） */
  load(false);
})();
