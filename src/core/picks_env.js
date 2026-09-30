/* =============================================================================
 * picks_env.js — **环境层**：大盘量能状态 / 当日宽度方向 / 指数口径交叉核对（P2 第 11 步拆出，240 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `marketRegime`   大盘量能状态（近5日均量/前5日均量 → 缩量/放量/中性）+ 面板区间覆盖与可回测前提
 *   `breadthAt`      当日 A 股宽度（涨/跌家数、中位涨跌、下跌占比）→ 一句话方向判定（**选股之前先看它**）
 *   `sizeBandsOf` / `diffSmallBig`  市值分档与「小盘 − 大盘」读数
 *   `INDEX_NAME` / `indexContextAt`  指数口径与市值风格的交叉核对（冲突时显示「未定」）
 *
 * 为什么合成一族：它们回答的是**同一个问题** —— 「今天该不该出手」（量能/宽度/风格），
 * 而不是「买谁」。这一层错了，后面所有"超额"都会把"跌得少"讲成"选股有效"（roadmap §一百六十三·A 的实测）。
 * `--group=…` 量出「② = 2」：`buildCtx`（引擎）与 `round2`（取整）—— 后者本轮已并进 `picks_stats.js`，
 * 所以真正要注入的是 `buildCtx` 与三个**宿主别名**（`breadthVerdict`/`styleVerdict`/`limitOf`）。
 *
 * ★ 依赖注入（5 项）：`CFG` · `buildCtx`（本模块要自己建 ctx 兜底）· `breadthVerdict`/`styleVerdict`
 *   （来自 picks_regime，宿主已持有同名别名）· `limitOf`（来自 picks_admit，同上）。
 *   ③b 里 `round`/`round1`/`round2`（picks_stats）由本模块自己 require。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const Stats = require("./picks_stats.js"), Signals = require("./signals_core.js");   /* Signals：只借 ★ N319 的 `snapHasNewQuote` */
const round = Stats.round, round1 = Stats.round1, round2 = Stats.round2;
/* `DIR` = **数据/台账目录**（`data_root.js` 的 DATA，可被 DSH_DATA_DIR 重定向）—— `marketRegime` 要读
 * `data/history/*.json` 的成交额存档；写成仓库根就会静默读不到（P4 之前的真实事故）。 */
const DIR = require("../../data_root.js").DATA;

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null, buildCtx = null, breadthVerdict = null, styleVerdict = null, limitOf = null;
const REQUIRED = ["CFG", "buildCtx", "breadthVerdict", "styleVerdict", "limitOf"];
const depValue = { CFG: () => CFG, buildCtx: () => buildCtx, breadthVerdict: () => breadthVerdict,
  styleVerdict: () => styleVerdict, limitOf: () => limitOf };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  if (deps.buildCtx) buildCtx = deps.buildCtx;
  if (deps.breadthVerdict) breadthVerdict = deps.breadthVerdict;
  if (deps.styleVerdict) styleVerdict = deps.styleVerdict;
  if (deps.limitOf) limitOf = deps.limitOf;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_env.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}

