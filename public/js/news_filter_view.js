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
  var state = { kind: "", sentiment: "", impact: "", q: "", page: 1, pageSize: 20 };
  var lastBoard = null;   /* 缓存首次全量 fetch 的 board（台账/调整名单用） */
  var debounceTimer = null;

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

  /* ---------- 分页栏 HTML ---------- */
  function paginationBar(pag, total, mobile) {
    if (!pag) return "";
    var cls = mobile ? "npag-m" : "npag";
    var h = '<div class="' + cls + '">';
    h += '<span>共 ' + total + " 条</span>";
    h += '<button class="nbtn" data-act="newsPage" data-arg="[&quot;prev&quot;]"' + (pag.page <= 1 ? " disabled" : "") + ">‹ 上一页</button>";
    h += "<span>第 " + pag.page + " / " + pag.totalPages + " 页</span>";
    h += '<button class="nbtn" data-act="newsPage" data-arg="[&quot;next&quot;]"' + (pag.page >= pag.totalPages ? " disabled" : "") + ">下一页 ›</button>";
    /* page size selector */
    h += '<select class="' + (mobile ? "nsel-m" : "nsel") + '" data-act="newsPageSize" data-arg="[]">';
    PAGE_SIZES.forEach(function (sz) {
      h += '<option value="' + sz + '"' + (state.pageSize === sz ? " selected" : "") + ">" + sz + " 条/页</option>";
    });
    h += "</select>";
    h += "</div>";
    return h;
  }

  /* ---------- 消息明细表 HTML（纯函数，桌面/手机共用逻辑、不同 class） ---------- */
  function itemsTable(items, mobile) {
    var kTxt = function (k) {
      return (window.NewsFeedView && window.NewsFeedView.kindTxt) ? window.NewsFeedView.kindTxt(k) : (k || "news");
    };
    var sCls = function (s) { return s === "bull" ? "up" : (s === "bear" ? "down" : "flat"); };
    var sTxt = function (s) { return s === "bull" ? "看多" : (s === "bear" ? "看空" : "中性"); };
    var iTxt = function (i) { return i === "high" ? "强" : (i === "mid" ? "中" : "弱"); };
    var tblCls = mobile ? "mtbl" : "postbl";
    var emptyCls = mobile ? "empty" : "fempty";
    var nm = function (x) {
      return esc(x.name || "") + '<span class="code">' + esc(String(x.code || "")) + "</span>";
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
        h += '<tr data-act="' + clickAct + '" data-arg="' + clickArg(x.code) + '" style="cursor:pointer"><td>' + nm(x) + "</td>";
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
    var box = document.getElementById(containerId);
    if (!box) return;
    var detailWrap = document.getElementById("newsDetailWrap");
    if (!detailWrap) return;
    detailWrap.innerHTML = '<div class="' + (mobile ? "empty" : "fempty") + '">加载中…</div>';
    fetchJson(buildUrl(), 8000).then(function (d) {
      if (!d || !Array.isArray(d.items)) {
        detailWrap.innerHTML = '<div class="' + (mobile ? "empty" : "fempty") + '">数据格式异常</div>';
        return;
      }
      var h = itemsTable(d.items, mobile);
      h += paginationBar(d.pagination, d.count, mobile);
      detailWrap.innerHTML = h;
    }).catch(function (e) {
      detailWrap.innerHTML = '<div class="' + (mobile ? "empty" : "fempty") + '">加载失败：' + esc(String((e && e.message) || e)) + "</div>";
    });
  }

  /* ---------- 事件处理函数（挂到 window，供 event_delegate 派发） ---------- */
  function onFilterChange(ev, el, args) {
    var key = args && args[0];
    if (!key || !(key in state)) return;
    state[key] = el.value || "";
    state.page = 1;   /* 筛选变更回到第一页 */
    var mob = !!document.querySelector(".nfilt-m");
    refreshDetail(mob ? "toolBody" : "newsBody", mob);
  }
  function onFilterInput(ev, el) {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      state.q = el.value || "";
      state.page = 1;
      var mob = !!document.querySelector(".nfilt-m");
      refreshDetail(mob ? "toolBody" : "newsBody", mob);
    }, 300);
  }
  function onPage(ev, el, args) {
    var dir = args && args[0];
    if (dir === "prev" && state.page > 1) state.page--;
    else if (dir === "next") state.page++;
    else return;
    var mob = !!document.querySelector(".nfilt-m");
    refreshDetail(mob ? "toolBody" : "newsBody", mob);
  }
  function onPageSize(ev, el) {
    var sz = parseInt(el.value, 10);
    if (sz && PAGE_SIZES.indexOf(sz) >= 0) {
      state.pageSize = sz;
      state.page = 1;
      var mob = !!document.querySelector(".nfilt-m");
      refreshDetail(mob ? "toolBody" : "newsBody", mob);
    }
  }
  function onFilterReset() {
    state.kind = ""; state.sentiment = ""; state.impact = ""; state.q = ""; state.page = 1; state.pageSize = 20;
    var mob = !!document.querySelector(".nfilt-m");
    refreshDetail(mob ? "toolBody" : "newsBody", mob);
  }

  /* ---------- 注入样式（只一次） ---------- */
  function injectStyles() {
    if (document.getElementById("newsFilterStyles")) return;
    var s = document.createElement("style");
    s.id = "newsFilterStyles";
    s.textContent = ".nfilt{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0;padding:8px;background:#161b22;border-radius:6px;}"
      + ".nfilt-m{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0;padding:6px;background:#161b22;border-radius:6px;}"
      + ".nsel{background:#21262d;color:#c9d1d9;border:1px solid #30363d;border-radius:4px;padding:4px 8px;font-size:13px;}"
      + ".nsel-m{background:#21262d;color:#c9d1d9;border:1px solid #30363d;border-radius:4px;padding:4px 6px;font-size:12px;flex:1;min-width:0;}"
      + ".nbtn{background:#21262d;color:#c9d1d9;border:1px solid #30363d;border-radius:4px;padding:4px 10px;font-size:13px;cursor:pointer;}"
      + ".nbtn:disabled{opacity:.4;cursor:default;}"
      + ".nbtn:hover:not(:disabled){background:#30363d;}"
      + ".npag,.npag-m{display:flex;gap:8px;align-items:center;justify-content:center;margin:10px 0;font-size:13px;color:#8a94a6;}"
      + ".npag-m{font-size:12px;gap:4px;}";
    document.head.appendChild(s);
  }

  /* ---------- 公开 API ---------- */
  var api = {
    state: state,
    filterBar: filterBar,
    paginationBar: paginationBar,
    itemsTable: itemsTable,
    injectStyles: injectStyles,
    refreshDetail: refreshDetail,
    buildUrl: buildUrl
  };
  window.NewsFilterView = api;
  window.newsFilterChange = onFilterChange;
  window.newsFilterInput = onFilterInput;
  window.newsPage = onPage;
  window.newsPageSize = onPageSize;
  window.newsFilterReset = onFilterReset;
})();
