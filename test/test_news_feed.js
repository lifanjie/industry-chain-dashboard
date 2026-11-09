#!/usr/bin/env node
/* =============================================================================
 * test_news_feed.js — 消息面**自动抓取 + 联动提醒**的专项测试（★ N376，全离线、零网络）
 *
 * 为什么单独测（这一层有两个"错了也不报错"的方向）：
 *   ① **假阳性**：池里 941 个公司简称里有"本身是常用词"的（实测：快讯讲特朗普与 Grok，
 *      却命中「机器人(300024)」）。命中错了不会红，只会让用户开始不信整条链路。
 *   ② **静默空转**：抓取坏了 / 上游报错 / 台账读不出来时，界面只会说"今天没有" ——
 *      用户分不清"真没有"与"坏了"。所以这里把"判不了要说出来"也钉住。
 *
 * 覆盖：来源解析（金十条目/财联社缺字段）· 索引与匹配（含 LITERAL 负向）· 归一化 ·
 *       台账（原子写/裁剪/形状）· 抓取（注入 fetcher，**绝不打网络**）· refresh 全链（注入 writer）
 *       · 联动提醒（窗口/去重/口径/默认关）· 接线静态守卫（server 计时器 / 打包 / 规则 label）。
 *
 * 用法：node test/test_news_feed.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.resolve(__dirname, "..");
const DATA = path.join(ROOT, "data");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");

const Hits = require(path.join(ROOT, "src", "core", "news_hits.js"));
const NF = require(path.join(ROOT, "src", "fetch", "news_feed.js"));
const AN = require(path.join(ROOT, "src", "server", "alerts_news.js"));
const AC = require(path.join(ROOT, "src", "core", "alerts_core.js"));
const TZ = require(path.join(ROOT, "src", "shared", "tz.js"));
/* ★ 2026-10-03：`refresh()` **只写「今天」的条目**（`TZ.ymdLocal()`，见 news_feed.js 的 targetDay），
 *   而 §5 的夹具原来写死 `2026-10-02` ⇒ 跨过午夜之后 "今天" 变成 10-03，命中集为空、注入的 writer
 *   一次都不被调用，那条断言就**假红**（实测 2026-10-03 00:4x 撞上：`{"added":0,…,total":null}`）。
 *   夹具跟着今天走，测的才是"今天写今天"这条语义本身，而不是"夹具日期恰好等于运行日"。 */
const TODAY = TZ.ymdLocal();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dshnews-"));
const cleanup = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { } };
process.on("exit", cleanup);

/* 最小 presets.js（**不能**用生产那份：测试要能自己定池子，也得能在没有 data/ 的机器上跑） */
function writePresets(dir) {
  fs.writeFileSync(path.join(dir, "presets.js"),
    "const PRESETS = {\n" +
    "  storage: { label: \"🧠 存储产业链\", stocks: [\n" +
    "    {name:\"兆易创新\", code:\"603986\"},\n" +
    "    {name:\"北方华创\", code:\"002371\"},\n" +
    "    {name:\"机器人\", code:\"300024\", alias:\"新松\"}\n" +
    "  ] },\n" +
    "  robots: { label: \"🤖 机器人\", stocks: [\n" +
    "    {name:\"汇川技术\", code:\"300124\"}\n" +
    "  ] }\n" +
    "};\n");
  return dir;
}
writePresets(tmp);

/* ============================ 1. 来源解析 ============================ */
section("1. 来源解析（金十 / 财联社；形状变了必须报错，不许静默空）");
{
  const j = { data: [
    { id: "20261002134410390800", time: "2026-10-02 13:44:10", important: 1,
      data: { title: "", content: "法国财长：国债发行情况良好。", source_link: "" } },
    { id: "X2", time: "2026-10-02 13:43:59", important: 0,
      data: { title: "【崔东树：前8月中国占世界汽车份额32%】", content: "乘联分会……" } },
    /* 坏条目：时间解析不出来 ⇒ **丢掉**（时间错一条快讯就没有意义了） */
    { id: "X3", time: "坏时间", data: { content: "无时间" } },
    /* 坏条目：没有 id ⇒ 仍要读，但 id 为空串（不能因此丢掉整批） */
    { id: null, time: "2026-10-02 13:40:00", data: { content: "无 id" } }
  ] };
  const items = NF.parseJin10(j);
  chk("金十：坏时间条目被丢掉、其余保留", items.length === 3, "读到 " + items.length + " 条");
  chk("金十：日期/时间戳带 +08:00（本地口径，不是 UTC）",
    items[1].date === "2026-10-02" && /\+08:00$/.test(items[1].ts), items[1].ts);
  chk("金十：important=1 归一成 true，0/缺省为 false",
    items[0].important === true && items[1].important === false);
  chk("金十：条目自带 url（推送里能点回去）", /^https:\/\/www\.jin10\.com/.test(items[0].url), items[0].url);
  chk("★ 金十：形状变了（没有 data 数组）⇒ 空数组，不是抛异常", NF.parseJin10({ nope: 1 }).length === 0);
  chk("★ 金十：时间解析是唯一实现（非法输入返回 null）",
    NF.parseJin10Time("2026-10-02 13:44:10").date === "2026-10-02" && NF.parseJin10Time("x") === null);

  const c = { data: { roll_data: [
    { id: 1, title: "标题", content: "正文", ctime: 1780000000, level: "A" },
    { id: 2, title: "无时间", ctime: null }
  ] } };
  const ci = NF.parseCls(c);
  chk("财联社：ctime 秒 → 本地日期；无时间的丢掉", ci.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(ci[0].date), JSON.stringify(ci.map(x => x.date)));
  chk("★ 财联社：形状不认识（没有 roll_data）⇒ 空数组", NF.parseCls({ data: {} }).length === 0);

  /* ★ 签名（现算）：算法是从公开前端读出来的，**逐字节**钉住 —— 换了算法这里立刻红 */
  chk("★ 财联社签名 = MD5(SHA1(排序后的 query))，且排序**不区分大小写**",
    NF.clsSign({ app: "CailianpressWeb", os: "web", sv: "8.7.9", category: "", rn: 50, last_time: "", refresh_type: 1 }) ===
    NF.clsSign({ refresh_type: 1, last_time: "", rn: 50, category: "", sv: "8.7.9", os: "web", app: "CailianpressWeb" }),
    "同参数不同书写顺序 ⇒ 同一签名");
  chk("★ 签名对参数敏感（少一个键 = 另一个签名）",
    NF.clsSign({ app: "CailianpressWeb", os: "web", sv: "8.7.9" }) !== NF.clsSign({ app: "CailianpressWeb", os: "web", sv: "8.7.9", rn: 50 }));
  chk("★ 签名是 32 位小写 md5，且 URL 里带上 sign / rn / sv",
    /^[0-9a-f]{32}$/.test(NF.clsSign({ a: 1 })) &&
    /sign=[0-9a-f]{32}/.test(NF.clsUrl("", 50)) && /rn=50/.test(NF.clsUrl("", 50)) && /last_time=/.test(NF.clsUrl(1790910218, 50)),
    NF.clsUrl("", 50).slice(0, 88) + "…");
  chk("★ NEWS_FEED_CLS_URL 可覆盖（调试/应急用）", (function () {
    process.env.NEWS_FEED_CLS_URL = "https://example.com/x?sign=1";
    const u = NF.clsUrl("", 50);
    delete process.env.NEWS_FEED_CLS_URL;
    return u === "https://example.com/x?sign=1";
  })());
  /* 财联社条目：brief 当正文（实测很多条目 title 为空、正文在 brief），level=A 才算"重要" */
  const c2 = NF.parseCls({ errno: 0, data: { roll_data: [
    { id: 9, title: "", brief: "财联社10月2日电，日经225指数收盘下跌0.94%。", ctime: 1790922733, level: "C",
      stock_list: [{ name: "寒武纪", StockID: "sh688256" }] },
    { id: 10, title: "A 级要闻", brief: "", ctime: 1790922733, level: "A" }
  ] } });
  chk("★ 财联社：title 为空时用 brief 当正文（实测一半条目如此）", c2[0].content.indexOf("日经225") >= 0 && c2[0].title === "");
  chk("★ 财联社：level=A ⇒ important（C 不算）", c2[1].important === true && c2[0].important === false);
  chk("★ 财联社：stock_list 原样带着走（关联股票的来源）", (c2[0].stocks || []).length === 1 && c2[0].stocks[0].StockID === "sh688256");
  chk("★ 财联社：url 指向 detail/<id>（点得回去）", /cls\.cn\/detail\/9$/.test(c2[0].url), c2[0].url);
}