function marketRegime(dir, ctx, opts) {
  const o = opts || {};
  const c = ctx || buildCtx(dir, {});
  if (c.error) return { error: c.error };
  const bars = c.bars, n = c.n, codes = Object.keys(bars);
  /* ① 成交额（元）：history/ 存档逐日累积，这是唯一能长期变长的来源 */
  const amount = [];
  try {
    const hd = path.join(dir || DIR, "history");
    fs.readdirSync(hd).filter(f => /^\d{8}\.json$/.test(f)).sort().forEach(f => {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(hd, f), "utf8"));
        const st = j.stocks || {};
        let s = 0, cnt = 0;
        Object.keys(st).forEach(k => { const a = st[k].amount; if (a > 0) { s += a; cnt++; } });
        if (cnt) amount.push({ date: f.slice(0, 8), sum: s, n: cnt });
      } catch (e) { }
    });
  } catch (e) { }
  /* ② 成交量：daily_bars.v 只有最近 vn 日 */
  const vlen = bars[codes[0]] && Array.isArray(bars[codes[0]].v) ? bars[codes[0]].v.length : 0;
  const vol = [];
  if (vlen) {
    const start = n - vlen;
    for (let d = start; d <= n - 1; d++) {
      let s = 0;
      codes.forEach(cc => { const b = bars[cc]; const x = b.v ? b.v[d - start] : null; if (x > 0) s += x; });
      vol.push({ dayIdx: d, sum: s });
    }
  }
  const v = vol.map(x => x.sum);
  const ma5 = v.length >= 5 ? v.slice(-5).reduce((a, b) => a + b, 0) / 5 : null;
  /* 「缩量行情」是**趋势**判断，不是"今天比 5 日均量低" —— 后者会把趋势性缩量显示成"中性"。
   * 所以主判据用 ma5 / 前 5 日均量（last5 vs prev5），当日比值只作细节展示。 */
  const prev5 = v.length >= 10 ? v.slice(-10, -5).reduce((a, b) => a + b, 0) / 5 : null;
  const last = v.length ? v[v.length - 1] : null;
  const ratio = (ma5 && last) ? last / ma5 : null;                                  // 当日 / 近 5 日均量
  const trendRatio = (ma5 && prev5) ? ma5 / prev5 : null;                           // 近 5 日均量 / 前 5 日均量
  const state = trendRatio == null ? "未知"
    : (trendRatio <= 0.90 ? "缩量" : (trendRatio >= 1.10 ? "放量" : "中性"));
  /* 逐日量能状态：用于**实算**面板区间跨越了几种状态（E4 的前置条件）。
   * 曾经 marketStates 写死为 1 → E4 分支永远不可能触发。 */
  const stateOf = i => {
    if (i < 9) return null;
    let m = 0, p = 0;
    for (let k = i; k > i - 5; k--) m += v[k];
    for (let k = i - 5; k > i - 10; k--) p += v[k];
    m /= 5; p /= 5;
    if (!(p > 0)) return null;
    const r = m / p;
    return r <= 0.90 ? "缩量" : (r >= 1.10 ? "放量" : "中性");
  };
  /* 面板区间（dayIdx）—— 只有落在量能覆盖内的日子才算数 */
  const lo = o.start != null ? o.start : (vol.length ? vol[0].dayIdx : 0);
  const hi = o.end != null ? o.end : (vol.length ? vol[vol.length - 1].dayIdx : -1);
  const inPanel = {};
  vol.forEach((x, i) => {
    if (x.dayIdx < lo || x.dayIdx > hi) return;
    const s = stateOf(i);
    if (s) inPanel[s] = (inPanel[s] || 0) + 1;
  });
  const panelStates = Object.keys(inPanel).length;
  const need = (o.horizon || 20) + 20;
  const overlapDays = vol.filter(x => x.dayIdx <= hi && x.dayIdx >= lo).length;
  const canBacktest = overlapDays >= ((o.horizon || 20) + 60);
  return {
    state: state, ratio: round1(ratio), trendRatio: round1(trendRatio),
    /* ★ 口径显性化（2026-09-24 外审）：state 与 ratio 测的**不是同一件事**，
     *   把它们并排展示时极易被读成"两个口径在打架"，进而编出一个并不存在的矛盾
     *   （曾据此写过"所以现在不该重仓"——那是错误推理：真正的减仓理由是隔夜 risk-off）。
     *   机器可读地写清各自的定义，报告层就不必再靠印象。 */
    stateBasis: "trend",
    stateFormula: "近5日均量 / 前5日均量（含当日）",
    ratioFormula: "当日量 / 近5日均量",
    ratioMeaning: "**单日读数**，只是 5 日均量里的 1/5 —— 它偏低不等于趋势缩量，两者不一致是结构性的、不是矛盾；" +
      "单日读数噪声大，不要用它单独下结论。",
    lastYi: last == null ? null : round(last / 1e8, 2),
    ma5Yi: ma5 == null ? null : round(ma5 / 1e8, 2),
    prev5Yi: prev5 == null ? null : round(prev5 / 1e8, 2),
    volDays: v.length, volFromDayIdx: vol.length ? vol[0].dayIdx : null,
    /* ★ N318：`volSeries`（整段面板逐日量，≈3.5KB）与 `amountSeries`（近 12 日）**已删** ——
     *   全仓（src / public / test / docs）**零读者**（判据：`grep -rn "volSeries|amountSeries"` 只剩这里两处创建点），
     *   而它们是**可重算**的派生数据（`daily_bars.v` + `history/` 存档都还在）。删它们是为了让数据包回到
     *   `test_picks.js` 的体积预算线下（实测 229,841 B → 约 226 KB，预算 229,376 B）。要恢复只需把这两行加回来。 */
    panelStates: Math.max(1, panelStates), panelStatesDetail: inPanel,
    panelRange: [lo, hi], overlapDays: overlapDays, canBacktest: canBacktest,
    amountDays: amount.length,
    note: "大盘量能来自 daily_bars.v（最近 " + v.length + " 日）与 history/ 存档的 amount（" + amount.length +
      " 日）。状态按「近 5 日均量 / 前 5 日均量」判定（趋势），当日/5 日均量只作细节。" +
      (canBacktest
        ? "量能序列已覆盖面板区间 " + overlapDays + " 天（跨越 " + Math.max(1, panelStates) + " 种状态）→ **量能条件化回测的数据前提已满足**。"
        : "量能条件化选股需要「序列 ≥ 前瞻期 + 60 天」，当前覆盖面板 " + overlapDays +
          " 天 → 还差 " + Math.max(0, (o.horizon || 20) + 60 - overlapDays) + " 天，此处只如实显示状态，不给结论。")
  };
}
/* ============================================================================
 * 方向层：当日 A 股宽度（涨/跌家数、中位涨跌、下跌占比）+ 一句话方向判定
 *
 * 为什么必须有这一层（2026-09-24 外审）：选股是**第二层**问题。2026-09-24 是普跌日
 * （池内 765/929 下跌、中位 −1.30%、创业板 −1.84%），当天给出的一切"超额 +0.2%"名单，
 * 对应的真实收益都是**绝对亏 1%**。把"跌得少"当"选股有效"呈现，是用相对量掩盖绝对决策。
 * 所以报告必须先出方向层（决定仓位），再出选择层（决定买谁）。
 *
 * 口径：池内「收盘 vs 前收」，与回放同源；有快照时（dayIdx = n−1 且 live）优先用快照涨跌幅。
 * **只用池子自身**，不依赖指数数据（指数在 index_bars.js 缺失时不可用）。
 * ==========================================================================*/
