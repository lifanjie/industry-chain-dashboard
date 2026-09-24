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
const PORT = parseInt(process.argv[2] || process.env.PORT || "8008", 10);
const HOST = process.env.HOST || "0.0.0.0";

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

function proxyEastmoney(res, targetUrl, retries, onFail) {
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
      res.writeHead(r.statusCode || 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store"
      });
      r.pipe(res);
    });
    req.on("timeout", () => { req.destroy(new Error("upstream timeout")); });
    req.on("error", e => {
      if (left > 0) { setTimeout(() => tryOnce(left - 1), 400); return; }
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
let lastUlistFail = 0;          // push2 ulist 失败熔断时间戳

/* 市场前缀：北证（920xxx/8xxxxx/4xxxxx）必须用 bj。
 * 原先只判 startsWith("6")→sh、其余→sz，北证会被当成**深市**去请求 ⇒ 实时行情/资金流静默取不到。
 * 实测：腾讯 bj920961 日K 640 根、qt.gtimg.cn bj920961 有报价、新浪 MoneyFlow bj920961 有返回。 */
const mktOf = c => String(c).startsWith("6") ? "sh" : /^([48]\d{5}|920)/.test(String(c)) ? "bj" : "sz";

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
 * ★ flowSrc 必须逐行标出来：这条路径的 f62/f184 来自**新浪** MoneyFlow，
 *   而 /api/ulist 对前端而言整体仍是 "eastmoney"（因为请求成功了）——
 *   于是页面会把新浪口径当成东财口径显示与比较。两者尺度不同
 *   （|mainPct| 中位 8.34 vs 5.23，约 1.6 倍），同一列不可比。
 *   详见 资金流口径核查.md §二。 */
function makeDiffEntry(code, f, f62, f184, f66) {
  if (!f) return { f12: code };
  return {
    f2: parseFloat(f[3]) || null, f3: parseFloat(f[32]) || null, f4: parseFloat(f[31]) || null,
    f5: parseFloat(f[36]) || null, f6: (parseFloat(f[37]) || 0) * 10000 || null,
    f8: parseFloat(f[38]) || null, f9: parseFloat(f[39]) || null,
    f12: code, f15: parseFloat(f[33]) || null, f16: parseFloat(f[34]) || null,
    f17: parseFloat(f[5]) || null, f18: parseFloat(f[4]) || null,
    f20: (parseFloat(f[45]) || 0) * 1e8 || null, f21: (parseFloat(f[44]) || 0) * 1e8 || null,
    f62: f62, f184: f184, f66: f66,
    flowSrc: f62 != null ? "sina" : null
  };
}
function ulistFallback(res, secids) {
  /* secids 里可能没有点号（`secids=123456&fallback=1` 能通过字符集校验），
   * 那样 split(".")[1] 是 undefined，紧接着 c.startsWith 抛错打挂进程（实测复现）。逐个校验。 */
  const codes = secids.split(",").filter(Boolean).map(s => s.split(".")[1]).filter(c => /^\d{6}$/.test(c || ""));
  const n = codes.length;
  if (!n) { res.writeHead(400, { "Content-Type": "application/json" }); res.end('{"error":"bad secids"}'); return; }
  const tq = "http://qt.gtimg.cn/q=" + codes.map(c => mktOf(c) + c).join(",");
  fetchUrl(tq).then(ten => {
    if (ten.status !== 200) throw new Error("tencent quote fail " + ten.status);
    const qmap = {};
    const re = /v_([a-z]{2}\d{6})="([^"]*)"/g;
    let m;
    const txt = ten.buf.toString("latin1");
    while ((m = re.exec(txt))) qmap[m[1].slice(2)] = m[2].split("~");
    const diff = new Array(n);
    let i = 0, completed = 0, finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ rc: 0, data: { total: n, diff: diff.filter(Boolean) } }));
    };
    const worker = () => {
      if (i >= n) return;
      const idx = i++, code = codes[idx];
      fetchUrl("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_zjlrqs?daima=" + mktOf(code) + code + "&num=1")
        .then(r => {
          let f62 = null, f184 = null, f66 = null;
          if (r.status === 200) {
            try {
              const a = JSON.parse(r.buf.toString("utf8"));
              if (Array.isArray(a) && a[0]) {
                f62 = parseFloat(a[0].netamount) || null;
                f184 = a[0].ratioamount != null ? parseFloat(a[0].ratioamount) * 100 : null;
                f66 = parseFloat(a[0].r0_net) || null;
              }
            } catch (e) { /* 单只失败忽略 */ }
          }
          diff[idx] = makeDiffEntry(code, qmap[code], f62, f184, f66);
        })
        .catch(() => { diff[idx] = makeDiffEntry(code, qmap[code], null, null, null); })
        .finally(() => { completed++; if (completed >= n) finish(); else worker(); });
    };
    for (let w = 0; w < Math.min(4, n); w++) worker();
  }).catch(e => {
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "ulist fallback fail: " + e.message }));
  });
}

/* ---------- /api/sflow：新浪日级资金流代理（东财 fflow 限流时的兜底，无CORS需服务端） ---------- */
const sflowCache = {};
const SFLOW_TTL = 300000;

