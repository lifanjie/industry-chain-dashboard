/* =============================================================================
 * picks_load.js — 数据/台账装载族（P2 第 10 步从 picks_core.js 拆出，81 行）
 *
 * 内容（原样搬运，逐字节未改）：`loadBars`（长/短历史 + 真实交易日历）· `loadStocks`（presets.js）·
 *   `loadGrades`（质量等级）· `loadFin`（财务原始记录，PIT 分级要公告日）· `loadChar`（股性）·
 *   `loadCyq`（筹码逐日长历史）· `loadIndex`（指数日线）· `loadSnap`（最新快照）·
 *   `loadFlowHist`（历史截面 → 连续资金流集合）。
 *
 * 为什么这么切：`node tools/picks_split_plan.js --group=…` 量出
 *   「② 需要注入的顶层函数 = **0**」（③ 的 `fs`/`path`/`freshRequire`/`BT`/`DIR` 都由本模块自己处理）。
 *   它们合起来的语义只有一个：**「给一个数据根，把某份生成数据读进来；缺了就降级、绝不抛」** ——
 *   所以 `DIR` 的语义必须跟着搬过来讲清楚：**DIR = 数据/台账目录（DATA），不是仓库根**（P4 之后）。
 *
 * ★ 依赖注入：只注入 `flowInSet`（它是 `picks_admit` 的符号，宿主已持有同名别名）——
 *   `loadFlowHist` 用它把逐日截面翻成"连续净流入"集合。**不 require 回 picks_core**（成环 + 半成品 exports）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
/* PATH 语义：`DIR` = **数据/台账目录**（`data_root.js` 的 DATA，可被 DSH_DATA_DIR 整体重定向）。
 * 与 picks_core 里的 `const DIR = DATA` 同源同值 —— 这条如果写错，表现是"功能静默降级"：
 * 读的是仓库根、找不到文件、于是每个 loader 都走 catch 分支返回空（P4 之前的真实事故）。 */
const DIR = require("../../data_root.js").DATA;
const freshRequire = require("../shared/fresh_require.js").freshRequire;   /* 同进程"先写后读"必须走它 */
/* ★ 2026-10-02：`loadGrades` 里的 backtest_core 改成**运行期懒 require** —— 顶层 require 会让
 *   `backtest_core --long`（它注入 picks_core）形成加载期环，Node 打出十几条 circular dependency 警告。 */
let _BT = null;
const backtestCore = () => (_BT || (_BT = require("./backtest_core.js")));
const Stats = require("./picks_stats.js");                                 /* buildCtx 的 volumeStates */
const Gates = require("./picks_gates.js");                                 /* buildCtx 的 hasOHLC */
const volumeStates = Stats.volumeStates, hasOHLC = Gates.hasOHLC;

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。
 * 第 15 步把 `buildCtx` 并进来之后多了一个 `CFG`（它要读 `CFG.variant`/`CFG.POS_WIN` 等口径）。 */
let flowInSet = null, CFG = null;
const REQUIRED = ["flowInSet", "CFG"];
const depValue = { flowInSet: () => flowInSet, CFG: () => CFG };
function init(deps) {
  deps = deps || {};
  if (deps.flowInSet) flowInSet = deps.flowInSet;
  if (deps.CFG) CFG = deps.CFG;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_load.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}

