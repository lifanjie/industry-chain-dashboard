/* =============================================================================
 * news_filter_parts.js — 消息面筛选栏的两块**纯渲染**部件（2026-11-09 从 news_filter_view.js 拆出）
 *
 * 为什么拆：`news_filter_view.js` 在 lint 的**文件长度棘轮**里（基线 252 行）。本轮独立页 `/news`
 *   需要给它加「宿主登记 / 深链行」两项能力（+32 行），高于容差 5 —— 本仓纪律是「热点文件只许拆分、
 *   不许加长」，所以把两块与状态无关的渲染搬出来：
 *     ① `injectStyles()`：筛选栏/分页栏的样式（主题化后的 CSS 变量版）；
 *     ② `paginationBar()`：分页栏（页码 + 每页条数）。
 *   两块都**只吃入参、不读模块状态**（pageSize 由调用方传），所以搬出来不改变任何行为。
 *
 * 加载顺序：必须在 `news_filter_view.js` **之前**（它调用本文件；本文件不存在时它会静默降级）。
 * 登记四处：页面 `<script src>` / sw.js SHELL / server.js STATIC_ALLOW / pack_deploy FRONTEND。
 * ==========================================================================*/
"use strict";
(function () {
  var PAGE_SIZES = [20, 50, 100];

  /* ---------- 注入样式（只一次） ----------
   * 全部走 dashboard.css 的变量：深/浅/高对比三种主题同一份规则（早期版本写死深色 hex，
   * 浅色主题下筛选栏是一块深色补丁 —— 独立页两种主题都要用）。 */
  function injectStyles() {
    if (typeof document === "undefined") return;
    if (document.getElementById("newsFilterStyles")) return;
    var s = document.createElement("style");
    s.id = "newsFilterStyles";
    s.textContent = ".nfilt{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0;padding:8px;background:var(--panel2);border:1px solid var(--line);border-radius:8px;}"
      + ".nfilt-m{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0;padding:6px;background:var(--panel2);border:1px solid var(--line);border-radius:8px;}"
      + ".nsel{background:var(--panel);color:var(--txt);border:1px solid var(--line);border-radius:6px;padding:5px 8px;font-size:calc(13px * var(--fs));}"
      + ".nsel-m{background:var(--panel);color:var(--txt);border:1px solid var(--line);border-radius:6px;padding:5px 6px;font-size:calc(12px * var(--fs));flex:1;min-width:0;}"
      + ".nbtn{background:var(--panel);color:var(--txt);border:1px solid var(--line);border-radius:6px;padding:5px 10px;font-size:calc(13px * var(--fs));cursor:pointer;}"
      + ".nbtn:disabled{opacity:.4;cursor:default;}"
      + ".nbtn:hover:not(:disabled){border-color:var(--accent);}"
      + ".npag,.npag-m{display:flex;gap:8px;align-items:center;justify-content:center;margin:10px 0;font-size:calc(13px * var(--fs));color:var(--sub);}"
      + ".npag-m{font-size:calc(12px * var(--fs));gap:4px;}";
    /* ⚠ 明细行的深链样式 `.nvcode` 不在这里：它只在独立页出现（linkBase 模式），
     *   放进 workbench.css 才能被 `tools/class_audit.js` 看见（运行期注入的样式串它识别不到 ⇒ 误报"没有规则"）。 */
    document.head.appendChild(s);
  }

  /* ---------- 分页栏 ---------- */
  function paginationBar(pag, total, mobile, pageSize) {
    if (!pag) return "";
    var cls = mobile ? "npag-m" : "npag";
    var h = '<div class="' + cls + '">';
    h += '<span>共 ' + total + " 条</span>";
    h += '<button class="nbtn" data-act="newsPage" data-arg="[&quot;prev&quot;]"' + (pag.page <= 1 ? " disabled" : "") + ">‹ 上一页</button>";
    h += "<span>第 " + pag.page + " / " + pag.totalPages + " 页</span>";
    h += '<button class="nbtn" data-act="newsPage" data-arg="[&quot;next&quot;]"' + (pag.page >= pag.totalPages ? " disabled" : "") + ">下一页 ›</button>";
    h += '<select class="' + (mobile ? "nsel-m" : "nsel") + '" data-act="newsPageSize" data-arg="[]">';
    PAGE_SIZES.forEach(function (sz) {
      h += '<option value="' + sz + '"' + (pageSize === sz ? " selected" : "") + ">" + sz + " 条/页</option>";
    });
    h += "</select></div>";
    return h;
  }

  window.NewsFilterParts = { injectStyles: injectStyles, paginationBar: paginationBar, PAGE_SIZES: PAGE_SIZES };
})();
