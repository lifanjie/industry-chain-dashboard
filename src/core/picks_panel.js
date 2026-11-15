/* =============================================================================
 * picks_panel.js — **面板与检验族**：两假设拆分面板 / 组合筛查 / 晋级检验（P2 第 15 步拆出，662 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `SPLIT_H` / `SPLIT_DEFS` / `SPLIT_GROUPS`  两假设拆分面板的期限、榜单与分组定义（**唯一来源**）
 *   `winNetOf`     净胜率（扣往返成本后的胜率）
 *   `panelReport`  两假设拆分面板（新进 vs 持续；mean/exc/resid 三种统计）—— 结果级 memo 的目标之一
 *   `screenPortfolio`  组合筛查（把候选池按门槛与正交化筛一遍）
 *   `promotionCheck`   晋级检验（过四关 ≠ 能用：先切分后选因子）
 *
 * 为什么合成一族：三块读数共用**同一套面板口径**（`SPLIT_*` 定义、`panelDays` 的面板、`profileOf` 的期限档），
 *   而「晋级检验」就是「在这个面板上再切一刀」 —— 拆开必然漂移（v1 三套记分卡的老毛病）。
 * `--group=…` 量出「② = **0**」（依赖全来自兄弟模块），注入项只有两项。
 *
 * ★ 依赖注入（2 项）：`CFG`（对象本身）· **`factorIC`**（`picks_factors` 的符号，但宿主在 EOF 处把它
 *   换成了 `memoWrap` 包装版 ⇒ `promotionCheck` 内部的调用**必须**走包装版，所以宿主要在 memo 接线后
 *   **再 init 一次**）。这是「两阶段注入」的第三个应用点（前两个见 §五·5.2 与 §十）。
 * ==========================================================================*/
"use strict";
const BTStats = require("./backtest_stats.js");   /* ★ 统计原语是零依赖叶子：不再反向 require backtest_core（那会成加载期环） */
const Agg = require("./stat_stream.js");           /* ★ 2026-11-14：none 组的聚合数组改为流式累加（见模块抬头） */
const RowStore = require("./rowstore.js");         /* ★ L5：消费完面板后确定性释放列存 */
const Stats = require("./picks_stats.js");
const Engine = require("./picks_engine.js");
const Factors = require("./picks_factors.js");
const Screen = require("./picks_screen.js");
const Admit = require("./picks_admit.js");
const TopRows = require("./picks_toprows.js");   /* ★ 「按合成分取当日 top-N」的唯一实现（逐日序列与整段统计共用） */
const Promote = require("./picks_promote.js");   /* ★ 晋级检验（2026-10-03 拆出；`promotionCheck` 由它实现，本模块只转发） */
const statsOf = BTStats.statsOf, verdict = BTStats.verdict;
const round = Stats.round, round1 = Stats.round1, volumeStates = Stats.volumeStates, avgRanks = Stats.avgRanks;
const panelDays = Engine.panelDays, profileOf = Engine.profileOf, selectTop = Engine.selectTop, varKey = Engine.varKey;
const promotionCheck = Promote.promotionCheck;   /* ★ 转发同一个对象（实现已搬到 picks_promote.js） */
const IC_FACTORS = Factors.IC_FACTORS;
const screenIC = Screen.screenIC;
const indexPrimaryFor = Admit.indexPrimaryFor;

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。
 * `factorIC` 要**注入两次**（memo 接线前后各一次，见文件头）。 */
let CFG = null, factorIC = null;
const REQUIRED = ["CFG", "factorIC"];
const depValue = { CFG: () => CFG, factorIC: () => factorIC };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  if (deps.factorIC) factorIC = deps.factorIC;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_panel.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init；memo 接线后还要补注 factorIC）");
  return module.exports;
}

/* ============================================================================
 * 全横截面面板 + 两假设拆分（回答"新进"与"持续"到底是不是同一回事）
 *
 * 为什么不再只用 picks_log 分桶：日志只有"每天 top10"，30 日 = 300 个观测，且
 * 高度重叠。同样 61 根 K 线，改成**全池每天都打分**就能得到上万股票日，才有资格
 * 谈"结论"。两者互不替代：
 *   verify() = 对**实盘规则本身**的实测（含资金项、含真实入选记录），样本小
 *   panel    = 对"入选天数"这个构念的横截面检验（无资金项），样本大
 *
 * 三种口径缺一不可：
 *   ① mean     绝对前瞻收益 —— 会被大盘beta污染
 *   ② exc      个股收益 − 当日全截面均值 —— 去掉"当天大盘涨跌"这个共同因素
 *   ③ resid    把 score 对 prev20 **正交化**后再对 [prev20, score⊥] 回归的残差。
 *              ⚠ 旧版直接对 [score, prev20] 回归，但 prev20 与 score 的 ②项是**同一个量**
 *              （chg20 ≡ prev20），两个回归量共线 —— 那一列其实无效。见 panel.corrScorePrev20。
 *   ④ netAt{h} 固定期限净收益（扣往返成本）—— 跨组可比的那一列
 *
 * ⚠ 面板的独立样本要用 **非重叠窗口数** 衡量（天数 ÷ 前瞻期限），不是相邻交易日数：
 *   20 日前瞻下 60 个相邻交易日只有 3 个独立窗口。
 * ==========================================================================*/
