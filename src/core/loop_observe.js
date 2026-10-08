/* =============================================================================
 * loop_observe.js — Loop Engineering 的**观测面**（只读、零副作用、全可注入）
 *
 * 这个模块只回答一个问题：**"看板现在到底什么状态"**，并把答案变成结构化事实。
 * 它**不做判定**、**不修东西**、**不重复实现任何已有逻辑** —— 这是本设计最要紧的纪律：
 *
 *   · 数据健康等级 ⇒ **不用本模块算**，走 `GET /api/health`（唯一实现在
 *     `src/core/snapshot_health.js` + `server.js`）。抄一份必然漂移，
 *     而且会让"循环看到的"与"用户看到的"分叉。（服务没跑时该项记 null，不猜。）
 *   · 链产物清单 ⇒ **不用本模块列**，读 `src/server/close_chain.js` 的 `STEPS` 表。
 *     那张表是"哪一步产出哪些文件"的唯一权威；另抄一份必漂移。
 *   · 历史存档资金流缺口 ⇒ 这是**唯一**由本模块自己算的东西，因为 `/api/health`
 *     在这一层只看"存档行数覆盖"，看不到 `mainFlow` 为空、也看不到"搬移口径"。
 *
 * 为什么缺口的判据是 `mainFlow` 而不是行数：逐日实测（0923 空 917/917、0924 空 779/929、0925–0927 几乎全是
 *   carried 而"覆盖"都是 100%）见 `docs/LoopEngineering方案.md` §观测面 —— **只看行数这些问题完全不可见**。
 *
 * 用法（编排侧由 loop_core 调用；测试用 deps 注入夹具，不读真 data/）：observe({ dir, days, recentDays, now, steps }, { fs })
 * ==========================================================================*/
"use strict";
const fsDefault = require("fs");
const path = require("path");
const DATA = require("../../data_root.js").DATA;
/* ★ N12：真实交易日历（daily_bars_long 的 DATES_LONG）—— "这天有没有新报价"的**独立**判据 */
const TD = require("../shared/trading_days.js");
/* 产物新鲜度的**日历感知**判据（长假不白报）—— 口径与负向用例见该文件头。 */
const CF = require("./loop_cal_fresh.js");

const DEFAULT_DAYS = 30;        /* 资金流扫描窗口（存档是逐日追加的，30 天足够看出断层） */
const DEFAULT_RECENT = 7;       /* "还能便宜地修"的窗口：更老的缺口只出人工命令（见方案 §5.1 R6） */
const STALE_WARN_DAYS = 3;      /* 产物 mtime 超过 3 天 = 偏旧 */
const STALE_ERR_DAYS = 7;       /* 超过 7 天 = 链实际上没在跑 */
const LAG_WARN_DAYS = 1.5;      /* 落后"最新产物"超过 1.5 天 = 链内有步骤掉队（与周末无关的判据） */

const DAY_MS = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 19) + "Z"; const round1 = (n) => (n == null || !isFinite(n)) ? null : Math.round(n * 10) / 10;
const dateOf = (d) => (d instanceof Date ? d : new Date(d));

/* ---------- 纯工具 ---------- */

/** 存档日期列表（`data/history/YYYYMMDD.json`），升序。★ N255：**ENOENT（新克隆）⇒ 空数组；其它"读不到"（ENOTDIR/权限）⇒ 冒泡** —— 旧实现 catch 一切，于是 `history` 变成文件时也报「存档 0 天」，与"真没存档"逐字相同（那是最危险那种假绿）。 */
function historyDates(dir, deps) {
  const fsx = (deps && deps.fs) || fsDefault;
  try {
    return fsx.readdirSync(path.join(dir, "history"))
      .filter(f => /^\d{8}\.json$/.test(f))
      .map(f => f.slice(0, 8))
      .sort();
  } catch (e) { if (e && e.code === "ENOENT") return []; throw e; }
}

