/* =============================================================================
 * em_urls.js — 东财接口 **URL/参数组合的唯一实现**（服务端生产路径；2026-11-17 C3）
 *
 * 为什么要有它：clist / fflow kline / fflow daykline 三个字面 URL 原先散在
 *   `fetch_sectors` / `sectors_flow_backfill` / `history_backfill` / `server.js` / `tools/backfill_*`
 *   五处各拼一份（参数顺序/fields 集各写各的）——与 sina_flow 的 URL 垄断同一族漂移形态。
 *   本模块收口**服务端**生产路径；浏览器侧（public/js/market_data.js、mobile_app.js）与
 *   data/presets.js 的 EM_FLOW_KL 常量**不在本轮收口范围**（收它们要壳登记+CACHE bump，见字典§剩余）。
 *
 * ⚠ 参数语义实测保留：clist 单页 100、fid=f62；fflow kline 行=6 字段（2026-10-09 修过 <7 误判）；
 *   daykline fields2 只到 f55。参数**顺序**归一为 lmt&klt&secid&fields1&fields2（HTTP query 顺序无语义）。
 * 守卫：test/test_dashboard.js C2/C3 静态节（字面 URL 只许住在本文件）。
 * ==========================================================================*/
"use strict";

const CLIST_PATH = "/api/qt/clist/get";
const FFLOW_KLINE_PATH = "/api/qt/stock/fflow/kline/get";
const FFLOW_DAYKLINE_PATH = "/api/qt/stock/fflow/daykline/get";
/** 日级(klt=101)走 push2his、分钟级走 push2（用错主机拿不到数据，server.js 实测注释）。 */
const EM_FFLOW_HOSTS = ["push2his.eastmoney.com", "push2.eastmoney.com"];
const FIELDS1 = "f1,f2,f3,f7";
const FLOW_FULL = "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65";
const FLOW_MIN = "f51,f52,f53,f54,f55";

/** 板块列表 clist（单页 100；fs 如 m:90+t:2 / m:90+t:3；fields 由调用方给宽/窄集）。 */
function clistUrl(o) {
  const q = o || {};
  return CLIST_PATH + "?pn=" + (q.page || 1) + "&pz=100&po=1&np=1&fltt=2&invt=2&fid=" + (q.fid || "f62") +
    "&fs=" + encodeURIComponent(q.fs || "") + "&fields=" + (q.fields || "f12,f14");
}
/** 个股资金流日K/分钟K 的 query（fields2 默认全 15 列；分钟级代理传 7 列）。 */
function fflowKlineQs(secid, o) {
  const q = o || {};
  return "lmt=" + (q.lmt == null ? 110 : q.lmt) + "&klt=" + (q.klt == null ? 101 : q.klt) +
    "&secid=" + secid + "&fields1=" + FIELDS1 + "&fields2=" + (q.fields2 || FLOW_FULL);
}
/** 板块资金流 daykline 的 query（fields2 只到 f55）。 */
function fflowDayklineQs(secid, lmt) {
  return "lmt=" + (lmt || 0) + "&klt=101&secid=" + secid + "&fields1=" + FIELDS1 + "&fields2=" + FLOW_MIN;
}

module.exports = { CLIST_PATH, FFLOW_KLINE_PATH, FFLOW_DAYKLINE_PATH, EM_FFLOW_HOSTS, FIELDS1, FLOW_FULL, FLOW_MIN, clistUrl, fflowKlineQs, fflowDayklineQs };