const SPLIT_H = [5, 20];                      // 面板只报这两个期限：建仓/加仓 ≈ 持有数周
const SPLIT_DEFS = [{ key: "top10", top: 10 }, { key: "top30", top: 30 }, { key: "top100", top: 100 }];
const SPLIT_GROUPS = ["new", "hold2", "hold3", "none"];   // hold = hold2 ∪ hold3，打包时合并
function winNetOf(arr, rtc) {
  return Agg.winNet(arr, { rtc: rtc, net: CFG.winThresholdNet });
}
/* 两假设拆分报告（进 picks_data.js 的 split 字段） */
function panelReport(ctx, opts) {
  const o = opts || {};
  if (!ctx || !ctx.n || !ctx.bars || !ctx.stocks) return { error: "上下文不完整" };
  const built = panelDays(ctx, o);
  if (built.error) return { error: built.error };
  const days = built.days, hs = built.horizons;
  const defs = o.defs || SPLIT_DEFS;
  const prof = profileOf(o);
  const H = hs.indexOf(prof.mainH) >= 0 ? prof.mainH : hs[hs.length - 1];   // 主口径 = profile 定的那档
  /* 聚合口径：win 阈值在入口捕获一次，与 statsOf 的全局值同源；rtc/net 与 winNetOf 同源。 */
  const OPT = { win: BTStats.getWinThreshold(), rtc: CFG.roundTripCostPct, net: CFG.winThresholdNet };

  /* ★ 最近一年（240 个面板日）的实测 —— **只看全样本会掩盖"最近一年是不是已经失效"**。
   *   用户诉求"验证实际是否有效"，所以面板必须同时给"近期"这一列。
   *   口径与下面的 new 组**逐字一致**：`selectTop` 出榜（含环节上限）、连榜 ≤1 天（首日 warmup 剔除）、
   *   池内超额直接用行里的 `e{h}`（= 前瞻收益 − 当日全池均值）。
   *   实测：全样本 v2 3 日 **+0.06%** vs 最近一年 **−0.50%**（净）—— **符号相反**。
   *   原因见 `_factor_recent.js`：②趋势 / ②站上MA20 / ③量比 在最近一年**全部显著反向**
   *   （IC 均约 −0.03，日 t −2.1~−2.9），而这三项占了 50 分里的 40 分。
   *   ⚠ 不许据此把符号翻过来（同段数据二次假设）；这一列的唯一作用是**别让全样本给假信心**。 */
  const recent = (function () {
    const W = 240;
    const sub = days.slice(Math.max(0, days.length - W));
    if (sub.length < 20) return null;
    const streak = {}, groups = [];
    sub.forEach((d, di) => {
      const picks = selectTop(d.rows, CFG.top);
      const cur = {}; picks.forEach(r => { cur[r.code] = 1; });
      Object.keys(streak).forEach(c => { if (!cur[c]) delete streak[c]; });
      Object.keys(cur).forEach(c => { streak[c] = (streak[c] || 0) + 1; });
      if (di === 0) return;                                   // warmup（与 wfSeries 同一条纪律）
      groups.push(picks.filter(r => streak[r.code] <= 1));
    });
    const byH = {};
    const mmean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    hs.forEach(h => {
      const vals = [];
      groups.forEach(rows => rows.forEach(r => { const v = r["e" + h]; if (v != null && isFinite(v)) vals.push(v); }));
      if (!vals.length) return;
      byH[h] = { n: vals.length, exc: round(mmean(vals)), net: round(mmean(vals) - CFG.roundTripCostPct) };
    });
    const L = days.length - sub.length;
    const ymd = i => (ctx.calendar && ctx.calendar[i] != null) ? ctx.calendar[i] : i;
    return { days: sub.length, from: ymd(days[L].i), to: ymd(days[days.length - 1].i),
      mainH: H, byH: byH, main: byH[H] || null,
      note: "最近 " + sub.length + " 个面板日 · top" + CFG.top + " 新进组 · 池内超额 · 扣 " + CFG.roundTripCostPct + "%" };
  })();

  const out = {
    panel: {
      start: built.start, end: built.end, days: days.length, universe: ctx.stocks.length,
      barsN: ctx.n, barsSource: ctx.barsSource || null, barsLong: ctx.barsLong === true,
      ohlc: ctx.ohlc || null,
      horizons: hs, mainHorizon: H,
      /* 独立窗口数 = floor(天数 / 主口径期限)。**不是**"相邻交易日数" ——
       * 20 日前瞻下 60 个相邻日只有 3 个独立窗口，用相邻天数当独立性指标会严重高估。 */
      indepWindows: Math.floor(days.length / H),
      skippedShortWin: built.skippedShortWin || 0,
      corrScorePrev20: (function () {
        const m = {};
        hs.forEach(h => {
          const a = days.map(d => (d.corr || {})[h]).filter(x => x != null);
          m[h] = a.length ? round1(a.reduce((x, y) => x + y, 0) / a.length) : null;
        });
        return m;
      })(),
      segSize: (function () {
        const cnt = {};
        ctx.stocks.forEach(s => { cnt[s.seg] = (cnt[s.seg] || 0) + 1; });
        const a = Object.keys(cnt).map(k => cnt[k]).sort((x, y) => x - y);
        if (!a.length) return null;
        return { segs: a.length, min: a[0], p50: a[Math.floor(a.length / 2)], max: a[a.length - 1],
          single: a.filter(x => x === 1).length, le2: a.filter(x => x <= 2).length };
      })(),
      definitions: defs.map(d => "top" + d.top),
      eligibleAvg: Math.round(days.reduce((s, d) => s + d.rows.length, 0) / Math.max(1, days.length)),
      volCoverageByDay: built.volCoverageByDay,
      scorecard: o.legacy === true ? "picks-v1（旧，含前视项）" : "picks-v2（现行，只用可回放项）",
      profile: prof.key, profileLabel: prof.label, holdRule: prof.hold,
      maxScore: o.legacy === true ? 85 : CFG.MAX2,
      warmup: "首个交易日无法判断是否'新进' → 不计入新进/持续分组",
      /* 变体：配置的是哪条、以及**实际用到**的规则混合（auto 会逐日切）。
       * 不披露混合就等于让两套排序的入选记录混在一起被当成一套来读（与 logRules 同一个道理）。 */
      variantCfg: varKey(o.variant),
      variantLabel: (CFG.VARIANTS[varKey(o.variant)] || {}).label || varKey(o.variant),
      variantMix: (function () {
        const m = {};
        days.forEach(d => d.rows.forEach(r => { if (r.variant) m[r.variant] = (m[r.variant] || 0) + 1; }));
        return m;
      })()
    },
    baseline: {}, defs: {},
    recent: recent,
    exitRule: {
      rule: prof.hold.maxDays + " 日内：先触发的先离场 —— 硬止损 " + prof.hold.stopPct + "% / 止盈 +" +
        prof.hold.takePct + "% / 收盘跌破 MA" + prof.hold.maExit + " / 持有满 " + prof.hold.maxDays + " 日到期",
      profile: prof.key, profileLabel: prof.label,
      roundTripCostPct: round1(CFG.roundTripCostPct),
      costNote: "往返成本 = 2×(滑点 " + (CFG.COST.slip * 100) + "% + 佣金 " + (CFG.COST.commission * 100) +
        "%) + 印花税 " + (CFG.COST.stamp * 100) + "% = " + round1(CFG.roundTripCostPct) + "%",
      comparability: "⚠ xnet/xd 是**各按自己规则离场**的结果，各组持有期不同 → **不能横向比收益**。" +
        "横向比较请用固定期限净收益 netAt / netAtOpen（同期限、同成本，各组可比）。",
      breakEvenNote: "★ 短线最关键的一条：毛收益/天几乎不随持有期变化（实测 −0.11%/天 vs −0.09%/天），" +
        "但**成本/天 = " + round1(CFG.roundTripCostPct) + "% ÷ 平均持有天数** —— 持有期从 7.1 天缩到 1 天，" +
        "它从 0.042% 涨到 0.300%（7 倍）。所以每一档要打平，毛超额至少要达到 requiredGrossPerDay。" +
        "换手成本才是短线的对手，不是市场。"
    },
    notes: [
      "mean＝绝对前瞻收益；exc＝减去当日全截面均值（去掉大盘beta）；netAt{h}＝mean − 往返成本（固定期限、跨组可比）",
      "resid＝把 score 对 prev20 **正交化**后再回归的残差（见 panel.corrScorePrev20：这个相关系数接近 1 说明 ②项与 prev20 本是同一个量，旧版直接回归两者是共线的）",
      "结论列取自 exc（超额），不是 mean —— 大盘涨的时候谁都是正的，绝对收益说明不了选股能力",
      "prev20＝入选前 20 日涨幅的组均值，用来直接观察'连榜久是不是因为已经涨过'",
      "xnet＝按退出规则持有到离场的净收益，**仅供看'这套规则会怎么结束'，不可跨组比收益**"
    ],
    limitations: [
      "面板覆盖 " + days.length + " 个交易日（已用长历史 daily_bars_long.js；受 20 日前瞻与 " + CFG.POS_WIN +
        " 日位置窗口限制）→ **非重叠窗口**只有约 " + Math.floor(days.length / H) + " 个（= 天数 ÷ " + H +
        "），远少于日数 —— 独立性要看窗口数，不是相邻交易日数",
      "面板用的是**现行 v2 记分卡**（位置/趋势/量能/环节/近一年涨停次数，满分 " + CFG.MAX2 + "）—— 它与实盘逐字相同，所以这里的结论可直接外推",
      "量能项逐日覆盖率见 panel.volCoverageByDay；长历史落地后应接近 100%",
      "残差化控制了分数水平（正交化后）与前 20 日涨幅，未控制行业/市值/流动性暴露",
      "股票池为当下池（幸存者偏差）；净收益已扣往返成本"
    ]
  };
  hs.forEach(h => {
    const all = [];
    days.forEach(d => d.rows.forEach(r => { if (r["f" + h] != null) all.push(r["f" + h]); }));
    const st = statsOf(all);
    out.baseline[h] = { n: st.n, mean: round1(st.mean), median: round1(st.median), win: round(st.win, 1) };
  });
  /* 持有天数分布（只用 top10 定义的入选/对照两组，所以累加器放在 defs 循环外，
   * 只在 def.top === 10 时累加，避免三档重复计数）。
   * 「短线到底持多久」是操作习惯问题，均值会被一两个满仓天数拖偏，分布才看得出来。 */
  const xdSel = {}, xdCtl = {};
  const bumpXd = (o, v) => { const k = Math.round(v); o[k] = (o[k] || 0) + 1; };
  defs.forEach(def => {
    const acc = {}, prev20 = {};
    /* 分半段留出：前/后各一半的独立统计。**改排序这种改动必须看留出段**，
     * 只看全样本会把"在整段上都碰巧"当成规律（前几轮否掉连榜与 fade 靠的就是这一条）。 */
    const MID = Math.floor(days.length / 2);
    const hacc = [{}, {}];
    SPLIT_GROUPS.forEach(k => {
      const none = k === "none";
      prev20[k] = Agg.list(none);
      acc[k] = { xn: Agg.list(none), xg: Agg.list(none), xd: Agg.list(none), xw: {}, blocked: 0, openN: 0, defer: 0 };
      hs.forEach(h => { acc[k][h] = { f: Agg.list(none), e: Agg.list(none), r: Agg.list(none), fo: Agg.list(none) }; });
      [0, 1].forEach(hi => {
        hacc[hi][k] = { f: {}, e: {} };
        hs.forEach(h => { hacc[hi][k].f[h] = Agg.list(none); hacc[hi][k].e[h] = Agg.list(none); });
      });
    });
    const streakAt = {};
    let selected = 0, warmup = 0;
    /* 量能条件化：按当日大盘量能状态再分一层桶（只在 top10 上做，避免数据包膨胀）。
     * 状态用 volumeStates（与界面显示同一份定义）。 */
    const vsByDay = def.top === 10 ? volumeStates(ctx).byDay : {};
    const regAcc = {};
    /* 逐日分组均值：合并 n 会把"同一段行情"重复计上万次，日级配对才是重叠窗口下的诚实口径 */
    const dayAcc = days.map(() => ({}));
    days.forEach((day, di) => {
      const sel = {};
      /* 与 pickDay 用同一个 selectTop：面板必须检验**实际在跑的那条规则**（含环节上限） */
      selectTop(day.rows, def.top).forEach(r => { sel[r.code] = 1; });
      /* 缺席清零 —— 与 verify 同一个坑：不清零会把"隔几天又出现"错算成连续入选 */
      Object.keys(streakAt).forEach(c => { if (!sel[c]) delete streakAt[c]; });
      Object.keys(sel).forEach(c => { streakAt[c] = (streakAt[c] || 0) + 1; });
      const da = dayAcc[di];
      day.rows.forEach(r => {
        let k;
        if (!sel[r.code]) k = "none";
        else {
          selected++;
          if (di === 0) { warmup++; return; }         // 首日"是否新进"不可知
          const s = streakAt[r.code];
          k = s <= 1 ? "new" : (s === 2 ? "hold2" : "hold3");
        }
        if (r.prev20 != null) Agg.push(prev20[k], r.prev20, OPT);
        /* 持有天数分布：入选组 vs 对照组。`xd` 是按退出规则模拟出来的实际天数 */
        if (def.top === 10 && r.xd != null) bumpXd(k === "none" ? xdCtl : xdSel, r.xd);
        if (def.top === 10) {
          const st = vsByDay[day.i];
          if (st) {
            const byG = (regAcc[st] = regAcc[st] || {});
            const cell = (byG[k] = byG[k] || { f: {}, e: {} });
            hs.forEach(h => {
              if (r["f" + h] != null) Agg.push((cell.f[h] = cell.f[h] || Agg.list(k === "none")), r["f" + h], OPT);
              if (r["e" + h] != null) Agg.push((cell.e[h] = cell.e[h] || Agg.list(k === "none")), r["e" + h], OPT);
            });
          }
        }
        if (r.xn != null) { Agg.push(acc[k].xn, r.xn, OPT); Agg.push(acc[k].xg, r.xg, OPT); Agg.push(acc[k].xd, r.xd, OPT);
          acc[k].xw[r.xw] = (acc[k].xw[r.xw] || 0) + 1; }
        if (r.entryBlocked === true) acc[k].blocked++;
        if (r.xdef) acc[k].defer += r.xdef;
        const hi = di < MID ? 0 : 1;
        hs.forEach(h => {
          if (r["f" + h] != null) {
            Agg.push(acc[k][h].f, r["f" + h], OPT);
            Agg.push(hacc[hi][k].f[h], r["f" + h], OPT);
          }
          if (r["fo" + h] != null) { Agg.push(acc[k][h].fo, r["fo" + h], OPT); acc[k].openN++; }
          if (r["e" + h] != null) {
            Agg.push(acc[k][h].e, r["e" + h], OPT);
            Agg.push(hacc[hi][k].e[h], r["e" + h], OPT);
          }
          if (r["r" + h] != null) Agg.push(acc[k][h].r, r["r" + h], OPT);
          if (r["e" + h] != null) {
            const cell = ((da[k] = da[k] || {})[h] = da[k][h] || { n: 0, sum: 0 });
            cell.n++; cell.sum += r["e" + h];
          }
        });
      });
    });
    const groups = {};
    ["new", "hold", "hold2", "hold3", "none"].forEach(g => {
      const src = g === "hold" ? ["hold2", "hold3"] : [g];
      groups[g] = {};
      hs.forEach(h => {
        const f = Agg.merge(src.map(s => acc[s][h].f)), e = Agg.merge(src.map(s => acc[s][h].e)),
          r = Agg.merge(src.map(s => acc[s][h].r)), fo = Agg.merge(src.map(s => acc[s][h].fo));
        const sf = Agg.stats(f, OPT), se = Agg.stats(e, OPT), sr = Agg.stats(r, OPT), so = Agg.stats(fo, OPT);
        groups[g][h] = { n: sf.n, mean: round1(sf.mean), win: round(sf.win, 1),
          /* winNet＝**净收益 > 0** 的比例。旧的 win 用"毛 > 0.5%"，在 0.30% 成本下
           * 会把"净只剩 0.3%"的交易也算成赢 —— 短线口径下那个指标没有意义。 */
          winNet: round(Agg.winNet(f, OPT), 1),
          /* netAt＝固定期限的**净**收益（扣往返成本）—— 跨组可比的那一列 */
          netAt: sf.mean == null ? null : round1(sf.mean - CFG.roundTripCostPct),
          /* netAtOpen＝次日开盘入场、同样扣成本的净收益（短线真正拿得到的价格） */
          nOpen: so.n, netAtOpen: so.mean == null ? null : round1(so.mean - CFG.roundTripCostPct),
          exc: round1(se.mean), resid: round1(sr.mean), verdict: verdict(se, CFG.minSample) };
      });
      const pv = Agg.merge(src.map(s => prev20[s]));
      groups[g].prev20 = round1(Agg.mean(pv));
      groups[g].entryBlocked = (g === "hold" ? ["hold2", "hold3"] : [g]).reduce((a, s) => a + acc[s].blocked, 0);
      /* 退出规则口径：净收益（已扣往返成本）+ 平均持有天数 + 离场原因分布 */
      const xsrc = g === "hold" ? ["hold2", "hold3"] : [g];
      const xn = Agg.merge(xsrc.map(s => acc[s].xn)), xg = Agg.merge(xsrc.map(s => acc[s].xg)),
        xd = Agg.merge(xsrc.map(s => acc[s].xd)), xw = Agg.mergeXw(xsrc.map(s => acc[s].xw));
      const sx = Agg.stats(xn, OPT);
      const stDays = Agg.mean(xd);
      groups[g].exit = { n: sx.n, gross: round1(Agg.mean(xg)), net: round1(sx.mean),
        win: round(sx.win, 1),
        winNet: round(Agg.winNet(xg, OPT), 1),
        days: round1(stDays),
        /* netPerDay＝净收益 ÷ 平均持有天数；requiredGrossPerDay＝成本 ÷ 平均持有天数。
         * 这两个量才是短线的核心：持有期越短，成本被重复计费得越频繁。 */
        netPerDay: (stDays > 0 && sx.mean != null) ? round1(sx.mean / stDays) : null,
        requiredGrossPerDay: stDays > 0 ? round1(CFG.roundTripCostPct / stDays) : null,
        /* deferred＝因跌停一字卖不掉而被迫顺延的天数合计（短线里这是真实代价） */
        deferred: xsrc.reduce((a, s) => a + acc[s].defer, 0),
        verdict: verdict(sx, CFG.minSample), why: xw };
    });
    /* 日级配对："持续"当天是否跑赢"新进"。合并 n 把同一段行情重复计数上万次，
     * 这里退到"天"这一层：21 天里有几天持续占优 —— 重叠窗口下唯一诚实的显著性口径。
     * 两组当日均需 ≥3 只才计入，避免 top10 每天只有 1-2 只的噪声。 */
    const diffs = [];
    let holdBetter = 0, newBetter = 0;
    days.forEach((day, di) => {
      const da = dayAcc[di] || {};
      const raw = g => (da[g] && da[g][H]) || null;
      const cn = raw("new");
      const a = (cn && cn.n >= 3) ? cn.sum / cn.n : null;
      const h2 = raw("hold2"), h3 = raw("hold3");          // "持续" = hold2 ∪ hold3，按 n 加权合并
      const hn = (h2 ? h2.n : 0) + (h3 ? h3.n : 0);
      const hold = hn >= 3 ? ((h2 ? h2.sum : 0) + (h3 ? h3.sum : 0)) / hn : null;
      if (a == null || hold == null) return;
      diffs.push(hold - a);
      if (hold > a) holdBetter++; else if (hold < a) newBetter++;
    });
    const paired = { h: H, days: diffs.length, holdBetter: holdBetter, newBetter: newBetter,
      meanDiff: round1(statsOf(diffs).mean), note: "两组当日均需 ≥3 只才计入；天数少于此则不可判" };
    out.defs["top" + def.top] = { top: def.top, selected: selected, warmupExcluded: warmup, groups: groups, paired: paired };
    /* 分半段留出（只算 new/hold/none × 全部期限的 n/mean/exc/netAt —— 够判"方向是否一致"）。
     * 只在 o.halves 时算，免得给数据包加无谓体积。 */
    if (o.halves === true) {
      out.defs["top" + def.top].halves = [0, 1].map(hi => {
        const hg = {};
        ["new", "hold", "none"].forEach(g => {
          const src = g === "hold" ? ["hold2", "hold3"] : [g];
          hg[g] = {};
          hs.forEach(h => {
            const f = Agg.merge(src.map(s => hacc[hi][s].f[h])), e = Agg.merge(src.map(s => hacc[hi][s].e[h]));
            const sf = Agg.stats(f, OPT), se = Agg.stats(e, OPT);
            hg[g][h] = { n: sf.n, mean: round1(sf.mean), exc: round1(se.mean),
              netAt: sf.mean == null ? null : round1(sf.mean - CFG.roundTripCostPct) };
          });
        });
        return { days: hi === 0 ? MID : days.length - MID, groups: hg };
      });
    }
    /* 量能条件化：把 top10 按当日量能状态拆开，回答"缩量时这套规则是不是更差" */
    if (def.top === 10) {
      out.byRegime = {};
      Object.keys(regAcc).forEach(st => {
        out.byRegime[st] = {};
        ["new", "hold", "hold2", "hold3", "none"].forEach(g => {
          const src = g === "hold" ? ["hold2", "hold3"] : [g];
          out.byRegime[st][g] = {};
          hs.forEach(h => {
            const f = Agg.merge(src.map(s2 => (regAcc[st][s2] && regAcc[st][s2].f[h]) || []));
            const e = Agg.merge(src.map(s2 => (regAcc[st][s2] && regAcc[st][s2].e[h]) || []));
            const sf = Agg.stats(f, OPT), se = Agg.stats(e, OPT);
            out.byRegime[st][g][h] = { n: sf.n, mean: round1(sf.mean),
              netAt: sf.mean == null ? null : round1(sf.mean - CFG.roundTripCostPct),
              exc: round1(se.mean), winNet: round(Agg.winNet(f, OPT), 1),
              verdict: verdict(se, CFG.minSample) };
          });
        });
      });
      out.byRegimeDays = days.reduce((a, d) => { const s2 = vsByDay[d.i]; if (s2) a[s2] = (a[s2] || 0) + 1; return a; }, {});
    }
  });
  /* ── 「短线持仓多久」───────────────────────────────────────────────────────
   * 这是操作习惯问题，必须回答得比"5 日内"更具体：均值会被少数满仓天数拖偏，
   * 所以均值 / 中位 / 分布一起给。必须是**实测**（由退出规则模拟），不是把上限当答案。 */
  out.panel.exitDist = (function () {
    const stat = (o) => {
      const ks = Object.keys(o).map(Number).sort((a, b) => a - b);
      const n = ks.reduce((a, k) => a + o[k], 0);
      if (!n) return null;
      const mean = ks.reduce((a, k) => a + k * o[k], 0) / n;
      let cum = 0, median = null;
      ks.forEach(k => { cum += o[k]; if (median == null && cum >= n / 2) median = k; });
      const pct = {};
      ks.forEach(k => { pct[k] = round(o[k] / n * 100, 1); });
      return { n: n, mean: round1(mean), median: median, max: ks[ks.length - 1], pct: pct };
    };
    return { selected: stat(xdSel), control: stat(xdCtl), maxDays: prof.hold.maxDays,
      note: "持有天数由**退出规则**模拟得出（" + prof.hold.maxDays + " 日内先触发的先离场），" +
        "不是评估前瞻期限；从**次日起**判定（T+1，当天买不能当天卖）" };
  })();

  /* ── 大盘基准（指数口径）────────────────────────────────────────────────
   * out.baseline 是**池内等权**，也是 exc 的基准：它回答「在池子里挑得准不准」。
   * 指数基准回答另一个问题：「这套池子 / 这套选股相对大盘有没有超额」。
   * 两者都要有 —— 只有池内相对，就是拿 beta 当 alpha（全池一起跑输时池内超额可以很漂亮）。 */
  out.panel.index = (function () {
    const IP = indexPrimaryFor(ctx);
    if (!ctx.index || !ctx.indexAligned) {
      return { ok: false, pick: IP,
        reason: ctx.indexError || "指数序列未对齐（index_bars.js 缺失，或其末根日期与日线缓存不一致）" };
    }
    const names = (ctx.indexMeta && ctx.indexMeta.names) || {};
    const bench = {};
    Object.keys(ctx.index).forEach(code => {
      const b = ctx.index[code];
      if (!b || !Array.isArray(b.c) || b.c.length < ctx.n) return;
      const off = ctx.indexOffOf(code);            // ★ 逐个指数各算偏移（上游行数不保证等长）
      if (off == null) return;
      const mk = {};
      hs.forEach(h => {
        const a = [];
        days.forEach(d => {
          const i = d.i + off, j = i + h;
          if (i < 0 || j >= b.c.length) return;
          if (b.c[i] > 0 && b.c[j] > 0) a.push((b.c[j] / b.c[i] - 1) * 100);
        });
        const st = statsOf(a);
        mk[h] = { n: st.n, mean: round1(st.mean) };
      });
      bench[code] = { name: names[code] || code, kind: ((ctx.indexMeta && ctx.indexMeta.kinds) || {})[code] || null, mk: mk };
    });
    const P = IP.primary;
    const bp = bench[P] ? bench[P].mk : null;
    const theme = {};
    hs.forEach(h => {
      theme[h] = (bp && bp[h].mean != null && out.baseline[h].mean != null)
        ? round1(out.baseline[h].mean - bp[h].mean) : null;
    });
    return { ok: true, primary: P, primaryName: (bench[P] && bench[P].name) || P, pick: IP,
      theme: theme, bench: bench, off: ctx.indexOffOf(P), uniform: ctx.indexUniform,
      barsN: ctx.index[P] ? ctx.index[P].c.length : null,
      last: (ctx.indexMeta && ctx.indexMeta.last) || null,
      note: "theme{h} = 池等权 h 日收益 − 主基准 h 日收益；vsIndex{h} = 个股 − 主基准 = exc + theme。" +
        "主基准由**池流通市值中位数**实测选定，不写死。对齐用**序列末尾**且**逐个指数各算偏移**" +
        "（上游各指数行数不保证等长，实测出现过 601/600 混排；日期字符串回推不跳周末，也不可靠）。" };
  })();
  /* 组级 vsIndex：exc 是池内相对，vsIndex 才是相对大盘。两者都要摆出来。 */
  if (out.panel.index && out.panel.index.ok) {
    const ix = out.panel.index, bm = ix.bench[ix.primary].mk;
    let rec = 0, recAt = null, recBig = 0, recBigAt = null, recNone = null;
    Object.keys(out.defs).forEach(k => {
      const d = out.defs[k];
      Object.keys(d.groups).forEach(g => {
        hs.forEach(h => {
          const m = d.groups[g][h];
          if (!m || m.mean == null || !bm[h] || bm[h].mean == null) return;
          m.vsIndex = round1(m.mean - bm[h].mean);
          /* 自检：vsIndex 与 exc + theme **并不恒等** —— exc 是"逐日等权"（每天一样重），
           * vsIndex 是混合池化（每个股票日一样重），差 = 组内日间样本数不均。
           * 实测：对照组(n≈8.5万)≈0，n≥1000 的组 ≤0.07pp，最小分组(n=39) 0.27pp。
           * 摆出来（同级残差/净胜率自检）：这个差一旦变大，说明对齐或权重出了问题。 */
          if (m.exc != null && ix.theme[h] != null) {
            const gap = Math.abs(m.vsIndex - (m.exc + ix.theme[h]));
            if (gap > rec) { rec = gap; recAt = k + "/" + g + "@" + h + "日"; }
            if (m.n >= 1000 && gap > recBig) { recBig = gap; recBigAt = k + "/" + g + "@" + h + "日"; }
            if (g === "none" && h === hs[0]) recNone = gap;
          }
        });
      });
    });
    ix.reconcile = { max: round(rec, 3), at: recAt, maxBig: round(recBig, 3), bigAt: recBigAt,
      none: recNone == null ? null : round(recNone, 3),
      why: "exc 逐日等权、vsIndex 混合池化 → 差＝组内日间样本数不均。全池对照组应≈0，n≥1000 的对应 ≤0.1pp；" +
        "差变大就是对齐或权重的信号（不是噪声，别忽略）" };
  }
  /* raw 只给测试/变体对照做"面板榜单 == 真实榜单"的一致性核对，不进数据包。
   * `sel` 用与 pickDay 同一个 selectTop（含环节上限）—— 只比 score 前 10 会把
   * "被环节上限挤掉"的差异算进"变体差异"，那是两条规则混在一起。 */
  if (o.raw === true) out.raw = days.map(d => ({ i: d.i,
    codes: d.rows.slice(0, 10).map(r => r.code),
    sel: selectTop(d.rows, SPLIT_DEFS[0].top).map(r => r.code),
    top30: d.rows.slice(0, 30).map(r => r.code) }));
  RowStore.release(days, ctx);                       /* L5：报告只留标量/码表，列存到此释放（缓存开着时由缓存所有者释放） */
  return out;
}
/* ============================================================================
 * 合成因子的**组合层**检验 —— 这一条是本轮最重要的方法学修正。
 *
 * 为什么 IC 不够：`compositeIC` 在 1 日上给出 IC +0.048（t=2.76、145 个独立窗口），
 * 看起来是这个项目第一个"显著为正"的信号。但**把它做成每日 top10 组合后，日级超额是负的**。
 * 原因：IC 衡量的是**整条排序**，正 IC 可以由分布中段贡献，极端头部（前 1.7%）另有动力学。
 * 所以"IC 显著"绝不能当成"选出来的票能赚"。
 *
 * 第二条修正：**t 必须按日算**。同一天里 10 只票的收益高度相关，按股票日当独立样本
 * 会把 t 高估好几倍（实测 h=5：股票日 t=2.36 → 日级 t=1.46）。
 * 这与本项目"日级配对"那条纪律是同一个理由。
 * ==========================================================================*/