/* ============================ 2. 索引与匹配 ============================ */
section("2. 索引与匹配（唯一实现在 news_hits；LITERAL 负向用例必须成立）");
{
  const idx = NF.loadIndex(tmp);
  chk("索引：股票全进来（含别名票）", idx.stocks.length === 4, "stocks=" + idx.stocks.length);
  chk("索引：链关键词剥掉 emoji 与「产业链」尾巴", idx.chainKw.some(k => k.kw === "存储") && idx.chainKw.some(k => k.kw === "机器人"),
    idx.chainKw.map(k => k.kw).join("/"));
  const m1 = Hits.match("北方华创公告：拟回购股份", idx);
  chk("命中具体标的（按名字）", m1.stocks.length === 1 && m1.stocks[0].code === "002371" && m1.by === "stock", JSON.stringify(m1.stocks));
  const m2 = Hits.match("【存储芯片涨价】据渠道消息……", idx);
  chk("只命中链时 by=chain、stocks 为空", m2.stocks.length === 0 && m2.chains.length >= 1 && m2.by === "chain",
    JSON.stringify(m2.chains.map(c => c.label)));
  /* ★ 负向：这是本轮**实测抓出来的**假阳性 —— 讲特朗普与 Grok 的国际快讯里带"机器人"三个字 */
  const m3 = Hits.match("特朗普曾就抓捕马杜罗询问Grok，并认为其表现十分出色（机器人话题）", idx);
  chk("★ 负向：常用词简称（机器人）**不再**字面命中", m3.stocks.length === 0, "命中 " + m3.stocks.length + " 只");
  const m4 = Hits.match("新松机器人发布新一代协作机器人", idx);
  chk("同一只票：**别名**照常命中（新松 → 300024，by 记下实际命中的字）",
    m4.stocks.length === 1 && m4.stocks[0].code === "300024" && m4.stocks[0].by === "新松", JSON.stringify(m4.stocks));
  chk("LITERAL 可用环境变量追加（不改代码救急）",
    Hits.isLiteral("机器人") === true && (process.env.NEWS_HITS_LITERAL = "兆易创新", Hits.isLiteral("兆易创新") === true));
  delete process.env.NEWS_HITS_LITERAL;
  chk("命中描述（看板与推送共用同一句）", /命中 1 只：北方华创\(002371\)/.test(Hits.describe(m1)), Hits.describe(m1));
  chk("★ 空文本 ⇒ 空命中（绝不猜）", Hits.match("", idx).stocks.length === 0 && Hits.match(null, idx).chains.length === 0);
}

/* ============================ 3. 归一化与档位 ============================ */
section("3. 归一化（sentiment/impact/note）与档位规则");
{
  const idx = NF.loadIndex(tmp);
  const e = { id: "N1", source: "金十数据", date: "2026-10-02", ts: "2026-10-02T10:00:00+08:00",
    title: "北方华创中标 12 亿元设备订单", content: "", important: false, url: "https://x" };
  const hit = Hits.match(e.title + " " + e.content, idx);
  const ni = NF.toNewsItem(e, hit, {});
  chk("命中标的的 code/name 来自池子（不是猜的）", ni.code === "002371" && ni.name === "北方华创");
  chk("kind 落在消息面白名单里（addNews 只认这几个）", ["news", "announcement", "policy", "research", "rumor", "industry"].indexOf(ni.kind) >= 0);
  chk("情绪只用可核关键词（中标 → bull）", ni.sentiment === "bull" && ni.confidence > 0, ni.sentiment + "/" + ni.confidence);
  chk("★ 多空词同时出现 ⇒ neutral（宁可中性，不硬猜方向）",
    Hits.sentimentOf("公司预增但股东减持").sentiment === "neutral");
  chk("★ 没有任何关键词 ⇒ neutral 且 confidence=null（不是编一个 0.5）",
    Hits.sentimentOf("今日天气不错").confidence === null);
  chk("档位：源标记重要 ⇒ high", Hits.impactOf(hit, { important: true }) === "high");
  chk("档位：命中标的但源没标重要 ⇒ mid", Hits.impactOf(hit, { important: false }) === "mid");
  chk("档位：只命中链 ⇒ low", Hits.impactOf({ stocks: [], chains: [{ key: "storage" }] }, {}) === "low");
  chk("note 里写清来源与「不改分」纪律", /自动抓取/.test(ni.note) && /E0/.test(ni.note) && /关联链|同现|关键词/.test(ni.note));
  chk("addedBy 标成 news-feed（与 AI 手写的 addedBy=ai 分得开）", ni.addedBy === "news-feed");
}

