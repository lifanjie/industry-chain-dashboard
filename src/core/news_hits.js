/* =============================================================================
 * news_hits.js — 「消息面 → 池内标的 / 关联链」匹配（**唯一实现**）
 *
 * 为什么需要它（用户目标，2026-10-02）：
 *   用户在手机上用**财联社 / 金十数据**看快讯判断走势。看板原先的消息面（`ai_news.json`）
 *   只能由 AI 逐条手写 —— 于是"手机上刷到的"与"看板里有的"是两份东西，靠人两头对。
 *   要把快讯自动接进来，缺的**不是抓取**（`news_feed.js` 管抓），而是这一层判定：
 *   **一条快讯到底说的是哪只票 / 哪条链**。判定只许有一份，故本模块是纯函数叶子。
 *
 * 三条匹配（都只做**字面/字段**层面的判定，不做语义、不调模型）：
 *   ① 股票名（`presets.js` 里 941 个唯一名字，长度 ≥2）：命中即"这条消息点到了这只票"；
 *   ② 链关键词（链 label 去掉 emoji 与「产业链/链」尾巴后的词）：命中即"这条消息与这条链有关"；
 *   ③ **来源直接给了关联股票**（财联社快讯的 `stock_list[].StockID`，形如 `sh688256`）：
 *      这是**权威字段**，查到就采信 —— 摘要文本里没写公司简称（"寒武纪：前副总经理变更诉讼"里
 *      有名字，但很多快讯标题只写"公司/控股股东"）时，只有它能救回来。
 *
 * ⚠ 纪律（本模块**只给证据，不改分数**）：
 *   · 输出里**没有**"建议买入/看多"这类结论 —— 消息面在本项目里是 **E0 并列层**
 *     （未回测，见 `docs/ai_news_agent.md`）：机器只负责"把它归到哪只票/哪条链"，
 *     不改 picks 名次、不进记分卡、不影响任何阈值。
 *   · 命中是**字面**的：短名（<2 字）不参与（1 字名会疯狂误报，宁可漏报）；
 *     同名多码（如"华虹公司/华虹半导体"这类）**全部返回**，让看的人自己分辨。
 *   · **简称本身是常用词**的票（`LITERAL` 表，实测踩过：快讯讲特朗普与 Grok，却命中「机器人(300024)」）
 *     默认**只认别名** —— 别名写在 `presets.js` 的 `alias` 字段（如 `alias:"新松"`），
 *     或用 `NEWS_HITS_LITERAL=词1,词2` 追加。宁可少报，不要假报。
 *   · 判不了就返回空命中（`hits:[]`），**绝不猜**。
 *
 * 纯函数：本模块不读写任何文件、不 require 任何别的 src 模块 ⇒ 前端/服务端/测试都能直接用。
 * ==========================================================================*/
"use strict";

/* 链 label 里的装饰（emoji / 变体选择符 / 零宽）—— `🧠 存储产业链` 要能剥成 `存储` */
const DECOR = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{27BF}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}]/gu;
/* 拆分关键词用的分隔符（label 里出现过 + / 空格 / · / 顿号 / 斜杠 / 全角竖线） */
const SPLIT = /[\s+·、，,\/|｜]+/;
/* 尾部这类词不是关键词本身（`存储产业链` → `存储`；`电力电网核电` 不拆，它是一个词） */
const TAIL = /(产业链|链|板块|行业|概念)$/;
/* 名单里"最不像公司名"的词：太泛，命中等于噪声（实测 `消费`/`资源`/`设备`/`材料` 会命中大半条宏观快讯） */
const GENERIC = { "消费": 1, "资源": 1, "设备": 1, "材料": 1, "银行": 1, "保险": 1, "券商": 1, "汽车": 1, "半导体": 1, "电力": 1 };

