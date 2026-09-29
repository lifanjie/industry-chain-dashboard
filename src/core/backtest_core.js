#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * backtest_core.js — 信号回测（把"四条规则"摊开算样本量、胜率与前向收益）
 *
 * 要回答的问题：
 *   这些信号到底是"有效"，还是只是看起来热闹？样本量够不够下结论？
 *
 * 方法（滚动历史，不引入新数据源）：
 *   用 daily_bars.js 的 61 日收盘 + 21 日成交量，逐日回放：
 *     for 每个交易日 i：用"截止第 i 日"的数据跑 signals_core 的**同一套规则** → 当日信号清单
 *     → 记录该标的之后 5/10/20 个交易日的收盘收益（close[i+h]/close[i]-1）
 *   基线（benchmark）：窗口内**全部股票-日**的同期收益均值 —— 判断信号是"好于平均"还是"只是跟大盘"
 *
 * 必须知道的局限（脚本与页面都会显示）：
 *   ① 样本量：61 日窗口 → 可用 40 个交易日；信号越稀疏，样本越少
 *   ② 前视偏差：股性升温用**当前** character_data、质量动量用**当前**质量评级，严格说不是 point-in-time
 *   ③ 幸存者偏差：股票池是今天筛出来的（含已涨/已跌后的结果）
 *   ④ 未计交易成本、未做滑点/涨跌停不可成交处理
 *   ⑤ "连续资金流"类信号需要逐日快照，历史不足 → 不参与回测（页面上会写明）
 *
 * 用法：
 *   node backtest_core.js                     # 控制台报告（默认 5/10/20 日，最近 60 个交易日）
 *   node backtest_core.js --horizons 3,5,10   # 自定义前瞻窗口
 *   node backtest_core.js --json              # 机器可读
 *   node backtest_core.js --export            # 生成 backtest_data.js（看板「信号体检」按需加载）
 *
 * 被 server.js 调用：backtest.exportData(dir)（收盘后刷新，和 history_export 同批）
 * ==========================================================================*/
"use strict";
const TZ = require("../shared/tz.js");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const Signals = require("./signals_core.js");
/* ★ 数据文件走新鲜读取（指纹缓存）：收盘链里 doBars/doCharacter/doFetchFin 先写、
 *   doBacktest 再读，同一个进程里裸 require 会**静默拿到前一天的内容**。
 *   （外审发现的第三处同类隐患，见 fresh_require.js 与 roadmap §四十四。） */
const FR = require("../shared/fresh_require.js");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const CFG = {
  horizons: [5, 10, 20],     // 前瞻交易日
  window: 60,                // 最多回放多少个交易日（受限 daily_bars 的 61 日）
  minSample: 20,             // 样本量低于此值 → 结论标记"样本不足"
  winThreshold: 0.5          // 胜率判定的"有效上涨"门槛（%）：扣掉手续费/滑点的粗口径
};

/* ---------- 统计 ---------- */
function statsOf(arr) {
  const a = arr.filter(x => x != null && isFinite(x));
  if (!a.length) return { n: 0, mean: null, median: null, win: null, std: null };
  const mean = a.reduce((s, x) => s + x, 0) / a.length;
  const s2 = a.slice().sort((x, y) => x - y);
  const median = s2.length % 2 ? s2[(s2.length - 1) / 2] : (s2[s2.length / 2 - 1] + s2[s2.length / 2]) / 2;
  const win = a.filter(x => x > CFG.winThreshold).length / a.length * 100;
  const sd = Math.sqrt(a.reduce((s, x) => s + (x - mean) * (x - mean), 0) / a.length);
  return { n: a.length, mean: mean, median: median, win: win, std: sd };
}
/* 最大不利偏移（MAE）：信号后到第 h 日中，最深一次浮亏% */
function maeOf(closes, i, h) {
  const entry = closes[i];
  if (!(entry > 0)) return null;
  let lo = entry;
  for (let j = i + 1; j <= Math.min(i + h, closes.length - 1); j++) { if (closes[j] < lo) lo = closes[j]; }
  return (lo / entry - 1) * 100;
}
function verdict(st, minSample) {
  if (!st || !st.n) return "无样本";
  if (st.n < minSample) return "样本不足";
  if (st.mean > 0 && st.win >= 55) return "有效";
  if (st.mean > 0) return "偏正但胜率一般";
  return "未见优势";
}

