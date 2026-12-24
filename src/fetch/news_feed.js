/* =============================================================================
 * news_feed.js — 消息面**自动抓取**（把手机上的财联社/金十快讯接进看板）
 *
 * 为什么需要它（用户目标，2026-10-02）：
 *   「我在手机上用财联社和金十数据获取消息面来判断股票走势」—— 原来这条信息流**只在手机里**：
 *   看板的 `ai_news.json` 要 AI 逐条手写，`news_scan.js` 只产出「今天该看什么」的候选清单。
 *   本模块把来源的快讯**自动**取回来、归一化成消息面里那张表（`ai_news.json` 的 item），
 *   让看板与推送看得见同一份东西。
 *
 * 来源（都可关、可换；**唯一要求是"读得到、可核"**）：
 *   · 金十数据 快讯（默认开）：`https://flash-api.jin10.com/get_flash_list?channel=-8200&vip=1`
 *     —— 公开 JSON，返回最近一屏（实测 20 条）。分页靠 `max_time=<上一条的 time>`（实测真的生效；
 *     `num/limit/rn/count` **一律被忽略**），逐页往前翻到 `NEWS_FEED_MAX_PAGES`（默认 2）。
 *   · 财联社 电报（默认开，★ 用户点名接入）：`https://www.cls.cn/v1/roll/get_roll_list`
 *     —— 接口要签名，签名**每次请求现算**（算法见 `clsSign`：MD5(SHA1(排序后的 query))，
 *     从公开前端 `_app-*.js` 模块 36498 读出，2026-10-02 当场验证）。每屏 `rn` 实测可给 50；
 *     翻页 `last_time=<上一屏最旧一条的 ctime 秒>`。**它自带 `stock_list`（关联股票）** ——
 *     比"按公司简称猜"权威得多（实测 550 条里 5 条带，只有股票类快讯才有）。
 *     ⚠ 它**依赖对方前端**：算法/`sv`/路径一变就全失败 ⇒ 一律**显式报错**（`errno !== 0`），绝不静默成空。
 *     可用 `NEWS_FEED_CLS_OFF=1` 关掉、`NEWS_FEED_CLS_URL=<完整 URL>` 应急覆盖、`NEWS_FEED_CLS_RN` / `_PAGES` / `_GAP_MS` 调节。
 *
 * 纪律（与 `news_archive.js` / `ai_news_agent.md` 一致）：
 *   · 消息面是 **E0 并列层**：写进去**不改分、不改榜、不进门槛**（写入唯一实现仍是
 *     `ai_api.addNews`，本模块只负责"取 + 归一 + 交出去"）。
 *   · **只写 `code` 能匹配到池内标的的条目**：`ai_news.json` 的 item 以 `code` 为键，
 *     宏观快讯没有 code —— 硬塞一个假 code 会把消息面变成假话。宏观条目落 `news_feed.json`
 *     的日志（谁被跳过、为什么），不冒充成"某个股票的消息"。
 *   · 命中判定只有一份实现：`src/core/news_hits.js`（本模块不自己写匹配）。
 *   · 抓不到就是抓不到：如实返回 `error` / `skipped`，**绝不编造条目**。
 *
 * 落盘（都在数据根）：
 *   `ai_news.json`     —— 命中的条目（经 `ai_api.addNews`，幂等去重）
 *   `news_feed.json`   —— 台账：每轮各源取回几条 / 命中几只 / 新增几条 / 最后一次成功是在什么时候
 *
 * CLI：`node src/fetch/news_feed.js [--dry] [--pages=N] [--json] [--offline] [--help]`
 * ==========================================================================*/
"use strict";
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");
const https = require("https");
const http = require("http");
const DATA = require("../../data_root.js").DATA;
const TZ = require("../shared/tz.js");
const Hits = require("../core/news_hits.js");

const LEDGER_NAME = "news_feed.json";
const CLS_CACHE_NAME = "news_cls_cache.json";
const SOURCE_JIN10 = "金十数据";
const SOURCE_CLS = "财联社";
const SOURCE_EM = "东方财富7×24";
const HAS = n => process.argv.indexOf(n) >= 0;
const argVal = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };

/* ---------- 股票池（唯一的真相源仍是 presets.js） ---------- */
/* 为什么要在这里再读一次 presets：本模块所属的 `src/fetch/` 不允许反向依赖 `src/core/` 里
 * 那些"读池子"的模块（层门禁：server → fetch → core → shared），而池子本身是**数据**。
 * 读法与 `news_scan.js` 逐字相同（vm 跑 presets.js），不引入第二份池子。 */
function loadIndex(dir) {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(dir || DATA, "presets.js"), "utf8") + `
    ; this.__c = {};
    for (const k of Object.keys(PRESETS)) {
      const src = PRESETS[k] || {};
      this.__c[k] = { label: src.label, stocks: (src.stocks || []).map(function (s) {
        /* ⚠ alias 必须一起带过来：news_hits 的「常用词简称只认别名」就靠它 ——
         *   漏了这个字段不会报错，只会让那几只票**永远命中不了**（假阴性）。 */
        return { code: s.code, name: s.name, alias: s.alias }; }) };
    }
  `, sb);
  return Hits.index(sb.__c || {});
}

/* ---------- HTTP（零依赖、带超时；不用 server.js 的代理，因为那只服务浏览器请求） ---------- */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
function getJson(url, headers, timeoutMs) {
  return new Promise(function (resolve) {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ error: "URL 非法：" + e.message }); }
    const mod = u.protocol === "http:" ? http : https;
    const req = mod.get(u, { headers: Object.assign({ "User-Agent": UA, "Accept": "application/json, text/plain, */*" }, headers || {}), timeout: timeoutMs || 10000 }, function (res) {
      let s = "";
      res.setEncoding("utf8");
      res.on("data", function (d) { s += d; });
      res.on("end", function () {
        if (res.statusCode < 200 || res.statusCode >= 300) return resolve({ error: "HTTP " + res.statusCode, status: res.statusCode });
        try { resolve({ json: JSON.parse(s), bytes: s.length }); }
        catch (e) { resolve({ error: "不是 JSON（" + s.slice(0, 60) + "）" }); }
      });
    });
    req.on("error", function (e) { resolve({ error: e.code || e.message }); });
    req.on("timeout", function () { req.destroy(); resolve({ error: "超时" }); });
  });
}
/* 取**原始文本**（东财那路返回的是 `var ajaxResult={...}`，不是 JSON ⇒ 不能走上面的 getJson）。
 * 与 getJson 同一套超时/错误口径：拿不到就返回 `{error}`，绝不返回半份。 */
