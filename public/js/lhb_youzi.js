/* =============================================================================
 * lhb_youzi.js — 龙虎榜页「今日游资席位」面板（2026-11-30 新增）
 *
 * 数据来源：`/api/lhb` 的 `lhb.youzi`（服务端 `src/server/lhb_youzi.js` 的唯一聚合）。
 *   本文件**不取数、不重算口径、不猜标签**：只把服务端给的 A/B 席位与 C-低分开展示。
 *
 * 展示纪律：
 *   · 主列表**只有 A/B 层**（有公开名单命中）；C-低单独折叠在「低置信」里，写明"单项观测、不进排序"；
 *   · 每行给「名号 / 营业部 / 买入 / 卖出 / 净额 / 涉及个股」，个股点击 = 写入搜索框（复用既有筛选）；
 *   · 空/滞后/失败/统计中**各给不同理由**，不画 0（`lhb.youzi.ok === false` 时直接显示 why）；
 *   · 金额单位亿元；缺字段显示「—」，不补 0。
 * ==========================================================================*/
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function yi(v) { var n = num(v); if (n == null) return "—"; var s = (n / 1e8).toFixed(2); return s === "-0.00" ? "0.00" : s; }
  function cls(v) { var n = num(v); return n == null ? "" : (n > 0 ? "up" : (n < 0 ? "down" : "flat")); }
  function tag(kind, text, title) { return "<span class='tag " + kind + "'" + (title ? " title='" + esc(title) + "'" : "") + ">" + esc(text) + "</span>"; }

  /** 一行：名号 + 营业部（单行省略，全文在 title）+ 金额 + 涉及个股（点击定位，不新开页）。 */
  function rowHtml(x) {
    var label = x.alias ? esc(x.alias) : (x.cats && x.cats.indexOf("active") >= 0 ? "活跃" : (x.cats && x.cats.indexOf("youzi") >= 0 ? "游资" : "量化"));
    var codes = (x.codes || []).slice(0, 6).map(function (c) {
      return "<button class='yzcode' type='button' data-yz-code='" + esc(c) + "' title='打开右侧详情 " + esc(c) + "（不在当前页时先筛出）'>" + esc(c) + "</button>";
    }).join("");
    var more = (x.codes || []).length > 6 ? "<span class='sub'> +" + ((x.codes || []).length - 6) + "</span>" : "";
    return "<tr><td class='yzname'><b>" + label + "</b>" +
      " <span class='sub yzfull' title='" + esc(x.name) + "'>" + esc(x.name) + "</span></td>" +
      "<td class='up'>" + yi(x.buy) + "</td><td class='down'>" + yi(x.sell) + "</td>" +
      "<td class='" + cls(x.net) + "'>" + (x.net == null ? "—" : (x.net > 0 ? "+" : "") + yi(x.net)) + "</td>" +
      "<td class='yzwin' title='接口 winseat 给的**历史命中率**（样本窗口以接口为准，接口未公开）'>" + (x.winRate == null ? "<span class='sub'>—</span>" : Math.round(x.winRate * 100) + "%") + "</td>" +
      "<td class='yzcodes'>" + (codes || "<span class='sub'>—</span>") + more + "</td></tr>";
  }
  function tableHtml(id, rows, emptyText) {
    return "<div class='tblwrap yzwrap'><table id='" + id + "' class='yztbl'><thead><tr><th>名号 / 营业部</th><th>买入(亿)</th><th>卖出(亿)</th><th>净额(亿)</th><th>胜率</th><th>涉及个股</th></tr></thead><tbody>" +
      (rows.length ? rows.map(rowHtml).join("") : "<tr><td colspan='6' class='empty'>" + esc(emptyText) + "</td></tr>") + "</tbody></table></div>";
  }

  function fmtTime(ts) { if (!ts) return "—"; var d = new Date(ts); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); }
  function winBuyTable(rows) {
    var body = rows.map(function (x) {
      var bs = (x.branches || []).slice(0, 3).map(function (b) { return esc(b.name).slice(0, 10) + (b.winRate == null ? "" : "·" + Math.round(b.winRate * 100) + "%"); }).join(" / ");
      return "<tr><td><b>" + esc(x.name) + "</b> <span class='sub'>" + esc(x.code) + "</span></td><td class='" + (x.net > 0 ? "up" : "down") + "'>" + yi(x.net) + "</td><td class='" + (x.upPct > 0 ? "up" : "down") + "'>" + (x.upPct == null ? "—" : x.upPct.toFixed(2) + "%") + "</td><td class='yzcodes' title='" + esc(bs) + "'>" + esc(bs || "—") + "</td></tr>";
    }).join("");
    return "<div class='tblwrap yzwrap'><table class='yztbl'><thead><tr><th>股票</th><th>净额(亿)</th><th>涨幅</th><th>参与席位（胜率）</th></tr></thead><tbody>" + body + "</tbody></table></div>";
  }
  function activeTable(rows) {
    var body = rows.map(function (x) {
      return "<tr><td class='yzname'><span class='sub'>" + esc(x.name) + "</span></td><td class='up'>" + yi(x.buy) + "</td><td class='yzcodes'>" + (x.codes || []).slice(0, 6).join(" ") + ((x.codes || []).length > 6 ? " +" + (x.codes.length - 6) : "") + "</td></tr>";
    }).join("");
    return "<div class='tblwrap yzwrap'><table class='yztbl'><thead><tr><th>席位</th><th>买入(亿)</th><th>关联个股</th></tr></thead><tbody>" + body + "</tbody></table></div>";
  }

  /** 面板 HTML（纯函数；套件直接喂 payload 测）。 */
  function panelHtml(S) {
    var d = S && S.data;
    if (!d) return "<div class='empty'>加载中…</div>";
    if (!d.ok) return "<div class='empty'>没有数据（取数失败或未到发布日）</div>";
    var y = (d.lhb || {}).youzi;
    if (!y) return "<div class='empty'>服务端未返回游资统计（旧版本接口或缓存）</div>";
    if (!y.ok) return "<div class='empty'>" + esc(y.why || "游资统计不可用") + "</div>";
    var seats = y.seats || [], low = y.lowConf || [];
    var dayTxt = String(y.day || "—").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    var head = "<div class='yzsum'>榜单日 " + esc(dayTxt) + " · A/B 席位 <b>" + (y.aN || 0) + "</b> 席（覆盖 " + (Object.keys(y.byCode || {}).length) + " 只票）" +
      " · 低置信 " + (y.cN || 0) + " 席" + (y.cached ? " · 缓存" : " · 刚取") + (y.partial ? " · <b>部分取数失败</b>" : "") + "</div>";
    /* 首屏只铺 Top 12（42 席全铺实测高 2131px，把整页拉到 3536px）；其余折叠。 */
    var TOPN = 12, top = seats.slice(0, TOPN), rest = seats.slice(TOPN);
    var main = tableHtml("youziTbl", top, "今日没有 A/B 名单命中的席位（行业/名单未覆盖 ≠ 没有游资）");
    var more = rest.length ? "<details class='yzmore'><summary>其余 " + rest.length + " 席（按买入额降序）</summary>" +
      tableHtml("youziTblMore", rest, "") + "</details>" : "";
    var lowHtml = low.length
      ? "<details class='yzlow'><summary>低置信席位 " + low.length + " 席（C-低：单项观测，<b>不进排序/统计</b>）</summary>" +
        tableHtml("youziLowTbl", low, "") + "</details>"
      : "";
    /* ★ 2026-12-03：胜率读数 —— 三份日榜（ashareapi 专业版）。与 A/B 名单**并列**、不覆盖；失败只说明原因。 */
    var rk = y.rank || null, rkHead = "";
    if (rk) {
      var rkOk = !!rk.ok;
      rkHead = "<div class='yzsum yzrank'>" + (rkOk
        ? ("胜率榜：活跃席位 <b>" + (rk.active || []).length + "</b> · 高胜率席位 <b>" + (rk.winSeats || []).length + "</b> · 高胜率买入 <b>" + (rk.winBuys || []).length + "</b> · 取自 " + fmtTime(rk.fetchedAt))
        : ("胜率榜不可用：" + esc(((rk.errors || [])[0] || {}).reason || rk.why || "未取到"))) + "</div>";
    }
    var winBuyHtml = (rk && (rk.winBuys || []).length)
      ? "<details class='yzmore'><summary>⭐ 高胜率买入 " + rk.winBuys.length + " 只（席位胜率来自 winbuy，非买入建议）</summary>" + winBuyTable(rk.winBuys) + "</details>"
      : "";
    var activeHtml = (rk && (rk.active || []).length)
      ? "<details class='yzmore'><summary>🔥 今日活跃席位 " + rk.active.length + "（按买入额）</summary>" + activeTable(rk.active) + "</details>"
      : "";
    return head + main + more + lowHtml + rkHead + winBuyHtml + activeHtml;
  }

  var retried = false;
  function render(S) {
    mount();   /* ★ 2026-12-03：此前 mount 没有调用点 ⇒ 点击监听从未挂上（死点击） */
    var box = $("youziBox");
    if (!box) return;
    box.innerHTML = panelHtml(S);
    var note = $("youziNote"), d = S && S.data, y = d && d.lhb && d.lhb.youzi;
    /* ★ 2026-12-03：首次「统计中」在 20 秒后自动刷一次（只一次），不让用户干等 5 分钟轮询 */
    if (!retried && y && !y.ok && /统计中/.test(String(y.why || ""))) { retried = true; setTimeout(function () { var b = document.getElementById("btnRefresh"); if (b && !document.hidden) b.click(); }, 20000); }
    if (note) {
      if (!y) note.textContent = "";
      else if (!y.ok) note.textContent = y.why || "不可用";
      else note.textContent = "A/B 只统计公开名单命中；C-低只作提示，不指认 · 每只票只取金额量级最大的那条上榜原因 · 胜率=接口 winseat 的历史命中率（逐席位 is_youzi 需机构版，本页不画）";
    }
  }

  /** 点「涉及个股」= 打开本页既有的右侧个股详情抽屉：
   *  ① 该行在当前页 ⇒ 直接点它（复用 lhb_app.openLhb 的完整上下文：zt/同榜/产业链/席位）；
   *  ② 不在当前页（主表分页）⇒ 先用搜索框筛出这一行再点；
   *  ③ 仍找不到 ⇒ 还原搜索框并返回 false（调用方退化为「只筛选」，不静默、不留空筛选）。
   *  `doc` / `q` 可注入（套件零 DOM 测）。 */
  function openCode(code, doc, q) {
    doc = doc || document; q = q || $("q");
    if (!code) return false;
    var sel = "#lhbTbl tbody tr[data-code=\"" + code + "\"]";
    var tr = doc.querySelector(sel);
    if (tr) { tr.click(); return true; }
    if (!q) return false;
    var prev = q.value;
    q.value = code; q.dispatchEvent(new Event("input", { bubbles: true }));
    tr = doc.querySelector(sel);
    if (tr) { tr.click(); return true; }
    q.value = prev; q.dispatchEvent(new Event("input", { bubbles: true }));
    return false;
  }
  /* 点击入口：优先开详情；实在找不到才退回旧行为（只筛选）。 */
  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var btn = t.closest("[data-yz-code]");
    if (!btn) return;
    var code = btn.getAttribute("data-yz-code");
    if (!code) return;
    e.preventDefault();
    if (openCode(code)) return;
    var q = $("q");
    if (q) { q.value = code; q.dispatchEvent(new Event("input", { bubbles: true })); }
  }
  var mounted = false;
  function mount() {
    if (mounted) return;
    document.addEventListener("click", onClick);
    mounted = true;
  }

  window.LhbYouzi = { render: render, mount: mount, panelHtml: panelHtml, rowHtml: rowHtml,
    _pure: { panelHtml: panelHtml, rowHtml: rowHtml, yi: yi, openCode: openCode } };
})();