/* ---------- 主回测 ----------
 * ⚠ 数据窗口与**股性升温的口径**（2026-09-25 修）：
 *   本回测只读 daily_bars.js 的 **61 根**日线（v 只有 21 日），而 `heat` 要的是
 *   **30 日与 60 日股性**（各需 31/61 根）—— 即：**在 61 根窗口里根本算不出
 *   point-in-time 的 s30/s60**。原实现因此直接读 `character_data.js` 的**当前快照**，
 *   这正是 `heat` 此前那个 +7.21%/20日、胜率 80% 的来源，而上限就是
 *   "用今天的股性给 40 天前的股价打分"（backtest_core 开头原本只写了一句"严格说不是 point-in-time"）。
 *
 *   所以这里不再假装它是 point-in-time，而是**显式降级并披露**：
 *     · `meta.heatPit` 记录本次用的口径（"snapshot" | "point-in-time"）；
 *     · 用快照时给 `heat` 挂 `fwdBias: true` + note，界面必须显示"此读数不可作为证据"；
 *     · 真正的 point-in-time 复核工具是 `_heat_study.js`（读 daily_bars_long.js 的 640 根，
 *       逐日截面重算 s30/s60 与排名）：1/3/5 日 = −0.59/−1.70/−2.24%（次日开盘 · 池内超额 · 扣费），
 *       见 roadmap §一百〇六·E。
 *     · 若调用方提供 `charAt(code, idx)`（能从长历史算出任一日 s30/s60/w 的回调），
 *       本脚本就**逐日**重建 features 与排名，`heat` 自动变成真 point-in-time。
 * 入参：{ bars, meta, stocks, char, grades, charAt, cfg, log } —— 全部可选，缺省从本地文件读 */