/* ============================ 4. digest：只留命中标的的 ============================ */
section("4. digest —— 只写「命中了池内标的」的条目（宏观快讯不许冒充成某只票的消息）");
{
  const idx = NF.loadIndex(tmp);
  const entries = [
    { id: "A", source: "金十数据", date: "2026-10-02", ts: "2026-10-02T09:00:00+08:00", title: "北方华创：拟回购", content: "", important: false },
    { id: "B", source: "金十数据", date: "2026-10-02", ts: "2026-10-02T09:01:00+08:00", title: "美国9月非农前瞻：就业增速料放缓", content: "", important: true },
    { id: "C", source: "金十数据", date: "2026-10-02", ts: "2026-10-02T09:02:00+08:00", title: "存储芯片现货价格继续上涨", content: "", important: false }
  ];
  const dg = NF.digest(entries, idx, {});
  chk("写进去的只有命中标的的那条", dg.items.length === 1 && dg.items[0].news.code === "002371", "items=" + dg.items.length);
  chk("只命中链 / 无关的都进 skipped（**留证**，不是丢掉）", dg.skipped.length === 2 && dg.skipped.map(x => x.id).join(",") === "B,C",
    dg.skipped.map(x => x.id).join(","));
  chk("★ skipped 里带上「关联链」，看板才能解释「为什么它没进」",
    (dg.skipped.find(x => x.id === "C") || {}).chains.length === 1);
  chk("★ 没有命中任何东西的条目**不写 code**（不许塞假 code）", dg.items.every(x => x.news.code && x.news.code.length === 6));

  /* ★ 来源直接关联（财联社 stock_list）：**权威字段**，文本里没写公司名也要能命中 */
  const dg2 = NF.digest([
    { id: "D1", source: "财联社", date: "2026-10-02", ts: "2026-10-02T09:03:00+08:00",
      title: "公司：前副总经理变更诉讼 公司称不影响日常经营", content: "", important: false,
      stocks: [{ name: "北方华创", StockID: "sz002371" }, { name: "某只不在池内", StockID: "sh600000" }] },
    { id: "D2", source: "财联社", date: "2026-10-02", ts: "2026-10-02T09:04:00+08:00",
      title: "行业快讯：需求回暖", content: "", important: false, stocks: [] }
  ], idx, {});
  const hitD = dg2.items[0];
  chk("★ 来源直接关联 ⇒ 文本里没有公司名也能命中，且 code 规范化成 6 位",
    !!hitD && hitD.news.code === "002371" && hitD.hit.direct === true && hitD.news.name === "北方华创",
    hitD ? hitD.news.code + "/" + hitD.news.name : "未命中");
  chk("★ 同一个 stock_list 里的**池外**代码也留着（别的模块可能用得上），但主 code 取池内那只",
    hitD.hit.stocks.map(s => s.code).join(",") === "002371,600000", hitD.hit.stocks.map(s => s.code).join(","));
  chk("★ 来源关联那条的 by 写「来源关联」（看得出是别人给的，不是我们算的）",
    hitD.hit.stocks.find(s => s.code === "002371").by === "来源关联");
  chk("★ 来源只给代码没给名字 ⇒ 用池内 code→name 反查补齐", (function () {
    const d3 = NF.digest([{ id: "D3", source: "财联社", date: "2026-10-02", ts: "2026-10-02T09:05:00+08:00",
      title: "无名字的关联", content: "", stocks: [{ StockID: "sz002371" }] }], idx, {});
    return d3.items.length === 1 && d3.items[0].news.name === "北方华创";
  })());
  chk("★ note 里点名「来源直接关联」（与字面匹配分得开）", /来源直接关联/.test(hitD.news.note));
  chk("★ 空 stock_list ⇒ 不算命中（不因为「有字段」就放行）", dg2.items.length === 1 && dg2.skipped.length === 1);
  /* 负向：stock_list 是坏形状（没有 6 位数字）⇒ 不猜、当作没有 */
  chk("★ 负向：stock_list 形状不认识 ⇒ 不产生命中（宁可漏，不猜）",
    NF.digest([{ id: "D4", source: "财联社", date: "2026-10-02", ts: "2026-10-02T09:06:00+08:00",
      title: "无关文本", content: "", stocks: [{ StockID: "abc" }, "xyz", null] }], idx, {}).items.length === 0);
  chk("★ 代码规范化只认 6 位数字（sh688256 / 688256.SH / 688256 都归一）",
    Hits.parseStockCode("sh688256") === "688256" && Hits.parseStockCode("688256.SH") === "688256" &&
    Hits.parseStockCode(688256) === "688256" && Hits.parseStockCode("abc") === null);
}

