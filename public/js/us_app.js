/* 隔夜美股独立页（/us）— 2026-11-06；★ 2026-11-09 v2：链视图 + 市值 + 排序 + A股名称
 * 只消费 /api/us（服务端抓取/聚合）+ /api/fx + /api/uskline（指数 sparkline）；
 * 不直连行情；渲染细节在 us_core.js（排序/格式化）与 us_chains.js（两个视图），本文件只管
 * 状态 / 加载 / 指数 / 预警 / 抽屉 / 交互。所有动态文本都 esc()。
 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var S = { d: null, view: "chain", filter: "all", sort: "pct-", q: "", sparks: {}, sparkAt: 0, alerts: {}, fx: null, timer: null, byCode: {} };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function nf(v, d) { return (v == null || !isFinite(v)) ? "—" : Number(v).toFixed(d == null ? 2 : d); }
  function cls(v) { return US_CORE.cls(v); }
  function pct(v) { return US_CORE.fmtPct(v); }
  function price(v) { if (v == null || !isFinite(v)) return "—"; return Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  var WD = { Sun: "周日", Mon: "周一", Tue: "周二", Wed: "周三", Thu: "周四", Fri: "周五", Sat: "周六" };
  function themeNow() { return Theme.read(); }
  function applyTheme(t) {
    Theme.apply(t);
    var b = $("usTheme");
    if (b) { b.textContent = t === "light" ? "🌙" : "☀️"; b.title = t === "light" ? "切到深色" : "切到浅色"; }
  }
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
    var pts = xs.map(function (v, i) { return (pad + i * (w - pad * 2) / (xs.length - 1)).toFixed(1) + "," + yOf(v).toFixed(1); }).join(" ");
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
    if (q.suspect) bits.push("suspect <b>" + q.suspect + "</b>（已排除出均值）");
    if (q.em) bits.push("东财兜底 <b>" + q.em + "</b>");
    if (q.mcapN != null) bits.push("市值 <b>" + q.mcapN + "/" + q.n + "</b>" + (q.mcapMissing ? "（" + q.mcapMissing + " 只无市值：指数/ETF/OTC）" : ""));
    if (d.counts && d.counts.chains) bits.push("A股链 <b>" + d.counts.coveredChains + "/" + d.counts.chains + "</b>");
    if (q.nameMissing) bits.push("<b class='warnfg'>名称缺失 " + q.nameMissing + "</b>");
    if (q.fallbackLinks) bits.push("<b class='warnfg'>错链回退 " + q.fallbackLinks + "</b>");
    if (q.sources && q.sources.length) bits.push("来源 " + q.sources.join("+"));
    /* ★ 2026-11-09：告警分级（原来只要有一只 suspect 就把整条质量条染成琥珀，196/196 全成功也像出事了）。
     *   error = 一条报价都没拿到；warn = 真缺数（缺口/名称/错链）；info = 可解释的样本排除（suspect/无市值）。 */
    var level = !q.ok ? "error"
      : ((q.missing || q.nameMissing || q.fallbackLinks) ? "warn"
        : ((q.suspect || q.mcapMissing) ? "info" : "ok"));
    return { html: bits.join(" · "), level: level, warn: level === "warn" || level === "error" };
  }
  function renderHeader() {
    var d = S.d; if (!d) return;
    $("usSession").textContent = (d.session && d.session.label) || "时段未知";
    $("usAsOf").textContent = "更新 " + (d.asOf ? new Date(d.asOf).toLocaleTimeString("zh-CN", { hour12: false }) : "—") +
      (d.session && d.session.et ? " · 美东 " + String(d.session.et).replace(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)/, function (m) { return WD[m]; }) : "") +
      " · 60s 自动刷新";
    var q = qualityHtml(d), qb = $("usQuality");
    qb.innerHTML = q.html + " · " + esc(d.session && d.session.note || "");
    qb.className = "quality show" + (q.level === "ok" ? "" : " " + q.level);
  }
  /* ---------- 今晚结论条：第一屏先给答案（最强/最弱链 · A股覆盖 · 预警命中） ---------- */
  function sumCard(k, name, val, cl, sub) {
    return "<div class='scard'><div class='k'>" + esc(k) + "</div>" +
      "<div class='sc-n'>" + esc(name || "—") + "</div>" +
      "<div class='sc-v " + (cl || "") + "'>" + esc(val || "—") + "</div>" +
      "<div class='sc-d'>" + esc(sub || "") + "</div></div>";
  }
  /* 链名去重：presets 的 `l` 已带 emoji，`icon` 是同一枚（否则会印成「🎮 🎮 游戏/传媒」） */
  function chainLabel(c) {
    var l = String((c && c.l) || ""), ic = String((c && c.icon) || "");
    return (ic && l.indexOf(ic) !== 0) ? (ic + " " + l) : l;
  }
  function renderSummary() {
    var d = S.d, box = $("usSummary"); if (!d || !box) return;
    var chains = (d.chains || []).filter(function (c) { return c.n && c.avg != null; });
    chains.sort(function (a, b) { return b.avg - a.avg; });
    var top = chains[0], bot = chains[chains.length - 1];
    var cnt = d.counts || {};
    var alAll = (d.alerts || []), alHit = alAll.filter(function (a) { return a.triggered; });
    var ths = alAll.map(function (a) { return a.th; }).filter(function (v, i, a) { return v != null && a.indexOf(v) === i; });
    var cov = cnt.coveredChains || 0, all = cnt.chains || 0;
    box.innerHTML =
      sumCard("隔夜最强链", top ? chainLabel(top) : "—", top ? pct(top.avg) : "—", top ? cls(top.avg) : "",
        top ? (top.up + "↑/" + top.dn + "↓ · A股 " + top.aMapped + "/" + top.aTotal) : "无可用美股锚") +
      sumCard("隔夜最弱链", bot ? chainLabel(bot) : "—", bot ? pct(bot.avg) : "—", bot ? cls(bot.avg) : "",
        bot ? (bot.up + "↑/" + bot.dn + "↓ · A股 " + bot.aMapped + "/" + bot.aTotal) : "无可用美股锚") +
      sumCard("A 股覆盖", cov + " / " + all + " 条链", (all - cov) ? (all - cov) + " 条无锚" : "全覆盖", (all - cov) ? "warnfg" : "up",
        (d.quality && d.quality.links ? d.quality.links + " 条个股级映射" : "")) +
      sumCard("跌幅预警", alHit.length + " / " + alAll.length, alHit.length ? "有触发" : "无触发", alHit.length ? "up" : "flat",
        ths.length ? "阈值 " + ths.map(function (t) { return t + "%"; }).join(" / ") : "未配置预警标的");
  }
  /* 筛选 chip 带计数（0 命中的置灰）：避免点了「未覆盖」才发现是空表 */
  function setChipCount(filter, n) {
    var b = document.querySelector('.toolbar .chip[data-filter="' + filter + '"]');
    if (!b) return;
    var c = b.querySelector(".cnt");
    if (c) c.textContent = " " + n;
    b.setAttribute("data-n", n);
    b.classList.toggle("empty", !n);
  }
  function updateChipCounts() {
    var d = S.d; if (!d) return;
    var cnt = d.counts || {}, arr = d.chains || [];
    var cov = cnt.coveredChains || 0, all = cnt.chains || 0;
    setChipCount("covered", cov);
    setChipCount("gaps", all - cov);
    setChipCount("up", arr.filter(function (c) { return c.avg > 0; }).length);
    setChipCount("down", arr.filter(function (c) { return c.avg < 0; }).length);
    setChipCount("alerts", (d.alerts || []).filter(function (a) { return a.triggered; }).length);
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
      var open = function () { openDrawer(el.getAttribute("data-code")); };
      el.addEventListener("click", open);
      el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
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
        "<div class='chg'><span class='" + cls(x.pct) + "'>" + pct(x.pct) + "</span>" + d5html + "</div>" + sparkSvg(cl) + "</div>";
    }).join("") || "<div class='empty'>没有指数报价</div>";
    Array.prototype.forEach.call(box.querySelectorAll(".idx"), function (el) {
      var open = function () { openDrawer(el.getAttribute("data-code")); };
      el.addEventListener("click", open);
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
  /* 空表必须说清原因（三档：搜索无命中 / 今日无预警带阈值 / 方向无命中；链视图多一档"无匹配链"）。 */
  function emptyHint() {
    if (S.q) return "没有匹配「" + S.q + "」的标的";
    var d = S.d || {};
    if (S.filter === "alerts") {
      var ths = (d.alerts || []).map(function (a) { return a.th; }).filter(function (v, i, a) { return v != null && a.indexOf(v) === i; });
      return "今天没有触发预警" + (ths.length ? "（阈值 " + ths.map(function (t) { return t + "%"; }).join(" / ") + "）" : "");
    }
    if (S.filter === "up") return "今天没有上涨的标的";
    if (S.filter === "down") return "今天没有下跌的标的";
    if (S.filter === "covered") return "没有已覆盖的产业链（先补 US_MAP）";
    if (S.filter === "gaps") return "没有未覆盖的产业链";
    if (S.view === "chain") return "没有匹配的产业链";
    return "没有符合筛选的标的";
  }
  function buildByCode(d) {
    var m = {};
    (d.indices && d.indices.items || []).forEach(function (x) { if (x && x.c) m[x.c] = x; });
    (d.groups || []).forEach(function (g) { (g.items || []).forEach(function (x) { if (x && x.c) m[x.c] = x; }); });
    return m;
  }
  function findItem(c) { return S.byCode[c] || null; }
  function openDrawer(c) {
    var x = findItem(c); if (!x) return;
    var link = (S.d.links || {})[c] || null;
    $("usDrawerTitle").textContent = x.l + " · " + x.c;
    var h = "<div class='kv'><span>价格</span><b>" + price(x.price) + "</b></div>" +
      "<div class='kv'><span>涨跌幅</span><b class='" + cls(x.pct) + "'>" + pct(x.pct) + "</b></div>" +
      "<div class='kv'><span>市值</span><b>" + US_CORE.fmtCap(x.mcap) + "</b></div>" +
      "<div class='kv'><span>分组</span><span>" + esc((x.gs || [x.g]).join(" / ")) + (x.tag ? " · " + esc(x.tag) : "") + "</span></div>" +
      "<div class='kv'><span>报价时间</span><span>" + esc(x.ts || "—") + (x.suspect ? " · ⚠ suspect" : "") + "</span></div>";
    if (link && link.items && link.items.length) {
      h += "<h4>影响 A 股（US_MAP · strength 1 高 / 2 中）</h4>";
      h += link.items.map(function (it) {
        var preset = it.preset || link.p || "ai";
        var href = "/storage_dashboard.html?preset=" + encodeURIComponent(preset) + "&q=" + encodeURIComponent(it.code);
        return "<a class='lnk' href='" + esc(href) + "'><span class='code'>" + esc(it.code) + "</span>" +
          "<span class='why' title='" + esc(it.why) + "'>" + esc(it.name || "（名称缺失）") + "</span>" +
          "<span class='why' title='" + esc(it.why) + "'>" + esc(it.why) + "</span>" +
          "<span class='st' title='所属链：" + esc((it.chains || []).join("/")) + "'>" + (it.strength === 1 ? "高" : "中") + "</span></a>";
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
  function viewCtx() {
    return { esc: esc, price: price, emptyHint: emptyHint, openDrawer: openDrawer, sort: function () { return S.sort; }, onSort: onSort };
  }
  function render() {
    var d = S.d; if (!d) return;
    renderHeader(); renderAlerts(); renderSummary(); updateChipCounts(); renderIndices(); renderFx();
    var chainPanel = $("usChainPanel"), groupPanel = $("usGroupPanel");
    if (chainPanel) chainPanel.hidden = S.view !== "chain";
    if (groupPanel) groupPanel.hidden = S.view !== "sector";
    if (S.view === "chain") US_CHAINS.renderChains($("usChains"), d, S, viewCtx());
    else US_CHAINS.renderGroups($("usGroups"), d, S, viewCtx());
    var c = $("usCount"); if (S.view === "chain") c.textContent = (d.counts && d.counts.coveredChains) + "/" + (d.counts && d.counts.chains) + " 条链";
  }
  function onSort(key) {
    var a = US_CORE.spec(S.sort), b = US_CORE.spec(key);
    S.sort = a.kind === b.kind ? US_CORE.nextSortKey(S.sort) : key;
    if ($("usSort")) $("usSort").value = S.sort;
    render();
  }
  async function load(fresh) {
    $("usRefresh").disabled = true; $("usRefresh").textContent = "…";
    try {
      var d = await api("/api/us" + (fresh ? "?fresh=1" : ""));
      S.d = d; S.byCode = buildByCode(d); d._byCode = S.byCode; render();
      loadSparks(fresh); loadFx();
    } catch (e) {
      $("usQuality").className = "quality show warn";
      $("usQuality").textContent = "⚠ 美股数据加载失败：" + (e && e.message || e) + "（不显示假数据）";
      $("usGroups").innerHTML = "<div class='empty'>加载失败，请稍后刷新</div>";
      $("usChains").innerHTML = "<div class='empty'>加载失败，请稍后刷新</div>";
    } finally { $("usRefresh").disabled = false; $("usRefresh").textContent = "↻ 刷新"; }
  }
  async function loadSparks(force) {
    if (!force && S.sparkAt && Date.now() - S.sparkAt < 5 * 60000) return;
    try {
      var j = await api("/api/uskline?symbols=.DJI,.IXIC,.INX,.NDX");
      (j.list || []).forEach(function (x) { if (x && x.closes) S.sparks[String(x.symbol).replace(/^\./, "")] = x.closes; });
      S.sparkAt = Date.now(); renderIndices();
    } catch (e) { /* sparkline 是增强项 */ }
  }
  async function loadFx() {
    try { S.fx = await api("/api/fx"); renderFx(); } catch (e) { S.fx = null; renderFx(); }
  }
  function bind() {
    applyTheme(themeNow());
    var tb = $("usTheme");
    if (tb) tb.addEventListener("click", function () { applyTheme(Theme.toggle()); });
    $("usRefresh").addEventListener("click", function () { load(true); });
    $("usDrawerClose").addEventListener("click", closeDrawer);
    $("usMask").addEventListener("click", closeDrawer);
    $("usQ").addEventListener("input", function (e) { S.q = e.target.value.trim(); render(); });
    if ($("usSort")) { US_CORE.fillSort($("usSort")); $("usSort").addEventListener("change", function (e) { S.sort = e.target.value; render(); }); }
    Array.prototype.forEach.call(document.querySelectorAll(".toolbar .chip[data-filter]"), function (b) {
      b.addEventListener("click", function () {
        S.filter = b.getAttribute("data-filter") || "all";
        Array.prototype.forEach.call(document.querySelectorAll(".toolbar .chip[data-filter]"), function (x) { x.classList.toggle("on", x === b); });
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll(".toolbar .chip[data-view]"), function (b) {
      var act = function () {
        S.view = b.getAttribute("data-view") === "sector" ? "sector" : "chain";
        Array.prototype.forEach.call(document.querySelectorAll(".toolbar .chip[data-view]"), function (x) { x.classList.toggle("on", x === b); });
        render();
      };
      b.addEventListener("click", act);
      b.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeDrawer(); });
    setInterval(function () { if (!document.hidden) load(false); }, 60000);
  }
  bind(); load(false);
})();