/** 一天的存档统计：行数 / mainFlow 空 / 搬移口径 / 各口径分布。解析失败**必须冒泡**（见 test 的负向用例） */
function dayStats(dir, date, deps) {
  const fsx = (deps && deps.fs) || fsDefault;
  const fp = path.join(dir, "history", date + ".json");
  const j = JSON.parse(fsx.readFileSync(fp, "utf8"));
  const st = (j && j.stocks) || {};
  const rows = Array.isArray(st) ? st : Object.keys(st).map(k => st[k]);
  let missing = 0, carried = 0, cross = 0;
  const src = {}, from = {};
  const nt = TD.nonTradeOf(date, j, dir);
  rows.forEach(r => {
    if (!r) { missing++; return; }
    if (r.mainFlow == null) missing++;
    if (r.mainFlowCarriedFrom != null) { carried++; const cf = TD.ymd(r.mainFlowCarriedFrom); from[cf] = (from[cf] || 0) + 1; if (cf !== TD.ymd(date)) cross++; }   /* ★ N249：搬移要**看来源日**（`mainFlowCarriedFrom` 是 `snapshot_core` 逐只写的标记）：**同日继承**是它自己的规则里明确有效的（当日累计量、同一交易日内早先的读数仍有效），跨日才是真问题 */
    const k = r.mainFlowSrc || "?";
    src[k] = (src[k] || 0) + 1;
  });
  return {
    date: date,
    rows: rows.length,
    missing: missing,
    carried: carried, carriedCrossDay: cross, carriedFrom: from,
    src: src,
    flowSources: (j && j.flowSources) || null,
    /* `/api/health` 那一层用的"部分覆盖"标记，顺手带出来供诊断引用（不重算） */
    partial: (j && j.partial === true),
    coverage: (j && j.coverage) || null,
    /* ★ N11/N12：以 `trading_days.nonTradeOf()` 为准（日历优先，判不了才退回存档自标） */
    nonTrade: nt.nonTrade, calSrc: nt.src, snapDate: (j && j.date) || null
  };
}

/**
 * 扫描窗口内每天的存档统计。⚠ 单日解析失败**不吞掉**：`errors` 逐条点名、由诊断判成 blocker ——
 *   "读不出来"与"没有缺口"在运维上是两回事，静默当成 0 缺口正是最危险的那种假绿（★ N255：**目录本身**读不到也走这条）。
 */
function scanFlow(dir, opts, deps) {
  const o = opts || {};
  let dates = [], dirErr = null; try { dates = historyDates(dir, deps); } catch (e) { dirErr = String((e && e.message) || e); }
  const take = dates.slice(-(o.days || DEFAULT_DAYS));
  const days = [], errors = dirErr ? [{ date: "（存档目录）", dir: true, error: dirErr }] : [];
  take.forEach(d => {
    try { days.push(dayStats(dir, d, deps)); }
    catch (e) { errors.push({ date: d, error: String((e && e.message) || e) }); }
  });
  const maxRows = days.reduce((m, x) => Math.max(m, x.rows), 0);
  const gaps = days.filter(x => x.missing > 0);
  return {
    dates: dates,
    first: dates[0] || null,
    last: dates[dates.length - 1] || null,
    scanned: take.length,
    maxRows: maxRows,
    days: days,
    gaps: gaps,
    errors: errors,
    latest: days[days.length - 1] || null
  };
}