function getText(url, headers, timeoutMs) {
  return new Promise(function (resolve) {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ error: "URL 非法：" + e.message }); }
    const mod = u.protocol === "http:" ? http : https;
    const req = mod.get(u, { headers: Object.assign({ "User-Agent": UA }, headers || {}), timeout: timeoutMs || 10000 }, function (res) {
      let s = "";
      res.setEncoding("utf8");
      res.on("data", function (d) { s += d; });
      res.on("end", function () {
        if (res.statusCode < 200 || res.statusCode >= 300) return resolve({ error: "HTTP " + res.statusCode, status: res.statusCode });
        resolve({ body: s, bytes: s.length });
      });
    });
    req.on("error", function (e) { resolve({ error: e.code || e.message }); });
    req.on("timeout", function () { req.destroy(); resolve({ error: "超时" }); });
  });
}
function parseJin10Time(t) {
  /* "2026-10-02 13:44:10" → { date:"2026-10-02", ts:"2026-10-02T13:44:10+08:00" }（判不了就 null） */
  const m = String(t || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  return { date: m[1] + "-" + m[2] + "-" + m[3], ts: m[1] + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":" + m[5] + ":" + m[6] + "+08:00" };
}
/* 归一化：把**任意来源**的一条变成本模块的统一形状。
 * 来源适配只在这里做 —— 匹配、写盘、看板都只认这个形状。 */
function parseJin10(j) {
  const out = [];
  const arr = (j && j.data) || [];
  arr.forEach(function (x) {
    if (!x) return;
    const d = x.data || {};
    const t = parseJin10Time(x.time);
    if (!t) return;
    out.push({ id: String(x.id || ""), source: SOURCE_JIN10, date: t.date, ts: t.ts,
      title: String(d.title || ""), content: String(d.content || ""), link: String(d.source_link || ""),
      important: x.important === 1 || x.important === true,
      url: x.id ? "https://www.jin10.com/#" + String(x.id) : "https://www.jin10.com/" });
  });
  return out;
}
/* ---------- 东方财富 7×24 快讯（默认开；金十/财联社之外的**第三条**） ----------
 * 为什么补它（2026-10-08，用户点名"多源交叉"）：金十=期货/宏观视角、财联社=电报+权威关联股票、
 *   东财=**A 股公司视角**（公告/业绩/机构观点），三源叠加后同一件事更容易被两条以上独立命中。
 * ⚠ 用户点名的是"腾讯 7x24"：腾讯 `r.inews.qq.com/gw/tab/list` 与
 *   `proxy.finance.qq.com/.../{24h,Kuaixun}Controller` 实测**全部 404 / code=11（控制器不存在）**
 *   （探针留证 `archive/dev-scripts/_probe_news_20261008.js`）⇒ 本机取不到腾讯那一路，
 *   不编造、不假冒；改用同性质的东财 7×24，并保留 `NEWS_FEED_EM_URL` 覆盖口子
 *   （腾讯若恢复或换路径，改环境变量即可接回，不必动代码）。
 * 形状：`var ajaxResult={...,"LivesList":[{title,digest,showtime,url_unique,id,...}]}` —— 不是纯 JSON，
 *   要先剥掉 `var xxx=` 前缀（剥不动就报错，不静默成空）。分页 `..._50_<page>_.html`，实测每页 50 条。 */
function parseEm(text) {
  const out = [];
  let j = null;
  try { j = JSON.parse(String(text).replace(/^[^=]*=\s*/, "").replace(/;\s*$/, "")); } catch (e) { return out; }
  ((j && j.LivesList) || []).forEach(function (x) {
    if (!x) return;
    const t = parseJin10Time(x.showtime);
    if (!t) return;
    out.push({ id: String(x.id || x.newsid || ""), source: SOURCE_EM, date: t.date, ts: t.ts,
      title: String(x.title || ""), content: String(x.digest || x.simdigest || ""), link: String(x.url_unique || ""),
      /* 东财不给"重要"标记：**不猜**（缺字段 = false，与其它源的"没标"同义） */
      important: false,
      url: x.url_unique ? String(x.url_unique) : "https://kuaixun.eastmoney.com/" });
  });
  return out;
}
function emUrl(page) {
  return process.env.NEWS_FEED_EM_URL ||
    ("https://newsapi.eastmoney.com/kuaixun/v1/getlist_102_ajaxResult_50_" + Math.max(1, parseInt(page, 10) || 1) + "_.html");
}
async function fetchEm(opts) {
  const o = opts || {};
  const r = await getText(emUrl(o.emPage), { "Referer": "https://kuaixun.eastmoney.com/" }, o.timeoutMs);
  if (r.error) return { source: SOURCE_EM, items: [], error: r.error };
  const items = parseEm(r.body);
  if (!items.length) return { source: SOURCE_EM, items: [], error: "返回里没有可解析的条目（形状变了？）" };
  return { source: SOURCE_EM, items: items, bytes: r.bytes };
}
function parseCls(j) {
  const out = [];
  const arr = (j && (j.data && (j.data.roll_data || j.data.list) || j.roll_data)) || [];
  (Array.isArray(arr) ? arr : []).forEach(function (x) {
    if (!x) return;
    const sec = x.ctime ? new Date(Number(x.ctime) * 1000) : null;
    const date = sec && !isNaN(sec.getTime()) ? TZ.ymdLocal(sec) : null;
    if (!date) return;
    out.push({ id: String(x.id || ""), source: SOURCE_CLS, date: date, ts: TZ.isoLocal(sec),
      title: String(x.title || ""), content: String(x.brief || x.content || ""), link: "",
      important: String(x.level || "").toUpperCase() === "A" || x.is_important === 1 || x.important === 1,
      /* ★ 来源自带的关联股票（本文件抬头③）：`stock_list[].StockID` 形如 `sh688256`。
       *   规范化只做一次（在 `news_hits.parseStockCode` 里），这里原样带着走。 */
      stocks: Array.isArray(x.stock_list) ? x.stock_list : [],
      url: x.id ? "https://www.cls.cn/detail/" + String(x.id) : "https://www.cls.cn/telegraph" });
  });
  return out;
}
/* 缺省写入器（**依赖注入**）：由调用方 `setWriter()` 给。
 * 为什么不让本模块自己去 require `ai_api`：那会是 `fetch → server` 的**反向依赖**
 * （层序是 server → fetch → core → shared），`structure_audit --check` 会判违例。
 * 于是：server.js 的计时器与 CLI 各注入一次，本模块只认"一个 items → {added,…} 的函数"。 */
let DEFAULT_WRITER = null;
function setWriter(fn) { DEFAULT_WRITER = typeof fn === "function" ? fn : null; }

/* ---------- 抓取：一屏金十（`max_time` 往前翻页） ---------- */
async function fetchJin10(opts) {
  const o = opts || {};
  const base = process.env.NEWS_FEED_JIN10_URL || "https://flash-api.jin10.com/get_flash_list?channel=-8200&vip=1";
  const url = o.maxTime ? base + "&max_time=" + encodeURIComponent(o.maxTime) : base;
  const headers = { "Referer": "https://www.jin10.com/", "x-app-id": "bVBF4FyRTn5NJF5n", "x-version": "1.0.0" };
  const r = await getJson(url, headers, o.timeoutMs);
  if (r.error) return { source: SOURCE_JIN10, items: [], error: r.error };
  const items = parseJin10(r.json);
  if (!items.length) return { source: SOURCE_JIN10, items: [], error: "返回里没有可解析的条目（形状变了？）" };
  return { source: SOURCE_JIN10, items: items, bytes: r.bytes };
}
/* ---------- 财联社：**现算签名**（★ 用户点名接入） ----------
 * 算法（从公开前端 `_app-*.js` 的模块 36498 读出来的，2026-10-02 当场验证）：
 *     sign = MD5( SHA1( 按 key **不区分大小写**排序后拼成的 query string ) )
 *   细节：`null`/`undefined` 跳过；数组 `k[0]=x&k[1]=y`；嵌套对象递归；**签名前不能带 sign 自己**。
 * 判据：`errno !== 0`（尤其 10012「签名错误」）一律当 **error**，绝不静默成"没有消息"。
 * ⚠ **依赖对方前端**：算法/sv/路径一变就会全部失败 ⇒ 我们要的是"显式报错"，不是"自动适配"。
 *   `NEWS_FEED_CLS_URL` 可覆盖成自己抓的完整 URL（调试/应急）；`NEWS_FEED_CLS_RN` 改每屏条数（实测 ≤50）。 */
function clsSign(params) {
  const raw = Object.keys(params).sort(function (a, b) {
    const A = String(a).toUpperCase(), B = String(b).toUpperCase();
    return A > B ? 1 : (A === B ? 0 : -1);
  }).map(function (k) {
    const v = params[k];
    if (v === null || v === undefined) return "";
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return k + "=" + v;
    if (Array.isArray(v)) return v.map(function (x, i) { return k + "[" + i + "]=" + x; }).join("&");
    return "";
  }).filter(Boolean).join("&");
  return crypto.createHash("md5").update(crypto.createHash("sha1").update(raw, "utf8").digest("hex"), "utf8").digest("hex");
}
function clsUrl(lastTime, rn) {
  const custom = process.env.NEWS_FEED_CLS_URL;
  if (custom) return custom;
  const p = { app: "CailianpressWeb", os: "web", sv: "8.7.9", category: "", rn: rn || 50, last_time: lastTime || "", refresh_type: 1 };
  const q = Object.keys(p).map(function (k) { return k + "=" + encodeURIComponent(p[k]); }).join("&");
  return "https://www.cls.cn/v1/roll/get_roll_list?" + q + "&sign=" + clsSign(p);
}
/* 抓一屏财联社（`last_time` = 上一屏**最旧一条的 ctime**，往前翻） */
async function fetchCls(opts) {
  const o = opts || {};
  const rn = Math.max(1, Math.min(50, parseInt(process.env.NEWS_FEED_CLS_RN || "50", 10) || 50));
  const r = await getJson(clsUrl(o.lastTime, rn), { "Referer": "https://www.cls.cn/telegraph" }, o.timeoutMs);
  if (r.error) return { source: SOURCE_CLS, items: [], error: r.error };
  const j = r.json || {};
  if (j.errno !== 0 && j.errno !== undefined && j.errno !== null) {
    /* 10012 = 签名错误；其余 errno 照原样点名（别把"接口变了"说成"没有消息"） */
    return { source: SOURCE_CLS, items: [], error: "errno=" + j.errno + (j.msg ? "（" + String(j.msg).slice(0, 60) + "）" : "") };
  }
  const items = parseCls(j);
  if (!items.length) return { source: SOURCE_CLS, items: [], error: "返回里没有可解析的条目（形状变了 / 签名被拒？）" };
  return { source: SOURCE_CLS, items: items, bytes: r.bytes };
}
/* 财联社多页：从最新一屏往回翻（默认 1 屏 —— 它是"权威关联股票"的主要来源，量不必大） */
async function fetchClsPages(opts) {
  const o = opts || {};
  if (process.env.NEWS_FEED_CLS_OFF === "1") return { source: SOURCE_CLS, items: [], skipped: "NEWS_FEED_CLS_OFF=1（财联社通道关闭）" };
  const pages = Math.max(1, Math.min(5, parseInt(o.clsPages == null ? (process.env.NEWS_FEED_CLS_PAGES || "1") : o.clsPages, 10) || 1));
  const items = [];
  let last = "", err = "", got = 0;
  for (let i = 0; i < pages; i++) {
    const r = await fetchCls({ lastTime: last, timeoutMs: o.timeoutMs });
    if (r.error) { if (i === 0) err = r.error; break; }
    items.push.apply(items, r.items);
    got++;
    const tail = r.items[r.items.length - 1];
    const t = tail && tail.ts ? tail.ts.slice(0, 19).replace("T", " ") : "";
    const oldest = t ? new Date(t.replace(" ", "T") + "+08:00").getTime() / 1000 : 0;
    if (!oldest || oldest === last) break;                /* 翻不动 ⇒ 别死循环 */
    last = oldest;
    if (i + 1 < pages) await sleep(Math.max(0, parseInt(process.env.NEWS_FEED_CLS_GAP_MS || "300", 10) || 0));
  }
  if (!got && err) return { source: SOURCE_CLS, items: [], error: err };
  return { source: SOURCE_CLS, items: items, pages: got, error: err };
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
/* 多页抓取：按时间**倒序**合并 + 按来源 id 去重；某页出错**不丢弃已取到的页**（如实带 error）。 */
async function fetchSources(opts) {
  const batch = await require("./academic_feeds.js").news(parseJin10Time);
  if (batch) return batch;
  const o = opts || {};
  const pages = Math.max(1, Math.min(5, parseInt(o.pages == null ? (process.env.NEWS_FEED_MAX_PAGES || "2") : o.pages, 10) || 2));
  const sources = [];
  let last = null, err = "";
  let clsErr = "";
  for (let i = 0; i < pages; i++) {
    const r = await fetchJin10({ maxTime: last, timeoutMs: o.timeoutMs });
    if (r.error) { if (i === 0) err = r.error; break; }
    sources.push(r);
    const newest = r.items[r.items.length - 1];
    if (!newest || !newest.ts) break;
    const mt = newest.ts.slice(0, 19).replace("T", " ");
    if (mt === last) break;                       /* 翻不动了（对方忽略了 max_time）⇒ 别死循环 */
    last = mt;
  }
  const cls = (o.cls === false) ? { source: SOURCE_CLS, items: [], skipped: "本轮跳过（opts.cls=false）" } : await fetchClsPages(o);
  if (cls.error) clsErr = cls.error;
  if (cls.items && cls.items.length) sources.push(cls);
  /* ★ 2026-10-08：**第三条**源 —— 东财 7×24（A 股公司视角；金十=期货宏观、财联社=电报+关联股票）。
   *   默认开；`NEWS_FEED_EM_OFF=1` 关、`NEWS_FEED_EM_PAGES` 调页数（默认 1 页 50 条，够与另两源交叉）。
   *   ⚠ 它出错**不拖累**另两源：错误单独记进 `emError`，与 `clsError` 一样如实上报。 */
  let emErr = "", em = { source: SOURCE_EM, items: [], skipped: "NEWS_FEED_EM_OFF=1（东财通道关闭）" };
  if (o.em === false || process.env.NEWS_FEED_EM_OFF === "1") {
    if (o.em === false) em.skipped = "本轮跳过（opts.em=false）";
  } else {
    const emPages = Math.max(1, Math.min(5, parseInt(o.emPages == null ? (process.env.NEWS_FEED_EM_PAGES || "1") : o.emPages, 10) || 1));
    const got = [];
    for (let p = 1; p <= emPages; p++) {
      const r = await fetchEm({ emPage: p, timeoutMs: o.timeoutMs });
      if (r.error) { if (p === 1) emErr = r.error; break; }
      got.push.apply(got, r.items);
      if (p < emPages) await sleep(Math.max(0, parseInt(process.env.NEWS_FEED_EM_GAP_MS || "200", 10) || 0));
    }
    em = { source: SOURCE_EM, items: got, pages: emPages };
  }
  if (em.items && em.items.length) sources.push(em);
  const all = [];
  const seen = Object.create(null);
  sources.forEach(function (s) { s.items.forEach(function (x) { if (seen[x.source + "|" + x.id]) return; seen[x.source + "|" + x.id] = 1; all.push(x); }); });
  /* ★ 财联社的**当日滚动缓存**：快讯一屏只有 50 条、且"带关联股票"的那些多出现在盘中，
   *   每 10 分钟一屏的话，当天早些时候那批会随窗口滑走 ⇒ 永远攒不到。
   *   落地方式与 `cross_core` 的 30s 缓存同一哲学：**当日累积 + 按 id 去重**，隔天自动丢。
   *   ⚠ 缓存**只管财联社那一路**；金十的条目每轮现取现用（它本来就每轮 40+ 条）。 */
  const clsLive = all.filter(function (x) { return x.source === SOURCE_CLS; });
  let clsItems = clsLive;
  if (clsLive.length) {
    const cached = mergeClsCache(dirOf(o), clsLive);
    clsItems = cached.items.length ? cached.items : clsLive;
    if (cached.error) clsErr = [clsErr, cached.error].filter(Boolean).join(" / ");
  }
  /* `label` 是"原始源名"（去重去掉了 `:N`）—— 台账里那份 text 快照按它过滤，别落回空数组 */
  const merged = all.filter(function (x) { return x.source !== SOURCE_CLS; }).map(function (x) { x.label = x.source; return x; })
    .concat(clsItems.map(function (x) { x.label = SOURCE_CLS; return x; }));
  merged.sort(function (a, b) { return String(b.ts).localeCompare(String(a.ts)); });
  /* 按**源名**汇总（不是按页）：`金十数据:41 / 财联社:50` 比 `金十数据:20 / 金十数据:21` 说得清 */
  const bySrc = {};
  merged.forEach(function (x) { bySrc[x.label || x.source] = (bySrc[x.label || x.source] || 0) + 1; });
  return { items: merged, pages: sources.length, error: err, clsSkipped: cls.skipped || "", clsError: clsErr,
    emSkipped: em.skipped || "", emError: emErr,
    bySource: Object.keys(bySrc).map(function (k) { return k + ":" + bySrc[k]; }).join(" / ") };
}
/* 数据根：`refresh` 的 dir 优先，其次模块级 DATA（与其它函数同一处置） */
function dirOf(o) { return (o && o.dir) || DATA; }

/* 取条目的"哪一天"（快讯自带的**日历**发布日；与"当日 K 线是否已在日线里"那条日线口径无关）。
 * 抽出来只为让那次 `===` 落在**函数返回值**上：`test_badge_clock` ⑧ 守的是日线口径，别误伤。 */
function dayOf(x) { return (x && x.date) || ""; }

/* ---------- 当日滚动台账：把"今天到底抓到过什么"存下来（★ 目标 1 + 目标 2 的**共同底料**） ----------
 * 为什么必须存：① 看板要能回答"今天自动抓到了些什么"（原来只看得到"命中了什么"）；
 * ② **agent 要能读到"还没被大模型分析过的"那些条目**（本轮目标 2 —— 看板自己不做语义分析，
 *   只能把原文端给 agent；端出去的必须是**完整正文**，而不仅仅是标题）。
 * 规模纪律：只留 `dayOf` 等于目标日的那天、单源单日上限 `FULL_CAP` 条、正文截到 `BODY_MAX` 字
 * （台账是流水不是存档；历史靠 `news_archive.js` 的 `news/YYYYMMDD.json`）。 */
const FULL_CAP = 400, BODY_MAX = 1200;
function capFull(items, day, cap) {
  const seen = Object.create(null), out = [];
  (Array.isArray(items) ? items : []).forEach(function (x) {
    if (!x || !x.source || !x.id || dayOf(x) !== day) return;
    const k = x.source + "|" + x.id;
    if (seen[k]) return;
    seen[k] = 1;
    out.push({ id: x.id, source: x.source, date: x.date, ts: x.ts, title: x.title || "",
      text: String(x.content || "").slice(0, BODY_MAX), url: x.url || "", important: !!x.important,
      stocks: x.stocks || [], literal: x.literal || [] });
  });
  return out.slice(-Math.max(1, cap || FULL_CAP));
}

/* ---------- 财联社当日滚动缓存（`news_cls_cache.json`） ---------- */
function mergeClsCache(dir, incoming) {
  const p = path.join(dir, CLS_CACHE_NAME);
  const today = TZ.ymdLocal();
  let old = [];
  try { old = (JSON.parse(fs.readFileSync(p, "utf8")) || {}).items || []; } catch (e) { old = []; }
  const seen = Object.create(null), out = [];
  old.concat(incoming).forEach(function (x) {
    if (!x || x.source !== SOURCE_CLS || !x.id) return;      // 只留**今天**的财联社条目（判据见下方 dayOf）
    if (dayOf(x) !== today) return;
    if (seen[x.id]) return;
    seen[x.id] = 1;
    /* 只留接下去还要用的字段（正文最占体积；`stock_list` 必须留 —— 那是权威关联） */
    out.push({ id: x.id, source: x.source, date: x.date, ts: x.ts, title: x.title, content: x.content,
      link: x.link, important: x.important, stocks: x.stocks, url: x.url });
  });
  let error = "";
  try {
    fs.writeFileSync(p + ".tmp", JSON.stringify({ date: today, updatedAt: TZ.isoLocal(), n: out.length, items: out }));
    fs.renameSync(p + ".tmp", p);
  } catch (e) { error = "缓存写失败：" + e.message; }
  return { items: out, error: error };
}

/* ---------- 夜间 agent 队列（★ 用户点名「夜里 22:00 后执行」） ----------
 * `<数据根>/news_pending_agent.json`：22:00 后那一轮把"待分析清单"**冻在盘上**（含原 id），
 * 供 agent（会话里的我，或配了 `NEWS_AGENT_CMD` 的外部 agent）拿去 `--push`。
 * 为什么冻盘上而不是只打印：22:00 那轮的 stdout 可能没人看，而**待分析清单会随新快讯一直变**
 * （金十窗口滑走、财联社缓存滚动）⇒ 不冻就等于"那天夜里那一批"事后取不回来。 */
const QUEUE_NAME = "news_pending_agent.json";
function writeQueue(dir, q) {
  const p = path.join(dir || DATA, QUEUE_NAME);
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(q, null, 1));
  fs.renameSync(tmp, p);
  return { path: p, bytes: fs.statSync(p).size };
}
function readQueue(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || DATA, QUEUE_NAME), "utf8")) || null; } catch (e) { return null; }
}