function serveSflow(res, code) {
  const now = Date.now();
  const hit = sflowCache[code];
  if (hit && now - hit.ts < SFLOW_TTL) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ list: hit.list, src: "sina" }));
    return;
  }
  const pref = mktOf(code);
  fetchUrl("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_zjlrqs?daima=" + pref + code)
    .then(r => {
      if (r.status !== 200) throw new Error("sina flow " + r.status);
      const a = JSON.parse(r.buf.toString("utf8"));
      if (!Array.isArray(a) || !a.length) throw new Error("sina flow empty");
      const list = a.map(o => ({ t: o.opendate, main: parseFloat(o.netamount) || null, super: parseFloat(o.r0_net) || null }));
      sflowCache[code] = { ts: Date.now(), list };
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

function serveFx(res, fresh) {
  const now = Date.now();
  const send = (data, code) => {
    res.writeHead(code || 200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  };
  if (!fresh && fxCache.data && now - fxCache.ts < 300000) { send(fxCache.data); return; }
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
const FuturesCore = require("./futures_core.js");
const FuturesFetch = require("./futures_fetch.js");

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
      try { cfg = require("./alerts_server.js").futCfg(); } catch (e) { /* 告警模块缺失不影响行情 */ }
      send(cfg ? Object.assign({}, data, { alerts: { on: cfg.on, dir: cfg.dir, def: cfg.def, pct: cfg.pct } }) : data);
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
const POS_PATH = path.join(process.env.SNAPSHOT_DIR || ROOT, "positions.json");
function readPosStore() {
  try {
    const j = JSON.parse(fs.readFileSync(POS_PATH, "utf8"));
    if (j && j.accounts && typeof j.accounts === "object") return { updated: j.updated, accounts: j.accounts };
    if (j && Array.isArray(j.positions)) return { updated: j.updated, accounts: { admin: j.positions } };   // 旧格式迁移
    return { updated: null, accounts: {} };
  } catch (e) { return { updated: null, accounts: {} }; }
}
function writePosStore(store) {
  try {
    if (fs.existsSync(POS_PATH)) {
      const cur = fs.readFileSync(POS_PATH, "utf8");
      if (cur && cur.length > 40) fs.writeFileSync(POS_PATH + ".bak", cur);
    }
  } catch (e) { /* 备份失败不阻塞 */ }
  /* ★ 目录必须先确保存在：`SNAPSHOT_DIR` 若指向一个还没建的目录（附录 C 里就建议过
   *   `Environment=SNAPSHOT_DIR=/opt/dashboard`，换目录时很容易忘建），
   *   这里会以 `ENOENT ... open '<dir>/positions.json'` 失败 —— 与全新部署上
   *   "positions.json 不存在"是**同一类**错误（都是把"目录/文件已就绪"当成前提）。
   *   mkdir(recursive) 是幂等的，已有目录时零开销。 */
  try { fs.mkdirSync(path.dirname(POS_PATH), { recursive: true }); } catch (e) { /* 建不了就让下面的写操作如实报错 */ }
  fs.writeFileSync(POS_PATH, JSON.stringify({ updated: new Date().toISOString(), accounts: store.accounts }, null, 1));
}
function cleanPositions(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  list.forEach(x => {
    if (!x || !/^\d{6}$/.test(String(x.code || ""))) return;
    const n = v => (v == null || v === "" || isNaN(parseFloat(v))) ? null : Math.round(parseFloat(v) * 1000) / 1000;
    out.push({
      code: String(x.code),
      name: String(x.name || "").slice(0, 20),
      cost: n(x.cost),
      shares: n(x.shares),
      stop: n(x.stop),
      target: n(x.target),
      buyDate: String(x.buyDate || "").slice(0, 10),
      note: String(x.note || "").slice(0, 60)
    });
  });
  return out;
}
function readBody(req, res, cb) {
  /* 兼容两种调用：readBody(req, cb) 与 readBody(req, res, cb) */
  if (typeof res === "function") { cb = res; res = req.__res; }
  let d = "";
  let tooBig = false;
  /* 超限时原先直接 req.destroy() —— 既不触发 end 也不触发 error，回调永不执行，
   * 客户端只看到连接被重置、拿不到任何状态码（实测：2MB 请求无响应）。改成先回 413 再销毁。 */
  req.on("data", c => {
    if (tooBig) return;
    d += c;
    if (d.length > 1048576) {
      tooBig = true;
      try {
        if (res && !res.headersSent) {
          res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
          res.end('{"error":"payload too large","max":1048576}');
        }
      } catch (e) { }
      req.destroy();
    }
  });
  req.on("end", () => { if (!tooBig) cb(d); });
  req.on("error", () => { if (!tooBig) cb(""); });
}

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

const STATIC_ALLOW = new Set([  "storage_dashboard.html", "mobile.html", "auth.html",
  "manifest.webmanifest", "sw.js", "favicon.ico",
  "ui_core.js", "market_data.js", "chart_view.js", "positions.js", "signals_view.js", "render_table.js",
  "presets.js", "fin_data.js", "h1_data.js", "quality.js", "us_data.js",
  "futures_core.js", "futures_data.js", "futures_view.js",
  "picks_view.js", "picks_data.js", "night_data.js",
  "character_data.js", "daily_bars.js", "alerts_core.js", "signals_core.js", "events_data.js",
  "snapshot_health.js", "history_core.js", "history_recent.js", "backtest_data.js", "sectors_data.js",
  "cyq_view.js", "cyq_data.js", "cyq_trend.js", "cyq_hist.js"
]);

/* ---------- 账号鉴权（AUTH_OFF=1 可关闭，单机自用模式） ---------- */
const AUTH_ON = process.env.AUTH_OFF !== "1";
const auth = require("./auth_core.js");
if (AUTH_ON) auth.init(ROOT); else console.log("[auth] AUTH_OFF=1，登录校验已关闭（任何人均可访问）");

/* ---------- 安全响应头（统一注入） ----------
 * 为什么在 createServer 里集中注入、而不是逐个 writeHead 加：
 * 本文件有 20 多处 res.writeHead，鉴权响应还在 auth_core.js 里另有一套；
 * 逐个加必然漏。这里包一层 writeHead，任何出口（静态/API/鉴权/404/异常）
 * 都自动带上这些头。
 *
 * CSP 只以 **Report-Only** 上线：storage_dashboard.html 有 2 个内联 script 与 158 处
 * on* 属性（mobile 1 + 49，auth 1 + 3），强制 script-src 'self' 会直接打断页面。
 * 等前端拆分并把 on* 换成事件委托之后，再收紧为强制策略。 */
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",          // 阻止浏览器把 .js 当 HTML 等嗅探执行
  "X-Frame-Options": "DENY",                    // 防点击劫持（页面无合法 iframe 用途）
  "Referrer-Policy": "no-referrer",             // 不外泄带 next= 的完整路径
  "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
  "Content-Security-Policy-Report-Only":
    "default-src 'self'; " +
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://qt.gtimg.cn https://web.ifzq.gtimg.cn; " +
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
  req.__res = res;      // readBody 在超限时需要它来发 413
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
    const isPage = (p === "/" || p === "/m" || p === "/m/" || /\.html?$/.test(p));
    const me = auth.requireAuth(req, res, u, isPage);
    if (!me) return;
    req.__user = me;
  }

  if (p === "/login" || p === "/register" || p === "/auth.html") {
    const f = path.join(ROOT, "auth.html");
    fs.readFile(f, (err, data) => {
      if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("404 auth.html 缺失"); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(data);
    });
    return;
  }

  if (p === "/api/positions") {
    const me = auth.currentUser(req) || { name: "admin" };   // AUTH_OFF 时视为单机模式
    const store = readPosStore();
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ positions: store.accounts[me.name] || [], user: me.name, path: POS_PATH }));
      return;
    }
    if (req.method === "POST") {
      readBody(req, res, body => {
        let list = [];
        try { const j = JSON.parse(body || "{}"); list = cleanPositions(Array.isArray(j) ? j : j.positions); } catch (e) { list = null; }
        if (list === null) { res.writeHead(400, { "Content-Type": "application/json" }); res.end('{"error":"bad json"}'); return; }
        try {
          store.accounts[me.name] = list;
          writePosStore(store);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, count: list.length, user: me.name }));
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }
    res.writeHead(405); res.end("405"); return;
  }

  if (p === "/api/sync") {
    /* 多端同步（自选/预警阈值/列配置/字号/密度）：按账号隔离存 memo.json
     * 只接受白名单 key 与 JSON 值，单账号上限 64KB —— 不接收任意键，避免变成通用文件存储 */
    const me = auth.currentUser(req) || { name: "admin" };
    const SKEY = new Set(["watch", "usalerts", "aacfg", "cols", "ui", "fs", "density", "posonly", "showfin", "riskonly", "trendonly", "qsonly", "sort", "preset", "perm"]);
    const MEMO_PATH = path.join(process.env.SNAPSHOT_DIR || ROOT, "memo.json");
    const readMemo = () => { try { const j = JSON.parse(fs.readFileSync(MEMO_PATH, "utf8")); return (j && j.accounts && typeof j.accounts === "object") ? j : { accounts: {} }; } catch (e) { return { accounts: {} }; } };
    if (req.method === "GET") {
      const store = readMemo();
      const mine = store.accounts[me.name] || {};
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ user: me.name, data: mine, count: Object.keys(mine).length }));
      return;
    }
    if (req.method === "POST") {
      readBody(req, res, body => {
        let patch = null;
        try { const j = JSON.parse(body || "{}"); patch = j && j.data ? j.data : j; } catch (e) { patch = null; }
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
          res.writeHead(400, { "Content-Type": "application/json" }); res.end('{"error":"bad json"}'); return;
        }
        const store = readMemo();
        const mine = store.accounts[me.name] || {};
        let n = 0;
        Object.keys(patch).forEach(k => {
          if (!SKEY.has(k)) return;
          try { JSON.stringify(patch[k]); } catch (e) { return; }     // 只收可序列化的值
          mine[k] = patch[k]; n++;
        });
        const size = JSON.stringify({ [me.name]: mine }).length;
        if (size > 65536) {
          res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "too large", size: size })); return;
        }
        store.accounts[me.name] = mine;
        store.updated = new Date().toISOString();
        try { fs.writeFileSync(MEMO_PATH, JSON.stringify({ updated: store.updated, accounts: store.accounts }, null, 1)); }
        catch (e) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: e.message })); return; }
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, saved: n, user: me.name }));
      });
      return;
    }
    res.writeHead(405); res.end("405"); return;
  }

  if (p === "/api/push/key" || p === "/api/push/subscribe" || p === "/api/push/unsubscribe" || p === "/api/push/test" || p === "/api/alerts") {
    /* Web Push 订阅管理 + 服务端告警查询（E4-4 / E2-5） */
    const me = auth.currentUser(req) || { name: "admin" };
    let alertsApi = null;
    try { alertsApi = require("./alerts_server.js"); } catch (e) { }
    if (!alertsApi) { res.writeHead(500, { "Content-Type": "application/json" }); res.end('{"error":"alerts_server.js 未加载"}'); return; }

    if (p === "/api/push/key" && req.method === "GET") {
      let pub = null;
      try { const pc = require("./push_core.js"); pc.init(ROOT); pub = pc.publicKey(); } catch (e) { }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ publicKey: pub, supported: !!pub, subs: alertsApi.readSubs().subs.length }));
      return;
    }
    if (p === "/api/push/subscribe" && req.method === "POST") {
      readBody(req, res, body => {
        let sub = null;
        try { const j = JSON.parse(body || "{}"); sub = j.subscription || j; } catch (e) { }
        const r = alertsApi.addSub(sub, me.name);
        res.writeHead(r.error ? 400 : 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(r));
        if (!r.error) console.log("[push] 新增/更新订阅：" + me.name + "（当前 " + r.total + " 个）");
      });
      return;
    }
    if (p === "/api/push/unsubscribe" && req.method === "POST") {
      readBody(req, res, body => {
        let ep = null;
        try { const j = JSON.parse(body || "{}"); ep = j.endpoint || (j.subscription && j.subscription.endpoint); } catch (e) { }
        const r = alertsApi.removeSub(ep);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(r));
      });
      return;
    }
    if (p === "/api/push/test" && req.method === "POST") {
      alertsApi.pushToAll([{ code: "TEST", name: "测试通知", rule: "test", level: "down", label: "推送测试", msg: "如果你看到这条，服务端 → 浏览器 推送链路是通的" }])
        .then(r => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(r)); })
        .catch(e => { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: e.message })); });
      return;
    }
    if (p === "/api/alerts" && req.method === "GET") {
      const store = alertsApi.readLog();
      const since = u.searchParams.get("since") || "";
      const items = since ? store.items.filter(x => String(x.ts || "") > since) : store.items.slice(-50);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ updated: store.updated, total: store.items.length, items: items }));
      return;
    }
    res.writeHead(405); res.end("405"); return;
  }

  /* 只读 GET 接口：明确拒绝其它方法（此前 PUT /api/health 会返回 200，实测发现） */
  if (p === "/api/health" && req.method !== "GET") { res.writeHead(405, { "Content-Type": "application/json", "Allow": "GET" }); res.end('{"error":"method not allowed"}'); return; }
  if (p === "/api/ulist" && req.method !== "GET") { res.writeHead(405, { "Content-Type": "application/json", "Allow": "GET" }); res.end('{"error":"method not allowed"}'); return; }
  if ((p === "/api/kline" || p === "/api/txmin" || p === "/api/px" || p === "/api/fflow" || p === "/api/sflow" || p === "/api/fx" || p === "/api/futures" || p === "/api/uskline" || p === "/api/alerts") && req.method !== "GET") {
    res.writeHead(405, { "Content-Type": "application/json", "Allow": "GET" }); res.end('{"error":"method not allowed"}'); return;
  }
  /* /api/ai/* 的只读子路径 + /api/ai/news 的 POST 在下面各自处理（news 是唯一的写入口） */

  if (p === "/api/health") {
    /* 数据健康度（服务端视角）：快照新鲜度 / 抓取失败 / 降级 / 缓存与存档覆盖
     * 由 snapshot_health.js 统一判定，前端横幅与 test_dashboard.js --server 共用同一结论 */
    const out = { serverOk: true, now: new Date().toISOString(), tradeTime: null };
    try {
      const health = require("./snapshot_health.js");
      /* 交易时段判断：优先用 snapshot_core 的实现，缺失时按同一口径本地判断（周一~五 09:25~11:30 / 13:00~15:05） */
      const snapcore = require("./snapshot_core.js");
      const localTrade = () => {
        const d = new Date();
        if (d.getDay() === 0 || d.getDay() === 6) return false;
        const m = d.getHours() * 60 + d.getMinutes();
        return (m >= 9 * 60 + 25 && m <= 11 * 60 + 30) || (m >= 13 * 60 && m <= 15 * 60 + 5);
      };
      out.tradeTime = (snapcore && typeof snapcore.isTradeTime === "function") ? snapcore.isTradeTime()
        : (snapcore && typeof snapcore.inTradingWindow === "function" ? snapcore.inTradingWindow(new Date()) : localTrade());
      /* 快照元数据（只取元信息，不回传 792 只明细） */
      try {
        const j = JSON.parse(fs.readFileSync(path.join(ROOT, "market_latest.json"), "utf8"));
        const tsMs = Date.parse(j.ts);
        out.snapshot = {
          ts: j.ts, count: j.count, source: j.source,
          fallbackCount: j.fallbackCount || 0, mergedFromPrev: j.mergedFromPrev || 0,
          /* 资金流口径分布：{eastmoney, sina, none}。降级行的 mainFlow 来自新浪，
           * 与东财不可比 —— 前端据此给"主力净流入"列加注（资金流口径核查.md §二）。 */
          flowSources: j.flowSources || null,
          ageSec: isNaN(tsMs) ? null : Math.max(0, Math.round((Date.now() - tsMs) / 1000))
        };
      } catch (e) { out.snapshot = null; }
      /* 最近一次全失败记录 + 未归档失败清单 */
      try {
        const e1 = JSON.parse(fs.readFileSync(path.join(ROOT, "market_snapshot_error.json"), "utf8"));
        out.lastError = { ts: e1.ts, error: e1.error, diag: e1.diag || null };
      } catch (e) { out.lastError = null; }
      try {
        const txt = fs.readFileSync(path.join(ROOT, "snapshot_fail.txt"), "utf8").trim();
        out.failList = txt ? { at: fs.statSync(path.join(ROOT, "snapshot_fail.txt")).mtime.toISOString(), count: txt.split("\n").filter(Boolean).length } : null;
      } catch (e) { out.failList = null; }
      /* 静态数据文件的生成时间与规模（从文件头 meta 里读，不加载整份文件） */
      const genOf = (file, re, extra) => {
        try {
          const head = fs.readFileSync(path.join(ROOT, file), "utf8").slice(0, 600);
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
      out.character = genOf("character_data.js", /于\s*([0-9T:\-\.+Z ]+?)\s*补充/) || genOf("character_data.js", /于\s*([0-9T:\-\.+Z ]+?)\s*生成/);
      out.events = genOf("events_data.js", /于\s*([0-9T:\-\.+Z ]+?)\s*生成/);
      /* 指数基准（picks 的 vsIndex/theme 直接读它）与板块资金流：同样只从文件头读元信息 */
      out.index = genOf("index_bars.js", /于\s*([0-9T:\-\.+Z ]+?)\s*生成/, h => {
        const n = h.match(/last["']?\s*[:=]\s*["']?(\d{4}-\d{2}-\d{2})/);
        return { last: n ? n[1] : null };
      });
      out.sectors = genOf("sectors_data.js", /于\s*([0-9T:\-\.+Z ]+?)\s*生成/);
      /* 明日作战单（night_data.js）：读 meta.date（它基于哪个交易日收盘生成，落后 = 还在用上一交易日出计划）。
       * meta 在文件头注释之后约 475 字节处，slice 要够长。 */
      out.night = (() => {
        try {
          const h = fs.readFileSync(path.join(ROOT, "night_data.js"), "utf8").slice(0, 800);
          const m = h.match(/"date":"(\d{4}-\d{2}-\d{2})"/);
          return m ? { date: m[1] } : null;
        } catch (e) { return null; }
      })();
      /* 历史存档覆盖（只看最近 30 天，只回传统计不返回明细） */
      try {
        const hdir = path.join(ROOT, "history");
        const files = fs.readdirSync(hdir).filter(f => /^\d{8}\.json$/.test(f)).sort().slice(-30);
        out.history = files.map(f => {
          try {
            const j = JSON.parse(fs.readFileSync(path.join(hdir, f), "utf8"));
            const cov = j.coverage || {};
            const count = j.count || Object.keys(j.stocks || {}).length;
            const pool = cov.pool || (out.snapshot && out.snapshot.count) || count;
            return { date: f.replace(/\.json$/, ""), count: count, pool: pool, partial: j.partial === true || !!(j._backfill && j._backfill.stillMissing) };
          } catch (e) { return { date: f.replace(/\.json$/, ""), count: 0, pool: 0, partial: true }; }
        });
      } catch (e) { out.history = null; }
      const verdict = health.assess(out, new Date().toISOString());
      out.level = verdict.level; out.headline = verdict.headline; out.items = verdict.items;
    } catch (e) {
      out.level = "warn"; out.headline = "健康判定模块缺失：" + e.message; out.items = [{ level: "warn", text: out.headline }];
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(out));
    return;
  }

  /* ---------- /api/ai/*：给 AI 助手的只读数据与公式（实现全在 ai_api.js，单一真相源） ----------
   * 为什么单独做一层：看板的记分卡口径原先只在代码里，AI 只能看到结果；这一层把**公式**与
   * **逐股打分拆解**变成 JSON，并给消息面留一个**并列层**（不进记分卡）。
   * 鉴权与其它 /api 一致：登录后带 Cookie；单机自用可 AUTH_OFF=1。
   * 离线（AI 直接读文件、不起服务）用 `node ai_export.js` 生成的 ai_bundle.json。 */
  if (p === "/api/ai" || p.indexOf("/api/ai/") === 0) {
    let AI = null;
    try { AI = require("./ai_api.js"); } catch (e) {
      res.writeHead(501, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "ai_api.js 缺失：" + e.message }));
      return;
    }
    const sub = p === "/api/ai" ? "" : p.slice("/api/ai/".length);
    const me = auth.currentUser(req) || { name: "admin" };
    /* 写入消息面（唯一允许的写操作；只写 ai_news.json，不碰记分卡与榜单） */
    if (sub === "news" && req.method === "POST") {
      readBody(req, res, body => {
        let items = null;
        try { const j = JSON.parse(body || "{}"); items = Array.isArray(j) ? j : j.items; } catch (e) { items = null; }
        if (!Array.isArray(items)) { res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"body 需要 {\"items\":[...]}"}'); return; }
        if (items.length > 200) { res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"单次最多 200 条"}'); return; }
        const r = AI.addNews(ROOT, items, { by: me.name });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.method !== "GET") {
      res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", "Allow": "GET, POST" });
      res.end('{"error":"method not allowed"}');
      return;
    }
    /* 看板「消息面」面板：轻量只读，不触发下面的 ctxFor（那会装 792 只长历史上下文） */
    if (sub === "news-board") {
      let NA = null;
      try { NA = require("./news_archive.js"); } catch (e) { NA = null; }
      if (!NA) { res.writeHead(501, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"news_archive.js 缺失"}'); return; }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(NA.boardPayload(ROOT)));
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
      const ctx = AI.ctxFor(ROOT, aiOpts);
      if (q.get("date")) {
        const dd = AI.resolveDay(ctx, q.get("date"));
        if (dd.error) { res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(dd)); return; }
        aiOpts.dayIdx = dd.dayIdx; aiOpts.ctx = ctx;
      }
      aiOpts.ctx = ctx;
      if (sub === "" || sub === "index") send(AI.indexPayload(ROOT, aiOpts));
      else if (sub === "formula") send(AI.formulaPayload());
      else if (sub === "picks") send(AI.picksPayload(ROOT, Object.assign({}, aiOpts, {
        track: q.get("track") || "short",
        top: Math.max(1, Math.min(100, parseInt(q.get("top") || "10", 10) || 10))
      })));
      else if (sub === "stock") {
        const code = (q.get("code") || "").trim();
        if (!/^\d{6}$/.test(code)) { res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" }); res.end('{"error":"需要一个 6 位代码：?code=600519"}'); return; }
        const r = AI.stockPayload(ROOT, code, aiOpts);
        if (r && r.error) { res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(r)); return; }
        send(r);
      } else if (sub === "factors") send(AI.factorsPayload(ROOT, aiOpts));
      else if (sub === "bulk") send(AI.bulkPayload(ROOT, Object.assign({}, aiOpts, { chain: q.get("chain") || null })));
      else if (sub === "news") send(AI.newsPayload(ROOT));
      else if (sub === "bundle") send(AI.bundlePayload(ROOT, Object.assign({}, aiOpts, { noBulk: q.get("noBulk") === "1" })));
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
    if (!isGlobal && (forceFallback || Date.now() - lastUlistFail < 120000)) { ulistFallback(res, secids); return; }
    const fields = "f2,f3,f4,f5,f6,f7,f8,f9,f12,f14,f15,f16,f17,f18,f20,f21,f25,f62,f66,f69,f72,f75,f78,f81,f84,f87,f184";
    proxyEastmoney(res, "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=" + encodeURIComponent(secids) + "&fields=" + fields, 5, isGlobal ? null : () => { lastUlistFail = Date.now(); ulistFallback(res, secids); });
    return;
  }
  if (p === "/api/txmin") {
    const code = u.searchParams.get("code") || "";
    if (!/^\d{6}$/.test(code)) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad code"}'); return; }
    proxyTencent(res, "https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=" + mktOf(code) + code);
    return;
  }
  if (p === "/api/sflow") {
    const code = u.searchParams.get("code") || "";
    if (!/^\d{6}$/.test(code)) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad code"}'); return; }
    serveSflow(res, code);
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
    serveUSKlines(res, symbols.split(",").filter(Boolean), u.searchParams.get("fresh") === "1");
    return;
  }
  if (p === "/api/px") {
    const secid = u.searchParams.get("secid") || "";
    const klt = u.searchParams.get("klt") || "1";
    const beg = u.searchParams.get("beg") || "";
    const end = u.searchParams.get("end") || "";
    if (!/^[01]\.[0-9]{6}$/.test(secid) || !/^\d{8}$/.test(beg) || !/^\d{8}$/.test(end)) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad params"}'); return; }
    servePx(res, secid, klt, beg, end);
    return;
  }
  if (p === "/api/kline") {
    const secids = (u.searchParams.get("secids") || "").split(",").filter(x => /^[0-9A-Za-z]+\.[0-9]{6}$/.test(x));
    /* 严格校验 + 数量上限：畸形 secid 曾让 fetchKlineTencent 里 code.startsWith 抛错打挂进程；
     * 上千个 secid 会发起上千个上游请求（每轮最多 10 次重试）→ 一个请求能耗掉几小时配额 */
    if (!secids.length) { res.writeHead(400, { "Content-Type": "application/json" }); res.end('{"error":"bad secids"}'); return; }
    if (secids.length > 300) { res.writeHead(413, { "Content-Type": "application/json" }); res.end('{"error":"too many secids","max":300}'); return; }
    serveKlines(res, secids, u.searchParams.get("src") === "tx");
    return;
  }
  if (p === "/api/fflow") {
    const secid = u.searchParams.get("secid") || "";
    const klt = u.searchParams.get("klt") || "1";
    const lmt = u.searchParams.get("lmt") || "0";
    if (!/^[01]\.[0-9]{6}$/.test(secid) || !/^\d{1,3}$/.test(klt) || !/^\d{1,6}$/.test(lmt)) { res.writeHead(400, {"Content-Type":"application/json"}); res.end('{"error":"bad params"}'); return; }
    // 分钟级(klt=1)走 push2，日级(klt=101)走 push2his（数据源不同，用错主机拿不到数据）
    const host = klt === "101"
      ? "https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get"
      : "https://push2.eastmoney.com/api/qt/stock/fflow/kline/get";
    proxyEastmoney(res, host + "?lmt=" + lmt + "&secid=" + secid + "&klt=" + klt +
      "&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57", 5);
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
  const rel = path.normalize(fp).replace(/^[\\/]+/, "").replace(/\\/g, "/");
  const allowed = STATIC_ALLOW.has(rel) || rel.indexOf("icons/") === 0;
  if (!allowed) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found: " + fp);
    return;
  }
  const file = path.normalize(path.join(ROOT, fp));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end("403"); return; }
  fs.stat(file, (serr, st) => {
    if (serr || !st.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 Not Found: " + fp);
      return;
    }
    /* ETag：内容变了才换。浏览器/Service Worker 重验证时命中 304 → 1.3MB 首屏不再重复传输
     * （实测首屏 1342KB，其中 daily_bars 406KB / html 245KB / fin 195KB，压缩后仅 336~422KB） */
    const etag = '"' + st.size.toString(16) + "-" + Math.floor(st.mtimeMs).toString(16) + '"';
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, { "ETag": etag, "Cache-Control": "no-cache" });
      res.end();
      return;
    }
    const mime = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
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
});

/* ---------- 行情快照定时器（与看板刷新结合：服务运行期间，交易时段自动落盘） ----------
 * 默认：每 5 分钟写一次 <server.js所在目录>/market_latest.json（本机模式 = D:\dsh\market_latest.json）
 * 环境变量可调：SNAPSHOT_INTERVAL（分钟，默认 5）/ SNAPSHOT_DIR（默认当前目录）/ SNAPSHOT_OFF=1 关闭
 */
try {
  if (process.env.SNAPSHOT_OFF !== "1") {
    const snap = require("./snapshot_core.js");
    const interval = parseInt(process.env.SNAPSHOT_INTERVAL || "5", 10);
    const dir = process.env.SNAPSHOT_DIR || ROOT; // 默认即 D:\dsh（server.js 所在目录）
    const histDir = path.join(dir, "history");
    let character = null;
    try { character = require("./character.js"); } catch (e) { console.log("[character] 模块未找到：" + e.message); }
    let bars = null;
    try { bars = require("./bars_fetch.js"); } catch (e) { console.log("[bars] 模块未找到：" + e.message); }
    let events = null;
    try { events = require("./events_fetch.js"); } catch (e) { console.log("[events] 模块未找到：" + e.message); }
    let historyExport = null;
    try { historyExport = require("./history_export.js"); } catch (e) { console.log("[history] 模块未找到：" + e.message); }
    let backtest = null;
    try { backtest = require("./backtest_core.js"); } catch (e) { console.log("[backtest] 模块未找到：" + e.message); }
    let sectors = null;
    try { sectors = require("./fetch_sectors.js"); } catch (e) { console.log("[sectors] 模块未找到：" + e.message); }
    let picksCore = null;
    try { picksCore = require("./picks_core.js"); } catch (e) { console.log("[picks] 模块未找到：" + e.message); }
    /* 左侧清单：算法在 leftside_core.js（CLI / 收盘链 / 数据包三处共用同一份实现） */
    let leftsideCore = null;
    try { leftsideCore = require("./leftside_core.js"); } catch (e) { console.log("[leftside] 模块未找到：" + e.message); }
    let indexer = null;
    try { indexer = require("./index_fetch.js"); } catch (e) { console.log("[index] 模块未找到：" + e.message); }
    let sentiment = null;
    try { sentiment = require("./sentiment_archive.js"); } catch (e) { console.log("[sentiment] 模块未找到：" + e.message); }
    let cyq = null;
    try { cyq = require("./cyq_fetch.js"); } catch (e) { console.log("[cyq] 模块未找到：" + e.message); }
    /* 就绪日志：守卫命中时 doPicks 是静默跳过的，没有这行就分不清
     * "模块没挂上" 和 "还没到收盘"（实测排查时踩过这个歧义）。 */
    if (picksCore) console.log("[picks] 每日选股已接入收盘链：收盘后选 top" + picksCore.CFG.top +
      " 写入 picks_log.json 并导出 picks_data.js");
    if (leftsideCore) console.log("[leftside] 左侧清单已接入收盘链：收盘后重写 leftside_watch.json" +
      "（次日开盘前预挂限价的输入）");

    /* 异步生成器失败重试：bars/index/events/sectors/cyq 在收盘链里是 fire-and-forget，
     * 失败只打日志不重试 → 服务重启或周末会漏掉当天数据（§六十七/六十九 的 09-18 陈旧：
     * bars/cyq/picks 到了 09-18，index/events/sectors/night/sentiment/cross 却停在 09-17）。
     * 给这几个异步件加有限重试：只在「失败（error 且非 saved/skipped）」时重试，守卫命中不重试。 */
    function retryGen(label, fn, attempts, delayMs) {
      const max = attempts || 3, wait = delayMs || 30000;
      let n = 0;
      const go = () => Promise.resolve(fn()).then(r => {
        const failed = !r || (r.error && !r.saved && !r.skipped);
        if (!failed) return r;
        if (++n < max) {
          console.log("[retry] " + label + " 失败，第 " + n + "/" + max + " 次重试，等 " + Math.round(wait / 1000) +
            "s（错误：" + (r.error || "未知") + "）");
          return new Promise(res => setTimeout(res, wait)).then(go);
        }
        return r;
      });
      return go();
    }

    const doCharacter = function () {
      if (!character) return;
      const r = character.refresh(histDir, dir);
      if (r && r.error) { console.log("[character] 股性计算失败：" + r.error); return; }
      if (r && r.skipped) { console.log("[character] 股性跳过（" + r.reason + "）"); return; }
      console.log("[character] 股性已更新" + (r.close ? "（收盘最终版）" : "（盘中预览版）") + "：" + r.count + " 只，" + r.days + " 日样本" +
        (r.dates && r.dates.length ? "（" + r.dates[0] + "~" + r.dates[r.dates.length - 1] + "）" : ""));
    };

    /* 日线缓存：收盘后每天生成一次 daily_bars.js（看板秒开的本地序列基础） */
    let barBusy = false;
    const doBars = function () {
      if (!bars || barBusy) return;
      barBusy = true;
      retryGen("[bars]", () => bars.refresh(dir)).then(r => {
        barBusy = false;
        if (!r || r.saved) {
          if (r && r.saved) console.log("[bars] 日线缓存已生成：" + r.count + " 只 → daily_bars.js");
          else if (r && r.error) console.log("[bars] 生成失败（已重试）：" + r.error);
        }
        // r.skipped 静默（未到收盘/当天已生成）
      }).catch(e => { barBusy = false; console.log("[bars] 异常：" + e.message); });
    };

    /* 情绪/资金面逐日存档：收盘后冻结当天截面 → sentiment/YYYYMMDD.json。
     * 排在 doPicks 之后（它读 sectors_data.js，而 doSectors 在 doPicks 之后；
     * 但 sectors_data.js 是上一轮的也无妨 —— 它冻的是"当天截面"，并且它有自己的一天一写守卫）。 */
    let sentBusy = false;
    const doSentiment = function () {
      if (!sentiment || sentBusy) return;
      sentBusy = true;
      try {
        const r = sentiment.refresh(dir, {});
        if (r && r.saved) console.log("[sentiment] 情绪面已存档 " + r.date + "（" + Math.round((r.bytes || 0) / 1024) +
          " KB）| 累计 " + r.days + " 天（" + r.from + " ~ " + r.to + "）→ sentiment/");
        else if (r && r.error) console.log("[sentiment] 存档失败：" + r.error);
      } catch (e) { console.log("[sentiment] 异常：" + e.message); }
      sentBusy = false;
    };

    /* 指数日线（服务端专用 index_bars.js）：选股面板的大盘基准。
     * ★ 必须排在 doPicks **之前** —— picks 的 vsIndex / theme 直接读这个文件；
     *   它只有 6 个请求（约 2 秒），远快于 doBars（实测 792 只腾讯日K约 30 秒，旧注释写 5 分钟已过时十倍），
     *   同一轮里就能就绪。
     *   若两者末根日期不一致，面板会把 theme 如实降级为不可用（不会错位算）。 */
    let ixBusy = false;
    const doIndex = function () {
      if (!indexer || ixBusy) return;
      ixBusy = true;
      retryGen("[index]", () => indexer.refresh(dir)).then(r => {
        ixBusy = false;
        if (r && r.saved) console.log("[index] 指数基准已生成：" + r.count + " 个指数，末根 " + r.last + " → index_bars.js");
        else if (r && r.error) console.log("[index] 生成失败（已重试）：" + r.error);
      }).catch(e => { ixBusy = false; console.log("[index] 异常：" + e.message); });
    };

    /* 事件与催化：收盘后每天生成一次 events_data.js（解禁/披露/预告/龙虎榜/调研/大宗/融资） */
    let evBusy = false;
    const doEvents = function () {
      if (!events || evBusy) return;
      evBusy = true;
      retryGen("[events]", () => events.refresh(dir)).then(r => {
        evBusy = false;
        if (r && r.saved) console.log("[events] 事件数据已更新：" + r.count + " 只 → events_data.js");
        else if (r && r.error) console.log("[events] 生成失败（已重试）：" + r.error);
      }).catch(e => { evBusy = false; console.log("[events] 异常：" + e.message); });
    };

    /* 多日对比数据包：收盘后每天生成一次 history_recent.js（看板「多日对比」懒加载它）
     * 必须晚于日线缓存/事件——用当天最新存档生成，否则对比榜会停在手动导出的那天 */
    let histBusy = false;
    const doHistory = function () {
      if (!historyExport || histBusy) return;
      histBusy = true;
      try {
        const r = historyExport.refresh(dir);
        if (r && r.saved) console.log("[history] 多日对比数据包已生成：" + r.days + " 日（" + r.dates[0] + "~" + r.dates[r.dates.length - 1] + "） → history_recent.js");
        else if (r && r.error) console.log("[history] 生成失败：" + r.error);
        else if (r && r.reason && r.reason !== "未到收盘时间" && r.reason !== "当天已生成" && r.reason !== "当天文件已是最新") console.log("[history] 跳过：" + r.reason);
      } catch (e) { console.log("[history] 异常：" + e.message); }
      histBusy = false;
    };

    /* 每日选股 + 连榜：收盘后写入 picks_log.json 并导出 picks_data.js
     * （看板「📈 选股连榜」懒加载它）。必须晚于 doHistory —— 选股的资金项要用当天
     * 已重生成的 history_recent.js 判"连续净流入"。 */
    let pkBusy = false;
    const doPicks = function () {
      if (!picksCore || pkBusy) return;
      pkBusy = true;
      try {
        const r = picksCore.refresh(dir, {});
        if (r && r.saved) console.log("[picks] 今日入选 " + r.picks + " 只（" + r.date + "，" +
          (r.flowOk ? "含资金确认" : "无资金确认") + "）| 连榜≥3 天 " + r.streak3 + " 只 | 日志 " + r.logDays +
          " 日 → picks_data.js（" + Math.round((r.bytes || 0) / 1024) + " KB）");
        else if (r && r.error) console.log("[picks] 生成失败：" + r.error);
        else if (r && r.reason && r.reason !== "未到收盘时间" && r.reason !== "当天已生成") console.log("[picks] 跳过：" + r.reason);
      } catch (e) { console.log("[picks] 异常：" + e.message); }
      pkBusy = false;
    };

    /* 左侧「低位观察池 + 预告」：收盘后重写 leftside_watch.json（+ 进 picks_data.js 的 pack.leftside）。
     * 为什么必须自动跑：这份清单的**唯一有效用法是次日开盘前预挂限价**（实测转折日开盘仅高于
     * 前收盘 0.37%、等确认再买贵约 11%），手跑会忘、忘了就是过期清单 —— 过期清单比没有更糟。
     * 必须晚于 doPicks：pack.leftside 由 exportData 写进 picks_data.js，而本步骤只负责刷 json。 */
    let lsBusy = false;
    const doLeftside = function () {
      if (!leftsideCore || lsBusy) return;
      lsBusy = true;
      try {
        const r = leftsideCore.refresh(dir, {});
        if (r && r.saved) console.log("[leftside] 左侧清单已更新：观察池 " + r.counts.pool + " 只 · 预告 " +
          r.counts.turn + " 只（停更 " + r.counts.stale + "）→ leftside_watch.json");
        else if (r && r.error) console.log("[leftside] 生成失败：" + r.error);
        else if (r && r.reason && r.reason !== "未到收盘时间" && r.reason !== "当天已生成") console.log("[leftside] 跳过：" + r.reason);
      } catch (e) { console.log("[leftside] 异常：" + e.message); }
      lsBusy = false;
    };

    /* 信号体检：收盘后刷新 backtest_data.js（看板「🧪 信号体检」懒加载；回测与实盘共用 signals_core） */
    let btBusy = false;
    const doBacktest = function () {
      if (!backtest || btBusy) return;
      btBusy = true;
      try {
        const r = backtest.exportData(dir);
        if (r && r.saved) console.log("[backtest] 信号体检数据已更新：窗口 " + r.window + " 日 → backtest_data.js（" + Math.round(r.bytes / 1024) + " KB）");
        else if (r && r.error) console.log("[backtest] 生成失败：" + r.error);
      } catch (e) { console.log("[backtest] 异常：" + e.message); }
      btBusy = false;
    };

    /* 板块资金流/两融/北向/温度计：收盘后刷新 sectors_data.js（看板「🌐 板块资金流」懒加载） */
    let secBusy = false;
    const doSectors = function () {
      if (!sectors || secBusy) return;
      secBusy = true;
      retryGen("[sectors]", () => sectors.refresh(dir)).then(r => {
        secBusy = false;
        if (r && r.saved) console.log("[sectors] 数据已更新：" + JSON.stringify(r.meta) + " → sectors_data.js");
        else if (r && r.error) console.log("[sectors] 生成失败（已重试）：" + r.error);
      }).catch(e => { secBusy = false; console.log("[sectors] 异常：" + e.message); });
    };

    /* 筹码分布（cyq_fetch.js）：要等日线走完（收盘后）才有意义 —— 盘中那根K线的换手率没走完，
     * 当日筹码增量偏小。所以它自带"≥15:05 且当天未生成"的守卫，跑在收盘链里即可。
     * 依赖 cyq_core.js（纯算法，无外网），数据源与 bars_fetch 同为腾讯前复权日K。 */
    let cyqBusy = false;
    const doCyq = function () {
      if (!cyq || cyqBusy) return;
      cyqBusy = true;
      retryGen("[cyq]", () => cyq.refresh(dir)).then(r => {
        cyqBusy = false;
        if (r && r.saved) console.log("[cyq] 筹码数据已更新：覆盖 " + r.count + " 只 / 窗口 " + (r.meta ? r.meta.range : "?") +
          " 根 → cyq_data.js + cyq_trend.js（窗口累计换手不足 " + (r.meta ? r.meta.lowTurnover : "?") + " 只）");
        else if (r && r.error) console.log("[cyq] 生成失败（已重试）：" + r.error);
      }).catch(e => { cyqBusy = false; console.log("[cyq] 异常：" + e.message); });
    };

    /* 服务端主动告警（E2-5）+ 推送投递（E4-4）：快照后按同一套 alerts_core 规则评估
     * 范围默认 = 持仓（pos）；同一标的同一规则 30 分钟内只推一次（去重写在 alerts_server） */
    let alertsSrv = null;
    try { alertsSrv = require("./alerts_server.js"); } catch (e) { console.log("[alerts] 模块未找到：" + e.message); }
    let alertBusy = false;
    const doAlerts = function () {
      if (!alertsSrv || alertBusy) return;
      alertBusy = true;
      alertsSrv.refresh(dir, {}).then(r => {
        alertBusy = false;
        if (!r || r.skipped) return;
        if (r.error) { console.log("[alerts] 评估失败：" + r.error); return; }
        if (r.fresh) {
          console.log("[alerts] 新告警 " + r.fresh + " 条（范围 " + alertsSrv.CFG.scope + "，去重 " + r.deduped + " 条）→ 推送 " + (r.push || "-") + " / webhook " + (r.webhook || "-"));
        }
      }).catch(e => { alertBusy = false; console.log("[alerts] 异常：" + e.message); });
    };

    snap.startServerSnapshot({
      intervalMin: interval, dir, keep: true, silent: false,
      // 每次快照成功后自动更新股性（盘中算一次预览；收盘后强制覆盖为收盘最终版）
      // + 收盘后生成日线缓存、事件数据、多日对比包、信号体检、板块资金流；每轮快照后评估告警并推送
      onAfterSave: function () { doCharacter(); doBars(); doIndex(); doEvents(); doHistory(); doPicks(); doLeftside(); doBacktest(); doSectors(); doSentiment(); doCyq(); doAlerts(); }
    });

    // 服务启动补算：若当天已过收盘但尚未算收盘版（如盘中未运行），这里补齐
    setTimeout(function () { doCharacter(); doBars(); doIndex(); doEvents(); doHistory(); doPicks(); doLeftside(); doBacktest(); doSectors(); doSentiment(); doCyq(); doAlerts(); }, 8000);
  } else {
    console.log("[snapshot] SNAPSHOT_OFF=1，行情快照已关闭");
  }
} catch (e) {
  console.log("[snapshot] 未启用（缺少 snapshot_core.js 或加载失败）：", e.message);
}

/* =============================================================================
 * 明日作战单（短线/中线/左侧三策略）：22:00 后的独立计时器
 *
 * 为什么不挂在收盘链里：收盘链跑在 15:05 —— 那时美股还没开盘、夜盘还没成形，
 * 「根据美股与期货预测次日」这件事在那时候**根本没有输入**。所以它有自己的节拍：
 * 每 10 分钟看一眼，过了 22:00 当天只生成一次（night_core.refresh 内部守卫）。
 * 22:00 是"A股已收盘 + 期货夜盘已开 + 美股盘前/刚开盘"的最早时点 —— 美股层本就不可回放、
 * 不参与排序，早一小时只影响档位/联动标签的成熟度，不影响名单本身。
 * 与期货告警同一个理由：只靠交易时段的钩子，会把最该用的时段整个漏掉。
 * 依赖：us_fetch.js（美股）+ futures_fetch.js（期货，与面板/告警共用同一份缓存）+ picks_core.js + leftside_core.js
 * ==========================================================================*/
(function startNightPlan() {
  if (process.env.NIGHT_OFF === "1") { console.log("[night] NIGHT_OFF=1，明日作战单关闭"); return; }
  let nc = null;
  try { nc = require("./night_core.js"); } catch (e) { console.log("[night] 模块未找到：" + e.message); return; }
  /* 隔夜跨市场逐日存档：与作战单同节拍（23:00 后当天一次，cross_archive 自己还有 23:00 守卫）。
   * 它只是把美股/期货快照**冻结**，为将来积累可回放样本；不参与名单/分数/权重。
   * 少它只是不积累样本，不影响作战单本身。 */
  let ca = null;
  try { ca = require("./cross_archive.js"); } catch (e) { console.log("[cross-archive] 模块未找到：" + e.message); }
  let busy = false;
  const tick = function () {
    if (busy) return;
    busy = true;
    Promise.resolve(nc.refresh(__dirname, {})).then(r => {
      busy = false;
      if (!r || !r.saved) {
        /* "未到 22:00 / 当天已生成"是正常跳过，只在真出错时吭声 */
        if (r && r.error) console.log("[night] 生成失败：" + r.error);
      } else {
        console.log("[night] 明日作战单已生成：短线 " + r.short + " 只 / 中线 " + r.mid +
          " 只 / 左侧预告 " + (r.left == null ? "—" : r.left) + " 只（两池重叠 " +
          r.overlap + "%）· 隔夜档位 " + r.regime + " → night_data.js（" + Math.round((r.bytes || 0) / 1024) + " KB）");
      }
      /* 复用刚抓过的那份 30s 缓存，把隔夜环境冻成 cross/YYYYMMDD.json */
      if (ca) {
        ca.refresh(__dirname, {}).then(ar => {
          if (ar && ar.saved) console.log("[cross-archive] 隔夜环境已存档 " + ar.date + "（档位 " + ar.regime +
            "，" + Math.round((ar.bytes || 0) / 1024) + " KB）| 累计 " + ar.days + " 天（" + ar.from + " ~ " + ar.to + "）→ cross/");
          else if (ar && ar.error) console.log("[cross-archive] 存档失败：" + ar.error);
        }).catch(e => console.log("[cross-archive] 异常：" + e.message));
      }
    }).catch(e => { busy = false; console.log("[night] 异常：" + e.message); });
  };
  setInterval(tick, 10 * 60000);
  setTimeout(tick, 15000);        // 启动后补一次：22 点后重启服务器正好补齐
  console.log("[night] 已启用：每天 22:00 后生成明日作战单（短线/中线/左侧）→ night_data.js（NIGHT_OFF=1 可关）");
})();

/* =============================================================================
 * 消息面候选清单扫描：21:30 后的独立计时器（半自动策划的第一步）
 *
 * 为什么不直接写 ai_news.json：消息面是 **E0 并列层**，sentiment/impact/confidence/note
 * 都要 AI 判断，机器只能把「今天该看什么」收敛成候选清单。它 21:30 后当天扫一次
 * （news_scan.main 内部幂等，读快照+events 现成数据、不打网络），产出 news_pending.json，
 * 供 AI 按 ai_news_agent.md 结构化写入 ai_news.json；本步骤不改分、不改榜、不写 ai_news.json。
 * ==========================================================================*/
(function startNewsScan() {
  if (process.env.NEWS_SCAN_OFF === "1") { console.log("[news-scan] NEWS_SCAN_OFF=1，候选清单扫描关闭"); return; }
  let ns = null;
  try { ns = require("./news_scan.js"); } catch (e) { console.log("[news-scan] 模块未找到：" + e.message); return; }
  let doneDay = null;
  const tick = function () {
    const now = new Date();
    const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
    if (now.getHours() * 60 + now.getMinutes() < 21 * 60 + 30) return;   // 21:30 前不扫
    if (doneDay === day) return;
    try { ns.main(); doneDay = day; }
    catch (e) { console.log("[news-scan] 异常：" + e.message); }
  };
  setInterval(tick, 10 * 60000);
  setTimeout(tick, 15000);        // 启动后补一次：21:30 后重启服务器正好补齐
  console.log("[news-scan] 已启用：每天 21:30 后扫描消息面候选清单 → news_pending.json（NEWS_SCAN_OFF=1 可关）");
})();

/* =============================================================================
 * 消息面逐日存档：23:00 后的独立计时器
 *
 * 为什么独立成一个计时器（不挂在收盘链/夜间作战单里）：消息面（ai_news.json）是 AI
 * 异步写入的并列层 —— 盘后公告、晚间新闻都可能 23:00 前才写进去。它只在 23:00 后当天
 * 冻结一次（news_archive.refresh 内部守卫，与 cross_archive 同款），把消息面攒成
 * news/YYYYMMDD.json，为将来验证「消息面 → 收益」积累可回放样本；不参与名单/分数/权重。
 * ==========================================================================*/
(function startNewsArchive() {
  let na = null;
  try { na = require("./news_archive.js"); } catch (e) { console.log("[news-archive] 模块未找到：" + e.message); return; }
  let busy = false;
  const tick = function () {
    if (busy) return;
    busy = true;
    try {
      const r = na.refresh(__dirname, {});
      if (r && r.saved) console.log("[news-archive] 消息面已存档 " + r.date + "（" + r.n + " 条，" +
        Math.round((r.bytes || 0) / 1024) + " KB）| 累计 " + r.days + " 天（" + r.from + " ~ " + r.to + "）→ news/");
      else if (r && r.error) console.log("[news-archive] 存档失败：" + r.error);
    } catch (e) { console.log("[news-archive] 异常：" + e.message); }
    busy = false;
  };
  setInterval(tick, 10 * 60000);
  setTimeout(tick, 15000);        // 启动后补一次：23 点后重启服务器正好补齐
  console.log("[news-archive] 已启用：每天 23:00 后把 ai_news.json 的消息面冻结成 news/YYYYMMDD.json");
})();

/* =============================================================================
 * 期货异动告警：独立计时器
 *
 * 为什么不挂在快照钩子里：快照只在 A股交易时段（09:25~15:05）触发，而外盘与
 * 国内夜盘的异动恰恰发生在夜间 —— 只靠快照钩子，等于把最该推的时段整个漏掉。
 * 所以期货有自己的节拍（默认 15 分钟），且不依赖 SNAPSHOT_OFF 是否开启。
 * 去重仍由 alerts_server 负责（同一品种同一规则 30 分钟内只推一次），不会刷屏。
 * 投递复用同一条链路：alerts_log.json + Webhook + Web Push。
 * ==========================================================================*/
(function startFuturesAlerts() {
  if (process.env.ALERT_OFF === "1") { console.log("[fut-alerts] ALERT_OFF=1，期货告警关闭"); return; }
  if (process.env.ALERT_FUT === "0") { console.log("[fut-alerts] ALERT_FUT=0，期货告警关闭"); return; }
  if (process.env.ALERT_FUT_MIN === "0") { console.log("[fut-alerts] ALERT_FUT_MIN=0，期货仅跟随快照评估（夜间时段不覆盖）"); return; }
  let srv = null;
  try { srv = require("./alerts_server.js"); } catch (e) { console.log("[fut-alerts] 模块未找到：" + e.message); return; }
  const min = Math.max(3, parseInt(process.env.ALERT_FUT_MIN || "15", 10));
  let busy = false;
  const tick = function () {
    if (busy) return;                       // 上游慢时不要叠加请求
    busy = true;
    srv.refreshFutures(__dirname, {}).then(r => {
      busy = false;
      if (!r || r.skipped) return;
      if (r.error) { console.log("[fut-alerts] 评估失败：" + r.error); return; }
      if (r.futSkipped) { console.log("[fut-alerts] 跳过：" + r.futSkipped); return; }
      if (r.fresh) {
        console.log("[fut-alerts] 新异动 " + r.fresh + " 条（命中阈值 " + r.futEvaluated + "，去重 " + r.deduped +
          "）→ 推送 " + (r.push || "-") + " / webhook " + (r.webhook || "-"));
      }
    }).catch(e => { busy = false; console.log("[fut-alerts] 异常：" + e.message); });
  };
  setInterval(tick, min * 60000);
  setTimeout(tick, 12000);                  // 启动后补一次：凌晨重启服务器正好抓住隔夜行情
  console.log("[fut-alerts] 已启用：每 " + min + " 分钟评估外盘/夜盘异动（阈值在 alerts_core.FUT_DEFAULT，可用 ALERT_FUT_DIR / ALERT_FUT_PCT 覆盖）");
})();