/** 产物新鲜度：mtime 是唯一读数（**不加载文件内容** —— daily_bars.js 有 9MB）。★ N259：`statSync` 对**目录**同样成功 ⇒ 非文件要单独记 `notFile`（**但仍按"存在"算** —— `sentiment` 这种产物**本来就是目录**；第一版按"没有产物"算是错的）。 */
function scanProducts(dir, steps, opts, deps) {
  const o = opts || {};
  const fsx = (deps && deps.fs) || fsDefault;
  const now = o.now || Date.now();
  const list = (steps || []).map(st => {
    const items = (st.products || []).map(name => {
      let mt = null, notFile = false;
      try { const st2 = fsx.statSync(path.join(dir, name)); mt = st2.mtimeMs; if (typeof st2.isFile === "function" && !st2.isFile()) notFile = true; } catch (e) { mt = null; }   /* ★ N259：**目录只记 `notFile`、但仍按"存在"算** —— 真根 `data/sentiment/` 就是**合法的目录产物**（步骤表写着 `sentiment/YYYYMMDD.json`）：第一版把非文件一律当"没有产物"⇒ 当场在真根误报一个 blocker */
      return { name: name, mtime: mt, notFile: notFile };
    });
    const exists = items.filter(x => x.mtime != null);
    const newest = exists.reduce((m, x) => Math.max(m, x.mtime), 0), oldest = exists.reduce((m, x) => Math.min(m, x.mtime), Infinity);   /* ★ N234：`ageDays` 改取**最旧**那个产物（"这一步只有当**全部**产物都新才算新"）—— 旧实现取 max，于是同一步里旧的那个成员永远不被点名（实测 2026-09-30 `picks` 的 `picks_data.js` 已 3.03 天，而 `picks_log.json` 天天写 ⇒ ageDays 报 1.4、`stale` 一声不吭）；`newest` 仍留给 `lagDays`（比"最后一次活动"），`oldestKey` 点名最旧那个 */
    return {
      key: st.key,
      label: st.label, live: !!st.live,   /* ★ N262：**运行期状态步骤**（如 `alerts` 的 `alerts_log.json` 由长驻服务随时追加）—— 它不是"链跑到这一步"的证据 */
      products: items, window: st.window || null,   /* ★ N267：**收盘窗口**（步骤表声明，见 `close_chain` 表头）—— 窗口没开时这一步的"落后"不是掉队 */
      missing: items.filter(x => x.mtime == null).map(x => x.name), notFile: items.filter(x => x.notFile).map(x => x.name),
      newest: exists.length ? newest : null,
      ageDays: exists.length ? round1((now - oldest) / DAY_MS) : null, oldestKey: (exists.filter(x => x.mtime === oldest)[0] || {}).name || null,
      /* ★ 2026-10-08：判据改看**交易日**年龄（长假不白报）。`ageDays` 墙上时钟原样保留给读数。 */
      fresh: exists.length ? CF.freshness(oldest, now) : null,
    };
  });
  const allNewest = list.filter(x => !x.live).reduce((m, x) => Math.max(m, x.newest || 0), 0);   /* ★ N262：参照点只取**非运行期状态步骤** —— 旧实现把 `alerts_log.json` 也算进去，而它由长驻服务的 10 分钟 tick 随时追加 ⇒ 链 1.7 天没跑也会报 8 个步骤「落后」（并给出 8 个重跑动作），实测 2026-09-30 盘中就是这样 */
  list.forEach(x => {
    x.lagDays = (!x.live && x.newest && allNewest) ? round1((allNewest - x.newest) / DAY_MS) : null; x.pendingWindow = (x.window === "close") && ((new Date(now).getHours() * 60 + new Date(now).getMinutes()) < 905);   /* 运行期状态步骤**不参与**这条判据（它的"新"不代表链跑过它）；★ N267：**窗口还没开**（与各步自己的守卫同口径：本地 ≥15:05）⇒ 它落后是**在等窗口**，不是掉队 */
  });
  return {
    newest: allNewest || null,
    newestKey: (list.filter(x => x.newest === allNewest)[0] || {}).key || null,
    items: list,
    /* 一个产物都不在 = 这一步从没成功过（新克隆仓库里 data/ 为空时全会命中，属预期） */
    missing: list.filter(x => x.newest == null).map(x => x.key),
    stale: list.filter(x => !(x.fresh && x.fresh.freshHoliday) && CF.ageFor(x) != null && CF.ageFor(x) >= STALE_WARN_DAYS).map(x => x.key),
    lagging: list.filter(x => !(x.fresh && x.fresh.freshHoliday) && x.lagDays != null && x.lagDays >= LAG_WARN_DAYS).map(x => x.key), laggingPending: list.filter(x => !(x.fresh && x.fresh.freshHoliday) && x.pendingWindow && x.lagDays != null && x.lagDays >= LAG_WARN_DAYS).map(x => x.key),   /* ★ N267：`laggingPending` = 落后里**窗口还没开**的那些 ⇒ 判据降档为 info 且**不发重跑动作**（服务每 5 分钟触发的链不会让它们动） */
    notFile: list.reduce((a, x) => a.concat(x.notFile), []), live: list.filter(x => x.live).map(x => x.key)   /* ★ N259：**存在但不是文件**的产物名（它们现在按"没有产物"算，必须点名，否则"一个都不存在"这句话是假的）· ★ N262：**运行期状态步骤**（被排除在 lag 参照之外 ⇒ 必须说出来） */  };
}

