/* =============================================================================
 * picks_plans.js — 仓位 / 成本 / 粘性 方案族（P2 第 8 步从 picks_core.js 拆出，482 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `costPlan`      往返成本方案（不同持有期/换手下的成本敏感度）
 *   `shortHoldGate` 短线持有的门槛判定（"这票能不能拿 N 天"的取舍函数）
 *   `stickyPlan`    换手粘性方案（名单换手率 × 成本侵蚀）
 *   `capPlan`       容量/上限方案（按成交额与流通盘算可承载资金）
 *
 * 为什么这么切：`node tools/picks_split_plan.js --group=costPlan,capPlan,stickyPlan,shortHoldGate` 量出
 *   「② 需要注入的顶层函数 = 11、③ 模块级常量 = CFG + statsOf、③b 外部模块函数 = round/round1」。
 *   这四个函数是**同一个问题的四个面**（"这份名单在成本/换手/容量上能不能真做"），而且
 *   组外只有两处引用（`buildPack` 与 `refresh`），靠**同名别名**就能一个调用点都不动。
 *
 * ★ 依赖注入（本模块是注入最多的一个：② 的 11 项 + `CFG`，共 12）：
 *   它们都是**核心的大函数/通用小工具**（`panelDays`/`panelReport`/`scoreAt` 是引擎本体，
 *   `selectTop`/`profileOf`/`gatesOf`/`lockedAt`/`midAdmission`/`chainFamilyOf`/`round2`/`fmtPctAny`
 *   被 core 里其它十几处共用）—— 把它们搬进"方案"模块会让本模块变成引擎的工具箱，
 *   所以这里选择**注入**而不是搬走：边界是"方案留在这里，引擎与通用工具留在 core"。
 *   ③ 里 `statsOf`（`backtest_core`）与 ③b 的 `round`/`round1`（`picks_stats`）由本模块自己 require。
 *
 * ⚠ **两阶段注入**：`panelReport` 在 core 里被 `memoWrap` **重新赋值**（结果级缓存）。
 *   本模块若只拿早期那份（未包装）就会绕过缓存 —— 方案族正好在 `buildPack` 的主路径上，
 *   丢掉命中＝重复算面板（几十秒级）。所以 core 在 memo 接线之后会**再调一次 `init({panelReport})`**
 *   把包装后的版本换进来；`init` 是**合并式**的（只覆盖传入的键，然后校验 11 个依赖都到位）。
 * ==========================================================================*/
"use strict";
const BTStats = require("./backtest_stats.js");   /* ★ 统计原语是零依赖叶子：不再反向 require backtest_core（那会成加载期环） */
const Stats = require("./picks_stats.js");
const RowStore = require("./rowstore.js");         /* ★ L5：计划算完即释放列存 */

const statsOf = BTStats.statsOf;
const round = Stats.round, round1 = Stats.round1;

/* 11 个注入项（由宿主 `picks_core.js` 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null, panelDays = null, panelReport = null, scoreAt = null, lockedAt = null,
  gatesOf = null, selectTop = null, profileOf = null, midAdmission = null,
  chainFamilyOf = null, round2 = null, fmtPctAny = null;

const REQUIRED = ["CFG", "panelDays", "panelReport", "scoreAt", "lockedAt", "gatesOf",
  "selectTop", "profileOf", "midAdmission", "chainFamilyOf", "round2", "fmtPctAny"];
/* 注入项 → 当前值的取值器：搬过来的代码用的是**裸标识符**（`panelDays(...)`），
 * 所以这里必须有同名的 `let` 绑定；校验时用这张表取当前值（`module.exports` 导出的是四个方案函数，不是依赖）。 */
const depValue = {
  CFG: () => CFG, panelDays: () => panelDays, panelReport: () => panelReport, scoreAt: () => scoreAt,
  lockedAt: () => lockedAt, gatesOf: () => gatesOf, selectTop: () => selectTop, profileOf: () => profileOf,
  midAdmission: () => midAdmission, chainFamilyOf: () => chainFamilyOf, round2: () => round2, fmtPctAny: () => fmtPctAny,
};

function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  if (deps.panelDays) panelDays = deps.panelDays;
  if (deps.panelReport) panelReport = deps.panelReport;      /* ← memo 接线后会再注入一次（包装版） */
  if (deps.scoreAt) scoreAt = deps.scoreAt;
  if (deps.lockedAt) lockedAt = deps.lockedAt;
  if (deps.gatesOf) gatesOf = deps.gatesOf;
  if (deps.selectTop) selectTop = deps.selectTop;
  if (deps.profileOf) profileOf = deps.profileOf;
  if (deps.midAdmission) midAdmission = deps.midAdmission;
  if (deps.chainFamilyOf) chainFamilyOf = deps.chainFamilyOf;
  if (deps.round2) round2 = deps.round2;
  if (deps.fmtPctAny) fmtPctAny = deps.fmtPctAny;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_plans.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init；panelReport 需在 memoWrap 之后补注一次）");
  return module.exports;
}


