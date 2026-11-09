/* =============================================================================
 * news_filter_view.js — 消息面弹窗的筛选栏 + 分页栏（桌面/手机共用，2026-10-11）
 *
 * 为什么抽成一份：桌面 renderNewsModal() 与手机 openNewsM() 都要加筛选/分页，
 * 两边各写一份会让状态管理、URL 拼接、空结果措辞慢慢分叉。
 *
 * 职责：
 *   · 维护模块级状态 newsFilterState（kind/sentiment/impact/q/page/pageSize）
 *   · 渲染筛选栏 HTML（filterBar）与分页栏 HTML（paginationBar）
 *   · 渲染消息明细表（itemsTable）—— 只渲染当页 items，按日期分组
 *   · re-fetch 时只更新明细区 + 分页栏，不重绘顶部台账/调整名单/自动抓取
 *
 * 事件委托接线（CSP 强制，禁止内联 on*）：
 *   data-act="newsFilterChange" data-arg="[&quot;kind&quot;]"  → select change
 *   data-act="newsFilterInput"  data-arg="[]"                  → q input (debounced)
 *   data-act="newsPage"         data-arg="[&quot;prev&quot;]"  → 翻页
 *   data-act="newsFilterReset"  data-arg="[]"                  → 重置
 *
 * ⚠ 纪律：
 *   · kind/sentiment/impact 映射**只用 NewsFeedView.kindTxt**（不抄第二份）
 *   · 空结果说清原因（sigEmptyHint 纪律）
 *   · 未知筛选键放行（sigPass 纪律）
 * ==========================================================================*/