function loadBars(dir) {
  /* path.resolve：传相对目录时 path.join 会产出裸模块名（如 "daily_bars.js"），
   * require 会去 node_modules 找 → 静默回退成"加载失败"。所有调用方都传绝对路径，
   * 但这里不该依赖那个约定。 */
  const d = path.resolve(dir || DIR);
  try {
    const L = freshRequire(path.join(d, "daily_bars_long.js"));
    if (L && L.DAILY_BARS_LONG && L.BARS_META_LONG) {
      /* ★ DATES_LONG = 真实交易日历（与 c 按位对齐）。旧数据文件没有它 →
       *   dates 为 null，buildCtx 会退回自然日近似并显性降级。 */
      return { bars: L.DAILY_BARS_LONG, meta: L.BARS_META_LONG, long: true, source: "daily_bars_long.js",
        dates: Array.isArray(L.DATES_LONG) ? L.DATES_LONG : null };
    }
  } catch (e) { /* 落到短历史 */ }
  try {
    const m = freshRequire(path.join(d, "daily_bars.js"));
    if (!m || !m.DAILY_BARS) throw new Error("DAILY_BARS 缺失");
    return { bars: m.DAILY_BARS, meta: m.BARS_META, long: false, source: "daily_bars.js",
      fellBack: "daily_bars_long.js 未找到 → 回退短历史：回放面板会短很多，结论强度随之下降" };
  } catch (e) { return { bars: null, meta: null, error: "日线缓存未加载：" + e.message }; }
}
function loadStocks(dir) {
  try {
    const sb = {}; require("vm").createContext(sb);
    require("vm").runInContext(fs.readFileSync(path.join(dir || DIR, "presets.js"), "utf8") + `
      ; this.__list = [];
      for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name, seg: s.seg, preset: k, note: s.note || "" }));
    `, sb);
    const seen = {}, out = [];
    (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; out.push(x); } });
    return out;
  } catch (e) { return []; }
}
function loadGrades(dir) {
  try { return backtestCore().loadGrades(); } catch (e) { return {}; }
}
/* 财务原始记录：point-in-time 分级要用到中报公告日 nd，光有等级不够。
 * fin_data.js 是 `module.exports = FIN`（直接导出对象），不是 {FIN}，两种形状都兼容。 */
function loadFin(dir) {
  try {
    const m = freshRequire(path.join(path.resolve(dir || DIR), "fin_data.js"));
    return (m && m.FIN) ? m.FIN : (m || {});
  } catch (e) { return {}; }
}
function loadChar(dir) {
  try { return freshRequire(path.join(dir || DIR, "character_data.js")); } catch (e) { return {}; }
}
/* 筹码逐日长历史（服务端专用 cyq_bars_long.js，由 cyq_fetch.js 生成）。
 * 缺失**不报错**：筹码候选因子整体缺席（IC 表里显示"无样本"），其它链路照常。
 * ⚠ 与 daily_bars_long.js 是**两条独立的抓取**，所以必须校验"同一条日期轴"（见 buildCtx 的 cyqOk）。 */
function loadCyq(dir) {
  try {
    const m = freshRequire(path.join(path.resolve(dir || DIR), "cyq_bars_long.js"));
    if (m && m.CYQ_BARS_LONG && m.CYQ_BARS_META_LONG) {
      return { series: m.CYQ_BARS_LONG, meta: m.CYQ_BARS_META_LONG, source: "cyq_bars_long.js" };
    }
    return { series: null, meta: null, error: "cyq_bars_long.js 缺 CYQ_BARS_LONG/CYQ_BARS_META_LONG" };
  } catch (e) { return { series: null, meta: null, error: "筹码长历史未加载（先跑 node cyq_fetch.js）：" + e.message }; }
}
/* 指数日线（服务端专用 index_bars.js）。
 * 没有它 → 全项目**一个指数都没有**，所谓"超额"只能是"减当日全池等权均值"，
 * 那是**池内相对**口径：全池一起跑输大盘时，池内超额可以很漂亮。 */
function loadIndex(dir) {
  try {
    const m = freshRequire(path.join(path.resolve(dir || DIR), "index_bars.js"));
    if (m && m.INDEX_BARS && m.INDEX_META) return { idx: m.INDEX_BARS, meta: m.INDEX_META, source: "index_bars.js" };
    return { idx: null, meta: null, error: "index_bars.js 缺 INDEX_BARS/INDEX_META" };
  } catch (e) { return { idx: null, meta: null, error: "指数缓存未加载：" + e.message }; }
}
function loadSnap(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || DIR, "market_latest.json"), "utf8")); } catch (e) { return null; }
}
/* 历史截面（连续资金流用）。history/ 只有几天，拿不到就不出 flowIn，不影响其它项。
 * 工程化 P8：改走 `core/history_index.js`（原来 require server/history_export ⇒ 反向依赖）。 */
function loadFlowHist(dir) {
  try {
    const HE = require("./history_index.js");
    const idx = HE.loadIndex(dir || DIR);
    return { index: idx, flowIn: flowInSet(idx) };
  } catch (e) { return { index: [], flowIn: {} }; }
}

