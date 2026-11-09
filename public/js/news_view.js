/* =============================================================================
 * news_view.js — 消息面 **唯一渲染实现**（2026-11-09 从 `dashboard_app.js` 的 `renderNewsModal`
 *   整段搬出；桌面弹窗已下线，现在服务于独立页 `/news`）
 *
 * 数据源：`GET /api/ai/news-board`（`news_archive.boardPayload`，轻量只读，不触发选股上下文）
 *         + `GET /api/ai/news-feed`（台账；由 `news_feed_view.js` 的 `attach()` 补进右栏）。
 *
 * 纪律（与原弹窗逐条一致）：消息面是 **E0 并列层** —— 不进记分卡、不改分、不改榜；
 *   页面只把「累计/存档/调整名单/明细/自动抓取/参考选股连榜」并列摆出来。
 *
 * 与旧实现的差别（都是本轮的设计决定）：
 *   ① 顶部 4 张 KPI 卡（累计 / 存档 / 调整名单 / 分页），第一屏给结论，不用先读表；
 *   ② 两栏布局：左「明细」右「调整名单」；自动抓取 + 参考连榜在下方整宽（手机上顺序 = 调整名单 → 明细 → 抓取）；
 *   ③ 行点击改为**深链** `/storage_dashboard.html?q=<code>`（与 `/us` 同一套协议，`us_link.js` 已消费），
 *      不再依赖 dashboard 的 `openChart` 弹窗（本页不加载 chart_view）；
 *   ④ 失败态说清是「哪一份读不到」，不整页白屏。
 * ==========================================================================*/