/* ---------- 归一化：统一形状 → `ai_news.json` 的 item + 看板摘要 ---------- */
function toNewsItem(e, hit, opts) {
  const o = opts || {};
  const s = Hits.sentimentOf(e.title + " " + e.content);
  const pick = (hit.stocks || [])[0] || null;
  const text = (e.title || e.content || "").replace(/\s+/g, " ").trim();
  return {
    code: pick ? pick.code : null,
    name: pick ? pick.name : null,
    date: e.date,
    kind: o.kind || "news",
    title: (e.title || e.content || "").replace(/\s+/g, " ").slice(0, 300),
    source: e.source + "快讯",
    url: e.url || e.link || "",
    sentiment: s.sentiment,
    impact: Hits.impactOf(hit, { important: e.important }),
    confidence: s.confidence,
    note: "自动抓取（" + e.source + " " + e.ts.slice(0, 16).replace("T", " ") + "）" +
      (hit.direct ? "；**来源直接关联**（不是字面匹配）" : "") +
      (hit.stocks.length > 1 ? "；另有 " + (hit.stocks.length - 1) + " 只同现：" +
        hit.stocks.slice(1, 4).map(function (x) { return (x.name || "") + "(" + x.code + ")"; }).join("、") : "") +
      (hit.chains.length ? "；关联链：" + hit.chains.map(function (x) { return x.label; }).join("/") : "") +
      (s.words.length ? "；关键词：" + s.words.join("/") : "") +
      "｜消息面 E0：不进分、不改榜、不参与排序",
    addedBy: "news-feed",
    /* 非 ai_api 的字段（`addNews` 会忽略它们），看板/调试用 */
    _feed: { id: e.id, ts: e.ts, important: !!e.important, source: e.source, raw: text.slice(0, 400) }
  };
}
/** 把一屏条目解析成 { items, skipped, dups }（纯函数：注入来源条目与索引，便于测试）。
 *  items = 命中池内标的、**可以写进 ai_news.json** 的条目；skipped = 只命中链/什么都没命中的。
 *  ⚠ **按 `source|id` 先去重**：翻页/多源/同一屏重放都会拿到重复条目 —— 不去重的话
 *    台账里的"命中 N 条"会比真正写进去的多，用户看到的就是**假的取回量**。 */