/** 实时快照面的**事实**（不判定新鲜度 —— 那是 `/api/health` 的活） */
function scanLiveFiles(dir, deps) {
  const fsx = (deps && deps.fs) || fsDefault;
  const now = deps && deps.now ? deps.now : Date.now();
  const stat = (name) => {
    try {
      const st = fsx.statSync(path.join(dir, name)), isF = typeof st.isFile !== "function" || st.isFile();   /* ★ N259：目录也算"存在" ⇒ 必须查 `isFile()`（旧实现把"叫 market_latest.json 的目录"读成"快照 0 秒前"） */
      return { name: name, mtime: isF ? st.mtimeMs : null, ageSec: isF ? Math.round((now - st.mtimeMs) / 1000) : null, size: isF ? st.size : null, notFile: !isF };
    } catch (e) { return { name: name, mtime: null, ageSec: null, size: null, notFile: false }; }
  };
  let failCount = 0;
  try {
    const txt = String(fsx.readFileSync(path.join(dir, "snapshot_fail.txt"), "utf8")).trim();
    failCount = txt ? txt.split("\n").filter(Boolean).length : 0;
  } catch (e) { failCount = (e && e.code === "ENOENT") ? 0 : null; }   /* ★ N259：**ENOENT（真没有清单）= 0 条；其它读失败（目录/权限）= `null`（判不了）** —— 旧实现一律 0，于是"未归档失败清单 0 条"是句假话 */
  return { marketLatest: stat("market_latest.json"), snapshotFail: Object.assign(stat("snapshot_fail.txt"), { count: failCount }) };
}

/** ★ N199：**跑着的服务是不是旧代码** —— 事实来源：服务启动时自己写的 `<数据根>/server_started.json`
 *   （`server.js` 落盘）＋ `root/server.js`、`root/src/**` 的 mtime（`loop_*.js` 除外 —— 服务不加载它们）。
 *   动机（N198）：服务进程跑着 5.4 小时前的旧代码，"改了、验了、没生效"跨四轮才被发现 —— 环路看不见这一格。
 *   ⚠ 只读、**不判定**（判定在 `loop_diag` 的 `server.stale`）；拿不到就记 null/0，**不猜**（假 fs 注入时要能退化）。 */
function scanServer(dir, root, deps) {
  const fsx = (deps && deps.fs) || fsDefault;
  let srv = null;
  try { srv = JSON.parse(fsx.readFileSync(path.join(dir, "server_started.json"), "utf8")); } catch (e) { srv = null; }
  const startedMs = srv && srv.at ? Date.parse(srv.at) : NaN;
  const acc = { files: 0, ms: 0, newer: 0, newest: null, newerList: [], dirsUnreadable: 0, filesUnreadable: 0 };   /* ★ N242：`newerList` = **比它新的那些文件**的路径（新→旧）；★ N257：`*Unreadable` = 被**静默跳过**的目录/文件数（读不到 ⇒ `files`/`newer` 只是"读得到的那些"） */
  const take = (p) => { try { const st = fsx.statSync(p); acc.files++; if (st.mtimeMs > acc.ms) { acc.ms = st.mtimeMs; acc.newest = p; } if (isFinite(startedMs) && st.mtimeMs > startedMs) { acc.newer++; acc.newerList.push({ p: p, ms: st.mtimeMs }); } } catch (e) { acc.filesUnreadable++; } };   /* ★ N233：顺手记下**最新那个文件是谁**；★ N257：stat 失败也**计数**（旧实现静默跳过 ⇒ 计数偏低没人说） */
  const walk = (d) => {
    let es = null; try { es = fsx.readdirSync(d, { withFileTypes: true }); } catch (e) { acc.dirsUnreadable++; return; }   /* ★ N257：目录读不到 ⇒ 整棵子树被静默跳过（实测：`src/core` 读不到时 `newer 1 → 0`、`stale true → false` —— **漏报"该重启"**），所以必须计数并让诊断说"判不了" */
    (es || []).forEach(e => {
      const name = (e && e.name) || String(e);
      if (/^loop_/.test(name)) return;                                  /* ★ N200：`loop_*.js` 是环路自己的代码，`server.js` 不加载它们 */
      if (e && typeof e.isDirectory === "function" && e.isDirectory()) { walk(path.join(d, name)); return; }
      if (/\.js$/.test(name)) take(path.join(d, name));
    });
  };
  if (root && fsx.statSync) { take(path.join(root, "server.js")); walk(path.join(root, "src")); }
  const pidAlive = (deps && deps.pidAlive) || ((p) => { if (!p) return null; try { process.kill(p, 0); return true; } catch (e) { return !!(e && e.code === "EPERM"); } });
  const pid = srv ? (srv.pid || null) : null, alive = pidAlive(pid);   /* ★ N201：pid 探活（EPERM 也算活）、服务停了就不算"跑着的服务是旧代码" */
  return { started: !!srv, at: srv ? (srv.at || null) : null, pid: pid, port: srv ? (srv.port || null) : null, alive: alive,
    codeFiles: acc.files, newestMs: acc.ms || null, newest: acc.newest, newer: acc.newer, newerList: acc.newerList.sort((a, b) => b.ms - a.ms).map(x => x.p).slice(0, 5), dirsUnreadable: acc.dirsUnreadable, filesUnreadable: acc.filesUnreadable, stale: isFinite(startedMs) && acc.ms > startedMs && alive !== false };   /* ★ N242：`newerList` 按 mtime **新→旧**、最多 5 个；★ N257：`stale=false` 在 `dirsUnreadable>0` 时**不是结论**（计数只是读得到的那些）—— 由规则 `server.stale` 报"判不了" */
}

