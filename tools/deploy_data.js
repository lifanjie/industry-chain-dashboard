/* =============================================================================
 * tools/deploy_data.js — 「本地数据整包发布」的数据清单（**唯一真相源**）
 *
 * 背景（2026-11-10）：用户要求每次发布都把本地数据带到生产，因为本地是每天
 * 跑收盘链/抓取的那台机器。此前 `pack_deploy` 只按固定清单带**部分**生成物，
 * 四个逐日存档目录单独处理，`lhb/`、`history/` 之外的目录根本不进包；而
 * `docs/上线发布清单.md` 又要求解压时 `-x 'data/*'`，于是"本地新数据"永远
 * 到不了生产。
 *
 * 本模块只做三件事（不做 IO 之外的判断）：
 *   ① list(root)            — 该随包的**业务数据**（zip 内路径统一 data/…）
 *   ② audit(root)           — 清单自检：已知文件/目录有没有落单、HOLD 与清单是否冲突
 *   ③ compareFreshness(v)   — 纯函数：日线末日 / picks_data 头部 / picks_log 最新日 /
 *                             market_latest.date 是否同一交易日（防止"本地其实不新"）
 *
 * ⚠ 本模块**不**决定账号/会话/持仓/密码/推送密钥是否进包 —— 它们在
 *   `pack_deploy.NEVER` 里，永远不进 zip。恢复专用的 `memo.json` / `ai_news.json`
 *   由 `scripts/deploy.js --restore-user-state` 在**远端 data 为空**时单独 scp，
 *   不改变"部署包不含用户态数据"这条纪律。
 *
 * 清单口径：
 *   · 业务生成物 = 顶层 data/*.js / *.json + 五个逐日存档目录 + lhb/ + cross_us 近 1000 天；
 *   · 研究/本机运维（cross_us 旧数据、sector_klines、logs、loop_*、失败标记…）**不带**；
 *   · `memo/ai_news/market_latest/market_prev` 只作为**恢复种子**（restoreSeed）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

/* ---------- ① 随包的顶层业务文件（相对数据根） ---------- */
const SHIP_FILES = [
  /* 源码真相源（入版本；链不会生成） */
  "presets.js", "us_data.js", "futures_data.js",
  /* 收盘链/抓取器产物 —— 浏览器或服务端直接读 */
  "fin_data.js", "h1_data.js", "character_data.js",
  "daily_bars.js", "daily_bars_long.js", "index_bars.js",
  "events_data.js", "sectors_data.js",
  "cyq_data.js", "cyq_trend.js", "cyq_hist.js", "cyq_bars_long.js",
  "futures_bars.js", "north_long.js",
  "history_recent.js", "backtest_data.js", "picks_data.js", "night_data.js",
  /* 运行期状态/账本：本地是最新的那份 */
  "picks_log.json", "leftside_watch.json", "side_recent.json",
  "intraday_marks.json", "chain_last_run.json", "chain_fill.json", "pool_pending.json",
  /* 有则带（--walkforward 才生成） */
  "walkforward.json"
];

/* ---------- ② 随包的逐日/递归目录 ---------- */
const SHIP_DIRS = [
  { dir: "history", re: /^\d{8}\.json$/ },
  { dir: "sentiment", re: /^\d{8}\.json$/ },
  { dir: "cross", re: /^\d{8}\.json$/ },
  { dir: "news", re: /^\d{8}\.json$/ },
  { dir: "sectors", re: /^\d{8}\.json$/ },
  /* 龙虎榜/涨停池：hist / lhb_hist / flow_hist / seal_cache / prob_forward / stats.json
   * 全部进包（生产 /lhb 与 /limitup 要历史；缺了只是页面少一块且不报错）。 */
  { dir: "lhb", recursive: true, ext: ".json" },
  /* 隔夜美股逐日：只带最近 1000 个自然日（覆盖 640 日面板即可；全量 12570 份/35MB 是研究存量） */
  { dir: "cross_us", special: "cross_us", days: 1000 }
];

