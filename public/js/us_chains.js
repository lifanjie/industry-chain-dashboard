/* 隔夜美股 /us — 两个视图的渲染（2026-11-09）
 *   ① renderChains：**A股产业链评估表**（默认）—— 链 / 隔夜均值 / 涨跌 / 美股锚 / A股覆盖 / 领涨领跌
 *   ② renderGroups：**美股行业卡**（第二视图）—— 保留 2026-10-08 的 AI 硬件/软件拆分与医药四层
 *
 * 为什么放在独立文件：us_app.js 贴长度棘轮；两个视图的 DOM 都很大，放进去只会逼人抬基线。
 * 口径：只消费 /api/us 的 `avg/weight/weightedN/exNoMcap/aMapped/aTotal`，**不在前端重算均值**。
 * 安全：所有动态文本走 ctx.esc；不使用内联 on*（CSP）。
 */
(function () {
  "use strict";

  function s(x) { return String(x == null ? "" : x); }
  function has(arr, v) { return (arr || []).indexOf(v) >= 0; }
  /* 链名：`l` 来自 presets（标签里**已经带 emoji**），`icon` 是 US_MAP 另给的同一个 ——
   * 直接拼会得到「🎮 🎮 游戏/传媒」（2026-11-09 实测每行都重复）。已带就不再加。 */
  function chainLabel(c) {
    var l = s(c && c.l), ic = s(c && c.icon);
    return (ic && l.indexOf(ic) !== 0) ? (ic + " " + l) : l;
  }

  function matchQ(x, q, esc) {
    if (!q) return true;
    return [x.c, x.l, x.tag, x.g].join(" ").toLowerCase().indexOf(q) >= 0;
  }
  function passFilter(x, S) {
    if (S.filter === "up") return x.pct > 0;
    if (S.filter === "down") return x.pct < 0;
    if (S.filter === "alerts") return !!S.alerts[x.c];
    return true;
  }

  /* ---------- ① A股产业链评估表 ---------- */
  function chainHasAlert(c, d, S) {
    return (c.items || []).some(function (code) { return !!S.alerts[code]; });
  }
  function matchChain(c, q, d) {
    if (!q) return true;
    if ((c.l + " " + c.key).toLowerCase().indexOf(q) >= 0) return true;
    var by = d._byCode || {};
    if ((c.items || []).some(function (code) { var x = by[code]; return x && matchQ(x, q); })) return true;
    return (c.items || []).some(function (code) {
      var lk = (d.links || {})[code];
      return lk && (lk.items || []).some(function (it) { return (s(it.name) + " " + s(it.code)).toLowerCase().indexOf(q) >= 0; });
    });
  }
  function topMovers(c, by) {
    var arr = (c.items || []).map(function (code) { return by[code]; }).filter(function (x) { return x && x.pct != null; });
    if (!arr.length) return "—";
    arr.sort(function (a, b) { return b.pct - a.pct; });
    var up = arr[0], dn = arr[arr.length - 1];
    return "<span class='" + (up.pct > 0 ? "up" : "flat") + "'>" + s(up.l) + " " + (up.pct > 0 ? "+" : "") + up.pct.toFixed(1) + "%</span>" +
      (dn !== up ? " / <span class='" + (dn.pct < 0 ? "down" : "flat") + "'>" + s(dn.l) + " " + dn.pct.toFixed(1) + "%</span>" : "");
  }
  function detailHtml(c, d, ctx) {
    var by = d._byCode || {}, esc = ctx.esc;
    if (!c.n) return "<div class='cdetail' hidden><div class='cgap'>" + esc(c.gap || "暂无美股锚") + "</div></div>";
    var usRows = (c.items || []).map(function (code) { return by[code]; }).filter(Boolean);
    usRows = US_CORE.sortItems(usRows, ctx.sort());
    var usHtml = usRows.slice(0, 20).map(function (x) {
      return "<div class='citem' data-code='" + esc(x.c) + "' role='button' tabindex='0'>" +
        "<span class='n'>" + esc(x.l) + "</span>" +
        "<span class='num " + US_CORE.cls(x.pct) + "'>" + US_CORE.fmtPct(x.pct) + "</span>" +
        "<span class='num sub'>" + US_CORE.fmtCap(x.mcap) + "</span>" +
        "<span class='num sub' title='A股映射条数'>" + (x.linksN || 0) + " 链</span></div>";
    }).join("") || "<div class='cgap'>该链暂无可用报价</div>";
    var more = usRows.length > 20 ? "<div class='cgap'>仅显示前 20 只（共 " + usRows.length + " 只）</div>" : "";
    /* A 股：只取"有效链 = 当前链"的条目，名称/代码/理由/强度都来自 /api/us */
    var seen = {}, aRows = [];
    (c.items || []).forEach(function (code) {
      var lk = (d.links || {})[code];
      (lk && lk.items || []).forEach(function (it) {
        if (it.preset !== c.key || seen[it.code]) return;
        seen[it.code] = 1; aRows.push(it);
      });
    });
    var aHtml = aRows.slice(0, 24).map(function (it) {
      var href = "/storage_dashboard.html?preset=" + encodeURIComponent(it.preset || c.key) + "&q=" + encodeURIComponent(it.code);
      return "<a class='clink' href='" + esc(href) + "'>" +
        "<span class='code'>" + esc(it.code) + "</span><span class='n'>" + esc(it.name || "（名称缺失）") + "</span>" +
        "<span class='why' title='" + esc(it.why) + "'>" + esc(it.why) + "</span>" +
        "<span class='st'>" + (it.strength === 1 ? "高" : "中") + "</span></a>";
    }).join("") || "<div class='cgap'>该链暂无个股级映射（只有链级锚）</div>";
    return "<div class='cdetail' hidden>" +
      "<div class='csec'><h5>美股锚（" + usRows.length + " 只 · 点行看详情）</h5>" + usHtml + more + "</div>" +
      "<div class='csec'><h5>A 股映射（" + aRows.length + " 只，按强度）</h5>" + aHtml +
      (aRows.length > 24 ? "<div class='cgap'>仅显示前 24 只</div>" : "") + "</div></div>";
  }

  function renderChains(box, d, S, ctx) {
    var q = (S.q || "").trim().toLowerCase();
    var by = d._byCode || {};
    var rows = (d.chains || []).filter(function (c) {
      if (S.filter === "covered" && !c.n) return false;
      if (S.filter === "gaps" && c.n) return false;
      if (S.filter === "up" && !(c.avg > 0)) return false;
      if (S.filter === "down" && !(c.avg < 0)) return false;
      if (S.filter === "alerts" && !chainHasAlert(c, d, S)) return false;
      return matchChain(c, q, d);
    });
    rows = US_CORE.sortGroups(rows, S.sort);
    var head = "<div class='crow chead' role='row'>" +
      "<span class='cn' data-sort='name' role='button' tabindex='0'>产业链 ▾</span>" +
      "<span class='num' data-sort='pct-' role='button' tabindex='0'>隔夜均值 ▾</span>" +
      "<span class='num sub'>涨/跌</span>" +
      "<span class='num' data-sort='links-' role='button' tabindex='0'>美股锚 ▾</span>" +
      "<span class='num' data-sort='strength-' role='button' tabindex='0'>A股覆盖 ▾</span>" +
      "<span class='num sub'>领涨 / 领跌</span></div>";
    var html = rows.map(function (c) {
      var gap = !c.n;
      /* 2026-11-09：隔夜均值下加一条幅度条（宽度 = |avg| / 5% 截顶，涨红跌绿取 CSS 变量）——
       * 37 行里"谁动得最多"一眼可扫，不必逐行读数字。 */
      var bar = gap ? "" : "<i class='cbar' style='--w:" + Math.min(100, Math.abs(c.avg) / 5 * 100).toFixed(1) + "%' aria-hidden='true'></i>";
      return "<div class='crow" + (gap ? " gap" : "") + "' data-chain='" + ctx.esc(c.key) + "' role='button' tabindex='0'>" +
        "<span class='cn'><b>" + ctx.esc(chainLabel(c)) + "</b>" +
        (gap ? "<span class='cgaptag'>无美股锚</span>" : "") + "</span>" +
        "<span class='num pctbar " + US_CORE.cls(c.avg) + "'>" + bar + (gap ? "—" : US_CORE.fmtPct(c.avg)) + "</span>" +
        "<span class='num sub'>" + (gap ? "—" : c.up + "↑/" + c.dn + "↓") + "</span>" +
        "<span class='num'>" + (c.n || 0) + "</span>" +
        "<span class='num' title='该链 A 股被美股映射的只数 / 链内总只数'>" + c.aMapped + "/" + c.aTotal + "</span>" +
        "<span class='num movers'>" + (gap ? "<span class='sub'>" + ctx.esc(c.gap || "") + "</span>" : topMovers(c, by)) + "</span>" +
        "</div>" + detailHtml(c, d, ctx);
    }).join("");
    box.innerHTML = head + (html || "<div class='empty'>" + ctx.esc(ctx.emptyHint()) + "</div>");
    var note = document.getElementById("usChainNote");
    if (note) note.textContent = d.counts.coveredChains + "/" + d.counts.chains + " 条链有美股锚 · 无锚 " +
      (d.counts.chains - d.counts.coveredChains) + " 条 · A股映射 " +
      (d.quality.links || 0) + " 条 · 名称缺失 " + (d.quality.nameMissing || 0);
    Array.prototype.forEach.call(box.querySelectorAll(".crow[data-chain]"), function (el) {
      var toggle = function () {
        var det = el.nextElementSibling;
        if (det) det.hidden = !det.hidden;
      };
      el.addEventListener("click", function (e) {
        /* 详情里的行/链接自己处理点击，不再冒泡触发展开 */
        if (e.target.closest && e.target.closest(".cdetail")) return;
        toggle();
      });
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll(".citem[data-code]"), function (el) {
      var open = function () { ctx.openDrawer(el.getAttribute("data-code")); };
      el.addEventListener("click", function (e) { e.stopPropagation(); open(); });
      el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    Array.prototype.forEach.call(box.querySelectorAll(".chead [data-sort]"), function (el) {
      el.addEventListener("click", function () { ctx.onSort(el.getAttribute("data-sort")); });
    });
  }

  /* ---------- ② 美股行业卡（原视图） ---------- */
  function groupHtml(g, S, ctx, q) {
    var all = g.items || [];
    var items = US_CORE.sortItems(all.filter(function (x) { return passFilter(x, S); }).filter(function (x) { return matchQ(x, q); }), S.sort);
    if (!items.length) return "";
    /* ★ 占比用**全组** mcapSum：旧实现用筛选后的 sum 重算，筛"仅上涨"时占比会被重新归一化。 */
    var groupCap = g.mcapSum || all.reduce(function (a, x) { return a + (x.mcap > 0 ? x.mcap : 0); }, 0);
    var filtered = !!q || S.filter !== "all";
    var subs = (g.subs || []).filter(function (sub) {
      return (sub.items || []).some(function (x) { return passFilter(x, S) && matchQ(x, q); });
    });
    var body;
    if (subs.length) {
      body = subs.map(function (sub) {
        var si = US_CORE.sortItems((sub.items || []).filter(function (x) { return passFilter(x, S) && matchQ(x, q); }), S.sort);
        if (!si.length) return "";
        return "<div class='gsub'><h4>" + ctx.esc(sub.l) + " · n=" + si.length + "</h4>" + si.map(function (x) { return rowHtml(x, groupCap, ctx); }).join("") + "</div>";
      }).join("");
    } else body = items.map(function (x) { return rowHtml(x, groupCap, ctx); }).join("");
    var shownN = subs.length ? subs.reduce(function (n, sub) { return n + (sub.items || []).filter(function (x) { return passFilter(x, S) && matchQ(x, q); }).length; }, 0) : items.length;
    var mcapNote = g.weight === "mcap" ? "市值加权" : "等权";
    var exNote = g.exNoMcap ? " · " + g.weightedN + " 只计市值（" + g.exNoMcap + " 只无市值/ETF 未计入）" : "";
    return "<article class='gcard'><div class='ghead'><h3>" + ctx.esc(g.icon) + " " + ctx.esc(g.l) + "</h3>" +
      "<span class='avg " + US_CORE.cls(g.avg) + "' title='组均值（" + mcapNote + "；无市值退等权；suspect 已排除）'>" + US_CORE.fmtPct(g.avg) + "</span></div>" +
      "<div class='meta'>" + (g.ok || 0) + "/" + (g.n || 0) + " 有报价 · " + mcapNote + exNote +
      " · 上涨 " + (g.up || 0) + " / 下跌 " + (g.dn || 0) + (g.missing ? " · 缺 " + g.missing : "") +
      " · 组市值 " + US_CORE.fmtCap(g.mcapSum) +
      (filtered ? " · <b>列表已筛选</b>（组均值/家数为全组）" : "") + (filtered && shownN ? " · 当前显示 " + shownN + " 只" : "") + "</div>" +
      /* ★ 2026-11-09：价格列移入 title/抽屉 —— 5 列时名称只剩 61px（实测 186/196 截断）；
       *   4 列（名称/涨跌/市值/占比）才能把名称完整显示。 */
      "<div class='gcols'><span data-sort='name' role='button' tabindex='0'>名称 ▾</span><span data-sort='pct-' role='button' tabindex='0'>涨跌幅 ▾</span><span data-sort='mcap-' role='button' tabindex='0'>市值 ▾</span><span title='组内市值占比（按全组算，不随筛选变化）'>占比</span></div>" +
      "<div class='glist'>" + body + "</div></article>";
  }
  function rowHtml(x, groupCap, ctx) {
    var w = (x.mcap != null && x.mcap > 0 && groupCap > 0) ? (x.mcap / groupCap * 100).toFixed(1) + "%" : "—";
    /* 名称/标签两行；价格放进 title（完整名称优先，价格在抽屉里也有）。 */
    return "<div class='row' data-code='" + ctx.esc(x.c) + "' role='button' tabindex='0' title='" + ctx.esc(x.l + " " + x.c + " · 价格 " + ctx.price(x.price) + (x.tag ? " · " + x.tag : "")) + "'>" +
      "<span class='n'><span class='rnm'>" + ctx.esc(x.l) + "</span>" + (x.tag ? "<span class='tg'>" + ctx.esc(x.tag) + "</span>" : "") + "</span>" +
      "<span class='num " + US_CORE.cls(x.pct) + "' title='涨跌幅（美股 T-1 收盘）'>" + US_CORE.fmtPct(x.pct) + "</span>" +
      "<span class='num cap' title='市值（腾讯 f45，单位亿美元；无市值显示 —）'>" + US_CORE.fmtCap(x.mcap) + "</span>" +
      "<span class='num sub' title='组内市值占比（按全组算）'>" + w + "</span></div>";
  }
  function renderGroups(box, d, S, ctx) {
    var q = (S.q || "").trim().toLowerCase();
    var groups = (d.groups || []).filter(function (g) {
      return (g.items || []).some(function (x) { return passFilter(x, S) && matchQ(x, q); });
    });
    groups = US_CORE.sortGroups(groups, S.sort);
    var filtered = !!q || S.filter !== "all";
    box.innerHTML = groups.map(function (g) { return groupHtml(g, S, ctx, q); }).join("") ||
      "<div class='empty'>" + ctx.esc(ctx.emptyHint()) + "</div>";
    var n = 0;
    Array.prototype.forEach.call(box.querySelectorAll(".row"), function (el) {
      n++;
      var open = function () { ctx.openDrawer(el.getAttribute("data-code")); };
      el.addEventListener("click", open);
      el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    var count = document.getElementById("usCount");
    if (count) count.textContent = n + " 只可见" + (filtered ? "（已筛选）" : "");
    Array.prototype.forEach.call(box.querySelectorAll(".gcols span[data-sort]"), function (el) {
      el.addEventListener("click", function () { ctx.onSort(el.getAttribute("data-sort")); });
    });
  }

  window.US_CHAINS = { renderChains: renderChains, renderGroups: renderGroups };
})();