function run(ctx) {
  const c = ctx || {};
  const baseCfg = Object.assign({}, CFG, c.cfg || {});
  /* 回测口径：qMom 去掉资金流维度（历史没有逐日主力净流入），graded note 会在报告与页面标注 */
  const cfg = Object.assign({}, baseCfg, { qMom: Object.assign({}, baseCfg.qMom, { skipFlow: true }) });
  const log = c.log || function () { };
  const bars = c.bars || FR.freshRequire(path.join(DATA, "daily_bars.js")).DAILY_BARS;
  const meta = c.meta || FR.freshRequire(path.join(DATA, "daily_bars.js")).BARS_META;
  const char = c.char || FR.freshRequire(path.join(DATA, "character_data.js"));
  const stocks = c.stocks || loadStocks();
  const grades = c.grades || loadGrades();
  const ranks = Signals.heatRanks(char, stocks);
  /* 逐日重建（可选）：走 charAt 时，char/ranks 都按"回放日"现算 ⇒ heat 变 point-in-time */
  const PIT = typeof c.charAt === "function";

  /* 交易日序列：以成交量最长的标的为准（v 只有 21 日，收盘有 61 日 → 用收盘日期数）
   * 注意：daily_bars 只存数值不存日期，这里用"最新日 = meta.last，往前逐日回推"的索引口径 */
  const n = Number(meta && meta.n) || 61;
  const usable = Math.max(1, Math.min(cfg.window, n - Math.max.apply(null, cfg.horizons) - 1));
  const lastIdx = n - 1;
  log("[backtest] 标的 " + stocks.length + " 只 | 收盘序列 " + n + " 日 | 可回放 " + usable + " 个交易日 | 前瞻 " + cfg.horizons.join("/") + " 日");

  /* 第 i 日的日期：daily_bars 只存数值不存日期 → 从 meta.last 往前推（用自然日近似交易日，
   * 只要"最新日"对得上，signals_core 就能正确判断 bars 是否已含当日） */
  const lastDateMs = (() => {
    const s = (meta && meta.last) ? String(meta.last).slice(0, 10) : "";
    const t = Date.parse(s + "T00:00:00Z");
    return isNaN(t) ? Date.now() : t;
  })();
  const dateOf = function (idx) {
    if (idx === lastIdx && meta && meta.last) return String(meta.last).slice(0, 10);
    const back = (lastIdx - idx) * 86400000;
    return new Date(lastDateMs - back).toISOString().slice(0, 10);
  };

  /* ── 逐日 point-in-time 股性 / 排名（只在调用方给了 charAt 时启用）───────────────
   * 为什么要它：`heat` 的两项输入（30/60 日股性、以及它们在**当日截面**里的排名）
   * 若取自当前快照，回放就等于"用今天的股性给历史日打分"，那是本项目反复禁止的前视。
   * 这里对每个回放日现算一次，把 `char` 与 `ranks` 都换成"只用到该日及之前 K 线"的版本；
   * 排名仍按**当日有值的标的**做（缺数据的不能把分位拉偏），与 signals_core.heatRanks 同一口径。 */
  const pit = PIT ? (function () {
    const cacheChar = {}, cacheRank = {};
    return {
      charAt: function (idx) {
        if (cacheChar[idx]) return cacheChar[idx];
        const out = {};
        for (let s = 0; s < stocks.length; s++) {
          const code = stocks[s].code;
          const v = c.charAt(code, idx);            // 调用方保证：缺数据 → null
          if (v) out[code] = v;
        }
        cacheChar[idx] = out;
        return out;
      },
      ranksAt: function (idx) {
        if (cacheRank[idx]) return cacheRank[idx];
        const cc = this.charAt(idx);
        cacheRank[idx] = Signals.heatRanks(cc, stocks);
        return cacheRank[idx];
      }
    };
  })() : null;

  const sigAcc = {};      // key → horizon → [ret]
  const sigMae = {};
  const baseAcc = {};     // horizon → [ret]（全部股票-日）
  const firings = {};     // key → n
  Signals.ORDER.forEach(k => { sigAcc[k] = {}; sigMae[k] = {}; firings[k] = 0; cfg.horizons.forEach(h => { sigAcc[k][h] = []; sigMae[k][h] = []; }); });
  cfg.horizons.forEach(h => { baseAcc[h] = []; });

  /* 逐日回放：i 从 lastIdx-usable 到 lastIdx（需要 i+h 存在才能算收益） */
  for (let i = lastIdx - usable + 1; i <= lastIdx; i++) {
    for (let s = 0; s < stocks.length; s++) {
      const code = stocks[s].code;
      const b = bars[code];
      if (!b || !Array.isArray(b.c) || b.c.length <= i + 1) continue;
      /* 基线：所有股票-日的同期收益 */
      cfg.horizons.forEach(h => {
        if (i + h < b.c.length && b.c[i] > 0) baseAcc[h].push((b.c[i + h] / b.c[i] - 1) * 100);
      });
      const sigs = Signals.evalForDay({
        bars: bars,
        char: PIT ? pit.charAt(i) : char,
        grades: grades,
        ranks: PIT ? pit.ranksAt(i) : ranks, cfg: cfg,
        metaAt: function () { return { last: meta && meta.last }; },
        /* asOfAt：给出"第 i 日"的日期。等于 bars 最新日时 signals_core 会把当日量从均量里剔除，
         * 避免"当日放量"用含当日的均量比较而失真 */
        asOfAt: function (c, idx) { return dateOf(idx); },
        histUntil: function () { return []; }             // 历史资金流不足 → flowIn/flowOut 天然不出
      }, code, i);
      if (!sigs.length) continue;
      sigs.forEach(sg => {
        if (!sg || !sigAcc[sg.key]) return;
        if (!firings[sg.key]) firings[sg.key] = 0;
        firings[sg.key]++;
        cfg.horizons.forEach(h => {
          if (i + h >= b.c.length || !(b.c[i] > 0)) return;
          sigAcc[sg.key][h].push((b.c[i + h] / b.c[i] - 1) * 100);
          sigMae[sg.key][h].push(maeOf(b.c, i, h));
        });
      });
    }
    if ((lastIdx - i) % 10 === 0) log("  进度：第 " + (lastIdx - i) + " 天前");
  }

  const baseline = {};
  cfg.horizons.forEach(h => { baseline[h] = statsOf(baseAcc[h]); });
  const out = { meta: { gen: TZ.isoLocal(), bars: { n: n, last: meta && meta.last }, window: usable, horizons: cfg.horizons, minSample: cfg.minSample, winThreshold: cfg.winThreshold, stocks: stocks.length, baseline: baseline, heatPit: PIT ? "point-in-time" : "snapshot" }, signals: {} };
  Signals.ORDER.forEach(k => {
    const t = Signals.TYPES[k];
    const row = { key: k, label: t.label, level: t.level, tip: t.tip, firings: firings[k], horizons: {}, backtestable: firings[k] > 0 || (k !== "flowIn" && k !== "flowOut") };
    cfg.horizons.forEach(h => {
      const st = statsOf(sigAcc[k][h]);
      const bs = baseline[h];
      const mae = statsOf(sigMae[k][h]);
      row.horizons[h] = {
        n: st.n, mean: st.mean, median: st.median, win: st.win, std: st.std,
        excess: (st.mean != null && bs.mean != null) ? st.mean - bs.mean : null,
        mae: mae.mean, verdict: verdict(st, cfg.minSample)
      };
    });
    out.signals[k] = row;
  });
  if (Signals.ORDER.indexOf("flowIn") >= 0) {
    out.signals.flowIn.note = "需要逐日资金流快照，历史存档不足 → 未参与回测";
    out.signals.flowOut.note = out.signals.flowIn.note;
    out.signals.qMom.note = "回测口径已去掉「主力净流入」维度（历史无逐日资金流），只验证 质量+20日动量";
    /* ★ 股性升温：点破它的前视来源。**不许**让这一格以"有效"出现在界面上而不带这句。 */
    if (out.signals.heat) {
      out.signals.heat.fwdBias = !PIT;
      out.signals.heat.note = PIT
        ? "股性（s30/s60）与排名已按**回放日逐日重建**（point-in-time，只用到该日及之前 K 线）"
        : "⚠ **前视偏差**：股性（s30/s60）与排名取自 character_data 的**当前快照** —— " +
          "等于「用今天的股性给 40 天前的股价打分」。本窗口（61 根日线）**算不出** point-in-time 的 30/60 日股性，" +
          "所以此处的均值/胜率**不能作为证据**；真 point-in-time 复核见 _heat_study.js（长历史 640 根）" +
          "与 roadmap §一百〇六·E：该信号 1/3/5 日次日开盘池内超额 = −0.59% / −1.70% / −2.24%（负）。";
    }
  }
  return out;
}

