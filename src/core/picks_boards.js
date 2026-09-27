/* =============================================================================
 * picks_boards.js — **作战板方案族**：短线板 / 中线板 / 两板对照（P2 第 13 步拆出，340 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `shortPlan`    「只做短线」作战板（成本纪律 + 变体实测对照 + 按既定判据的结论）
 *   `fmtPctAny`    超额百分比措辞（本族与 walkforward 共用，宿主留同名别名）
 *   `REAL_MID_SORT` 中线独立排序的真实路径 A/B 记录（**唯一记录处**，界面与文档都读它）
 *   `midPlan`      中线作战板（结构同短线、证据等级完全不同 —— 板子必须写「证据不足」）
 *   `boardsPlan`   两板对照 + 多尺度路由表（期限 × 状态两个维度）
 *
 * 为什么合成一族：三块板共用**同一套判据与成本口径**（`MC` 门槛表、`profileOf` 的持有期档位、
 * 同一批 auto 面板）—— 拆开就会出现「短线板说转正、中线板照抄短线判据去否它」的分叉（历史真发生过）。
 * `--group=…` 量出「② = 2」：`panelReport`（引擎面板）与 `profileOf`（口径表）；
 * ③ 的 `MC`（picks_ledger）与 ③b 的 `round1`（picks_stats）/`autoRoute`（picks_admit）/
 * `topGradeOf`+`buildLedger`（picks_ledger）由本模块自己 require；`DIR` = 数据根。
 *
 * ★★ **两阶段注入（本模块特有）**：宿主在 EOF 附近把 `panelReport` 与 `shortPlan` 都换成 `memoWrap` 包装版，
 *   而本模块内部的 `boardsPlan → shortPlan`、`shortPlan/midPlan → panelReport` 在拆分前**也走包装版**
 *   （因为那是「重新赋值函数声明」）。所以宿主必须**在 memo 接线之后再 init 一次**，
 *   把 `{panelReport, shortPlan}` 交回来 —— 少这一步就会让方案之间的调用绕过结果级缓存
 *   （第 8 步踩过的同一类坑；`shortPlan` 是顶层 function 声明 ⇒ 模块内可赋值）。
 * ==========================================================================*/
"use strict";
const Stats = require("./picks_stats.js");
const Ledger = require("./picks_ledger.js");
const Admit = require("./picks_admit.js");
const round1 = Stats.round1;
const MC = Ledger.MC, topGradeOf = Ledger.topGradeOf, buildLedger = Ledger.buildLedger;
const autoRoute = Admit.autoRoute;   /* 纯函数（不读注入的 CFG），兄弟模块直接 require */
/* `DIR` = **数据/台账目录**（data_root 的 DATA）：本族要读 walkforward.json 之类的台账。 */
const DIR = require("../../data_root.js").DATA;

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。
 * `panelReport` 与 `shortPlan` 都要**注入两次**（memo 接线前后各一次，见文件头的 ★★）。 */
let CFG = null, panelReport = null, profileOf = null;
const REQUIRED = ["CFG", "panelReport", "profileOf"];
const depValue = { CFG: () => CFG, panelReport: () => panelReport, profileOf: () => profileOf };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  if (deps.panelReport) panelReport = deps.panelReport;
  if (deps.profileOf) profileOf = deps.profileOf;
  if (deps.shortPlan) setShortPlan(deps.shortPlan);   /* ← memo 接线后的包装版（可选，见下） */
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_boards.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init；memo 接线后还要补注 panelReport 与 shortPlan）");
  return module.exports;
}

/* ============================================================================
 * 「只做短线」作战板 —— 把短线这个操作习惯需要的东西压成一屏
 *
 * 用户的诉求是"只做短线"。但把 profile 设成 short **只改了评估口径，没改排序** ——
 * 排序仍是那 50 分的中期记分卡。本函数回答三件事：
 *   ① 短线的成本纪律（持有期 → 成本/天 → 打平所需毛收益）
 *   ② 排序变体的实测对照（v2 / s1 / auto：全样本 + 前后半段留出 + 名单重叠）
 *   ③ 按既定判据的结论 —— **不转正就写不转正**，并给出转正需要什么
 *
 * 判据（与 --variant-diff 打印的完全一致，不在别处另立一套）：
 *   全样本 top10/new 超额 > 0  且  前后半段都 > 0  且  与 v2 名单重叠 < 60%
 * ==========================================================================*/
