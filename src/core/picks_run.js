/* =============================================================================
 * picks_run.js — **运行入口 + 台账落盘**（P2 第 16 步从 picks_core.js 拆出，101 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `pickBothTracks`  **一日两榜的唯一入口**（短线 / 中线）：实盘与回放都走它；
 *   `runToday`        当天实盘记录（覆盖率 / 规则指纹 / 双榜字段 + capFam）；
 *   `backfill`        回放最近 N 日（`bf:true`，与实盘同一套 pickBothTracks）；
 *   `logPath` / `loadLog` / `saveLog`  台账读写：并集合并 · 损坏留证后重建 · 写前重算派生字段；
 *   `LOG_NAME`        台账文件名（`picks_log.json`，宿主仍按同名导出）。
 *
 * 为什么合成一族：这四件事就是同一条链的四个位置 —— **「跑一天 → 变成一条记录 → 并进台账」**；
 *   台账是被写入方、runToday/backfill 是写入者、pickBothTracks 是它们**共用**的记分入口。
 *   最危险的分法正是「实盘一套、回放一套」（v1 三套记分卡的老毛病，本文件注释里点名过）。
 * `--group=…` 量出「② 需要注入的顶层函数 = **0**」，③ 里 fs/path/TZ/DIR 由本模块自己处理。
 * ③b 的三项也自己 require：`mergeDays`（picks_log）· `restampAgo`（picks_tools）· `pickDay`（picks_engine）
 *   —— **绝不 require 回 picks_core**（成环并静默拿到半成品 exports）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
/* DIR 的语义 = **数据/台账目录**（`data_root.js` 的 DATA，DSH_DATA_DIR 可整体重定向），不是仓库根。
 * 写错的表现是「静默降级」：台账写到仓库根、读取方在 data/ 找不到（P4 之前的真实事故）。 */
const DIR = require("../../data_root.js").DATA;
const TZ = require("../shared/tz.js");
const PicksLog = require("./picks_log.js");
const Tools = require("./picks_tools.js");
const Engine = require("./picks_engine.js");
const mergeDays = PicksLog.mergeDays, restampAgo = Tools.restampAgo, pickDay = Engine.pickDay;

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null;
const REQUIRED = ["CFG"];
const depValue = { CFG: () => CFG };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_run.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}
const LOG_NAME = "picks_log.json";
/* ---------- 一日两榜（短线 / 中线）----------
 * **唯一**一处同时算两榜的地方：实盘（runToday）与回放（backfill）都走它，
 * 否则"实盘那一套"和"回放那一套"又会分叉（v1 三套记分卡的老毛病）。
 * 短线写在 `picks`（沿用旧字段名 —— 老日志、老数据包直接读得懂），中线写在 `picksMid`。
 * 中线额外输出被四条准入各剔掉多少只（midRejected）与放行数（midCandidates）：
 * 不报这个数，"两榜不同"就只是口号。 */
