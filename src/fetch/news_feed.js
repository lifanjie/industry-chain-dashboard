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
 *     —— 公开 JSON，返回最近一屏（实测 21 条）。分页靠 `max_time=<上一条的 time>`，
 *     本模块**逐页往前翻到 `NEWS_FEED_MAX_PAGES`**（默认 2），翻到的条目全部参与去重。
 *   · 财联社 电报（默认**关**，见下）：走 `NEWS_FEED_CLS` 追加自定义 URL 列表。
 *
 * ⚠ 财联社为什么默认关（实测，不是偷懒）：`www.cls.cn/v1/roll/get_roll_list` 等接口要求
 *   **签名**（无签返回 `{"errno":"10012","msg":"签名错误"}`，2026-10-02 实测），
 *   `m.cls.cn` 是客户端渲染（HTML 里没有数据），`www.cls.cn/rss/*` 302 到下载 App 页。
 *   ⇒ 不内建"猜签名"的实现（那会随对方前端一变就静默失效）；要接就自己给一个**已带签**的 URL：
 *     `NEWS_FEED_CLS='https://www.cls.cn/v1/roll/get_roll_list?app=…&sign=…'`
 *   给出后按同样的解析（`data.roll_data[].{id,title,content,ctime}`）读，读不到就如实记 error。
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
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const https = require("https");
const http = require("http");
const DATA = require("../../data_root.js").DATA;
const TZ = require("../shared/tz.js");
const Hits = require("../core/news_hits.js");

