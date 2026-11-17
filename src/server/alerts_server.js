#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * alerts_server.js — 服务端主动告警（E2-5）+ 推送投递（E4-4）
 *
 * 与前端的关系（关键）：
 *   规则**只有一套**：alerts_core.js（PC/手机/服务端共用）。服务端每次快照落盘后，
 *   用同一套规则在服务端再算一遍 → 前端看到的和推送出去的不会漂移。
 *
 * 触发链：
 *   快照成功 → buildContext()（读 market_latest.json / daily_bars / positions / 预警配置）
 *            → AAlerts.eval(pool=持仓+自选) → 去重（同标的同规则 30 分钟）
 *            → 写 alerts_log.json（最近 500 条）
 *            → 推送：Web Push（手机/桌面通知）+ Webhook（Server酱/企业微信/自定义）
 *
 * 为什么告警范围默认"持仓 + 自选"：全库 792 只 × 11 条规则每天会推上百条，等于没告警。
 *   要改就在 memo.json 的 aacfg.scope 里改（或环境变量 ALERT_SCOPE=all，**显式设了就以它为准**）；见 CFG.scope 那行。
 *
 * 环境变量：
 *   ALERT_WEBHOOK    webhook 地址（Server酱 / 企业微信机器人 / 任意 POST JSON 的地址）
 *   ALERT_WEBHOOK_TPL 可选，请求体模板；默认 Server酱 风格 {title, desp}
 *   ALERT_SCOPE      watch（默认）| all | pos
 *   ALERT_MIN_LEVEL  down（默认，只推风险类）| all（含机会类）
 *   ALERT_DEDUP_MIN  去重窗口（分钟，默认 30）
 *   ALERT_OFF=1      关闭服务端告警
 *   ALERT_SIDE=0     关闭「侧别信号」告警（**默认开**：🎯低位转折 / 🚀强势回踩 / ⭐精选 当天触发就推一条汇总；
 *                    采集与口径在 `alerts_side.js`，它不属于股票通道 ⇒ 不受 ALERT_MIN_LEVEL 影响）
 *   ALERT_SIDE_TOP=n 侧别汇总每条最多列几只（默认 8；低位转折一天可上百只，绝不逐只推）
 *   ⚠ `ALERT_WEBHOOK` 未设置时读 `<数据根>/.alert_webhook` —— 它是**密钥**（Server酱 SendKey）：
 *     写进 `deploy/*.service` 会进版本库，而不落一处又会让"重启就丢配置、静默收不到推送"。
 *     该文件在 `data/` 下，已被 `.gitignore` 的 `data/*` 忽略。
 *
 * 期货异动告警（复用同一条投递链路：去重 → alerts_log.json → Webhook → Web Push）：
 *   ALERT_FUT=0        关闭期货告警（默认开）
 *   ALERT_FUT_DIR      both（默认，涨跌都推）| up（只推上涨）| down（只推下跌）
 *   ALERT_FUT_PCT      JSON 覆盖阈值，如 '{"hf_CL":4,"hf_CHA50CFD":0.5}'
 *   ALERT_FUT_MIN      期货独立计时器的间隔分钟（默认 15；0 = 只跟随快照，不开夜盘计时器）
 *   ALERT_FUT_GAP_SEC  期货评估最小间隔秒（默认 120，防抖）
 * 说明：期货**不受 ALERT_MIN_LEVEL 影响** —— 它的 level 是"涨/跌"而非"机会/风险"，
 *   一个 +4% 的原油既是上游利好也是下游成本，用风险等级去过滤会把它错误丢掉。
 *
 * 用法：
 *   node alerts_server.js --once          # 立刻按当前快照评估一次并推送（手动验证用）
 *   node alerts_server.js --dry           # 只评估+打印，不推送不写文件
 *   node alerts_server.js --dry --futures-only   # 只评估期货阈值
 *   node alerts_server.js --test-push     # 给所有已登记订阅发一条测试通知
 *   node alerts_server.js --test-webhook  # 给 webhook 发一条测试通知（订阅数为 0 时它是唯一可验证的通道）
 *   node alerts_server.js --clear-log     # 清空 alerts_log.json
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const FR = require("../shared/fresh_require.js");   /* ★ 2026-10-02：日线必须**新鲜读取**（见 buildContext 里的判据） */

let DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」（init(dir) 可覆盖） */
let Push = null;
try { Push = require("./push_core.js"); } catch (e) { /* 缺 push_core 时只做 webhook */ }

const CFG = {
  /* 默认只推"持仓"：全库扫描一天能出上百条，等于没有告警。
   * ⚠ 这里只是**没配置时的兜底**（"默认 pos"）——显式设了 `ALERT_SCOPE` 就用它，没设就用前端同步上来的
   *   `memo.aacfg.scope`（用户「⚙ 预警设置」里选的那个），两者都没有才回落到 "pos"。见 buildContext 里的 cfg 合成。 */
  scope: process.env.ALERT_SCOPE || "pos",
  minLevel: process.env.ALERT_MIN_LEVEL || "down",
  dedupMin: parseInt(process.env.ALERT_DEDUP_MIN || "30", 10),
  webhook: process.env.ALERT_WEBHOOK || "",
  webhookTpl: process.env.ALERT_WEBHOOK_TPL || "",
  off: process.env.ALERT_OFF === "1"
};

const P = f => path.join(DIR, f);
/* ★ N302：订阅表 / 告警历史的读写收口到唯一实现 `alerts_stores.js`（字节层是 `ledger_file.js`）。
 *   原来这一层是 `try { readFileSync + JSON.parse } catch { 回默认值 }` ⇒ 实测：
 *   `push_subs.json` 损坏后一次订阅请求把**所有人**的订阅抹成 1 条；`alerts_log.json` 同理。 */
const Stores = require("./alerts_stores.js").init(DIR);
const POS_STORE = require("./positions_store.js").create(DIR);
const Ctx = require("./alerts_context.js").init(DIR, { stores: Stores, positions: POS_STORE, defaultScope: CFG.scope });

/* ---------- 订阅表 / 告警历史（实现住在 `alerts_stores.js`；这里只做转发，保住对外符号） ---------- */
const subsPath = () => "push_subs.json";
const readSubs = () => Stores.subs.read();
const addSub = (sub, user) => Stores.subs.add(sub, user);
const removeSub = endpoint => Stores.subs.remove(endpoint);
const readLog = () => Stores.log.read();
const writeLog = (store, force) => Stores.log.write(store, force);
function dedupFilter(items, store, dedupMin) {
  const now = Date.now(), winMs = dedupMin * 60000;
  const recent = {};
  store.items.forEach(x => {
    const t = Date.parse(x.ts || 0);
    if (!isNaN(t) && now - t < winMs) recent[x.code + "|" + x.rule] = true;
  });
  const keep = [], dropped = [];
  items.forEach(x => {
    if (recent[x.code + "|" + x.rule]) { dropped.push(x); return; }
    recent[x.code + "|" + x.rule] = true;      // 同一轮内也去重
    keep.push(x);
  });
  return { keep: keep, dropped: dropped };
}

/* ---------- 上下文：把服务端数据拼成 alerts_core 需要的形状 ----------
 * ★ 2026-10-02：整块搬到 `alerts_context.js`（本文件是长度棘轮热点，只许拆分不许加长）——
 *   那里同时住着本轮修掉的两条缺陷（日线走新鲜读取 / scope 三档口径），来历见那边的文件头。 */
function buildContext() { return Ctx.build(DIR, { defaultScope: CFG.scope }); }
/* 期货看板配置（分组/默认清单/期货→A股联动表）—— 实现搬到 `alerts_context.js`，这里保住对外符号 */
function readFuturesData(dir) { return Ctx.readFuturesData(dir || DIR); }