function pickBothTracks(ctx, dayIdx, opts) {
  const o = opts || {};
  const base = { live: o.live === true, top: o.top, variant: o.variant, fade: o.fade, cont: o.cont };
  const sc = {}; const mc = {};
  const sStats = {}, mStats = {}; const midRejected = {};
  const picks = pickDay(ctx, dayIdx, Object.assign({}, base, { track: "short", coverageOut: sc, statsOut: sStats }));
  const picksMid = pickDay(ctx, dayIdx, Object.assign({}, base, { track: "mid", coverageOut: mc, statsOut: mStats, rejectOut: midRejected }));
  const midRejN = Object.keys(midRejected).reduce((a, k) => a + midRejected[k], 0);
  return {
    picks: picks, picksMid: picksMid,
    coverage: sc, coverageMid: mc,
    midRejected: midRejected, midRejectedN: midRejN,
    /* 中线候选 = 通过全部准入的只数（取 top10 之前），短路与准入一比就能看出过滤器有多严 */
    midCandidates: mStats.candidates == null ? null : mStats.candidates,
    shortCandidates: sStats.candidates == null ? null : sStats.candidates,
    trackRule: { short: CFG.TRACKS.short.profile, mid: CFG.TRACKS.mid.profile }
  };
}
/* ---------- 当天（实盘） ---------- */
function runToday(ctx, opts) {
  const o = opts || {};
  const snap = ctx.snap;
  if (!snap || !snap.stocks) return { error: "market_latest.json 缺失（收盘后才有当日截面）" };
  const dayIdx = ctx.n - 1;
  const both = pickBothTracks(ctx, dayIdx, { live: true, top: o.top, variant: o.variant, fade: o.fade, cont: o.cont });
  const picks = both.picks;
  /* 当日是否有资金流：快照里有多数标的带 mainFlow 才算有 */
  let withFlow = 0, total = 0;
  Object.keys(snap.stocks).forEach(c => { total++; if (snap.stocks[c].mainFlow != null) withFlow++; });
  const flowOk = total > 0 && withFlow / total >= 0.5;
  const date = (function () {
    /* 选股是"以最新一根 K 线的收盘为截面" → 日期取 meta.last（那才是交易日）。
     * 快照 ts 是 UTC，用它会得到北京时间的**前一天**（如 09-15T16:51Z 实为 09-16 凌晨）。 */
    const last = String((ctx.meta && ctx.meta.last) || "").slice(0, 10).replace(/-/g, "");
    if (/^\d{8}$/.test(last)) return last;
    return String(snap.ts || "").slice(0, 10).replace(/-/g, "") || TZ.isoLocal().slice(0, 10).replace(/-/g, "");
  })();
  return { date: date, snapTs: snap.ts || "", barsLast: (ctx.meta && ctx.meta.last) || "",
    bf: false, flowOk: flowOk,
    /* ★ 组合约束的粒度也记进日志：它**会改变名单**（虽然实测只影响 ~0.5% 的只数），
     * 不记就会出现"同一份日志里混着两套准入规则却看不出来"——与 logRules 同一个道理。 */
    capFam: CFG.FILTER.capByFamily === true,
    flowCoverage: total ? Math.round(withFlow / total * 100) : 0,
    rule: CFG.rule, coverage: both.coverage, picks: picks,
    /* ★ 双榜：中线字段 + 两条准入的覆盖率/剔除直方图 */
    picksMid: both.picksMid, coverageMid: both.coverageMid,
    midRejected: both.midRejected, midRejectedN: both.midRejectedN,
    midCandidates: both.midCandidates, shortCandidates: both.shortCandidates,
    universe: ctx.stocks.length, dayIdx: dayIdx, n: ctx.n };
}
/* ---------- 回放过去若干日（标记 bf:true） ---------- */
function backfill(ctx, days, opts) {
  const o = opts || {};
  const out = [];
  /* 起始日与面板同一约束：①（位置）需要完整 POS_WIN 根，否则回放日的因子定义与实盘不同 */
  const start = Math.max(CFG.POS_WIN - 1, ctx.n - 1 - (days || 20));
  for (let i = start; i <= ctx.n - 1; i++) {
    const both = pickBothTracks(ctx, i, { live: false, top: o.top, variant: o.variant, fade: o.fade, cont: o.cont });
    if (!both.picks.length) continue;
    /* 回放日的日期：优先取真实交易日历（DATES_LONG），没有才从 meta.last 按自然日回推。
     * 日期只用于展示与"缺口"统计（连榜与前瞻收益走 ago 偏移），但自然日回推会把周末算成
     * 交易日、让跨度/缺口读数失真，所以有日历就用日历。 */
    const d = String(ctx.ymdOf(i) || "").replace(/-/g, "");
    out.push({ date: d, snapTs: "", bf: true, flowOk: false, flowCoverage: 0,
      capFam: CFG.FILTER.capByFamily === true,
      rule: CFG.rule, n: ctx.n, coverage: both.coverage, picks: both.picks,
      picksMid: both.picksMid, coverageMid: both.coverageMid,
      midRejected: both.midRejected, midRejectedN: both.midRejectedN,
      midCandidates: both.midCandidates, shortCandidates: both.shortCandidates, dayIdx: i });
  }
  return out;
}
/* ---------- 日志读写（并集合并 —— 部署带入旧日志也不会丢天） ---------- */
function logPath(dir) { return path.join(dir || DIR, LOG_NAME); }
function loadLog(dir) {
  const p = logPath(dir);
  if (!fs.existsSync(p)) return { updated: null, meta: { rule: CFG.rule, top: CFG.top }, days: [] };
  try {
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    if (!j || !Array.isArray(j.days)) throw new Error("days 不是数组");
    return { updated: j.updated || null, meta: Object.assign({ rule: CFG.rule, top: CFG.top }, j.meta || {}), days: j.days };
  } catch (e) {
    /* 损坏不静默覆盖：先留证据再新建，否则用户积累的连榜历史会无声消失 */
    try { fs.writeFileSync(path.join(dir || DIR, "picks_log.bad." + Date.now() + ".json"), fs.readFileSync(p)); } catch (e2) { }
    return { updated: null, meta: { rule: CFG.rule, top: CFG.top }, days: [], corrupt: e.message };
  }
}
function saveLog(dir, log, ctx) {
  const days = mergeDays(log.days, [], ctx).slice(-CFG.keepDays);
  const restamped = restampAgo(days, ctx);
  const out = { updated: TZ.isoLocal(), meta: Object.assign({ rule: CFG.rule, top: CFG.top }, log.meta || {}), days: days };
  fs.writeFileSync(logPath(dir), JSON.stringify(out), "utf8");
  return { saved: true, path: logPath(dir), days: days.length, bytes: fs.statSync(logPath(dir)).size, restamped: restamped };
}

module.exports = { init, LOG_NAME, logPath, loadLog, saveLog, pickBothTracks, runToday, backfill };
