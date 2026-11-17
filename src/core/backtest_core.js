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
 *   ② 前视偏差：质量动量用**当前**质量评级，严格说不是 point-in-time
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
const DK = require("../shared/day_key.js");   /* ★ C5：日历平移唯一实现 */
const fs = require("fs");
const path = require("path");
const Signals = require("./signals_core.js");
/* ★ 2026-11-12：数据装载（长历史优先 + 短历史回退）与股票池/评级装载搬到 `backtest_load.js`
 *   —— 长度棘轮（本文件基线 267 行，加"选源"必然超容差），且"读哪份日线"只该有一个实现。 */
const BL = require("./backtest_load.js");
/* 报表与 CLI 数值参数闸门（`runReport` / `cliArg`）—— 从本文件拆出，长度棘轮 + 口径不许分叉 */
const BR = require("./backtest_report.js");
/* ★ 2026-10-02：`statsOf`/`maeOf`/`verdict` 搬到**零依赖叶子** `backtest_stats.js` ——
 *   8 个 `picks_*.js` 子模块在模块顶层取用它们，留在这里会形成加载期环
 *   （`backtest_core --long` 实测打出 14 条 circular dependency 警告）。这里**只转出、不重写**。 */
const Stats = require("./backtest_stats.js");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const CFG = {
  horizons: [5, 10, 20],     // 前瞻交易日
  window: 60,                // 最多回放多少个交易日（长历史 640 根 ⇒ 真要 60 日；短历史回退时按数据夹住）
  minSample: 20,             // 样本量低于此值 → 结论标记"样本不足"
  winThreshold: 0.5          // 胜率判定的"有效上涨"门槛（%）：扣掉手续费/滑点的粗口径
};

/* ---------- 统计（唯一实现在 `backtest_stats.js`，这里只做同名别名） ----------
 * ⚠ 别再往本文件里搬回来：8 个 `picks_*.js` 子模块在**模块顶层**取用这三条，
 *   留在这里会让 `backtest_core --long` 出现加载期环（实测 14 条 Node 警告）。 */
const statsOf = Stats.statsOf, maeOf = Stats.maeOf, verdict = Stats.verdict;

/* ---------- 主回测 ----------
 * ⚠ heat（股性升温）已于 2026-10-10 下架（常年空跑 + point-in-time 复核 5 日净超额 −1.41%），
 *   本回测不再有 heat 行，也不再需要 heatPit/fwdBias/charAt/--long 那套 point-in-time 股性重建。
 * 入参：{ bars, meta, stocks, char, grades, cfg, log } —— 全部可选，缺省从本地文件读 */