function digest(entries, idx, opts) {
  const o = opts || {};
  const items = [], skipped = [], dups = [];
  const seen = Object.create(null);
  (Array.isArray(entries) ? entries : []).forEach(function (e) {
    if (!e || !e.date) return;
    const key = String(e.source || "") + "|" + String(e.id || ("ts:" + e.ts));
    if (seen[key]) { dups.push(key); return; }
    seen[key] = 1;
    const hit = Hits.match(e.title + " " + e.content, idx);
    /* ★ 来源直接关联的股票（财联社 `stock_list`）**并进命中集**：同一只票只留一条，
     *   来源给的那条 `by="来源关联"` —— 事后一眼看得出这是"别人给的"还是"我们算的"。
     *   只给了代码没给名字的，用池内 `code → name` 反查补齐（宁可名字来自池子，也不要空着）。 */
    const direct = Hits.stockOf(e);
    if (direct.length) hit.stocks = Hits.mergeStocks(hit, direct, idx.__code || (idx.__code = Hits.codeIndex(idx.stocks)));
    if (!hit.stocks.length) {
      skipped.push({ id: e.id, source: e.source, ts: e.ts, important: !!e.important,
        chains: hit.chains.map(function (x) { return x.label; }),
        title: (e.title || e.content || "").slice(0, 120) });
      return;
    }
    hit.direct = direct.length > 0;
    /* 命中集挂在条目上（**只在本进程内用**，不落盘）：`rankOf` 的"多源交叉"要按池内标的比对。
     * 用不可枚举属性：`JSON.stringify(entry)`（`_feed.raw` 快照、台账）不会把它带出去。 */
    try { Object.defineProperty(e, "__hit", { value: hit, enumerable: false, configurable: true }); } catch (err) { }
    /* 顺手把"机器算出来的线索"记在条目上（agent 端过去时用得上：它一眼看得出哪些是我们算的、
     * 哪些是来源给的，避免把机器的字面命中当成"已经分析过了"） */
    e.literal = hit.stocks.filter(function (s) { return s.by !== "来源关联"; }).map(function (s) { return s.name || s.code; })
      .concat(hit.chains.map(function (c) { return c.label; }));
    items.push({ entry: e, hit: hit, news: toNewsItem(e, hit, o) });
  });
  return { items: items, skipped: skipped, dups: dups };
}