function shortPlan(ctx, o, A) {
  const oo = o || {};
  const base = A || panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true }));
  if (base.error) return { error: base.error };
  const H = base.panel.mainHorizon;
  const prof = profileOf(oo.profile);
  const B = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "s1" }));
  const C = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "auto" }));
  /* ★ mr1 / mr2（均值回归族）也进对照表 —— 它们是同一族的不同假设，必须同屏可比，
   *   否则"把哪个符号反过来"这个候选会被拆到几份报告里，读不出差别来自哪一项。 */
  const D = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "mr1" }));
  const E = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "mr2" }));
  /* ★ mom14（只留 ①+④）也进对照表：它是"记分卡里 52% 的分在负 IC 上"这个分解结论的**候选修法**，
   *   必须与 v2/s1/auto/mr1/mr2 同屏同判据，否则读不出"到底是哪一步在改善"。 */
  const F = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "mom14" }));
  const overl = (P) => {
    let hit = 0, tot = 0;
    (base.raw || []).forEach((d, i) => {
      const b = (P.raw || [])[i]; if (!b) return;
      const sb = {}; (b.sel || []).forEach(c => { sb[c] = 1; });
      (d.sel || []).forEach(c => { tot++; if (sb[c]) hit++; });
    });
    return tot ? round1(hit / tot * 100) : null;
  };
  const cell = (P, half, g) => {
    const src = half == null ? P.defs.top10 : P.defs.top10.halves[half];
    const m = (src.groups[g] || {})[H] || {};
    return { n: m.n, mean: m.mean, exc: m.exc, net: m.netAt };
  };
  /* ★ 逐变体的「最近一年」：直接用 `panelReport` 已经算好的 `recent` 字段（**不重算、不另立口径**）。
   *   为什么必须给变体也印这一列：**只认全样本会掩盖失效** ——
   *   实测 v2 全样本 3 日 +0.06% vs 最近一年 **−0.47%（净）**，符号相反。 */
  const recentOf = (P) => {
    const r = P && P.recent;
    if (!r || !r.byH) return null;
    const main = r.byH[H] || r.main || null;
    return main ? { days: r.days, from: r.from, to: r.to, mainH: H, main: main, byH: r.byH } : null;
  };
  const rows = [["v2", CFG.VARIANTS.v2.label, base, null],
    ["s1", CFG.VARIANTS.s1.label, B, B.error ? null : overl(B)],
    ["auto", CFG.VARIANTS.auto.label, C, C.error ? null : overl(C)],
    ["mr1", CFG.VARIANTS.mr1.label, D, D.error ? null : overl(D)],
    ["mr2", CFG.VARIANTS.mr2.label, E, E.error ? null : overl(E)],
    ["mom14", CFG.VARIANTS.mom14.label, F, F.error ? null : overl(F)]]
    .filter(x => !x[2].error)
    .map(x => {
      const full = cell(x[2], null, "new"), h1 = cell(x[2], 0, "new"), h2 = cell(x[2], 1, "new");
      const hold = cell(x[2], null, "hold");
      const passed = full.exc > 0 && h1.exc > 0 && h2.exc > 0 && (x[3] == null || x[3] < 60);
      return { key: x[0], label: x[1], mix: x[2].panel.variantMix, overlap: x[3],
        full: full, half1: h1, half2: h2, hold: hold,
        gate: { absPositive: full.exc > 0, bothHalves: (h1.exc > 0 && h2.exc > 0),
          newRule: (x[3] == null || x[3] < 60) },
        passed: passed };
    });
  /* 各状态实测（v2 / s1 / auto，top10/new）—— 回答"这条规则是不是只在一种状态里好" */
  const states = {};
  [["v2", base], ["s1", B], ["auto", C], ["mr1", D], ["mr2", E], ["mom14", F]].forEach(x => {
    if (x[1].error) return;
    states[x[0]] = {};
    Object.keys(x[1].byRegime || {}).forEach(st => {
      const m = ((x[1].byRegime[st] || {})["new"] || {})[H];
      if (m) states[x[0]][st] = { exc: m.exc, net: m.netAt, n: m.n, days: ((x[1].byRegimeDays || {})[st] || 0) };
    });
  });
  const stNow = ctx.volStateAt ? ctx.volStateAt(ctx.n - 1) : null;
  const best = rows.slice().sort((a, b) => (b.full.exc || -99) - (a.full.exc || -99))[0];
  return {
    mainH: H, profile: prof.key, profileLabel: prof.label,
    hold: { maxDays: prof.hold.maxDays, stopPct: prof.hold.stopPct, takePct: prof.hold.takePct, maExit: prof.hold.maExit },
    /* 「短线到底持多久」——三个不同的东西必须分开说，否则会被混成一个数：
     * ① 评估前瞻期限（量收益用的）② 退出规则上限 ③ **实测**平均/中位持有天数 */
    exit: (function () {
      const d = base.panel.exitDist || {}, sel = d.selected || {}, ctl = d.control || {};
      const ex = (base.defs.top10.groups["new"] || {}).exit || {};
      return {
        horizons: base.panel.horizons, mainH: H,
        maxDays: prof.hold.maxDays, maExit: prof.hold.maExit,
        stopPct: prof.hold.stopPct, takePct: prof.hold.takePct,
        mean: sel.mean, median: sel.median, n: sel.n, dist: sel.pct,
        controlMean: ctl.mean, controlMedian: ctl.median,
        costPerDay: ex.requiredGrossPerDay, netPerDay: ex.netPerDay,
        reasons: ex.why || {}, reasonN: ex.n || 0, reasonGroup: "新进组（连榜 1 天）",
        note: d.note || "持有天数由退出规则模拟得出，从次日起判定（T+1）"
      };
    })(),
    roundTripCostPct: round1(CFG.roundTripCostPct),
    /* 成本纪律：打平所需毛超额/天 = 往返成本 ÷ 平均持有天数（实测值见 exit.days） */
    costLaw: {
      note: "短线的对手是换手成本，不是市场：成本/天 = 往返成本 ÷ 平均持有天数。持有期越短，它涨得越快。",
      perHold: [1, 2, 3, 5].map(d => ({ days: d, costPerDay: round1(CFG.roundTripCostPct / d) }))
    },
    days: base.panel.days, indepWindows: base.panel.indepWindows, universe: base.panel.universe,
    /* ★ 最近一年（240 面板日）的实测 —— **只看全样本会掩盖"最近一年是不是已经失效"**。
     *   口径与全样本那一列**逐字一致**（panelReport 的 recent 字段：top10 新进组 · 池内超额 · 扣费）。
     *   实测：全样本 3 日 **+0.06%** vs 最近一年 **−0.47%（净）**，符号相反。
     *   原因见 `_factor_recent.js`：②趋势/②站上MA20/③量比 在最近一年**全部显著反向**
     *   （IC 约 −0.03、日 t −2.1~−2.9），而这三项占 50 分里的 40 分。
     *   ⚠ 不许据此翻符号（同段数据二次假设）；这一列的唯一作用是别让全样本给假信心。 */
    recent: base.recent || null,
    recentByVariant: (function () {
      const m = {};
      m.v2 = recentOf(base);
      [["s1", B], ["auto", C], ["mr1", D], ["mr2", E], ["mom14", F]].forEach(x => {
        if (!x[1] || x[1].error) return;
        m[x[0]] = recentOf(x[1]);
      });
      return m;
    })(),
    rows: rows, states: states, stateNow: stNow,
    /* 建议：状态 → 该用哪条（数据来自 states，不是偏好） */
    advice: (function () {
      if (!stNow) return { state: null, rule: "v2", why: "量能序列不足 → 回退现行 v2（宁可不用）" };
      const pick = (typeof autoRoute === "function") ? autoRoute(stNow) : "v2";
      const s = (states["auto"] || {})[stNow] || {};
      return { state: stNow, rule: pick,
        why: "按状态实测（top10/new·" + H + "日）：v2 " + fmtPctAny((states["v2"] || {})[stNow]) +
          " / s1 " + fmtPctAny((states["s1"] || {})[stNow]) +
          " → 该状态用 " + pick + "（auto 在本状态 " + fmtPctAny(s) + "）" };
    })(),
    verdict: (function () {
      const auto = rows.filter(r => r.key === "auto")[0];
      const s1 = rows.filter(r => r.key === "s1")[0];
      if (!auto) return { pass: false, text: "auto 不可用" };
      const missing = [];
      if (!auto.gate.absPositive) missing.push("全样本超额 ≤ 0");
      if (!auto.gate.bothHalves) missing.push("前半段超额 ≤ 0（" + fmtPctAny(auto.half1) + "）");
      return { pass: auto.passed, best: best ? best.key : null,
        text: auto.passed
          ? "auto 过全部三条判据 → 可转正为默认"
          : "auto **不转正**（未过：" + missing.join("；") + "）。它是本项目迄今唯一过 G6（绝对超额 > 0）的候选：" +
            "全样本 " + fmtPctAny(auto.full) + "、留出段 " + fmtPctAny(auto.half2) + "、三种量能状态全为正；" +
            "但前半段 " + fmtPctAny(auto.half1) + " 使「两半段都 > 0」未过 —— **按既定判据不改默认**。" +
            "转正需要一段**新的**（滚动前进的）样本，而不是再切一次这 145 天。",
        s1text: s1 ? ("s1（不加路由）全样本 " + fmtPctAny(s1.full) + "、前半 " + fmtPctAny(s1.half1) +
          "、后半 " + fmtPctAny(s1.half2) + " —— 两半段反号，单独用不稳。") : null,
        /* ★ 最近一年：**必须给**，否则"全样本 +0.06%"会让人以为这条规则还能用。
         *   实测（240 面板日 · 同一口径）六个变体**全部为负**：v2 −0.47% / s1 −0.42% / auto −0.46% /
         *   mr1 −0.24%（最好）/ mr2 −0.32% / mom14 −0.35%。 */
        recentText: (function () {
          const rv = {};                                     // 直接现算，避免依赖返回对象的属性求值顺序
          rv.v2 = recentOf(base);
          [["s1", B], ["auto", C], ["mr1", D], ["mr2", E], ["mom14", F]].forEach(x => {
            if (x[1] && !x[1].error) rv[x[0]] = recentOf(x[1]);
          });
          if (!rv.v2) return null;
          const items = ["v2", "s1", "auto", "mr1", "mr2", "mom14"]
            .filter(k => rv[k] && rv[k].main)
            .map(k => k + " " + fmtPctAny({ exc: rv[k].main.net }));
          const allNeg = items.every(s => /-/.test(s));
          return "⚠ **最近一年（" + rv.v2.days + " 个面板日）六个变体全部为负**：" + items.join(" / ") +
            "。" + (allNeg ? "这说明**当前没有任何一条短线口径在最近一年是正的** —— 全样本那一列是被更早的行情拉正的。" : "") +
            "原因（`_factor_recent.js` 实测）：②趋势 / ②站上MA20 / ③量比 在最近一年**全部显著反向**" +
            "（IC 约 −0.03、日 t −2.1~−2.9），而这三项占 50 分里的 40 分。" +
            "⚠ 不许据此把符号翻过来（同段数据二次假设）—— 正确做法是等一段**没参与挑规则**的新样本。";
        })() };
    })()
  };
}
function fmtPctAny(m) { return m == null || m.exc == null ? "—" : (m.exc > 0 ? "+" : "") + m.exc.toFixed(2) + "%"; }
/* ============================================================================
 * 中线作战板 —— 与短线板**结构相同、证据等级完全不同**，这一点必须写在板子上
 *
 * 关键差别（实测，不是设计选择）：
 *   · 中线口径（20 日）在这段 130 天的样本里只有 **6 个非重叠窗口**（G3 要求 ≥ 12）
 *     → 它**不可判**，不是"被否证"。板子必须说"证据不足"，不能抄短线的判据去否它。
 *   · 中线的慢变量输入（情绪/资金/事件/PIT 财务）**当前还没有历史**
 *     → 板子只能列"需要哪些输入、现在攒到第几天"，给不出中线结论。
 *   · 但中线有短线没有的东西：**成本/天只有短线的 1/3**（持有 7.5 天 vs 2.7 天）。
 *
 * 所以中线板的定位是：**成本纪律 + 离场机制 + 输入待办清单**，
 * 而不是"另一套可以马上用的排序"。
 *
 * ★ 2026-09-25 追加「中线独立排序 A/B」（`sortVariants`）：用户要求"为中线开一条独立排序"。
 *   候选是 `CFG.MID_FILTER.independentSort = "dev60"`（按「距 MA60 偏离」从深到浅排，并停用
 *   "收盘 > MA60" 准入）。本函数把两条排序放在**同一份准入**下并排量，判据与短线板一致。
 *   ⚠ **这里必须同时给出两个口径**，因为它们结论相反（已实测）：
 *     · **面板池化口径**（面板行按四条准入筛完直接取前 top）：dev60 看起来大幅更好；
 *     · **真实 pickDay 口径**（走 gatesOf + 涨停/成交额门槛 + 族级上限 + 连榜新进组）：
 *       260 天 / 新进组 / 池内超额，off = 5 日 −0.17%、20 日 **+0.20%**；
 *       dev60 = 5 日 −0.21%、20 日 **+0.11%** —— **更好的是 off（现行）**。
 *   两个口径分歧的原因已查明方向：面板池化口径**不经过** pickDay 的硬门槛与"当日涨停买不到"，
 *   而 dev60 把排名推向深跌股、正好更容易撞上那些门槛 ⇒ 面板口径系统性高估了它。
 *   ⇒ 结论：**默认保持 off**；`dev60` 作为**可复现的候选**留在 CFG 里，但 A/B 必须贴真实口径。
 *   这条与 §一百〇七 的教训同类：**合成审计里的"改进了"必须先过真实代码路径**才算数。
 * ==========================================================================*/