"use strict";
(function () {
  if (window.NewsFilterView) return;

  var esc = function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  };

  /* ---------- 状态 ---------- */
  /* owner / mobile / linkBase：2026-11-09 独立页 /news 复用本模块后加的。
   * 原先 refreshDetail 与事件处理**写死** `newsBody`/`toolBody`，页面换容器就静默失联；
   * 现在由渲染方 `setOwner()` 登记，取不到时回退到旧的两处默认值（手机 openNewsM 未改）。 */
  var state = { kind: "", sentiment: "", impact: "", q: "", page: 1, pageSize: 20, owner: "", mobile: null, linkBase: "" };
  var lastBoard = null;   /* 缓存首次全量 fetch 的 board（台账/调整名单用） */
  var debounceTimer = null;

  /** 登记"本次渲染的宿主"：容器 id / 是否移动口径 / 明细行是否用深链。 */
  function setOwner(containerId, mobile, linkBase) {
    state.owner = containerId || "";
    state.mobile = (mobile == null) ? null : !!mobile;
    state.linkBase = linkBase || "";
  }
  /** 当前宿主：页面用 setOwner 登记的那个，否则退回旧的两处默认（newsBody 桌面 / toolBody 手机）。 */
  function ownerOf() {
    if (state.owner) return state.owner;
    return (typeof document !== "undefined" && document.querySelector(".nfilt-m")) ? "toolBody" : "newsBody";
  }
  function isMob() {
    if (state.owner && state.mobile != null) return !!state.mobile;
    return typeof document !== "undefined" && !!document.querySelector(".nfilt-m");
  }

  /* ---------- 选项表（唯一实现，桌面/手机共用） ---------- */
  var KINDS = [
    ["", "全部类型"], ["news", "新闻"], ["announcement", "公告"], ["policy", "政策"],
    ["research", "研报"], ["rumor", "传闻"], ["industry", "行业"]
  ];
  var SENTIMENTS = [["", "全部方向"], ["bull", "看多"], ["bear", "看空"], ["neutral", "中性"]];
  var IMPACTS = [["", "全部影响"], ["high", "强"], ["mid", "中"], ["low", "弱"]];
  var PAGE_SIZES = [20, 50, 100];

  /* ---------- URL 构建 ---------- */
  function buildUrl() {
    var params = [];
    if (state.kind) params.push("kind=" + encodeURIComponent(state.kind));
    if (state.sentiment) params.push("sentiment=" + encodeURIComponent(state.sentiment));
    if (state.impact) params.push("impact=" + encodeURIComponent(state.impact));
    if (state.q) params.push("q=" + encodeURIComponent(state.q));
    params.push("page=" + state.page);
    params.push("pageSize=" + state.pageSize);
    return "/api/ai/news-board?" + params.join("&");
  }

  /* ---------- 筛选栏 HTML ---------- */
  function filterBar(mobile) {
    var selCls = mobile ? "nsel-m" : "nsel";
    var wrapCls = mobile ? "nfilt-m" : "nfilt";
    var h = '<div class="' + wrapCls + '">';
    /* kind */
    h += '<select class="' + selCls + '" data-act="newsFilterChange" data-arg="[&quot;kind&quot;]">';
    KINDS.forEach(function (kv) {
      h += '<option value="' + kv[0] + '"' + (state.kind === kv[0] ? " selected" : "") + ">" + kv[1] + "</option>";
    });
    h += "</select>";
    /* sentiment */
    h += '<select class="' + selCls + '" data-act="newsFilterChange" data-arg="[&quot;sentiment&quot;]">';
    SENTIMENTS.forEach(function (kv) {
      h += '<option value="' + kv[0] + '"' + (state.sentiment === kv[0] ? " selected" : "") + ">" + kv[1] + "</option>";
    });
    h += "</select>";
    /* impact */
    h += '<select class="' + selCls + '" data-act="newsFilterChange" data-arg="[&quot;impact&quot;]">';
    IMPACTS.forEach(function (kv) {
      h += '<option value="' + kv[0] + '"' + (state.impact === kv[0] ? " selected" : "") + ">" + kv[1] + "</option>";
    });
    h += "</select>";
    /* q */
    h += '<input class="' + selCls + '" type="text" placeholder="搜索标题/来源/备注" value="' + esc(state.q) + '"'
      + ' data-act="newsFilterInput" data-arg="[]"'
      + (mobile ? ' style="width:100%;margin-top:4px;"' : "") + ">";
    /* buttons */
    h += '<button class="nbtn" data-act="newsFilterReset" data-arg="[]">重置</button>';
    h += "</div>";
    return h;
  }

  /* ---------- 分页栏 HTML（2026-11-09 拆到 news_filter_parts.js：与状态无关，只吃入参） ---------- */
  function paginationBar(pag, total, mobile) {
    if (window.NewsFilterParts && window.NewsFilterParts.paginationBar) {
      return window.NewsFilterParts.paginationBar(pag, total, mobile, state.pageSize);
    }
    return "";   /* 部件未加载 ⇒ 不画分页栏（明细仍可看；不报错、不假装有） */
  }

  /* ---------- 消息明细表 HTML（纯函数，桌面/手机共用逻辑、不同 class） ----------
   * `opts.linkBase`（2026-11-09 独立页）：给了就用**深链**表示股票（`/storage_dashboard.html?q=`），
   * 行本身不再是可点委托（避免"页面上又去找 openChart 弹窗"）。不给 = 旧行为（桌面弹窗 / 手机抽屉）。 */
  function itemsTable(items, mobile, opts) {
    var o = opts || {};
    var linkBase = o.linkBase || "";
    var kTxt = function (k) {
      return (window.NewsFeedView && window.NewsFeedView.kindTxt) ? window.NewsFeedView.kindTxt(k) : (k || "news");
    };
    var sCls = function (s) { return s === "bull" ? "up" : (s === "bear" ? "down" : "flat"); };
    var sTxt = function (s) { return s === "bull" ? "看多" : (s === "bear" ? "看空" : "中性"); };
    var iTxt = function (i) { return i === "high" ? "强" : (i === "mid" ? "中" : "弱"); };
    var tblCls = mobile ? "mtbl" : "postbl";
    var emptyCls = mobile ? "empty" : "fempty";
    var nm = function (x) {
      var code = String(x.code || "");
      var inner = esc(x.name || "") + '<span class="code">' + esc(code) + "</span>";
      return (linkBase && code) ? '<a class="nvcode" href="' + linkBase + encodeURIComponent(code) + '">' + inner + "</a>" : inner;
    };
    var clickAct = mobile ? "openDrawer" : "@seq";
    var clickArg = function (code) {
      return mobile
        ? '[&quot;' + esc(String(code || "")) + '&quot;]'
        : '[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + esc(String(code || "")) + '&quot;]]]';
    };

    if (!items.length) {
      var reason = (state.kind || state.sentiment || state.impact || state.q)
        ? "当前筛选条件下无消息面 —— 试试放宽条件或重置"
        : "暂无消息面（AI 写入后自动出现在这里）";
      return '<div class="' + emptyCls + '">' + reason + "</div>";
    }
    var byDate = {};
    items.forEach(function (x) { (byDate[x.date] = byDate[x.date] || []).push(x); });
    var dates = Object.keys(byDate).sort().reverse();
    var h = "";
    dates.forEach(function (dt) {
      h += '<div class="aasec"' + (mobile ? ' style="margin-top:8px;font-size:12px;"' : ' style="font-size:12px"') + ">" + dt + "（" + byDate[dt].length + " 条）</div>";
      h += '<table class="' + tblCls + ' longtxt"><thead><tr>'
        + (mobile ? "<th>股票</th><th>方向</th><th>标题</th>" : "<th>股票</th><th>类型</th><th>方向</th><th>标题</th>")
        + "</tr></thead><tbody>";
      byDate[dt].forEach(function (x) {
        var attrs = (linkBase && x.code) ? "" : ' data-act="' + clickAct + '" data-arg="' + clickArg(x.code) + '" style="cursor:pointer"';
        h += "<tr" + attrs + "><td>" + nm(x) + "</td>";
        if (!mobile) h += '<td class="flat">' + esc(kTxt(x.kind)) + "</td>";
        h += '<td class="' + sCls(x.sentiment) + '">' + sTxt(x.sentiment) + "/" + iTxt(x.impact) + "</td>"
          + '<td>' + esc(x.title || "") + (x.note ? '<div style="font-size:11px;color:#8a94a6;margin-top:3px;line-height:1.5;">' + esc(x.note) + "</div>" : "") + "</td></tr>";
      });
      h += "</tbody></table>";
    });
    return h;
  }

  /* ---------- re-fetch 并更新明细区 ---------- */
  function refreshDetail(containerId, mobile) {
    var cid = containerId || ownerOf();
    var mob = (mobile == null) ? isMob() : !!mobile;
    var box = document.getElementById(cid);
    if (!box) return;
    var detailWrap = document.getElementById("newsDetailWrap");
    if (!detailWrap) return;
    detailWrap.innerHTML = '<div class="' + (mob ? "empty" : "fempty") + '">加载中…</div>';
    fetchJson(buildUrl(), 8000).then(function (d) {
      if (!d || !Array.isArray(d.items)) {
        detailWrap.innerHTML = '<div class="' + (mob ? "empty" : "fempty") + '">数据格式异常</div>';
        return;
      }
      var h = itemsTable(d.items, mob, { linkBase: state.linkBase });
      h += paginationBar(d.pagination, d.count, mob);
      detailWrap.innerHTML = h;
    }).catch(function (e) {
      detailWrap.innerHTML = '<div class="' + (mob ? "empty" : "fempty") + '">加载失败：' + esc(String((e && e.message) || e)) + "</div>";
    });
  }

  /* ---------- 事件处理函数（挂到 window，供 event_delegate 派发） ---------- */
  function onFilterChange(ev, el, args) {
    var key = args && args[0];
    if (!key || !(key in state)) return;
    state[key] = el.value || "";
    state.page = 1;   /* 筛选变更回到第一页 */
    refreshDetail(ownerOf(), isMob());
  }
  function onFilterInput(ev, el) {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      state.q = el.value || "";
      state.page = 1;
      refreshDetail(ownerOf(), isMob());
    }, 300);
  }
  function onPage(ev, el, args) {
    var dir = args && args[0];
    if (dir === "prev" && state.page > 1) state.page--;
    else if (dir === "next") state.page++;
    else return;
    refreshDetail(ownerOf(), isMob());
  }
  function onPageSize(ev, el) {
    var sz = parseInt(el.value, 10);
    if (sz && PAGE_SIZES.indexOf(sz) >= 0) {
      state.pageSize = sz;
      state.page = 1;
      refreshDetail(ownerOf(), isMob());
    }
  }
  function onFilterReset() {
    state.kind = ""; state.sentiment = ""; state.impact = ""; state.q = ""; state.page = 1; state.pageSize = 20;
    refreshDetail(ownerOf(), isMob());
  }

  /* ---------- 注入样式（只一次；2026-11-09 拆到 news_filter_parts.js，主题化后走 CSS 变量） ---------- */
  function injectStyles() {
    if (window.NewsFilterParts && window.NewsFilterParts.injectStyles) window.NewsFilterParts.injectStyles();
  }

  /* ---------- 公开 API ---------- */
  var api = {
    state: state,
    filterBar: filterBar,
    paginationBar: paginationBar,
    itemsTable: itemsTable,
    injectStyles: injectStyles,
    refreshDetail: refreshDetail,
    buildUrl: buildUrl,
    /* 2026-11-09：独立页登记宿主（容器 id / 移动口径 / 明细行是否走深链） */
    setOwner: setOwner,
    ownerOf: ownerOf
  };
  window.NewsFilterView = api;
  window.newsFilterChange = onFilterChange;
  window.newsFilterInput = onFilterInput;
  window.newsPage = onPage;
  window.newsPageSize = onPageSize;
  window.newsFilterReset = onFilterReset;
})();
