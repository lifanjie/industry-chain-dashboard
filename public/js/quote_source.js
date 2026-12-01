/* =============================================================================
 * quote_source.js — 「这一轮行情从哪儿取」的**唯一实现**（桌面 / 手机共用）
 *
 * 为什么要单独一个文件（P3，2026-10-08）：`docs/付费源替换方案.md` 的 P3 要把**付费源变成主力**，
 *   而在这之前客户端一直是"**先直连东财** → 失败才回退 `/api/ulist`" ⇒
 *   服务端那条付费主源**只在浏览器自己打不通东财时才用得上**，等于没当主力。
 *   改法：服务端在 `/api/health` 的 `upstream.quotePrimary` 报出主源（`ashareapi`=付费），
 *   客户端据此**先问服务端**。这段判断桌面与手机都要用 —— 两页各写一份必然漂移
 *   （本仓在 `sort_registry` / `pw_policy` 上已经吃过这个亏），故收归一处。
 *
 * 依赖（都在**先加载**的文件里；经典 script 共享同一个顶层作用域）：
 *   ui_core.js / market_data.js / presets.js 里的 `visibleStocks` `emSecid` `fetchJson` `parseDiff`
 *   `loadEastmoney` `loadTencent` —— 都是**运行时**才用到，脚本加载顺序不影响（函数声明会提升）。
 *
 * 登记点（见 `docs/deploy.md`）：HTML `<script src>` → `sw.js` SHELL（**并升 CACHE**）
 *   → `server.js` STATIC_ALLOW → `pack_deploy.js` FRONTEND → `test_dashboard.js` FRONTEND_JS。
 *   `node tools/frontend_register.js --add=quote_source.js --after=market_data.js --apply` 一次办齐。
 * ==========================================================================*/
"use strict";

/** 服务端报的行情主源（`ashareapi`=付费）。**健康面没答上来时保持 null** ⇒ 按老路走，不冒险。 */
let quotePrimary = null;

/** 由健康面回填（`loadHealth` / `loadHealthM` 都调它）。只认非空值，别用 `undefined` 把已知状态抹掉。 */
function setQuotePrimary(v) { if (v) quotePrimary = v; }

/** ★ 2026-12-01：这一轮行情**带不带主力资金流**（`tencent` 那档是 JSONP 报价、没有 f62）。桌面/手机共用一份判据。 */
function hasFlow(src) { return !!src && src !== "tencent"; }

/** 服务端行情主源（`/api/ulist` 的付费档）。★ 源标签取响应里的 `priceSrc`：付费路径内部会回落到腾讯，那时**不许**冒充付费。 */
async function loadServerQuotes() {
  const secids = visibleStocks().map(s => emSecid(s.code)).join(",");
  const j = await fetchJson("/api/ulist?secids=" + secids);
  window.__metaSrc = (j && j.data && j.data.metaSrc) || null;   /* ★ 2026-12-01：这一批的 PE/市值取自哪一口（数据源面板要说清） */
  return { map: parseDiff(j), source: (j && j.data && j.data.priceSrc) || "eastmoney+tencent" };
}

/**
 * 按服务端报的主源取行情。
 *   主源=付费 ⇒ **先问服务端** `/api/ulist`（付费给价、东财/新浪给资金流，各带 5 分钟缓存）；
 *   拿不到 / 主源不是付费 ⇒ **原路**（直连东财 → 腾讯）。
 * ⚠ 只**加**一层、不减层：付费那条路失败时下面两层照旧兜底。
 * @returns {Promise<{map:object, source:string}>}
 */
async function loadQuotesBestEffort() {
  if (quotePrimary === "ashareapi") {
    try { return await loadServerQuotes(); }
    catch (e) { /* 落到原路 */ }
  }
  try { return { map: await loadEastmoney(), source: "eastmoney" }; }
  catch (e) { return { map: await loadTencent(), source: "tencent" }; }
}
