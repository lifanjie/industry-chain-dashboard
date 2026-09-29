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
 *   要改就在 memo.json 的 aacfg.scope 里改（或环境变量 ALERT_SCOPE=all）。
 *
 * 环境变量：
 *   ALERT_WEBHOOK    webhook 地址（Server酱 / 企业微信机器人 / 任意 POST JSON 的地址）
 *   ALERT_WEBHOOK_TPL 可选，请求体模板；默认 Server酱 风格 {title, desp}
 *   ALERT_SCOPE      watch（默认）| all | pos
 *   ALERT_MIN_LEVEL  down（默认，只推风险类）| all（含机会类）
 *   ALERT_DEDUP_MIN  去重窗口（分钟，默认 30）
 *   ALERT_OFF=1      关闭服务端告警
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
 *   node alerts_server.js --clear-log     # 清空 alerts_log.json
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

let DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」（init(dir) 可覆盖） */
let Push = null;
try { Push = require("./push_core.js"); } catch (e) { /* 缺 push_core 时只做 webhook */ }

const CFG = {
  /* 默认只推"持仓"：全库扫描一天能出上百条，等于没有告警。
   * 想看自选或全库：改 ALERT_SCOPE=watch|all，或在 memo.json 的 aacfg.scope 里改（前端「⚙ 预警设置」也能调） */
  scope: process.env.ALERT_SCOPE || "pos",
  minLevel: process.env.ALERT_MIN_LEVEL || "down",
  dedupMin: parseInt(process.env.ALERT_DEDUP_MIN || "30", 10),
  webhook: process.env.ALERT_WEBHOOK || "",
  webhookTpl: process.env.ALERT_WEBHOOK_TPL || "",
  off: process.env.ALERT_OFF === "1"
};

const P = f => path.join(DIR, f);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(P(f), "utf8")); } catch (e) { return d; } };
const writeJson = (f, o) => { try { fs.writeFileSync(P(f), JSON.stringify(o, null, 1)); return true; } catch (e) { return false; } };

/* ---------- 订阅表 ---------- */
function subsPath() { return "push_subs.json"; }
function readSubs() {
  const j = readJson(subsPath(), null);
  return (j && Array.isArray(j.subs)) ? j : { updated: null, subs: [] };
}
function writeSubs(store) {
  store.updated = new Date().toISOString();
  return writeJson(subsPath(), store);
}
/* 订阅按 endpoint 去重；返回 {added, total} */
function addSub(sub, user) {
  if (!sub || !sub.endpoint || !sub.keys) return { added: false, error: "缺少 endpoint/keys" };
  const store = readSubs();
  const i = store.subs.findIndex(s => s.endpoint === sub.endpoint);
  const row = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, user: user || "unknown", ua: String(sub.ua || "").slice(0, 80), at: new Date().toISOString() };
  if (i >= 0) { store.subs[i] = Object.assign(store.subs[i], row); writeSubs(store); return { added: false, total: store.subs.length }; }
  store.subs.push(row);
  writeSubs(store);
  return { added: true, total: store.subs.length };
}
function removeSub(endpoint) {
  const store = readSubs();
  const before = store.subs.length;
  store.subs = store.subs.filter(s => s.endpoint !== endpoint);
  writeSubs(store);
  return { removed: before - store.subs.length, total: store.subs.length };
}

/* ---------- 告警日志 + 去重 ---------- */
function readLog() {
  const j = readJson("alerts_log.json", null);
  return (j && Array.isArray(j.items)) ? j : { updated: null, items: [] };
}
function writeLog(store) {
  store.items = store.items.slice(-500);       // 只留最近 500 条
  store.updated = new Date().toISOString();
  return writeJson("alerts_log.json", store);
}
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