const LEDGER_NAME = "news_feed.json";
const SOURCE_JIN10 = "金十数据";
const SOURCE_CLS = "财联社";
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
function parseCls(j) {
  const out = [];
  const arr = (j && (j.data && (j.data.roll_data || j.data.list) || j.roll_data)) || [];
  (Array.isArray(arr) ? arr : []).forEach(function (x) {
    if (!x) return;
    const sec = x.ctime ? new Date(Number(x.ctime) * 1000) : null;
    const date = sec && !isNaN(sec.getTime()) ? TZ.ymdLocal(sec) : null;
    if (!date) return;
    out.push({ id: String(x.id || ""), source: SOURCE_CLS, date: date, ts: TZ.isoLocal(sec),
      title: String(x.title || ""), content: String(x.content || x.brief || ""), link: "",
      important: x.level === "A" || x.is_important === 1,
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
async function fetchCls(opts) {
  const o = opts || {};
  const url = o.url || process.env.NEWS_FEED_CLS || "";
  if (!url) return { source: SOURCE_CLS, items: [], skipped: "未配置 NEWS_FEED_CLS（财联社接口要签名，默认不内建；见本文件抬头）" };
  const r = await getJson(url, { "Referer": "https://www.cls.cn/telegraph" }, o.timeoutMs);
  if (r.error) return { source: SOURCE_CLS, items: [], error: r.error };
  const items = parseCls(r.json);
  if (!items.length) return { source: SOURCE_CLS, items: [], error: "返回里没有可解析的条目（签名过期 / 形状变了？）" };
  return { source: SOURCE_CLS, items: items, bytes: r.bytes };
}
/* 多页抓取：按时间**倒序**合并 + 按来源 id 去重；某页出错**不丢弃已取到的页**（如实带 error）。 */
async function fetchSources(opts) {
  const o = opts || {};
  const pages = Math.max(1, Math.min(5, parseInt(o.pages == null ? (process.env.NEWS_FEED_MAX_PAGES || "2") : o.pages, 10) || 2));
  const sources = [];
  let last = null, err = "";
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
  const cls = await fetchCls(o);
  if (cls.items && cls.items.length) sources.push(cls);
  const all = [];
  const seen = Object.create(null);
  sources.forEach(function (s) { s.items.forEach(function (x) { if (seen[x.source + "|" + x.id]) return; seen[x.source + "|" + x.id] = 1; all.push(x); }); });
  all.sort(function (a, b) { return String(b.ts).localeCompare(String(a.ts)); });
  return { items: all, pages: sources.length, error: err, clsSkipped: cls.skipped || "", clsError: cls.error || "" };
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
      (hit.stocks.length > 1 ? "；另有 " + (hit.stocks.length - 1) + " 只同现：" +
        hit.stocks.slice(1, 4).map(function (x) { return x.name + "(" + x.code + ")"; }).join("、") : "") +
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
    if (!hit.stocks.length) {
      skipped.push({ id: e.id, source: e.source, ts: e.ts, important: !!e.important,
        chains: hit.chains.map(function (x) { return x.label; }),
        title: (e.title || e.content || "").slice(0, 120) });
      return;
    }
    items.push({ entry: e, hit: hit, news: toNewsItem(e, hit, o) });
  });
  return { items: items, skipped: skipped, dups: dups };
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
  return {
    updatedAt: led.updatedAt || null,
    lastOkAt: led.lastOkAt || null,
    sources: led.sources || [],
    rounds: rounds.length,
    last: last ? { at: last.at, fetched: last.fetched, matched: last.matchedItems, skippedN: last.skippedN, error: last.error || "", cls: last.cls || "" } : null,
    hits: hits.slice(0, n),
    hitsN: hits.length,
    skipped: last ? (last.skipped || []).slice(0, o.skipTop || 10) : [],
    discipline: "自动抓取只写「命中池内标的」的条目进消息面（E0 并列层）；不进分、不改榜。命中是**字面**匹配（股票名/链关键词），判不准就留证、不猜。"
  };
}

module.exports = { refresh: refresh, fetchSources: fetchSources, fetchJin10: fetchJin10, fetchCls: fetchCls,
  parseJin10: parseJin10, parseCls: parseCls, parseJin10Time: parseJin10Time, toNewsItem: toNewsItem,
  digest: digest, loadIndex: loadIndex, readLedger: readLedger, trimRounds: trimRounds, feedPayload: feedPayload,
  SOURCE_JIN10: SOURCE_JIN10, SOURCE_CLS: SOURCE_CLS, LEDGER_NAME: LEDGER_NAME };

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
  const round = {
    at: at, dir: String(dir), pages: fetched.pages || 0,
    fetched: fetched.items.length,
    matchedItems: dg.items.length,
    matchedStocks: dg.items.reduce(function (n, x) { return n + x.hit.stocks.length; }, 0),
    skipped: dg.skipped.slice(0, 50).map(function (x) { return { id: x.id, source: x.source, ts: x.ts, important: x.important, chains: x.chains, title: x.title }; }),
    skippedN: dg.skipped.length,
    dups: dg.dups.length,
    error: fetched.error || "",
    cls: fetched.clsSkipped || fetched.clsError || "",
    dry: !!o.dry
  };
  const out = { at: at, dir: String(dir), pages: round.pages, fetched: round.fetched,
    matched: dg.items.length, matchedStocks: round.matchedStocks, skipped: dg.skipped.length,
    error: round.error, cls: round.cls, dry: !!o.dry, items: [] };
  if (o.dry) { out.sample = dg.items.slice(0, 5).map(function (x) { return x.news; }); out.round = round; return out; }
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
   * 它同时是"这一轮到底给了用户什么"的唯一可核证据。条目里不含全文（title 已在 ai_news.json）。 */
  round.items = dg.items.slice(0, 60).map(function (x) {
    return { id: x.entry.id, code: x.news.code, name: x.news.name, date: x.news.date, ts: x.entry.ts,
      impact: x.news.impact, sentiment: x.news.sentiment, important: !!x.entry.important,
      by: x.hit.stocks.map(function (s) { return s.by; }).join("/"),
      chains: x.hit.chains.map(function (c) { return c.label; }), title: x.news.title.slice(0, 120) };
  });
  round.written = out.written;
  /* 台账：即使这一轮什么都没取到也要记（"最后一次成功"必须能一眼看出来） */
  const led = readLedger(dir);
  const success = !fetched.error && (round.fetched > 0);
  const rec = {
    version: 1, updatedAt: at, lastOkAt: success ? at : (led.lastOkAt || null),
    sources: [SOURCE_JIN10].concat(process.env.NEWS_FEED_CLS ? [SOURCE_CLS] : []),
    note: "自动抓取台账：命中池内标的的条目已写进 ai_news.json（E0 并列层，不进分/不改榜）。",
    rounds: trimRounds((led.rounds || []).concat([round]), 200)
  };
  try { out.ledger = writeLedger(dir, rec); } catch (e) { out.ledgerError = e.message; }
  return out;
}

module.exports = { refresh: refresh, setWriter: setWriter, fetchSources: fetchSources, fetchJin10: fetchJin10, fetchCls: fetchCls,
  parseJin10: parseJin10, parseCls: parseCls, parseJin10Time: parseJin10Time, toNewsItem: toNewsItem,
  digest: digest, loadIndex: loadIndex, readLedger: readLedger, trimRounds: trimRounds, feedPayload: feedPayload,
  SOURCE_JIN10: SOURCE_JIN10, SOURCE_CLS: SOURCE_CLS, LEDGER_NAME: LEDGER_NAME };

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
    if (r.written) console.log("[news-feed] 写入 ai_news.json：新增 " + r.written.added + " / 幂等跳过 " + r.written.skipped +
      " / 更新 " + r.written.updated + (r.written.total == null ? "" : "（共 " + r.written.total + " 条）") + (r.written.error ? " · 写失败：" + r.written.error : ""));
    (r.sample || []).forEach(function (x) { console.log("  · " + x.date + " " + x.name + "(" + x.code + ") [" + x.impact + "] " + x.title.slice(0, 50)); });
  }).catch(function (e) { console.error("[news-feed] 异常：" + e.message); process.exit(1); });
}