/* ---------- ③ 明确不带（相对数据根；目录写 `x/`） ---------- */
const HOLD = {
  "users.json": "账号库（安全：不进包；生产重建 admin/admin）",
  "sessions.json": "会话（机器相关；生产重新登录）",
  "positions.json": "持仓（用户态；不随包）",
  "memo.json": "自选/视图（用户态；仅 --restore-user-state 且远端 data 为空时 scp）",
  "push_subs.json": "推送订阅（机器相关）",
  "vapid_keys.json": "推送密钥（安全；生产会生成新密钥）",
  "alerts_log.json": "告警台账（运行期，含推送记录）",
  ".alert_webhook": "webhook 密钥",
  "ai_news.json": "消息面并列层（用户态；仅恢复种子 scp；日常走 push_news/news_push_day）",
  "market_latest.json": "行情快照（恢复种子可 scp；生产快照定时器会重写）",
  "market_prev.json": "昨收快照（同上）",
  "news_feed.json": "抓取台账（运行期；生产自己抓）",
  "news_push_log.json": "消息面推送台账（运行期；本机推送留证）",
  "news_cls_cache.json": "财联社滚动缓存（可重抓）",
  "news_pending.json": "候选清单（机器产物）",
  "news_pending_agent.json": "夜间待分析队列（机器产物）",
  "ashare_usage.json": "付费 API 用量（按 key 计）",
  "server_started.json": "本机进程状态",
  "pool_fill_state.json": "补池状态",
  "_server.out": "本机重定向日志",
  "_server.err": "本机重定向日志",
  "check-last.log": "本机门禁日志",
  "sector_klines/": "研究用板块K线（生产链路不读；研究脚本才用）",
  "logs/": "本机日志",
  "loop_briefs/": "环路证据包（本机运维）",
  "loop_log.json": "环路台账（本机运维）"
};
const HOLD_PATTERNS = [
  [/.*_fail\.txt$/, "抓取失败标记（机器状态）"],
  [/.*\.bak$/, "备份文件"],
  [/.*\.prebak$/, "备份文件"],
  [/^\.conflict-.*$/, "并发写台账的侧文件"],
  [/^\.picks_monitor.*$/, "本机 picks 监控临时文件"]
];

/* ---------- ④ 恢复专用种子（**不进 zip**） ---------- */
const RESTORE_SEED = ["memo.json", "ai_news.json", "market_latest.json", "market_prev.json"];

/** `--slim` 排除的三份服务端长历史（与 pack_deploy.BACKEND_DATA 同口径）。 */
const SLIM_EXCLUDE = ["daily_bars_long.js", "cyq_bars_long.js", "index_bars.js"];

function isHold(name) {
  if (HOLD[name] != null) return HOLD[name];
  for (let i = 0; i < HOLD_PATTERNS.length; i++) if (HOLD_PATTERNS[i][0].test(name)) return HOLD_PATTERNS[i][1];
  return null;
}

function walkDir(root, rel, out, filter) {
  const abs = path.join(root, rel);
  let ents;
  try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { return out; }
  ents.sort((a, b) => a.name.localeCompare(b.name));
  ents.forEach(e => {
    const r = path.posix.join(rel, e.name);
    if (e.isDirectory()) { if (filter.recursive) walkDir(root, r, out, filter); return; }
    if (!e.isFile()) return;
    if (filter.ext && !e.name.endsWith(filter.ext)) return;
    if (filter.re && !filter.re.test(e.name)) return;
    out.push(r);
  });
  return out;
}

