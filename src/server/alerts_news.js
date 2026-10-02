/* =============================================================================
 * alerts_news.js — 「消息面 → 池内标的」联动提醒（用户目标，2026-10-02）
 *
 * 为什么需要它：
 *   用户的话是「定时搜索消息面……**并且联动提醒检查股票**」。前一半由 `news_feed.js`
 *   （抓取，落 `ai_news.json` + `news_feed.json` 台账）完成；这一半是**提醒**：
 *   抓到的快讯点到了池子里的哪只票，就按告警链路推一条 —— 用户不用一直盯着手机刷。
 *
 * 数据来源：`<数据根>/news_feed.json` 的**最近几轮**命中明细（由 `news_feed.js` 写）。
 *   本模块**只读取与格式化**：不重抓、不重新匹配、不改判定（匹配的唯一实现在
 *   `src/core/news_hits.js`，抓取的唯一实现在 `src/fetch/news_feed.js`）。
 *
 * ★ 默认**关闭**，两条硬理由（都是本仓自己的红线，不是偷懒）：
 *   ① 环路纪律：有外部副作用的动作默认不执行，要 `--allow-push`（`loop_act.js` 的注释逐字写着
 *      "例如 alerts 会真的推送告警"）。而告警链的连续评估又由**长驻服务**的计时器驱动 ——
 *      服务端计时器不认那个开关。开了就没人能把"和刚刚修好的两条推送链"分开取证。理由：与既有守则一致。
 *      所以本通道默认 `on:false`，与「连榜告警」（`PICK_DEFAULT.on = false`）同一处置。
 *   ② 实测（2026-10-02）：金十那 40 条快讯**命中池内标的 0 条** —— 绝大多数是宏观/外盘。
 *      默认开也不会有推送，只会在台账里留一行噪声。
 *   要开：`ALERT_NEWS=1`（或用户自己在前端配置里开，见"以后"。目前只有环境变量这一个开关）。
 *
 * 开关（全部环境变量）：
 *   ALERT_NEWS=1                打开联动提醒（默认关）
 *   ALERT_NEWS_WINDOW_H=48      只推最近 N 小时命中（默认 48 —— 老消息再推一次是骚扰）
 *   ALERT_NEWS_IMPORTANT_ONLY=1 只推源标记为"重要"的（默认 0 = 重要+命中标的都推）
 *   ALERT_NEWS_TOP=n            一条推送里最多列几只（默认 5）
 *   ALERT_NEWS_KINDS=stock,chain 命中口径（默认 stock —— 只推"点到具体标的"的那些；
 *                              chain 需要快讯自带链关键词命中，噪声大，默认不推）
 *
 * ⚠ 与「消息面 E0 并列层」的关系：这条通道**只提醒"去看"，不改任何分数/名单/阈值** ——
 *   推送文案里不带"建议买入/看多"这类结论（消息面未回测，见 `docs/ai_news_agent.md` §5）。
 * ==========================================================================*/
"use strict";
const DATA = require("../../data_root.js").DATA;

/* 规则名 → 展示名（**只服务端推送用**，所以不并进 `alerts_core` 那份前后端共享的 LABEL 表）。
 * 与 `alerts_side.js` 同一处置。 */
const LABEL = { newsHit: "消息面命中" };
const DEFAULT = { on: false, windowH: 48, importantOnly: false, top: 5, kinds: "stock" };

function cfg() {
  const c = Object.assign({}, DEFAULT);
  if (process.env.ALERT_NEWS === "1") c.on = true;
  const w = parseFloat(process.env.ALERT_NEWS_WINDOW_H || "");
  if (isFinite(w) && w > 0) c.windowH = w;
  if (process.env.ALERT_NEWS_IMPORTANT_ONLY === "1") c.importantOnly = true;
  const t = parseInt(process.env.ALERT_NEWS_TOP || "", 10);
  if (isFinite(t) && t > 0) c.top = t;
  if (process.env.ALERT_NEWS_KINDS) c.kinds = String(process.env.ALERT_NEWS_KINDS);
  return c;
}

/* 取"最近 windowH 小时内"的命中明细（看 `news_feed.json` 的 rounds）。
 * 为什么按时间而不是按轮次：台账每轮都写，服务重启/环路补跑都会多出轮次 ——
 * 按轮次取会让窗口随"跑得多勤"漂移；按时间取才是用户理解的"最近两天"。 */
function recentHits(ledger, opts) {
  const o = opts || {};
  const nowMs = o.now ? new Date(o.now).getTime() : Date.now();
  const winMs = Math.max(1, o.windowH || 48) * 3600 * 1000;
  const out = [];
  const seen = Object.create(null);
  const rounds = (ledger && ledger.rounds) || [];
  /* 从**最新的一轮往回**扫：同一条快讯可能在多轮里都出现（抓取是重复的），取最早那次即可 */
  for (let i = rounds.length - 1; i >= 0; i--) {
    const r = rounds[i];
    if (!r || !Array.isArray(r.items)) continue;
    r.items.forEach(function (x) {
      if (!x || !x.ts || !x.code) return;
      const ms = new Date(x.ts).getTime();
      if (!isFinite(ms) || nowMs - ms > winMs) return;
      const k = String(x.ts) + "|" + String(x.code);
      if (seen[k]) return;
      seen[k] = 1;
      out.push(x);
    });
  }
  /* 最新的排前面：推送标题取第一条，用户先看到最新那条 */
  out.sort(function (a, b) { return String(b.ts).localeCompare(String(a.ts)); });
  return out;
}

