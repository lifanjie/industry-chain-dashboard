/* =============================================================================
 * test/_pages_checks.js — **独立工作台页面**的静态契约（2026-11-09）
 *
 * 为什么单独一份：`test_dashboard.js`（3213 行）与 `test_lhb.js`（843 行基线、已 +5）都在长度棘轮里，
 *   本轮要加二十来条页面/设计断言，写进任一文件都会顶破上限（本仓纪律：热点文件只许拆分）。
 *   由 `test_dashboard.js` 在 `_ui_polish_checks` 之后**一行 require**（不复制判据）。
 *
 * 断言对象是**接线与可证伪的设计决定**，不是文案好看：
 *   ① `/news`、`/picks` 两页的挂载点 / 脚本 / 样式 / 无内联 on*；
 *   ② 五处登记（页面、STATIC_ALLOW、路由、isPage、sw SHELL、打包清单）；
 *   ③ 看板的"工具栏三带 / 说明折叠 / 两个弹窗已下线 / 入口改跳页"；
 *   ④ `/us` 的两条新口径（质量分级 info、链行幅度条、筛选 chip 计数）；
 *   ⑤ 手机端**没被顺手改坏**（消息面弹窗与选股 tab 仍在 —— 本轮有意不动）。
 * ==========================================================================*/
"use strict";

