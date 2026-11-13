"use strict";
/* =============================================================================
 * test/_frontend_source.js — 前端"合并检索源"的唯一实现（P2 #9 之后所有套件共用）
 *
 * 背景：三个页面的**内联 `<script>` 已全部外链化**（`dashboard_boot/app.js`、`mobile_boot/app.js`、`auth_app.js`），
 * 于是"只读页面 HTML"再也找不到函数/常量 —— 实测一次外链化就让 4 个套件里 20+ 条静态断言变红
 * （它们原本查的是"内联 JS 就在页面里"这个事实）。正确做法不是放宽断言，而是**恢复原有检索语义**：
 *   `withScripts(page)` = 页面标记 + 它加载的前端脚本（按 `<script src>` 顺序）+
 *   页面上**残留**的内联段（如果以后又有人加回内联块，这里也能看见）
 * ⇒ "外链化之前"与"之后"对这些断言完全等价。
 *
 * ⚠ 两个清单必须跟着页面走：页面新增/改名前端脚本时要同步（`test_dashboard` 8e 会检查
 * "页面引用的脚本都在白名单/壳缓存/磁盘"，但那查的是登记，不查这张检索表）。
 * ==========================================================================*/
const fs = require("fs");
const path = require("path");
const SP = require(path.join(__dirname, "..", "static_paths.js"));
const PUB = rel => SP.resolveStatic(rel) || path.join(__dirname, "..", rel);

/* 按页面里的加载顺序（阅读时便于与 `<script src>` 对照） */
const DESKTOP_JS = ["dashboard_boot.js", "ui_core.js", "event_delegate.js", "pw_policy.js", "market_data.js",
  /* ★ 2026-10-05：**筹码分析描述**要跑在浏览器里（`cyq_view` 的「🔎 筹码分析」块读 `window.CyqAnalysis`）
   *   ⇒ 把内核 `cyq_core.js`（分档函数的唯一实现）与分析文本层 `cyq_analysis.js` 一起上两页。
   *   ⚠ 顺序：core 在前（analysis 运行时读 `CyqCore.wBand/kBand/shapeText`），两者都必须在 `cyq_view.js` 之前。 */
  "cyq_core.js", "cyq_analysis.js", "chart_view.js",
  "cyq_view.js", "positions_panel.js", "positions.js", "signals_data.js", "signals_view.js", "signals_panel.js", "picks_side_view.js", "picks_view.js", "render_table.js", "futures_view.js",
  /* ★ 2026-11-09：消息面弹窗下线 ⇒ `news_feed_view.js` / `news_filter_view.js` 不再由桌面页加载（只剩手机页与 /news）；
   *   2026-10-02 起「资金纵深」渲染是两页共用的 `sectors_view.js`（不抽 = 两端口径分叉）。 */
  "sectors_panel.js", "sectors_view.js", "chain_panel.js", "compare_panel.js", "backtest_panel.js", "dashboard_app.js",
  /* ★ 2026-10-02：推送弹窗整块从 `dashboard_app.js` 拆出（它是长度棘轮热点）——
   *   **只上桌面页**：`mobile.html` 有自己的推送路径，而且没有 `#pushBody`/`fetchJson` 的同一套壳。 */
  "push_view.js", "focus_trap.js"];
const MOBILE_JS = ["event_delegate.js", "ui_core.js", "cyq_core.js", "cyq_analysis.js", "futures_view.js", "picks_side_view.js", "picks_view.js", "cyq_view.js",
  "sectors_panel.js", "sectors_view.js", "chain_panel.js", "compare_panel.js", "backtest_panel.js", "signals_data.js", "positions_panel.js", "signals_panel.js", "mobile_boot.js", "mobile_app.js", "focus_trap.js"];const AUTH_JS = ["event_delegate.js", "pw_policy.js", "auth_app.js"];

function withScripts(pageFile, list) {
  const head = fs.readFileSync(PUB(pageFile), "utf8");
  const inline = [...head.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join("\n;\n");
  const ext = list.filter(f => fs.existsSync(PUB(f))).map(f => fs.readFileSync(PUB(f), "utf8"));
  /* ★ P2：页面的 `<style>` 已外链成 `public/css/*.css`（`<link rel="stylesheet" href="x.css">`）。
   * 样式类静态断言（字号变量 `--fs`、`font-size` 是否都走 calc…）原本直接读页面标记，外链后
   * `indexOf("<style>")` 返回 −1 ⇒ 断言**静默变永真**。所以这里把 `<link>` 指向的 CSS 一并并进合并源，
   * 让"外链前/后"对这些断言等价（与内联 `<script>` 外链化时同一个处理套路）。 */
  const css = [...head.matchAll(/<link[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["']/g)]
    .map(m => m[1]).filter(u => /^[\w.-]+\.css$/.test(u))
    .filter(u => fs.existsSync(PUB(u))).map(u => fs.readFileSync(PUB(u), "utf8"));
  return [head, inline].concat(css).concat(ext).join("\n;\n");
}

/* 把 JS 注释区间抹成等长空格（偏移不变，便于"抹完再定位"）。
 * 为什么需要：`event_delegate.js` 自己的文档注释里就写着 `onclick="…"` 的对照示例，
 * 不剥注释去数"内联 on*"会把它当真属性 —— 实测合并源报 6 处、真实 0 处，
 * 于是"CSP 能否收紧"的结论就是假的。
 * ⚠ `tools/inline_events_to_delegation.js` 里有一份同样的算法（那个工具是独立 CLI，不 require 本文件）；
 *   改这里时记得同步那份，两处算法漂移会让"工具说搬完了、门禁说还有"打架。 */
function stripComments(text) {
  const out = text.split("");
  let i = 0, mode = null, q = null;                       /* mode: "line" | "block"；q: 当前字符串引号 */
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (mode === "line") { if (c === "\n") mode = null; else out[i] = " "; i++; continue; }
    if (mode === "block") {
      if (c === "*" && n === "/") { out[i] = out[i + 1] = " "; i += 2; mode = null; continue; }
      out[i] = (c === "\n" ? "\n" : " "); i++; continue;
    }
    if (q) { if (c === "\\") { i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === "\"" || c === "'" || c === "`") { q = c; i++; continue; }
    if (c === "/" && n === "/") { mode = "line"; out[i] = out[i + 1] = " "; i += 2; continue; }
    if (c === "/" && n === "*") { mode = "block"; out[i] = out[i + 1] = " "; i += 2; continue; }
    i++;
  }
  return out.join("");
}

module.exports = {
  PUB: PUB,
  DESKTOP_JS: DESKTOP_JS,
  MOBILE_JS: MOBILE_JS,
  AUTH_JS: AUTH_JS,
  withScripts: withScripts,
  stripComments: stripComments,
  DESKTOP_SRC: () => withScripts("storage_dashboard.html", DESKTOP_JS),
  MOBILE_SRC: () => withScripts("mobile.html", MOBILE_JS),
  AUTH_SRC: () => withScripts("auth.html", AUTH_JS)
};