/* ---------- 上下文：把服务端数据拼成 alerts_core 需要的形状 ---------- */
function buildContext() {
  const AAlerts = require("../core/alerts_core.js");
  const snap = readJson("market_latest.json", null);
  if (!snap || !snap.stocks) return { error: "market_latest.json 缺失" };
  const bars = (() => { try { return require(P("daily_bars.js")).DAILY_BARS; } catch (e) { return null; } })();
  const meta = (() => { try { return require(P("daily_bars.js")).BARS_META; } catch (e) { return null; } })();
  const presets = readPresets();
  if (!presets) return { error: "presets.js 解析失败" };

  const map = {};                       // code → {f2,f3,f5,f62}（与前端同构）
  Object.keys(snap.stocks).forEach(c => {
    const d = snap.stocks[c];
    map[c] = { f2: d.price, f3: d.chg, f5: d.vol, f62: d.mainFlow };
  });
  const all = [];
  const seen = {};
  Object.keys(presets).forEach(k => (presets[k].stocks || []).forEach(s => { if (!seen[s.code]) { seen[s.code] = 1; all.push({ code: s.code, name: s.name, preset: k }); } }));

  /* 预警配置：优先用多端同步存下来的 aacfg（用户在前端调过的阈值），否则用引擎默认 */
  const memo = readJson("memo.json", null);
  const fromMemo = memo && memo.accounts ? memo.accounts : {};
  let aacfg = null;
  Object.keys(fromMemo).forEach(u => { if (!aacfg && fromMemo[u] && fromMemo[u].aacfg) aacfg = fromMemo[u].aacfg; });
  const cfg = Object.assign({}, AAlerts.DEFAULT, aacfg || {}, { scope: CFG.scope });

  /* 自选：把所有账号的 watch 合并（服务端视角"你最关心的池子"） */
  const watchCodes = {};
  Object.keys(fromMemo).forEach(u => {
    const w = fromMemo[u] && fromMemo[u].watch;
    if (w && typeof w === "object") Object.keys(w).forEach(k => (w[k] || []).forEach(c => { watchCodes[c] = 1; }));
  });
  /* 持仓：全账号合并（服务端不知道你此刻在看哪个账号） */
  const posStore = readJson("positions.json", readJson("positions.json", { accounts: {} }));
  const positions = [];
  const posAccts = (posStore && posStore.accounts) || {};
  Object.keys(posAccts).forEach(u => (posAccts[u] || []).forEach(p => positions.push(p)));

  let pool;
  if (cfg.scope === "all") pool = all;
  else if (cfg.scope === "pos") pool = positions.map(p => ({ code: p.code, name: p.name }));
  else {
    /* watch：自选优先；没同步过自选就退化为"持仓 + 默认自选" */
    const picked = all.filter(s => watchCodes[s.code]);
    const base = picked.length ? picked : all.filter(s => seen[s.code] && (s.preset === "storage" || (presets[s.preset] || {}).stocks.some(x => x.code === s.code && x.def)));
    pool = base.concat(positions.map(p => ({ code: p.code, name: p.name })));
    const uniq = {}, out = [];
    pool.forEach(s => { if (!uniq[s.code]) { uniq[s.code] = 1; out.push(s); } });
    pool = out;
  }
  return { AAlerts: AAlerts, map: map, bars: bars, meta: meta, positions: positions, cfg: cfg, pool: pool,
    /* ★ 2026-09-26：优先用**行情自带的交易日** `snap.date`（snapshot_core 按各票报价日期多数票定出），
     *   `snap.ts` 只是文件写入时间 —— 休市日照样刷新，用它会把休市日当成"今天"
     *   （消费者 `prevAvgVol` 已改走 `Signals.liveBarState`（唯一定义），这里是第二道口径）。 */
    today: String((snap.date || snap.ts) || "").slice(0, 10).replace(/-/g, ""), snapTs: snap.ts,
    snapDay: snap.date || null, snapDaySrc: snap.dateSrc || null };
}

function readPresets() {
  try {
    const vm = require("vm");
    const sb = {}; vm.createContext(sb);
    vm.runInContext(fs.readFileSync(P("presets.js"), "utf8") + "; this.__R = PRESETS;", sb);
    return sb.__R;
  } catch (e) { return null; }
}

/* 期货看板配置（分组/默认清单/期货→A股联动表）。与 readPresets 同法读取，
 * 这样服务端不依赖前端是否加载过 futures_data.js。 */
function readFuturesData() {
  try {
    const vm = require("vm");
    const sb = {}; vm.createContext(sb);
    vm.runInContext(fs.readFileSync(P("futures_data.js"), "utf8") +
      "; this.__R = { FUT_MAP: (typeof FUT_MAP!=='undefined'?FUT_MAP:null), FUT_DEFAULT: (typeof FUT_DEFAULT!=='undefined'?FUT_DEFAULT:null) };", sb);
    return sb.__R;
  } catch (e) { return null; }
}