/* ---------- 评估 ---------- */
function evaluate(opts) {
  const o = opts || {};
  const ctx = o.ctx || buildContext();   /* ★ 2026-11-17 可注入同一份 ctx：对拍类判据必须两边喂**同一份**快照上下文，否则盘中 5 分钟快照落在两次读之间 ⇒ 假红（实测 10:12 命中） */
  if (ctx.error) return { error: ctx.error };
  const cfg = Object.assign({}, ctx.cfg, o.cfg || {});
  const list = ctx.AAlerts.eval({ map: ctx.map, bars: ctx.bars, meta: ctx.meta, positions: ctx.positions, cfg: cfg, today: ctx.today, pool: ctx.pool });
  const groups = ctx.AAlerts.group(list);
  const LABEL = ctx.AAlerts.LABEL;
  const items = list.map(x => ({
    code: x.code, name: x.name, rule: x.rule, level: x.level,
    label: LABEL[x.rule] || x.rule, msg: x.msg, ts: new Date().toISOString()
  }));
  return { items: items, groups: groups, cfg: cfg, pool: ctx.pool.length, snapTs: ctx.snapTs, today: ctx.today, mine: ctx.mine };
}

/* ---------- 期货：阈值配置 + 行情 + 评估 ---------- */
/* 阈值来源优先级：环境变量 > memo.json 的 aacfg.fut（前端调过并同步上来的）> alerts_core 默认。
 * 与股票规则同一套默认值，保证"面板上看到的阈值"和"推送依据的阈值"是同一个数。 */
function futCfg() {
  const AAlerts = require("../core/alerts_core.js");
  const memo = Stores.read("memo.json", null).store;
  const accts = (memo && memo.accounts) || {};
  let fromMemo = null;
  Object.keys(accts).forEach(u => {
    if (!fromMemo && accts[u] && accts[u].aacfg && accts[u].aacfg.fut) fromMemo = accts[u].aacfg.fut;
  });
  const cfg = Object.assign({}, AAlerts.FUT_DEFAULT, fromMemo || {});
  cfg.pct = Object.assign({}, AAlerts.FUT_DEFAULT.pct, (fromMemo && fromMemo.pct) || {});
  if (process.env.ALERT_FUT === "0") cfg.on = false;
  if (process.env.ALERT_FUT_DIR) cfg.dir = process.env.ALERT_FUT_DIR;
  if (process.env.ALERT_FUT_PCT) {
    try { Object.assign(cfg.pct, JSON.parse(process.env.ALERT_FUT_PCT)); } catch (e) { /* 非法 JSON 忽略 */ }
  }
  return cfg;
}

/* 抓行情 + 评估阈值。观察范围 = 阈值表列出的品种 ∪ 看板默认清单，
 * 这样"看板上能看到的品种"都有告警，不会出现"面板有、告警没有"的盲区。 */
async function collectFutures(o) {
  const AAlerts = require("../core/alerts_core.js");
  const cfg = futCfg();
  if (!cfg.on) return { items: [], skipped: "期货告警已关闭（ALERT_FUT=0 或 fut.on=false）" };
  const FD = readFuturesData() || {};
  const codes = Object.keys(cfg.pct || {});
  ((FD.FUT_DEFAULT) || []).forEach(x => { if (x && x.c && codes.indexOf(x.c) < 0) codes.push(x.c); });
  let F;
  try { F = require("../fetch/futures_fetch.js"); } catch (e) { return { items: [], skipped: "futures_fetch.js 未加载：" + e.message }; }
  const r = await F.fetchQuotes(codes, { fresh: !!(o && o.freshFut), fetchText: o && o.fetchText, ttl: o && o.ttl });
  if (!r.ok) return { items: [], skipped: "行情抓取失败：" + (r.error || "未知"), meta: { codes: codes.length } };
  const items = AAlerts.evalFutures(cfg, r.items, FD.FUT_MAP);
  return { items: items, cfg: cfg,
    meta: { codes: codes.length, usable: r.usable, ts: r.ts, stale: !!r.stale, error: r.error || "" } };
}

/* 给告警条目补 label 与 ts —— 与股票路径 evaluate() 做的事一致。
 * ⚠ 单独抽出来是有原因的：dedupFilter 用 Date.parse(x.ts || 0) 判断"最近是否推过"，
 * ts 缺失会得到 NaN，那条记录**永远进不了去重记忆**，表现为同一标的每轮重复推送、
 * 日志里重复堆积（实测踩过）。抽成函数后可以被测试直接钉住这个不变量。 */