/* ============================================================================
 * 成本侧作战计划：换手率 + 「最优持有期」曲线
 *
 * 为什么下一步是这个（承接因子筛选的结论）：11 个候选因子全部卡在成本这一关 ——
 * 信号强度 0.04–0.13% vs 往返成本 0.30%。既然找不到更强的信号，能动的就只有**成本**：
 *   成本/次是固定的（0.30%），但**成本/天 = 0.30% ÷ 持有天数**。
 * 所以问题变成：**毛超额/天 随持有期怎么变？净超额/天 在哪个持有期最大？**
 *
 * ★ 口径说明（这一条决定了这张表能不能信）：
 *   · 同一批"入选股票日"上取不同前瞻期限的**超额**（减当日全池均值），再减一次往返成本，
 *     得到"每笔的净收益"；除以持有天数就是**净/天** —— 只有它能跨持有期比较。
 *   · 毛/天 = 超额 ÷ 天数。如果毛/天随持有期**衰减**，说明信号集中在前几天；
 *     如果**递增**，说明前几天本来就是负的（本项目实测 3 日 −0.18% → 20 日 +0.23%，
 *     属于后者）。
 *   · t 按**日**算（每日组合均值构成序列），并给前后半段 —— 与前几轮同一套判据。
 * ==========================================================================*/