/** 解析 YYYYMMDD.json 为 UTC 毫秒；解析不了返回 null。 */
function ymdMs(name) {
  const m = String(name).match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** cross_us 只带最近 `days` 个自然日（以目录里最新的 YYYYMMDD 为锚）。 */
function crossUsRecent(root, dir, days) {
  const abs = path.join(root, dir);
  let names;
  try { names = fs.readdirSync(abs).filter(n => /^\d{8}\.json$/.test(n)); } catch (e) { return []; }
  if (!names.length) return [];
  names.sort();
  const latest = ymdMs(names[names.length - 1]);
  const cutoff = latest - (days || 1000) * 86400000;
  return names.filter(n => { const t = ymdMs(n); return t != null && t >= cutoff; })
    .map(n => path.posix.join(dir, n));
}

/**
 * 该随包的业务数据文件清单。
 * @param {string} root 数据根（DSH_DATA_DIR 或 <repo>/data）
 * @param {{slim?:boolean}} [opts]
 * @returns {{name:string, rel:string, file:string, bytes:number}[]}
 */
function list(root, opts) {
  const o = opts || {};
  const out = [];
  const seen = new Set();
  const add = (rel) => {
    if (seen.has(rel)) return;
    if (o.slim && SLIM_EXCLUDE.indexOf(path.posix.basename(rel)) >= 0 && rel.indexOf("/") < 0) return;
    const file = path.join(root, rel);
    let st;
    try { st = fs.statSync(file); } catch (e) { return; }
    if (!st.isFile()) return;
    seen.add(rel);
    out.push({ name: "data/" + rel, rel: rel, file: file, bytes: st.size });
  };
  SHIP_FILES.forEach(add);
  SHIP_DIRS.forEach(d => {
    if (d.special === "cross_us") { crossUsRecent(root, d.dir, d.days).forEach(add); return; }
    walkDir(root, d.dir, [], d).forEach(add);
  });
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/**
 * 清单自检（给 pack_deploy --check 用；**数据缺失只出 note**，保证三态夹具稳定）。
 * @returns {{problems:string[], notes:string[], files:number, bytes:number, held:number}}
 */
function audit(root) {
  const problems = [], notes = [];
  const shipped = list(root, {});
  const shipBytes = shipped.reduce((s, x) => s + x.bytes, 0);
  const shipNames = new Set(shipped.map(x => x.rel));
  SHIP_FILES.forEach(f => {
    if (shipNames.has(f)) return;
    /* 可选文件（walkforward）缺失是正常的；其它缺失也只 note，严格门在 scripts/deploy.js */
    notes.push("数据清单里的 " + f + " 当前不存在（本机还没生成属正常；发布前由 deploy.js 的新鲜度门拦截）");
  });
  let held = 0;
  let ents = [];
  try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { notes.push("读不到数据根：" + root); }
  ents.forEach(e => {
    const name = e.isDirectory() ? e.name + "/" : e.name;
    if (e.isDirectory()) {
      const d = SHIP_DIRS.filter(x => x.dir === e.name)[0];
      if (d) return;
      const why = isHold(name) || isHold(e.name);
      if (why) { held++; return; }
      notes.push("数据根下未分类目录（默认不带）：" + name);
      return;
    }
    if (SHIP_FILES.indexOf(e.name) >= 0) return;
    const why = isHold(e.name);
    if (why) { held++; return; }
    notes.push("数据根下未分类文件（默认不带）：" + e.name + "（要带请登记进 tools/deploy_data.js）");
  });
  /* 清单自相矛盾：同一个名字既说带又不带 */
  SHIP_FILES.forEach(f => { const w = isHold(f); if (w) problems.push("数据清单冲突：SHIP_FILES 与 HOLD 同时包含 " + f + "（" + w + "）"); });
  SHIP_DIRS.forEach(d => { const w = isHold(d.dir + "/"); if (w) problems.push("数据清单冲突：SHIP_DIRS 与 HOLD 同时包含 " + d.dir + "/（" + w + "）"); });
  return { problems: problems, notes: notes, files: shipped.length, bytes: shipBytes, held: held };
}

/** 规范化日期：YYYY-MM-DD / YYYYMMDD → YYYYMMDD；空/非法 → ""。 */
function ymd(v) {
  const s = String(v == null ? "" : v).replace(/\D/g, "").slice(0, 8);
  return s.length === 8 ? s : "";
}

/**
 * 纯函数：判断"本地这包到底新不新"。
 * @param {{barsLast?:string, picksBars?:string, picksLogLast?:string, marketDate?:string,
 *          picksDataMtime?:number, picksLogMtime?:number}} v
 * @returns {{ok:boolean, problems:string[], fix:string}}
 */
function compareFreshness(v) {
  const x = v || {}, problems = [], notes = [];
  const bars = ymd(x.barsLast);
  const pBars = ymd(x.picksBars);
  const pLog = ymd(x.picksLogLast);
  const mkt = ymd(x.marketDate);
  if (!bars) problems.push("data/daily_bars.js 读不到 BARS_META.last（日线未生成/文件坏了）");
  if (bars && pBars !== bars) problems.push("picks_data.js 头部「日线截至 " + (pBars || "—") + "」≠ 日线末日 " + bars + "（选股包与日线不是同一交易日）");
  if (bars && pLog !== bars) problems.push("picks_log.json 最新日 " + (pLog || "—") + " ≠ 日线末日 " + bars + "（连榜还没算到今天）");
  /* ★ 2026-11-10 修：market_latest.json **不进包**（见 HOLD：它是本机运行期快照，生产快照定时器自己写）。
   *   旧判据要求「与日线同日」⇒ 盘中（09:30–15:05）它必然先变成"今天"而日线还是 T-1，
   *   于是**任何盘中发布都被挡**（实测 2026-11-10 11:57 就是这个状态）。
   *   判据改成**只拒绝更旧**：陈旧快照仍判失败；比日线新 = 盘中，属正常，记 note 让人看得见。 */
  if (bars && mkt && mkt < bars) problems.push("market_latest.json 的 date " + mkt + " 早于日线末日 " + bars + "（快照陈旧；该文件不进包，但会作为 --restore 种子）");
  else if (bars && mkt && mkt > bars) notes.push("market_latest.json（不进包）的 date " + mkt + " 比日线末日 " + bars + " 新，属盘中快照 —— 允许");
  if (x.picksDataMtime && x.picksLogMtime && x.picksDataMtime < x.picksLogMtime - 5000) {
    problems.push("picks_data.js 比 picks_log.json 旧（可能是「日志写了、包没落盘」的旧状态）");
  }
  return { ok: problems.length === 0, problems: problems, notes: notes, fix: "npm run picks" };
}

/** 从磁盘读真值并跑 compareFreshness（部署前置用；不读就返回判不了）。 */
function readFreshness(root) {
  const read = (rel) => { try { return fs.readFileSync(path.join(root, rel), "utf8"); } catch (e) { return ""; } };
  const stat = (rel) => { try { return fs.statSync(path.join(root, rel)).mtimeMs; } catch (e) { return 0; } };
  let barsLast = "";
  try {
    const vm = require("vm"), sb = {};
    vm.createContext(sb);
    vm.runInContext(read("daily_bars.js") + ";this.M=BARS_META;", sb);
    barsLast = sb.M && sb.M.last;
  } catch (e) { barsLast = ""; }
  const pTxt = read("picks_data.js");
  const mBars = pTxt.match(/日线截至\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/);
  const pBars = mBars ? mBars[1] : "";
  let pLog = "";
  try {
    const j = JSON.parse(read("picks_log.json") || "null");
    const days = (j && j.days) || [];
    pLog = days.length ? days[days.length - 1].date : "";
  } catch (e) { pLog = ""; }
  let mkt = "";
  try { mkt = (JSON.parse(read("market_latest.json") || "null") || {}).date || ""; } catch (e) { mkt = ""; }
  const r = compareFreshness({ barsLast: barsLast, picksBars: pBars, picksLogLast: pLog, marketDate: mkt,
    picksDataMtime: stat("picks_data.js"), picksLogMtime: stat("picks_log.json") });
  r.values = { barsLast: barsLast, picksBars: pBars, picksLogLast: pLog, marketDate: mkt };
  return r;
}

/** 恢复专用种子（**只在远端 data 为空时**由 scripts/deploy.js scp；永远不进 zip）。 */
function restoreSeed(root) {
  return RESTORE_SEED.map(rel => {
    const file = path.join(root, rel);
    try { return { name: "data/" + rel, rel: rel, file: file, bytes: fs.statSync(file).size }; }
    catch (e) { return null; }
  }).filter(Boolean);
}

module.exports = {
  SHIP_FILES, SHIP_DIRS, HOLD, HOLD_PATTERNS, RESTORE_SEED, SLIM_EXCLUDE,
  list, audit, ymd, compareFreshness, readFreshness, restoreSeed
};
