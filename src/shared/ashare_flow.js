/* =============================================================================
 * ashare_flow.js — `/api/ulist` 降级路径里资金流的**第二兜底源**（付费 A股数据 API）
 *
 * 为什么需要它（2026-10-08 实测）：`server.js` 的 `ulistFallback()` 在东财 push2 熔断期间
 *   用「腾讯报价 + 新浪资金流」，而**新浪那一路是单一源**：它某只取不到，那只的资金流就是空的，
 *   界面上只能显示"降级为新浪口径"。付费 API 的 `/v1/fund` 给同样的东西（当日主力净额），
 *   可以**只补那些新浪没回来的**。
 *
 * ⚠ 三条纪律（用户 2026-10-08 明确定的）：
 *   ① **只补缺口、绝不全量** —— 975 只全量在标准版 120 次/分下要 ≥19 分钟，追不上 5 分钟的报价节拍。
 *      本模块对**每轮**要补的只数有硬上限（`MAX_PER_ROUND`），超了**不补**（如实返回 remaining）。
 *   ② **同一时刻只有一个消费方** —— 该 Key 不再给 MCP 插件之类的交互通道用（不是配额问题：
 *      实测 `total_calls 41/100000`，是防共享风控；一个 Key 被多路同时调会被判"疑似转卖"而降配额）。
 *   ③ **单位与口径**：`main_net` 是**元**，须 ÷1e8 变成"亿元"再 ×1e8 才是 `f62` 的**元**口径 ——
 *      即本项目 `f62` 就是原始元值，直接取用；但**它不等于新浪的 netamount**
 *      （实测 sh600667：东财 f62 = −236,274,089、ashareapi main_net = −241,308,597，差约 2%），
 *      所以逐行必须标 `flowSrc`，**绝不与新浪/东财混列**。
 *
 * 本模块**不自己发请求**：`fetchFund` 由调用方注入（生产注入 `ashare_source.api.fund`）⇒ 离线可测。
 * ==========================================================================*/
"use strict";

/** 每轮最多补几只（硬上限：只补缺口，不全量）。可用环境变量调，但**有封顶**。 */
const MAX_PER_ROUND = 40;
const MAX_CAP = 200;                                   /* 再调也不许超过这个数（防手滑设成 975） */

function maxPerRound(env) {
  const e = env || process.env;
  const n = parseInt(e.ASHARE_FLOW_MAX_PER_ROUND == null ? "" : e.ASHARE_FLOW_MAX_PER_ROUND, 10);
  if (!isFinite(n) || n <= 0) return MAX_PER_ROUND;
  return Math.min(n, MAX_CAP);
}

/**
 * 把 `/v1/fund` 的信封归一成 `ulistFallback` 要的 `{f62, f184, f66}`。
 *
 * ⚠ `main_net` 是**元**，与本项目 `f62` 同口径 ⇒ **直接取用，不再换算**。
 *   金额换算成"亿"只是为了人读；这里必须回到元，否则前端会差 1e8。
 *   `f184`（净占比 = 净额÷成交额×100）与 `f66`（超大单）`/v1/fund` **都不给**
 *   ⇒ **留空，不拿别的字段冒充**（本仓纪律：宁可不给，不写错数）。
 * @returns {{f62:number|null, f184:null, f66:null, src:string, date:string|null, mainRank:number|null}}
 */
function toFlow(fund) {
  const z = { f62: null, f184: null, f66: null, src: null, date: null, mainRank: null };
  if (!fund || fund.ok !== true) return z;
  const d = fund.data;
  if (!d || typeof d !== "object") return z;
  const n = parseFloat(d.main_net);
  const f62 = isFinite(n) ? Math.round(n) : null;      /* 元，与东财 f62 同口径 */
  const rk = parseInt(d.main_rank, 10);
  return { f62: f62, f184: null, f66: null, src: "ashareapi", date: d.date ? String(d.date) : null, mainRank: isFinite(rk) ? rk : null };
}

/**
 * 只补缺口：对 `gapCodes` 里**前 maxN 只**逐只取付费资金流。
 * @param {{gapCodes:string[], maxN:number, fetchFund:Function, log:Function}} o
 *        `fetchFund(code6)`（6 位代码）**必传**；`code6` 会按市场前缀拼成 `sh600000`/`sz000001`
 * @returns {Promise<{filled:Object, calls:number, remaining:number, ok:boolean, reason:string|null}>}
 *          `filled` 形如 `{ "600000": {f62,...} }`；**调用方负责把没补到的保留原样**
 */
async function fillGaps(o) {
  const opts = o || {};
  const codes = (opts.gapCodes || []).slice();
  const maxN = Math.max(0, Math.min(opts.maxN == null ? MAX_PER_ROUND : opts.maxN, MAX_CAP));
  const log = typeof opts.log === "function" ? opts.log : function () { };
  const empty = (reason) => ({ filled: {}, calls: 0, remaining: codes.length, ok: false, reason: reason });
  if (typeof opts.fetchFund !== "function") return empty("fillGaps 需要注入 fetchFund（唯一发请求的地方在调用方）");
  if (!codes.length) return { filled: {}, calls: 0, remaining: 0, ok: true, reason: null };
  if (!maxN) return Object.assign(empty("本轮上限为 0（ASHARE_FLOW_MAX_PER_ROUND）"), { ok: true });

  const take = codes.slice(0, maxN);
  const rest = codes.length - take.length;             /* 超上限的那些**本轮不补**，如实报 */
  const filled = {};
  let calls = 0;
  for (const c of take) {
    calls++;
    try {
      const r = await opts.fetchFund(mktPrefix(c) + c);
      const f = toFlow(r);
      if (f.f62 != null) filled[c] = f;
      else if (r && r.state && r.state !== "ok") log("[ulist-fallback] 付费资金流 " + c + " 未取到：" + r.state + (r.reason ? "（" + String(r.reason).slice(0, 80) + "）" : ""));
    } catch (e) {
      log("[ulist-fallback] 付费资金流 " + c + " 抛错：" + (e && e.message ? e.message : e));
    }
  }
  return { filled: filled, calls: calls, remaining: rest, ok: true, reason: null };
}

/** 6 位代码 → 带市场前缀。⚠ 必须与全仓那 6 处拷贝**逐字一致**（含**北交所** `4/8` 开头与 `920`）——
 *  漏了 `bj` 就会把北交所代码当深市去取数（`history_backfill.js` 那两处就没写 `bj`，属既有缺陷）。
 *  这里按多数实现（`snapshot_core`/`bars_fetch`/`cyq_fetch`/`character_fetch`）抄，避免反向依赖 server.js。 */
function mktPrefix(c) {
  const s = String(c == null ? "" : c);
  return s.startsWith("6") ? "sh" : /^([48]\d{5}|920)/.test(s) ? "bj" : "sz";
}

module.exports = { fillGaps, toFlow, maxPerRound, mktPrefix, MAX_PER_ROUND, MAX_CAP };