/**
 * 观测总入口。
 * @param opts { dir, days, recentDays, now, steps, health, root }  steps = close_chain.STEPS；health = 已取到的 /api/health JSON（可空）
 *   `root` = 代码根（默认本模块的仓库根；只用于 N199 的"服务是不是旧代码"）
 * @param deps { fs, steps }  注入点（测试用夹具；不注入就读真 data/ 与真 STEPS）
 */
function observe(opts, deps) {
  const o = opts || {};
  const d = deps || {};
  const dir = o.dir || d.dir || DATA;
  const now = o.now || d.now || Date.now();
  const steps = o.steps || d.steps || null;
  const root = o.root || d.root || path.resolve(__dirname, "..", "..");
  const flow = scanFlow(dir, { days: o.days || DEFAULT_DAYS }, d);
  const products = steps ? scanProducts(dir, steps, { now: now }, d) : null;
  const live = scanLiveFiles(dir, { fs: d.fs, now: now });
  const health = o.health || d.health || null;
  return {
    at: iso(now),
    dir: dir,
    now: now,
    recentDays: o.recentDays || DEFAULT_RECENT,
    history: { dates: flow.dates.length, first: flow.first, last: flow.last, scanned: flow.scanned, coverage: TD.coverage(flow.dates, dir) },
    flow: flow,
    products: products,
    live: live,
    server: scanServer(dir, root, d),                /* ★ N199：跑着的服务是旧代码吗（只陈述事实） */
    health: health,                                  /* 原样带过：判定权在 snapshot_health */
    /* 只看"最新一天"的两条，诊断规则最常用（省得每条规则各自取） */
    flowLatest: flow.latest,
    thresholds: { staleWarnDays: STALE_WARN_DAYS, staleErrDays: STALE_ERR_DAYS, lagWarnDays: LAG_WARN_DAYS }
  };
}

/** "某日期是否落在最近 N 天内"（按存档日字符串解析，用注入时钟） */
function withinRecent(dateStr, nowMs, days) {
  const t = Date.parse(dateStr.slice(0, 4) + "-" + dateStr.slice(4, 6) + "-" + dateStr.slice(6, 8) + "T00:00:00+08:00");
  if (isNaN(t)) return false;
  return (nowMs - t) <= days * DAY_MS;
}

/* ★ N114：取 `/api/health` 那一半（含 `--health-session` 的本机会话取用）已拆进 `loop_health.js` ——
 *   本文件贴死长度棘轮（基线 236）。**再导出** ⇒ 既有调用点（`scripts/loop.js` / 各套件）零改动。 */
const { fetchHealth, sessionFromFile, probeHealth } = require("./loop_health.js");

module.exports = {
  observe, scanFlow, scanProducts, scanLiveFiles, historyDates, dayStats, withinRecent, fetchHealth, sessionFromFile, probeHealth,
  DEFAULT_DAYS, DEFAULT_RECENT, STALE_WARN_DAYS, STALE_ERR_DAYS, LAG_WARN_DAYS
};