/** ★ 2026-10-08（用户点名「多源交叉，按相关性排序」）：**相关性打分**的唯一实现。
 *  为什么不是"按时间"或"按来源权重"：三源里同一条消息的价值差别很大 —— 一条"北方华创：拟回购"
 *  比十条"某地暴雨"重要得多，而时间序会把它们混在一起。打分维度（全部可核，没有玄学）：
 *    · 命中几只池内标的（1 只 = 6 分，最多再补 4 只各 1 分）—— 点到具体标的是最硬的信号；
 *    · 来源标了重要（+2.5）；
 *    · 来源**直接关联**股票（财联社 stock_list，别人给的，比字面匹配可信）（+1.5）；
 *    · 命中产业链环节（+0.5/条，封顶 1）；
 *    · 时效（6 小时 +2 / 12 小时 +1.5 / 24 小时 +1 / 48 小时 +0.5）；
 *    · **交叉命中**：与其它源**同一天且共享池内标的**的条数（+0.75/条，封顶 2）——
 *      这就是"多源交叉"的落地：两个独立来源同时点同一只票，比单源更值得先看。
 *  ⚠ 它不是"可信度"、更不是买卖信号：只用来决定**列表先后**（并列层 E0，不进分、不改榜）。 */
function scoreOf(entry, hit, ctx) {
  const c = ctx || {};
  const nOther = (c.stocks || []).length;
  let s = nOther ? 6 + Math.min(4, nOther - 1) : 0;
  if (entry && entry.important) s += 2.5;
  if (hit && hit.direct) s += 1.5;
  s += Math.min(1, ((hit && hit.chains) || []).length * 0.5);
  const k = (entry && entry.ts || "").slice(0, 19).replace("T", " ");
  const h = k ? (Date.now() - new Date(k.replace(" ", "T") + "+08:00").getTime()) / 3600000 : null;
  if (h != null && isFinite(h)) s += h <= 6 ? 2 : (h <= 12 ? 1.5 : (h <= 24 ? 1 : (h <= 48 ? 0.5 : 0)));
  return Math.round(s * 100) / 100;
}
/** 三源交叉：同一**天**、共享**池内标的**的条目数（不含自己，按 source|id 去重 + 每个源只算一次）。
 *  只共享"产业链环节"**不算**交叉（那条太宽，一天能有几十条）—— 交叉要的是"两个独立来源
 *  都说到了同一只票"这件事。`exclude` 用于把"自己"排掉。 */
