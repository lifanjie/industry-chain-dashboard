/* ★ .env 加载（FTSHARE_API_KEY 等凭据；不依赖 dotenv 包） */
try { require("./src/shared/env_file.js").load(require("path").join(__dirname, ".env")); } catch (e) {}
const DATA = require("./data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/**
 * 存储产业链监控看板 · 本地静态服务器 + 数据代理
 * 用法：node server.js [端口]   默认 8008，监听 0.0.0.0（局域网可访问）
 * /api/ulist?secids=...    → 代理东方财富 push2 实时行情+资金流（ulist.np）
 * /api/fflow?lmt=..&secid=..&klt=..   → 代理东方财富资金流 K 线（分时 klt=1 / 日级 klt=101）
 */
"use strict";
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
/* 工程化 P3：静态资源已分层（public/ + public/js/），URL 仍保持扁平 —— URL→文件 的映射在
 * static_paths.js 里（与 test_dashboard 的"白名单条目都有文件"断言、打包器核对共用同一份定义）。 */
const SP = require("./static_paths.js");
const reqBody = require("./src/shared/req_body.js");
/* 新浪日级资金流的**唯一实现**（URL 参数 / 取数 / 5 分钟缓存）—— 见该文件头部的"静默坑" */
const sinaFlow = require("./src/shared/sina_flow.js");
const ROW = require("./src/shared/ulist_row.js");   /* ★ C1：新浪三字段解析的唯一实现（parseSinaFlow） */
const EM = require("./src/shared/em_urls.js");   /* ★ C3：东财 URL/参数唯一实现 */
/* 上游限流「止损 + 指数退避」的**唯一实现**（与 snapshot_core 共用同一套纪律与错误分类） */
const upstreamBackoff = require("./src/shared/upstream_backoff.js");
const PORT = parseInt(process.argv[2] || process.env.PORT || "8008", 10);
/* 监听地址：`--host=<addr>` > `env.HOST` > `0.0.0.0`（2026-10-02 加开关：Windows 上 `npm start` 写不了 `HOST=… node …` 前缀，而回环绑定是部署纪律） */
const HOST = (process.argv.slice(2).filter(x => /^--host=/.test(x)).pop() || "").split("=").slice(1).join("=") || process.env.HOST || "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8"
};

function proxyEastmoney(res, targetUrl, retries, onFail, onOk) {
  const attempts = retries || 1;
  /* 响应只允许写一次：重试与失败分支都可能在上游"回了头之后又断流"时被调用，
   * 二次 writeHead 会抛 ERR_HTTP_HEADERS_SENT（在 I/O 回调里抛 = 进程退出）。 */
  const fail = (e) => {
    if (res.headersSent || res.writableEnded) { try { res.end(); } catch (e2) { } return; }
    if (onFail) { onFail(e); return; }
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "proxy upstream error: " + e.message }));
  };
  const tryOnce = (left) => {
    const req = https.get(targetUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
        "Referer": "https://quote.eastmoney.com/",
        "Origin": "https://quote.eastmoney.com"
      },
      /* 超时必设：上游"接受连接但不回包"时（限流常见）没有超时就会永久挂住，
       * 客户端连接也跟着挂着，每轮轮询泄漏一个 socket，最终 EMFILE。 */
      timeout: 10000
    }, r => {
      const bad = r.statusCode === 502 || r.statusCode === 503 || r.statusCode === 504 || r.statusCode === 429;
      if (bad && left > 0) { r.resume(); setTimeout(() => tryOnce(left - 1), 400); return; }
      if (bad) { r.resume(); fail(new Error("upstream " + r.statusCode)); return; }
      if (res.headersSent || res.writableEnded) { r.resume(); return; }
      if (onOk) { try { onOk(); } catch (e) { } }
      res.writeHead(r.statusCode || 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store"
      });
      r.pipe(res);
    });
    req.on("timeout", () => { req.destroy(new Error("upstream timeout")); });
    req.on("error", e => {
      /* ★ 连接层失败（ECONNRESET/超时…）**不重试**：东财按连接限流，立刻重试只会把限流喂得更牢；
       *   HTTP 层 5xx 仍保留退避重试（多半是瞬时抖动）。分类的唯一实现在 shared/upstream_backoff.js。 */
      if (left > 0 && !upstreamBackoff.isConnFail(String(e.message))) { setTimeout(() => tryOnce(left - 1), 400); return; }
      fail(e);
    });
  };
  tryOnce(attempts);
}

/* ---------- /api/txmin：腾讯分钟分时代理（web.ifzq.gtimg.cn，CORS开放） ---------- */
function proxyTencent(res, targetUrl) {
  const tryOnce = (left) => {
    const req = https.get(targetUrl, { headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/" }, timeout: 10000 }, r => {
      if (r.statusCode >= 500 && left > 0) { r.resume(); setTimeout(() => tryOnce(left - 1), 400); return; }
      if (res.headersSent || res.writableEnded) { r.resume(); return; }
      res.writeHead(r.statusCode || 200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      r.pipe(res);
    });
    req.on("timeout", () => { req.destroy(new Error("upstream timeout")); });
    req.on("error", e => {
      if (left > 0) { setTimeout(() => tryOnce(left - 1), 400); return; }
      if (res.headersSent || res.writableEnded) { try { res.end(); } catch (e2) { } return; }
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "tencent proxy fail: " + e.message }));
    });
  };
  tryOnce(4);
}

/* ---------- /api/kline：批量日K（年初至今）→ 近30日收盘 + 年初首日收盘 ---------- */
const klineCache = {};          // secid -> {ts, firstClose, closes[]}
const KLINE_TTL = 300000;       // 5 分钟缓存
let lastPush2hisFail = 0;       // push2his 失败熔断时间戳
/* ★ 上游限流熔断（2026-09-27）：东财 push2 按**连接**限流（静默 90s 后第 1 发成、第 2 发立刻 ECONNRESET），
 *   "固定 2 分钟再探 5 次"只会把限流喂成长期封禁 ⇒ 改**指数退避** 2min→封顶 15min，成功即归零（纪律见 shared/upstream_backoff.js）。 */
const ulistBackoff = upstreamBackoff.createBackoff({ baseMs: 120000, maxMs: 15 * 60000 });
const ulistCooling = () => ulistBackoff.cooling();

/* 市场前缀：北证（920xxx/8xxxxx/4xxxxx）必须用 bj。
 * 原先只判 startsWith("6")→sh、其余→sz，北证会被当成**深市**去请求 ⇒ 实时行情/资金流静默取不到。
 * 实测：腾讯 bj920961 日K 640 根、qt.gtimg.cn bj920961 有报价、新浪 MoneyFlow bj920961 有返回。 */
/* 市场前缀（含北证）的唯一实现：`src/shared/market_of.js`。原 6 处拷贝已漂移（history_backfill 漏北证），
 * 2026-10-08 收敛；这里的 `mktOf` 只是本地别名，保持既有调用点不动。 */
const mktOf = require("./src/shared/market_of.js").prefixOf;

/* 腾讯日K兜底（fqkline，前复权，CORS开放） */
function fetchKlineTencent(secid) {
  const now = Date.now();
  const hit = klineCache[secid + "_tx"];
  if (hit && now - hit.ts < KLINE_TTL) return Promise.resolve(hit);
  const code = String(secid).split(".")[1] || "";
  if (!/^\d{6}$/.test(code)) return Promise.reject(new Error("bad secid: " + secid));   // 别再让 startsWith 抛错打挂进程
  const prefix = mktOf(code);
  const url = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=" + prefix + code + ",day,,,480,qfq";
  const tryOnce = (left) => new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/" } }, r => {
      let d = "";
      r.on("data", c => d += c);
      r.on("end", () => {
        if (r.statusCode >= 500 && left > 0) return setTimeout(() => tryOnce(left - 1).then(resolve, reject), 400);
        try {
          const j = JSON.parse(d);
          const node = j && j.data && j.data[prefix + code];
          const rows = node && (node.qfqday || node.day);
          if (!Array.isArray(rows) || !rows.length) return reject(new Error("no tx kline"));
          const parsed = rows.map(line => {
            const f = Array.isArray(line) ? line : String(line).split(",");
            return { date: f[0], close: parseFloat(f[2]) };
          });
          if (parsed.some(p => isNaN(p.close))) return reject(new Error("bad tx kline"));
          const year = String(new Date().getFullYear());
          const y0 = parsed.find(p => p.date.startsWith(year));
          const firstClose = y0 ? y0.close : parsed[0].close;
          const closes = parsed.slice(-30).map(p => p.close);
          const out = { secid, firstClose, closes, close60: parsed.length > 60 ? parsed[parsed.length - 61].close : null, ts: now, src: "tencent" };
          klineCache[secid + "_tx"] = out;
          resolve(out);
        } catch (e) { reject(e); }
      });
    });
    req.on("error", e => { if (left > 0) return setTimeout(() => tryOnce(left - 1).then(resolve, reject), 400); reject(e); });
    req.setTimeout(8000, () => { req.destroy(); reject(new Error("timeout")); });
  });
  return tryOnce(6);
}

function fetchKlineOnce(secid) {
  const now = Date.now();
  const hit = klineCache[secid];
  if (hit && now - hit.ts < KLINE_TTL) return Promise.resolve(hit);
  // push2his 熔断期内直接走腾讯日K，避免反复超时
  if (Date.now() - lastPush2hisFail < 120000) return fetchKlineTencent(secid);
  const path = "/api/qt/stock/kline/get?secid=" + secid +
    "&klt=101&fqt=1&beg=" + new Date().getFullYear() + "0101&end=20500101" +
    "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61";
  const protocols = ["https", "http"];
  const tryOnce = (left) => new Promise((resolve, reject) => {
    const proto = protocols[left % protocols.length];
    const lib = proto === "https" ? https : http;
    const req = lib.get(proto + "://push2his.eastmoney.com" + path, { headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://quote.eastmoney.com/" } }, r => {
      let d = "";
      r.on("data", c => d += c);
      r.on("end", () => {
        if (r.statusCode >= 500 || r.statusCode === 429) {
          if (left > 0) return setTimeout(() => tryOnce(left - 1).then(resolve, reject), 500);
          return reject(new Error("upstream " + r.statusCode));
        }
        try {
          const j = JSON.parse(d);
          const k = j && j.data && j.data.klines;
          if (!Array.isArray(k) || !k.length) return reject(new Error("no kline"));
          const closes = k.map(line => parseFloat(line.split(",")[2]));
          const out = { secid, firstClose: closes[0], closes: closes.slice(-30), close60: k.length > 60 ? parseFloat(k[k.length - 61].split(",")[2]) : null, ts: now };
          klineCache[secid] = out;
          resolve(out);
        } catch (e) { reject(e); }
      });
    });
    req.on("error", e => {
      if (left > 0) return setTimeout(() => tryOnce(left - 1).then(resolve, reject), 500);
      reject(e);
    });
    req.setTimeout(8000, () => { req.destroy(); reject(new Error("timeout")); });
  });
  return tryOnce(10).catch(e => {
    lastPush2hisFail = Date.now();
    return fetchKlineTencent(secid);
  });
}