function stampItems(list, labels) {
  const now = new Date().toISOString();
  return (list || []).map(x => Object.assign({}, x, {
    label: (labels && labels[x.rule]) || x.rule, ts: now
  }));
}
function stampFutures(list) { return stampItems(list, require("../core/alerts_core.js").FUT_LABEL); }
function stampPicks(list) { return stampItems(list, require("../core/alerts_core.js").PICK_LABEL); }
/* ★ N376（2026-10-02）：消息面命中也有自己的 label 表（在 `alerts_news.js`，只服务端推送用） */
function stampNews(list) { return stampItems(list, require("./alerts_news.js").LABEL); }

/* ---------- 连榜新进：读 picks_log.json 的连榜表 ---------- */
/* 配置来源：环境变量 > memo.json 的 aacfg.pick（前端「⚙ 预警设置」调的）> alerts_core 默认。
 * 阈值用同一份 aacfg 就自动跟着 /api/sync 走，不需要第二条同步链路。 */
function pickCfg() {
  const AAlerts = require("../core/alerts_core.js");
  const memo = Stores.read("memo.json", null).store;
  const accts = (memo && memo.accounts) || {};
  let fromMemo = null;
  Object.keys(accts).forEach(u => {
    if (!fromMemo && accts[u] && accts[u].aacfg && accts[u].aacfg.pick) fromMemo = accts[u].aacfg.pick;
  });
  const cfg = Object.assign({}, AAlerts.PICK_DEFAULT, fromMemo || {});
  if (process.env.ALERT_PICK === "0") cfg.on = false;
  const envMin = parseInt(process.env.ALERT_PICK_MIN || "", 10);
  if (isFinite(envMin) && envMin > 0) cfg.minDays = envMin;
  return cfg;
}
/* 连榜告警：只需要 picks_log.json（不做任何回放/重算），因此开销极小，
 * 直接挂在既有的告警评估主链上，不需要像期货那样另起计时器。 */
function collectPicks() {
  const AAlerts = require("../core/alerts_core.js");
  const cfg = pickCfg();
  if (!cfg.on) return { items: [], skipped: "连榜告警已关闭（ALERT_PICK=0 或 pick.on=false）" };
  let PC = null;
  try { PC = require("../core/picks_core.js"); } catch (e) { return { items: [], skipped: "picks_core.js 未加载：" + e.message }; }
  let log = null;
  try { log = PC.loadLog(DATA); } catch (e) { return { items: [], skipped: "picks_log.json 读取失败：" + e.message }; }
  /* ★ 两条轨道各算一次连榜（短线 picks / 中线 picksMid），合并后一起评估：
   *   拆榜之后"连榜 3 天"必须带上榜名，否则同一只票两条轨道的读数会被混成一条告警。
   *   同时按**当前规则**过滤（日志里还留着改版前的记录，混进去就是把两套规则当一套数）。 */
  const rows = [];
  PC.CFG.TRACK_ORDER.forEach(k => {
    const trk = PC.CFG.TRACKS[k];
    PC.streaks((log && log.days) || [], { current: true, listField: trk.listField, track: k, rule: PC.CFG.rule })
      .forEach(r => rows.push(Object.assign({}, r, { trackLabel: trk.label })));
  });
  const items = AAlerts.evalPickStreak(cfg, rows);
  return { items: items, cfg: cfg, meta: { logDays: (log && log.days || []).length, onList: rows.length, minDays: cfg.minDays,
    tracks: PC.CFG.TRACK_ORDER.slice() } };
}

/* ---------- 投递：Webhook + Web Push ---------- */
/* 等级 → 前缀。⚠ 通知标题如果永远写 `📉 看板告警`，机会类（连榜新进 / 侧别信号）推出去就是**错话** ——
 * 用户看到"告警"会当成风险，而它其实是买点。三档：全机会 📈 / 全风险 📉 / 混合 🔔。 */
/* ★ N343：投递（webhook 那一半）已拆到 `alerts_delivery.js` —— 本文件是长度棘轮热点
 * （基线 452 + 容差 5），加侧别通道后涨到 471 ⇒ 门禁红（"热点文件只许拆分、不许加长"）。
 * 投递本来就与"评估"无关：评估产 items，投递只把它变成一次 HTTP POST。 */
const Delivery = require("./alerts_delivery.js");
const levelIcon = Delivery.levelIcon, levelWord = Delivery.levelWord;
/* ★ N376：消息面联动提醒的采集器（第五条告警通道）—— 模块级引用：`run` 与 `refreshNews` 共用同一个。 */
const News = require("./alerts_news.js");