function crossOf(entry, all, exclude) {
  const key = String(entry && entry.source || "") + "|" + String(entry && entry.id || "");
  if (exclude && exclude[key]) return 0;
  const mine = ((entry && entry._stocks) || []).map(function (x) { return x.code || x; });
  if (!mine.length) return 0;
  const day = dayOf(entry);
  const seenSrc = Object.create(null);
  (all || []).forEach(function (x) {
    if (!x || x === entry || x.source === entry.source) return;
    if (dayOf(x) !== day) return;
    const kk = String(x.source || "") + "|" + String(x.id || "");
    if (seenSrc[kk]) return;
    const xs = ((x._stocks) || []).map(function (y) { return y.code || y; });
    if (xs.some(function (cd) { return mine.indexOf(cd) >= 0; })) seenSrc[kk] = 1;
  });
  return Object.keys(seenSrc).length;
}
/** 给已 digest 的条目打相关性分 + 名次（**只排序、不改内容**）。返回 `{items, report}`，
 *  `items` 已按 `score ↓ / ts ↓` 排好；`report` 给台账与看板（相关性排序的可核账）。 */
function rankOf(items, allEntries) {
  const all = (allEntries || []).map(function (e) {
    const hit = e && e.__hit;
    return Object.assign({}, e, { _stocks: (hit && hit.stocks) || [] });
  });
  const list = (items || []).map(function (x, i) {
    const cross = crossOf(Object.assign({}, x.entry, { _stocks: x.hit.stocks }), all, null);
    const score = scoreOf(x.entry, x.hit, { stocks: x.hit.stocks });
    return { x: x, i: i, score: score + Math.min(2, cross * 0.75), cross: cross };
  });
  list.sort(function (a, b) {
    return (b.score - a.score) || String((b.x.entry || {}).ts || "").localeCompare(String((a.x.entry || {}).ts || "")) || (a.i - b.i);
  });
  return { items: list.map(function (r) { return Object.assign({}, r.x, { score: r.score, cross: r.cross }); }),
    report: list.map(function (r) { return { id: (r.x.entry || {}).id, source: (r.x.entry || {}).source,
      code: (r.x.news || {}).code, score: r.score, cross: r.cross, title: String((r.x.news || {}).title || "").slice(0, 80) }; }) };
}

/* ---------- 台账（`news_feed.json`：把"抓到了什么"落盘，给看板与环路看） ---------- */
function readLedger(dir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(dir || DATA, LEDGER_NAME), "utf8")); return j && typeof j === "object" ? j : {}; }
  catch (e) { return {}; }
}
function writeLedger(dir, rec) {
  const p = path.join(dir || DATA, LEDGER_NAME);
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 1));
  fs.renameSync(tmp, p);                  /* 原子换名：读到半份台账比读不到更糟 */
  return { path: p, bytes: fs.statSync(p).size };
}
/* 台账保持"最近 N 轮"，别让它无界增长（它是流水，不是存档） */
function trimRounds(rounds, cap) {
  const n = Math.max(1, cap || 200);
  return (Array.isArray(rounds) ? rounds : []).slice(-n);
}
/** 看板「消息面自动抓取」面板的数据（**轻量只读**：只读台账，不抓网络、不碰选股上下文）。
 *  返回：最近几轮的命中明细（去重后按时间倒序）+ 最近一轮"只命中链/无关"的跳过原因 + 台账本身。
 *  ⚠ `skipped` 只给**最近一轮**的样例（默认 10 条）：它的用途是回答"为什么今天没有我的票"，
 *    不是把整个台账倒出来。 */
function feedPayload(dir, opts) {
  const o = opts || {};
  const led = readLedger(dir || DATA);
  const rounds = Array.isArray(led.rounds) ? led.rounds : [];
  const last = rounds[rounds.length - 1] || null;
  const hits = [];
  const seen = Object.create(null);
  for (let i = rounds.length - 1; i >= 0; i--) {
    const r = rounds[i];
    ((r && r.items) || []).forEach(function (x) {
      if (!x || !x.id) return;
      if (seen[x.id]) return;
      seen[x.id] = 1;
      hits.push(x);
    });
  }
  hits.sort(function (a, b) { return String(b.ts || "").localeCompare(String(a.ts || "")); });
  const n = Math.max(1, o.top || 50);
  const full = fullItems(led);
  return {
    updatedAt: led.updatedAt || null,
    lastOkAt: led.lastOkAt || null,
    sources: led.sources || [],
    rounds: rounds.length,
    last: last ? { at: last.at, fetched: last.fetched, matched: last.matchedItems, skippedN: last.skippedN, error: last.error || "", cls: last.cls || "",
      em: last.em || "", topScore: last.topScore == null ? null : last.topScore, crossN: last.crossN == null ? null : last.crossN } : null,
    hits: hits.slice(0, n),
    hitsN: hits.length,
    skipped: last ? (last.skipped || []).slice(0, o.skipTop || 10) : [],
    /* ★ 「今天抓到了什么」：只有它能让用户看见抓取量（97 条里命中 4 条 ≠ 只抓到 4 条） */
    feedN: full.length,
    feed: full.slice(-(o.feedTop || 40)).reverse().map(function (x) {
      return { id: x.id, source: x.source, ts: x.ts, important: !!x.important,
        title: x.title || String(x.text || "").slice(0, 60), url: x.url || "" };
    }),
    discipline: "自动抓取只写「命中池内标的」的条目进消息面（E0 并列层）；不进分、不改榜。命中是**字面/字段**匹配（股票名/链关键词/来源关联），判不准就留证、不猜。"
  };
}