module.exports = function runPagesChecks(ctx) {
  const { chk, fs, path, DIR } = ctx;
  const read = p => fs.readFileSync(path.join(DIR, p), "utf8");
  const NEWS = read("public/news.html"), PICKS = read("public/picks.html");
  const NEWS_APP = read("public/js/news_app.js"), NEWS_VIEW = read("public/js/news_view.js");
  const PICKS_APP = read("public/js/picks_app.js"), NEWS_FILTER = read("public/js/news_filter_view.js");
  const NEWS_PARTS = read("public/js/news_filter_parts.js");
  const DASH = read("public/storage_dashboard.html"), DASH_APP = read("public/js/dashboard_app.js");
  const SRV = read("server.js"), SW = read("public/sw.js"), PACK = read("tools/pack_deploy.js");
  const NAV = read("public/js/site_nav.js"), USHTML = read("public/us.html"), USAPP = read("public/js/us_app.js"), USCHAINS = read("public/js/us_chains.js");
  const WB = read("public/css/workbench.css");
  const noInline = s => !/\son[a-z]+\s*=\s*["']/i.test(s);

  /* ---------- ① 两个新页的挂载点 / 脚本 / 样式 ---------- */
  chk("★ /news 页：挂载点 + 共用渲染 + 页壳 + 主题/刷新按钮，且无内联 on*",
    ["newsRoot", "newsAsOf", "newsRefresh", "newsTheme"].every(id => NEWS.indexOf('id="' + id + '"') >= 0) &&
    NEWS.indexOf('href="/dashboard.css"') >= 0 && NEWS.indexOf('href="/workbench.css"') >= 0 &&
    ["theme_core.js", "ui_core.js", "event_delegate.js", "news_feed_view.js", "news_filter_view.js", "news_view.js", "news_app.js", "site_nav.js"]
      .every(f => NEWS.indexOf('src="/' + f + '"') >= 0) && noInline(NEWS));
  chk("★ /picks 页：挂载点 + 复用 picks_view.js + 页壳 + 持仓/属性依赖，且无内联 on*",
    ["picksView", "picksMeta", "picksReload", "picksTheme"].every(id => PICKS.indexOf('id="' + id + '"') >= 0) &&
    PICKS.indexOf('href="/workbench.css"') >= 0 &&
    ["theme_core.js", "presets.js", "dashboard_boot.js", "ui_core.js", "event_delegate.js", "positions.js",
      "picks_side_view.js", "picks_intra_view.js", "picks_view.js", "picks_app.js", "site_nav.js"]
      .every(f => PICKS.indexOf('src="/' + f + '"') >= 0) && noInline(PICKS));
  chk("workbench.css 是两页共用骨架（页头/栅格/页脚），且不重抄涨跌色（不出现 --up/--down 定义）",
    WB.indexOf(".wb-head") >= 0 && WB.indexOf(".nv-grid") >= 0 && WB.indexOf(".wb-foot") >= 0 &&
    !/--up\s*:/.test(WB) && !/--down\s*:/.test(WB));

  /* ---------- ② 消息面：渲染搬出 dashboard_app、明细行走深链、浅色不再黑块 ---------- */
  chk("★ 消息面渲染唯一位于 news_view.js（dashboard_app 不再有 renderNewsModal）",
    /window\.NewsView\s*=/.test(NEWS_VIEW) && NEWS_VIEW.indexOf("attach(id + \"Feed\"") >= 0 &&
    DASH_APP.indexOf("renderNewsModal") < 0);
  chk("★ 消息面行点击走 /storage_dashboard.html?q= 深链（独立页不加载 chart_view，不能再用 openChart）",
    /LINK_BASE = "\/storage_dashboard\.html\?q="/.test(NEWS_VIEW) && !/openChart\s*\(/.test(NEWS_VIEW));
  chk("★ 消息面筛选栏样式改走 CSS 变量（浅色主题下不再是深色补丁），且支持页壳登记宿主",
    /background:var\(--panel2\)/.test(NEWS_PARTS) && !/(background|color|border[^;]*):#(21262d|161b22|30363d|c9d1d9)/.test(NEWS_PARTS) &&
    /function setOwner\(/.test(NEWS_FILTER) && /setOwner: setOwner/.test(NEWS_FILTER) &&
    /NewsFilterParts\.paginationBar/.test(NEWS_FILTER) && /NewsFilterParts\.injectStyles/.test(NEWS_FILTER));
  chk("★ 消息面 E0 纪律仍在渲染里（不进分、不改榜；不是只写在文档里）",
    /E0/.test(NEWS_VIEW) && /不进分/.test(NEWS_VIEW));

  /* ---------- ③ 选股连榜：页壳接线（深链 / 事件 / 持仓） ---------- */
  chk("★ picks_app：?focus= 深链（未知值回 all）+ 监听 picks:rendered 填页头 KPI + 先取持仓",
    /URLSearchParams\(location\.search\)\.get\("focus"\)/.test(PICKS_APP) &&
    /FOCUS_KEYS\.indexOf\(f\) >= 0 \? f : ""/.test(PICKS_APP) &&
    /addEventListener\("picks:rendered"/.test(PICKS_APP) && /loadPositions\(\)/.test(PICKS_APP));
  chk("★ picks_view：渲染完派发 picks:rendered（页头 KPI 的唯一来源），隐藏挂载点只取数不渲染",
    /dispatchEvent\(new CustomEvent\("picks:rendered"\)\)/.test(read("public/js/picks_view.js")) &&
    /box\.hidden/.test(read("public/js/picks_view.js")));

  /* ---------- ④ 五处登记 ---------- */
  chk("★ 路由与鉴权：/news /picks 三条都在（静态白名单 / 页面别名 / isPage 302 而非 401 JSON）",
    SRV.indexOf('"news.html"') >= 0 && SRV.indexOf('"picks.html"') >= 0 &&
    SRV.indexOf('fp = "/news.html"') >= 0 && SRV.indexOf('fp = "/picks.html"') >= 0 &&
    /isPage = \([^)]*"\/news"[^)]*"\/picks"/.test(SRV));
  chk("★ SW 壳：两页 + workbench.css + 三个脚本进 SHELL，且 CACHE 已升到 ≥v205（版本只许升）",
    ["./news.html", "./picks.html", "./workbench.css", "./news_view.js", "./news_app.js", "./picks_app.js"].every(f => SW.indexOf('"' + f + '"') >= 0) &&
    parseInt((SW.match(/dsh-shell-v(\d+)/) || [0, 0])[1], 10) >= 205);
  chk("★ 打包：FRONTEND 含两页/样式/脚本，页面前端一致性扫描覆盖新页",
    ["public/news.html", "public/picks.html", "public/css/workbench.css", "public/js/news_view.js", "public/js/news_app.js", "public/js/picks_app.js"]
      .every(f => PACK.indexOf('"' + f + '"') >= 0) &&
    /\["storage_dashboard\.html", "mobile\.html", "auth\.html", "news\.html", "picks\.html"\]/.test(PACK));
  chk("★ 顶部切换器：六项、含 /news 与 /picks、脚注按项数动态（不再写死 1–4）",
    (NAV.match(/id: "(dashboard|us|news|picks|lhb|limitup)"/g) || []).length === 6 &&
    NAV.indexOf('href: "/news"') >= 0 && NAV.indexOf('href: "/picks"') >= 0 &&
    NAV.indexOf("ITEMS.length") >= 0);

  /* ---------- ⑤ 看板的设计改动（信息架构） ---------- */
  chk("★ 看板工具栏分三带（.tb-main / .tb-side / .tbpanels），10 枚面板入口一行可滚",
    /class="toolbar"/.test(DASH) && DASH.indexOf('class="tb-main"') >= 0 && DASH.indexOf('class="tb-side"') >= 0 &&
    DASH.indexOf('id="tbPanels"') >= 0 &&
    (DASH.match(/id="(sigBtn|aAlertBtn|posBtn|pushBtn|secBtn|chainBtn|cyqBtn|cmpBtn|evBtn|btBtn)"/g) || []).length === 10);
  chk("★ 说明区折叠成 <details id=\"helpNote\">（11 段原文一字不删，只默认收起）",
    /<details class="note" id="helpNote">/.test(DASH) && DASH.indexOf("口径与操作说明") >= 0 &&
    /11 段/.test(DASH) && /class="note-body"/.test(DASH));
  chk("★ 两个弹窗已下线，且消息面/短线/中线**不再占工具栏**（2026-11-09 用户点名删；入口只在顶部切换器）",
    DASH.indexOf('id="newsMask"') < 0 && DASH.indexOf('id="pkMask"') < 0 &&
    DASH.indexOf('id="newsBtn"') < 0 && DASH.indexOf('id="pkBtnShort"') < 0 && DASH.indexOf('id="pkBtnMid"') < 0 &&
    NAV.indexOf('href: "/news"') >= 0 && NAV.indexOf('href: "/picks"') >= 0);
  chk("★ 桌面页不再加载消息面两个视图脚本（弹窗已下线，省掉两块解析）",
    DASH.indexOf('src="news_feed_view.js"') < 0 && DASH.indexOf('src="news_filter_view.js"') < 0);

  /* ---------- ⑥ /us 的设计改动 ---------- */
  chk("★ /us 有「今晚结论」条（4 格：最强/最弱链 · A股覆盖 · 预警）",
    USHTML.indexOf('id="usSummary"') >= 0 && /function renderSummary\(/.test(USAPP) &&
    /隔夜最强链/.test(USAPP) && /隔夜最弱链/.test(USAPP));
  chk("★ /us 质量条分为 error/warn/info 三级（1 只 suspect 不再把 196/196 全成功的条染成琥珀）",
    /level = !q\.ok \? "error"/.test(USAPP) && /"info" : "ok"/.test(USAPP) &&
    read("public/css/us.css").indexOf(".quality.info") >= 0);
  chk("★ /us 链行带幅度条 + 筛选 chip 带计数（0 命中置灰）",
    /class='cbar'/.test(USCHAINS) && USHTML.indexOf('<b class="cnt"></b>') >= 0 &&
    /function updateChipCounts\(/.test(USAPP));
  chk("★ /us 链名不再重复印 emoji（presets 的 l 已带图标）",
    /function chainLabel\(/.test(USCHAINS) && !/ctx\.esc\(c\.icon\) \+ " " \+ ctx\.esc\(c\.l\)/.test(USCHAINS));

  /* ---------- ⑦ 手机端本轮**有意不动**（防"顺手改坏另一边"） ---------- */
  const MOB = read("public/mobile.html"), MOBAPP = read("public/js/mobile_app.js");
  chk("手机端保持现状：消息面弹窗（openNewsM）与选股 tab（tabPICKS/viewPICKS）都还在",
    /data-act="openNewsM"/.test(MOB) && /async function openNewsM\(\)/.test(MOBAPP) &&
    MOB.indexOf('id="tabPICKS"') >= 0 && MOB.indexOf('id="viewPICKS"') >= 0);
};