/* ---------- 评估 ---------- */
function evaluate(opts) {
  const o = opts || {};
  const ctx = buildContext();
  if (ctx.error) return { error: ctx.error };
  const cfg = Object.assign({}, ctx.cfg, o.cfg || {});
  const list = ctx.AAlerts.eval({ map: ctx.map, bars: ctx.bars, meta: ctx.meta, positions: ctx.positions, cfg: cfg, today: ctx.today, pool: ctx.pool });
  const groups = ctx.AAlerts.group(list);
  const LABEL = ctx.AAlerts.LABEL;
  const items = list.map(x => ({
    code: x.code, name: x.name, rule: x.rule, level: x.level,
    label: LABEL[x.rule] || x.rule, msg: x.msg, ts: new Date().toISOString()
  }));
  return { items: items, groups: groups, cfg: cfg, pool: ctx.pool.length, snapTs: ctx.snapTs, today: ctx.today };
}

/* ---------- 期货：阈值配置 + 行情 + 评估 ---------- */
/* 阈值来源优先级：环境变量 > memo.json 的 aacfg.fut（前端调过并同步上来的）> alerts_core 默认。
 * 与股票规则同一套默认值，保证"面板上看到的阈值"和"推送依据的阈值"是同一个数。 */
function futCfg() {
  const AAlerts = require("../core/alerts_core.js");
  const memo = readJson("memo.json", null);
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

/* ---------- 连榜新进：读 picks_log.json 的连榜表 ---------- */
/* 配置来源：环境变量 > memo.json 的 aacfg.pick（前端「⚙ 预警设置」调的）> alerts_core 默认。
 * 阈值用同一份 aacfg 就自动跟着 /api/sync 走，不需要第二条同步链路。 */
function pickCfg() {
  const AAlerts = require("../core/alerts_core.js");
  const memo = readJson("memo.json", null);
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
function webhookBody(items) {
  const title = "📉 看板告警 " + items.length + " 条";
  const lines = items.map(x => "· " + x.name + "(" + x.code + ") " + x.label + "：" + x.msg);
  if (CFG.webhookTpl) {
    return CFG.webhookTpl.replace(/\{title\}/g, title).replace(/\{count\}/g, String(items.length)).replace(/\{body\}/g, lines.join("\n"));
  }
  return JSON.stringify({ title: title, desp: lines.join("\n\n") });   // Server酱 / 企业微信 兼容
}
function postWebhook(items) {
  return new Promise((resolve) => {
    if (!CFG.webhook) return resolve({ ok: false, skipped: "未配置 ALERT_WEBHOOK" });
    let u;
    try { u = new URL(CFG.webhook); } catch (e) { return resolve({ ok: false, error: "webhook 地址无效" }); }
    const lib = u.protocol === "http:" ? require("http") : require("https");
    const body = Buffer.from(webhookBody(items), "utf8");
    const req = lib.request({
      hostname: u.hostname, port: u.port || (u.protocol === "http:" ? 80 : 443), path: u.pathname + (u.search || ""),
      method: "POST", headers: { "Content-Type": "application/json", "Content-Length": body.length }, timeout: 12000
    }, r => {
      let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c);
      r.on("end", () => resolve({ ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, body: d.slice(0, 120) }));
    });
    req.on("error", e => resolve({ ok: false, error: e.message }));
    req.on("timeout", () => { req.destroy(); resolve({ ok: false, error: "超时" }); });
    req.end(body);
  });
}
/* 推送一条聚合通知给所有订阅；失效订阅（404/410）自动删除 */
async function pushToAll(items) {
  if (!Push || !items.length) return { ok: false, skipped: Push ? "无告警" : "push_core 未加载" };
  Push.init(DATA);
  const store = readSubs();
  if (!store.subs.length) return { ok: false, skipped: "无订阅（请在手机/浏览器点「开启推送」）" };
  const head = items.length === 1 ? items[0].name + " " + items[0].label : items.length + " 条告警";
  const body = items.slice(0, 4).map(x => x.name + " " + x.label + " " + x.msg).join("；") + (items.length > 4 ? " 等" + items.length + "条" : "");
  const payload = {
    title: "📉 " + head, body: body, tag: "dsh-alerts",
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
  let stockPicked = [], evaluated = 0, pool = 0, snapTs = "";
  if (!o.futuresOnly && !o.picksOnly) {
    const r = evaluate(o);
    if (r.error) return { error: r.error };
    /* 等级过滤：默认只推风险类（down），机会类留给页面看 */
    stockPicked = CFG.minLevel === "all" ? r.items : r.items.filter(x => x.level === "down");
    evaluated = r.items.length; pool = r.pool; snapTs = r.snapTs;
  }
  /* 期货走独立通道：不受 ALERT_MIN_LEVEL 约束（见文件头说明），只受 fut.on / fut.dir 控制 */
  const fut = o.picksOnly ? { items: [], skipped: "仅连榜模式" } : await collectFutures(o);
  /* 必须补 ts 与 label（详见 stampItems 的注释：漏了会导致去重完全失效） */
  const futItems = stampFutures(fut.items);
  /* 连榜新进同样走独立通道：它是"机会类"，而默认 ALERT_MIN_LEVEL=down 只推风险类，
   * 若并入股票通道会被默认配置静默丢掉。开关由 pick.on / ALERT_PICK 控制。 */
  const pk = o.futuresOnly ? { items: [], skipped: "仅期货模式" } : collectPicks();
  const pkItems = stampPicks(pk.items);
  const picked = stockPicked.concat(futItems).concat(pkItems);
  const store = readLog();
  const dd = dedupFilter(picked, store, CFG.dedupMin);
  const out = { evaluated: evaluated, futEvaluated: futItems.length, pickEvaluated: pkItems.length, picked: picked.length,
    fresh: dd.keep.length, deduped: dd.dropped.length, pool: pool, snapTs: snapTs,
    fut: fut.meta || null, futSkipped: fut.skipped || "",
    pick: pk.meta || null, pickSkipped: pk.skipped || "" };
  if (o.dry) return Object.assign(out, { dry: true, sample: dd.keep.slice(0, 10) });
  if (dd.keep.length) {
    store.items = store.items.concat(dd.keep);
    writeLog(store);
    const wh = await postWebhook(dd.keep);
    const pu = await pushToAll(dd.keep);
    out.webhook = wh.ok ? "ok" : (wh.skipped || wh.error || ("HTTP " + wh.status));
    out.push = pu.ok ? ("sent " + pu.sent + (pu.gone ? " / 失效清理 " + pu.gone : "")) : (pu.skipped || JSON.stringify(pu.errors || []));
  }
  out.log = { total: store.items.length, path: P("alerts_log.json") };
  return out;
}

/* ---------- 收盘后自动评估（server.js 调用） ---------- */
let lastEvalMs = 0;
async function refresh(dir, opts) {
  if (dir) DIR = dir;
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

module.exports = { CFG, run, evaluate, refresh, refreshFutures, buildContext, futCfg, collectFutures, readFuturesData, stampFutures,
  pickCfg, collectPicks, stampPicks, stampItems,
  addSub, removeSub, readSubs, readLog, writeLog, pushToAll, dedupFilter, webhookBody };

/* ---------- CLI ---------- */
if (require.main === module) {
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何推送/写盘之前**。
   *   这个入口**有外部后果**（`--test-push` 真发通知、`--once` 真推送告警）⇒ 拼错标志必须当场停住。 */
  const KNOWN = ["--clear-log", "--dry", "--futures-only", "--once", "--picks-only", "--test-push", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/alerts_server.js [--once] [--dry] [--picks-only|--futures-only] [--test-push] [--clear-log]"); if (_g.exit !== null) process.exit(_g.exit);
  const args = process.argv.slice(2);
  const HAS = n => args.indexOf(n) >= 0;
  (async () => {
    if (HAS("--clear-log")) { writeLog({ updated: new Date().toISOString(), items: [] }); console.log("[alerts] 已清空 alerts_log.json"); return; }
    if (HAS("--test-push")) {
      const r = await pushToAll([{ code: "TEST", name: "测试标的", rule: "test", level: "down", label: "测试通知", msg: "如果你看到这条，推送链路是通的" }]);
      console.log("[alerts] 测试推送：", JSON.stringify(r));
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