/* ---------- 公司名 == 常用词：只认别名，不认那个词 ----------
 * 为什么必须有这一层（2026-10-02 实测抓出来的假阳性，不是想出来的）：
 *   池内有只票的公司简称就叫「机器人」(300024)。而金十一条讲**特朗普与 Grok** 的
 *   国际快讯里带了一句「机器人」，于是它被命中成"这条消息点到了机器人(300024)"——
 *   推送里出现这种条目，用户会开始不信这一整条链路。
 * 判据不是感觉：**简称本身是常用名词**时，字面匹配的分辨率就是 0（中文没有词边界），
 * 换个词表、加英文词边界都救不了。所以：
 *   · 这些名字**默认不作为命中依据**（要标这类票，请给它的别名）；
 *   · 别名（`presets.js` 的 `alias` 字段，如 `alias:"新松"`）**照常命中** —— 别名越长越具体，越不会误报；
 *   · 用户可追加：`NEWS_HITS_LITERAL=词1,词2`（环境变量，逗号分隔）—— 不改代码也能救急，
 *     但**只许加、不许多一份规则**（判据仍在这里）。
 * 这份表是"已知的坑"，不是穷举：宁可少报，也不要假报（`impactOf` 的 low 档就是为此留的）。 */
const LITERAL = { "机器人": 1, "中国平安": 1, "中国联通": 1, "中国电信": 1, "中国人寿": 1, "中国石化": 1, "中国石油": 1, "万科A": 1, "华夏银行": 1, "民生银行": 1, "招商银行": 1, "浦发银行": 1, "光大银行": 1, "中信银行": 1 };
function literalWords() {
  const extra = String(process.env.NEWS_HITS_LITERAL || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
  const m = Object.assign({}, LITERAL);
  extra.forEach(function (w) { m[w] = 1; });
  return m;
}
/* 该名字能不能单独当命中依据：是常用词 ⇒ 只有**别名**能代表它。 */
function isLiteral(name) { return !!literalWords()[String(name || "").trim()]; }

/** 把 `data/presets.js` 的链表整理成"可匹配"的形状（纯函数：注入 perChain 便于测试）。
 *  @param perChain `{ <链key>: { label, stocks:[{code,name}] } }` —— 只取这一层，多余字段忽略
 *  @returns { stocks:[{code,name,preset}], chainKw:[{kw,key,label}] }（都按稳定顺序） */
function index(perChain) {
  const chains = perChain || {};
  const stocks = [];
  const chainKw = [];
  const seenKw = {};                       // 同一个词只归**第一条**链（顺序稳定 ⇒ 结果可复现）
  Object.keys(chains).forEach(function (k) {
    const c = chains[k] || {};
    const label = String(c.label == null ? k : c.label);
    (Array.isArray(c.stocks) ? c.stocks : []).forEach(function (s) {
      if (!s || s.code == null) return;
      stocks.push({ code: String(s.code), name: s.name == null ? "" : String(s.name), preset: k,
        alias: s.alias == null ? "" : String(s.alias) });
    });
    label.replace(DECOR, " ").split(SPLIT).forEach(function (w) {
      const kw = String(w).replace(TAIL, "").trim();
      if (kw.length < 2 || GENERIC[kw] || seenKw[kw]) return;
      seenKw[kw] = 1;
      chainKw.push({ kw: kw, key: k, label: label });
    });
  });
  return { stocks: stocks, chainKw: chainKw };
}

/* 名字索引：>=2 字才参与；同名多码全留（`byName` 的值是数组）。
 * 名字是"常用词"的（`LITERAL`）**不进名字索引** —— 它们只能靠别名命中。 */
function nameIndex(stocks) {
  const m = Object.create(null);
  (Array.isArray(stocks) ? stocks : []).forEach(function (s) {
    const n = String(s.name || "").trim();
    if (n.length < 2 || isLiteral(n)) return;
    (m[n] = m[n] || []).push(s);
  });
  return m;
}
/* 别名索引：`alias` 里 >=2 字的片段（`|`/`,`/`、` 分隔）→ 该票。别名不受 LITERAL 限制。 */
function aliasIndex(stocks) {
  const m = Object.create(null);
  (Array.isArray(stocks) ? stocks : []).forEach(function (s) {
    String(s.alias || "").split(/[|,、，\/]+/).forEach(function (a) {
      const w = a.trim();
      if (w.length < 2) return;
      (m[w] = m[w] || []).push(s);
    });
  });
  return m;
}

/* ---------- 来源自带的关联股票（③）：财联社 `stock_list[].StockID` ----------
 * 实测形状（2026-10-02）：`{"name":"寒武纪","StockID":"sh688256","RiseRange":-3.54,"last":1009.01,…}`
 * ⇒ 代码是 **`sh`/`sz` + 6 位**。本函数只做一件事：把它规范化成 6 位代码；
 *   **`sh688256` 这类与 `688256.SH` 都能吃**（只取头 6 位数字），其它形状一律返回 null（不猜）。 */
function parseStockCode(v) {
  const s = String(v == null ? "" : v);
  const m = s.match(/(\d{6})/);
  return m ? m[1] : null;
}
/** 取一条快讯**来源自带的**关联股票（③）。没给 / 形状不认识 ⇒ `[]`（绝不猜）。 */
function stockOf(entry) {
  const arr = (entry && entry.stocks) || [];
  const out = [];
  (Array.isArray(arr) ? arr : []).forEach(function (x) {
    /* 允许两种形状：`"sh688256"` 或 `{ StockID:"sh688256", name:"寒武纪" }` */
    const raw = typeof x === "string" ? x : (x && (x.StockID || x.stock_id || x.code));
    const code = parseStockCode(raw);
    if (!code) return;
    if (out.some(function (y) { return y.code === code; })) return;
    out.push({ code: code, name: (x && x.name) ? String(x.name) : null, by: "cls" });
  });
  return out;
}

/** 把"来源直接关联"合并进字面匹配结果：同一只票只留一条（`by` 记下**实际命中的那串字**，
 *  来源直接关联的 `by` 写 `"来源关联"` —— 事后看得出这条命中是**算出来的**还是**别人给的**）。
 *  @param codeMap 可选：`code → {name,preset}`（由 `codeIndex()` 建），用来给来源只给了代码的条补齐名字。 */
function mergeStocks(hit, direct, codeMap) {
  const out = (hit && Array.isArray(hit.stocks) ? hit.stocks.slice() : []);
  const mp = codeMap || {};
  (Array.isArray(direct) ? direct : []).forEach(function (d) {
    if (!d || !d.code) return;
    if (out.some(function (x) { return x.code === d.code; })) return;
    const m = mp[d.code] || null;
    out.push({ code: d.code, name: d.name || (m && m.name) || null,
      preset: (m && m.preset) || null, by: "来源关联" });
  });
  return out;
}
/** `code → {name,preset}`：池内标的按**代码**反查（`presets.js` 是唯一真相源）。 */
function codeIndex(stocks) {
  const m = Object.create(null);
  (Array.isArray(stocks) ? stocks : []).forEach(function (s) {
    if (!s || s.code == null || m[String(s.code)]) return;
    m[String(s.code)] = { name: s.name || null, preset: s.preset || null };
  });
  return m;
}

/** 纯匹配：文本 → { stocks:[{code,name,preset,by}], chains:[{key,label,kw}], by }
 *  @param text  标题+正文（调用方拼好；空白/换行无所谓）
 *  @param idx   `index()` 的返回值（idx.stocks / idx.chainKw）；也可直接给 `{stocks,chainKw}`
 *  @returns 命中集（**稳定顺序**：股票先按 presets 出现顺序，链按关键词出现顺序、同链去重）
 *  ⚠ 名字是常用词的票（`LITERAL`）只认别名 —— `by` 记下**实际命中的那串字**，便于事后核查。 */
function match(text, idx) {
  const t = String(text == null ? "" : text);
  const I = idx || {};
  const out = { stocks: [], chains: [], by: null };
  if (!t) return out;
  /* ① 股票名 / 别名 */
  const ni = Object.assign({}, I.__alias || (I.__alias = aliasIndex(I.stocks)), I.__byName || (I.__byName = nameIndex(I.stocks)));
  Object.keys(ni).forEach(function (n) {
    if (t.indexOf(n) < 0) return;
    ni[n].forEach(function (s) {
      if (out.stocks.some(function (x) { return x.code === s.code; })) return;
      out.stocks.push({ code: s.code, name: s.name, preset: s.preset, by: n });
    });
  });
  /* ② 链关键词 */
  const seen = Object.create(null);
  (I.chainKw || []).forEach(function (k) {
    if (t.indexOf(k.kw) < 0) return;
    if (seen[k.key]) return;
    seen[k.key] = 1;
    out.chains.push({ key: k.key, label: k.label, kw: k.kw });
  });
  out.by = out.stocks.length ? "stock" : (out.chains.length ? "chain" : null);
  return out;
}

/* 影响度：只按**能核的事实**定档，不猜情绪 ——
 *   high = 源标记为重要（金十 important=1）
 *   mid  = 命中了具体标的（这条消息点到了池内的票）
 *   low  = 只命中链 / 什么都没命中（宏观快讯，只做背景）
 * ⚠ 这条规则必须与 `test/test_news_feed.js` 的负向用例对得上：改档位要一起改测试。 */
function impactOf(hit, opts) {
  const o = opts || {};
  if (o.important) return "high";
  return (hit && hit.stocks && hit.stocks.length) ? "mid" : "low";
}

/* 情绪：**只用可核的关键词**，且多空词同时出现时**判中性**（宁可 neutral，不硬猜方向）。
 * 词表刻意短而具体（"利好"这种泛词不进 —— 它常出现在"无实质利好"里）。 */
const BULL = ["中标", "获批", "签订", "签署", "涨价", "提价", "回购", "增持", "预增", "扭亏", "量产", "突破", "放量", "扩产", "落地", "超过预期", "超预期"];
const BEAR = ["立案", "处罚", "警示函", "问询函", "减持", "退市", "亏损", "预亏", "下调", "终止", "解禁", "商誉减值", "违规", "爆雷", "跌停"];
function sentimentOf(text) {
  const t = String(text == null ? "" : text);
  const b = BULL.filter(function (w) { return t.indexOf(w) >= 0; });
  const s = BEAR.filter(function (w) { return t.indexOf(w) >= 0; });
  if (b.length && !s.length) return { sentiment: "bull", confidence: 0.6, words: b };
  if (s.length && !b.length) return { sentiment: "bear", confidence: 0.6, words: s };
  if (b.length && s.length) return { sentiment: "neutral", confidence: 0.4, words: b.concat(s) };
  return { sentiment: "neutral", confidence: null, words: [] };
}

/** 一句话说清"这条消息点到了谁"（看板 + 推送共用**同一句**，免得两处措辞各说各话）。
 *  没命中 ⇒ 空串（调用方别硬写"未命中"）。 */
function describe(hit, opts) {
  const o = opts || {};
  const h = hit || {};
  const parts = [];
  if (h.stocks && h.stocks.length) {
    const arr = h.stocks.slice(0, o.maxStocks || 5).map(function (x) { return x.name + "(" + x.code + ")"; });
    parts.push("命中 " + h.stocks.length + " 只：" + arr.join("、") + (h.stocks.length > (o.maxStocks || 5) ? " 等共 " + h.stocks.length + " 只" : ""));
  }
  if (h.chains && h.chains.length) {
    const arr = h.chains.slice(0, o.maxChains || 3).map(function (x) { return x.label; });
    parts.push("关联 " + arr.join(" / ") + (h.chains.length > (o.maxChains || 3) ? " 等 " + h.chains.length + " 条链" : ""));
  }
  return parts.join("｜");
}

module.exports = { index: index, nameIndex: nameIndex, aliasIndex: aliasIndex, isLiteral: isLiteral,
  literalWords: literalWords, parseStockCode: parseStockCode, stockOf: stockOf, mergeStocks: mergeStocks,
  codeIndex: codeIndex, match: match, impactOf: impactOf,
  sentimentOf: sentimentOf, describe: describe,
  BULL: BULL, BEAR: BEAR, GENERIC: GENERIC, LITERAL: LITERAL, DECOR: DECOR, TAIL: TAIL };