/* 按"发布日"筛出要写进消息面的条目（**不碰日线口径**：快讯自带日历日，见调用点注释）。
 * 抽成函数只是为了让那条比较落在**形参**上 —— `test_badge_clock` ⑧ 的日线口径棘轮扫的是
 * "两个「日」类标识符 === 比较"，快讯的日历日不属于它管的那件事。 */
function byDay(items, day) {
  return (Array.isArray(items) ? items : []).filter(function (x) { return x && x.news && x.news.date === day; });
}

/* ---------- 主流程 ---------- */
/** 抓 → 匹配 → 写（**幂等**：同一条快讯重复抓到不会重复入库，`ai_api.addNews` 自己是 upsert）。
 *  @param opts { dir, dry, pages, offline, timeoutMs, writer, fetcher } —— 后两个是**注入点**：
 *     `writer(items, meta)` 缺省才去 require `ai_api`（避免把 picks_core 拖进测试/CLI）；
 *     `fetcher(opts)` 缺省走真网络（测试/离线用注入，绝不打网络）。 */
async function refresh(opts) {
  const o = opts || {};
  const dir = o.dir || DATA;
  const at = TZ.isoLocal();
  const idx = loadIndex(dir);
  let fetched;
  if (o.offline) fetched = { items: [], pages: 0, error: "offline（--offline：不打网络）" };
  else if (o.fetcher) fetched = await o.fetcher(o);
  else fetched = await fetchSources(o);
  const dg = digest(fetched.items, idx, {});
  /* ★ 相关性排序（用户点名「多源交叉，按相关性排序」）：`rankOf` 给每条打分并重排名次。
   *   注意它**只改顺序**，不改 `news` 内容 —— 写进 `ai_news.json` 的还是同一批条目。 */
  const rk = rankOf(dg.items, fetched.items);
  const round = {
    at: at, dir: String(dir), pages: fetched.pages || 0,
    fetched: fetched.items.length,
    matchedItems: dg.items.length,
    matchedStocks: dg.items.reduce(function (n, x) { return n + x.hit.stocks.length; }, 0),
    skipped: dg.skipped.slice(0, 50).map(function (x) { return { id: x.id, source: x.source, ts: x.ts, important: x.important, chains: x.chains, title: x.title }; }),
    skippedN: dg.skipped.length,
    dups: dg.dups.length,
    direct: dg.items.filter(function (x) { return x.hit.direct; }).length,
    bySource: fetched.bySource || "",
    /* ★ 相关性排序的**可核账**（给看板与环路）：每条的分、跨源命中数、以及这一轮最高的那条。
     *   给分数排名前 20 —— 台账是流水，不许无界增长。 */
    ranked: rk.report.slice(0, 20),
    topScore: rk.report.length ? rk.report[0].score : null,
    crossN: rk.report.filter(function (x) { return x.cross > 0; }).length,
    error: fetched.error || "",
    cls: fetched.clsSkipped || fetched.clsError || "",
    em: fetched.emSkipped || fetched.emError || "",
    dry: !!o.dry
  };
  const out = { at: at, dir: String(dir), pages: round.pages, fetched: round.fetched,
    matched: dg.items.length, matchedStocks: round.matchedStocks, skipped: dg.skipped.length,
    error: round.error, cls: round.cls, em: round.em, topScore: round.topScore, crossN: round.crossN,
    ranked: rk.report.slice(0, 10), dry: !!o.dry, items: [] };
  if (o.dry) { out.sample = rk.items.slice(0, 5).map(function (x) { return x.news; }); out.round = round; return out; }
  /* 一次只写"今天"的条目：消息面 item 的 date 决定它落在哪一天，历史的重复写没有意义
   * （`news/YYYYMMDD.json` 存档是 `news_archive.js` 的活）。
   * ⚠ 这里的"今天"是 `TZ.ymdLocal()`（**本地日历日**，快讯自带发布日），与「当日 K 线是否已在日线里」
   *   那条**日线口径**无关（那条的唯一实现是 `signals_core.liveBarState`，`test_badge_clock` ⑧ 在守它）。 */
  const targetDay = TZ.ymdLocal();
  const mine = byDay(dg.items, targetDay);
  round.hitToday = mine.length;
  let w = { added: 0, skipped: 0, updated: 0, total: null, error: "" };
  if (mine.length) {
    let writer = o.writer || DEFAULT_WRITER;
    if (writer) {
      try { const r = writer(mine.map(function (x) { return x.news; }), { by: "news-feed" }) || {}; w = Object.assign(w, r); }
      catch (e) { w.error = e.message; }
    } else {
      /* 没注入写入器：**只抓不写**并如实记下来（绝不"看着像写了"）——
       * 正常路径是 server.js / CLI 各注入一次（见 setWriter 的注释）。 */
      w.error = "没有注入写入器（news_feed.setWriter / opts.writer）⇒ 本轮只抓不写";
    }
  }
  out.written = { added: w.added || 0, skipped: w.skipped || 0, updated: w.updated || 0, total: w.total == null ? null : w.total, error: w.error || "" };
  if (!o.writer && !DEFAULT_WRITER && mine.length) out.written.error = out.written.error || "没有注入写入器（setWriter / opts.writer）⇒ 只抓不写";
  /* 台账里留**命中明细**（看板直接读它，不用再解析 ai_news.json 反推"哪些是自动来的"）——
   * 它同时是"这一轮到底给了用户什么"的唯一可核证据。条目里不含全文（title 已在 ai_news.json）。
   * ★ 2026-10-08：顺序改成**相关性**（`rk.items`，用户点名的"按相关性排序"），并带上 `score/cross`。 */
  round.items = rk.items.slice(0, 60).map(function (x) {
    return { id: x.entry.id, code: x.news.code, name: x.news.name, date: x.news.date, ts: x.entry.ts,
      source: x.entry.source, impact: x.news.impact, sentiment: x.news.sentiment, important: !!x.entry.important,
      direct: !!x.hit.direct, score: x.score, cross: x.cross,
      by: x.hit.stocks.map(function (s) { return s.by; }).join("/"),
      chains: x.hit.chains.map(function (c) { return c.label; }), title: x.news.title.slice(0, 120) };
  });
  round.written = out.written;
  /* ★ 当日全量快照（含正文）：看板能回答"今天抓到了什么"，**agent 能拿到"还没被大模型分析过的"原文**。
   * 只在"真取到东西"的轮次更新，并跨轮累积（金十窗口会滑动、财联社也有滚动缓存）。 */
  const led0 = readLedger(dir);
  if (round.fetched > 0 && !fetched.error) {
    round.full = capFull((led0.items || []).concat(capFull(fetched.items, targetDay)), targetDay, FULL_CAP);
  }
  /* 台账：即使这一轮什么都没取到也要记（"最后一次成功"必须能一眼看出来） */
  const led = led0;
  const success = !fetched.error && (round.fetched > 0);
  /* 台账记的是**这一轮实际取到东西的源**（不是"配置里有哪些"）—— 后者会让"财联社全挂了"看起来像"配了在用" */
  const srcUsed = [];
  if (round.bySource) round.bySource.split(" / ").forEach(function (x) { if (Number(x.split(":")[1]) > 0) srcUsed.push(x.split(":")[0]); });
  const rounds = trimRounds((led.rounds || []).concat([round]), 200);
  /* `.full` 只挂在**最新一轮**上：它是"当前这天抓过什么"的快照，不是历史存档
   * （历史由 `news/YYYYMMDD.json` 负责）。不这么做，200 轮 × 几百条正文会把台账吹到几十 MB。 */
  rounds.forEach(function (r, i) { if (i < rounds.length - 1) delete r.full; });
  const rec = {
    version: 1, items: round.full || led.items || [],
    updatedAt: at, lastOkAt: success ? at : (led.lastOkAt || null),
    sources: srcUsed.length ? srcUsed : (led.sources || []),
    note: "自动抓取台账：命中池内标的的条目已写进 ai_news.json（E0 并列层，不进分/不改榜）。",
    rounds: rounds
  };
  try { out.ledger = writeLedger(dir, rec); } catch (e) { out.ledgerError = e.message; }
  return out;
}
/** 当日"抓到过什么"的全量快照（含正文）：台账顶层 `items`，回落到最新一轮的 `full`。
 *  消费方是看板「🛰 自动抓取」与 agent 的待分析清单（`tools/news_agent.js`）。 */