/* webhook 地址：环境变量优先；没给就读 `<数据根>/.alert_webhook`（**密钥不进版本库**，
 * 且避免"重启就丢配置 ⇒ 静默收不到推送"）。返回值**绝不打印**。 */
function hookUrl() { return Delivery.hookUrl(DIR); }
function webhookBody(items) { return Delivery.webhookBody(items); }
function postWebhook(items) { return Delivery.postWebhook(items, DIR); }
/* 推送一条聚合通知给所有订阅；失效订阅（404/410）自动删除 */
async function pushToAll(items) {
  if (!Push || !items.length) return { ok: false, skipped: Push ? "无告警" : "push_core 未加载" };
  Push.init(DATA);
  const store = readSubs();
  if (!store.subs.length) return { ok: false, skipped: "无订阅（请在手机/浏览器点「开启推送」）" };
  const head = items.length === 1 ? items[0].name + " " + items[0].label : items.length + " 条" + levelWord(items).replace("看板", "");
  const body = items.slice(0, 4).map(x => x.name + " " + x.label + " " + x.msg).join("；") + (items.length > 4 ? " 等" + items.length + "条" : "");
  const payload = {
    title: levelIcon(items) + " " + head, body: body, tag: "dsh-alerts",
    url: "/storage_dashboard.html", ts: Date.now(),
    items: items.slice(0, 8).map(x => ({ code: x.code, name: x.name, label: x.label, msg: x.msg }))
  };
  const res = { ok: true, sent: 0, gone: 0, errors: [] };
  const dead = [];
  for (const s of store.subs) {
    try {
      const r = await Push.send(s, payload);
      if (r.ok) res.sent++;
      else if (r.gone) { res.gone++; dead.push(s.endpoint); }
      else res.errors.push((s.user || "?") + ":" + (r.status || r.error));
    } catch (e) { res.errors.push((s.user || "?") + ":" + e.message); }
  }
  if (dead.length) { dead.forEach(e => removeSub(e)); res.removed = dead.length; }
  return res;
}