"use strict";
(function () {
  var escFn = (typeof esc === "function") ? esc
    : function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
  var LINK_BASE = "/storage_dashboard.html?q=";

  function kindTxt(k) {
    return (typeof window !== "undefined" && window.NewsFeedView && window.NewsFeedView.kindTxt)
      ? window.NewsFeedView.kindTxt(k) : (k || "news");
  }
  function linkOf(code) { return LINK_BASE + encodeURIComponent(String(code || "")); }

  /* 调整名单一行：整行是 <a>（深链），与新页"点股票回看板"的口径一致。
   * 少了 code 的条目不渲染成链接（"指不出的票"点了只会去空表）。 */
  function adjRow(x, clsName, label) {
    var code = String(x.code || "");
    var inner = '<span class="nm">' + escFn(x.name || "") + (code ? '<span class="code">' + escFn(code) + "</span>" : "") + "</span>" +
      '<span class="' + clsName + '">' + label + "</span>" +
      '<span class="tp">' + escFn((x.title || "").slice(0, 90)) + "</span>";
    return code ? '<a class="nvrow" href="' + linkOf(code) + '" title="回看板并筛选这只票">' + inner + "</a>"
      : '<div class="nvrow">' + inner + "</div>";
  }
  function adjBlock(title, arr, clsName) {
    var label = clsName === "up" ? "偏多" : (clsName === "down" ? "偏空" : "观察");
    if (!arr || !arr.length) return '<div class="aasec">' + title + '</div><div class="fempty">' + title + "：无</div>";
    var h = '<div class="aasec">' + title + "（" + arr.length + "）</div>";
    arr.slice(0, 20).forEach(function (x) { h += adjRow(x, clsName, label); });
    if (arr.length > 20) h += '<div class="why" style="padding:4px 2px;">仅显示前 20 条</div>';
    return h;
  }

  /** 渲染。`containerId` 缺省给 `newsRoot`；`opt.mobile` 用手机的表格类；`opt.force` 绕过缓存再取。 */
  async function render(containerId, opt) {
    var o = opt || {};
    var id = containerId || "newsRoot";
    var box = document.getElementById(id);
    if (!box) return false;
    box.innerHTML = '<div class="fempty">加载消息面…</div>';
    var NFV = window.NewsFilterView;
    var url = (NFV && NFV.buildUrl) ? NFV.buildUrl() : "/api/ai/news-board";
    var d;
    try {
      d = await fetch(url, { credentials: "same-origin", cache: "no-store" }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
    } catch (e) {
      box.innerHTML = '<div class="fempty">加载失败：' + escFn(String((e && e.message) || e)) + "</div>";
      return false;
    }
    if (!d || !Array.isArray(d.items)) { box.innerHTML = '<div class="fempty">消息面数据格式异常</div>'; return false; }

    var ar = d.archive || {};
    if (NFV && NFV.injectStyles) NFV.injectStyles();   /* 筛选栏/分页栏样式（08-11 拆到 news_filter_parts.js） */
    var adj = d.adjustment || { up: [], down: [], watch: [] };
    var up = adj.up || [], down = adj.down || [], watch = adj.watch || [];
    var total = d.count || 0;
    var pag = d.pagination || (NFV && NFV.state ? {
      page: NFV.state.page, pageSize: NFV.state.pageSize, total: total,
      totalPages: Math.max(1, Math.ceil(total / NFV.state.pageSize))
    } : null);

    /* ---------- ① KPI 4 格（沿用 .possum/.poscard，浅色/高对比自动跟随 dashboard.css） ---------- */
    var h = '<div class="possum">'
      + '<div class="poscard"><div class="k">消息面累计</div><div class="v">' + total + ' 条</div><div class="code">最新 ' + escFn(d.latestDate || "—") + "</div></div>"
      + '<div class="poscard"><div class="k">逐日存档</div><div class="v">' + (ar.days || 0) + ' 天</div><div class="code">' + (ar.canReplay ? "已可回放" : "需 ≥" + (ar.gate || 60) + " 天（还差 " + Math.max(0, (ar.gate || 60) - (ar.days || 0)) + " 天）") + "</div></div>"
      + '<div class="poscard"><div class="k">调整名单</div><div class="v">' + up.length + "↑ / " + down.length + "↓ / " + watch.length + '⊙</div><div class="code">最新交易日</div></div>'
      + '<div class="poscard"><div class="k">本页明细</div><div class="v">' + (d.items.length) + " / " + total + ' 条</div><div class="code">' + (pag ? "第 " + pag.page + " / " + pag.totalPages + " 页" : "分页未返回") + "</div></div>"
      + "</div>";

    /* ---------- ② 两栏：明细（左） / 调整名单（右） ---------- */
    h += '<div class="nv-grid">';
    h += '<section class="nv-main">';
    h += '<div class="aasec">🗞 消息明细（共 ' + total + " 条）</div>";
    if (NFV) h += NFV.filterBar(!!o.mobile);
    h += '<div id="newsDetailWrap">';
    h += NFV ? NFV.itemsTable(d.items, !!o.mobile, { linkBase: LINK_BASE }) + NFV.paginationBar(pag, total, !!o.mobile)
      : '<div class="fempty">暂无消息面（news_filter_view.js 未加载）</div>';
    h += "</div></section>";
    h += '<aside class="nv-side">';
    h += '<div class="aasec">📰 调整名单（' + escFn(d.latestDate || "—") + "，E0 只观察）</div>";
    h += adjBlock("偏多观察", up, "up");
    h += adjBlock("偏空观察", down, "down");
    h += adjBlock("观察/多空并存", watch, "flat");
    h += "</aside>";
    h += "</div>";

    /* ---------- ③ 自动抓取 + 🎯 参考选股连榜（共用视图补进来；读不到只影响自己这块） ---------- */
    h += '<section class="nv-feed" id="' + id + 'Feed"></section>';

    /* ---------- ④ 纪律 ---------- */
    h += '<div class="hwarn">⚠ 消息面是 <b>E0</b>（没进过本项目回测）：这里<b>只并列展示、不进分、不改榜</b>。'
      + "它能不能当因子，要等逐日存档攒够 " + (ar.gate || 60) + " 个交易日后走「先测量、再上线」。</div>";
    box.innerHTML = h;
    /* 页头"最新 …"由渲染方填（页壳只管按钮，不重复算口径） */
    var asof = document.getElementById("newsAsOf");
    if (asof) asof.textContent = "最新 " + (d.latestDate || "—") + " · 共 " + total + " 条";

    /* 让筛选/分页的 re-fetch 找到自己的容器与口径（news_filter_view 的唯一状态入口） */
    if (NFV && NFV.setOwner) NFV.setOwner(id, !!o.mobile, LINK_BASE);
    /* 自动抓取 + 参考连榜：把**已经取到的那一份** board 递进去，不重复打 /api/ai/news-board */
    if (window.NewsFeedView) window.NewsFeedView.attach(id + "Feed", { mobile: !!o.mobile, board: d });
    return true;
  }

  var api = { render: render, kindTxt: kindTxt, LINK_BASE: LINK_BASE };
  window.NewsView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
