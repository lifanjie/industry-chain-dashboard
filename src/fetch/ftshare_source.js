/* =============================================================================
 * ftshare_source.js — FTShare 行情网关的**唯一对接实现**（分页 / 鉴权 / 重试）
 *
 * 为什么有它（2026-11-12 实测，判据见本轮 roadmap）：
 *   `docs/ftshare_free_tier.md` 列了 166 个免费接口，但已接入的两个模块（`seal_minute.js` /
 *   `ftshare_enrich.js`）各自抄了一份 `httpGet`，而且都是**单页**接口。本模块补的是"整市场分页"
 *   这一层：`eastmoney-stock-flow`（5,295 行 / 11 页）与 `eastmoney-sector-flow`（1,058 行 / 3 页）
 *   都是 `/api/v1/market/data/<name>?trade_date=YYYYMMDD&page=N&page_size=500`。
 *
 * 三条**实测**踩到的坑（都在这里收口）：
 *   ① **page_size 上限 500**：传 1000 会被服务端回 `page_size must be between 1 and 500`（HTTP 400）。
 *   ② **瞬时解析失败真的会发生**：连续快速翻页时实测撞到过一次 body 不是 JSON（不是限流、也不是 4xx）
 *      ⇒ 单页必须**重试一次**，且不许把"这一次没答"当成"这市场没有这只票"。
 *   ③ **`trade_date` 不是每个接口都叫这个名字**：`stock-capital-flows` 认的是 `date`，
 *      而 `eastmoney-*` 认 `trade_date`（传错参数时它**静默忽略**、回最新一天 —— 比报错更危险）。
 *      ⇒ 本模块只管**发请求与分页**；日期口径由调用方（`ftshare_flow.js` / `ftshare_boards.js`）
 *      用返回记录里的 `trade_date` 逐条核对，绝不拿"请求参数"当"数据日期"。
 *
 * 口径红线：
 *   · Key **只从环境变量** `FTSHARE_API_KEY` 读，**绝不写进任何文件、绝不进日志**（`maskKey()` 只给前 6 位）。
 *   · 所有失败一律返回 `{ok:false, error}`，**绝不抛到调用方**（快照链不许被一个补数据源弄挂）。
 *   · 串行 + 页间隔（默认 120ms）；它已经比东财宽松得多，但"越踩越狠"这条纪律对任何免费源都成立。
 * ==========================================================================*/
"use strict";

const https = require("https");

/** 网关前缀（v1 market data；`seal_minute` 用的也是这一族） */
const BASE = "https://market.ft.tech/gateway/api/v1/market/data";
/** 服务端硬顶（实测传 1000 会 400） */
const DEFAULT_PAGE_SIZE = 500;
/** 单页超时 */
const DEFAULT_TIMEOUT_MS = 30000;
/** 翻页间隔（实测 80–190ms/页；留一点余量，别把免费源打成限流） */
const DEFAULT_GAP_MS = 120;
/** 翻页硬上限（防止上游 `pages` 写坏时死循环） */
const MAX_PAGES = 30;

const state = { calls: 0, errors: 0, retries: 0, lastError: null, lastMs: 0, pages: 0 };

/** 取 Key：只认 `FTSHARE_API_KEY`（与既有两个 FTShare 模块同一个变量名）。 */
function apiKey(env) {
  const e = env || process.env;
  return String(e.FTSHARE_API_KEY || "").trim();
}

/** 脱敏打印用（前 6 位 + 长度），**绝不回显整串**。 */
function maskKey(k) {
  const s = String(k == null ? "" : k);
  if (!s) return "（未配置）";
  return s.slice(0, 6) + "…" + s.length;
}

/** 现在能不能用（**不联网**）：只判 Key。 */
function ready(env) {
  const k = apiKey(env);
  return { ok: !!k, key: maskKey(k), reason: k ? null : "未配置 FTSHARE_API_KEY（src/fetch/ftshare_source.js）" };
}

const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };

/** 拼 URL（纯函数，可单测）。`params` 里的 `undefined/null/""` 一律不拼。 */
function buildUrl(path, params) {
  const p = String(path || "");
  const qs = Object.keys(params || {}).filter(k => params[k] != null && params[k] !== "")
    .map(k => encodeURIComponent(k) + "=" + encodeURIComponent(String(params[k]))).join("&");
  return BASE + (p.charAt(0) === "/" ? p : "/" + p) + (qs ? "?" + qs : "");
}

/**
 * 取一页 JSON（**唯一的发请求处**）。
 * @param {string} path  如 `"eastmoney-stock-flow"`
 * @param {object} params 查询参数
 * @param {{get?:Function, env?:object, timeoutMs?:number, retry?:number}} [opts]
 *        `get(path, params)` 供离线测试注入（返回 `{ok,status,data,error}`）
 * @returns {Promise<{ok:boolean, status:number|null, data:any, error:string|null, ms:number}>}
 */
async function getJson(path, params, opts) {
  const o = opts || {};
  if (typeof o.get === "function") return o.get(path, params);   /* 测试注入：零网络 */
  const key = apiKey(o.env);
  if (!key) return { ok: false, status: null, data: null, error: "未配置 FTSHARE_API_KEY", ms: 0 };

  const url = buildUrl(path, params);
  const timeoutMs = o.timeoutMs || DEFAULT_TIMEOUT_MS;
  const tries = o.retry == null ? 1 : o.retry;   /* 额外重试次数（默认 1 次，见抬头坑 ②） */
  let last = null;
  for (let t = 0; t <= tries; t++) {
    if (t) { state.retries++; await sleep(300 * t); }
    const t0 = Date.now();
    last = await new Promise(resolve => {
      const req = https.get(url, { headers: { FTSHARE_API_KEY: key, "Content-Type": "application/json" }, timeout: timeoutMs }, res => {
        let body = ""; res.setEncoding("utf8");
        res.on("data", c => body += c);
        res.on("end", () => {
          const ms = Date.now() - t0;
          let j = null;
          try { j = JSON.parse(body); } catch (e) { /* 落到下面统一判"不是 JSON" */ }
          if (res.statusCode !== 200) return resolve({ ok: false, status: res.statusCode, data: null, error: "HTTP " + res.statusCode + "：" + String(body).slice(0, 160), ms: ms });
          if (!j) return resolve({ ok: false, status: res.statusCode, data: null, error: "响应不是 JSON（" + body.length + " 字节）", ms: ms });
          if (j.code != null && j.code !== 200) return resolve({ ok: false, status: res.statusCode, data: null, error: "API code " + j.code + "：" + (j.message || j.msg || ""), ms: ms });
          resolve({ ok: true, status: res.statusCode, data: j.data, error: null, ms: ms });
        });
      });
      req.on("error", e => resolve({ ok: false, status: null, data: null, error: String(e && e.message || e), ms: Date.now() - t0 }));
      req.on("timeout", () => { req.destroy(); resolve({ ok: false, status: null, data: null, error: "超时 " + timeoutMs + "ms", ms: Date.now() - t0 }); });
    });
    state.calls++; state.lastMs = last.ms || 0;
    /* 只重试"没拿到"的三类：网络/超时/5xx/非 JSON。4xx（尤其 403 套餐无权）重试也没用。 */
    const retriable = !last.ok && (last.status == null || last.status >= 500 || /不是 JSON/.test(last.error || ""));
    if (last.ok || !retriable || t >= tries) break;
  }
  if (!last.ok) { state.errors++; state.lastError = last.error; }
  return last;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * 整市场分页取全（**到齐断言**：`records.length` 必须等于上游 `total`，否则 `complete:false` 并如实报）。
 * @param {string} path
 * @param {object} params
 * @param {{get?:Function, env?:object, pageSize?:number, gapMs?:number, deadlineMs?:number,
 *          keyOf?:Function, timeoutMs?:number, maxPages?:number}} [opts]
 * @returns {Promise<{ok:boolean, records:Array, total:number|null, pages:number|null, got:number,
 *                    complete:boolean, error:string|null, calls:number}>}
 */
async function pagedAll(path, params, opts) {
  const o = opts || {};
  const pageSize = Math.max(1, Math.min(DEFAULT_PAGE_SIZE, o.pageSize || DEFAULT_PAGE_SIZE));
  const gapMs = o.gapMs == null ? DEFAULT_GAP_MS : o.gapMs;
  const maxPages = o.maxPages || MAX_PAGES;
  const deadline = Date.now() + (o.deadlineMs || 30000);
  const keyOf = typeof o.keyOf === "function" ? o.keyOf : (r => (r && (r.symbol || r.code || r.board_code)) || null);
  const seen = {};
  const records = [];
  let total = null, pages = null, calls = 0, error = null;

  for (let page = 1; page <= maxPages; page++) {
    if (Date.now() > deadline) { error = "超过本次总时限（" + (o.deadlineMs || 30000) + "ms，已取 " + page - 1 + "/" + (pages || "?") + " 页）"; break; }
    if (page > 1 && gapMs) await sleep(gapMs);
    const r = await getJson(path, Object.assign({}, params, { page: page, page_size: pageSize }), o);
    calls++;
    if (!r.ok) { error = r.error || "取数失败"; break; }
    const d = r.data || {};
    const recs = Array.isArray(d.records) ? d.records : (Array.isArray(d) ? d : null);
    if (!recs) { error = "响应形状不认识（没有 data.records）"; break; }
    if (total == null && d.total != null) total = +d.total;
    if (pages == null && d.pages != null) pages = +d.pages;
    recs.forEach(x => {
      const k = keyOf(x);
      if (k == null) { records.push(x); return; }
      if (seen[k]) return;                 /* 翻页期间数据在变 ⇒ 可能重复；按唯一键去重 */
      seen[k] = 1; records.push(x);
    });
    if (!recs.length) break;
    if (pages != null && page >= pages) break;
    if (total != null && records.length >= total) break;
  }
  const complete = total == null ? (!!records.length && !error) : (records.length >= total);
  return { ok: !!records.length && !error, records: records, total: total, pages: pages, got: records.length, complete: complete, error: error, calls: calls };
}

/** 人可读状态（给健康面 / 自检用；**不含 Key**） */
function status(env) {
  return { base: BASE, key: maskKey(apiKey(env)), calls: state.calls, errors: state.errors, retries: state.retries, lastError: state.lastError, lastMs: state.lastMs };
}

module.exports = { BASE, DEFAULT_PAGE_SIZE, DEFAULT_TIMEOUT_MS, DEFAULT_GAP_MS, MAX_PAGES,
  apiKey, maskKey, ready, buildUrl, getJson, pagedAll, status, num, _state: state };

/* ---------------------------------------------------------------------------
 * 只读自检：node src/fetch/ftshare_source.js --check [--date=YYYYMMDD]
 * 默认**只打一页**（不翻全市场）；退出码：0=通 / 2=没 Key / 1=失败。
 * -------------------------------------------------------------------------*/
if (require.main === module) {
  /* ★ 2026-12-13：**CLI-only** 载入 .env（顶层不能载：本模块被服务/收盘链/测试 require，载了就泄漏 key） */
  try { require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env")); } catch (e) {}
  const CF = require("../shared/cli_flags.js");
  const KNOWN = ["--check", "--date", "--help", "-h"];
  const g = CF.apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/ftshare_source.js --check [--date=YYYYMMDD]");
  if (g.exit !== null) process.exit(g.exit);
  const date = (CF.value(process.argv.slice(2), "--date", "") || "").replace(/\D/g, "").slice(0, 8);
  (async () => {
    const rd = ready();
    console.log("[ftshare] Key=" + rd.key + " · " + (rd.ok ? "可联网" : rd.reason));
    if (!rd.ok) process.exit(2);
    const r = await getJson("eastmoney-stock-flow", Object.assign({ trade_date: date || require("../shared/tz.js").ymdCompact()   /* ★ 2026-12-13：接口要 YYYYMMDD，ymdLocal 是 ISO（发过去必 400） */ }, { page: 1, page_size: 5 }));
    console.log("[ftshare] " + (r.ok ? "✓ HTTP " + r.status : "✗ " + r.error) + " · " + (r.ms || 0) + "ms");
    if (r.ok) console.log("  样本：" + JSON.stringify((r.data && r.data.records || []).slice(0, 2)));
    process.exit(r.ok ? 0 : 1);
  })();
}