/* ---------- 主流程：评估 → 去重 → 落日志 → 投递 ---------- */
async function run(opts) {
  const o = opts || {};
  if (CFG.off && !o.force) return { skipped: "ALERT_OFF=1" };
  let stockPicked = [], evaluated = 0, pool = 0, snapTs = "", stockErr = "", mine = null;
  if (!o.futuresOnly && !o.picksOnly) {
    const r = evaluate(o);
    /* ★ N349：股票上下文读不出来**不许把另外三条通道一起丢掉**。本文件头、步骤表的 `why` 都写着
     *   「侧别/期货/连榜**不受股票通道影响**」「前面任何一步失败都不该阻断推送」，可原来这一行是
     *   `return { error }` —— 实测（临时数据根只放 `side_recent.json`、不给 `market_latest.json`）：
     *   侧别信号**一条都发不出去**，用户当晚什么也收不到。现在只把它记下来，最后如实并进 `out.error`。 */
    if (r.error) stockErr = r.error;
    else {
      /* 等级过滤：默认只推风险类（down），机会类留给页面看 */
      stockPicked = CFG.minLevel === "all" ? r.items : r.items.filter(x => x.level === "down");
      evaluated = r.items.length; pool = r.pool; snapTs = r.snapTs; mine = r.mine;
    }
  }
  /* 期货走独立通道：不受 ALERT_MIN_LEVEL 约束（见文件头说明），只受 fut.on / fut.dir 控制 */
  const fut = o.picksOnly ? { items: [], skipped: "仅连榜模式" } : await collectFutures(o);
  /* 必须补 ts 与 label（详见 stampItems 的注释：漏了会导致去重完全失效） */
  const futItems = stampFutures(fut.items);
  /* 连榜新进同样走独立通道：它是"机会类"，而默认 ALERT_MIN_LEVEL=down 只推风险类，
   * 若并入股票通道会被默认配置静默丢掉。开关由 pick.on / ALERT_PICK 控制。 */
  const pk = o.futuresOnly ? { items: [], skipped: "仅期货模式" } : collectPicks();
  const pkItems = stampPicks(pk.items);
  /* ★ N343：侧别信号（🎯低位转折 / 🚀强势回踩 / ⭐精选）—— 同为"机会类"，走**独立通道**
   * （采集与口径在 `alerts_side.js`；不受 ALERT_MIN_LEVEL 约束，开关是 ALERT_SIDE）。
   * ⚠ 日志要在采集**之前**读：它要判"这一个交易日的留痕推过没有"（见该文件抬头）。 */
  const Side = require("./alerts_side.js");
  const store = readLog();
  const sd = o.futuresOnly ? { items: [], skipped: "仅期货模式" } : Side.collect(store, { dir: DIR, mine: mine });
  const sdItems = stampItems(sd.items, Side.LABEL);
  /* ★ N376（2026-10-02）：消息面联动提醒（自动抓到的快讯命中了池内哪只票）—— 第五条独立通道，
   * 开关 `ALERT_NEWS=1`（**默认关**，理由见 `alerts_news.js` 抬头：有外部副作用 + 实测命中极少）。
   * `now = snapTs` 与侧别通道同一口径：日线比数据旧时不许用挂钟判"最近 48 小时"。 */
  const nw = (o.futuresOnly || o.picksOnly) ? { items: [], skipped: "仅期货/仅连榜模式" }
    : News.collect(store, { dir: DIR, now: snapTs || null });
  const nwItems = stampNews(nw.items);
  const picked = stockPicked.concat(futItems).concat(pkItems).concat(sdItems).concat(nwItems);
  const dd = dedupFilter(picked, store, CFG.dedupMin);
  const out = { evaluated: evaluated, futEvaluated: futItems.length, pickEvaluated: pkItems.length,
    sideEvaluated: sdItems.length, newsEvaluated: nwItems.length, picked: picked.length,
    fresh: dd.keep.length, deduped: dd.dropped.length, pool: pool, snapTs: snapTs,
    fut: fut.meta || null, futSkipped: fut.skipped || "",
    pick: pk.meta || null, pickSkipped: pk.skipped || "",
    side: sd.meta || null, sideSkipped: sd.skipped || "",
    news: nw.meta || null, newsSkipped: nw.skipped || "",
    /* 只报"配了没有"，**绝不回显地址**（它是密钥） */
    webhookCfg: hookUrl() ? "configured" : "missing" };
  /* ★ N349：股票通道自己的失败**照实报**（链会把这步记 `error`、`chain_last_run` 留证），
   *   但它是在另外三条通道都跑完、该发的发出去了之后才并入 —— 失败要看得见，却不许连坐。 */
  if (stockErr) { out.stockError = stockErr; out.error = stockErr; }
  /* ★ N353：**这一轮什么都没推**时把**为什么**留下 —— 链只记 `status`/`detail`，不写 reason 的话
   *   `alerts OK 0.0s` 与"侧别通道被跳过、一条都没推"在记录里长得一模一样（本轮演练真遇到过一次
   *   无从诊断的"没推"）；`chain_run_log` 会把 `reason` 落进那一步的 `detail`。 */
  if (!dd.keep.length) out.reason = "本次没有可推的条目（" + [sd.skipped, pk.skipped, fut.skipped, nw.skipped].filter(Boolean).join(" / ") + "）";
  if (o.dry) return Object.assign(out, { dry: true, sample: dd.keep.slice(0, 10) });
  if (dd.keep.length) {
    const wh = await postWebhook(dd.keep);
    const pu = await pushToAll(dd.keep);
    out.webhook = (wh.ok ? "ok" : (wh.skipped || wh.error || ("HTTP " + wh.status))) + (wh.attempts > 1 ? "（重试 " + (wh.attempts - 1) + " 次）" : "");
    out.push = pu.ok ? ("sent " + pu.sent + (pu.gone ? " / 失效清理 " + pu.gone : "")) : (pu.skipped || JSON.stringify(pu.errors || []));
    /* ★ N347：**投递结果必须记进台账**（`wh`）。健康面「已推几条」与「这一天推过没有」的口径都是数这份
     *   日志 —— 不记结果，`HTTP 500` / 未配置就会被读成「推过了」：用户那边一条都没到，面板却说已推
     *   （2026-10-01 实测：桩返回 500，台账照旧记 3 条、`wh` 为空）。记账放在投递**之后**：进程若在
     *   投递中途死掉，这一天不会被记成「推过」，下一次评估会自然重推。 */
    dd.keep.forEach(x => { x.wh = out.webhook; });
    store.items = store.items.concat(dd.keep);
    writeLog(store);
  }
  out.log = { total: store.items.length, path: P("alerts_log.json") };
  return out;
}