function serveKlines(res, secids, forceTx) {
  const out = [];
  let i = 0, pending = 0, done = 0;
  const total = secids.length;
  /* 空列表：原实现 total=0 → 不启动 worker → finish 永不触发 → 客户端**永远收不到响应**（实测挂死）。
   * 同时加 finished 守卫，避免重试路径重复写响应头。 */
  let finished = false;
  if (!total) { res.writeHead(400, { "Content-Type": "application/json" }); res.end('{"error":"empty list"}'); return; }
  const finish = () => {
    if (finished) return;
    if (done >= total) {
      finished = true;
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ list: out.filter(Boolean) }));
    }
  };
  const worker = () => {
    if (i >= total) return;
    const idx = i++, secid = secids[idx];
    pending++;
    const p = forceTx ? fetchKlineTencent(secid) : fetchKlineOnce(secid);
    p.then(d => {
      out[idx] = { code: secid.split(".")[1], firstClose: d.firstClose, closes: d.closes, close60: d.close60 || null, src: d.src || "eastmoney" };
    }).catch(() => {}).finally(() => { pending--; done++; worker(); finish(); });
  };
  const CONCURRENCY = 4;
  for (let w = 0; w < Math.min(CONCURRENCY, total); w++) worker();
}

/* ---------- /api/px：单股价格K线（分钟/日级，供资金流曲线叠加涨跌幅） ---------- */
const pxCache = {};
const PX_TTL = 300000;

function fetchPxOnce(secid, klt, beg, end) {
  const key = secid + "_" + klt + "_" + beg + "_" + end;
  const now = Date.now();
  const hit = pxCache[key];
  if (hit && now - hit.ts < PX_TTL) return Promise.resolve(hit);
  const path = "/api/qt/stock/kline/get?secid=" + secid + "&klt=" + klt + "&fqt=1&beg=" + beg + "&end=" + end +
    "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61";
  const protocols = ["https", "http"];
  const tryOnce = (left) => new Promise((resolve, reject) => {
    const proto = protocols[left % protocols.length];
    const lib = proto === "https" ? https : http;
    const req = lib.get(proto + "://push2his.eastmoney.com" + path, { headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://quote.eastmoney.com/" } }, r => {
      let d = "";
      r.on("data", c => d += c);
      r.on("end", () => {
        if (r.statusCode >= 500 || r.statusCode === 429) {
          if (left > 0) return setTimeout(() => tryOnce(left - 1).then(resolve, reject), 500);
          return reject(new Error("upstream " + r.statusCode));
        }
        try {
          const j = JSON.parse(d);
          const k = j && j.data && j.data.klines;
          if (!Array.isArray(k) || !k.length) return reject(new Error("no px kline"));
          const out = { secid, klt, klines: k, ts: now };
          pxCache[key] = out;
          resolve(out);
        } catch (e) { reject(e); }
      });
    });
    req.on("error", e => {
      if (left > 0) return setTimeout(() => tryOnce(left - 1).then(resolve, reject), 500);
      reject(e);
    });
    req.setTimeout(8000, () => { req.destroy(); reject(new Error("timeout")); });
  });
  return tryOnce(8);
}

function servePx(res, secid, klt, beg, end) {
  fetchPxOnce(secid, klt, beg, end).then(d => {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ secid, klt, klines: d.klines }));
  }).catch(e => {
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: e.message }));
  });
}

/* ---------- 通用抓取 ---------- */
function fetchUrl(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https") ? https : http;
    const req = lib.get(url, { headers: Object.assign({ "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Connection": "close" }, headers || {}) }, r => {
      const chunks = [];
      r.on("data", c => chunks.push(c));
      r.on("end", () => resolve({ status: r.statusCode, buf: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.setTimeout(timeoutMs || 8000, () => { req.destroy(); reject(new Error("timeout")); });
  });
}

/* ---------- /api/ulist 降级：腾讯行情(报价) + 新浪资金流(主力/超大单) ----------
 * ★ 整块实现已搬到 `src/server/ulist_fallback.js`（2026-10-08）：本文件卡行数棘轮而"付费资金流
 *   只补缺口"要 +24 行 ⇒ 按仓规拆分。`flowSrc` 逐行标注的理由见那个文件的抬头注释。 */
const ULIST_FALLBACK = require("./src/server/ulist_fallback.js");
const MO = require("./src/shared/market_of.js");
/* 东财 `ulist.np` 的字段串 —— **唯一一份**（付费主源的资金流请求与既有代理共用；原先内联的抄第二份必漂移）。 */
const ULIST_EM_FIELDS = "f2,f3,f4,f5,f6,f7,f8,f9,f12,f14,f15,f16,f17,f18,f20,f21,f25,f62,f66,f69,f72,f75,f78,f81,f84,f87,f184";
/* ★ 2026-10-08：付费资金流**只补缺口**用的惰性取数口。顶层**不能** require 可选 SDK（会成硬依赖）
 *   ⇒ 装不上 / 没配 Key 时返回 null，调用方整体跳过这一层（保留新浪结果，不报错）。 */
function ashareFundFetch() {
  try {
    const A = require("./src/fetch/ashare_source.js");
    if (!A.available().ok) return null;
    return (code) => A.api.fund(code);
  } catch (e) { return null; }
}
/* ★ 2026-10-08（P2）：付费行情主源（默认关，见 `ulist_paid.enabled`）。同一纪律：顶层不 require 可选 SDK。 */
const ULIST_PAID = require("./src/server/ulist_paid.js");
function ashareQuoteFetch() {
  try {
    const A = require("./src/fetch/ashare_source.js");
    if (!A.available().ok) return null;
    return (codes) => require("./src/server/paid_quote_src.js").fetchQuote(A, codes);   /* ★ snapshot-batch 优先（120 只 1.7s vs quote 4.5s），失败自动回退 */
  } catch (e) { return null; }
}
function ulistPaid(res, secids, ttl) {
  ULIST_PAID.serve(res, secids, {
    fetchPaidQuote: ashareQuoteFetch(),
    codes: ULIST_FALLBACK.codesOf(secids), env: ttl ? Object.assign({}, process.env, { ASHARE_QUOTE_TTL_MS: String(Math.min(600000, Math.max(5000, parseInt(ttl, 10) || 15000))) }) : process.env,   /* ★ 2026-12-03：竞价页 09:15–10:00 传 ttl=15000，否则付费行情按 5 分钟缓存 ⇒ 15s 轮询拿到旧价 */
    flowSeed: (cs) => require("./src/server/snapshot_api.js").flowOf(process.env.SNAPSHOT_DIR || DATA, cs),   /* ★ 资金流先用快照顶上（省新浪 3s 尾巴） */
    /* ★ 资金流第三层：东财挂了（本机实测常见）就问新浪 —— 与既有降级链同一口径与同一个取数口。 */
    sinaRows: sinaFlow.rows,
    /* 资金流那一份走东财（付费没有 f62）：**只读** diff，不写响应（写响应由 ulistPaid 统一做）。
     * 成/败都记进同一个退避器，与原有那条路的熔断口径一致。 */
    fetchFlow: (sec, cb) => {
      const url = "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=" + encodeURIComponent(sec) + "&fields=" + ULIST_EM_FIELDS;
      fetchUrl(url, { Referer: "https://quote.eastmoney.com/", Origin: "https://quote.eastmoney.com" }, 10000)
        .then(r => {
          const j = JSON.parse(r.buf.toString("utf8"));
          const diff = (j && j.data && j.data.diff) || [];
          if (diff.length) { ulistBackoff.ok(); cb(diff); } else { ulistBackoff.fail(); cb(null); }
        })
        .catch(e => { ulistBackoff.fail(); console.log("[ulist-paid] 东财资金流取数失败：" + (e && e.message)); cb(null); });
    },
    log: s => console.log(s)
  }).then(served => {
    if (!served && !res.headersSent) ulistFallback(res, secids);
  })
    .catch(e => { console.log("[ulist-paid] 主源异常（退回兜底）：" + (e && e.message)); if (!res.headersSent) ulistFallback(res, secids); });
}
function ulistFallback(res, secids) {
  ULIST_FALLBACK.serve(res, secids, {
    fetchUrl: fetchUrl,
    sinaRows: sinaFlow.rows,
    /* ★ 付费第二兜底源（**只补缺口**）。惰性取数口：顶层不能 require 可选 SDK，否则成硬依赖。
     *   SDK 没装 / 未配 Key ⇒ 返回 null ⇒ 这一层整体跳过（保留新浪结果，不报错）。 */
    ashareFundFetch: ashareFundFetch(),
    /* ★ P2：付费主源未启用时，降级路径自己就把行情取全了 ⇒ 不再重复问一次付费。 */
    paidEnabled: false,
    log: s => console.log(s)
  });
}

/* ---------- /api/sflow：新浪日级资金流代理（东财 fflow 限流时的兜底，无CORS需服务端） ----------
 * 只要**最近 30 天**：两个前端消费者（market_data / mobile_app 的 fetchFFlowKline）都做
 * `list.slice(0,30)`。取数 + URL 参数 + 5 分钟缓存全在 `src/shared/sina_flow.js`（唯一实现）——
 * 原先这里自己拼 URL 且**漏了 page/sort/asc**，于是每次回 4020 天 / 1067KB（实际只用 30 天）。 */
function serveSflow(res, code) {
  sinaFlow.rows(mktOf(code) + code, 30)
    .then(a => {
      const list = a.map(o => { const f = ROW.parseSinaFlow(o); return { t: o.opendate, main: f.f62, super: f.f66 }; });   /* ★ C1：解析唯一实现，保 0 */
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ list, src: "sina" }));
    })
    .catch(e => {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: e.message }));
    });
}

/* ---------- /api/fx：人民币汇率（新浪 hq.sinajs，需Referer防盗链，服务端代理） ---------- */
const fxCache = { ts: 0, data: null };