/* ---------- 数据装载 ---------- */
function loadStocks() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
    ; this.__list = [];
    for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name, seg: s.seg }));
  `, sb);
  const seen = {}, out = [];
  (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; out.push(x); } });
  return out;
}
function loadGrades() {
  const fin = FR.freshRequire(path.join(DATA, "fin_data.js"));
  const h1 = FR.freshRequire(path.join(DATA, "h1_data.js"));
  const Q = require(path.join(__dirname, "quality.js"));   /* quality.js 是人工维护的评分代码，不是收盘链产物 */
  const g = {};
  Object.keys(fin).forEach(c => {
    const f = Object.assign({}, fin[c]);
    if (h1[c]) { f.h1 = h1[c].h1; f.h1yoy = h1[c].h1yoy; }
    g[c] = Q.grade(f).grade;
  });
  return g;
}

/* ---------- 看板数据包（backtest_data.js，按需加载，只存聚合结果 ~5KB） ---------- */
function buildText(result) {
  const r = result || run({});
  const round = (v, d) => (v == null ? null : Math.round(v * Math.pow(10, d || 2)) / Math.pow(10, d || 2));
  const sig = {};
  Object.keys(r.signals).forEach(k => {
    const row = r.signals[k];
    const hs = {};
    Object.keys(row.horizons).forEach(h => {
      const x = row.horizons[h];
      hs[h] = { n: x.n, mean: round(x.mean), win: round(x.win, 1), excess: round(x.excess), mae: round(x.mae), verdict: x.verdict };
    });
    sig[k] = { label: row.label, level: row.level, firings: row.firings, note: row.note || "", fwdBias: row.fwdBias === true, horizons: hs };
  });
  const base = {};
  Object.keys(r.meta.baseline).forEach(h => {
    const b = r.meta.baseline[h];
    base[h] = { n: b.n, mean: round(b.mean), win: round(b.win, 1) };
  });
  return "/* backtest_data.js — 信号回测汇总（由 backtest_core.js --export 于 " + r.meta.gen + " 生成）\n" +
    " * 回放窗口：" + r.meta.window + " 个交易日 | 前瞻：" + r.meta.horizons.join("/") + " 日 | 样本门槛：" + r.meta.minSample + "\n" +
    " * 局限：① heat 的股性口径见 heatPit/fwdBias（snapshot = 前视）② 质量用当前评级 ③ 股票池含幸存者偏差 ④ 未计交易成本 ⑤ 资金流类信号未参与\n" +
    " * 字段：n 样本数 / mean 平均收益% / win 胜率% / excess 相对基准超额% / mae 平均最大浮亏% / verdict 结论 */\n" +
    "const BACKTEST = " + JSON.stringify({ meta: { gen: r.meta.gen, window: r.meta.window, horizons: r.meta.horizons, minSample: r.meta.minSample, stocks: r.meta.stocks, barsLast: r.meta.bars && r.meta.bars.last, baseline: base, heatPit: r.meta.heatPit || "snapshot" }, signals: sig }) + ";\n" +
    "if (typeof window !== \"undefined\") window.BACKTEST = BACKTEST;\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { BACKTEST: BACKTEST };\n";
}
function exportData(dir, opts) {
  try {
    const r = run(Object.assign({}, opts, { log: function () { } }));
    const p = path.join(dir || DIR, "backtest_data.js");
    fs.writeFileSync(p, buildText(r), "utf8");
    const n = r.signals && r.signals.qMom ? r.signals.qMom.firings : 0;
    return { saved: true, path: p, bytes: fs.statSync(p).size, window: r.meta.window, firings: n };
  } catch (e) { return { saved: false, error: e.message }; }
}

/* ---------- CLI ---------- */
if (require.main === module) {
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**跑回测之前**。 */
  const KNOWN = ["--export", "--horizons", "--json", "--long", "--min", "--promote", "--window", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/core/backtest_core.js [--horizons a,b] [--window N] [--min N] [--long] [--promote] [--export F] [--json]"); if (_g.exit !== null) process.exit(_g.exit);
  const args = process.argv.slice(2);
  const HAS = n => args.indexOf(n) >= 0;
  const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
  const hs = (() => { const i = args.indexOf("--horizons"); return i >= 0 ? String(args[i + 1]).split(",").map(x => parseInt(x, 10)).filter(x => x > 0) : CFG.horizons; })();
  const cfg = { horizons: hs, window: gi("--window", CFG.window), minSample: gi("--min", CFG.minSample) };
  /* `--long`：改用长历史（daily_bars_long.js）并把**股性做成 point-in-time**。
   * 这是让 `heat` 那一格从"当前快照"变成真回放的唯一办法（61 根日线算不出 30/60 日股性）。
   * 取不到长历史就**如实降级**并打印一行，不假装做到了。 */
  const LONG = HAS("--long");
  const longCtx = (function () {
    if (!LONG) return null;
    try {
      /* 工程化 P8：core 内**不**反向 require picks_core（那与 `picks_core → backtest_core` 成环）。
       * `--long` 需要 picks_core 的长历史 ctx 与 charAt ⇒ 用环境变量**显式注入**（与 cross_core 的抓取器同一约定）：
       *   BACKTEST_PICKS=src/core/picks_core.js node src/core/backtest_core.js --long
       * 日常链路（收盘链 / picks_core --promote）不经过这里，无需任何设置。 */
      const PC = process.env.BACKTEST_PICKS ? require(path.resolve(process.env.BACKTEST_PICKS)) : null;
      if (!PC) return { error: "使用 --long 需要注入 picks_core：BACKTEST_PICKS=src/core/picks_core.js node src/core/backtest_core.js --long" };
      const pctx = PC.buildCtx(DATA, {});
      if (pctx.error) return { error: pctx.error };
      /* 长历史与短历史的"最新日"必须一致，否则逐日重建的索引会错位 —— 宁可不用 */
      const shortLast = String((FR.freshRequire(path.join(DATA, "daily_bars.js")).BARS_META || {}).last || "").slice(0, 10);
      const longLast = String((pctx.meta || {}).last || "").slice(0, 10);
      if (shortLast !== longLast) return { error: "长历史末日 " + longLast + " ≠ 短历史末日 " + shortLast + "（不同步）" };
      /* 直接用长历史的 bars 跑回测（前 61 根与短历史逐字相同，OHLC 更全）：
       * 这样 charAt 与信号引擎看到的是**同一条序列**，不会出现"回测走短序列、算股性走长序列"的索引错位。
       *
       * ★ `charAt(bars, code, idx, win)` 一次只算**一个窗口**，返回 {s, sigma, amp, big, lu, days, win}；
       *   而 signals_core 的 heatRanks/heat 要的是 `s30` / `s60` / `w` 三个键（character_data 的形状）。
       *   第一版直接把它当 features 传进去 → heatRanks.total = 0、升温一次也不触发（静默 0 样本）。
       *   所以这里必须**拼出快照形状**：s30 = 30 日 s、s60 = 60 日 s、w = 30 日内大涨(≥7%)天数。 */
      const mk = function (code, idx) {
        const a = PC.charAt(pctx.bars, code, idx, 30);
        if (!a) return null;
        const b = PC.charAt(pctx.bars, code, idx, 60);
        if (!b) return null;
        return { s: a.s, s30: a.s, s60: b.s, w: a.big,
          sigma: a.sigma, amp: a.amp, big: a.big, lu: a.lu, days: a.days,
          s60sigma: b.sigma, s60amp: b.amp, s60big: b.big, s60lu: b.lu };
      };
      return { ctx: pctx, bars: pctx.bars, meta: pctx.meta, charAt: mk };
    } catch (e) { return { error: e.message }; }
  })();
  try {
    const t0 = Date.now();
    const r = run({
      cfg: cfg, log: msg => console.log(msg),
      /* --long：bars/meta 也换成同一份长历史，charAt 从它逐日重建股性 */
      bars: longCtx && !longCtx.error ? longCtx.bars : undefined,
      meta: longCtx && !longCtx.error ? longCtx.meta : undefined,
      charAt: longCtx && !longCtx.error ? longCtx.charAt : undefined
    });
    if (LONG) {
      console.log(longCtx && !longCtx.error
        ? "[backtest] --long：bars 与股性都取长历史（" + longCtx.ctx.n + " 根）⇒ heat 已是 point-in-time"
        : "[backtest] --long 不可用（" + ((longCtx && longCtx.error) || "未知") + "）→ 退回快照口径，heat 仍带前视，已如实标注");
    }
    if (HAS("--json")) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
    const fmt = (v, d) => (v == null ? "—" : v.toFixed(d == null ? 2 : d));
    console.log("\n===== 信号回测（窗口 " + r.meta.window + " 日 / 前瞻 " + r.meta.horizons.join("·") + " 日 / 标的 " + r.meta.stocks + " 只）=====");
    console.log("基线（全部股票-日）：" + r.meta.horizons.map(h => h + "日 " + fmt(r.meta.baseline[h].mean) + "%（胜率 " + fmt(r.meta.baseline[h].win, 1) + "%，n=" + r.meta.baseline[h].n + "）").join("　｜　"));
    console.log("");
    const head = "信号".padEnd(12) + r.meta.horizons.map(h => (h + "日 均值/胜率/超额/样本").padEnd(24)).join("") + "结论";
    console.log(head);
    Signals.ORDER.forEach(k => {
      const row = r.signals[k];
      if (!row) return;
      let line = (row.label + (row.note ? "*" : "") + (row.fwdBias ? "⚠前视" : "")).padEnd(12);
      r.meta.horizons.forEach(h => {
        const x = row.horizons[h] || {};
        line += (fmt(x.mean) + "% / " + fmt(x.win, 0) + "% / " + (x.excess == null ? "—" : (x.excess > 0 ? "+" : "") + fmt(x.excess)) + "% / " + x.n).padEnd(24);
      });
      const first = row.horizons[r.meta.horizons[0]] || {};
      console.log(line + (first.verdict || ""));
      if (row.fwdBias) console.log("            └ " + row.note);
    });
    console.log("\n* 需要逐日资金流快照，历史存档不足，未参与回测");
    console.log("判定阈值：样本 ≥" + r.meta.minSample + " 且 平均收益>0 且 胜率≥55% → 有效；胜率按 >" + r.meta.winThreshold + "% 计（粗口径，未计交易成本）");
    console.log("局限：① heat 的股性口径 = " + r.meta.heatPit +
      (r.meta.heatPit === "snapshot" ? "（⚠ 前视：用今天的股性给历史日打分，不可作证据；加 --long 可做真 point-in-time）" : "（真回放）") +
      " ② 质量仍用当前评级 ③ 股票池含幸存者偏差 ④ 未计成本与滑点");
    if (HAS("--export")) {
      const e = exportData(DIR, { cfg: cfg });
      if (e.saved) console.log("\n→ " + e.path + "（约 " + Math.round(e.bytes / 1024) + " KB，看板「信号体检」按需加载）");
      else console.log("\n→ 导出失败：" + e.error);
    }
    console.log("\n耗时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
  } catch (e) { console.error("[backtest] 异常:", e.message); process.exit(1); }
}

module.exports = { run, statsOf, maeOf, verdict, buildText, exportData, CFG, loadStocks, loadGrades };