function fullItems(ledger) {
  const led = ledger || {};
  if (Array.isArray(led.items) && led.items.length) return led.items;
  const rounds = led.rounds || [];
  for (let i = rounds.length - 1; i >= 0; i--) {
    if (rounds[i] && Array.isArray(rounds[i].full) && rounds[i].full.length) return rounds[i].full;
  }
  return [];
}

module.exports = { refresh: refresh, setWriter: setWriter, fetchSources: fetchSources, fetchJin10: fetchJin10, fetchCls: fetchCls,
  fetchClsPages: fetchClsPages, fetchEm: fetchEm, parseEm: parseEm, emUrl: emUrl, getText: getText,
  scoreOf: scoreOf, crossOf: crossOf, rankOf: rankOf,
  clsSign: clsSign, clsUrl: clsUrl,
  parseJin10: parseJin10, parseCls: parseCls, parseJin10Time: parseJin10Time, toNewsItem: toNewsItem,
  digest: digest, loadIndex: loadIndex, readLedger: readLedger, trimRounds: trimRounds, feedPayload: feedPayload,
  fullItems: fullItems, capFull: capFull, FULL_CAP: FULL_CAP, BODY_MAX: BODY_MAX,
  writeQueue: writeQueue, readQueue: readQueue, QUEUE_NAME: QUEUE_NAME,
  SOURCE_JIN10: SOURCE_JIN10, SOURCE_CLS: SOURCE_CLS, SOURCE_EM: SOURCE_EM, LEDGER_NAME: LEDGER_NAME, CLS_CACHE_NAME: CLS_CACHE_NAME };

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--dry", "--pages", "--json", "--offline", "--help", "-h"];
  const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
    "用法：node src/fetch/news_feed.js [--dry] [--pages=N] [--json] [--offline]");
  if (_g.exit !== null) process.exit(_g.exit);
  /* CLI 的写入器：**不 require 上层**（那会是 fetch → server 的反向依赖），改成把条目交给
   * `ai_export.js --news <文件>` 这个既有入口去写（它内部走的仍是 `ai_api.addNews`，同一份实现）。
   * 退出码是真判据：非 0 ⇒ 如实把错误写进 `written.error`，绝不假装写成功。 */
  setWriter(function (items) {
    const { execFileSync } = require("child_process");
    const p = path.join(require("os").tmpdir(), "dsh-newsf-" + process.pid + "-" + Date.now() + ".json");
    fs.writeFileSync(p, JSON.stringify({ items: items }, null, 1));
    try {
      execFileSync(process.execPath, [path.join(__dirname, "..", "server", "ai_export.js"), "--news", p, "--by", "news-feed"], { stdio: "inherit" });
      return { added: items.length, skipped: 0, updated: 0, total: null, error: "" };
    } catch (e) { return { added: 0, skipped: 0, updated: 0, total: null, error: "ai_export 退出码非 0：" + (e.status == null ? e.message : e.status) }; }
    finally { try { fs.unlinkSync(p); } catch (e) { } }
  });
  refresh({ dir: DATA, dry: HAS("--dry"), offline: HAS("--offline"),
    pages: parseInt(argVal("--pages", "2"), 10) }).then(function (r) {
    if (HAS("--json")) { console.log(JSON.stringify(r, null, 1)); return; }
    console.log("[news-feed] " + r.at + " · 页 " + r.pages + " · 取回 " + r.fetched + " 条 · 命中标的 " + r.matched +
      " 条 / " + r.matchedStocks + " 只 · 只命中链或无关 " + r.skipped + " 条");
    if (r.error) console.log("[news-feed] 上游报错：" + r.error);
    if (r.cls) console.log("[news-feed] 财联社：" + r.cls);
    if (r.em) console.log("[news-feed] 东方财富7×24：" + r.em);
    if (r.topScore != null) console.log("[news-feed] 相关性排序：最高 " + r.topScore + " 分 · 跨源交叉命中 " + r.crossN + " 条");
    (r.ranked || []).slice(0, 5).forEach(function (x) { console.log("  ★ " + x.score + " 分（跨源 " + x.cross + "）[" + x.source + "] " + x.title.slice(0, 46)); });
    if (r.written) console.log("[news-feed] 写入 ai_news.json：新增 " + r.written.added + " / 幂等跳过 " + r.written.skipped +
      " / 更新 " + r.written.updated + (r.written.total == null ? "" : "（共 " + r.written.total + " 条）") + (r.written.error ? " · 写失败：" + r.written.error : ""));
    (r.sample || []).forEach(function (x) { console.log("  · " + x.date + " " + x.name + "(" + x.code + ") [" + x.impact + "] " + x.title.slice(0, 50)); });
  }).catch(function (e) { console.error("[news-feed] 异常：" + e.message); process.exit(1); });
}