function serveFx(res, fresh, __fxBypass) {
  const now = Date.now();
  const send = (data, code) => {
    res.writeHead(code || 200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  };
  if (!fresh && fxCache.data && now - fxCache.ts < 300000) { send(fxCache.data); return; } if (!__fxBypass && require("./src/server/academic_fx.js").tryServe(fresh, { send, store: (d) => { fxCache.ts = Date.now(); fxCache.data = d; }, fallback: () => serveFx(res, fresh, true) })) return; /* R73: ACADEMIC_FX_PRIMARY=1 → academic fxSpot；失败回退原链路 */
  fetchUrl("https://hq.sinajs.cn/list=fx_susdcnh,fx_susdcny", { "Referer": "https://finance.sina.com.cn/" })
    .then(r => {
      if (r.status !== 200) throw new Error("fx upstream " + r.status);
      const txt = r.buf.toString("latin1");   // 数字为ASCII，latin1 读取避免GBK乱码
      const out = {};
      [["fx_susdcnh", "cnh"], ["fx_susdcny", "cny"]].forEach(([c, k]) => {
        const m = txt.match(new RegExp(c + '="([^"]*)"'));
        if (m) {
          const f = m[1].split(",");
          const price = parseFloat(f[3]), prev = parseFloat(f[8]), chg = parseFloat(f[11]);
          out[k] = {
            time: f[0] || "",
            price: isNaN(price) ? null : price,
            chg: isNaN(chg) ? null : chg,
            pct: (prev && !isNaN(prev) && !isNaN(chg)) ? (chg / prev) * 100 : null
          };
        }
      });
      fxCache.ts = Date.now();
      fxCache.data = out;
      send(out);
    })
    .catch(e => send({ error: e.message }, 502));
}

/* ---------- /api/futures：期货行情（新浪 hq.sinajs，需Referer防盗链 → 必须服务端代理） ----------
 * 与 /api/fx 同一套路，但多一道**代码白名单**：代理接口若接受任意列表串，
 * 就等于把服务器变成任意 URL 跳板。只放行 ^(hf|nf)_[A-Za-z0-9]{1,14}$，并限 60 个。
 * 字段解析一律交给 futures_core.js（外盘/国内商品两套已验证布局 + 中金所明确不支持），
 * 本函数不自己拆字段 —— 拆错会产出 "+2991%" 这种垃圾涨跌幅。 */
const FuturesCore = require("./src/core/futures_core.js");
const FuturesFetch = require("./src/fetch/futures_fetch.js");
const FuturesBars = require("./src/fetch/futures_bars_fetch.js");

/* ---------- 期货日线归档（data/futures_bars.js，收盘链 futuresBars 步骤的产物） ----------
 * 只用来给面板补「日线上下文」：20 日新低/新高、连涨连跌几天。**不参与排序**（cross_core 的既有定位）。
 * ⚠️ 用 readFileSync + mtime 缓存，**不用 require**：require 会缓存模块对象，
 *    收盘链当天重写后同进程读到的还是昨天那份（"先写后读静默拿到旧数据"的老坑）。 */
let futHist = { mtime: 0, bars: null, meta: null };
function futuresHist() {
  try {
    const p = path.join(DATA, "futures_bars.js");
    const st = fs.statSync(p);
    if (st.mtimeMs === futHist.mtime) return futHist;
    const txt = fs.readFileSync(p, "utf8");
    const m = txt.match(/const FUTURES_BARS\s*=\s*(\{[\s\S]*?\n\});/);
    const mm = txt.match(/const FUTURES_BARS_META\s*=\s*(\{.*?\});/);
    futHist = { mtime: st.mtimeMs, bars: m ? JSON.parse(m[1]) : null, meta: mm ? JSON.parse(mm[1]) : null };
  } catch (e) { futHist = { mtime: 0, bars: null, meta: null }; }   /* 归档还没生成 → 上下文为空，不影响行情 */
  return futHist;
}

function futuresCodes(raw) {
  const seen = Object.create(null), out = [];
  String(raw || "").split(",").forEach(s => {
    const c = s.trim();
    if (!c || seen[c] || !FuturesCore.codeOk(c)) return;
    seen[c] = 1;
    if (out.length < FuturesFetch.MAX_CODES) out.push(c);
  });
  return out;
}

function serveFutures(res, fresh, raw) {
  const send = (data, code) => {
    res.writeHead(code || 200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  };
  const codes = futuresCodes(raw);
  if (!codes.length) { send({ error: "no valid codes", hint: "codes=hf_CL,nf_RB0" }, 400); return; }
  /* 抓取与缓存统一走 futures_fetch.js：面板与期货告警必须看同一份行情，
   * 各写一份会出现"面板显示一个价、告警按另一个价判定"的漂移，限流也会翻倍。 */
  FuturesFetch.fetchQuotes(codes, { fresh: !!fresh })
    .then(data => {
      if (!data.ok) { send({ error: data.error || "upstream failed" }, 502); return; }
      /* 阈值随响应下发：面板的 ⚠ 标记与推送依据的就是同一组阈值 */
      let cfg = null;
      try { cfg = require("./src/server/alerts_server.js").futCfg(); } catch (e) { /* 告警模块缺失不影响行情 */ }
      const out = cfg ? Object.assign({}, data, { alerts: { on: cfg.on, dir: cfg.dir, def: cfg.def, pct: cfg.pct } }) : data;
      /* 日线上下文（归档缺失时 ctx 为空对象，面板照常显示，只是没有"20日新低"这类标注） */
      try {
        const h = futuresHist();
        if (h.bars) {
          const ctx = {};
          (data.items || []).forEach(it => {
            const c = FuturesBars.histCtx(h.bars, it.c, it.price, it.date);
            if (c) ctx[it.c] = c;
          });
          out.ctx = ctx;
          out.hist = { last: h.meta ? h.meta.last : null, n: h.meta ? h.meta.n : null };
        }
      } catch (e) { /* 上下文是增强项：算不出来不能影响行情本身 */ }
      send(out);
    })
    .catch(e => send({ error: e.message }, 502));
}

/* ---------- /api/uskline：美股日K（新浪 US_MinKService.getDailyK，近5日收盘，10分钟缓存） ---------- */
const uskCache = {};
const USK_TTL = 600000;

function fetchUSK(symbol, fresh) {
  const now = Date.now();
  const hit = uskCache[symbol];
  if (!fresh && hit && now - hit.ts < USK_TTL) return Promise.resolve(hit);
  const url = "https://stock.finance.sina.com.cn/usstock/api/jsonp.php/var%20_=/US_MinKService.getDailyK?symbol=" + symbol;
  const tryOnce = (left) => new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://finance.sina.com.cn/" } }, r => {
      let d = "";
      r.on("data", c => d += c);
      r.on("end", () => {
        if (r.statusCode >= 500 && left > 0) return setTimeout(() => tryOnce(left - 1).then(resolve, reject), 400);
        try {
          const start = d.indexOf("["), end = d.lastIndexOf("]");
          if (start < 0 || end <= start) return reject(new Error("bad usk jsonp"));
          const arr = JSON.parse(d.slice(start, end + 1));
          if (!Array.isArray(arr) || !arr.length) return reject(new Error("no usk"));
          const closes = arr.slice(-5).map(x => ({ d: x.d, c: parseFloat(x.c) }));
          const out = { symbol, closes, ts: now };
          uskCache[symbol] = out;
          resolve(out);
        } catch (e) { reject(e); }
      });
    });
    req.on("error", e => { if (left > 0) return setTimeout(() => tryOnce(left - 1).then(resolve, reject), 400); reject(e); });
    req.setTimeout(8000, () => { req.destroy(); reject(new Error("timeout")); });
  });
  return tryOnce(5);
}

function serveUSKlines(res, symbols, fresh) {
  const out = [];
  let i = 0, done = 0, finished = false;
  const total = symbols.length;
  /* 空列表必须立刻回 400，否则 worker 不启动、finish 不触发 → 请求挂死（与 serveKlines 同一类缺陷） */
  if (!total) { res.writeHead(400, { "Content-Type": "application/json" }); res.end('{"error":"empty list"}'); return; }
  const finish = () => {
    if (finished) return;
    finished = true;
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ list: out.filter(Boolean) }));
  };
  const worker = () => {
    if (i >= total) return;
    const idx = i++, symbol = symbols[idx];
    fetchUSK(symbol, fresh).then(d => { out[idx] = { symbol: d.symbol, closes: d.closes }; })
      .catch(() => {})
      .finally(() => { done++; if (done >= total) finish(); else worker(); });
  };
  for (let w = 0; w < Math.min(4, total); w++) worker();
}

/* ---------- /api/positions：持仓管理与止损监控（**按账号隔离**，服务端持久化） ----------
 * 存储结构（v2）：{ updated, accounts: { "<用户名>": [ {code,name,cost,shares,stop,buyDate,note} ] } }
 * 兼容旧版：若文件是 { updated, positions:[...] }，自动迁移到 admin 账号名下并写回 v2
 * GET  → {positions:[...]}（仅当前登录账号的）
 * POST → 覆盖保存当前账号的持仓
 * 权限：必须登录（未登录 401） */
/* ★ P3 lint（`check_data_paths` 放宽到"`path.join(<…含 ROOT 的表达式>, <数据文件>)`"之后）抓出的**真缺陷**：
 *   持仓台账与多端同步台账原来都是 `process.env.SNAPSHOT_DIR || ROOT` —— 而 `SNAPSHOT_DIR` **默认就是缺省的**
 *   ⇒ 默认路径下这两个文件落在**项目根**，而读取方（`alerts_server` 的 `DATA/memo.json`、
 *   `static_paths` 的 data 根、测试的 `SP.resolveStatic("positions.json")`）都在 `data/` 找：
 *   表现为"前端改了预警阈值、推送却按旧阈值走"（实测：`test_futures --browser` 的两条断言因此红）与
 *   "持仓列表看着是空的"。**写入方与读取方必须同一个根** —— 默认值改成 DATA，`SNAPSHOT_DIR` 仍是显式覆盖。 */
/* ★★ 2026-09-30（用户报"持仓数据会丢"）实测缺陷：上面那两行"读不出来 ⇒ 当空 store"的写法，
 *   与"写前不判读"合起来会把真持仓**永久**抹掉。探针 `archive/dev-scripts/_pos_loss_probe.js`
 *   （临时数据根 + 真 server.js，不碰 data/）：把 positions.json 截断（模拟写一半/断电/权限），
 *   ① `GET /api/positions` 回 **0 条**；② 紧接着一次保存 ⇒ 空 store 落盘 ⇒
 *   两条真持仓（603893 / 300058）**在盘上消失**。根因有两条，缺一不可：
 *     · 读失败与"文件不存在"走了同一个分支（判不了被当成"没有"）；
 *     · 覆盖式写入之前从不检查"我读到的东西是不是可信的"。
 *   处置（与本仓既有规矩一致：`auth_core` 对坏 users.json **拒绝启动**、`loop_ledger` 对坏台账
 *   先改名 `.corrupt-<ts>` **留证**）：判据与写权限都收进**唯一实现** `src/server/positions_store.js`。
 *   这里只保留两个薄壳，调用方（/api/positions）照旧。 */
const posStore = require("./src/server/positions_store.js").create(process.env.SNAPSHOT_DIR || DATA);
const POS_PATH = posStore.path;
const cleanPositions = list => posStore._clean(list);
/* ---------- 请求体读取 ----------
 * 已收口到 `src/shared/req_body.js`（与 `auth_core.js` 共用同一实现）：原先本文件那份
 * 上限 1MB、不校验 Content-Type、没有超时、回调给字符串（5 个调用点各自 parse + 各自回 400），
 * 而 auth_core 那份是 64KB / 415 / 408 / 给已解析对象 —— 同一份错误请求两边行为都不一样。
 * 这里保留"大请求体"这条差异：本文件的接口本来就是大载荷（持仓、AI 消息面…）。 */
const BODY_MAX_SERVER = 1024 * 1024;
const readJsonBody = (req, res, cb, extra) => reqBody.readJsonBody(req, res, cb, Object.assign({ max: BODY_MAX_SERVER }, extra || {}));

/* ---------- 静态资源白名单：只暴露浏览器真正需要的文件 ----------
 * 服务器目录里还有 users.json（密码哈希）、positions.json（持仓）、server.js（源码）等，
 * 若不加限制，任何已登录用户都能直接下载。新增前端文件时记得加到这里 */
