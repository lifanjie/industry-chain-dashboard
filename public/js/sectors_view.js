/* =============================================================================
 * sectors_view.js — 「🌐 资金纵深」的**入口与适配层**（桌面与手机共用同一份实现）
 *
 * ★ 2026-11-11：渲染与交互整块搬到 `public/js/sectors_panel.js`（模型可在 Node 里单测）。
 *   本文件只留三件事，**不含任何口径**：
 *     ① `html(S, meta, deps)` —— 转发到 SectorsPanel（桌面弹窗与测试都用这个签名，调用方零改动）；
 *     ② `load(cb, force)`     —— 懒加载 `sectors_data.js`（约 158KB；不点不开就不下）；
 *     ③ `openM()`             —— 手机抽屉入口（`data-act="openSecM"`），加载完再交给同一份渲染。
 *   旧实现把 8 张表/9 张卡平铺在这个文件里（247 行），既过不了长度棘轮，也没法单测。
 *
 * 依赖注入（`deps`）：`esc` / `PRESETS` / `state` / `trendInds` / `mobile` —— 与旧实现完全一致。
 * ==========================================================================*/
"use strict";
(function () {
  const esc0 = function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  };

  /** 渲染模块（**惰性取**：两页的脚本顺序不同，也不影响这里拿得到） */
  function panel() {
    if (typeof window !== "undefined" && window.SectorsPanel) return window.SectorsPanel;
    try { if (typeof require === "function") return require("./sectors_panel.js"); } catch (e) { }
    return null;
  }
  /** 渲染（纯字符串，无 DOM 操作）。`S` = SECTORS，`meta` = SECTORS_META。 */
  function html(S, meta, deps) {
    const p = panel();
    if (p && typeof p.html === "function") return p.html(S, meta, deps);
    return '<div class="' + ((deps && deps.mobile) ? "empty" : "fempty") + '">渲染模块未加载（sectors_panel.js）</div>';
  }

  /* ---------- 懒加载 ---------- */
  let DATA = null, ERR = "", LOADING = false;
  /** 懒加载 `sectors_data.js`（单飞 + 缓存）。`cb(S, errText)`：给不了数据时 `S` 为 null、`errText` 说清原因。 */
  function load(cb, force) {
    const done = typeof cb === "function" ? cb : function () { };
    if (DATA && !force) return done(DATA, "");
    if (typeof window !== "undefined" && window.SECTORS && !force) { DATA = window.SECTORS; return done(DATA, ""); }
    if (LOADING) return;                       /* 单飞：正在下就别再插一个 <script> */
    LOADING = true; ERR = "";
    const s = document.createElement("script");
    s.src = "sectors_data.js";
    s.onload = () => {
      LOADING = false;
      if (!window.SECTORS) { ERR = "数据为空（sectors_data.js 里没有 SECTORS）"; return done(null, ERR); }
      DATA = window.SECTORS; done(DATA, "");
    };
    s.onerror = () => { LOADING = false; ERR = "加载失败：请在服务器执行 node src/fetch/fetch_sectors.js --only boards 生成 sectors_data.js"; done(null, ERR); };
    document.head.appendChild(s);
  }

  /** 手机端入口（`data-act="openSecM"`，由本模块注册 ⇒ `mobile_app.js` 不必再长一行）。
   *  依赖**从手机页的全局取**（`PRESETS` / `state` / `trendInds` / `esc` 与桌面同名同义，所以没有口径分叉）；
   *  缺哪个就退化成"该列显示 —"，绝不抛。
   *  ⚠ 挂载只走手机页自己的 `openToolM(title, html)`（它负责开抽屉 + 填抽屉正文）——
   *  本文件是**两页共用**的，直接按 id 取那个**只存在于手机页**的容器，会让桌面页的
   *  "无缺失 DOM id"静态守卫误报（那条守卫不剥注释）。 */
  function openM() {
    const g = (typeof window !== "undefined") ? window : {};
    if (typeof g.openToolM !== "function") return;     /* 只有手机页有这个抽屉入口 */
    let PR = g.PRESETS, ST = g.state, TI = g.trendInds, ES = esc0;
    try { if (typeof PRESETS !== "undefined") PR = PRESETS; } catch (e) { }
    try { if (typeof state !== "undefined") ST = state; } catch (e) { }
    try { if (typeof trendInds !== "undefined") TI = trendInds; } catch (e) { }
    try { if (typeof esc !== "undefined") ES = esc; } catch (e) { }
    const TITLE = "🌐 资金纵深";
    g.openToolM(TITLE, '<div class="empty">正在加载资金纵深数据（sectors_data.js，约 158KB）…</div>');
    load(function (S, errText) {
      if (errText || !S) return g.openToolM(TITLE, '<div class="empty">' + ES(errText || "无数据") + "</div>");
      const meta = (typeof SECTORS_META !== "undefined") ? SECTORS_META : (g.SECTORS_META || null);
      g.openToolM(TITLE, html(S, meta, { PRESETS: PR, state: ST, trendInds: TI, esc: ES, mobile: true }));
    }, false);
  }

  const api = { html: html, esc: esc0, load: load, openM: openM };
  if (typeof window !== "undefined") { window.SectorsView = api; if (!window.openSecM) window.openSecM = openM; }
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