/* ============================ 5. 抓取：注入 fetcher，绝不打网络 ============================ */
section("5. 抓取（注入 fetcher；分页/去重/错误如实报）");
(async function () {
  const pages = [];
  const fetcher = o => {
    pages.push(o.pages == null ? "default" : o.pages);
    return Promise.resolve({ pages: 2, error: "", clsSkipped: "未配置", items: [
      { id: "P1", source: "金十数据", date: TODAY, ts: TODAY + "T10:00:00+08:00", title: "北方华创：拟回购", content: "", important: false, url: "u1" },
      { id: "P1", source: "金十数据", date: TODAY, ts: TODAY + "T10:00:00+08:00", title: "北方华创：拟回购", content: "", important: false, url: "u1" }
    ] });
  };
  const r = await NF.refresh({ dir: tmp, fetcher: fetcher, writer: () => ({ added: 1, skipped: 0, updated: 0, total: 1 }) });
  chk("refresh：注入 fetcher ⇒ 零网络（fetcher 被调用一次）", pages.length === 1);
  chk("refresh：写入走注入的 writer（同一个 ai_api.addNews 契约）", r.written.added === 1 && r.written.total === 1, JSON.stringify(r.written));
  chk("★ 台账落盘：news_feed.json 可读、原子写不留 .tmp",
    fs.existsSync(path.join(tmp, "news_feed.json")) && !fs.existsSync(path.join(tmp, "news_feed.json.tmp")));
  const led = NF.readLedger(tmp);
  chk("台账：记下最近一轮的取回/命中数，且重复条目被去重（否则「命中 N 条」是假的）",
    led.rounds.length === 1 && led.rounds[0].fetched === 2 && led.rounds[0].matchedItems === 1 && led.rounds[0].dups === 1,
    JSON.stringify(led.rounds[0] && { f: led.rounds[0].fetched, m: led.rounds[0].matchedItems, d: led.rounds[0].dups }));
  chk("台账：lastOkAt 只在**真取到东西**时才更新", !!led.lastOkAt);
  const dry = await NF.refresh({ dir: tmp, dry: true, fetcher: fetcher });
  chk("★ --dry：不写盘（台账轮数不变）", NF.readLedger(tmp).rounds.length === 1 && dry.dry === true && dry.written === undefined);
  const off = await NF.refresh({ dir: tmp, offline: true });
  chk("★ --offline：不打网络且**如实说明**为什么没有条目", off.fetched === 0 && /offline/.test(off.error), off.error);
  const bad = await NF.refresh({ dir: tmp, fetcher: () => Promise.resolve({ pages: 0, error: "ETIMEDOUT", items: [] }) });
  chk("★ 上游报错：如实返回 error（不把「没抓到」写成「没有消息」）", bad.error === "ETIMEDOUT" && bad.fetched === 0);
  chk("★ 上游报错时 lastOkAt **不被刷掉**（「最近一次成功」仍说的是上一次）", NF.readLedger(tmp).lastOkAt === led.lastOkAt);
  /* 台账裁剪：不许无界增长 */
  const cap = NF.trimRounds(Array.from({ length: 250 }, (_, i) => ({ at: "t" + i })), 200);
  chk("台账裁剪：最多留 200 轮，且留的是**最新的**（末尾）", cap.length === 200 && cap[cap.length - 1].at === "t249");
  /* feedPayload：看板面 */
  const fp = NF.feedPayload(tmp, { top: 10 });
  chk("feedPayload：命中明细去重后照给（历轮累积），而 recent 那格如实报**最近一轮**（哪怕是失败的）",
    Array.isArray(fp.hits) && fp.hits.length === 1 && fp.last && fp.last.fetched === 0 && fp.last.error === "ETIMEDOUT" &&
    !!fp.lastOkAt && typeof fp.discipline === "string",
    JSON.stringify({ hits: fp.hits.length, rounds: fp.rounds, last: fp.last, lastOkAt: fp.lastOkAt }));
  chk("★ feedPayload：**只读**（不抓网络、不改文件）", fs.readFileSync(path.join(tmp, "news_feed.json"), "utf8").length > 0);

  /* ============================ 6. 联动提醒 ============================ */
  section("6. 联动提醒（alerts_news）：窗口 / 去重 / 口径 / 默认关");
  const now = Date.now();
  const ts1 = new Date(now - 3600 * 1000).toISOString();
  const tsOld = new Date(now - 72 * 3600 * 1000).toISOString();
  const mkLed = items => ({ version: 1, lastOkAt: ts1, rounds: [{ at: ts1, fetched: items.length, matchedItems: items.length, items: items }] });
  const hitA = { id: "H1", code: "603986", name: "兆易创新", ts: ts1, impact: "mid", by: "兆易创新", chains: [], title: "拟回购" };
  const hitB = { id: "H2", code: "002371", name: "北方华创", ts: ts1, impact: "high", important: true, by: "北方华创", chains: [], title: "股东减持" };
  const hitOld = { id: "H3", code: "002371", name: "北方华创", ts: tsOld, impact: "high", by: "北方华创", chains: [], title: "旧闻" };
  const hitChainOnly = { id: "H4", code: "603986", name: "兆易创新", ts: ts1, impact: "low", by: "", chains: ["🧠 存储产业链"], title: "存储涨价" };
  chk("recentHits：窗口外的旧闻被排除（默认 48h）",
    AN.recentHits(mkLed([hitA, hitOld]), { windowH: 48, now: now }).length === 1);
  chk("recentHits：同 id 在多轮里重复出现只算一次（取最早那次）",
    AN.recentHits({ rounds: [{ items: [hitA] }, { items: [hitA] }] }, { windowH: 48, now: now }).length === 1);
  chk("recentHits：最新的排前面（推送标题取第一条）",
    AN.recentHits({ rounds: [{ items: [{ ...hitA, ts: tsOld, id: "old" }, hitA] }] }, { windowH: 48 * 24, now: now })[0].id === "H1");
  const ev = AN.evaluate([hitA, hitB, hitChainOnly], { kinds: "stock" });
  chk("evaluate：默认只推「点到具体标的」的（只命中链的被过滤）", ev.length === 2, "eval=" + ev.length);
  chk("evaluate：源标重要 ⇒ 当**风险**推（level=down），其余当机会提醒（up）",
    ev.find(x => x.code === "002371").level === "down" && ev.find(x => x.code === "603986").level === "up");
  chk("evaluate：每条都带 newsId（去重的键）", ev.every(x => x.newsId));
  chk("evaluate：锚点/结论都不写（只给「哪只票、什么消息、什么时候」）",
    !/建议|看多|看空|买入/.test(ev.map(x => x.msg).join(" ")));
  chk("evaluate：kinds=chain 时才推只命中链的", AN.evaluate([hitChainOnly], { kinds: "stock,chain" }).length === 1);
  chk("evaluate：importantOnly=1 时只留源标重要的", AN.evaluate([hitA, hitB], { importantOnly: true }).length === 1);
  chk("★ 规则 label 已在共享表里（推送标题不会变成 undefined）", AC.LABEL.newsHit === "消息面命中" && AN.LABEL.newsHit === "消息面命中");
  chk("★ 规则有展示优先级（ORDER 里有 newsHit）", typeof AC.ORDER.newsHit === "number", String(AC.ORDER.newsHit));

  /* collect：默认关 / 开了才推 / 推过的不再推 */
  delete process.env.ALERT_NEWS;
  const off2 = AN.collect([], { dir: tmp, now: now });
  chk("★ 默认关：ALERT_NEWS 未设 ⇒ 一条都不产生（有外部副作用，默认不推）", off2.items.length === 0 && /未开启/.test(off2.skipped), off2.skipped);
  process.env.ALERT_NEWS = "1";
  fs.writeFileSync(path.join(tmp, "news_feed.json"), JSON.stringify(mkLed([hitA, hitB, hitOld])));
  const c1 = AN.collect([], { dir: tmp, now: now });
  chk("★ 开了才推：命中 2 条（窗口外的旧闻不算）", c1.items.length === 1 && c1.meta.fresh === 2, JSON.stringify(c1.meta));
  chk("collect：一条汇总里带最近几条（最新的在前）+ 每条可核的 newsId",
    Array.isArray(c1.items[0].hits) && c1.items[0].hits.length === 2 && c1.items[0].hits.every(x => x.newsId));
  chk("collect：level 取最严重的那档（有 high ⇒ down）", c1.items[0].level === "down");
  const store = { items: c1.items[0].hits.map(x => ({ rule: "newsHit", newsId: x.newsId })) };
  const c2 = AN.collect(store, { dir: tmp, now: now });
  chk("★ 幂等：同一条快讯已在告警日志里 ⇒ 不再推（休市日一天评估上百次也不刷屏）",
    c2.items.length === 0 && /推过了/.test(c2.skipped), c2.skipped);
  chk("★ 窗口内没有**新的**命中时，如实说「推过了」而不是「没有快讯」", c2.meta && c2.meta.hits === 2 && c2.meta.fresh === 0);
  delete process.env.ALERT_NEWS;
  const empty = AN.collect([], { dir: path.join(tmp, "nope"), now: now });
  chk("★ 台账读不出来（目录不存在）⇒ 说清是「没有台账」，不是「没有消息」",
    empty.items.length === 0 && /未开启|台账/.test(empty.skipped), empty.skipped);

  /* ============================ 7. 接线静态守卫 ============================ */
  section("7. 接线静态守卫（计时器 / 打包 / 路由 / 纪律）");
  const srv = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  /* ★ 2026-10-02：计时器与它的开关已搬到 src/server/boot_timers.js（纯搬家，roadmap §580）。
   * `srv` 仍是 server.js（下面的路由断言读它）；计时器类判据读 `wiring`（落点，搬家前后都成立）。 */
  const wiring = (function () { try { return fs.readFileSync(path.join(ROOT, "src", "server", "boot_timers.js"), "utf8"); } catch (e) { return srv; } })();
  const pack = fs.readFileSync(path.join(ROOT, "tools", "pack_deploy.js"), "utf8");
  const asrv = fs.readFileSync(path.join(ROOT, "src", "server", "alerts_server.js"), "utf8");
  const aiApi = fs.readFileSync(path.join(ROOT, "src", "server", "ai_api.js"), "utf8");
  const nf = fs.readFileSync(path.join(ROOT, "src", "fetch", "news_feed.js"), "utf8");
  chk("消息面自动抓取的计时器已接入（startNewsFeed 每 NEWS_FEED_MIN 分钟跑一次，NEWS_FEED_OFF 可关）",
    /startNewsFeed/.test(wiring) && /srv\.refreshNews\(DATA, \{ force: true \}\)/.test(wiring) && /NEWS_FEED_OFF/.test(wiring) && /NEWS_FEED_MIN/.test(wiring));
  chk("★ 联动提醒只有 ALERT_NEWS=1 才推（判断在 alerts_server.refreshNews 里，与外部副作用同一处）",
    /process\.env\.ALERT_NEWS !== "1"/.test(asrv) && /refreshNews/.test(wiring));
  chk("server.js：/api/ai/news-feed 只读路由已接 feedPayload（且拿的是数据根）",
    /sub === "news-feed"/.test(srv) && /feedPayload\(DATA\)/.test(srv));
  /* 判据写得**精确一点**：只禁"自己拿 `ai_news.json` 这个名字去读写"，不禁注释里提到它
   * （`nf` 里出现 `ai_news.json` 的只有注释与说明文字 —— 真去写那是 `ai_api` 的活）。 */
  chk("★ 纪律一：写入的唯一实现仍是 ai_api.addNews —— news_feed **不许**自己写 ai_news.json",
    !/NEWS_NAME\s*=/.test(nf) && !/["'][^"']*ai_news\.json["']/.test(nf) && /setWriter/.test(nf) &&
    /function setWriter/.test(nf) && /writer = o\.writer \|\| DEFAULT_WRITER/.test(nf));
  chk("★ 纪律二：`fetch → server` 的反向依赖不许出现（注入写入器，而不是 require 上层）",
    !/require\([^)]*server\/ai_api\.js/.test(nf) && /AI\.addNews\(DATA, items, meta\)/.test(asrv) && /NF\.setWriter/.test(asrv));
  chk("alerts_server：第五条通道已接（collect + stampNews + newsEvaluated）",
    /News\.collect\(store/.test(asrv) && /stampNews/.test(asrv) && /refreshNews/.test(asrv));
  chk("打包清单：三个新模块都随包（服务器上才跑得起来）",
    pack.indexOf('"src/fetch/news_feed.js"') >= 0 && pack.indexOf('"src/core/news_hits.js"') >= 0 && pack.indexOf('"src/server/alerts_news.js"') >= 0);
  chk("★ 纪律：ai_api 的 schema/白名单没被改动（E0 并列层仍是原样）",
    /NEWS_KINDS = \["news", "announcement", "policy", "research", "rumor", "industry"\]/.test(aiApi));
  chk("★ 纪律：news_scan / news_archive 没有被本通道改口径（仍是半自动 + 23:00 存档）",
    /news_scan/.test(wiring) && /startNewsArchive/.test(wiring));

  /* ★ 2026-10-02：消息面**长文本表**的修饰类 `.longtxt`（用户点名：「要点和标题的内容太长会贴右边，导致看不到」）。
   * 它修的是**继承**：桌面 `.postbl` 只声明 padding/border，于是把给主表 `#tbl` 写的
   * `table{min-width:1420px}` 与 `tbody td{text-align:right;white-space:nowrap}` 一起继承了过去
   * ⇒ headless Chrome 实测：`#newsBody` 横向溢出 **4518px**、表格被顶到 **5812px**、末列右缘越界 **4506px**
   *   （那一列整片在屏幕外）。加类后同一探针：溢出 **0**、末列右缘 −12px（在容器内）。
   * 这里钉住"改法本身"的三件事，防的是"类加了、规则没写"与"把折行放开到全体列"这两条静默回退。 */
  const nfv2 = fs.readFileSync(path.join(ROOT, "public", "js", "news_feed_view.js"), "utf8");
  /* 2026-11-09：桌面弹窗下线，整块渲染搬到独立页的 news_view.js（唯一实现）；手机 openNewsM 未动 */
  const dapp = fs.readFileSync(path.join(ROOT, "public", "js", "news_view.js"), "utf8");
  const nfvFilter = fs.readFileSync(path.join(ROOT, "public", "js", "news_filter_view.js"), "utf8");
  const dcss = fs.readFileSync(path.join(ROOT, "public", "css", "dashboard.css"), "utf8");
  const mcss = fs.readFileSync(path.join(ROOT, "public", "css", "mobile.css"), "utf8");
  chk("★ 长文本表：自动抓取面板带 `.longtxt`（桌面/手机**同一处**决定，不许分叉）",
    /const cls = \(o\.mobile \? "mtbl" : "postbl"\) \+ " longtxt"/.test(nfv2));
  /* 2026-10-11 拆到 news_filter_view.js；2026-11-09 调整名单在 news_view.js，改成深链行列表（.nvrow + ellipsis），长文本不再进表格 */
  const longtxtInDapp = (dapp.match(/class="nvrow"/g) || []).length;
  const longtxtInFilter = (nfvFilter.match(/tblCls \+ ['"] longtxt['"]|longtxt/g) || []).length;
  chk("★ 长文本：调整名单用 `.nvrow`（grid + ellipsis，不再是会横向溢出的表）、明细表仍带 `.longtxt`",
    longtxtInDapp >= 1 && longtxtInFilter >= 1 &&
    /\.nvrow \.tp\{[^}]*text-overflow:ellipsis/.test(fs.readFileSync(path.join(ROOT, "public", "css", "workbench.css"), "utf8")),
    "news_view .nvrow " + longtxtInDapp + " 处 + news_filter_view " + longtxtInFilter + " 处");
  chk("★ 长文本表：两页样式表都**真**定义了规则（只加类不写规则 = 静默无效）",
    /\.postbl\.longtxt\{min-width:0/.test(dcss) && /\.mtbl\.longtxt\{min-width:0/.test(mcss));
  chk("★ 长文本表：折行只给**末列**、其余列保持 nowrap（放开全体会把窄列挤成「一列一字」）",
    /\.postbl\.longtxt th:last-child, \.postbl\.longtxt td:last-child\{white-space:normal/.test(dcss) &&
    /\.postbl\.longtxt th, \.postbl\.longtxt td\{text-align:left; white-space:nowrap/.test(dcss));

  /* ★ 2026-10-02：消息面「类型」列的中文标签（用户点名：「industry、research、news 应该用中文展示含义」）。
   * 白名单（6 条）在服务端 `ai_api.NEWS_KINDS`，中文词表在**共用视图** `news_feed_view.js` 的 `KIND_TXT`
   * —— 两处必须**逐条**对齐：白名单加了新 kind 而词表没跟上，界面就会悄悄改回印英文（正是本轮修的现象）。
   * 判据是"逐条命中"，不是"词表里至少有中文"。 */
  const KIND_WL = ((aiApi.match(/NEWS_KINDS = \[([^\]]*)\]/) || [])[1] || "")
    .split(",").map(s => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
  const KIND_MAP = ((nfv2.match(/const KIND_TXT = \{([^}]*)\}/) || [])[1] || "");
  const kindHit = k => new RegExp("(^|[,{\\s])" + k + "\\s*:").test(KIND_MAP);
  chk("★ 类型中文化：白名单六条**逐条**都有中文标签（词表与 `NEWS_KINDS` 同源，不许漏一条）",
    KIND_WL.length === 6 && KIND_WL.every(kindHit),
    "白名单 " + KIND_WL.length + " 条 ｜ 命中 " + KIND_WL.filter(kindHit).length + " 条");
  /* 2026-10-11：消息明细渲染已拆到 news_filter_view.js，类型中文化在那里检查 */
  chk("★ 类型中文化：消息明细的「类型」列取**共用词表**（不许再直接印 x.kind），且缺值时兜底不空白",
    /esc\(kTxt\(x\.kind\)\)/.test(nfvFilter) && /NewsFeedView\.kindTxt/.test(nfvFilter) &&
    !/esc\(x\.kind \|\| "news"\)/.test(nfvFilter) && /KIND_TXT\[k\] \|\| k \|\| "新闻"/.test(nfv2));

  /* =========== 8. 🎯 参考选股连榜（分类 → 按钮选择 → 榜单） ===========
   * 用户点名：「消息面参考选股连榜，对内容做分类，支持按钮选择」。
   * 三件事各有一条主场：① 连榜的**语义**（连续 vs 中断、坏日期不充数、无代码不上榜）；
   * ② 分类计数的**口径**（与当前筛选无关，否则点一次就再也点不回来）；
   * ③ 按钮选择真的**筛到了**（含取消、未知轴不猜）。
   * 负向取向与 `sigPass` 一致：判不了/不认识时，宁可"没筛"或"说清为什么空"，也不要一张没有解释的空表。 */
  section("8. 🎯 参考选股连榜（分类 / 按钮选择 / 连榜语义）");
  {
    const VIEW = require(path.join(ROOT, "public", "js", "news_feed_view.js"));
    const items = [
      { code: "600030", name: "中信证券", date: "2026-09-16", kind: "policy", sentiment: "bear", impact: "high", title: "t1" },
      { code: "600030", name: "中信证券", date: "2026-09-17", kind: "news", sentiment: "bull", impact: "mid", title: "t2" },
      { code: "600030", name: "中信证券", date: "2026-09-18", kind: "news", sentiment: "bull", impact: "mid", title: "t3" },
      { code: "300750", name: "宁德时代", date: "2026-09-18", kind: "news", sentiment: "bull", impact: "mid", title: "t4" },
      { code: "999999", name: "已断票", date: "2026-09-15", kind: "industry", sentiment: "neutral", impact: "low", title: "t5" },
      { code: null, name: "无码", date: "2026-09-18", kind: "news", sentiment: "bull", title: "t6" },
      { code: "111111", name: "坏日期", date: "2026-9-18", kind: "news", sentiment: "bull", title: "t7" }
    ];
    const board = { items: items };
    const all = VIEW.rankOf(items, {});
    const A = all.rows.filter(x => x.code === "600030")[0];
    chk("连榜：三个消息日连续出现 ⇒ 连榜 3 天 / 上榜 3 天 / 3 条 / 在榜",
      !!A && A.streak === 3 && A.days === 3 && A.n === 3 && A.isCurrent === true, A && JSON.stringify(A));
    const C = all.rows.filter(x => x.code === "999999")[0];
    chk("★ 中断后重新计数：只在最早那天出现过 ⇒ 连榜 1 天但**已断**（不假装还连着）",
      !!C && C.streak === 1 && C.days === 1 && C.isCurrent === false, C && JSON.stringify(C));
    chk("★ 排序是全序：在榜 → 连榜 → 上榜天数 → 条数 → 代码（同输入必同输出，不靠运气）",
      all.rows.map(x => x.code).join(",") === "600030,300750,999999,111111", all.rows.map(x => x.code).join(","));
    chk("★ 没有代码的消息面**不进榜**（进榜会算出一只名字都指不出的票）",
      all.rows.every(x => x.code && x.code !== "null") && all.codes === 4, "codes=" + all.codes);
    const D = all.rows.filter(x => x.code === "111111")[0];
    chk("★ 坏日期不充数：条数算它、但上榜 0 天 / 连榜 0 天 / 最近提及为空（不拿 2026-9-18 当日期排）",
      !!D && D.n === 1 && D.days === 0 && D.streak === 0 && D.latest === null, D && JSON.stringify(D));
    chk("日期序列只认 YYYY-MM-DD（升序去重）", VIEW.dayList(items).join(",") === "2026-09-15,2026-09-16,2026-09-17,2026-09-18");

    const cats = VIEW.catsOf(items);
    chk("分类计数按类型/方向两轴给出（含 0 条之外的每一类）",
      cats.kind.map(c => c.key + ":" + c.n).join(",") === "industry:1,news:5,policy:1" &&
      cats.sentiment.map(c => c.key + ":" + c.n).join(",") === "bear:1,bull:5,neutral:1",
      JSON.stringify(cats.kind));
    chk("★ 分类标签走**共用词表**（policy→政策，与消息明细那一列同一份 `KIND_TXT`）",
      cats.kind.filter(c => c.key === "policy")[0].label === VIEW.kindTxt("policy") &&
      cats.sentiment.filter(c => c.key === "bull")[0].label === "偏多");

    const pol = VIEW.rankOf(items, { kind: "policy" });
    chk("★ 按类型筛：只剩该类的条目，读数在**子集**里重算（连榜/天数都跟着筛）",
      pol.n === 1 && pol.rows.length === 1 && pol.rows[0].code === "600030" &&
      pol.rows[0].n === 1 && pol.rows[0].days === 1 && pol.rows[0].isCurrent === true,
      JSON.stringify(pol.rows));
    const bull = VIEW.rankOf(items, { sentiment: "bull" });
    chk("按方向筛：两轴可叠加（bull 5 条里**没有代码的那条不上榜** ⇒ 4 条 / 3 只）",
      bull.n === 4 && bull.codes === 3, JSON.stringify({ n: bull.n, codes: bull.codes }));
    chk("★ 未知筛选值 ⇒ 0 条（不崩、不猜），空态由渲染层**说清原因**",
      VIEW.rankOf(items, { kind: "不存在" }).rows.length === 0 &&
      /该分类下没有条目/.test(VIEW.rankHtml(board, { kind: "不存在" }, {})));

    /* 渲染层：芯片 + 表格 + 纪律句；空/坏输入都要说话 */
    const h0 = VIEW.rankHtml(board, {}, { mobile: false });
    chk("★ 芯片数 = 两条轴 ×（全部 + 每一类）：2 轴各 4 枚",
      (h0.match(/data-act="newsRankPick"/g) || []).length === 8,
      String((h0.match(/data-act="newsRankPick"/g) || []).length));
    chk("★ 参数是 JSON 数组（`[&quot;轴&quot;,&quot;值&quot;]`）—— 委托层解析失败会静默错参",
      /data-arg="\[&quot;kind&quot;,&quot;policy&quot;\]"/.test(h0) && !/\['|'\]|','/.test(h0));
    chk("渲染无内联 on*（CSP 已禁；按钮只走委托层）", !/\son[a-z]+\s*=/.test(h0));
    chk("★ 文案纪律：不出现 建议/买入/看多/看空，且写明「不是买点」与 E0",
      !/建议|买入|看多|看空/.test(h0) && /不是买点/.test(h0) && /E0/.test(h0));
    chk("★ 连榜列不着色（`up`/`down` 在本页是涨跌方向；连榜只是提及记录，不许被染成「好/坏」）",
      /<td class="flat"><b>3 天（在榜）<\/b>/.test(h0) && !/<td class="up">/.test(h0) && !/<td class="down">/.test(h0));
    chk("榜单表列头给全（连榜 / 上榜天数 / 条数 / 最近提及 / 类型 / 最近一条）",
      /<th>连榜<\/th>/.test(h0) && /<th>上榜天数<\/th>/.test(h0) && /<th>条数<\/th>/.test(h0) &&
      /<th>最近提及<\/th>/.test(h0) && /<th>类型<\/th>/.test(h0));
    const h1 = VIEW.rankHtml(board, { kind: "policy" }, { mobile: false });
    chk("★ 筛过之后表里只剩该类（点按钮 → 榜单真的变了，不是只换芯片高亮）",
      /chip sig flat active/.test(h1) && /中信证券/.test(h1) && !/宁德时代/.test(h1) &&
      (h1.match(/<tbody>/g) || []).length === 1);
    const hm = VIEW.rankHtml(board, {}, { mobile: true });
    chk("手机口径走另一套表格类与更短的截断（同一份实现，两种渲染）",
      /class='mtbl longtxt'/.test(hm) && /class='postbl longtxt'/.test(h0));
    chk("★ 手机只排两列、桌面排八列：窄屏塞 8 列实测被横向截断（类型/最近一条整片在屏幕外）" +
      "⇒ 统计量折进名称下的小字，口径仍同源",
      (hm.match(/<th>/g) || []).length === 2 && (h0.match(/<th>/g) || []).length === 8 &&
      /连榜 3 天（在榜） · 上榜 3 天 · 3 条 · 2026-09-18 · 新闻\/政策/.test(hm));
    chk("★ 手机小字必须自带 `white-space:normal`：`.mtbl.longtxt` 只放开末列，不放开时那一格把自己撑满整屏" +
      "、把「最近一条」挤成一列一个字（截图实测）",
      /<div class="code" style="white-space:normal;overflow-wrap:anywhere">/.test(hm));
    chk("★ board 读不到 ⇒ 说清是哪一个端点没读到（不是一张空表）",
      /\/api\/ai\/news-board/.test(VIEW.rankHtml(null, {}, {})) && /读不到/.test(VIEW.rankHtml(null, {}, {})));

    /* 按钮选择：真点一次（假 document 只提供 getElementById，够验"就地重绘 + 选中态"） */
    const box = { innerHTML: "" };
    global.document = { getElementById: id => (id === "newsRankWrap" ? box : null) };
    const sec = VIEW.rankSection(board, { mobile: false });
    chk("可重绘容器 #newsRankWrap 已给出，且初始两轴都停在「全部」（换个弹窗不继承上次筛选）",
      /id="newsRankWrap"/.test(sec) && (sec.match(/chip sig flat active/g) || []).length === 2 &&
      /class="chip sig flat active" title="全部类型 · 6 条/.test(sec));
    VIEW.rankPick("kind", "policy");
    chk("★ 点一下：筛到该类、选中态跟着变、只重绘榜单区",
      /class="chip sig flat active" title="政策 · 1 条/.test(box.innerHTML) &&
      !/class="chip sig flat active" title="全部类型/.test(box.innerHTML) &&
      /中信证券/.test(box.innerHTML) && !/宁德时代/.test(box.innerHTML));
    VIEW.rankPick("kind", "policy");
    chk("★ 再点一次取消（回到全部：全部类型那枚重新高亮、被筛掉的票回来）",
      /class="chip sig flat active" title="全部类型/.test(box.innerHTML) && /宁德时代/.test(box.innerHTML));
    const frozen = box.innerHTML;
    VIEW.rankPick("bogus", "x");
    chk("★ 不认识的分类轴：什么也不做（不猜、不重绘、不抛）", box.innerHTML === frozen);
    let threw = false;
    try { VIEW.rankPick("kind", null); } catch (e) { threw = true; }
    chk("值为 null 也不抛（缺值等价于「全部」那一枚）", !threw);
    delete global.document;

    /* 静态接线：委托层函数 / 两页把 board 递进来 / 类型词表不抄第二份
     * ★ 2026-11-09：桌面弹窗下线 ⇒ 桌面那半改查独立页的 news_view.js，并钉住「弹窗真的没了」。 */
    const nfv3 = fs.readFileSync(path.join(ROOT, "public", "js", "news_feed_view.js"), "utf8");
    const dapp3 = fs.readFileSync(path.join(ROOT, "public", "js", "news_view.js"), "utf8");
    const dashHtml = fs.readFileSync(path.join(ROOT, "public", "storage_dashboard.html"), "utf8");
    const mob3 = fs.readFileSync(path.join(ROOT, "public", "js", "mobile_app.js"), "utf8");
    chk("★ 委托层能解析：`window.newsRankPick` 已导出（否则按钮点了只会在控制台留一行 warn）",
      /window\.newsRankPick\s*=\s*rankPick/.test(nfv3));
    chk("★ 两页都把**已经取到的那一份** board 递进 attach（不重复打 /api/ai/news-board）",
      /NewsFeedView\.attach\(id \+ "Feed", \{ mobile: !!o\.mobile, board: d \}\)/.test(dapp3) &&
      /NewsFeedView\.attach\("toolBody", \{ mobile: true, board: d \}\)/.test(mob3) &&
      dashHtml.indexOf('id="newsMask"') < 0);
    chk("attach：注入的 board 优先、连榜区与自动抓取区一起追加",
      /o\.board \? Promise\.resolve\(o\.board\) : fetchJson\("\/api\/ai\/news-board"\)/.test(nfv3) &&
      /rankSection\(res\[1\], o\) \+ render\(res\[0\], o\)/.test(nfv3));
    chk("★ 类型中文只此一份：连榜的「类型」列也走 `kindTxt`（不抄第二份映射）",
      /return kindTxt\(k\);/.test(nfv3) && !/kindTxt\s*=\s*function[\s\S]{0,200}KIND_TXT\s*=\s*\{[\s\S]{0,200}KIND_TXT\s*=\s*\{/.test(nfv3));
  }

  console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
  process.exit(fail ? 1 : 0);
})();