/* ---------- 组装上下文 ---------- */
function buildCtx(dir, opts) {
  const o = opts || {};
  const L = loadBars(dir);
  const bars = L.bars, meta = L.meta, error = L.error;
  if (error || !bars || !meta) return { error: error || "日线缓存缺失" };
  const stocks = o.stocks || loadStocks(dir);
  if (!stocks.length) return { error: "presets.js 无法解析" };
  const segOf = {}; stocks.forEach(s => { segOf[s.code] = s.seg; });
  const lastClose = {};
  Object.keys(bars).forEach(c => { const n = bars[c].c.length; if (n) lastClose[c] = bars[c].c[n - 1]; });
  const snap = o.snap !== undefined ? o.snap : loadSnap(dir);
  const fh = o.flowHist !== undefined ? o.flowHist : loadFlowHist(dir);
  const ctx = {
    bars: bars, meta: meta, stocks: stocks, segOf: segOf, lastClose: lastClose,
    grades: o.grades || loadGrades(dir), char: o.char || loadChar(dir),
    snap: snap, flowIn: fh.flowIn || {}, histIndex: fh.index || [],
    nameOf: (function () { const m = {}; stocks.forEach(s => { m[s.code] = s.name; }); return m; })(),
    presetOf: (function () { const m = {}; stocks.forEach(s => { m[s.code] = s.preset; }); return m; })(),
    segByDay: o.segByDay || null
  };
  ctx.n = Number(meta.n) || (bars[stocks[0].code] ? bars[stocks[0].code].c.length : 0);
  /* 筹码长历史（服务端专用）。**必须与日线长历史同一条日期轴**才启用：
   * 两条数据是两次独立抓取（bars_fetch vs cyq_fetch），只要天数或末日不一致，
   * 用同一个 dayIdx 就会取到**错位一天甚至错几天的筹码值** —— 而且不会报错，只会静静算错。
   * 所以这里做一次显式校验：不一致 ⇒ 筹码候选整体缺席 + 一条可读的警告（宁可不出数，也不出错数）。 */
  ctx.cyq = o.cyq !== undefined ? o.cyq : loadCyq(dir);
  ctx.cyqOk = !!(ctx.cyq && ctx.cyq.series && ctx.cyq.meta &&
    ctx.cyq.meta.days === ctx.n && ctx.cyq.meta.calendarLast === (meta.calendarLast || null));
  ctx.cyqWarn = ctx.cyqOk ? null
    : (ctx.cyq && ctx.cyq.error ? ctx.cyq.error
      : ("筹码长历史与日线日历不一致（筹码 " + (ctx.cyq && ctx.cyq.meta ? ctx.cyq.meta.days + " 天 / " + ctx.cyq.meta.calendarLast : "缺失") +
        " vs 日线 " + ctx.n + " 天 / " + (meta.calendarLast || "无") + "）→ 筹码候选因子本轮整体缺席（重跑 node cyq_fetch.js 即可对齐）"));
  if (!ctx.cyqOk) ctx.cyq = null;
  /* 数据来源与是否回退：回退到短历史会显著缩短回放面板，必须能一路传到界面 */
  ctx.barsLong = L.long === true;
  ctx.barsSource = L.source || null;
  ctx.barsWarn = L.fellBack || null;
  /* OHLC 可用性：短线成交性检验（次日开盘、一字板、跌停卖不掉）全依赖它。
   * 只有长历史文件带 OHLC；回退到短历史时这些检验一律记 skipped，不能假装做过。 */
  ctx.ohlc = (function () {
    const ks = Object.keys(bars);
    let n = 0;
    for (let i = 0; i < ks.length; i++) { if (hasOHLC(bars, ks[i])) n++; else break; }
    return { codes: n, total: ks.length, ok: ks.length > 0 && n === ks.length };
  })();
  /* ── point-in-time 质量分级 ──────────────────────────────────────────
   * 回放日用"截至该日已公告"的财务数据评级（见 quality.gradeAt），实盘日仍用当前评级
   * （否则界面上的质量列会与选股用的等级不一致，反而更难解释）。
   * 日期用 DATES_LONG（真实交易日）逐股换算；**没有日历才**回退"按自然日回推"，
   * 后者会偏晚、把中报数据提前放进历史日（一处真实前视），所以回退时会显性降级。 */
  ctx.fin = o.fin !== undefined ? o.fin : loadFin(dir);
  const QUAL = (function () { try { return require("./quality.js"); } catch (e) { return null; } })();
  const lastYmd = String((meta && meta.last) || "").slice(0, 10);
  const t0 = Date.parse(lastYmd + "T00:00:00Z");
  /* 日历可用性：长度必须 ≥ ctx.n，且只取**最后 n 个**（bars 与日历都是尾部对齐）。
   * 不足就整体不用 —— 发一份错的日历比没有日历更糟。 */
  const cal = (Array.isArray(L.dates) && L.dates.length >= ctx.n) ? L.dates.slice(-ctx.n) : null;
  ctx.calendar = cal;
  ctx.calendarExact = !!cal;
  ctx.calendarNote = cal ? null
    : "daily_bars_long.js 未带 DATES_LONG（旧数据文件或回退短历史）→ 日期按自然日回推，PIT 分级边界可能偏晚；" +
      "跑 `node bars_fetch.js --days 520 --long-c 400 --long-v 400` 可补上";
  const calIndex = {};
  if (cal) cal.forEach((d, i) => { if (calIndex[d] == null) calIndex[d] = i; });
  /* ★ 日期优先取**真实交易日历**。自然日回推会偏晚（不跳周末/假期，实测整体偏移约 40 个交易日），
   *   而它被 gradeAt 当"截至该日"的截止线用 → nd <= ymd 提前成立 → 中报数据被提前放进历史日，
   *   这是一处真实的前视。有日历后这条前视才真正消除。 */
  ctx.ymdOf = function (dayIdx) {
    if (cal && dayIdx >= 0 && dayIdx < cal.length) return cal[dayIdx];
    if (isNaN(t0)) return lastYmd || null;
    return new Date(t0 - ((ctx.n - 1) - dayIdx) * 86400000).toISOString().slice(0, 10);
  };
  /* ★ 逐股日期：日线数组是**前向补齐**的（新股补 null），且个别股票末根日期与全池不同
   *   （实测 792 只里有 4 只 ld 不一致）。所以"数组下标 ↔ 日期"必须按该股自己的 ld 与
   *   真实行数换算，不能只用一个全局数组 —— 否则停牌股会被算到别人的日期上。 */
  ctx.ymdOfCode = function (code, dayIdx) {
    if (!cal) return ctx.ymdOf(dayIdx);
    const b = ctx.bars[code];
    if (!b || !Array.isArray(b.c) || !b.ld) return ctx.ymdOf(dayIdx);
    let first = 0;
    while (first < b.c.length && b.c[first] == null) first++;
    const real = b.c.length - first;
    if (real <= 0) return ctx.ymdOf(dayIdx);
    const end = calIndex[b.ld];
    if (end == null) return ctx.ymdOf(dayIdx);
    const k = dayIdx - first;
    if (k < 0 || k >= real) return ctx.ymdOf(dayIdx);
    const j = end - (real - 1) + k;
    return (j >= 0 && j < cal.length) ? cal[j] : ctx.ymdOf(dayIdx);
  };
  ctx.gradeAt = function (code, dayIdx) {
    const fin = ctx.fin ? ctx.fin[code] : null;
    if (!fin || !QUAL || !QUAL.gradeAt) return ctx.grades[code] || null;
    const r = QUAL.gradeAt(fin, ctx.ymdOfCode(code, dayIdx));
    return r.grade === "?" ? (ctx.grades[code] || null) : r.grade;
  };
  /* PIT 公告窗口常量：以 quality.js 为准（两处各写一份必然分叉） */
  ctx.pitQ1 = (QUAL && QUAL.PIT_Q1) || CFG.PIT.q1Deadline;
  /* ★ 日期 → bar 下标（**绝对坐标**，用于日志定位）。
   * 为什么必须有它：日志里存的是 `ago`＝"**记录时**相对最新一根 bar 的偏移"。
   * 一旦之后又向后追加了新 bar，同一个 ago 就会指向更晚的一天 ——
   * 实测两条记录的 ago 都是 0（20260915 与 20260916），它们必然有一天被算错。
   * 日期是绝对坐标，不受追加影响。日期查不到（旧数据/非交易日）才回退 ago。 */
  ctx.dayIdxOfDate = function (ymd) {
    if (!cal) return null;
    const k = String(ymd == null ? "" : ymd).replace(/[^0-9]/g, "").slice(0, 8);
    if (k.length !== 8) return null;
    const iso = k.slice(0, 4) + "-" + k.slice(4, 6) + "-" + k.slice(6, 8);
    const i = calIndex[iso];
    return (i == null) ? null : i;
  };
  /* 指数：服务端专用。缺它不影响任何既有一项，只让 vsIndex / theme 变成不可用 */
  const IX = o.index !== undefined ? o.index : loadIndex(dir);
  ctx.index = IX.idx || null;
  ctx.indexMeta = IX.meta || null;
  ctx.indexError = IX.error || null;
  /* 对齐方式：**序列末尾对齐**，不是日期字符串对齐。
   * ctx.ymdOf 是按自然日回推的（不跳周末/假期），历史日期的字符串本来就不可靠；
   * 两个文件都从同一个数据源、同一批交易日抓下来，都从末根往前数才是一致的。
   * 末根日期不一致 → 判为未对齐并如实降级（宁可不算，也不能错位算）。
   *
   * ★ 偏移必须**按指数各算**：上游返回的行数不保证每个指数都一样（实测同一天里
   *   6 个指数出现 601/600 混排）。此前只取 `Object.keys(index)[0]` 的长度当全局偏移，
   *   于是"对齐"取决于哪个指数恰好排在第一 —— 那是错位算，不是对齐。
   *   现在 `indexOffOf(code)` 逐个算，并用 `indexUniform` 如实报出是否等长。 */
  ctx.indexOffOf = function (code) {
    if (!ctx.index) return null;
    const b = ctx.index[code];
    if (!b || !Array.isArray(b.c)) return null;
    return b.c.length >= ctx.n ? b.c.length - ctx.n : null;
  };
  ctx.indexUniform = (function () {
    if (!ctx.index) return null;
    const lens = Object.keys(ctx.index).map(c => ((ctx.index[c] || {}).c || []).length);
    return lens.length > 0 && lens.every(x => x === lens[0]);
  })();
  ctx.indexOff = (function () {
    if (!ctx.index) return null;
    const ks = Object.keys(ctx.index);
    if (!ks.length) return null;
    return ctx.indexUniform ? ctx.indexOffOf(ks[0]) : null;   // 不等长就不给全局偏移（避免错位算）
  })();
  ctx.indexAligned = !!(ctx.index && ctx.indexMeta && meta &&
    String(ctx.indexMeta.last || "").slice(0, 10) === String(meta.last || "").slice(0, 10) &&
    Object.keys(ctx.index).some(c => ctx.indexOffOf(c) != null));
  /* 当日大盘量能状态（缩量/中性/放量）。**界面、条件化回测、变体路由必须用同一份定义** ——
   * 三处各写一遍必然分叉。懒算 + 缓存：volumeStates 要遍历全池，不能每只股票算一次。 */
  ctx.volStateAt = function (dayIdx) {
    if (!ctx._vs) ctx._vs = volumeStates(ctx);
    return (ctx._vs && ctx._vs.byDay) ? (ctx._vs.byDay[dayIdx] || null) : null;
  };
  ctx.indexCloseAt = function (code, dayIdx) {
    if (!ctx.indexAligned) return null;
    const off = ctx.indexOffOf(code), b = ctx.index[code];
    if (off == null || !b || !Array.isArray(b.c)) return null;
    const i = dayIdx + off;
    return (i >= 0 && i < b.c.length && b.c[i] > 0) ? b.c[i] : null;
  };
  /* ── 隔夜美股联动因子预计算（★ 2026-10-11）──────────────────────────────
   * 为 EXTRA_FACTORS 的 usONR 提供数据。
   * 加载 data/cross_us/ 的日K + us_data.js 的映射，预计算每只A股每天的
   * strength=1 隔夜美股收益均值。缺失（无数据/无映射）→ ctx.usONR = null，
   * extraFactors() 里缺席即不设键。 */
  ctx.usONR = (function () {
    try {
      const crossDir = path.join(dir || DIR, "cross_us");
      if (!fs.existsSync(crossDir)) return null;
      /* 加载 usMap */
      let usMapRaw;
      try { usMapRaw = freshRequire(path.join(dir || DIR, "us_data.js")); } catch (e) { return null; }
      const usMap = usMapRaw.US_MAP || usMapRaw;
      if (!usMap || typeof usMap !== "object") return null;
      /* 构建 A股 → [{usCode}] (strength=1 only) */
      const aToUs1 = {};
      for (const uc in usMap) {
        const items = (usMap[uc] && usMap[uc].items) || [];
        for (let j = 0; j < items.length; j++) {
          if (items[j][2] === 1) {
            const ac = items[j][0];
            if (!aToUs1[ac]) aToUs1[ac] = [];
            aToUs1[ac].push(uc);
          }
        }
      }
      if (Object.keys(aToUs1).length === 0) return null;
      /* 加载 cross_us 文件，建立 {YYYYMMDD: {usCode: close}} */
      const files = fs.readdirSync(crossDir).filter(f => /^\d{8}\.json$/.test(f)).sort();
      if (files.length < 2) return null;
      const usCloseByDate = {};
      const neededCodes = new Set();
      for (const codes of Object.values(aToUs1)) for (const c of codes) neededCodes.add(c);
      for (const fname of files) {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(crossDir, fname), "utf8"));
          const entry = {};
          for (const c of neededCodes) {
            if (raw.stocks && raw.stocks[c] && raw.stocks[c].c != null) entry[c] = raw.stocks[c].c;
          }
          if (Object.keys(entry).length > 0) usCloseByDate[fname.slice(0, 8)] = entry;
        } catch (e) {}
      }
      const usDates = Object.keys(usCloseByDate).sort();
      if (usDates.length < 2) return null;
      /* 对每个 A 股交易日，找前一个美股交易日，算 strength=1 均值涨幅 */
      const cal = ctx.calendar;
      if (!cal) return null;
      /* 输出: { dayIdx: { code: factorValue } } — 只存有值的 */
      const out = {};
      for (let di = 1; di < ctx.n; di++) {
        const ymd = cal[di];
        if (!ymd) continue;
        const dk = ymd.replace(/-/g, "");
        /* 二分找 < dk 的最大美股日期 */
        let lo = 0, hi = usDates.length - 1, best = -1;
        while (lo <= hi) { const m = (lo + hi) >> 1; if (usDates[m] < dk) { best = m; lo = m + 1; } else hi = m - 1; }
        if (best <= 0) continue;
        const usDk = usDates[best], usPrevDk = usDates[best - 1];
        const curCloses = usCloseByDate[usDk], prevCloses = usCloseByDate[usPrevDk];
        if (!curCloses || !prevCloses) continue;
        const dayOut = {};
        for (const aCode in aToUs1) {
          const usList = aToUs1[aCode];
          let sum = 0, cnt = 0;
          for (let k = 0; k < usList.length; k++) {
            const cur = curCloses[usList[k]], prev = prevCloses[usList[k]];
            if (cur != null && prev != null && prev > 0) { sum += cur / prev - 1; cnt++; }
          }
          if (cnt > 0) dayOut[aCode] = sum / cnt;
        }
        if (Object.keys(dayOut).length > 0) out[di] = dayOut;
      }
      return Object.keys(out).length > 0 ? out : null;
    } catch (e) { return null; }
  })();

  /* ★ 结果级 memo 的准入标记（见文件上方 memoWrap）。**故意不可枚举**：
   *   `Object.assign({}, ctx, …)` 造出的派生副本不会带上它，于是那些副本一律不参与缓存 ——
   *   宁可少命中，也不能让两个不同的 ctx 撞到同一个键。 */
  Object.defineProperty(ctx, "__fileBacked", { value: true, enumerable: false });
  return ctx;
}

module.exports = { init, loadBars, loadStocks, loadGrades, loadFin, loadChar, loadCyq, loadIndex, loadSnap, loadFlowHist, buildCtx };