function costPlan(ctx, opts) {
  const o = opts || {};
  const HS = (o.horizons || [1, 2, 3, 5, 10, 20]).slice().sort((a, b) => a - b);
  const topN = o.topN || 10;
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const days = o.days || panelDays(ctx, { horizons: HS, top: topN });
  if (days.error) return { error: days.error };
  const D = days.days, MID = Math.floor(D.length / 2);
  const isNum = v => v != null && isFinite(v);

  /* ① 换手率：相邻两日的入选集合重叠多少（含环节上限，与实盘同一套 selectTop） */
  let sumChanged = 0, nPairs = 0, noChange = 0, fullChange = 0;
  const dist = {};
  for (let i = 1; i < D.length; i++) {
    const a = selectTop(D[i - 1].rows, topN).map(r => r.code);
    const b = selectTop(D[i].rows, topN).map(r => r.code);
    const sb = {}; b.forEach(c => { sb[c] = 1; });
    const keep = a.filter(c => sb[c]).length;
    const changed = a.length - keep;
    sumChanged += changed; nPairs++;
    dist[changed] = (dist[changed] || 0) + 1;
    if (changed === 0) noChange++;
    if (changed === a.length) fullChange++;
  }
  const avgChanged = nPairs ? sumChanged / nPairs : null;
  /* 隐含持有期 = topN ÷ 每日替换只数（与退出规则模拟出的 2.70 天是两个不同的量，
   * 一个问"名单多久换一次"，一个问"一笔交易能活多久"；两个都要报，避免互相冒充） */
  const impliedHold = (avgChanged && avgChanged > 0) ? topN / avgChanged : null;

  /* ② 逐期限的毛/净与日级 t */
  const rows = HS.map(h => {
    const key = "e" + h;
    const dailyAll = [], daily1 = [], daily2 = [];
    D.forEach((d, di) => {
      const sel = selectTop(d.rows, topN);
      const v = sel.map(r => r[key]).filter(isNum);
      if (v.length < 3) return;
      const m = v.reduce((a, x) => a + x, 0) / v.length;
      dailyAll.push(m);
      (di < MID ? daily1 : daily2).push(m);
    });
    const st = statsOf(dailyAll), s1 = statsOf(daily1), s2 = statsOf(daily2);
    const t = (st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    const gross = st.mean, net = st.mean == null ? null : st.mean - cost;
    return { h: h, days: st.n, indep: Math.floor(st.n / h),
      gross: round1(gross), grossPerDay: gross == null ? null : round1(gross / h),
      net: round1(net), netPerDay: net == null ? null : round1(net / h),
      t: round(t, 2), h1: round1(s1.mean), h2: round1(s2.mean),
      indepHalf: Math.floor((st.n / 2) / h),
      bothPositive: (s1.mean != null && s2.mean != null && s1.mean > 0 && s2.mean > 0) };
  });
  const best = rows.filter(r => r.netPerDay != null).slice()
    .sort((a, b) => b.netPerDay - a.netPerDay)[0] || null;
  /* 两种口径的成本/天 —— **它们不是同一件事，实测差 2.3 倍**，必须并排报：
   *   ① 照名单调仓：每日替换 avgChanged 只 → 成本/天 = avgChanged/topN × 往返成本
   *   ② 按退出规则持有：成本/天 = 往返成本 ÷ 实测持有天数（来自退出规则模拟）
   * 差在哪：名单换手问"排序变了多少"，交易存活问"一笔能拿多久"。只有按退出规则持有，
   * 才真的把成本压到 ②；照着名单每天调仓会付出 ①。 */
  const costList = (avgChanged == null) ? null : round1(avgChanged / topN * cost);
  const ex = (o.exitDays != null) ? { days: o.exitDays } : (function () {
    try { return panelReport(ctx, Object.assign({}, o)).defs.top10.groups["new"].exit; }
    catch (e) { return null; }
  })();
  const costHold = (ex && ex.days > 0) ? round1(cost / ex.days) : null;
  if (!o.days) RowStore.release(days, ctx);          /* L5：计划只留标量/名单，列存到此释放 */
  return {
    topN: topN, cost: round1(cost), days: D.length, horizons: HS,
    turnover: { avgChanged: round1(avgChanged), noChangeDays: noChange, fullChangeDays: fullChange,
      pairs: nPairs, dist: dist, impliedHold: impliedHold == null ? null : round1(impliedHold),
      costPerDayList: costList, costPerDayHold: costHold, exitDays: ex ? ex.days : null,
      note: "两个持有期口径**不是同一件事**：隐含持有期 " + (impliedHold == null ? "—" : round1(impliedHold)) +
        " 天问的是「排行榜多久换一次」，退出规则实测 " + (ex ? ex.days : "—") +
        " 天问的是「一笔交易能活多久」。" + (costList != null && costHold != null
          ? "照名单每天调仓的成本/天 = " + costList + "%，按退出规则持有则是 " + costHold + "% —— **差 " +
            (costHold > 0 ? round1(costList / costHold) : "—") + " 倍**。这本身就是一条操作纪律：" +
            "拿住直到退出条件触发，不要跟着名单每天换。"
          : "") },
    rows: rows, best: best,
    /* 结论**由数字生成**，而且**必须过窗口门槛** —— 20 日档净/天看着最好，但只有 6 个独立窗口，
     * 按本项目原则四（判据的功效也取决于样本量）它只能报点估计，不能当结论。 */
    verdict: (function () {
      if (!best) return { pass: false, text: "样本不足" };
      const judgeable = rows.filter(r => r.indep >= 12 && r.netPerDay != null);
      const ok = judgeable.filter(r => r.netPerDay > 0 && r.bothPositive);
      if (ok.length) {
        const b2 = ok.slice().sort((a, b) => b.netPerDay - a.netPerDay)[0];
        return { pass: true, best: b2.h, text: "持有 " + b2.h + " 日档：净/天 " + b2.netPerDay +
          "%（毛/天 " + b2.grossPerDay + "%），前后半段都为正，且独立窗口 " + b2.indep + " ≥ 12 —— 可判" };
      }
      const weak = rows.filter(r => r.netPerDay != null && r.netPerDay >= 0 && r.indep < 12);
      const jd = judgeable.slice().sort((a, b) => a.h - b.h);
      return { pass: false, best: best.h,
        text: "**成本侧方向对、但幅度不够**：窗口足够的档位（" +
          jd.map(r => r.h + "日").join(" / ") + "，独立窗口 " +
          jd.map(r => r.indep).join(" / ") + "）净/天 从 " + jd[0].netPerDay + "% 一路改善到 " +
          jd[jd.length - 1].netPerDay + "%（**成本摊薄确实在起作用**），但**从未转正**" +
          (weak.length ? "；唯一非负的是 " + weak.map(r => r.h + "日（净/天 " + r.netPerDay +
            "%，但只有 " + r.indep + " 个独立窗口 → **不可判**）").join("、") : "") +
          "。⇒ 还差多少是**可算的**：最好的可判档位是 " + jd[jd.length - 1].h + " 日，净/天 " +
          jd[jd.length - 1].netPerDay + "%，" +
          "即**毛/天 需要再提高 " + Math.abs(jd[jd.length - 1].netPerDay) + " 个百分点**才能打平。" +
          "在当前因子集下这做不到（因子筛选那一轮已把日线可得的方向筛完）。" };
    })(),
    note: "口径：同一批入选股票日上取不同前瞻期限的**池内超额**（减当日全池均值），再减一次往返成本 " +
      cost + "% 得每笔净收益，除以天数得净/天。t 按日算，并给前后半段。" +
      "★ 窗口不够的档位只能报点估计（原则四），不许当结论。"
  };
}

/* ============================================================================
 * 短线「持有纪律」（2026-09-25 用户拍板做成可执行纪律）
 *
 * 要回答的问题是：**每天照着名单换仓，还是拿住直到退出条件触发？**
 * 这不是偏好问题 —— 两种实操的成本差 2.3 倍，是可以算的：
 *
 *   | 实操 | 持有 | 成本/天 | 依据 |
 *   |---|---|---|---|
 *   | 照名单每天调仓 | 隐含 **1.19 天**（每日替换 8.39/10） | **0.25%** | `costPlan` 实测 |
 *   | 拿住到退出条件触发 | 实测 **2.70 天**（−4%/+8%/破 MA5/满 5 日） | **0.11%** | 退出规则模拟 |
 *
 * ⚠ **两种实操在当前因子上都是亏的**，纪律只是让你亏得慢：
 *   照名单调仓 = 毛/天 0.01%（1 日档）− 0.25% ≈ **−0.24%/天**
 *   拿住到退出   = 毛/天 0.02%（3 日档）− 0.11% ≈ **−0.09%/天**
 *   差 ≈ **2.7 倍**。所以文案必须写成「少亏」而不是「能赚」—— 这与开仓闸门用的是同一条诚实标准。
 *
 * 它**不改分数、不改名单、不改门槛**，只给一条可执行的操作约束：
 *   ① 已建仓的票**不因为"今天掉出名单"而卖出**；离场只由退出条件触发；
 *   ② 反过来，加仓要按开仓闸门（`shortOpenGate`）来判，不因为"今天又进榜了"就加。
 *
 * 依据（唯一记录处：`costPlan`）：`turnover.avgChanged` / `turnover.impliedHold` /
 * `turnover.exitDays` / `turnover.costPerDayList` / `turnover.costPerDayHold`。
 * ==========================================================================*/
function shortHoldGate(cost, A) {
  const c = cost && !cost.error ? cost : null;
  if (!c) return { error: "成本侧计划不可用（costPlan 缺失）" };
  const t = c.turnover || {};
  const exits = (c.rows || []);                                    // 逐期限的毛/净与窗口数
  /* 毛/天取**可判档位里最好的一档**（与 costPlan 的 conclusion 同一取法，不另立口径） */
  const judgeable = exits.filter(r => r.indep >= 12 && r.grossPerDay != null);
  const bestByHorizon = judgeable.length
    ? judgeable.slice().sort((a, b) => (b.grossPerDay - a.grossPerDay))[0]
    : null;
  const grossPerDay = bestByHorizon ? bestByHorizon.grossPerDay : null;
  const grossH = bestByHorizon ? bestByHorizon.h : null;
  const listCost = t.costPerDayList, holdCost = t.costPerDayHold;
  const netList = (grossPerDay == null || listCost == null) ? null : round2(grossPerDay - listCost);
  const netHold = (grossPerDay == null || holdCost == null) ? null : round2(grossPerDay - holdCost);
  const gain = (netList == null || netHold == null || netList === 0) ? null : round2(netHold - netList);
  const ratio = (listCost != null && holdCost) ? round1(listCost / holdCost) : null;
  const toBreakEven = (holdCost == null || grossPerDay == null) ? null : round2(holdCost - grossPerDay);
  return {
    enforce: true,
    rules: [
      "已建仓的票**不因为「今天掉出名单」而卖出** —— 离场只由退出条件触发（止损 / 止盈 / 跌破均线 / 到期）。",
      "加仓按**开仓闸门**（shortOpenGate）判，不因为「今天又进榜了」就加。",
      "退出条件（与 CFG.PROFILES.short.hold 同源）：硬止损 −4% / 止盈 +8% / 收盘跌破 MA5 / 持有满 5 个交易日。"
    ],
    listDiscipline: { hold: t.impliedHold, turnoverPerDay: t.avgChanged, topN: c.topN,
      costPerDay: listCost, netPerDay: netList,
      note: "照名单每天调仓：隐含持有 " + t.impliedHold + " 天（每日替换 " + t.avgChanged + "/" + c.topN + "）" },
    holdDiscipline: { hold: t.exitDays, costPerDay: holdCost, netPerDay: netHold,
      exitRule: "5 日内：硬止损 −4% / 止盈 +8% / 收盘跌破 MA5 / 到期平仓",
      note: "拿住直到退出条件触发：实测持有 " + t.exitDays + " 天" },
    grossPerDay: grossPerDay, grossHorizon: grossH,
    /* ★ 只发**结构化数字**，不发拼好的长句：界面自己拼（省数据包体积）。
     *   判据与阈值仍然只在后端定义一次，前端不许重算 `netHold > 0` 这类判断的**含义**。 */
    saving: { perDay: gain, ratio: ratio, listCost: listCost, holdCost: holdCost,
      netList: netList, netHold: netHold, toBreakEven: toBreakEven },
    pass: (netHold != null && netHold > 0),
    /* 结论要点：**两种实操当前都是亏的**，纪律只是让你亏得慢 —— 这一条必须随数据下发，
     * 不能让界面自己"看起来不错"地解读。 */
    caveat: "两种实操当前都是亏的（净/天 " + netList + "% 对 " + netHold + "%），" +
      "差异来自成本不是来自选股；要转正需毛/天再提高 " + (toBreakEven == null ? "—" : toBreakEven) +
      " 个百分点，因子筛选那轮已把日线可得的方向筛完 ⇒ 当前做不到。所以它是**减损纪律**，不是盈利策略。",
    evidence: { cost: c.cost, listCostPerDay: listCost, holdCostPerDay: holdCost, exitDays: t.exitDays,
      impliedHold: t.impliedHold,
      bestJudgeable: bestByHorizon ? { h: bestByHorizon.h, grossPerDay: bestByHorizon.grossPerDay, indep: bestByHorizon.indep } : null }
  };
}

/* ============================================================================
 * 换手粘性实验（意见书 P1-2）—— **只测量，不改默认**
 *
 * 要回答的问题：把"仍在名次带内的老面孔"优先留任，能不能在不明显损失选股质量的前提下
 * 把**每日替换只数**降下来？
 *
 * ★ 必须先说清一件事，否则这个实验会被误读：
 *   **名单换手 ≠ 交易换手。** 按退出规则持有的人根本不跟着名单换仓 ——
 *   上一轮已实测：照名单调仓 0.25%/天 vs 按退出规则持有 0.11%/天（差 2.3 倍）。
 *   所以"降名单换手"省下的钱，**只对"照名单调仓"这种实操有效**。
 *   这也是本实验的结论必须带上前提的原因。
 *
 * 判据两项都**预注册**在 CFG.STICKY 里（名次带 1.5×top、降幅 ≥20% 且 净效应/天 > 0），
 * 不做 band 的网格搜索 —— 在同一段数据上挑最优 band 就是过拟合。
 * ==========================================================================*/
function stickyPlan(ctx, opts) {
  const o = opts || {};
  const topN = o.topN || CFG.top;
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const H = o.mainH || profileOf(o).mainH;                 // 主口径（短线 3 日）
  const built = o.days || panelDays(ctx, { horizons: [1, 3, 5], top: topN });
  if (built.error) return { error: built.error };
  const D = built.days;
  const band = o.stickyBand || Math.ceil(topN * CFG.STICKY.bandMult);
  const isNum = v => v != null && isFinite(v);

  /* 逐日**顺序**模拟：sticky 的选中集合依赖前一日 → 路径依赖，不能按天独立算。
   * bnd = 名次带（null 表示不用粘性，即现行口径）。 */
  const run = (useSticky, bnd) => {
    let prev = null;
    const picked = [];
    D.forEach(d => {
      const sel = selectTop(d.rows, topN,
        (useSticky && prev) ? { stickySet: prev, stickyBand: bnd } : null);
      picked.push(sel);
      prev = new Set(sel.map(r => r.code));
    });
    let sumChanged = 0, nPairs = 0, noChange = 0, fullChange = 0;
    for (let i = 1; i < picked.length; i++) {
      const a = picked[i - 1].map(r => r.code), b = picked[i].map(r => r.code);
      const sb = {}; b.forEach(c => { sb[c] = 1; });
      const changed = a.length - a.filter(c => sb[c]).length;
      sumChanged += changed; nPairs++;
      if (changed === 0) noChange++;
      if (changed === a.length) fullChange++;
    }
    const avgChanged = nPairs ? sumChanged / nPairs : null;
    const daily = [];
    picked.forEach(sel => {
      const v = sel.map(r => r["e" + H]).filter(isNum);
      if (v.length >= 3) daily.push(v.reduce((a, x) => a + x, 0) / v.length);
    });
    const st = statsOf(daily), mid = Math.floor(daily.length / 2);
    const m1 = statsOf(daily.slice(0, mid)).mean, m2 = statsOf(daily.slice(mid)).mean;
    const t = (st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    return {
      avgChanged: round1(avgChanged), noChangeDays: noChange, fullChangeDays: fullChange, pairs: nPairs,
      impliedHold: (avgChanged && avgChanged > 0) ? round1(topN / avgChanged) : null,
      costPerDayList: avgChanged == null ? null : round1(avgChanged / topN * cost),
      days: st.n, exc: round1(st.mean), excPerDay: st.mean == null ? null : round1(st.mean / H),
      netPerDay: st.mean == null ? null : round1((st.mean - cost) / H),
      t: round(t, 2), h1: round1(m1), h2: round1(m2)
    };
  };
  const base = run(false), stk = run(true, band);

  /* ★ 敏感性扫描：**只作诊断，不许据此挑参数**。
   *   预注册的 band 只有 1.5×top 一个；这里把多个 band 的换手/超额一并打出来，
   *   是为了回答"这条路到底有没有量级"，而不是为了在曲线上挑最优点 ——
   *   在同一段数据上挑 band 就是过拟合，本项目一贯拒绝。
   *   判据 `pass` **只由预注册的那个 band 决定**，与扫描无关。 */
  const sweepBands = (o.sweepBands || [10, 15, 20, 30, 50]).filter(b => b > 0);
  const sweep = sweepBands.map(b => {
    const r = (b === band) ? stk : run(true, b);
    return { band: b, preregistered: b === band, avgChanged: r.avgChanged,
      impliedHold: r.impliedHold, costPerDayList: r.costPerDayList, exc: r.exc,
      netPerDay: r.netPerDay,
      cutPct: (base.avgChanged && base.avgChanged > 0 && r.avgChanged != null)
        ? Math.round((1 - r.avgChanged / base.avgChanged) * 1000) / 10 : null };
  });

  /* 三个分量（都报，别只报一个"结论"）：
   *   ① 换手降幅 —— 省成本   ② 选股质量差（每笔 H 日超额）—— 可能亏掉收益
   *   ③ 净效应/天 = ②÷H + ①省下的成本/天   ← 只有它同时含两边 */
  const cut = (base.avgChanged && base.avgChanged > 0)
    ? Math.round((1 - stk.avgChanged / base.avgChanged) * 1000) / 1000 : null;
  const excDelta = (base.exc != null && stk.exc != null) ? round1(stk.exc - base.exc) : null;
  const costSaved = (base.costPerDayList != null && stk.costPerDayList != null)
    ? round1(base.costPerDayList - stk.costPerDayList) : null;
  const netEffectPerDay = (excDelta == null || costSaved == null) ? null
    : round1(excDelta / H + costSaved);
  const pass = cut != null && cut >= CFG.STICKY.minCut && netEffectPerDay != null && netEffectPerDay > 0;
  /* 扫描里"降幅首次够格"的最窄 band —— 只用于**说明这条路在哪才开始有量级**，
   * 不作为参数建议（它是同一段数据上挑出来的） */
  const bite = sweep.filter(s => s.cutPct != null && s.cutPct >= CFG.STICKY.minCut * 100)
    .sort((a, b) => a.band - b.band)[0] || null;

  if (!o.days) RowStore.release(built.days, ctx);    /* L5：粘性报告只留统计量 */
  return {
    topN: topN, mainH: H, band: band, cost: round1(cost), panelDays: D.length,
    params: CFG.STICKY, base: base, sticky: stk,
    effect: { cutPct: cut == null ? null : Math.round(cut * 1000) / 10,
      excDelta: excDelta, costSavedPerDay: costSaved, netPerDay: netEffectPerDay },
    pass: pass,
    biteBand: bite ? bite.band : null,
    verdict: pass
      ? "粘性版**降低了换手且净效应为正**（替换 " + base.avgChanged + " → " + stk.avgChanged +
        " 只/日、成本/天 −" + costSaved + "pp；每笔超额差 " + excDelta + "pp）→ " +
        "**建议作为「照名单调仓」场景的选项**，但不改默认排序。"
      : "粘性版**不采纳**：" + (cut == null ? "换手无法比较" :
        cut < CFG.STICKY.minCut ? "换手只降了 " + (Math.round(cut * 1000) / 10) + "%（门槛 " +
          (CFG.STICKY.minCut * 100) + "%）" :
        "净效应/天 " + netEffectPerDay + " ≤ 0（省下的成本被选股质量的下滑吃掉了）") +
        (bite ? "。★ 但扫描说明这条路**有量级**：要到 band≈" + bite.band + "（= " +
          Math.round(bite.band / topN * 10) / 10 + " × top）才降 " + bite.cutPct + "% —— " +
          "那已不是「边际留任」，而接近一条「跌出前 N 才换」的**退出规则**（与现有的 MA5/止损退出是两套东西）。" +
          "该 band 是在**同一段数据**上扫出来的，按本项目原则**不能据此采用**；" +
          "下一轮若要试，必须先在另一段样本上把 band 预注册。" : ""),
    /* 这一条必须和结论同时出现，否则会被当成"免费降成本" */
    caveat: "**名单换手 ≠ 交易换手**：按退出规则持有的人（实测 0.11%/天）本来就不跟名单换仓，" +
      "本实验省下的成本对他为零。只有实操是「照名单每天调仓」（0.25%/天）时，这个降幅才值钱。",
    note: "口径：面板 " + D.length + " 天 · 逐日顺序模拟（粘性有路径依赖）· 收益用池内超额 e" + H +
      "，t 按日算。名次带 " + band + "（= " + CFG.STICKY.bandMult + " × top" + topN + "），" +
      "参数预注册、未做网格搜索。",
    /* ★ 敏感性扫描 —— 摆放位置与措辞都是为了让它**不被当成选参数的依据** */
    sweep: sweep,
    sweepNote: "★ 上表**只作诊断**：预注册的 band 只有 " + band + " 一个（已标 preregistered）。" +
      "把扫描里换手最低的那一行挑出来当参数，就是在同一段数据上做网格寻优 —— 本项目一贯拒绝。" +
      "这张表的用途只有一个：判断「降名单换手」这条路**有没有量级**。"
  };
}

/* ============================================================================
 * 组合约束粒度开关的 A/B 实测（审计 D2 的处置）
 *
 * 问题：`maxPerSeg=2` 按**精确环节串**计，而同一产业链被拆成多个子环节名
 * （`游戏-研发/发行` | `游戏-平台/运营` …）→ 一条产业链可占 2+2=4 个名额。
 *
 * ★ 关键设计：两侧都从**同一份面板**取 rows，只是 `selectTop` 的 cap 键不同
 *   （`capByFamily=false/true`）。因为选择发生在 `selectTop` 里、而 `panelDays`
 *   只负责"按分数排好全部候选"，所以这是**真正的同日同池配对比较**，
 *   不是两次独立回放 —— 差异只可能来自这个开关本身。
 *
 * ★ 判据预注册（不许事后挑）：
 *   ① 集中度必须真的下降（族级 ≥3 只的天数减少，且最坏值不升）
 *   ② 且收益不能显著变差（同日配对差的日级 t 若为显著负 → 有代价）
 *   收益差在噪声内（|t|<2）时判"可开"，但把代价如实写出来让人自己权衡。
 * ==========================================================================*/
function capPlan(ctx, opts) {
  const o = opts || {};
  const topN = o.topN || CFG.top;
  const track = o.track === "mid" ? "mid" : "short";
  /* 主口径跟着轨道走：短线 3 日、中线 20 日（与两榜各自的 profile 一致） */
  const H = o.mainH != null ? o.mainH : (track === "mid" ? 20 : 3);
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const built = o.days || panelDays(ctx, { horizons: [1, 3, 5, 20], top: topN });
  if (built.error) return { error: built.error };
  const D = built.days;
  const isNum = v => v != null && isFinite(v);
  const CONC = 3;                                          // "族级 ≥3 只"算突破意图（上限 2）

  /* mid 轨道：先在面板上算出每天的「中线准入放行」集合（**只算一次**，两侧共用）。
   * 面板 rows 不携带 price/amountYi，所以这里必须重走一遍 scoreAt + 门槛 + 中线准入 ——
   * 这正是测试里踩过的坑（漏复刻准备步骤会得到假的"不一致"）。 */
  let midSet = null;
  if (track === "mid") {
    const csi = Object.assign({}, ctx, { segByDay: ctx.segCache });
    midSet = D.map(d => {
      const ok = {};
      ctx.stocks.forEach(st => {
        const m = scoreAt(csi, st.code, d.i, { live: false });
        if (!m) return;
        const bb = ctx.bars[st.code];
        m.chg1 = (bb && Array.isArray(bb.c) && d.i >= 1 && bb.c[d.i - 1] > 0)
          ? (bb.c[d.i] / bb.c[d.i - 1] - 1) * 100 : null;
        m.lockedUp = lockedAt(ctx.bars, st.code, d.i, "up");
        if (!gatesOf(m, { live: false }).pass) return;
        if (!midAdmission(ctx, m, d.i).pass) return;
        ok[m.code] = 1;
      });
      return ok;
    });
  }

  const side = byFam => {
    const picks = [], famMax = [], daily = [];
    D.forEach((d, di) => {
      const rows = midSet ? d.rows.filter(r => midSet[di][r.code]) : d.rows;
      const sel = selectTop(rows, topN, { capByFamily: byFam });
      picks.push(sel.map(r => r.code));
      const fam = {};
      sel.forEach(r => { const k = chainFamilyOf(r.seg); fam[k] = (fam[k] || 0) + 1; });
      famMax.push(Object.keys(fam).length ? Math.max.apply(null, Object.keys(fam).map(k => fam[k])) : 0);
      const v = sel.map(r => r["e" + H]).filter(isNum);
      daily.push(v.length >= 3 ? v.reduce((a, x) => a + x, 0) / v.length : null);
    });
    /* 每日替换只数（相邻日） */
    let sumChanged = 0, nPairs = 0, noChange = 0;
    for (let i = 1; i < picks.length; i++) {
      const sb = {}; picks[i].forEach(c => { sb[c] = 1; });
      const changed = picks[i - 1].length - picks[i - 1].filter(c => sb[c]).length;
      sumChanged += changed; nPairs++;
      if (changed === 0) noChange++;
    }
    const avgChanged = nPairs ? sumChanged / nPairs : null;
    const dd = daily.filter(isNum);
    const st = statsOf(dd), mid = Math.floor(dd.length / 2);
    const t = (st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    const no = []; for (let i = 0; i < dd.length; i += H) no.push(dd[i]);
    const so = statsOf(no);
    const ti = (so.n > 1 && so.std > 0) ? so.mean / (so.std / Math.sqrt(so.n)) : null;
    const famHist = {};
    famMax.forEach(m => { famHist[m] = (famHist[m] || 0) + 1; });
    return {
      picks: picks, daily: daily, famMax: famMax,
      avgChanged: round1(avgChanged), noChangeDays: noChange,
      impliedHold: (avgChanged && avgChanged > 0) ? round1(topN / avgChanged) : null,
      costPerDayList: avgChanged == null ? null : round1(avgChanged / topN * cost),
      concHist: famHist, concDays: famMax.filter(m => m >= CONC).length,
      concMax: famMax.length ? Math.max.apply(null, famMax) : null,
      days: st.n, exc: round1(st.mean), t: round(t, 2),
      h1: round1(statsOf(dd.slice(0, mid)).mean), h2: round1(statsOf(dd.slice(mid)).mean),
      nIndep: so.n, tIndep: round(ti, 2), net: st.mean == null ? null : round1(st.mean - cost)
    };
  };
  const A = side(false), B = side(true);                   // false = 现行（精确环节）

  /* 名单差异：同日重叠率 + 逐日换手差 */
  let sameDay = 0, overlapSum = 0, overlapDays = 0, worstDiff = null, worstN = -1;
  D.forEach((d, i) => {
    const sa = new Set(A.picks[i]);
    const keep = B.picks[i].filter(c => sa.has(c)).length;
    if (A.picks[i].length && B.picks[i].length) {
      overlapDays++;
      overlapSum += keep / A.picks[i].length;
      if (keep === A.picks[i].length && A.picks[i].length === B.picks[i].length) sameDay++;
    }
    const diff = A.picks[i].length - keep;
    if (diff > worstN) { worstN = diff; worstDiff = d.i; }
  });
  /* ★ 同日配对差（B − A）：这是"同一段行情里换掉几个名字"的收益代价，最干净的读法 */
  const pair = [];
  D.forEach((d, i) => { if (isNum(A.daily[i]) && isNum(B.daily[i])) pair.push(B.daily[i] - A.daily[i]); });
  const ps = statsOf(pair);
  const pairT = (ps.n > 1 && ps.std > 0) ? ps.mean / (ps.std / Math.sqrt(ps.n)) : null;

  const concDrop = A.concDays - B.concDays;
  const worse = (ps.mean != null && ps.mean < 0);          // 收益是否变差
  const sigWorse = worse && pairT != null && pairT <= -2;
  const pass = concDrop > 0 && B.concMax <= A.concMax && !sigWorse;

  if (!o.days) RowStore.release(built.days, ctx);    /* L5：A/B 报告只留标量 */
  return {
    topN: topN, mainH: H, track: track, cost: round1(cost), panelDays: D.length,
    cfgNow: CFG.FILTER.capByFamily === true, cap: CFG.FILTER.maxPerSeg, concThreshold: CONC,
    base: A, family: B,
    list: { overlapPct: overlapDays ? Math.round(overlapSum / overlapDays * 1000) / 10 : null,
      identicalDays: sameDay, overlapDays: overlapDays,
      changedDelta: (A.avgChanged != null && B.avgChanged != null) ? round1(B.avgChanged - A.avgChanged) : null,
      worstDay: worstDiff, worstChanged: worstN < 0 ? null : worstN },
    pair: { mean: round1(ps.mean), t: round(pairT, 2), days: ps.n,
      h1: round1(statsOf(pair.slice(0, Math.floor(pair.length / 2))).mean),
      h2: round1(statsOf(pair.slice(Math.floor(pair.length / 2))).mean) },
    conc: { beforeDays: A.concDays, afterDays: B.concDays, drop: concDrop,
      beforeMax: A.concMax, afterMax: B.concMax },
    pass: pass,
    verdict: (function () {
      if (concDrop <= 0 && B.concMax <= A.concMax) {
        return "**按族收紧没有改变集中度** —— 族级 ≥" + CONC + " 只的天数 " + A.concDays +
          " → " + B.concDays + "，最坏 " + A.concMax + " → " + B.concMax +
          " ⇒ 这个开关在这个池子上**没有作用**，不该开（开了只是多一层复杂度）。";
      }
      const concTxt = "族级 ≥" + CONC + " 只的天数 " + A.concDays + " → **" + B.concDays +
        "**，最坏 " + A.concMax + " → **" + B.concMax + "**";
      const listTxt = "每日替换 " + A.avgChanged + " → " + B.avgChanged + " 只/日（名单重叠 " +
        (overlapDays ? Math.round(overlapSum / overlapDays * 1000) / 10 : "—") + "%）";
      const retTxt = "同日配对超额差 " + fmtPctAny({ exc: ps.mean }) + "/日（t=" +
        (pairT == null ? "—" : pairT.toFixed(2)) + "）· 两侧全样本超额 " + fmtPctAny({ exc: A.exc }) +
        " vs " + fmtPctAny({ exc: B.exc });
      if (sigWorse) {
        return "**有明确代价，不建议默认开**：" + concTxt + "（集中度确实降了），但 " + retTxt +
          " —— 配对差**显著为负**，即收紧集中度是拿收益换的。要不要换由你定（默认保持关）。";
      }
      return "**" + (pass ? "建议默认开" : "可开但不强制") + "**：" + concTxt + "；" + listTxt + "；" + retTxt +
        (worse ? " —— 配对差为负但**在噪声内**（|t|<2），属于「降集中度、代价不显著」。"
               : " —— 配对差不为负，即**降集中度没有付出可测的收益代价**。");
    })(),
    note: "口径：两侧取自**同一份面板**、同日同池，只是 selectTop 的 cap 键不同（精确环节 vs 产业链族）" +
      "⇒ 差异只来自这个开关。收益 = 每日 top" + topN + " 的池内超额 e" + H + "；t 按日算；" +
      "配对差 = 同一天 (族级 − 精确)。集中度阈值取 ≥" + CONC + "（上限是 " + CFG.FILTER.maxPerSeg + "）。"
  };
}

module.exports = { init, costPlan, shortHoldGate, stickyPlan, capPlan };
