/* 桌面和手机共用行情源选择。由健康面 upstream.quotePrimary 确定是否优先使用
 * /api/ulist，实际数据来源以响应为准。修改此文件后同步升级 sw.js 壳缓存。 */
"use strict";

/** 服务端报的行情主源（`ashareapi`=付费）。**健康面没答上来时保持 null** ⇒ 按老路走，不冒险。 */
let quotePrimary = null;

/** 由健康面回填（`loadHealth` / `loadHealthM` 都调它）。只认非空值，别用 `undefined` 把已知状态抹掉。 */
function setQuotePrimary(v) { if (v) quotePrimary = v; }

/** ★ 2026-12-01：这一轮行情**带不带主力资金流**（`tencent` 那档是 JSONP 报价、没有 f62）。桌面/手机共用一份判据。 */
function hasFlow(src, value) {
  if (src === "academic-research") return Number.isFinite(value);
  return !!src && src !== "tencent";
}

/** 服务端行情主源（`/api/ulist` 的付费档）。★ 源标签取响应里的 `priceSrc`：付费路径内部会回落到腾讯，那时**不许**冒充付费。 */
async function loadServerQuotes() {
  const secids = visibleStocks().map(s => emSecid(s.code)).join(",");
  const j = quotePrimary === "academic-research"
    ? await fetchJson("/api/ulist?secids=" + secids, 120000)
    : await fetchJson("/api/ulist?secids=" + secids, 25000);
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
  if (quotePrimary === "ashareapi" || quotePrimary === "academic-research") {
    try { return await loadServerQuotes(); }
    catch (e) { /* 落到原路 */ }
  }
  try { return { map: await loadEastmoney(), source: "eastmoney" }; }
  catch (e) { return { map: await loadTencent(), source: "tencent" }; }
}