function screenPortfolio(ctx, opts) {
  const o = opts || {};
  const HS = (o.horizons || [1, 3, 5]).slice().sort((a, b) => a - b);
  const topN = o.topN || 10;
  const built = o.days || panelDays(ctx, { horizons: HS });
  if (built.error) return { error: built.error };
  const byKey = {}; IC_FACTORS.forEach(f => { byKey[f.key] = f; });
  /* ⚠ 方向未定 / 明确标了 noComposite 的候选**不进合成**：合成的前提是"方向对且两半段同号"，
   * 把一条正在被检验（或已知与设计方向相反）的因子等权并进去，等于用未定的东西污染既有读数，
   * 而且会让上一轮报过的合成数字悄悄变化。 */
  const keys = o.keys || Object.keys(byKey).filter(k => k.indexOf("x_") === 0 && !byKey[k].noComposite);
  const comps = keys.map(k => byKey[k]).filter(Boolean);
  if (comps.length < 2) return { error: "可用分量不足 2 个" };
  const minK = o.minK || Math.max(2, Math.ceil(comps.length * 0.6));
  const WT = o.weights || null;   /* ★ 阶段 C：可选权重（键→权重）；不传 ⇒ w=1 ⇒ 与旧式**逐字等价** */
  /* ★ 加权口径等价门槛：`minK` 数的是**分量个数**，加权后 `cnt[i]` 是**权重和** ⇒ 直接比会让每一行落空（实测 3 分量权重和 1.0 < minK 2 ⇒ `days:0` 出空表）。不传权重时 `need === minK`，逐字不变。 */
  const need = (WT ? comps.reduce((a, f) => a + ((WT[f.key] != null) ? WT[f.key] : 1), 0) / comps.length : 1) * minK;
  const isNum = v => v != null && isFinite(v);
  const MID = Math.floor(built.days.length / 2);
  const sc = built.days.map(d => {
    const rows = d.rows, n = rows.length;
    const sum = new Array(n).fill(0), cnt = new Array(n).fill(0);
    comps.forEach(f => {
      const vals = rows.map(r => r[f.field]);
      const idx = []; vals.forEach((v, i) => { if (isNum(v)) idx.push(i); });
      if (idx.length < 8) return;
      const rk = avgRanks(idx.map(i => vals[i]));
      const wt = (WT && WT[f.key] != null) ? WT[f.key] : 1;
      idx.forEach((i, j) => {
        let nm = (rk[j] - 0.5) / idx.length;
        if (f.sign < 0) nm = 1 - nm;
        sum[i] += nm * wt; cnt[i] += wt;
      });
    });
    return rows.map((r, i) => (cnt[i] >= need ? sum[i] / cnt[i] : null));
  });
  /* 逐日"top-N 的当日均值超额"序列 —— **唯一实现**：整段统计与 `daily`（判据③的抽稀源）都读它，
   * 也只扫一遍面板。⚠ 每项带日序号 `i`：调用方按 `i ≥ 切点` 切留出段才严格对位
   * （`full.t` 是**日级** t，h>1 时相邻窗口高度重叠 ⇒ 系统性高估）。 */
  const dailyRaw = {};
  HS.forEach(h => { dailyRaw[h] = []; });
  const holdFrom = (o.holdFrom == null) ? null : o.holdFrom, dailyHold = {};
  HS.forEach(h => { dailyHold[h] = []; });
  for (let di = 0; di < built.days.length; di++) {
    const s = sc[di]; if (!s) continue;
    const d = built.days[di];
    /* 取行只此一处（`picks_toprows`）：整段统计、逐日序列、`--stage=combo` 的口径对拍
     * 读的是**同一份**选行逻辑 ⇒ 不会因 tie-break 改动而互相分叉。 */
    const picked = TopRows.topRowsOf(d.rows, s, topN, HS[0]);
    HS.forEach(h => {
      const v = picked.rows.map(x => x["e" + h]).filter(isNum);
      if (v.length < 3) return;
      const rec = { i: d.i, v: v.reduce((a, x) => a + x, 0) / v.length };
      dailyRaw[h].push(rec);
      if (holdFrom != null && d.i >= holdFrom) dailyHold[h].push(rec);
    });
  }
  const midI = (built.days[MID] || {}).i;
  /* ★ 常驻守卫：`full/h1/h2` 报出的每一个数都必须**由 `dailyRaw[h]` 现算**（不许另走一条路）。
   * 判据与 `tools/formulas_eval.js --stage=combo` 的逐列对拍**同一个口径**（日级均值/日级 t/天数/窗口数），
   * 只是这里自己查自己 —— 所以它抓的是"序列与报数分家"，抓不到"取行逻辑被换掉"（那由别处的对拍抓）。 */
  const statOf = (h, sel) => {
    const st = statsOf(dailyRaw[h].filter(sel).map(x => x.v));
    return { days: st.n, mean: round1(st.mean),
      t: (st.n > 1 && st.std > 0) ? round(st.mean / (st.std / Math.sqrt(st.n)), 2) : null,
      indep: Math.floor(st.n / h) };
  };
  const full = {}, h1 = {}, h2 = {};
  HS.forEach(h => { full[h] = statOf(h, () => true); h1[h] = statOf(h, x => x.i < midI); h2[h] = statOf(h, x => x.i >= midI); });
  const rows = HS.map(h => ({ h: h, full: full[h], h1: h1[h], h2: h2[h],
    bothPositive: (h1[h].mean != null && h2[h].mean != null && h1[h].mean > 0 && h2[h].mean > 0),
    sameSign: (h1[h].mean != null && h2[h].mean != null &&
      Math.sign(h1[h].mean) === Math.sign(h2[h].mean)) }));
  if (!o.days) RowStore.release(built.days, ctx);    /* L5：本次自建面板，返回前释放列存 */
  return { keys: comps.map(f => f.key), labels: comps.map(f => f.label), minK: minK, topN: topN, weighted: !!WT,
    days: built.days.length, rows: rows,
    /* ★ 判据 ③（非重叠 |t|）只能由**逐日序列**抽稀算出来 —— 见 `dailyRaw` 的注释。
     * 形状 `{ [h]: [{i, v}, …] }`；传了 `holdFrom`（留出段首日的日序号）才有 `dailyHold`（已切好）。
     * 默认**返回空对象**是有意的：不额外给 memo 里的返回值加体积。 */
    daily: dailyRaw, dailyHold: dailyHold,
    /* ★ "IC 显著但组合不行"这件事本身要写进结论，否则下一个人会重犯 */
    note: "★ 合成因子的**组合层**检验：IC 正不代表选出的票能赚（IC 由分布中段贡献），" +
      "而且 t 必须按**日**算（同日 10 只高度相关，按股票日算会把 t 高估数倍）。" +
      (WT ? " ⚠ 本次是**加权**合成（`weights` 入参）：权重必须只从**训练段**算 —— 用全样本 IC 定权再留出检验就是自己给自己判卷。" : "") };
}
/* ★ 晋级检验（`promotionCheck`）已于 2026-10-03 拆到 `picks_promote.js` —— 见该文件抬头。
 *   本模块只**转发同一个对象**（`Promote.promotionCheck`），好让 `picks_build`/`picks_cli`/宿主
 *   的既有调用点与 `test/test_picks_split.js` 的 SPLIT 表一行都不用改；
 *   它自己的依赖（`CFG`/`factorIC`/`panelDays`/`screenIC`/`IC_FACTORS`/`statsOf`…）由**宿主**注入。
 *   判据：`Panel.promotionCheck === Promote.promotionCheck`（同一对象，不是两份拷贝）。 */

/* 接线自检用的只读探针：当前生效的注入项。
 * 用它证明**两阶段注入真的生效**（宿主补注之后 `injected().factorIC` 必须 === 宿主那个包装版），
 * 而不是"看起来能跑"。见 `archive/dev-scripts/_p2_15_smoke.js`。 */
function injected() { return { CFG: CFG, factorIC: factorIC }; }

module.exports = { init, injected, SPLIT_H, SPLIT_DEFS, SPLIT_GROUPS, winNetOf, panelReport, screenPortfolio, promotionCheck };