/* 中线独立排序的**真实路径** A/B 实测（2026-09-25，一次性脚本，不在 buildPack 里跑）：
 * 把 `CFG.MID_FILTER.independentSort` 依次设为 off / dev60，跑
 * `pickDay(ctx, i, {track:'mid'})` 260 个交易日、按连榜 ≤1 取**新进组**、
 * 超额基准 = 当日**全池等权**收益、扣往返 0.30%。结论与本文件里"面板池化口径"相反。
 * 这里是**唯一**记录处，界面与文档都读它（不许各写一份）。 */
const REAL_MID_SORT = {
  panel: "260 个交易日 · 中线准入 · 族级上限 2 · top10 新进组 · 池内超额（基准=当日全池等权）· 扣 0.30%",
  off: { h5: -0.17, h20: 0.2, net20: -0.1, newPicks: 2006, turnoverPerDay: 8.4 },
  dev60: { h5: -0.21, h20: 0.11, net20: -0.19, newPicks: 680, turnoverPerDay: 2.8 },
  verdict: "真实 pickDay 路径下 **off 更好**（20 日 +0.20% 对 +0.11%）—— 与面板池化口径相反：" +
    "面板口径不经过 gatesOf 的门槛与「当日涨停买不到」，而 dev60 把排名推向深跌股、更容易撞上它们。" +
    "**故默认保持 off**。",
  how: "把 CFG.MID_FILTER.independentSort 依次设成 off/dev60，跑 pickDay(ctx,i,{track:'mid'}) 260 天、按连榜 ≤1 取新进组"
};
function midPlan(ctx, o, panel) {
  const oo = o || {};
  const P = panel && !panel.error ? panel : panelReport(ctx, Object.assign({}, oo, { profile: "swing", halves: true, raw: true }));
  if (P.error) return { error: P.error };
  const H = P.panel.mainHorizon;
  const prof = profileOf({ profile: "swing" });
  const d = P.panel.exitDist || {}, sel = d.selected || {}, ctl = d.control || {};
  const ex = (P.defs.top10.groups["new"] || {}).exit || {};
  const g10 = (g) => (P.defs.top10.groups[g] || {})[H] || {};
  const g30 = (g) => (P.defs.top30.groups[g] || {})[H] || {};
  /* 证据门槛：窗口数是**唯一**能决定"能不能下结论"的量 */
  const G3 = (MC.gates && MC.gates.indepWindows) || 12;
  const halfWin = Math.floor((P.panel.days / 2) / H);
  const states = {};
  Object.keys(P.byRegime || {}).forEach(st => {
    const m = (P.byRegime[st] || {})["new"] || {};
    const days = (P.byRegimeDays || {})[st] || 0;
    states[st] = { days: days, windows: Math.floor(days / H),
      exc: (m[H] || {}).exc, net: (m[H] || {}).netAt, n: (m[H] || {}).n };
  });
  let SA = null;
  /* 工程化 P8：情绪台账读取在 core（原来 require fetch/sentiment_archive ⇒ 反向依赖） */
  try { SA = require("./sentiment_ledger.js").inputLedger(oo.dir || DIR); } catch (e) { SA = null; }
  return {
    mainH: H, profile: prof.key, profileLabel: prof.label, horizons: P.panel.horizons,
    days: P.panel.days, universe: P.panel.universe, indepWindows: P.panel.indepWindows,
    cost: round1(CFG.roundTripCostPct),
    hold: { maxDays: prof.hold.maxDays, maExit: prof.hold.maExit,
      stopPct: prof.hold.stopPct, takePct: prof.hold.takePct },
    exit: { horizons: P.panel.horizons, mainH: H,
      maxDays: prof.hold.maxDays, maExit: prof.hold.maExit,
      stopPct: prof.hold.stopPct, takePct: prof.hold.takePct,
      mean: sel.mean, median: sel.median, n: sel.n, dist: sel.pct,
      controlMean: ctl.mean, controlMedian: ctl.median,
      costPerDay: ex.requiredGrossPerDay, netPerDay: ex.netPerDay,
      reasons: ex.why || {}, reasonN: ex.n || 0, reasonGroup: "新进组（连榜 1 天）",
      note: d.note || "" },
    costLaw: { note: "中线拿到的唯一结构性好处：成本/天 = 往返成本 ÷ 平均持有天数。持有 7.5 天 → 0.04%/天，是短线的 1/3。",
      perHold: [3, 5, 10, 20].map(x => ({ days: x, costPerDay: round1(CFG.roundTripCostPct / x) })) },
    /* 中线口径的分组读数（**只作观察，不作结论** —— 窗口不足） */
    groups: { new: { n: g10("new").n, mean: g10("new").mean, exc: g10("new").exc, net: g10("new").netAt,
        winNet: g10("new").winNet },
      hold: { n: g10("hold").n, mean: g10("hold").mean, exc: g10("hold").exc, net: g10("hold").netAt,
        winNet: g10("hold").winNet },
      control: { n: g10("none").n, mean: g10("none").mean, exc: g10("none").exc, net: g10("none").netAt },
      top30new: { n: g30("new").n, exc: g30("new").exc, net: g30("new").netAt } },
    states: states,
    /* ★ 证据门槛：这一节决定"中线能不能用"，比任何收益数字都重要 */
    gate: {
      indepWindows: P.panel.indepWindows, need: G3,
      ok: P.panel.indepWindows >= G3,
      halfWindows: halfWin,
      halvesUsable: halfWin >= G3,
      why: P.panel.indepWindows >= G3
        ? "非重叠窗口 " + P.panel.indepWindows + " ≥ " + G3 + "，可以做留出检验"
        : "非重叠窗口 **" + P.panel.indepWindows + " < " + G3 + "**（" + P.panel.days + " 天 ÷ " + H +
          " 日期限）→ **不可判**。注意这不是「不稳定」也不是「被否证」：只有 " + P.panel.indepWindows +
          " 个观测时，前后半段各约 " + halfWin + " 个窗口，**任何两半段/分状态检验都失去功效**。" +
          "对中线只能说「证据不足」，不能说「不行」—— 用短线判据去否证中线是无效推理。"
    },
    /* 中线真正缺的东西：慢变量输入没有历史（这是中线不能用技术面替代的原因） */
    inputs: SA ? {
      archiveDays: (SA.archive || {}).days, gateDays: (SA.archive || {}).gate,
      canReplay: (SA.archive || {}).canReplay,
      missing: (SA.snapshotOnly || []).map(x => x.name),
      note: "中线与短线**真正的分野不是持有期，而是输入**：短线的技术面有 210 天日线可回放，" +
        "中线的慢变量（情绪/资金/事件/PIT 财务）目前只有 " + ((SA.archive || {}).days || 0) +
        " 天存档。在存档够之前，中线只能用技术面代理 —— 那就还是短线那套因子换个持有期。"
    } : null,
    topGrade: topGradeOf(buildLedger({ split: P, regime: {}, verify: {} })),
    /* ★ 中线独立排序 A/B。**只报真实路径**，理由是本轮实测发现"面板池化口径"会与它相反
     *   （面板不经过 gatesOf 的涨停/成交额门槛），报出来只会误导 —— 而 panelReport 的 `raw`
     *   也**不保留逐日 rows**（只有 i/codes/sel/top30），面板口径在这里根本复现不了。
     *   ⇒ 结论以 `REAL_MID_SORT` 为准（唯一记录处），默认保持 `off`。 */
    sortVariants: {
      mainH: H,
      defaultKey: CFG.MID_FILTER.independentSort === "dev60" ? "dev60" : "off",
      judge: "判据与短线板一致：全样本超额 > 0 且 前后半段都 > 0 且 非重叠窗口 ≥ " + G3,
      candidates: [
        { key: "off", label: "与短线共用 v2 记分卡（四项）", isDefault: CFG.MID_FILTER.independentSort !== "dev60" },
        { key: "dev60", label: "独立排序：距 MA60 偏离从深到浅（停用「收盘 > MA60」准入）",
          isDefault: CFG.MID_FILTER.independentSort === "dev60" }
      ],
      realPath: REAL_MID_SORT,
      note: "候选 `dev60` 已经在 CFG 里、可用一行切换，但**真实路径实测它更差**（见 realPath）⇒ 默认保持 off。" +
        "这与 §一百〇七 的教训同类：合成口径说「改进了」时必须先过真实代码路径才算数。"
    }
  };
}
/* ============================================================================
 * 两板对照 + 多尺度路由表
 * 「期限 × 状态」是路由的**两个维度**，不是只有一个：
 *   实测（3 日 vs 20 日、top10 新进组超额）两条期限的状态画像**方向相反**：
 *     短线 s1：缩量 +0.43% / 中性 +0.20% / 放量 −1.32%
 *     中线 v2：缩量 −2.29% / 中性 +0.77% / 放量 +1.65%
 *   所以"缩量做短线、放量做中线"不是偏好，是这两行数字。
 * ⚠ 中线那一行的每一格都 ≤ 4 个独立窗口 → 只能当**假设**，不能当路由依据。
 * ==========================================================================*/
