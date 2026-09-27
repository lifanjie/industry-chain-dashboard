/* =============================================================================
 * sina_flow.js — 新浪「日级资金流」接口的**唯一实现**（URL 参数 / 取数 / 缓存）
 *
 * 为什么值得单独一个模块：这个接口有一个**静默的坑** ——
 *   新浪的 `MoneyFlow.ssl_qsfx_zjlrqs` **会忽略 `num`**：只写 `&num=1` 它照样回
 *   **全部历史**（实测 4020 天 / **1067.4 KB** / 约 500ms），而调用方只要最新一天。
 *   必须**同时**带 `page=1&sort=opendate&asc=0`，它才真的按 num 截断
 *   （实测 `num=1` → **0.3 KB / 159ms**，首行 `netamount/r0_net/ratioamount` 逐字段相同）。
 *
 * 这条坑**本仓早就发现过**：`history_backfill.fetchFlowRowsSina` 的注释里写着
 *   实测 4013 条 / 1,086,018 字节 / 1650ms → 40 条 / 11,669 字节 / 107ms（快 15 倍、流量少 93 倍）。
 *   但 server.js 的两处（`/api/ulist` 降级、`/api/sflow`）与 `snapshot_core.fillFlowFromSina`
 *   当时**没有跟上** ⇒ 手机页每 15 秒轮询一次 `/api/ulist`，每只票白下 1MB
 *   （49 只 ≈ 52MB / 5 秒；87 只 ≈ 93MB）。
 *
 * 所以这里把「URL 参数组合」变成**唯一真相源**：抓新浪资金流一律走 `url()`；
 * `test/test_sina_flow.js` 另有一条静态守卫扫全仓的字面 URL，防止再出现漏参数的副本。
 *
 * ⚠ 口径：本模块只负责**取原始行**，字段映射仍由各调用方自己做（三处的取整/兜底
 *   语义有细微差别，见各自注释）。缓存按 `daima|num` 隔离，绝不混用不同 num 的结果。
 * ==========================================================================*/
"use strict";
const https = require("https");

/* 新浪这个接口的域名与路径（改版时只改这里） */
const SINA_BASE = "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_zjlrqs?";
const HEADERS = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Referer": "https://finance.sina.com.cn/" };

/* 日级资金流：同一天盘中会更新，但作为**降级兜底**用 5 分钟缓存足够
 * （与 `/api/sflow` 原有的 SFLOW_TTL 一致，避免同一个上游两套新鲜度）。 */
const TTL = 300000;
const MAX_ENTRIES = 2000;                       /* 缓存上限：一只票一条，防止长跑无界增长 */

/**
 * 新浪日级资金流 URL —— **必须**带 page/sort/asc，否则 num 被忽略、回全部历史（见文件头）。
 * @param {string} daima 市场前缀 + 6 位代码（sh600000 / sz000001 / bj920961）
 * @param {number} num   要几天（1 = 只要最新一天）
 */
function url(daima, num) {
  return SINA_BASE + "page=1&num=" + (num || 1) + "&sort=opendate&asc=0&daima=" + daima;
}

function fetchJson(urlStr, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(urlStr, { headers: HEADERS }, r => {
      if (r.statusCode !== 200) { r.resume(); reject(new Error("sina flow " + r.statusCode)); return; }
      const cs = [];
      r.on("data", c => cs.push(c));
      r.on("end", () => { try { resolve(JSON.parse(Buffer.concat(cs).toString("utf8"))); } catch (e) { reject(new Error("sina flow 解析失败: " + e.message)); } });
    });
    req.on("error", reject);
    req.setTimeout(timeoutMs || 8000, () => req.destroy(new Error("sina flow timeout")));
  });
}

const cache = new Map();                        /* "daima|num" -> { ts, rows } */

/**
 * 取最近 num 天的新浪资金流原始行（新 → 旧）。
 *   · 命中未过期缓存 → 直接用（不发起网络请求）；
 *   · 未命中 → 抓一次并写缓存；
 *   · 抓失败 → **有旧值就用旧值**（日级数据，过期几分钟仍是对的；降级路径要的是"尽量有数"），
 *     完全没取过才 reject。
 * @param {object} [opts] { ttl, fetch } —— `fetch(url)` 可注入（离线测试用，不碰网络）
 */
function rows(daima, num, opts) {
  const o = opts || {};
  const ttl = o.ttl == null ? TTL : o.ttl;
  const key = daima + "|" + (num || 1);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.ts < ttl) return Promise.resolve(hit.rows);
  const doFetch = o.fetch || fetchJson;
  return Promise.resolve()
    .then(() => doFetch(url(daima, num || 1)))
    .then(j => {
      if (!Array.isArray(j) || !j.length) throw new Error("sina flow 空");
      if (cache.size >= MAX_ENTRIES && !cache.has(key)) cache.delete(cache.keys().next().value);
      cache.set(key, { ts: Date.now(), rows: j });
      return j;
    })
    .catch(e => {
      if (hit) return hit.rows;                 /* 宁可给旧值，也不要让整条降级路径失去资金流 */
      throw e;
    });
}

/* 测试/维护用：清空缓存（生产路径不需要） */
function clearCache() { cache.clear(); }

module.exports = { url, rows, clearCache, TTL, MAX_ENTRIES, SINA_BASE, _cache: cache };