/* ---------- 静态资源压缩与缓存（首屏 1.3MB → 约 400KB；未变更时 304 不重传） ----------
 * 只压缩文本类（HTML/JS/JSON/manifest），图片等二进制不碰；压缩结果按 (文件,大小,mtime,算法) 缓存，
 * 文件一旦重新生成（每日数据包）缓存自然失效。 */
const zlib = require("zlib");
const GZIP_OPT = { level: 6 };
const BROTLI_OPT = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: 1 << 20 } };
const gzCache = new Map();          // key → { buf, size, mtime, enc }
const GZ_CACHE_MAX = 40;
function pickEncoding(accept) {
  const s = String(accept || "");
  if (/\bbr\b/.test(s)) return "br";
  if (/\bgzip\b/.test(s)) return "gzip";
  return null;
}
function gzCacheGet(file, size, mtime, enc) {
  const k = file + "|" + enc;
  const v = gzCache.get(k);
  if (v && v.size === size && v.mtime === mtime) return v.buf;
  return null;
}
function gzCachePut(file, size, mtime, enc, buf) {
  if (gzCache.size > GZ_CACHE_MAX) gzCache.clear();     // 简单上限：包体不多，够了
  gzCache.set(file + "|" + enc, { buf: buf, size: size, mtime: mtime, enc: enc });
}

/* 静态白名单：**URL 名（扁平）**，不是磁盘路径 —— 磁盘位置由 static_paths.js 决定：
 *   页面/sw/manifest → public/　脚本 → public/js/　**样式 → public/css/**　图标 → public/icons/　生成数据 → 项目根（P4 进 data/）。
 * 这样 URL 空间不变（PWA 壳缓存/书签/nginx 缓存键都不受影响），分层只发生在磁盘上。 */
const STATIC_ALLOW = new Set([  "storage_dashboard.html", "mobile.html", "auth.html", "lhb.html", "limitup.html", "us.html", "news.html", "picks.html", "auction.html",
  "dashboard.css", "mobile.css", "auth.css", "lhb.css", "us.css", "nav.css", "workbench.css", "auction.css", "manifest.webmanifest", "sw.js",
  "ui_core.js", "sectors_panel.js", "chain_panel.js", "compare_panel.js", "backtest_panel.js", "news_feed_view.js", "news_filter_parts.js", "news_filter_view.js", "news_view.js", "news_app.js", "picks_app.js", "sectors_view.js", "picks_side_view.js", "picks_intra_view.js", "auction_view.js", "auction_app.js", "auction_colview.js", "auction_daban.js", "auction_watch_api.js", "auth_app.js", "mobile_app.js", "mobile_boot.js", "dashboard_app.js", "push_view.js", "focus_trap.js", "dashboard_boot.js", "event_delegate.js", "auction_spark.js", "auction_h1h2.js", "pw_policy.js", "sort_registry.js", "market_data.js", "quote_source.js", "snapshot_first.js", "cyq_core.js", "cyq_analysis.js", "chart_view.js", "positions_panel.js", "positions.js", "signals_view.js", "signals_panel.js", "render_table.js", "lhb_app.js", "lhb_detail.js", "limitup_ui.js", "lhb_spark.js", "lhb_cross.js", "lhb_ops.js", "lhb_youzi.js", "table_export.js",
  "presets.js", "fin_data.js", "h1_data.js", "quality.js", "us_data.js", "us_app.js", "us_core.js", "us_chains.js", "us_link.js", "site_nav.js", "theme_core.js", "market_clock.js", "src_panel.js",
  "futures_core.js", "futures_data.js", "futures_view.js", "picks_view.js", "picks_data.js", "night_data.js", "character_data.js", "daily_bars.js", "alerts_core.js", "signals_core.js", "signals_data.js", "events_data.js",
  "snapshot_health.js", "boards_src_note.js", "history_core.js", "history_recent.js", "backtest_data.js", "sectors_data.js",
  "cyq_view.js", "cyq_data.js", "cyq_trend.js", "cyq_hist.js", "leftside_watch.json"
]);

/* ---------- 账号鉴权（AUTH_OFF=1 可关闭，单机自用模式） ---------- */
const AUTH_ON = process.env.AUTH_OFF !== "1";
const auth = require("./src/server/auth_core.js");
if (AUTH_ON) auth.init(DATA); else console.log("[auth] AUTH_OFF=1，登录校验已关闭（任何人均可访问）");

/* ★ N302：「状态台账」两个路由（/api/sync 与 /api/push/*）的唯一实现，见该文件抬头 */
const apiLedgers = require("./src/server/api_ledgers.js").init({
  DATA: DATA, auth: auth, readJsonBody: readJsonBody, SNAPSHOT_DIR: process.env.SNAPSHOT_DIR || null
});

/* ---------- 安全响应头（统一注入） ----------
 * 为什么在 createServer 里集中注入、而不是逐个 writeHead 加：
 * 本文件有 20 多处 res.writeHead，鉴权响应还在 auth_core.js 里另有一套；
 * 逐个加必然漏。这里包一层 writeHead，任何出口（静态/API/鉴权/404/异常）
 * 都自动带上这些头。
 *
 * CSP：**策略已收紧**（`script-src` 只留 `'self'` + 腾讯行情，去掉 `'unsafe-inline'`/`'unsafe-eval'`），
 * 因为两件前置都已清零（P2 #9）：内联 `<script>` 0 处（3568 行外链化）、内联 `on*` 0 处
 * （页面与合并源口径都是 0，由 `npm run lint` ⑤ 当门禁拦）。前端也确认无 `eval`/`new Function`，
 * 动态脚本只有自家数据文件与 `https://qt.gtimg.cn`（新浪行情走服务端代理，见 futures_view.js 头注）。
 * 收紧前先以 Report-Only 跑过一轮：`node test_render_diff.js <端口>` 第 8 节逐页扫浏览器 security 日志、
 * 三个页面 0 条违规，才把策略从 Report-Only 改成强制（要回退只需把头名加回 -Report-Only）。 */
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",          // 阻止浏览器把 .js 当 HTML 等嗅探执行
  "X-Frame-Options": "DENY",                    // 防点击劫持（页面无合法 iframe 用途）
  "Referrer-Policy": "no-referrer",             // 不外泄带 next= 的完整路径
  "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
  "Content-Security-Policy":
    "default-src 'self'; " +
    "script-src 'self' https://qt.gtimg.cn https://web.ifzq.gtimg.cn; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; " +
    "connect-src 'self' https://push2.eastmoney.com https://push2his.eastmoney.com https://push2delay.eastmoney.com https://qt.gtimg.cn https://web.ifzq.gtimg.cn https://vip.stock.finance.sina.com.cn https://stock.finance.sina.com.cn https://hq.sinajs.cn; " +
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};
const SECURITY_KEYS = Object.keys(SECURITY_HEADERS).map(k => k.toLowerCase());
function withSecurityHeaders(res) {
  const orig = res.writeHead;
  if (orig.__dshPatched) return;
  const patched = function (statusCode, reasonOrHeaders, maybeHeaders) {
    /* 兼容三种调用形态：writeHead(code) / (code, headers) / (code, reason, headers) */
    let headers = null;
    if (reasonOrHeaders && typeof reasonOrHeaders === "object") headers = reasonOrHeaders;
    else if (maybeHeaders && typeof maybeHeaders === "object") headers = maybeHeaders;
    /* 已有同名头（大小写不敏感）时不覆盖，避免与调用方冲突 */
    const present = {};
    Object.keys(headers || {}).forEach(k => { present[k.toLowerCase()] = 1; });
    Object.keys(res.getHeaders()).forEach(k => { present[k.toLowerCase()] = 1; });
    for (const k of Object.keys(SECURITY_HEADERS)) {
      if (present[k.toLowerCase()]) continue;
      try { res.setHeader(k, SECURITY_HEADERS[k]); } catch (e) { }
    }
    return orig.apply(this, arguments);
  };
  patched.__dshPatched = true;
  res.writeHead = patched;
}

