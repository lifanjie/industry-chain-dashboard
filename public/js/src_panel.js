/* =============================================================================
 * src_panel.js — 「数据源与限流」面板（★ 2026-12-01）
 *
 * 为什么要有它：同一件事（现在用的是哪个源、降级了多少只、东财还要冷却多久、凭据有没有、今天花了多少次
 *   付费额度）此前散在**四个地方**：页头徽章、健康横幅 headine、chips 里的长注释、帮助文档。
 *   读的人要在四处拼一个结论，而任何一处都说不全 —— 这里把它收成**一张表**，入口是页头徽章（可点）。
 *
 * 口径（一律读服务端 `/api/health`，浏览器**不重算**）：
 *   · 资金流空行优先读 `flowSources.missing`（按 null 值数；老产物没有它才退回 `none` —— 按标签数，
 *     实测 20261129 两者差 17 倍：113 vs 1914）
 *   · 凭据只显示**有无**（`upstream.env`），永远不显示 key 的值
 *
 * 渐进增强：页面不需要预留任何标记 —— 第一次 `open()` 时自建遮罩（类名 `.srcmask/.srcpanel`，
 *   样式在两个页面的 CSS 里）。所以它可以被任何页面加载，没有挂载点也不会报错。
 * ==========================================================================*/
(function () {
  "use strict";
  var CACHE = null, AT = 0, TTL = 30000;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }
  function num(v) { return (typeof v === "number" && isFinite(v)) ? v : null; }
  function yi(v) { return v == null ? "—" : (Math.round(v / 1e6) / 100) + " 亿"; }
  function ageTxt(sec) {
    var n = num(sec); if (n == null) return "—";
    if (n < 60) return n + " 秒前";
    if (n < 3600) return Math.round(n / 60) + " 分钟前";
    return (Math.round(n / 360) / 10) + " 小时前";
  }
  function row(k, v, tip) {
    return "<tr><th>" + esc(k) + "</th><td" + (tip ? ' title="' + esc(tip) + '"' : "") + ">" + v + "</td></tr>";
  }

  /** 把 `/api/health` 载荷渲染成 HTML（纯函数：给定载荷出字符串，便于单测与复用）。 */
  function html(h) {
    if (!h) return "<div class='srcnote'>取不到 /api/health（服务可能未启动或需要登录）。</div>";
    var s = h.snapshot || {}, fs = s.flowSources || {}, up = h.upstream || {}, env = up.env || {}, pt = up.paidToday, ft = s.ftFlow || {};
    var miss = num(fs.missing) != null ? fs.missing : num(fs.none);
    var total = num(fs.total) != null ? fs.total : num(s.count);
    var cool = s.blockedUntil ? Math.max(0, Math.ceil((Date.parse(s.blockedUntil) - Date.now()) / 60000)) : 0;
    var q = num(up.quoteCooldownMs);
    var out = "<table class='srctab'>";
    out += row("行情源", esc(s.source || "—") + (num(s.fallbackCount) ? "（降级 <b>" + s.fallbackCount + "</b> 只）" : ""),
      "eastmoney=东财 push2；+tencent=部分标的已降级腾讯；ashareapi=付费行情");
    if (s.blocked) out += row("东财冷却", cool > 0 ? ("<b class='warn'>还剩 " + cool + " 分钟</b>") : "已恢复", "连续连接层失败触发止损，冷却期内不发请求");
    if (q != null) out += row("实时行情熔断", q > 0 ? "<b class='warn'>" + Math.ceil(q / 60000) + " 分钟</b>" : "未熔断", "只影响 /api/ulist 这条实时行情路");
    out += row("资金流口径", "东财 <b>" + (fs.eastmoney || 0) + "</b> · 腾讯 " + (fs.tencent || 0) + " · 新浪 " + (fs.sina || 0) + " · FTShare " + (fs.ftshare || 0) +
      " · <b class='warn'>空 " + (miss == null ? "—" : miss) + "</b>" + (total ? " / " + total : ""),
      "东财 f62 与新浪 netamount 尺度不同（|主力占比| 中位 5.23% vs 8.34%），跨股票横比需谨慎");
    if (ft.skipped || ft.error) out += row("FTShare 补缺", esc(ft.error || ft.skipped), "资金流为空的行优先用 FTShare 整市场补（与东财同口径）");
    else if (num(ft.filled)) out += row("FTShare 补缺", "已补 <b>" + ft.filled + "</b> 只", null);
    /* ★ 2026-12-01：付费 /v1/quote 没有 PE/市值 ⇒ 那两列由东财同响应或最近快照补，**哪一口要让人看见** */
    var ms = (typeof window !== "undefined" && window.__metaSrc) || null;
    if (ms) out += row("PE/市值来源", ms === "snapshot" ? "最近快照（≤5 分钟，非实时）" : "东财同响应（实时）", "付费 /v1/quote 没有 f9/f20/f21；这一批是用哪一口补的（`metaSrc`）");
    out += row("凭据", "FTShare " + (env.ftshare ? "<b class='ok'>✓</b>" : "<b class='warn'>✗</b>") +
      " · 付费行情 " + (env.ashare ? "<b class='ok'>✓</b>" : "<b class='warn'>✗</b>"), "只显示有无；值永不显示，也不进日志");
    if (pt) out += row("付费额度", "今日已用 <b>" + pt.used + "</b> 次（" + esc(pt.day) + "）", "ashare_usage.json；买断总量 10 万次");
    out += row("快照", esc(String(s.ts || "").slice(0, 16).replace("T", " ")) + " · " + ageTxt(s.ageSec) +
      (s.date ? " · 数据日 " + esc(s.date) : ""), "ts 是文件写入时间；数据日以快照自报 date 为准");
    if (h.session) out += row("开市态", (h.session.open ? "盘中" : "未开盘") + "（" + esc(h.session.state || "—") + (h.session.why ? "，" + esc(h.session.why) : "") + "）", "state 是日历口径（交易日/周末/节假日），open 才是当前是否在交易时段");
    if (h.lastError && h.lastError.error) out += row("最近上游错误", "<span class='warn'>" + esc(String(h.lastError.error).slice(0, 80)) + "</span>", null);
    out += "</table>";
    if (h.items && h.items.length) {
      out += "<div class='srclist'>" + h.items.map(function (x) {
        return "<div class='srcline lv-" + esc(x.level || "ok") + "'>" + (x.level === "ok" ? "✅" : x.level === "error" ? "⛔" : "⚠️") + " " + esc(x.text) + "</div>";
      }).join("") + "</div>";
    }
    out += "<div class='srcnote'>口径：资金流「空」按 <b>mainFlow == null</b> 逐行数（不是按来源标签）；" +
      "东财限流是**按连接**封的 —— 冷却期内一次请求都不发，比反复重试更容易恢复。</div>";
    return out;
  }

  function host() {
    var el = document.getElementById("srcMask");
    if (el) return el;
    el = document.createElement("div");
    el.id = "srcMask";
    el.className = "srcmask";
    el.setAttribute("data-act", "closeSrcPanel");
    el.innerHTML = "<div class='srcpanel' data-act='@stop'>" +
      "<div class='srchead'><b>📡 数据源与限流</b><button data-act='closeSrcPanel' aria-label='关闭'>✕</button></div>" +
      "<div id='srcBody'><div class='srcnote'>加载中…</div></div></div>";
    (document.body || document.documentElement).appendChild(el);
    return el;
  }

  function draw(h) {
    var b = document.getElementById("srcBody");
    if (b) b.innerHTML = html(h);
  }

  function open() {
    host().hidden = false;
    var body = document.getElementById("srcBody");
    if (CACHE && Date.now() - AT < TTL) { draw(CACHE); return; }
    if (body) body.innerHTML = "<div class='srcnote'>加载中…</div>";
    try {
      fetch("/api/health", { credentials: "same-origin", cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { CACHE = j; AT = Date.now(); draw(j); })
        .catch(function () { draw(null); });
    } catch (e) { draw(null); }
  }
  function close() { var el = document.getElementById("srcMask"); if (el) el.hidden = true; }

  if (typeof window !== "undefined") {
    window.SrcPanel = { open: open, close: close, html: html, host: host };
    window.openSrcPanel = open;
    window.closeSrcPanel = close;
  }
})();