function breadthAt(ctx, dayIdx, opts) {
  const o = opts || {};
  const live = o.live === true;
  const snap = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks : null;
  /* ★ 快照只在**与日线末根同一天**时才用。快照是"最近一次抓取"，而日线末根可能是更早的一天
   *   （盘中、次日盘前都会这样）。不问日期就用快照，会把"今天盘中"的涨跌贴到"昨天"的记录上 ——
   *   2026-09-24 12:12 实测踩到过：日线 09-23、快照是 09-24 午盘，宽度被算成 −1.30% 却标 date=09-23。
   *   这与 scoreAt 里成交额那处提防的是同一类前视。
   *   ★ 日期的**首选来源是 `snap.date`**（行情自带的更新时间投票定出的"交易归属日"，
   *     2026-09-25 起由 snapshot_core 写入）。退化到 ts 的 UTC 日只是兜底：
   *     ts 是"写入时刻"，凌晨写入时它的 UTC 日恰好还是前一日 = 交易日，纯属巧合；
   *     盘前（北京 08:00 写入 → UTC 已跨日）就会判错，那时只能靠回退日线保底。 */
  const ymd = v => String(v || "").slice(0, 10).replace(/-/g, "");
  const snapDay = ymd((ctx.snap && ctx.snap.date) || (ctx.snap && ctx.snap.ts));
  const barDay = ymd(ctx.meta && ctx.meta.last);
  const snapDateSrc = (ctx.snap && ctx.snap.date) ? (ctx.snap.dateSrc || "snap.date") : "ts(兜底)";
  /* ★ N319：`snapSameDay` **不再只比日期** —— 判据用唯一实现 `Signals.snapHasNewQuote`（AGENTS §5 不许各处自写日期比较）。
   *   日期相同但报价真的变了（新时段首批/尾盘迟到成交）⇒ 把快照 chg 当成"末根那天的截面"就是把新时段标成旧日期 ⇒ 回退日线。 */
  const snapHasNew = !!(snap && ctx.bars) ? Signals.snapHasNewQuote(ctx.bars, snap) : false;
  const snapSameDay = !!(snapDay && barDay && snapDay === barDay && !snapHasNew);
  const useSnap = !!snap && (o.useSnap === true || (live && snapSameDay));
  let up = 0, dn = 0, flat = 0, lu = 0, ld = 0, n = 0;
  const chgs = [];
  /* 市值分层只在 dayIdx = 最新日时才给：历史日的"当日市值"只能用当前快照近似，
   * 那是前视（见 _cap_regime_test.js 的 --flatcap 对照）。 */
  const capOk = (dayIdx === ctx.n - 1);
  const capRows = [];
  ctx.stocks.forEach(st => {
    const code = st.code;
    let chg = null;
    if (useSnap && snap[code] && snap[code].chg != null) chg = snap[code].chg;
    else {
      const b = ctx.bars[code];
      if (!b || !Array.isArray(b.c)) return;
      const a = b.c[dayIdx - 1], z = b.c[dayIdx];
      if (!(a > 0) || !(z > 0)) return;
      chg = (z / a - 1) * 100;
    }
    if (chg == null || !isFinite(chg)) return;
    const lt = limitOf(code);
    n++;
    chgs.push(chg);
    if (chg > 0) up++; else if (chg < 0) dn++; else flat++;
    if (chg >= lt - 0.6) lu++;
    if (chg <= -(lt - 0.6)) ld++;
    /* 市值分层（只在"快照市值对应的正是这一天"时才有意义：dayIdx = 最新日）。
     * 历史日用它等于拿今天的市值给历史日分类 —— 那是前视，宁可不给。 */
    if (capOk) {
      const sr = snap && snap[code];
      const f = sr && sr.fcap != null ? sr.fcap / 1e8 : null;
      if (f > 0) capRows.push({ chg: chg, cap: f, preset: st.preset });
    }
  });
  if (!n) return { n: 0, up: 0, dn: 0, flat: 0, medChg: null, dnShare: null, limitUp: 0, limitDn: 0,
    meanChg: null, level: "unknown", verdict: "宽度不可算（无行情）", note: "",
    src: "none", snapDay: snapDay || null, barDay: barDay || null, snapSameDay: snapSameDay, snapNewQuote: snapHasNew };
  chgs.sort((a, b) => a - b);
  const med = chgs.length % 2 ? chgs[(chgs.length - 1) / 2] : (chgs[chgs.length / 2 - 1] + chgs[chgs.length / 2]) / 2;
  const mean = chgs.reduce((a, b) => a + b, 0) / chgs.length;
  const dnShare = dn / n;
  /* 市值分层 + 与指数口径的交叉核对（两者都不可算时如实为 null，由 styleVerdict 判"不下结论"） */
  const capBands = (capOk && capRows.length) ? sizeBandsOf(capRows) : null;
  const _ix = indexContextAt(ctx, dayIdx);
  const styleCheck = styleVerdict(
    capBands ? diffSmallBig(capBands) : null,
    (_ix && _ix.available && _ix.small != null && _ix.large != null) ? round2(_ix.small - _ix.large) : null,
    "池内等权（剔行业结构前）", "指数（中证1000−沪深300）");
  return Object.assign({
    n: n, up: up, dn: dn, flat: flat, medChg: round2(med), meanChg: round2(mean),
    dnShare: round2(dnShare * 100), limitUp: lu, limitDn: ld,
    /* 口径透明：用的哪一份数据、两边日期是否一致。不一致时一律回退日线。 */
    src: useSnap ? "snapshot" : "bars", snapDay: snapDay || null, barDay: barDay || null,
    snapSameDay: snapSameDay, snapNewQuote: snapHasNew, snapDateSrc: snapDateSrc,
    /* ★ 指数口径（方向层的第二只眼睛）。池内宽度只看池子，而池子是**自选产业链名单**
     *   （大盘股扎堆光模块/AI）—— 2026-09-24 实测"池内小盘抗跌 +0.36pp"与
     *   "中证1000 比沪深300 多跌"方向相反。只给一个口径就会得出片面结论。 */
    indices: indexContextAt(ctx, dayIdx),
    /* ★ 市值风格分层 + **两个口径的交叉核对**（错误 E5 的固化）：
     *   池内等权按流通市值分档 vs 指数（中证1000 − 沪深300）。
     *   两个独立口径方向相反时，`styleCheck.verdict` 会直接写「未定」——
     *   禁止再挑对自己有利的那个说"支持"。 */
    capBands: capBands,
    styleCheck: styleCheck,
    /* ★ 报告纪律：这一层存在的意义就是**排在名单之前**。 */
    note: "方向层 —— 先看这行再谈选谁：名单的「超额」只说明跌得比平均少，不等于赚钱。"
  }, breadthVerdict(dnShare));
}
/* 池内市值分层（小/中/大盘的等权涨跌）+ 与指数口径的交叉核对 */
function sizeBandsOf(capRows, bands) {
  const b = bands || CFG.FILTER.sizeBandsYi;
  const out = { 小盘: [], 中盘: [], 大盘: [] };
  capRows.forEach(r => { out[r.cap >= b[0] ? "大盘" : r.cap >= b[1] ? "中盘" : "小盘"].push(r.chg); });
  const res = {};
  Object.keys(out).forEach(k => {
    const a = out[k];
    res[k] = a.length ? round2(a.reduce((x, y) => x + y, 0) / a.length) : null;
  });
  res.n = { 小盘: out.小盘.length, 中盘: out.中盘.length, 大盘: out.大盘.length };
  return res;
}
function diffSmallBig(cb) { return (cb && cb["小盘"] != null && cb["大盘"] != null) ? round2(cb["小盘"] - cb["大盘"]) : null; }
/* 指数口径（方向层的第二只眼睛）。两个口径都要，理由见 breadthAt 的注释。
 * 指数数据来自 index_bars.js（服务端专用）；未加载/未对齐时**如实标不可用**，不用池子硬凑。 */