const server = http.createServer((req, res) => {
  /* 最后一道兜底：请求监听器里任何同步抛错都不能带走整个进程。
   * 实测过三个真实崩溃入口（畸形 Host / 畸形 Cookie / 缺点的 secid），
   * 任何一个都能让服务退出、所有会话失效。 */
  try {
    withSecurityHeaders(res);
    handleRequest(req, res);
  } catch (e) {
    console.error("[req] 未捕获异常 " + req.method + " " + req.url + "：" + e.message);
    try { if (!res.headersSent) { res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"internal"}'); } else { res.end(); } } catch (e2) { }
  }
});

function handleRequest(req, res) {
  /* Host 头畸形（"Host: ["）会让 new URL 抛 ERR_INVALID_URL —— 首行即崩，且在任何鉴权之前 */
  let u;
  try { u = new URL(req.url, "http://" + (req.headers.host || "localhost")); }
  catch (e) { res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }); res.end("400 bad request"); return; }
  const p = u.pathname;

  /* ---------- CSRF 纵深防御：状态变更请求校验 Origin ----------
   * SameSite=Lax 已挡住浏览器跨站 POST 带 Cookie；这里再对"会改状态"的方法做 Origin 校验：
   * 只拒绝"Origin 存在且与 Host 不同源"的请求（浏览器跨站 POST 一定带 Origin；curl/脚本不带 → 放行）。
   * 判断用 Origin 的 host 与 Host 头（nginx 反代时 Host=$host，即浏览器敲的域名）。 */
  if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") {
    const origin = req.headers.origin;
    if (origin) {
      let same = false;
      try {
        const ohost = new URL(origin).hostname;
        const rhost = String(req.headers.host || "").split(":")[0];
        same = ohost === rhost;
      } catch (e) { same = false; }
      if (!same) {
        console.log("[sec] 拒绝跨站请求：" + req.method + " " + p + "（Origin " + origin + "）");
        res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
        res.end('{"error":"cross-origin request rejected"}');
        return;
      }
    }
  }

  /* ---------- 鉴权：登录注册路由 + 全局守卫 ---------- */
  if (auth.handle(req, res, u)) return;
  if (AUTH_ON && !auth.isPublic(p)) {
    const isPage = (p === "/" || p === "/m" || p === "/m/" || p === "/lhb" || p === "/lhb/" || p === "/limitup" || p === "/limitup/" || p === "/us" || p === "/us/" || p === "/news" || p === "/news/" || p === "/picks" || p === "/picks/" || p === "/auction" || p === "/auction/" || /\.html?$/.test(p));
    const me = auth.requireAuth(req, res, u, isPage);
    if (!me) return;
    req.__user = me;
  }

  if (p === "/login" || p === "/register" || p === "/auth.html") {
    const f = SP.resolveStatic("auth.html");
    if (!f) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("404 auth.html 缺失"); return; }
    fs.readFile(f, (err, data) => {
      if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("404 auth.html 缺失"); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(data);
    });
    return;
  }

  if (p === "/api/positions") {
    const me = auth.currentUser(req) || { name: "admin" };   // AUTH_OFF 时视为单机模式
    const rr = posStore.read();
    if (req.method === "GET") {
      /* 读不出来（不是"不存在"）：**不把"判不了"说成"你没有持仓"**。
       * 历史上就是这一步让前端拿到 0 条，然后下一次保存把空 store 写回盘。 */
      if (!rr.ok) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ error: "持仓文件读不出来：" + (rr.error || "未知"), path: POS_PATH, hint: rr.quarantineError || "" }));
        return;
      }
      if (rr.quarantined) console.log("[positions] 损坏的持仓文件已留证改名：" + path.basename(rr.quarantined) + "（" + rr.error + "）⇒ 从空台账继续");
      if (rr.migrated) console.log("[positions] 检测到旧版 { positions:[…] } 格式 ⇒ 迁移到 admin 名下（下一次保存写回 v2）");
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ positions: rr.store.accounts[me.name] || [], user: me.name, path: POS_PATH,
        corrupt: rr.quarantined ? path.basename(rr.quarantined) : null }));
      return;
    }
    if (req.method === "POST") {
      /* ★ 写闸门：**读判据不可信 ⇒ 一个字都不许写**（这是"持仓丢失"的止血点在服务端这一侧）。
       *   真跑条件：文件存在但读不出来（权限/是目录/IO）或损坏且留证失败。 */
      if (!rr.ok) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "拒绝保存：盘上的持仓文件读不出来，保存会把已有持仓覆盖掉",
          detail: rr.error || "", hint: rr.quarantineError || "", path: POS_PATH }));
        return;
      }
      readJsonBody(req, res, j => {
        if (!j) return;                                  // 坏 JSON/超限/超时：模块已回 400/413/408
        const list = cleanPositions(Array.isArray(j) ? j : j.positions);
        /* ★ 同一轮再读一次（**在异步读体之后**）：body 是异步读的，这中间的窗口里别人可能刚存过；
         *   拿请求开头那份快照写回会把对方那一次抹掉（实测：两个标签页各存一次 ⇒ 只剩一条）。
         *   再读一次也顺带把"窗口内文件变成损坏"挡在写之前。 */
        const rr2 = posStore.read();
        if (!rr2.ok) {
          res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "拒绝保存：读不回当前持仓（写入会覆盖别人的改动）", detail: rr2.error || "" }));
          return;
        }
        const store = rr2.store;
        store.accounts[me.name] = list;
        posStore.write(store).then(w => {
          if (!w.ok) {
            res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: w.error }));
            return;
          }
          if (rr.quarantined) console.log("[positions] 损坏原件已留证：" + path.basename(rr.quarantined));
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, count: list.length, user: me.name }));
        });
      }, { allowArray: true });                          // 持仓允许裸数组（老客户端/脚本用过这种形状）
      return;
    }
    res.writeHead(405); res.end("405"); return;
  }

  /* ★ N302：`/api/sync`（memo.json）与 `/api/push/*`（push_subs.json）两个路由整块搬到唯一实现
   * `src/server/api_ledgers.js` —— 一是这两条路当天实测有"读失败 ⇒ 当空 ⇒ 整份覆盖"的丢数据缺陷
   * （`memo.json` 损坏后一次保存把**别的账号**的配置全抹掉；`push_subs.json` 损坏后一次订阅请求把
   * **所有人**的订阅抹成 1 条），二是修法与判据没地方塞（本文件行数贴死长度棘轮）。 */
  if (p === "/api/sync" || p === "/api/push/key" || p === "/api/push/subscribe" || p === "/api/push/unsubscribe" || p === "/api/push/test" || p === "/api/alerts") {
    if (apiLedgers.handle(req, res, p)) return;
  }

  if (p === "/api/health" && req.method !== "GET") { res.writeHead(405, { "Content-Type": "application/json", "Allow": "GET" }); res.end('{"error":"method not allowed"}'); return; }
  if (p === "/api/side-history" && req.method !== "GET") { res.writeHead(405, { "Content-Type": "application/json", "Allow": "GET" }); res.end('{"error":"method not allowed"}'); return; }
  if (p === "/api/ulist" && req.method !== "GET") { res.writeHead(405, { "Content-Type": "application/json", "Allow": "GET" }); res.end('{"error":"method not allowed"}'); return; }
  if ((p === "/api/kline" || p === "/api/txmin" || p === "/api/px" || p === "/api/fflow" || p === "/api/sflow" || p === "/api/fx" || p === "/api/futures" || p === "/api/uskline" || p === "/api/alerts" || p === "/api/lhb" || p === "/api/lhb/seats") && req.method !== "GET") {
    res.writeHead(405, { "Content-Type": "application/json", "Allow": "GET" }); res.end('{"error":"method not allowed"}'); return;
  }
  /* /api/ai/* 的只读子路径 + /api/ai/news 的 POST 在下面各自处理（news 是唯一的写入口） */

  if (p === "/api/health") {
    /* 数据健康度（服务端视角）：快照新鲜度 / 抓取失败 / 降级 / 缓存与存档覆盖
     * 由 snapshot_health.js 统一判定，前端横幅与 test_dashboard.js --server 共用同一结论 */
    const out = { serverOk: true, now: new Date().toISOString(), tradeTime: null };
    try {
      const health = require("./src/core/snapshot_health.js");
      /* ★ 2026-10-01：**开市态**（唯一判定 = `src/shared/trading_days.js` 的 `sessionOf`，含法定节假日）。
       *   它给三处用：界面徽章的「休市（国庆节假期）· 10:05（10-08 开市）」、健康面的"休市中快照不刷新属正常"、
       *   以及下面的 `tradeTime`。以前这里只有"周一~五 + 钟点"，长假里天天说"交易中"。 */
      try { out.session = require("./src/shared/trading_days.js").sessionOf(new Date(), DATA); } catch (e) { out.session = null; }
      /* 交易时段判断：优先用 snapshot_core 的实现，缺失时按同一口径本地判断（周一~五 09:25~11:30 / 13:00~15:05） */
      const snapcore = require("./src/server/snapshot_core.js");
      const localTrade = () => {
        const d = new Date();
        if (d.getDay() === 0 || d.getDay() === 6) return false;
        const m = d.getHours() * 60 + d.getMinutes();
        return (m >= 9 * 60 + 25 && m <= 11 * 60 + 30) || (m >= 13 * 60 && m <= 15 * 60 + 5);
      };
      out.tradeTime = out.session ? out.session.open
        : (snapcore && typeof snapcore.isTradeTime === "function") ? snapcore.isTradeTime()
        : (snapcore && typeof snapcore.inTradingWindow === "function" ? snapcore.inTradingWindow(new Date()) : localTrade());
      /* 快照元数据（只取元信息，不回传 792 只明细） */
      /* ★ P3 lint（check_data_paths）抓出的**P4 漏网点**：这三处（含下面的 genOf）原来读 `ROOT`，
       *   而工程化 P4 之后 `market_latest.json` / `market_snapshot_error.json` / `snapshot_fail.txt`
       *   以及 daily_bars/character/events/index/sectors 全在 `data/` —— 于是数据健康面板在**一切正常**的
       *   部署上也会报"快照 null / 无失败清单"，而且不报错、只是显示为空。读取方必须走数据根。 */
      try {
        const j = JSON.parse(fs.readFileSync(path.join(DATA, "market_latest.json"), "utf8"));
        const tsMs = Date.parse(j.ts);
        out.snapshot = {
          ts: j.ts, count: j.count, source: j.source,
          /* ★ 2026-10-04 补上 `pool`：`snapshot_health.js` 的**「快照覆盖 count/pool」**判据（第 88 行）
           *   一直要这个键，而这里**从来没给过** ⇒ `num(s.pool)` 恒假 ⇒ **那条判据在真实部署里从未触发**
           *   （测试里总是显式喂 `pool`，所以两边都"绿"）。池规模由 `snapshot_core.fetchAll` 随产物一起写
           *   （与 `count` **同一次生成**，比值才有意义；池是否变旧由 ageSec 那条管）。
           *   旧产物没有这个键时退回 `count`（等于"不知道分母"⇒ 不误报覆盖不足）。 */
          pool: (typeof j.pool === "number" && j.pool > 0) ? j.pool : j.count,
          fallbackCount: j.fallbackCount || 0, mergedFromPrev: j.mergedFromPrev || 0,
          /* 资金流口径分布：{eastmoney, sina, none}。降级行的 mainFlow 来自新浪，
           * 与东财不可比 —— 前端据此给"主力净流入"列加注（资金流口径核查.md §二）。 */
          flowSources: (j.stocks && Object.keys(j.stocks).length) ? require("./src/server/snapshot_core.js").flowSourceCounts(j.stocks) : (j.flowSources || null),   /* ★ 2026-12-01：按当前文件重算（同一实现），新键 `suspended` 对老快照也生效 */
          ftFlow: j.ftFlow || null,   /* ★ 2026-11-27：FTShare 补缺的**结果与原因**（成功/失败/跳过都写），否则"资金流整列为空"只能靠猜 */
          /* ★ 上游限流止损（2026-09-27）：本轮东财连续连接层失败 ⇒ 提前退出并进冷却。
           *   写进 meta 是为了让界面能说清"为什么现在是降级数据、什么时候会再试"。 */
          blocked: j.blocked === true,
          blockedUntil: j.blockedUntil || null,
          ageSec: isNaN(tsMs) ? null : Math.max(0, Math.round((Date.now() - tsMs) / 1000))
        };
      } catch (e) { out.snapshot = null; }
      /* ★ 实时行情那条路的**当前**熔断状态（不是快照的历史值）：/api/ulist 用指数退避冷却，
       *   冷却期内直接走腾讯+新浪。★ `quotePrimary`=行情主源（`ashareapi`=付费，前端据此排优先级）。 */
      out.upstream = { quoteCooldownMs: ulistBackoff.remainingMs(), quoteFailAgoSec: ulistBackoff.sinceFailSec(), quotePrimary: require("./src/server/academic_quote.js").enabled() ? "academic-research" : (ULIST_PAID.enabled() ? "ashareapi" : "eastmoney"), minutePrimary: require("./src/server/academic_minute.js").enabled() ? "academic-research" : "tencent", pxPrimary: require("./src/server/academic_px.js").enabled() ? "academic-research" : "eastmoney", flowPrimary: require("./src/server/academic_flow.js").enabled() ? "academic-research" : "eastmoney/sina", klinePrimary: require("./src/server/academic_kline.js").enabled() ? "academic-research" : "eastmoney/tencent", env: require("./src/server/upstream_status.js").envOf(process.env) };
      /* 最近一次全失败记录 + 未归档失败清单 */
      try {
        const e1 = JSON.parse(fs.readFileSync(path.join(DATA, "market_snapshot_error.json"), "utf8"));
        out.lastError = { ts: e1.ts, error: e1.error, diag: e1.diag || null };
      } catch (e) { out.lastError = null; }
      try {
        const txt = fs.readFileSync(path.join(DATA, "snapshot_fail.txt"), "utf8").trim();
        out.failList = txt ? { at: fs.statSync(path.join(DATA, "snapshot_fail.txt")).mtime.toISOString(), count: txt.split("\n").filter(Boolean).length } : null;
      } catch (e) { out.failList = null; }
      /* 静态数据文件的生成时间与规模（从文件头 meta 里读，不加载整份文件） */
      const genOf = (file, re, extra) => {
        try {
          const head = fs.readFileSync(path.join(DATA, file), "utf8").slice(0, 600);
          const m = head.match(re);
          const r = { gen: m ? m[1] : null };
          if (extra) Object.assign(r, extra(head));
          return r;
        } catch (e) { return null; }
      };
      out.bars = genOf("daily_bars.js", /gen:\s*"([^"]+)"/, h => {
        const c = h.match(/codes:\s*(\d+)/); const n = h.match(/last:\s*"([^"]+)"/);
        return { codes: c ? +c[1] : null, last: n ? n[1] : null };
      });
      /* ★ 2026-10-04 修的第二个"契约对不上"：`character_data.js` 的文件头只写 **「于 <时间> 生成」**
       *   （全仓实测**没有**「补充」这个词 —— `grep -c 补充` 为 0）。原来那行写成
       *   `genOf(…/补充/) || genOf(…/生成/)`，可 `genOf` **总是返回对象**（没命中时 `{gen:null}`）
       *   ⇒ 真值 ⇒ `||` **永远短路** ⇒ 第二个正则**从不执行**，而第一个又永远不命中
       *   ⇒ `out.character.gen` **恒为 null**（健康面就永远说"股性数据陈旧/取不到生成时间"）。
       *   修法：按**有没有命中**兜底（看 `.gen`），而不是按对象真值。`补充` 那条留着 ——
       *   那是给"被 character.js 回写过的产物"预留的，写错的是兜底纪律，不是这条正则。 */
      const genOfEither = (file, re1, re2) => {
        const a = genOf(file, re1);
        return (a && a.gen) ? a : (genOf(file, re2) || a);
      };
      out.character = genOfEither("character_data.js", /于\s*([0-9T:\-\.+Z ]+?)\s*补充/, /于\s*([0-9T:\-\.+Z ]+?)\s*生成/);
      out.events = genOf("events_data.js", /于\s*([0-9T:\-\.+Z ]+?)\s*生成/);
      /* 指数基准（picks 的 vsIndex/theme 直接读它）与板块资金流：同样只从文件头读元信息 */
      out.index = genOf("index_bars.js", /于\s*([0-9T:\-\.+Z ]+?)\s*生成/, h => {
        const n = h.match(/last["']?\s*[:=]\s*["']?(\d{4}-\d{2}-\d{2})/);
        return { last: n ? n[1] : null };
      });
      out.sectors = genOf("sectors_data.js", /于\s*([0-9T:\-\.+Z ]+?)\s*生成/);
      /* ★ 板块本次没抓到会标 boardsStale/boardsFrom；两融官方复核结论 marginVerify —— 都在文件尾的 SECTORS_META 里 */
      try {
        const t = fs.readFileSync(path.join(DATA, "sectors_data.js"), "utf8").slice(-1600);
        if (out.sectors) {
          out.sectors.boardsStale = /"boardsStale":true/.test(t); out.sectors.boardsFrom = (t.match(/"boardsFrom":"([^"]*)"/) || [])[1] || null;
          out.sectors.boardsSrc = (t.match(/"boardsSrc":"([^"]*)"/) || [])[1] || null;   /* ★ 数据来源：eastmoney / ftshare（东财同口径代理）/ tencent（降级源） */
          out.sectors.boardsDate = (t.match(/"boardsDate":"([^"]*)"/) || [])[1] || null;   /* ★ FTShare 降级时的数据日（前端横幅要用） */
          out.sectors.marginVerify = /"marginVerify":true/.test(t) ? true : (/"marginVerify":false/.test(t) ? false : null);
        }
      } catch (e) { }
      /* 明日作战单（night_data.js）：读 meta.date（它基于哪个交易日收盘生成，落后 = 还在用上一交易日出计划）。
       * meta 在文件头注释之后约 475 字节处，slice 要够长。 */
      out.night = (() => {
        try {
          const h = fs.readFileSync(path.join(DATA, "night_data.js"), "utf8").slice(0, 800);
          const m = h.match(/"date":"(\d{4}-\d{2}-\d{2})"/);
          return m ? { date: m[1] } : null;
        } catch (e) { return null; }
      })();
      /* 选股连榜 / 左侧清单的数据日（★ N311）：界面上的徽章全部来自这两份产物，此前 /api/health 不报它们
       * ⇒「这枚徽章是哪天的」在页面上无法核对。读取口径与判定文案的唯一实现在 src/core/badge_clock.js。 */
      try { Object.assign(out, require("./src/core/badge_clock.js").read(DATA)); } catch (e) { }
      /* ★ N315：链**最近一次跑了什么**（`chain_last_run.json`，★ N269 的产物）—— 只取徽章那两步的状态，
       *   给 `badge_clock` 的落后文案补上**成因**（"链没跑" / "error" / "skipped" 是三种完全不同的下一步）。
       *   整份文件很小（≈2KB）⇒ 直接 parse；`--only=…` 的局部跑里没有这两步 ⇒ 那里如实为 null（不猜）。 */
      out.chain = (() => {
        try {
          const j = JSON.parse(fs.readFileSync(path.join(DATA, "chain_last_run.json"), "utf8"));
          const st = {};
          (j.results || []).forEach(r => { if (r && r.key) st[r.key] = { status: r.status || "", detail: r.detail || "" }; });
          return { at: j.at || null, label: j.label || "", counts: j.counts || null, steps: { picks: st.picks || null, leftside: st.leftside || null } };
        } catch (e) { return null; }
      })();
      /* 历史存档覆盖（只看最近 30 天，只回传统计不返回明细） */
      try {
        const hdir = path.join(DATA, "history");
        const files = fs.readdirSync(hdir).filter(f => /^\d{8}\.json$/.test(f)).sort().slice(-30);
        out.history = files.map(f => {
          try {
            const j = JSON.parse(fs.readFileSync(path.join(hdir, f), "utf8"));
            const cov = j.coverage || {};
            const count = j.count || Object.keys(j.stocks || {}).length;
            /* ★ 2026-10-09 真缺陷：池子**只能是当天自己的**。原写法在缺 `coverage` 时退回**今天的快照数**，
             *   而池子逐日增长（09-16/17/18 是 792、09-30 是 929、10-09 已 975）⇒ 792 < 975×0.95 被
             *   `snapshot_health` ⑥ 判成"覆盖不足"，健康面长期挂 `3/19 个交易日覆盖不足`（那三天当天都是 792/792
             *   = 100% 全覆盖）。实测每个存档都自带 `coverage.pool` ⇒ 用它；没有就用自己行数（= 当时抓到的全部）。 */
            const pool = cov.pool || count;
            /* ★ 2026-10-06：`nonTrade` 必须一起透传 —— 档案自己用它说明"这是周末/节假日快照，不是数据缺口"。
             *   不透传 ⇒ 健康面只能把所有 `partial` 都算成"覆盖不足"（实测 14 天里 11 天是这一类）。 */
            return { date: f.replace(/\.json$/, ""), count: count, pool: pool, nonTrade: j.nonTrade === true,
              partial: j.partial === true || !!(j._backfill && j._backfill.stillMissing) };
          } catch (e) { return { date: f.replace(/\.json$/, ""), count: 0, pool: 0, partial: true }; }
        });
      } catch (e) { out.history = null; }
      /* ★ 2026-10-06：盘中口径标记的新鲜度预算（间距由 intraday_schedule 唯一实现算，这里不重抄钟点表）。 */
      try { const IM = require("./src/server/intraday_marks.js"), SCHED = require("./src/server/intraday_schedule.js"), m = IM.read(DATA), g = (m && !m.missing && m.gen) ? Date.parse(m.gen) : null; out.intraday = { staleMin: g ? Math.round((Date.now() - g) / 60000) : null, phase: (m && m.phase) || null, maxGap: SCHED.SESSION_GAP + SCHED.WINDOW }; } catch (e) { out.intraday = null; }
      const verdict = health.assess(out, new Date().toISOString());
      out.level = verdict.level; out.headline = verdict.headline; out.items = verdict.items;
      /* ★ N311：把「两份产物的数据日落后」并进总结论（判级与 headline 形状与 assess 尾部同款；
       * 判据/文案的唯一实现在 badge_clock.js，那里也写着"为什么这两份不需要钟点守卫"） */
      /* ★ N346：侧别信号推送的体检（"该推的，推出去了没有"）—— 状态由服务端读（有钟、有盘），
       * 判据与文案的唯一实现在 `badge_clock.pushItems()`（纯函数，可被测试直接喂）。 */
      try { out.sidePush = require("./src/core/badge_clock.js").pushState(DATA, new Date()); } catch (e) { }
      /* ★ N362：资金流「搬移口径」的体检（`carriedFlow` 此前**没人读** ⇒ 连续资金流全市场为空而页面上
       * 一个字都不说）。与上面同款：状态由服务端读，判据/文案的唯一实现在 `badge_clock.flowItems()`。 */
      try { out.flowState = require("./src/core/badge_clock.js").flowState(DATA); } catch (e) { }
      try { require("./src/core/badge_clock.js").applyTo(out); } catch (e) { }
      /* ★ 2026-10-11：上游数据源健康度巡检（U1–U5）。与 badge_clock.applyTo 同款并入机制。
       * 判据/文案的唯一实现在 `src/server/upstream_patrol.js`；测试在 `test/test_upstream_patrol.js`。 */
      try { require("./src/server/upstream_patrol.js").applyTo(out); } catch (e) { }
      /* ★ 2026-12-01：数据源凭据/付费额度（唯一实现 upstream_status.js）—— 只看得到"文件里的数"而看不到
       *   "进程里有没有 key"，正是 11-30 那份快照写着「未配置 FTSHARE_API_KEY」却同日有 1409 次付费调用的成因。 */
      try { require("./src/server/upstream_status.js").applyTo(out, { dir: DATA }); } catch (e) { }
    } catch (e) {
      out.level = "warn"; out.headline = "健康判定模块缺失：" + e.message; out.items = [{ level: "warn", text: out.headline }];
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(out));
    return;
  }

  /* ---------- /api/side-history：三条侧别通道的「近 N 日留痕」（★ N342） ----------
   * 为什么走 API 而不是静态数据文件：它是**动态小产物**（≈10KB，随收盘链每天重写）。
   * 走 API 就不必在 `STATIC_ALLOW` / `sw.js` 的 DATA_FILES / `pack_deploy` 三处登记，
   * 也不必因为壳文件没变而升 CACHE 版本 —— 少一个"改了却不生效"的静默缺口。
   * 产品与口径都在 `src/core/side_recent.js`（唯一实现）；这里只读、只转发。
   * ⚠ 文件**还没生成**（新部署 / 收盘链还没跑过）时 `days: []` + `gen: null` —— 那是"还没有留痕"，
   *   不是错误：界面按空态显示，不报错也不假装有数据。 */
  if (p === "/api/side-history") {
    const SR = require("./src/core/side_recent.js");
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(Object.assign({ ok: true }, SR.read(DATA))));
    return;
  }

  /* ---------- /api/intraday-marks：交易日午间口径（11:30–13:00）的四块标记（★ 2026-10-05） ----------
   * 用户点名：「新增交易日盘中 11:30–13:00 的时间段，进行短线、中线、左侧交易、右侧交易方案的标记更新」。
   * 与 /api/side-history 同一条路：**动态小产物走 API**，不必在 STATIC_ALLOW / sw.js DATA_FILES /
   * pack_deploy 三处登记，也不必因为壳文件没变而升 CACHE。产品与口径都在
   * `src/server/intraday_marks.js`（唯一实现：短线/中线走 `picks_core.runToday`，左侧/右侧走
   * `leftside_core.compute`）；这里只读、只转发。
   * ⚠ 还没生成（新部署 / 当天还没到 11:30 / 休市 / 收盘链已覆盖）时是 `{missing:true, why}` ——
   *   那是「还没有」，不是错误：界面按空态显示，收盘链跑完后自动回到「收 X 口径」。 */
  if (p === "/api/intraday-marks" || p === "/api/auction-marks") {   /* ★ 2026-11-17 竞价轨迹（候选级）同走这条路：动态小产物走 API */
    const IM = p === "/api/auction-marks" ? require("./src/server/auction_marks.js") : require("./src/server/intraday_marks.js");
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(Object.assign({ ok: true }, IM.read(DATA))));
    return;
  }
  /* ---------- /api/h1h2-alerts：H1/H2 购买提示（★ 2026-11-18）----------
   * 动态小产物走 API，同 intraday-marks 模式。数据由 h1h2_scan.js 定时生成。 */
  if (p === "/api/h1h2-alerts") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    try { const d = JSON.parse(require("fs").readFileSync(require("path").join(DATA, "h1h2_alerts.json"), "utf8")); res.end(JSON.stringify(Object.assign({ ok: true }, d))); }
    catch (e) { res.end(JSON.stringify({ ok: false, missing: true, why: e.message })); }
    return;
  }
  /* ---------- /api/snapshot：全库行情（今日信号数据源）—— 只转发 market_latest.json 的四列，
   * 不重算信号；浏览器原来只按 visibleStocks() 取报价 ⇒ volBreak/qMom/lsTurn 实际只判当前链。 */
  if (p === "/api/snapshot") { require("./src/server/snapshot_api.js").handle(req, res, DATA); return; }
  if (p === "/api/lhb" || p === "/api/lhb/seats") { const LA = require("./src/server/lhb_api.js"); return p === "/api/lhb/seats" ? LA.handleSeats(req, res) : LA.handle(req, res); }
  if (p === "/api/us") { require("./src/server/us_api.js").handle(req, res); return; }     /* 隔夜美股独立页 */
  /* ---------- /api/ai/*：给 AI 助手的只读数据与公式（实现全在 ai_api.js，单一真相源） ----------
   * 为什么单独做一层：看板的记分卡口径原先只在代码里，AI 只能看到结果；这一层把**公式**与
   * **逐股打分拆解**变成 JSON，并给消息面留一个**并列层**（不进记分卡）。
   * 鉴权与其它 /api 一致：登录后带 Cookie；单机自用可 AUTH_OFF=1。
   * 离线（AI 直接读文件、不起服务）用 `node ai_export.js` 生成的 ai_bundle.json。 */
  if (p === "/api/ai" || p.indexOf("/api/ai/") === 0) {
    let AI = null;
    try { AI = require("./src/server/ai_api.js"); } catch (e) {
      res.writeHead(501, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "ai_api.js 缺失：" + e.message }));
      return;
    }
    const sub = p === "/api/ai" ? "" : p.slice("/api/ai/".length);
    const me = auth.currentUser(req) || { name: "admin" };
    /* 写入消息面（唯一允许的写操作；只写 ai_news.json，不碰记分卡与榜单） */
    if (sub === "news" && req.method === "POST") {
      readJsonBody(req, res, j => {
        if (!j) return;
        const items = Array.isArray(j) ? j : j.items;
        if (!Array.isArray(items)) { res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"body 需要 {\"items\":[...]}"}'); return; }
        if (items.length > 200) { res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"单次最多 200 条"}'); return; }
        const r = AI.addNews(DATA, items, { by: me.name });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(r));
      }, { allowArray: true });                          // AI 消息面同样接受裸数组（`[{...}]` 或 `{items:[...]}`）
      return;
    }
    if (req.method !== "GET") {
      res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", "Allow": "GET, POST" });
      res.end('{"error":"method not allowed"}');
      return;
    }
    /* 看板「消息面」面板：轻量只读。★ 2026-10-11 起支持查询/分页（?kind=&sentiment=&impact=&code=&q=&dateFrom=&dateTo=&page=&pageSize=） */
    if (sub === "news-board") {
      let NA = null, NBQ = null;
      try { NA = require("./src/fetch/news_archive.js"); NBQ = require("./src/fetch/news_board_query.js"); } catch (e) { NA = null; }
      if (!NA || !NBQ) { res.writeHead(501, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"news_archive.js 缺失"}'); return; }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(NA.boardPayload(DATA, NBQ.parseQuery(u.searchParams))));
      return;
    }
    /* ★ N376：看板「消息面自动抓取」面板：同样轻量只读（只读 news_feed.json 台账，不抓网络、不装上下文）。
     * 它回答的是「自动抓到的快讯里，哪些点到了我的池子」以及「为什么今天没点到」——
     * 两者都要看得见，否则用户只能看到"没有"，分不清"真没有"与"抓取坏了"。 */
    if (sub === "news-feed") {
      let NF = null;
      try { NF = require("./src/fetch/news_feed.js"); } catch (e) { NF = null; }
      if (!NF) { res.writeHead(501, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"news_feed.js 缺失"}'); return; }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(NF.feedPayload(DATA)));
      return;
    }
    const send = obj => {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    try {
      const q = u.searchParams;
      const aiOpts = { fresh: q.get("fresh") === "1" };
      if (q.get("live") === "1") aiOpts.live = true;
      else if (q.get("live") === "0") aiOpts.live = false;
      const ctx = AI.ctxFor(DATA, aiOpts);
      if (q.get("date")) {
        const dd = AI.resolveDay(ctx, q.get("date"));
        if (dd.error) { res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(dd)); return; }
        aiOpts.dayIdx = dd.dayIdx; aiOpts.ctx = ctx;
      }
      aiOpts.ctx = ctx;
      /* ★ N193：这一整段的载荷都要**数据根**（`picks_data.js` / `cyq_data.js` / `ai_news.json` / `market_latest.json`
       *   全在 `data/`）—— 原来传的是 `ROOT`（项目根）⇒ 文件永远找不到、**静默降级**成"现算/空消息面"，
       *   而同一批路由的写入口（`AI.addNews(DATA, …)`）用的是 `DATA` ⇒ 写进去的消息面自己读不回来。
       *   判据：`test_ai.js` 的 ★N193 静态守卫（`server.js` 里不许再把**项目根**传给 `*Payload`，见那条断言的正则）。 */
      if (sub === "" || sub === "index") send(AI.indexPayload(DATA, aiOpts));
      else if (sub === "formula") send(AI.formulaPayload());
      else if (sub === "picks") send(AI.picksPayload(DATA, Object.assign({}, aiOpts, {
        track: q.get("track") || "short",
        top: Math.max(1, Math.min(100, parseInt(q.get("top") || "10", 10) || 10))
      })));
      else if (sub === "stock") {
        const code = (q.get("code") || "").trim();
        if (!/^\d{6}$/.test(code)) { res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"需要一个 6 位代码：?code=600519"}'); return; }
        const r = AI.stockPayload(DATA, code, aiOpts);
        if (r && r.error) { res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(r)); return; }
        send(r);
      } else if (sub === "factors") send(AI.factorsPayload(DATA, aiOpts));
      else if (sub === "bulk") send(AI.bulkPayload(DATA, Object.assign({}, aiOpts, { chain: q.get("chain") || null })));
      else if (sub === "signals") send(AI.signalsPayload(DATA, Object.assign({}, aiOpts, { pureLsPool: q.get("pureLsPool") === "1" })));
      else if (sub === "news") send(AI.newsPayload(DATA));
      else if (sub === "bundle") send(AI.bundlePayload(DATA, Object.assign({}, aiOpts, { noBulk: q.get("noBulk") === "1" })));
      else {
        res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "未知的 /api/ai 子路径：" + sub, see: "/api/ai" }));
      }
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "生成失败：" + e.message }));
    }
    return;
  }

  if (p === "/api/ulist") {
    const secids = u.searchParams.get("secids") || "";
    if (!/^[0-9A-Za-z.,]+$/.test(secids) || !secids) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad secids"}'); return; }
    // 含字母 = 全球市场 secid（如 100.KRX000660 韩股、105.AAPL 美股）：腾讯/新浪降级仅适用于 A 股
    const isGlobal = /[A-Za-z]/.test(secids);
    const forceFallback = u.searchParams.get("fallback") === "1";
    /* ★ P2（2026-10-08）：付费行情**主源**（默认关）。付费 `/v1/quote` 可批量、不受东财限流影响；
     *   失败就落到原来的东财/腾讯链路 ⇒ **不放大故障**。带 TTL 缓存（默认 5 分钟，用户拍板）。 */
    if (!isGlobal && !forceFallback && require("./src/server/academic_quote.js").tryServe(res, secids, () => ulistFallback(res, secids))) { return; } else if (!isGlobal && !forceFallback && ULIST_PAID.enabled()) { ulistPaid(res, secids, u.searchParams.get("ttl")); return; }
    if (!isGlobal && (forceFallback || ulistCooling())) { ulistFallback(res, secids); return; }
    const fields = ULIST_EM_FIELDS;   /* 唯一一份，见文件上部常量 */
    proxyEastmoney(res, "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=" + encodeURIComponent(secids) + "&fields=" + fields, 5,
      isGlobal ? null : () => { ulistBackoff.fail(); ulistFallback(res, secids); },
      isGlobal ? null : () => { ulistBackoff.ok(); });
    return;
  }
  if (p === "/api/txmin") {
    const code = u.searchParams.get("code") || "";
    if (!/^\d{6}$/.test(code)) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad code"}'); return; }
    require("./src/server/academic_minute.js").tryServe(res, code, () => proxyTencent(res, "https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=" + mktOf(code) + code));
    return;
  }
  if (p === "/api/sflow") {
    const code = u.searchParams.get("code") || "";
    if (!/^\d{6}$/.test(code)) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad code"}'); return; }
    require("./src/server/academic_flow.js").trySflow(res, code, () => serveSflow(res, code));
    return;
  }
  if (p === "/api/fx") {
    serveFx(res, u.searchParams.get("fresh") === "1");
    return;
  }
  if (p === "/api/futures") {
    serveFutures(res, u.searchParams.get("fresh") === "1", u.searchParams.get("codes"));
    return;
  }
  if (p === "/api/uskline") {
    const symbols = u.searchParams.get("symbols") || "";
    if (!/^[A-Za-z0-9.,]+$/.test(symbols) || !symbols) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad symbols"}'); return; }
    const __uskList = symbols.split(",").filter(Boolean); if (require("./src/server/academic_uskline.js").tryServe(res, __uskList, () => serveUSKlines(res, __uskList, u.searchParams.get("fresh") === "1"))) return;   /* R68：ACADEMIC_USKLINE_PRIMARY=1 时先走 academic 8787 usKline；未启用 / 不支持的代码 / 失败 → 原链路 */
    return;
  }
  if (p === "/api/px") {
    const secid = u.searchParams.get("secid") || "";
    const klt = u.searchParams.get("klt") || "1";
    const beg = u.searchParams.get("beg") || "";
    const end = u.searchParams.get("end") || "";
    if (!/^[01]\.[0-9]{6}$/.test(secid) || !/^\d{8}$/.test(beg) || !/^\d{8}$/.test(end)) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad params"}'); return; }
    require("./src/server/academic_px.js").tryServe(res, secid, klt, () => servePx(res, secid, klt, beg, end));
    return;
  }
  if (p === "/api/kline") {
    const secids = (u.searchParams.get("secids") || "").split(",").filter(x => /^[0-9A-Za-z]+\.[0-9]{6}$/.test(x));
    /* 严格校验 + 数量上限：畸形 secid 曾让 fetchKlineTencent 里 code.startsWith 抛错打挂进程；
     * 上千个 secid 会发起上千个上游请求（每轮最多 10 次重试）→ 一个请求能耗掉几小时配额 */
    if (!secids.length) { res.writeHead(400, { "Content-Type": "application/json" }); res.end('{"error":"bad secids"}'); return; }
    if (secids.length > 300) { res.writeHead(413, { "Content-Type": "application/json" }); res.end('{"error":"too many secids","max":300}'); return; }
    require("./src/server/academic_kline.js").tryServe(res, secids, () => serveKlines(res, secids, u.searchParams.get("src") === "tx"));
    return;
  }
  if (p === "/api/fflow") {
    const secid = u.searchParams.get("secid") || "";
    const klt = u.searchParams.get("klt") || "1";
    const lmt = u.searchParams.get("lmt") || "0";
    if (!/^[01]\.[0-9]{6}$/.test(secid) || !/^\d{1,3}$/.test(klt) || !/^\d{1,6}$/.test(lmt)) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad params"}'); return; }
    // 分钟级(klt=1)走 push2，日级(klt=101)走 push2his（数据源不同，用错主机拿不到数据）
    const host = "https://" + (klt === "101" ? EM.EM_FFLOW_HOSTS[0] : EM.EM_FFLOW_HOSTS[1]) + EM.FFLOW_KLINE_PATH;   /* ★ C3 */
    require("./src/server/academic_flow.js").tryFflow(res, secid, klt, () => proxyEastmoney(res, host + "?" + EM.fflowKlineQs(secid, { lmt: lmt, klt: klt, fields2: "f51,f52,f53,f54,f55,f56,f57" }), 5));
    return;
  }

  // 静态文件（仅暴露浏览器必需的资源 —— 白名单，避免 users.json/positions.json/server.js 等被下载）
  /* /icons/ 属于公开前缀，因此 `GET /icons/%` 会走到这里；decodeURIComponent 对畸形百分号抛 URIError
   * → 进程退出（实测复现）。解不开就回 400。 */
  let fp;
  try { fp = decodeURIComponent(p); }
  catch (e) { res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }); res.end("400 bad request"); return; }
  if (fp === "/") fp = "/storage_dashboard.html";
  if (fp === "/m" || fp === "/m/") fp = "/mobile.html";   // 移动端看板
  if (fp === "/lhb" || fp === "/lhb/") fp = "/lhb.html"; else if (fp === "/limitup" || fp === "/limitup/") fp = "/limitup.html"; else if (fp === "/us" || fp === "/us/") fp = "/us.html"; else if (fp === "/news" || fp === "/news/") fp = "/news.html"; else if (fp === "/picks" || fp === "/picks/") fp = "/picks.html"; else if (fp === "/auction" || fp === "/auction/") fp = "/auction.html";   // 龙虎榜 / 涨停板 / 隔夜美股 / 消息面 / 选股连榜 / 竞价选股
  const rel = path.normalize(fp).replace(/^[\\/]+/, "").replace(/\\/g, "/");
  const allowed = STATIC_ALLOW.has(rel) || rel.indexOf("icons/") === 0;
  if (!allowed) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found: " + fp);
    return;
  }
  const file = SP.resolveStatic(rel);
  if (file && !file.startsWith(ROOT) && !file.startsWith(DATA)) { res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }); res.end("403"); return; }   /* ★ 2026-10-07（第十五轮）：**两个根都要放行** —— 原先只认 `ROOT`，而 `DSH_DATA_DIR` 完全可以把数据根放到仓外（临时根、独立挂载、Docker 卷都常见）⇒ 那些布置下**所有数据文件一律 403**（而且 403 不带 Content-Type ⇒ 浏览器对 `<script src="fin_data.js">` 报「MIME type ('') is not executable」拒执行 ⇒ `FIN`/`H1`/… 全 undefined ⇒ 看板初始化走不完）。实测：临时数据根起真 server.js ⇒ `GET /fin_data.js` = **403**（3 字节）而真服务 = 200。越界仍然拦（两个根之外的路径照旧 403）。 */
  if (!file) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found: " + fp);
    return;
  }
  fs.stat(file, (serr, st) => {
    if (serr || !st.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 Not Found: " + fp);
      return;
    }
    /* ETag：内容变了才换。浏览器/Service Worker 重验证时命中 304 → 1.3MB 首屏不再重复传输
     * （实测首屏 1342KB，其中 daily_bars 406KB / html 245KB / fin 195KB，压缩后仅 336~422KB） */
    const etag = '"' + st.size.toString(16) + "-" + Math.floor(st.mtimeMs).toString(16) + '"';
    const mime = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";   /* ★ 2026-10-07（第十四轮）：**304 也必须带 Content-Type** —— 实测真服务（只读探针）：带 `If-None-Match` 的 304 里只有 ETag/Cache-Control ⇒ Chrome 拿它的头**覆盖缓存条目的元数据** ⇒ 随后报「Refused to execute script … MIME type ('') is not executable」**拒执行脚本**：热缓存下重载页面 ⇒ 数据脚本被挡 ⇒ `FIN`/`H1`/… 全 undefined ⇒ 看板初始化走不完（按钮点不动）。RFC 7232 §4.1：304 应当带与 200 相同的头。 */
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, { "Content-Type": mime, "ETag": etag, "Cache-Control": "no-cache" });
      res.end();
      return;
    }
    const baseHeaders = { "Content-Type": mime, "Cache-Control": "no-cache", "ETag": etag, "Vary": "Accept-Encoding" };
    const compressible = /^(text\/|application\/(javascript|json|manifest\+json|xml))/.test(mime);
    if (!compressible) {   // 图标等二进制：不压缩，但仍带 ETag
      res.writeHead(200, baseHeaders);
      fs.createReadStream(file).pipe(res);
      return;
    }
    const enc = pickEncoding(req.headers["accept-encoding"]);
    const hit = enc ? gzCacheGet(file, st.size, st.mtimeMs, enc) : null;
    if (hit) {
      res.writeHead(200, Object.assign({ "Content-Encoding": enc, "Content-Length": hit.length }, baseHeaders));
      res.end(hit);
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("404 Not Found: " + fp); return; }
      if (!enc) { res.writeHead(200, baseHeaders); res.end(data); return; }
      zlib[enc === "br" ? "brotliCompress" : "gzip"](data, enc === "br" ? BROTLI_OPT : GZIP_OPT, (e2, out) => {
        if (e2) { res.writeHead(200, baseHeaders); res.end(data); return; }   // 压缩失败就发原文件，不影响可用性
        gzCachePut(file, st.size, st.mtimeMs, enc, out);
        res.writeHead(200, Object.assign({ "Content-Encoding": enc, "Content-Length": out.length }, baseHeaders));
        res.end(out);
      });
    });
  });
}

