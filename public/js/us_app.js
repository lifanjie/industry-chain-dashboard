/* 隔夜美股独立页（/us）— 2026-11-06
 * 只消费 /api/us（服务端抓取）+ /api/fx + /api/uskline（指数 sparkline）；
 * 不直连行情、不复制主看板的 US 渲染。所有动态文本都 esc()。
 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var S = { d: null, filter: "all", sort: "pct-", q: "", sparks: {}, sparkAt: 0, alerts: {}, fx: null, timer: null };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function nf(v, d) { return (v == null || !isFinite(v)) ? "—" : Number(v).toFixed(d == null ? 2 : d); }
  function cls(v) { return v > 0 ? "up" : (v < 0 ? "down" : "flat"); }
  /* 四舍五入后是 0 的值一律按 0 显示：否则 -0.001 会印成 "-0.00%"（负零），方向色也跟着装成"跌"。 */
  function pct(v) { if (v == null || !isFinite(v)) return "—"; var x = Math.abs(v) < 0.005 ? 0 : v; return (x > 0 ? "+" : "") + x.toFixed(2) + "%"; }
  /* 千分位 + 固定 2 位小数：指数是 5 位数（51,463），不分组时靠肉眼数位很容易读错；
     而「≥10000 就取整」会让 4 张指数卡里 3 张整数、标普 2 位小数（同一排里两种写法）。 */
  function price(v) { if (v == null || !isFinite(v)) return "—"; return v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  var WD = { Sun: "周日", Mon: "周一", Tue: "周二", Wed: "周三", Thu: "周四", Fri: "周五", Sat: "周六" };
  /* 浅色/深色：键/迁移/属性都走 theme_core.js（全站唯一实现，键 `dsh_theme`）。
     本页只负责自己的按钮图标 —— lhb / limitup 早就有切换按钮，只有本页此前是纯深色。 */
  function themeNow() { return Theme.read(); }
  function applyTheme(t) {
    Theme.apply(t);
    var b = $("usTheme");
    if (b) { b.textContent = t === "light" ? "🌙" : "☀️"; b.title = t === "light" ? "切到深色" : "切到浅色"; }
  }
  /* 近 5 日净涨跌（%，用 sparkline 的首末收盘算）：卡上的大数字是**今日**，线画的是 5 日 ——
     两者可以不同向，所以线色按 5 日、并把这个数**写出来**当图例，避免"红数字配绿线"没法读。 */
  function fiveDay(closes) {
    if (!closes || closes.length < 2) return null;
    var a = closes[0].c, b = closes[closes.length - 1].c;
    if (!isFinite(a) || !isFinite(b) || a <= 0) return null;
    return (b / a - 1) * 100;
  }
  function api(url) {
    return fetch(url, { credentials: "same-origin", cache: "no-store" }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok || j.ok === false) throw new Error(j.error || ("HTTP " + r.status)); return j; });
    });
  }
  function sparkSvg(closes) {
    if (!closes || closes.length < 2) return "";
    var xs = closes.map(function (x) { return x.c; });
    var min = Math.min.apply(null, xs), max = Math.max.apply(null, xs), w = 120, h = 28, pad = 2;
    var yOf = function (v) { return h - pad - (max === min ? 0.5 : (v - min) / (max - min)) * (h - pad * 2); };
    var pts = xs.map(function (v, i) {
      var x = pad + i * (w - pad * 2) / (xs.length - 1);
      return x.toFixed(1) + "," + yOf(v).toFixed(1);
    }).join(" ");
    /* 颜色只给**方向 class**，hex 留在 us.css 的 --up/--down（这里写死过一次，改色时就漏了）。 */
    var dir = xs[xs.length - 1] > xs[0] ? "up" : (xs[xs.length - 1] < xs[0] ? "down" : "flat");
    var y0 = yOf(xs[0]).toFixed(1);
    return "<svg viewBox='0 0 " + w + " " + h + "' preserveAspectRatio='none' role='img' aria-label='近 5 日收盘走势'>" +
      "<title>近 5 日收盘 · 线色 = 5 日净涨跌 · 虚线 = 首日收盘</title>" +
      "<line class='spk-base' x1='" + pad + "' x2='" + (w - pad) + "' y1='" + y0 + "' y2='" + y0 + "'/>" +
      "<polyline class='spk " + dir + "' points='" + pts + "' fill='none'/></svg>";
  }
  function qualityHtml(d) {
    var q = d.quality || {}, bits = [];
    bits.push("报价 <b>" + (q.ok || 0) + "/" + (q.n || 0) + "</b>");
    if (q.missing) bits.push("缺 <b>" + q.missing + "</b>" + (q.missingCodes && q.missingCodes.length ? "（" + q.missingCodes.slice(0, 6).join("、") + (q.missing > 6 ? "…" : "") + "）" : ""));
    if (q.suspect) bits.push("suspect <b>" + q.suspect + "</b>（已排除出组均值）");
    if (q.em) bits.push("东财兜底 <b>" + q.em + "</b>");
    if (q.sources && q.sources.length) bits.push("来源 " + q.sources.join("+"));
    var warn = !!(q.missing || q.suspect || !q.ok);
    return { html: bits.join(" · "), warn: warn };
  }
  function renderHeader() {
    var d = S.d; if (!d) return;
    $("usSession").textContent = (d.session && d.session.label) || "时段未知";
    $("usAsOf").textContent = "更新 " + (d.asOf ? new Date(d.asOf).toLocaleTimeString("zh-CN", { hour12: false }) : "—") +
      (d.session && d.session.et ? " · 美东 " + String(d.session.et).replace(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)/, function (m) { return WD[m]; }) : "");
    var q = qualityHtml(d), qb = $("usQuality");
    qb.innerHTML = q.html + " · " + esc(d.session && d.session.note || "");
    qb.className = "quality show" + (q.warn ? " warn" : "");
  }
  function renderAlerts() {
    var d = S.d, box = $("usAlerts"); S.alerts = {};
    var hit = (d.alerts || []).filter(function (a) { return a.triggered; });
    hit.forEach(function (a) { S.alerts[a.c] = a; });
    if (!hit.length) { box.innerHTML = ""; return; }
    box.innerHTML = hit.map(function (a) {
      return "<div class='alert' data-code='" + esc(a.c) + "' role='button' tabindex='0'><b>🚨 " + esc(a.l) + " " + pct(a.pct) + "</b><span>跌幅超过阈值 " + esc(a.th) + "%</span><span class='sub'>" + esc(a.link || a.tip || "查看影响 A 股") + " →</span></div>";
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll(".alert"), function (el) {
      el.addEventListener("click", function () { openDrawer(el.getAttribute("data-code")); });
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDrawer(el.getAttribute("data-code")); }
      });
    });
  }
  function renderIndices() {
    var d = S.d, box = $("usIndices"), g = d.indices || {};
    var items = g.items || [];
    box.innerHTML = items.map(function (x) {
      var sym = String(x.c || "").replace(/^us/, "");
      var cl = (S.sparks || {})[sym] || [], d5 = fiveDay(cl);
      var d5html = d5 == null ? "" : "<span class='d5'>5日 <b class='" + cls(d5) + "'>" + pct(d5) + "</b></span>";
      return "<div class='idx' data-code='" + esc(x.c) + "' role='button' tabindex='0' title='" + esc(x.l + " " + price(x.price) + "（" + pct(x.pct) + "）") + "'><div class='top'><span>" + esc(x.l) + "</span><span>" + esc(sym) + "</span></div>" +
        "<div class='px'>" + price(x.price) + "</div>" +
        "<div class='chg'><span class='" + cls(x.pct) + "'>" + pct(x.pct) + "</span>" + d5html + "</div>" +
        sparkSvg(cl) + "</div>";
    }).join("") || "<div class='empty'>没有指数报价</div>";
    Array.prototype.forEach.call(box.querySelectorAll(".idx"), function (el) {
      var open = function () { openDrawer(el.getAttribute("data-code")); };
      el.addEventListener("click", open);
      /* 卡片是 role=button + tabindex=0：只接 click 时键盘用户聚焦后按 Enter 没反应（同页 .row 有、这里漏了）。 */
      el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    $("usIdxNote").textContent = (g.n || 0) + " 个指数 · " + (g.weight === "mcap" ? "市值加权" : "等权") + "均值 " + pct(g.avg);
  }
  function renderFx() {
    var box = $("usFx"), f = S.fx;
    if (!f) { box.innerHTML = ""; return; }
    var one = function (o, label, tip) {
      if (!o || o.price == null) return "";
      return "<span title='" + esc(tip) + "'><b>" + esc(label) + "</b> " + nf(o.price, 4) + " <span class='" + cls(-(o.pct || 0)) + "'>" + pct(o.pct) + "</span></span>";
    };
    box.innerHTML = one(f.cnh, "USD/CNH", "离岸人民币：数字 = 美元兑人民币涨跌（正 = 美元升值）。颜色按人民币视角：绿 = 人民币走弱")
      + one(f.cny, "USD/CNY", "在岸人民币：数字 = 美元兑人民币涨跌（正 = 美元升值）。颜色按人民币视角：绿 = 人民币走弱");
  }
  function sortItems(items) {
    var a = items.slice();
    if (S.sort === "pct+") a.sort(function (x, y) { return (y.pct == null ? -1e9 : y.pct) - (x.pct == null ? -1e9 : x.pct); });
    else if (S.sort === "pct-") a.sort(function (x, y) { return (x.pct == null ? 1e9 : x.pct) - (y.pct == null ? 1e9 : y.pct); });
    else if (S.sort === "mcap-") a.sort(function (x, y) { return (y.mcap || 0) - (x.mcap || 0); });
    else a.sort(function (x, y) { return String(x.l).localeCompare(String(y.l), "zh-CN"); });
    return a;
  }
  function passFilter(x) {
    if (S.filter === "up") return x.pct > 0;
    if (S.filter === "down") return x.pct < 0;
    if (S.filter === "alerts") return !!S.alerts[x.c];
    return true;
  }
  function rowHtml(x, mcapSum) {
    var w = (x.mcap != null && x.mcap > 0 && mcapSum > 0) ? (x.mcap / mcapSum * 100).toFixed(1) + "%" : "—";
    return "<div class='row' data-code='" + esc(x.c) + "' role='button' tabindex='0'><span class='n' title='" + esc(x.l + " " + x.c) + "'>" + esc(x.l) + (x.tag ? "<span class='tg'>" + esc(x.tag) + "</span>" : "") + "</span>" +
      "<span class='num " + cls(x.pct) + "' title='涨跌幅（美股 T-1 收盘）'>" + pct(x.pct) + "</span><span class='num px' title='最新价'>" + price(x.price) + "</span><span class='num sub' title='市值权重：在所在列表（或分段）内的占比'>" + w + "</span></div>";
  }
  function groupHtml(g, filtered) {
    var all = g.items || [];
    var items = sortItems(all.filter(passFilter));
    if (!items.length) return "";
    var mcapSum = items.reduce(function (s, x) { return s + (x.mcap > 0 ? x.mcap : 0); }, 0);
    var subs = (g.subs || []).filter(function (s) { return s.items && s.items.some(passFilter); });
    var shownN = subs.length
      ? subs.reduce(function (n, s) { return n + s.items.filter(passFilter).length; }, 0)
      : items.length;
    var body;
    if (subs.length) {
      body = subs.map(function (s) {
        var si = sortItems(s.items.filter(passFilter));
        if (!si.length) return "";
        var sm = si.reduce(function (a, x) { return a + (x.mcap > 0 ? x.mcap : 0); }, 0);
        return "<div class='gsub'><h4>" + esc(s.l) + " · n=" + si.length + "</h4>" + si.map(function (x) { return rowHtml(x, sm); }).join("") + "</div>";
      }).join("");
    } else body = items.map(function (x) { return rowHtml(x, mcapSum); }).join("");
    return "<article class='gcard'><div class='ghead'><h3>" + esc(g.icon) + " " + esc(g.l) + "</h3>" +
      "<span class='avg " + cls(g.avg) + "' title='组均值（市值加权；无市值退等权；suspect 已排除）'>" + pct(g.avg) + "</span></div>" +
      "<div class='meta'>" + (g.ok || 0) + "/" + (g.n || 0) + " 有报价 · " + (g.weight === "mcap" ? "市值加权" : "等权") + " · 上涨 " + (g.up || 0) + " / 下跌 " + (g.dn || 0) + (g.missing ? " · 缺 " + g.missing : "") +
      /* ★ 2026-11-07：筛选/搜索只过滤**列表**，组均值与涨跌家数仍是**全组**（服务端算的唯一口径，不在前端重算）。
       *   不标这一句时，"仅上涨"下 35/35 的组会显示「下跌 19」，读者会以为数字出错。 */
      (filtered ? " · <b>列表已筛选</b>（组均值/家数为全组）" : "") + (filtered && shownN ? " · 当前显示 " + shownN + " 只" : "") + "</div>" +
      "<div class='gcols'><span>名称</span><span>涨跌幅</span><span>价格</span><span title='市值权重：在所在列表（或分段）内的占比'>占比</span></div>" +
      "<div class='glist'>" + body + "</div></article>";
  }
  function renderGroups() {
    var d = S.d, box = $("usGroups");
    var groups = (d.groups || []).filter(function (g) {
      return (g.items || []).some(passFilter) && (!S.q || (g.items || []).some(function (x) { return matchQ(x); }));
    });
    /* ★ 2026-11-07：**组间顺序跟随工具栏排序方向**（旧实现永远"组均值降序"）——
     *   选「涨跌幅（跌优先）」时组内按跌幅排、组间却把涨得最好的顶在最前，同一个下拉两个方向，
     *   读起来像"排序没生效"。现在：pct-/pct+ 依次按组均值升/降；mcap- 按组内总市值降；名称按组名。
     *   组均值仍用服务端下发的 `avg`（不在前端重算，保持唯一口径）。 */
    function sumMcap(g) { return (g.items || []).reduce(function (s, x) { return s + (x.mcap > 0 ? x.mcap : 0); }, 0); }
    function byGroup(a, b) {
      if (S.sort === "name") return String(a.l).localeCompare(String(b.l), "zh-CN");
      var x = S.sort === "mcap-" ? sumMcap(a) : a.avg;
      var y = S.sort === "mcap-" ? sumMcap(b) : b.avg;
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (S.sort === "pct+" || S.sort === "mcap-") ? (y - x) : (x - y);
    }
    groups.sort(byGroup);
    var filtered = !!S.q || S.filter !== "all";
    var html = groups.map(function (g) {
      if (!S.q) return groupHtml(g, filtered);
      var copy = Object.assign({}, g, { items: g.items.filter(matchQ) });
      copy.subs = (g.subs || []).map(function (s) { return Object.assign({}, s, { items: s.items.filter(matchQ) }); });
      return groupHtml(copy, filtered);
    }).join("");
    box.innerHTML = html || "<div class='empty'>" + esc(emptyHint()) + "</div>";
    var n = 0;
    Array.prototype.forEach.call(box.querySelectorAll(".row"), function (el) {
      n++;
      el.addEventListener("click", function () { openDrawer(el.getAttribute("data-code")); });
      /* 行和指数卡都是 role=button：只认 Enter 时，Space 在行上没反应（同一页两种键盘口径）。 */
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDrawer(el.getAttribute("data-code")); }
      });
    });
    $("usCount").textContent = n + " 只可见";
  }
  /* 空表必须说清"为什么空"（本仓既有纪律，见 signals_view.sigEmptyHint）：三档各不相同 ——
     搜索没命中 / 今天没触发预警（带阈值）/ 方向筛选没命中；否则用户分不清"没标的"和"条件没生效"。 */
  function emptyHint() {
    if (S.q) return "没有匹配「" + S.q + "」的标的";
    var d = S.d || {};
    if (S.filter === "alerts") {
      var ths = (d.alerts || []).map(function (a) { return a.th; })
        .filter(function (v, i, a) { return v != null && a.indexOf(v) === i; });
      return "今天没有触发预警" + (ths.length ? "（阈值 " + ths.map(function (t) { return t + "%"; }).join(" / ") + "）" : "");
    }
    if (S.filter === "up") return "今天没有上涨的标的";
    if (S.filter === "down") return "今天没有下跌的标的";
    return "没有符合筛选的标的";
  }
  function matchQ(x) {
    if (!S.q) return true;
    var q = S.q.toLowerCase();
    return [x.c, x.l, x.tag, x.g].join(" ").toLowerCase().indexOf(q) >= 0;
  }
  function findItem(c) {
    var d = S.d; if (!d) return null;
    var all = [].concat(d.indices && d.indices.items || []);
    (d.groups || []).forEach(function (g) { all = all.concat(g.items || []); });
    return all.filter(function (x) { return x.c === c; })[0] || null;
  }
  function openDrawer(c) {
    var x = findItem(c); if (!x) return;
    var link = (S.d.links || {})[c] || null;
    $("usDrawerTitle").textContent = x.l + " · " + x.c;
    var h = "<div class='kv'><span>价格</span><b>" + price(x.price) + "</b></div>" +
      "<div class='kv'><span>涨跌幅</span><b class='" + cls(x.pct) + "'>" + pct(x.pct) + "</b></div>" +
      "<div class='kv'><span>分组</span><span>" + esc(x.g) + (x.tag ? " · " + esc(x.tag) : "") + "</span></div>" +
      "<div class='kv'><span>报价时间</span><span>" + esc(x.ts || "—") + (x.suspect ? " · ⚠ suspect" : "") + "</span></div>";
    if (link && link.items && link.items.length) {
      h += "<h4>影响 A 股（US_MAP · strength 1 高 / 2 中）</h4>";
      h += link.items.map(function (it) {
        var code = String(it[0] || ""), why = String(it[1] || ""), st = Number(it[2]) || 2;
        var href = "/storage_dashboard.html?preset=" + encodeURIComponent(link.p || "storage") + "&q=" + encodeURIComponent(code);
        return "<a class='lnk' href='" + esc(href) + "'><span class='code'>" + esc(code) + "</span><span class='why' title='" + esc(why) + "'>" + esc(why) + "</span><span class='st'>" + (st === 1 ? "高" : "中") + "</span></a>";
      }).join("");
    } else {
      h += "<h4>影响 A 股</h4><div class='sub'>无直接对标" + (S.d.selfAnchor && S.d.selfAnchor[c] ? "：" + esc(S.d.selfAnchor[c]) : "（情绪锚/无映射）") + "</div>";
    }
    $("usDrawerBody").innerHTML = h;
    $("usDrawer").classList.add("open"); $("usDrawer").setAttribute("aria-hidden", "false");
    $("usMask").hidden = false;
    document.documentElement.classList.add("drawerOpen");
  }
  function closeDrawer() {
    $("usDrawer").classList.remove("open"); $("usDrawer").setAttribute("aria-hidden", "true"); $("usMask").hidden = true;
    document.documentElement.classList.remove("drawerOpen");
  }
  function render() { renderHeader(); renderAlerts(); renderIndices(); renderFx(); renderGroups(); }
  async function load(fresh) {
    $("usRefresh").disabled = true; $("usRefresh").textContent = "…";
    try {
      var d = await api("/api/us" + (fresh ? "?fresh=1" : ""));
      S.d = d; render();
      loadSparks(fresh); loadFx();
    } catch (e) {
      $("usQuality").className = "quality show warn";
      $("usQuality").textContent = "⚠ 美股数据加载失败：" + (e && e.message || e) + "（不显示假数据）";
      $("usGroups").innerHTML = "<div class='empty'>加载失败，请稍后刷新</div>";
    } finally { $("usRefresh").disabled = false; $("usRefresh").textContent = "↻ 刷新"; }
  }
  async function loadSparks(force) {
    /* 指数日线一天就变一次：60 秒轮询每次都拉一遍 kline 只是白打上游（页面常开时 1 小时 60 次）。 */
    if (!force && S.sparkAt && Date.now() - S.sparkAt < 5 * 60000) return;
    try {
      /* 新浪指数代码带前导点：.DJI/.IXIC/.INX/.NDX（DJI/IXIC 裸码会返回空 list） */
      var j = await api("/api/uskline?symbols=.DJI,.IXIC,.INX,.NDX");
      (j.list || []).forEach(function (x) { if (x && x.closes) S.sparks[String(x.symbol).replace(/^\./, "")] = x.closes; });
      S.sparkAt = Date.now();
      renderIndices();
    } catch (e) { /* sparkline 是增强项 */ }
  }
  async function loadFx() {
    try { S.fx = await api("/api/fx"); renderFx(); } catch (e) { S.fx = null; renderFx(); }
  }
  function bind() {
    applyTheme(themeNow());
    var tb = $("usTheme");
    if (tb) tb.addEventListener("click", function () {
      applyTheme(Theme.toggle());
    });
    $("usRefresh").addEventListener("click", function () { load(true); });
    $("usDrawerClose").addEventListener("click", closeDrawer);
    $("usMask").addEventListener("click", closeDrawer);
    $("usQ").addEventListener("input", function (e) { S.q = e.target.value.trim(); renderGroups(); });
    $("usSort").addEventListener("change", function (e) { S.sort = e.target.value; renderGroups(); });
    Array.prototype.forEach.call(document.querySelectorAll(".toolbar .chip"), function (b) {
      b.addEventListener("click", function () {
        S.filter = b.getAttribute("data-filter") || "all";
        Array.prototype.forEach.call(document.querySelectorAll(".toolbar .chip"), function (x) { x.classList.toggle("on", x === b); });
        renderGroups();
      });
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeDrawer(); });
    setInterval(function () { if (!document.hidden) load(false); }, 60000);
  }
  bind(); load(false);
})();