const INDEX_NAME = { sh000001: "上证指数", sh000300: "沪深300", sh000852: "中证1000",
  sh000905: "中证500", sz399001: "深证成指", sz399006: "创业板指" };
function indexContextAt(ctx, dayIdx) {
  if (!ctx || !ctx.index) return { available: false, reason: "index_bars.js 未加载（服务端专用文件）" };
  if (!ctx.indexAligned) {
    return { available: false, reason: "index_bars 与日线末根不同日（未对齐）→ 不用指数口径，避免错位算",
      indexLast: (ctx.indexMeta && ctx.indexMeta.last) || null, barLast: (ctx.meta && ctx.meta.last) || null };
  }
  const list = [];
  Object.keys(ctx.index).forEach(code => {
    const c1 = ctx.indexCloseAt(code, dayIdx), c0 = ctx.indexCloseAt(code, dayIdx - 1);
    if (!(c1 > 0) || !(c0 > 0)) return;
    const c5 = ctx.indexCloseAt(code, dayIdx - 5), c20 = ctx.indexCloseAt(code, dayIdx - 20);
    let ma20 = null;
    if (dayIdx - 19 >= 0) {
      let s = 0, k = 0;
      for (let i = dayIdx - 19; i <= dayIdx; i++) { const v = ctx.indexCloseAt(code, i); if (v > 0) { s += v; k++; } }
      if (k === 20) ma20 = s / 20;
    }
    list.push({ code: code, name: INDEX_NAME[code] || code, close: round2(c1),
      chg1: round2((c1 / c0 - 1) * 100),
      chg5: c5 > 0 ? round2((c1 / c5 - 1) * 100) : null,
      chg20: c20 > 0 ? round2((c1 / c20 - 1) * 100) : null,
      aboveMa20: ma20 == null ? null : c1 > ma20 });
  });
  if (!list.length) return { available: false, reason: "指数序列在该日取不到收盘价" };
  const dn = list.filter(x => x.chg1 < 0).length;
  return {
    available: true, list: list, n: list.length, dn: dn, up: list.length - dn,
    /* 大盘/小盘指数对比：给 styleVerdict 用的第二个口径 */
    large: (list.find(x => x.code === "sh000300") || {}).chg1,
    small: (list.find(x => x.code === "sh000852") || {}).chg1,
    note: "指数口径（全市值加权，与池内等权是两个独立口径；方向相反时结论应为「未定」）"
  };
}

module.exports = { init, marketRegime, breadthAt, sizeBandsOf, diffSmallBig, INDEX_NAME, indexContextAt };
