/* 顶部工作台切换器（2026-11-07）
 * 每页只放 <nav id="siteNav" data-page="dashboard|us|lhb|limitup">；
 * 这里渲染品牌 / 当前模块 / 一个「切换模块」按钮 + 卡片菜单。
 * 不是常驻四枚 tab：模块变多也不会横向滚动；打开后 1–4 直达、Esc 关闭。
 * 无内联 handler；所有链接都是普通 <a>，导航本身不依赖 JS（菜单需要 JS 展开）。
 */
(function () {
  "use strict";
  var ITEMS = [
    { id: "dashboard", href: "/storage_dashboard.html", icon: "▦", label: "产业链看板", desc: "A股 / 产业链 / 信号", k: "1", g: "看板" },
    { id: "picks", href: "/picks", icon: "📈", label: "选股连榜", desc: "短线 / 中线 / 作战单", k: "4", g: "看板" },
    { id: "us", href: "/us", icon: "🇺🇸", label: "隔夜美股", desc: "指数 / 链评估 / 映射", k: "2", g: "专题" },
    { id: "news", href: "/news", icon: "📰", label: "消息面", desc: "快讯 / 公告 / 参考连榜", k: "3", g: "专题" },
    { id: "lhb", href: "/lhb", icon: "🐲", label: "龙虎榜", desc: "机构净买 / 上榜明细", k: "5", g: "专题" },
    { id: "limitup", href: "/limitup", icon: "🔥", label: "涨停板", desc: "梯队 / 晋级 / 炸板", k: "6", g: "专题" },
    { id: "auction", href: "/auction", icon: "🔔", label: "竞价选股", desc: "自选竞价对比 / 尾盘H1H2", k: "7", g: "专题" }
  ];
  var mount = document.getElementById("siteNav");
  if (!mount) return;
  var page = mount.getAttribute("data-page") || "dashboard";
  var active = null;
  for (var i = 0; i < ITEMS.length; i++) if (ITEMS[i].id === page) active = ITEMS[i];
  if (!active) active = ITEMS[0];
  var isMac = /Mac|iPhone|iPad/.test(navigator.platform || "");
  var kbd = isMac ? "⌘K" : "Ctrl K";
  /* ★ 2026-12-01：7 个模块分两组建模（看板 = 每天开工的两页；专题 = 需要时跳过去的面板），
   *   菜单里加组标题 —— 此前 7 项平铺，"先看什么"只能靠读每行说明。id / URL / data-page 一律不变。 */
  var itemsHtml = "", lastG = "";
  ITEMS.forEach(function (it) {
    var on = it.id === active.id;
    if (it.g !== lastG) { lastG = it.g; itemsHtml += '<div class="navGroup" role="presentation">' + it.g + '</div>'; }
    itemsHtml += '<a class="navItem' + (on ? " active" : "") + '" role="menuitem" tabindex="-1" href="' + it.href +
      '" data-nav-id="' + it.id + '"' + (on ? ' aria-current="page"' : "") + '>' +
      '<span class="navItemIcon" aria-hidden="true">' + it.icon + '</span>' +
      '<span class="navItemBody"><b>' + it.label + '</b><small>' + it.desc + '</small></span>' +
      '<span class="navItemArrow" aria-hidden="true">→</span></a>';
  });
  mount.className = "siteNav";
  mount.innerHTML =
    '<div class="navInner">' +
      '<a class="navBrand" href="/storage_dashboard.html" aria-label="回产业链看板"><span class="navMark" aria-hidden="true">▦</span><span class="navBrandText">产业链监控</span></a>' +
      '<span class="navDivider" aria-hidden="true"></span>' +
      '<div class="navCurrent"><span class="navCurrentKicker">当前模块</span><span class="navCurrentName">' + active.icon + " " + active.label + '</span></div>' +
      '<div class="navActions">' +
        '<span class="navKbd" title="快捷键">' + kbd + '</span>' +
        '<button class="navSwitch" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="navMenu">' +
          '<span class="navSwitchIcon" aria-hidden="true">▦</span><span class="navSwitchText">切换模块</span><span class="navCaret" aria-hidden="true">▾</span>' +
        '</button>' +
      '</div>' +
      '<div class="navMenu" id="navMenu" role="menu" aria-label="切换工作台" hidden>' +
        '<div class="navMenuHead">切换工作台</div>' + itemsHtml +
        '<div class="navFoot">按 <kbd>1</kbd>–<kbd>' + ITEMS.length + '</kbd> 直达 · <kbd>Esc</kbd> 关闭</div>' +
      '</div>' +
    '</div>';
  var btn = mount.querySelector(".navSwitch");
  var menu = mount.querySelector(".navMenu");
  var items = Array.prototype.slice.call(mount.querySelectorAll(".navItem"));
  function open() {
    if (!menu.hidden) return;
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    var first = items.filter(function (x) { return x.classList.contains("active"); })[0] || items[0];
    if (first) first.focus();
  }
  function close(toBtn) {
    if (menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (toBtn) btn.focus();
  }
  function toggle() { menu.hidden ? open() : close(false); }
  btn.addEventListener("click", function (e) { e.stopPropagation(); toggle(); });
  document.addEventListener("click", function (e) { if (!mount.contains(e.target)) close(false); });
  document.addEventListener("keydown", function (e) {
    var mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === "k" || e.key === "K")) { e.preventDefault(); if (menu.hidden) open(); else close(true); return; }
    if (e.key === "Escape") { close(true); return; }
    if (menu.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      var cur = items.indexOf(document.activeElement);
      var next = e.key === "ArrowDown" ? (cur + 1) % items.length : (cur - 1 + items.length) % items.length;
      items[next].focus();
      return;
    }
    if (e.key >= "1" && e.key <= String(ITEMS.length)) {
      e.preventDefault();
      var it = ITEMS[+e.key - 1];
      if (it) location.href = it.href;
    }
  });
  items.forEach(function (a) {
    a.addEventListener("click", function () { close(false); });
    a.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); a.click(); } });
  });
})();