/* ---------- 收盘后自动评估（server.js 调用） ---------- */
let lastEvalMs = 0;
async function refresh(dir, opts) {
  if (dir) { DIR = dir; Ctx.init(dir, { stores: Stores, positions: POS_STORE }); }
  const o = opts || {};
  const gap = parseInt(process.env.ALERT_MIN_GAP_SEC || "300", 10) * 1000;
  if (!o.force && Date.now() - lastEvalMs < gap) return { skipped: "距上次评估不足 " + (gap / 1000) + "s" };
  lastEvalMs = Date.now();
  try { return await run(o); } catch (e) { return { error: e.message }; }
}

/* ---------- 期货独立节拍（server.js 的计时器调用） ----------
 * 为什么必须单独一个节拍：快照钩子只在 A股交易时段（09:25~15:05）触发，
 * 而外盘与国内夜盘的异动恰恰发生在夜间 —— 只挂快照钩子等于把最该推的时段漏掉。 */
let lastFutMs = 0;
async function refreshFutures(dir, opts) {
  if (dir) DIR = dir;
  const o = Object.assign({ futuresOnly: true }, opts || {});
  const gap = parseInt(process.env.ALERT_FUT_GAP_SEC || "120", 10) * 1000;
  if (!o.force && Date.now() - lastFutMs < gap) return { skipped: "距上次期货评估不足 " + (gap / 1000) + "s" };
  lastFutMs = Date.now();
  try { return await run(o); } catch (e) { return { error: e.message }; }
}

/* ★ N376：把"写入消息面"的入口注入给 `news_feed`（它自己不许 require 本层 —— 那是反向依赖）。
 * 唯一实现仍是 `ai_api.addNews`；`news_feed` 只认"一个 items → {added,…} 的函数"。 */
function setNewsWriter() {
  try {
    const NF = require("../fetch/news_feed.js");
    const AI = require("./ai_api.js");
    NF.setWriter(function (items, meta) { return AI.addNews(DATA, items, meta); });
    return true;
  } catch (e) { return false; }
}

/* ---------- 消息面抓取 + 联动提醒的独立节拍（★ N376，server.js 的计时器调用） ----------
 * 抓（`news_feed.refresh` 写 ai_news.json + 台账）与推（命中项过既有的评估/去重/投递链路）
 * 放在**同一个函数**里：server.js 只认识一个入口，两个模块的接线就不会在别处再抄一份。
 * ⚠ 抓取失败**不阻断**推送（用上一次台账里的命中）—— 与 N349 同一纪律：一条通道坏了不连坐。 */