function boardsPlan(ctx, o, shortP, midP) {
  const sp = shortP || shortPlan(ctx, o);
  const mp = midP || midPlan(ctx, o);
  if (sp.error) return { error: sp.error };
  const rows = [
    { key: "short", name: "短线作战板", profile: sp.profileLabel,
      holding: sp.exit.mean, holdingMedian: sp.exit.median, maxDays: sp.exit.maxDays,
      costPerDay: sp.exit.costPerDay, windows: sp.indepWindows, need: 12,
      judgeable: sp.indepWindows >= 12,
      ranking: "v2 现行（auto 候选 +" + sp.rows.filter(r => r.key === "auto").map(r => r.full.exc)[0] + "%）",
      mainExit: Object.keys(sp.exit.reasons || {}).sort((a, b) => sp.exit.reasons[b] - sp.exit.reasons[a])[0],
      verdict: sp.verdict.pass ? "可转正" : "不转正（按既定判据）",
      inputs: "技术面（210 日日线可回放）" },
    { key: "mid", name: "中线作战板", profile: mp.profileLabel,
      holding: mp.exit.mean, holdingMedian: mp.exit.median, maxDays: mp.exit.maxDays,
      costPerDay: mp.exit.costPerDay, windows: mp.indepWindows, need: 12,
      judgeable: mp.gate.ok,
      ranking: "v2 现行（**无证据支持任何改动**，窗口不足）",
      mainExit: Object.keys(mp.exit.reasons || {}).sort((a, b) => mp.exit.reasons[b] - mp.exit.reasons[a])[0],
      verdict: mp.gate.ok ? "可判" : "证据不足（不可判）",
      inputs: "技术面 + 慢变量（存档 " + ((mp.inputs || {}).archiveDays || 0) + " 天 / 需 " +
        ((mp.inputs || {}).gateDays || 60) + " 天）" }
  ];
  /* 状态 × 期限 路由表：把两条期限的实测状态画像并排。
   * ⚠ sp.states 的结构是 states[规则][状态]（短线段有三条规则），mp.states 是 states[状态] —— 
   *   两者形状不同，读错会产出"状态=v2/s1/auto"这种鬼行（已踩过）。 */
  const stKeys = [];
  Object.keys((sp.states || {}).v2 || {}).forEach(k => { if (stKeys.indexOf(k) < 0) stKeys.push(k); });
  Object.keys(mp.states || {}).forEach(k => { if (stKeys.indexOf(k) < 0) stKeys.push(k); });
  const route = stKeys.map(st => {
    const rule = autoRoute(st);
    const sv2 = ((sp.states || {}).v2 || {})[st] || {};
    const sPick = ((sp.states || {})[rule] || {})[st] || {};
    const b = (mp.states || {})[st] || {};
    const sw = Math.floor((sv2.days || 0) / sp.mainH);
    const mw = b.windows == null ? Math.floor((b.days || 0) / mp.mainH) : b.windows;
    return { state: st,
      shortRule: rule, shortDays: sv2.days || 0, shortWin: sw,
      shortV2Exc: sv2.exc == null ? null : sv2.exc, shortPickExc: sPick.exc == null ? null : sPick.exc,
      shortNet: sPick.net == null ? null : sPick.net,
      midExc: b.exc == null ? null : b.exc, midNet: b.net == null ? null : b.net,
      midDays: b.days || 0, midWin: mw,
      /* 只推荐**可判**的那一侧；两侧都不可判就写"—"，不硬给一个方向 */
      pick: (function () {
        const sOk = sw >= 12, mOk = mw >= 12;
        if (sOk && mOk) return (sPick.exc >= b.exc) ? "短线" : "中线";
        if (sOk) return "短线"; if (mOk) return "中线";
        return sPick.exc != null ? "短线（本状态窗口不足，仅参考）" : "—";
      })() };
  });
  return { rows: rows, route: route,
    routeNote: "路由的两个维度是「**期限 × 状态**」，只按一个维度路由会漏掉这一半。" +
      "⚠ 中线每格 ≤4 个独立窗口 → 中线一列只能当**假设**；短线一列缩量 10 / 中性 31 个窗口可判，" +
      "放量只有 7 个（< G3 的 12）仍不可判 —— 所以本表的「该用哪条」只在窗口够的格子里给方向。",
    explanation: (function () {
      const s = rows[0], m = rows[1];
      return [
        "两个板子不是「两套参数」，而是**两种尺度**：短线吃的是短期反转与情绪错杀，中线吃的是趋势与基本面兑现。",
        "① 持有的差别不在规则上限（5 天 vs 20 天），而在**谁在触发离场**：短线 " + s.mainExit + " 决定 " +
          "（58%），中线 " + m.mainExit + " 决定（80%）。所以实测持有是 " + s.holding + " 天 vs " + m.holding + " 天。",
        "② 成本结构差 3 倍：成本/天 = " + CFG.roundTripCostPct + "% ÷ 持有天数 → 短线 " + s.costPerDay +
          "%/天、中线 " + m.costPerDay + "%/天。这是中线唯一确定的结构性优势。",
        "③ 证据强度差 8 倍：短线 " + s.windows + " 个非重叠窗口（可判），中线只有 " + m.windows +
          " 个（" + (m.judgeable ? "可判" : "**不可判**") + "）。所以两块板子给出的东西必须不同 ——" +
          "短线给判据结论，中线给纪律 + 待办输入清单。",
        "④ 真正的分野是**输入**：短线用技术面（210 日可回放），中线的慢变量目前只有 " +
          ((mp.inputs || {}).archiveDays || 0) + " 天存档。这就是「中线策略还不存在」的代码级原因。"
      ];
    })()
  };
}

/* ★ 把宿主的**包装版** shortPlan 接回来：`shortPlan` 是顶层 function 声明（绑定可写），
 *  于是模块内部的 `boardsPlan → shortPlan` 也能吃到结果级缓存 —— 与拆分前「重新赋值函数声明」逐字等价。
 *  返回当前生效的那个（供自检/测试读）。 */
function setShortPlan(fn) { if (typeof fn === "function") shortPlan = fn; return shortPlan; }

module.exports = { init, setShortPlan, shortPlan, fmtPctAny, REAL_MID_SORT, midPlan, boardsPlan };