/* 展示文案：**一句话说清"哪只票、什么消息、什么时候、去哪儿看"**。
 * 判定值（sentiment/impact）是机器按可核事实填的，这里只做**措辞**，不加结论。 */
function fmtOne(x, maxTitle) {
  const when = String(x.ts || "").slice(5, 16).replace("T", " ");
  const t = String(x.title || "").replace(/\s+/g, " ").slice(0, maxTitle || 60);
  return x.name + "(" + x.code + ") " + when + "：" + t;
}

/** 评估：命中明细 → 告警条目（纯函数，便于测试；不读文件、不写文件）。
 *  @returns [{code,name,rule:"newsHit",level,msg,...}]（level: up=机会/提醒去看，down=风险） */
function evaluate(list, c) {
  const cc = Object.assign({}, DEFAULT, c || {});
  const kinds = String(cc.kinds || "stock");
  const items = [];
  (Array.isArray(list) ? list : []).forEach(function (x) {
    if (!x || !x.code) return;
    if (cc.importantOnly && !x.important) return;
    const byStock = x.by && String(x.by).length ? true : false;   /* 点到具体标的（vs 只命中链） */
    if (kinds.indexOf("chain") < 0 && !byStock) return;
    /* 档位：high = 源标重要 → 当**风险**推（宁可让人看一眼，也不让它淹在机会里）；其余当机会提醒。
     * ⚠ 这不是"看多/看空"的判断 —— 只是"这条要不要叫醒你"的分档。 */
    const level = x.impact === "high" ? "down" : "up";
    items.push({ code: String(x.code), name: String(x.name || x.code), rule: "newsHit", level: level,
      ts: x.ts, impact: x.impact || "", sentiment: x.sentiment || "",
      title: String(x.title || ""), chains: x.chains || [], by: x.by || "",
      /* `newsId` 是"这条快讯推过没有"的键（`collect` 读告警日志时按它判重）：没有它，
       * 同一条快讯会被 30 分钟一次的评估反复推出去。 */
      newsId: String(x.id || (x.ts + "|" + x.code)),
      msg: fmtOne(x, 60) });
  });
  return items;
}

/** 采集（读台账 + 组装；**不写任何文件** —— 投递由 `alerts_server.run` 统一做）。
 *  @param store 告警日志（`readLog()` 的返回值；用它判"这一条快讯**推过没有**"）
 *  @param opts  { dir, now } 数据根 / 当前时刻（测试注入）
 *  @returns { items, meta?, skipped? } */
function collect(store, opts) {
  const o = opts || {};
  const c = cfg();
  if (!c.on) return { items: [], skipped: "消息面联动提醒未开启（默认关；要开：ALERT_NEWS=1）" };
  let NF = null;
  try { NF = require("../fetch/news_feed.js"); } catch (e) { return { items: [], skipped: "news_feed.js 未加载：" + e.message }; }
  const led = NF.readLedger(o.dir || DATA);
  if (!led || !Array.isArray(led.rounds) || !led.rounds.length) {
    return { items: [], skipped: "还没有抓取台账（news_feed.json 为空或未生成）" };
  }
  const hits = recentHits(led, { windowH: c.windowH, now: o.now });
  if (!hits.length) return { items: [], skipped: "最近 " + c.windowH + " 小时内没有命中池内标的的快讯" };
  /* ★ 「这一条快讯推过没有」以**告警日志本身**为准（`code` = 快讯 id，`ts` = 快讯时间）——
   *   与 `alerts_side.js` 同一处置：留痕一行代表一条快讯，而**休市日/夜间一天里会评估上百次**
   *   （每条推送默认只重复 30 分钟内去重一次）。不这么做，同一条快讯会每 30 分钟重推一遍。 */
  const pushed = Object.create(null);
  ((store && store.items) || []).forEach(function (x) {
    if (x && x.rule === "newsHit" && x.newsId) pushed[String(x.newsId)] = 1;
  });
  const fresh = hits.filter(function (x) { return !pushed[String(x.id)]; });
  if (!fresh.length) return { items: [], skipped: "命中过的快讯都推过了（最近 " + c.windowH + " 小时内）",
    meta: { windowH: c.windowH, hits: hits.length, fresh: 0 } };
  const items = evaluate(fresh, c);
  if (!items.length) return { items: [], skipped: "最近 " + c.windowH + " 小时内的命中都被过滤掉了（口径 kinds=" + c.kinds + "）" };
  const top = Math.max(1, c.top);
  /* 一条推送 = 最近 `top` 条命中（**最新的在前**）：快讯的价值就在**它自己的时间点**上，
   * 合并成"日报"会把"什么时候说的"这个最有用的信息抹掉。 */
  const head = items.slice(0, top);
  return { items: [{
    code: "newsfeed", rule: "newsHit",
    level: items.some(function (x) { return x.level === "down"; }) ? "down" : "up",
    name: "消息面命中 " + items.length + " 条",
    msg: head.map(function (x) { return x.msg; }).join("；") +
      (items.length > top ? "；等共 " + items.length + " 条" : ""),
    hits: head
  }], meta: { windowH: c.windowH, hits: hits.length, fresh: items.length, shown: head.length,
    importantOnly: c.importantOnly, kinds: c.kinds, lastOkAt: led.lastOkAt || null } };
}

module.exports = { LABEL: LABEL, DEFAULT: DEFAULT, cfg: cfg, recentHits: recentHits, evaluate: evaluate,
  collect: collect, fmtOne: fmtOne };