let lastNewsMs = 0;
async function refreshNews(dir, opts) {
  if (dir) DIR = dir;
  const o = opts || {};
  const gap = parseInt(process.env.ALERT_NEWS_GAP_SEC || "600", 10) * 1000;
  if (!o.force && Date.now() - lastNewsMs < gap) return { skipped: "距上次消息面评估不足 " + (gap / 1000) + "s" };
  lastNewsMs = Date.now();
  if (o.fetch !== false && process.env.NEWS_FEED_OFF !== "1") {
    try { const NF = require("../fetch/news_feed.js"); o.fetchResult = await NF.refresh({ dir: DIR, pages: o.pages }); }
    catch (e) { o.fetchError = e.message; }
  }
  if (process.env.ALERT_NEWS !== "1") {
    return { skipped: "消息面联动提醒未开启（ALERT_NEWS=1 才推）", fetch: o.fetchResult || null, fetchError: o.fetchError || "" };
  }
  const store = readLog();
  /* `collect` 内部已按告警日志判过"这条快讯推过没有"（`newsId`）⇒ 这里只需要再做时间窗去重 */
  const r = News.collect(store, { dir: DIR, now: null });
  const items = stampNews(r.items);
  const fresh = dedupFilter(items, store, CFG.dedupMin);
  const out = { fetch: o.fetchResult || null, fetchError: o.fetchError || "",
    news: r.meta || null, newsSkipped: r.skipped || "", eval: items.length, fresh: fresh.keep.length, deduped: fresh.dropped.length };
  if (!fresh.keep.length) { out.skipped = r.skipped || "没有可推的条目"; return out; }
  const wh = await postWebhook(fresh.keep);
  const pu = await pushToAll(fresh.keep);
  out.webhook = (wh.ok ? "ok" : (wh.skipped || wh.error || ("HTTP " + wh.status))) + (wh.attempts > 1 ? "（重试 " + (wh.attempts - 1) + " 次）" : "");
  out.push = pu.ok ? ("sent " + pu.sent) : (pu.skipped || JSON.stringify(pu.errors || []));
  fresh.keep.forEach(x => { x.wh = out.webhook; });
  store.items = store.items.concat(fresh.keep);
  writeLog(store);
  return out;
}

/* ★ 夜间消息面分析（2026-10-02 用户点名「夜里 22:00 后执行」）已**独立成模块**
 * `news_agent_night.js` —— 本文件与 `server.js` 都贴着长度棘轮（只许拆分、不许加长），
 * 而那条定时器 + 队列 + 校验至少要 30 行。它只做准备队列与（可选）叫外部 agent，**不做语义分析**。 */

module.exports = { CFG, run, evaluate, refresh, refreshFutures, refreshNews, setNewsWriter,
  buildContext, futCfg, collectFutures, readFuturesData, stampFutures,
  pickCfg, collectPicks, stampPicks, stampNews, stampItems,
  addSub, removeSub, readSubs, readLog, writeLog, pushToAll, dedupFilter, webhookBody, hookUrl, levelIcon };

/* ---------- CLI ---------- */
if (require.main === module) {
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何推送/写盘之前**。
   *   这个入口**有外部后果**（`--test-push` 真发通知、`--once` 真推送告警）⇒ 拼错标志必须当场停住。 */
  const KNOWN = ["--clear-log", "--dry", "--futures-only", "--once", "--picks-only", "--test-push", "--test-webhook", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/alerts_server.js [--once] [--dry] [--picks-only|--futures-only] [--test-push|--test-webhook] [--clear-log]"); if (_g.exit !== null) process.exit(_g.exit);
  const args = process.argv.slice(2);
  const HAS = n => args.indexOf(n) >= 0;
  (async () => {
    if (HAS("--clear-log")) { writeLog({ updated: new Date().toISOString(), items: [] }, true); console.log("[alerts] 已清空 alerts_log.json"); return; }
    if (HAS("--test-push")) {
      const r = await pushToAll([{ code: "TEST", name: "测试标的", rule: "test", level: "down", label: "测试通知", msg: "如果你看到这条，推送链路是通的" }]);
      console.log("[alerts] 测试推送：", JSON.stringify(r));
      return;
    }
    /* ★ N343：订阅数为 0 时 Web Push 那条路验不了；webhook 才是真正会到手机的那条 —— 单独给一个验收入口。
     * 只报结果（ok/HTTP 码），**不回显地址**。 */
    if (HAS("--test-webhook")) {
      const r = await postWebhook([{ code: "TEST", name: "看板", rule: "test", level: "up", label: "测试通知", msg: "如果你在微信/群里看到这条，说明 webhook 投递链路是通的" }]);
      console.log("[alerts] 测试 webhook：", JSON.stringify(r));
      return;
    }
    if (HAS("--dry")) {
      const r = await run({ dry: true, futuresOnly: HAS("--futures-only"), picksOnly: HAS("--picks-only") });
      console.log("[alerts] DRY：", JSON.stringify(r, null, 1));
      return;
    }
    const r = await run({ force: true, futuresOnly: HAS("--futures-only"), picksOnly: HAS("--picks-only") });
    console.log("[alerts] 评估完成：", JSON.stringify(r, null, 1));
  })().catch(e => { console.error("[alerts] 异常:", e.message); process.exit(1); });
}