function run(ctx) {
  const c = ctx || {};
  const baseCfg = Object.assign({}, CFG, c.cfg || {});
  /* 回测口径：qMom 去掉资金流维度（历史没有逐日主力净流入），graded note 会在报告与页面标注 */
  const cfg = Object.assign({}, baseCfg, { qMom: Object.assign({}, baseCfg.qMom, { skipFlow: true }) });
  /* 把本轮门槛同步给统计叶子（`statsOf` 的"胜率"用它判断什么叫"有效上涨"）——
   * 调用方覆盖 `cfg.winThreshold` 时，报表里的阈值行与统计口径必须是同一个数。 */
  Stats.setWinThreshold(cfg.winThreshold);
  const log = c.log || function () { };
  /* 日线来源：调用方注入（测试/诊断）优先；否则走 `backtest_load` 的**长历史优先 + 短历史回退**。
   * ⚠ 回退会写进 `meta.bars.note`，面板必须显示"只用 61 根 ⇒ 窗口 40 日、左侧两类只能触发测不出前瞻"。 */
  const src = c.bars
    ? { bars: c.bars, meta: c.meta || null, source: c.barsSource || "injected", note: "" }
    : BL.loadBars(DATA, c.barsMode || "auto");
  const bars = src.bars, meta = src.meta;
  const char = c.char || BL.freshData("character_data.js");
  const stocks = c.stocks || BL.loadStocks(DATA);
  const grades = c.grades || BL.loadGrades(DATA);

  /* 交易日序列：以收盘序列长度为准（长历史 640 根 / 短历史 61 根）
   * 注意：daily_bars 只存数值不存日期，这里用"最新日 = meta.last，往前逐日回推"的索引口径 */
  const n = Number(meta && meta.n) || 61;
  const maxH = Math.max.apply(null, cfg.horizons);
  /* 可回放日上限 = `n − 最长前瞻 − 1`（原式，保留）：**每一档前瞻都留得出**。
   *   ⚠ 2026-10-02 一度改成"用最短前瞻夹"，实测是退步（5 日那格凭空多 15 天）—— 别改回去。 */
  const usable = Math.max(1, Math.min(cfg.window, n - maxH - 1));
  const lastIdx = n - 1;
  const srcTag = src.source === "long" ? "长历史" : (src.source === "short" ? "短历史" : "注入");
  log("[backtest] 标的 " + stocks.length + " 只 | 收盘序列 " + n + " 日（" + srcTag + "） | 可回放 " + usable + " 个交易日 | 前瞻 " + cfg.horizons.join("/") + " 日");
  if (src.note) log("  ⚠ " + src.note);
  if (usable < Number(cfg.window)) {
    log("  ⚠ 窗口按数据夹到 " + usable + " 日（要的是 " + cfg.window + " 日）：序列只有 " + n +
      " 根，最长前瞻 " + maxH + " 日必须在窗口里留出来 —— 不然最后那些日子算不出前瞻收益，基线会被算歪");
  }

  /* 第 i 日的日期：daily_bars 只存数值不存日期 → 从 meta.last 往前推（用自然日近似交易日，
   * 只要"最新日"对得上，signals_core 就能正确判断 bars 是否已含当日） */
  const lastDateMs = (() => {
    const s = (meta && meta.last) ? String(meta.last).slice(0, 10) : "";
    const t = Date.parse(s + "T00:00:00Z");
    return isNaN(t) ? Date.now() : t;
  })();
  const dateOf = function (idx) {
    if (idx === lastIdx && meta && meta.last) return String(meta.last).slice(0, 10);
    /* ★ C5：日历平移走 day_key.addDays（UTC 锚，与旧写法同语义）；拿不到末根日才回退毫秒算术 */
    const c = DK.compactOf(meta && meta.last);
    const s = c ? DK.addDays(c, -(lastIdx - idx)) : "";
    if (s) return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
    const back = (lastIdx - idx) * 86400000;
    return new Date(lastDateMs - back).toISOString().slice(0, 10);
  };

  const sigAcc = {};      // key → horizon → [ret]
  const sigMae = {};
  const baseAcc = {};     // horizon → [ret]（全部股票-日）
  const firings = {};     // key → n
  Signals.ORDER.forEach(k => { sigAcc[k] = {}; sigMae[k] = {}; firings[k] = 0; cfg.horizons.forEach(h => { sigAcc[k][h] = []; sigMae[k][h] = []; }); });
  cfg.horizons.forEach(h => { baseAcc[h] = []; });

  /* 逐日回放：i 从 lastIdx-usable 到 lastIdx（需要 i+h 存在才能算收益）
   * ★ 2026-10-02 修：**基线与信号必须分日对账** —— 原来基线判 `i+h < b.c.length`、信号判 `i+h >= b.c.length → return`，
   *   是两句不同的判据 ⇒ 短序列票（次新/停牌久）上会出现"基线没样本、信号有样本"，超额就不是同一天的差。
   *   现在两支都只看同一个上界 `i ≤ b.c.length − 1 − h`。
   * ★ 2026-11-12 修：上界原来是 `b.c.length <= i + 1` ⇒ **最后一根回放日永远被跳过**（61 根、i=60 时 61≤61）。
   *   对 h≥1 的样本数没有影响（末根留不出前瞻），但它让 `firings` 少一天，也让"左侧两类在短历史下
   *   连触发都看不到"这件事更难归因。合成判据：61 根、末根由 10 跌到 5 ⇒ 修前 lsPool firings=0，修后=1。 */
  for (let i = lastIdx - usable + 1; i <= lastIdx; i++) {
    for (let s = 0; s < stocks.length; s++) {
      const code = stocks[s].code;
      const b = bars[code];
      if (!b || !Array.isArray(b.c) || b.c.length <= i) continue;
      const pxOk = b.c[i] > 0;
      /* 基线：所有股票-日的同期收益（每一档各自一个上界） */
      cfg.horizons.forEach(h => {
        if (pxOk && i <= b.c.length - 1 - h) baseAcc[h].push((b.c[i + h] / b.c[i] - 1) * 100);
      });
      const sigs = Signals.evalForDay({
        bars: bars,
        char: char,
        grades: grades,
        cfg: cfg,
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
          if (!pxOk || i > b.c.length - 1 - h) return;     /* 与基线**同一句**判据 */
          sigAcc[sg.key][h].push((b.c[i + h] / b.c[i] - 1) * 100);
          sigMae[sg.key][h].push(maeOf(b.c, i, h));
        });
      });
    }
    if ((lastIdx - i) % 10 === 0) log("  进度：第 " + (lastIdx - i) + " 天前");
  }

  const baseline = {};
  cfg.horizons.forEach(h => { baseline[h] = statsOf(baseAcc[h]); });
  /* ★ 2026-11-12：`meta.bars.source` 必须进包 —— 面板要能说清"这是长历史 640 根还是回退的 61 根短历史"，
   *   否则短历史回退时那 4 个「无样本」会被读成"规则不行"。 */
  const out = { meta: { gen: TZ.isoLocal(), bars: { n: n, last: meta && meta.last, source: src.source, note: src.note || "" }, window: usable, horizons: cfg.horizons, minSample: cfg.minSample, winThreshold: cfg.winThreshold, stocks: stocks.length, baseline: baseline }, signals: {} };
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
  }
  return out;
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
      /* ★ 2026-11-12：补 `median`（引擎早就算了、这里原来丢了）—— 面板的"均值被极端值拉走"判断靠它。 */
      hs[h] = { n: x.n, mean: round(x.mean), median: round(x.median), win: round(x.win, 1), excess: round(x.excess), mae: round(x.mae), verdict: x.verdict };
    });
    sig[k] = { label: row.label, level: row.level, firings: row.firings, note: row.note || "", horizons: hs };
  });
  const base = {};
  Object.keys(r.meta.baseline).forEach(h => {
    const b = r.meta.baseline[h];
    base[h] = { n: b.n, mean: round(b.mean), median: round(b.median), win: round(b.win, 1) };
  });
  const bars = r.meta.bars || {};
  return "/* backtest_data.js — 信号回测汇总（由 backtest_core.js --export 于 " + r.meta.gen + " 生成）\n" +
    " * 回放窗口：" + r.meta.window + " 个交易日 | 前瞻：" + r.meta.horizons.join("/") + " 日 | 样本门槛：" + r.meta.minSample + "\n" +
    " * 日线源：" + (bars.source || "?") + " " + (bars.n || "?") + " 根（长历史优先；缺失时回退短历史 61 根）\n" +
    " * 局限：① 质量用当前评级 ② 股票池含幸存者偏差 ③ 未计交易成本 ④ 资金流类信号未参与\n" +
    " * 字段：n 样本数 / mean 平均收益% / median 中位% / win 胜率% / excess 相对基准超额% / mae 平均最大浮亏% / verdict 结论 */\n" +
    "var BACKTEST = " + JSON.stringify({ meta: { gen: r.meta.gen, window: r.meta.window, horizons: r.meta.horizons, minSample: r.meta.minSample, winThreshold: r.meta.winThreshold, stocks: r.meta.stocks, barsLast: bars.last || null, bars: { source: bars.source || null, n: bars.n || null, last: bars.last || null, note: bars.note || "" }, baseline: base }, signals: sig }) + ";\n" +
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
  const CL = require("../shared/cli_flags.js");
  const USAGE = "用法：node src/core/backtest_core.js [--horizons a,b] [--window N] [--min N] [--bars=auto|long|short] [--promote] [--export F] [--json]";
  const KNOWN = ["--export", "--horizons", "--json", "--min", "--promote", "--window", "--bars", "--help", "-h"];
  const _g = CL.apply(process.argv.slice(2), KNOWN, USAGE); if (_g.exit !== null) process.exit(_g.exit);
  const args = process.argv.slice(2);
  const HAS = n => args.indexOf(n) >= 0;
  /* ★ 2026-10-02：数值参数闸门搬到 `backtest_report.js` 的 `cliArg`（同一个模块里还有报表）——
   *   缺陷与判据写在那个函数的注释里：`--min abc` 原来静默变 NaN ⇒ 样本门槛整条失效。 */
  const hs = (() => { const i = args.indexOf("--horizons"); return i >= 0 ? String(args[i + 1]).split(",").map(x => parseInt(x, 10)).filter(x => x > 0) : CFG.horizons; })();
  /* ★ 2026-11-12：`--bars` 是**显式**选源（诊断/部署复现用）；默认 auto = 长历史优先。
   *   给了标志却取不到值、或值不在枚举里，一律退 2 —— 与 `--min abc` 同一族（绝不静默回落默认值）。 */
  const barsMode = (() => {
    const i = args.findIndex(a => a === "--bars" || a.indexOf("--bars=") === 0);
    if (i < 0) return "auto";
    const v = String(CL.value(args, "--bars", "")).toLowerCase();
    if (BL.MODES.indexOf(v) < 0) {
      console.error(USAGE + "\n  ⚠ --bars 需要 long / short / auto，给的是「" + v + "」（绝不静默回落默认值）");
      process.exit(2);
    }
    return v;
  })();
  const cfg = { horizons: hs, window: BR.cliArg(args, "--window", CFG.window, USAGE), minSample: BR.cliArg(args, "--min", CFG.minSample, USAGE) };
  try {
    const t0 = Date.now();
    const r = run({ cfg: cfg, barsMode: barsMode, log: msg => console.log(msg) });
    if (HAS("--json")) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
    /* 表与脚注在 `backtest_report.js`（**唯一实现**：长度棘轮 + 口径不许分叉，见那个文件的抬头） */
    BR.runReport(r, Signals.ORDER, msg => console.log(msg));
    if (HAS("--export")) {
      const e = exportData(DIR, { cfg: cfg, barsMode: barsMode });
      if (e.saved) console.log("\n→ " + e.path + "（约 " + Math.round(e.bytes / 1024) + " KB，看板「信号体检」按需加载）");
      else console.log("\n→ 导出失败：" + e.error);
    }
    console.log("\n耗时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
  } catch (e) { console.error("[backtest] 异常:", e.message); process.exit(1); }
}

module.exports = { run, statsOf, maeOf, verdict, buildText, exportData, CFG, loadStocks: BL.loadStocks, loadGrades: BL.loadGrades, loadBars: BL.loadBars };
