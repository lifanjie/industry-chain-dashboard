/* =============================================================================
 * snapshot_ftflow.js — 快照的「资金流最后补缺」编排（FTShare 东财同口径）
 *
 * 为什么单独一个模块（而不是塞进 `snapshot_core.js`）：
 *   `snapshot_core.js` 已顶到文件长度棘轮（基线 622 行 / 容差 5），本仓对热点文件的规矩是
 *   「只许拆分、不许加长」。这里把"要不要补 / 补到什么程度 / 怎么记账"三件事收口，
 *   调用方只留一行；同时整块可离线单测（注入 `cfg.ftFlow`）。
 *
 * 判据（**不联网也能判**）：
 *   · `cfg.ftFlow === false` / `SNAPSHOT_FTSHARE_FLOW=0` ⇒ 0 请求；
 *   · 没有 `FTSHARE_API_KEY` ⇒ 0 请求（0ms，不联网）；
 *   · 缺行 < 20 只 ⇒ 不取（为 1~2 只停牌票拉 11 页整市场不划算；与 `FLOW_MAX=150` 同一种"止损"思路）；
 *   · 缺口 ≥ 20 才取一次整市场 map，**只补 `mainFlow == null` 的行**，逐行写 `mainFlowSrc="ftshare"`。
 * ==========================================================================*/
"use strict";

const FTFlow = require("../fetch/ftshare_flow.js");
const FTS = require("../fetch/ftshare_source.js");
const BO = require("../shared/upstream_backoff.js");   /* ★ 2026-11-27：上游止损的唯一实现 */
/** 缺行门槛：低于它不拉整市场（默认 20）。 */
const MIN_MISSING = 20;
/* ★ 2026-11-27（实测 2026-11-25 一天 **104 次**「整市场资金流取数失败」）：同一天成功补过一次后 10 分钟内不再拉整市场（这期间 `saveResult` 的**同日继承**仍在维持这一列）；失败按 10→60 分钟指数冷却。否则每个快照 tick 都整市场 11 页。 */
const st = { d8: null, at: 0, bo: BO.createBackoff({ baseMs: 10 * 60000, maxMs: 60 * 60000 }) };

/** 开关：默认开；显式 `SNAPSHOT_FTSHARE_FLOW=0` 关（回滚用）。 */
function enabled(env) {
  const e = env || process.env;
  return String(e.SNAPSHOT_FTSHARE_FLOW == null ? "" : e.SNAPSHOT_FTSHARE_FLOW) !== "0";
}

/** `2026-11-12` → `20261112`；判不了返回 null（**不猜"今天"**）。 */
function day8Of(date) {
  const s = String(date || "").replace(/\D/g, "");
  return s.length >= 8 ? s.slice(0, 8) : null;
}

/** 数出 `mainFlow == null` 的行（对象行 / 数组行都认）。 */
function missingOf(stocks) {
  let n = 0;
  Object.keys(stocks || {}).forEach(c => {
    const r = stocks[c];
    if (!r) return;
    const v = Array.isArray(r) ? r[3] : r.mainFlow;
    if (v == null) n++;
  });
  return n;
}

/**
 * 给快照补资金流缺口（原地改 `out.stocks`；不抛）。
 * @param {object} out 快照对象（`{stocks, …}`）
 * @param {string} date 快照交易日（`YYYY-MM-DD`）
 * @param {{ftFlow?:Function|false, ftFlowMin?:number, env?:object, log?:Function}} [cfg]
 *        `cfg.ftFlow` 为函数时供离线测试注入（返回 `{ok, map, error?, rows?, pages?, complete?}`）
 * @returns {Promise<{filled:number, missing:number, rows:number, pages:number|null,
 *                    complete:boolean, error:string|null, skipped:string|null}>}
 */
async function fill(out, date, cfg) {
  const c = cfg || {};
  const log = typeof c.log === "function" ? c.log : function () { };
  const res = { filled: 0, missing: 0, rows: 0, pages: null, complete: false, error: null, skipped: null };
  if (c.ftFlow === false) { res.skipped = "cfg.ftFlow=false"; return res; }
  if (!enabled(c.env)) { res.skipped = "SNAPSHOT_FTSHARE_FLOW=0"; return res; }
  /* 注入 `cfg.get`（snapshot_core 的离线注入面）⇒ 这是测试调用，本模块**一根网线都不碰**：
   * 否则开发机 `.env` 里有 Key 时，`test_snapshot_backoff` 会用假代码去打整市场。 */
  if (typeof c.ftFlow !== "function" && typeof c.get === "function") { res.skipped = "测试注入 get ⇒ 不联网"; return res; }
  const injected = typeof c.ftFlow === "function";
  if (!injected && !FTS.apiKey(c.env)) { res.skipped = "未配置 FTSHARE_API_KEY"; return res; }
  const stocks = (out && out.stocks) || {};
  res.missing = missingOf(stocks);
  if (!res.missing) return res;
  const min = c.ftFlowMin == null ? MIN_MISSING : c.ftFlowMin;
  if (res.missing < min) { res.skipped = "缺口 " + res.missing + " < 门槛 " + min; return res; }

  const d8 = day8Of(date);
  if (!d8) { res.error = "日期判不了：" + String(date); return res; }
  if (st.bo.cooling()) { res.skipped = "上游冷却中（剩 " + Math.ceil(st.bo.remainingMs() / 60000) + " 分钟）"; return res; }
  if (st.d8 === d8 && Date.now() - st.at < 10 * 60000) { res.skipped = "同日已补过（" + Math.round((Date.now() - st.at) / 60000) + " 分钟前；本轮由同日继承覆盖）"; return res; }

  let map = null;
  if (typeof c.ftFlow === "function") {
    const r = await c.ftFlow(d8);                 /* 测试注入：零网络 */
    if (!r || !r.ok) { if (r && r.empty) { res.skipped = "当日整市场资金流未就绪（收盘后才出终稿）"; return res; } st.bo.fail(); res.error = (r && r.error) || "注入的 ftFlow 失败"; return res; }
    map = r.map; res.rows = r.rows || Object.keys(r.map || {}).length;
    res.pages = r.pages == null ? null : r.pages; res.complete = !!r.complete;
  } else {
    const r = await FTFlow.flowMap(d8, { env: c.env });
    if (!r.ok) { if (r.empty) { res.skipped = "当日整市场资金流未就绪（收盘后才出终稿）"; return res; } st.bo.fail(); res.error = r.error; return res; }
    map = r.map; res.rows = r.rows; res.pages = r.pages; res.complete = r.complete;
    log("[快照] FTShare 整市场资金流 " + r.rows + " 行 / " + (r.pages == null ? "?" : r.pages) + " 页" + (r.complete ? "" : "（未到齐）"));
  }
  st.bo.ok(); st.d8 = d8; st.at = Date.now();   /* 成功一次即归零，并记住"今天已经补过" */

  const f = await FTFlow.fillStocks(stocks, d8, { map: map });
  res.filled = f.filled;
  if (f.error) res.error = f.error;
  return res;
}

module.exports = { MIN_MISSING, enabled, day8Of, missingOf, fill, _reset: () => { st.d8 = null; st.at = 0; st.bo.reset(); } };