server.listen(PORT, HOST, () => {
  console.log("storage dashboard server: http://127.0.0.1:" + PORT + "/storage_dashboard.html");
  try { fs.writeFileSync(path.join(DATA, "server_started.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), cwd: process.cwd(), port: PORT }, null, 1)); } catch (e) { }   /* ★ N199：启动记录 ⇒ 环路能发现「跑着的服务是旧代码」（动机见 N198） */
  /* ★ 堆上限自检（2026-09-25 补，同日随 panel LRU 下调门槛）。
   * 为什么要在启动时喊一声：收盘链的 `picks` 一步是**同进程同步**调用 `picksCore.refresh()`，
   * 它内含 buildPack/panelDays。2026-09-25 之前峰值 3.6–4.1GB（面板缓存无上限，十来份面板同时驻留），
   * 默认堆（约 4.3GB）在股票池扩到 929 只后已经不够 —— 而且 V8 的 OOM 是 `FATAL ERROR`，
   * **catch 不住、整个看板会一起挂**，不是"选股那一步失败"这么轻。
   * 现在面板缓存是 Map + LRU 上限（`CFG.PANEL_CACHE_MAX`，默认 2 份），实测峰值降到 **约 2.5–2.9GB**
   * （`picks_core.js --export` / `--reexport` 在 3072MB 堆下跑通）；`picks_core` 里还有一组
   * **主动回收点**（`gcPoint`，只在带 `--expose-gc` 时生效），带上它峰值降到 **约 1.8GB**
   * —— 所以启动命令推荐 `--expose-gc --max-old-space-size=4096`。
   * 这里只报告，不擅自改运行参数（改堆上限只能在进程启动前，运行期设不了）。 */
  try {
    const v8 = require("v8");
    const mb = Math.round(v8.getHeapStatistics().heap_size_limit / 1048576);
    const NEED = 3072;
    if (mb < NEED) {
      console.log("[server] ⚠ 堆上限 " + mb + "MB < 建议 " + NEED + "MB：" +
        "收盘链的 picks 一步（同进程 picksCore.refresh）实测峰值约 2.5–2.9GB，再小的堆下会 OOM 且**整个进程退出**。" +
        "请用 `node --expose-gc --max-old-space-size=4096 server.js " + PORT + "` 启动" +
        "（setup.sh 生成的 systemd 单元已带该参数；--expose-gc 能让 picks 主动回收，峰值再降到约 1.8GB）。");
    } else if (typeof global.gc !== "function") {
      console.log("[server] 堆上限 " + mb + "MB（≥" + NEED + "MB，收盘链内存充足）" +
        "；建议加 `--expose-gc`：picks 会在安全点主动回收，峰值约 2.5GB → 约 1.8GB");
    } else {
      console.log("[server] 堆上限 " + mb + "MB（≥" + NEED + "MB）、已开 --expose-gc（收盘链内存充足）");
    }
  } catch (e) { /* 自检失败不影响服务 */ }
});

/* ★ 启动装配（8 条独立计时器 + 收盘链接线）已整块搬到 src/server/boot_timers.js（★ 2026-10-02 纯搬家，
 *   见该文件抬头与 docs/roadmap.md §580）：本文件贴死长度棘轮（1478 = 基线 + 容差），摘除后留出继续改的余量。 */
require("./src/server/boot_timers.js");
