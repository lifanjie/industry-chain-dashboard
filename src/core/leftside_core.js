/* =============================================================================
 * leftside_core.js — 左侧交易「低位观察池 + 预告」的**唯一计算实现**
 *
 * 为什么要把计算从 leftside_watch.js 里抽出来：同一份清单现在有**三个消费方** ——
 *   ① CLI（`node leftside_watch.js`）+ 落盘 leftside_watch.json；
 *   ② 收盘链（server.js 的 doLeftside）—— 每天收盘后自动重生成，避免清单过期；
 *   ③ 看板数据包（picks_core.js 的 buildPack → pack.leftside）—— 界面要显示「预挂限价」。
 * 三处各写一份 = 三份会分叉的口径（项目一贯禁止）。所以规则只在这里算，其余地方只调用。
 *
 * ⚠ 计算逻辑与移植前的 leftside_watch.js **逐字一致**（含 lsState 的调用方式与 stale 判定）：
 *   方案 §7.4 已验证「信号引擎 vs 回测口径」在 792 只 × 480 股票-日上偏差为 0.0000pp，
 *   抽模块时**不许顺手改算法**，否则那份验证立刻失效。
 *
 * 规则（预注册在 signals_core.CFG.ls，不在这里重写）：
 *   观察池 = 收盘 < MA60 且 61 日区间位 ≤ 35%
 *   预告   = 观察池 + 当日涨 ≥ 2% + 量比 ≥ 1.3
 *   预挂限价 = 今收（依据：实测转折日开盘仅高于前收盘 0.37%，见 左侧交易改造方案.md §4.4）
 *
 * ★ 2026-09-25 新增「右侧强势回踩」一栏（RS_* 常量 + compute 里的 rightSide）——
 *   起因：用户要求「短线/中线/左侧多考虑万业企业那种近期大涨的票，目的是快速赚钱」。
 *   先量了「追这种票到底赚不赚」（_mom_study.js / _rsp_study.js，559 与 499 个交易日、
 *   全池 929 只、次日开盘成交、池内超额、扣往返成本 0.30%）：
 *     · 按「20 日涨幅」分 5 档：5 档（最强）前瞻 1/3/5/10/20 日超额 **−0.01 / −0.31 / −0.47 /
 *       −0.05 / +0.05%**，档 5−档 1 价差最大也只有 **+0.01%**；中位与胜率（39–44%）一路更差。
 *     · 按「创 60 日新高」分档：20 日档 1（**没**创新高）+2.34% vs 档 5 −0.59%，价差 **−2.93%**。
 *     · 收盘成交那 1 日的 +0.49% 全部来自**隔夜跳空**（次日开盘只剩 −0.01%）——
 *       追涨的钱在挂单那一刻就已经没了。
 *     · 但同一份数据里「站上 MA60 + 近 20 日有实质涨幅 + 回落到 MA10/MA20 附近」这个形态
 *       次日开盘口径是**正的**（MA10 版：1 日 +0.10 / 3 日 +0.20 / 5 日 +0.45 / 10 日 +0.73 /
 *       20 日 +1.39%，两半段同号）。它才是「强势股」能落地的那一半。
 *   ⇒ 所以本模块新增一栏**强势回踩**（趋势已启动 + 价格回到均线附近），而不是放宽左侧门槛
 *     去接 60 日新高上的票。它与左侧池是**两种相反**的形态，必须分栏呈现、分栏解释。
 *
 * 依赖：只依赖 tz.js / signals_core.js（**不依赖 picks_core**，否则 picks_core 引用它就成了循环）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const TZ = require("../shared/tz.js");
const Signals = require("./signals_core.js");
const RowStore = require("./rowstore.js");         /* ★ L5：verify 算完即释放列存 */

const WF_NAME = "leftside_watch.json";

/* ── 「右侧强势回踩」参数（**预注册**，不许按结果调；依据见文件头注释的实测表） ─────────
 *   门槛 20%（r20Min）：实测「20 日涨幅 ≥20%」这一段是正的，≥30% 那一段转负（追高段）。
 *   带 3%（band）：MA10 ±3% 内的回踩口径是实测里最好的一档；放宽会把追高票混进来。
 *   成交额 2 亿 / 质量 A、B：与中线榜、精选观察池**同一口径**的工程约束（不是 alpha 主张）。
 *   冷却只用于**回测**（_rsp_study.js），清单本身按形态出，不设冷却。 */
const RS_CFG = { r20Min: 20, band: 3, amtMinYi: 2, grades: ["A", "B"], top: 15,
  maxR20: 100,                              // 只为剔除数据异常（>100% 的 20 日涨幅并非常见形态）
  stopPct: 8, takePct: 10 };

/* 快照代表哪一天 —— 优先用**行情自带的交易日** `snap.date`（`snapshot_core` 按各票报价里的日期
 * **多数票**定出来的，它才是"这批报价属于哪个交易日"）；`snap.ts` 只是**文件写入时间**，
 * 休市日照样刷新（2026-09-25 中秋实测：ts → 09-26、date = 09-24、报价与末根收盘逐只相同 926/926）。
 * 没有可信 date 时才退回 ts，并且**要求真的出现了新报价**（`Signals.snapHasNewQuote`），
 * 否则一律按"最后一根收盘"处理。返回 { day, why }，`day` 为 YYYY-MM-DD 或 null。 */
function effectiveSnapDay(ctx) {
  const sm = (ctx && ctx.snap) || {};
  const lastBarDay = String((ctx && ctx.meta && ctx.meta.last) || "").slice(0, 10);
  const raw0 = sm.date ? String(sm.date).slice(0, 10) : (sm.ts ? TZ.ymdLocal(sm.ts) : null);
  /* 统一成 YYYY-MM-DD（`ymdLocal` 已经是这个形状；`snap.date` 也应是，但别假设） */
  const raw = (raw0 && /^\d{8}$/.test(raw0))
    ? raw0.slice(0, 4) + "-" + raw0.slice(4, 6) + "-" + raw0.slice(6, 8) : raw0;
  if (!raw) return { day: lastBarDay || null, why: "无快照日期 → 按日线末根" };
  /* ★ N317：这一支**不再无条件短路** —— 快照自报"还是末根那天"、但报价**真的变了**时，"日线已含当日"是假话
   * （前端按本机日会补一根、服务端不补 ⇒ 同一只票两枚徽章不同；合成再现差 40 只）。判据与 `lsState` 共用
   * `Signals.snapHasNewQuote`；报价没变时行为与旧实现逐字一致。来历见 `docs/roadmap.md` §五百一十一。 */
  if (raw === lastBarDay) return Signals.snapHasNewQuote(ctx.bars, sm.stocks)
    ? { day: TZ.ymdLocal(), why: "快照交易日 == 日线末根，但报价已变（新时段/迟到成交）⇒ 按本机日补一根（与前端同一口径）" }
    : { day: raw, why: "快照交易日 == 日线末根且报价与末根相同（收盘后口径）" };
  /* `dateSrc === "tradingDayOf"` 是"一张票都没抓到时的日历兜底"，周末能算对、**节假日会算错** ⇒ 不信它 */
  const trusted = !!(sm.date && sm.dateSrc !== "tradingDayOf");
  if (trusted) return { day: raw, why: "行情自带交易日（dateSrc=" + (sm.dateSrc || "未标") + "）" };
  const fresh = Signals.snapHasNewQuote(ctx.bars, sm.stocks);
  return fresh ? { day: raw, why: "无可信 date，但出现了新报价" }
    : { day: lastBarDay || null, why: "无可信 date 且报价与末根相同（休市/隔夜刷新）" };
}

/* 计算：入参是 picks_core.buildCtx 的 ctx（需要 ctx.bars / ctx.meta / ctx.snap / ctx.stocks / ctx.grades）。
 * 返回 { gen, asOf, snapTs, todayUsed, barLast, n, rule, counts, staleness, disclaimer, turns, pool }。 */
function compute(ctx) {
  if (!ctx || ctx.error) return { error: (ctx && ctx.error) || "上下文缺失" };

  /* ★ 关键：`meta.today` 必须给出，否则 lsState / volBreak 无法判断"当日是否已在日线里"
   *   —— 判错的后果是今日被算两次（收盘序列多一根、量比把今天算进均量）。
   *
   * ★★ 2026-09-26 修（休市日把末根算两遍）：判据不再是"快照日期是否领先"，
   *   而是 `effectiveSnapDay()`（快照自带的交易日 → 是否有新报价，逐级回退）。
   *   结果：休市/隔夜刷新时清单就是"最后一根收盘"的截面 ——
   *   todayUsed = barLast、staleness.fresh = true、文案说"对**下一个**交易日开盘有效"。 */
  const snapInfo = effectiveSnapDay(ctx);
  const lastBarDay = String(ctx.meta.last || "").slice(0, 10);
  const newSession = !!(snapInfo.day && snapInfo.day !== lastBarDay);
  /* 对外统一 **YYYYMMDD（数字）**：top-level `todayUsed` 与 `staleness.todayUsed` 此后同源同格式，
   * 免得"一个带横线一个不带"让比较与断言各错一次（2026-09-26 顺手统一）。 */
  const todayDash = newSession ? snapInfo.day : (lastBarDay || String(ctx.meta.calendarLast || "").slice(0, 10));
  const today = String(todayDash).replace(/[^0-9]/g, "");
  const meta = Object.assign({}, ctx.meta, { today: today });
  /* `today` 被下面几处用到：lsState（补不补一根）、staleness（fresh/文案）、
   * 以及 stateGates 的 t−1 取法（它取的是**日线**倒数第二天，与快照无关）。 */
  const todayUsed = today;

  /* 历史截面（连续资金流用）—— 与 signals_view.js 的 sigHistIndex 同一形状。
   * 工程化 P8：改走 `core/history_index.js`（原来 require server/history_export ⇒ 反向依赖）。 */
  let hist = [];
  try {
    const HE = require("./history_index.js");
    hist = HE.loadIndex(__dirname) || [];
  } catch (e) { /* 拿不到就不出资金流类信号，不影响左侧两类 */ }

  const stocks = ctx.stocks;
  const map = {};
  const snap = (ctx.snap && ctx.snap.stocks) || {};
  Object.keys(snap).forEach(c => {
    const s = snap[c];
    map[c] = { f2: s.price, f3: s.chg, f5: s.vol, f6: s.amount, f62: s.mainFlow };
  });
  const grades = {};
  stocks.forEach(st => { grades[st.code] = (ctx.grades || {})[st.code]; });

  const res = Signals.evalAll({
    stocks: stocks, map: map, bars: ctx.bars, meta: meta, hist: hist,
    char: ctx.char || null, grades: grades,
    trendOf: code => {
      const b = ctx.bars[code];
      if (!b || !b.c || b.c.length < 21) return { chg20: null };
      const c = b.c, n = c.length;
      return { chg20: (c[n - 1] / c[n - 21] - 1) * 100 };
    }
  });

  /* 用 lsState 单独再算一遍（拿完整字段：pos/dev60/volRatio），而不是解析提示文本 */
  const cfg = res.cfg;
  const rows = [];
  stocks.forEach(st => {
    const d = map[st.code] || {};
    const ls = Signals.lsState(ctx.bars, meta, st.code, d.f2, d.f3, d.f5, cfg);
    if (!ls || !ls.low) return;
    /* 停牌/长期无报价：该股日线末根早于全池末根 → 位置与 MA60 是"最后成交那天"的
     * 读数，不能当今日低位用。用 stale 标出来（不过滤掉，否则与面板计数不一致）。 */
    const b = ctx.bars[st.code];
    const stale = !!(b && b.ld && String(b.ld) !== String(ctx.meta.last));
    rows.push({ code: st.code, name: st.name, seg: st.seg, preset: st.preset, price: d.f2, chg: d.f3,
      pos: ls.pos, dev60: ls.dev60, ma60: ls.ma60, volRatio: ls.volRatio, turn: ls.turn,
      stale: stale, barLast: b ? b.ld : null,
      /* 精选观察池的工程约束字段（与中线榜同口径：质量 A/B + 成交额 ≥2 亿） */
      grade: grades[st.code] || null, amountYi: d.f6 != null ? +((d.f6 / 1e8).toFixed(2)) : null,
      /* 预告价：方案 §4.4 实测"转折日开盘仅高于前收盘 0.37%" → 用今收作预挂限价的锚 */
      limitHint: d.f2,
      /* 止损价：执行层 P7「止损 −8% ~ −10%（不是 −4%）」—— 机械取 −8%（今收 × 0.92），
       * 落到每一行让"照着下单"更完整（纯机制，不涉及预测力）。 */
      stopPrice: (d.f2 != null && d.f2 > 0) ? +(d.f2 * 0.92).toFixed(2) : null });
  });
  const turns = rows.filter(r => r.turn).sort((a, b) => b.chg - a.chg);
  const pool = rows.slice().sort((a, b) => a.dev60 - b.dev60);
  /* ── 右侧「强势回踩」清单（见文件头 RS_CFG 的依据）───────────────────────────
   * 形态：MA60 站上 + MA20 也站上（趋势已启动）/ 近 20 日涨幅 ≥ RS_CFG.r20Min /
   *       现价回到 MA10 附近（|距MA10| ≤ band）/ 当日不是涨停附近（涨停买不到）
   * 排序：按「距 MA10 的绝对值」升序 —— 越贴均线越优先（回踩买点的定义就是"贴到均线"）。
   * 每一行都给：预挂限价（= MA10，回踩单是挂均线价，不是挂今收 —— 与左侧"锚=今收"不同，
   * 因为回踩单买的正是"跌到均线"这个价位）、止损（今收 −8%，与左侧执行层同一条）、
   * 目标（今收 +10%，盈亏比 1.25:1）、是否过热（20 日涨幅 ≥ 60% 单独打标，不隐藏）。 */
  const rightRaw = [];
  stocks.forEach(st => {
    const b = ctx.bars[st.code];
    if (!b || !Array.isArray(b.c) || b.c.length < 61) return;
    const c = b.c, n = c.length, p = c[n - 1];
    if (!(p > 0)) return;
    const ma10 = c.slice(-10).reduce((a, x) => a + x, 0) / 10;
    const ma20 = c.slice(-20).reduce((a, x) => a + x, 0) / 20;
    const ma60 = c.slice(-60).reduce((a, x) => a + x, 0) / 60;
    const r20 = c[n - 21] > 0 ? (p / c[n - 21] - 1) * 100 : null;
    const dev10 = ma10 > 0 ? (p / ma10 - 1) * 100 : null;
    const dev20 = ma20 > 0 ? (p / ma20 - 1) * 100 : null;
    const dev60 = ma60 > 0 ? (p / ma60 - 1) * 100 : null;
    if (dev60 == null || !(dev60 > 0)) return;
    if (dev20 == null || !(dev20 > 0)) return;
    if (r20 == null || r20 < RS_CFG.r20Min || r20 > RS_CFG.maxR20) return;
    if (dev10 == null || Math.abs(dev10) > RS_CFG.band) return;
    const chg = map[st.code] ? map[st.code].f3 : null;
    /* 涨停附近买不到（与 gatesOf 同一条判据：涨跌幅 ≥ 上限 −0.6）→ 标注，不出预挂价 */
    const lt = (String(st.code).indexOf("30") === 0 || String(st.code).indexOf("68") === 0) ? 20 : 10;
    const nearLimit = (chg != null && chg >= lt - 0.6);
    const stale = !!(b.ld && String(b.ld) !== String(ctx.meta.last));
    const grade = grades[st.code] || null;
    const amountYi = map[st.code] && map[st.code].f6 != null ? map[st.code].f6 / 1e8 : null;
    rightRaw.push({ code: st.code, name: st.name, seg: st.seg, preset: st.preset, price: p, chg: chg,
      r20: +r20.toFixed(1), dev10: +dev10.toFixed(2), dev20: +dev20.toFixed(2), dev60: +dev60.toFixed(1),
      ma10: +ma10.toFixed(2),
      /* 区间位单独用与 lsState 同源的算法算一遍，保证与左侧池同口径 */
      pos61: (function () {
        const w = c.slice(-61), hi = Math.max.apply(null, w), lo = Math.min.apply(null, w);
        return hi > lo ? +(((p - lo) / (hi - lo)) * 100).toFixed(1) : null;
      })(),
      grade: grade, amountYi: amountYi == null ? null : +amountYi.toFixed(2),
      stale: stale, barLast: b.ld || null, nearLimit: nearLimit,
      /* 预挂限价 = MA10（回踩买点）；过热（r20 ≥ 60%）时**不给目标价**，只给止损 */
      limitHint: nearLimit ? null : +ma10.toFixed(2),
      stopPrice: +((p * (1 - RS_CFG.stopPct / 100))).toFixed(2),
      takePrice: r20 >= 60 ? null : +((p * (1 + RS_CFG.takePct / 100))).toFixed(2),
      hot: r20 >= 60 });
  });
  rightRaw.sort((a, b) => Math.abs(a.dev10) - Math.abs(b.dev10) || b.r20 - a.r20);
  const rsSelect = rightRaw.filter(r => RS_CFG.grades.indexOf(r.grade) >= 0 && r.amountYi != null && r.amountYi >= RS_CFG.amtMinYi);
  /* ── 左右两侧**各自的**量能状态适用规则（2026-09-25 用户要求"左右两侧各自独立成规则"）────
   * 为什么需要：两条侧线都是"无条件清单"—— 不管大盘什么状态都给名单，而实测两者的超额
   * **都由大盘量能状态决定**，且方向一致（只在放量档有正净超额）。所以各自给一条规则：
   *   · 左侧（低位转折：<MA60 且区间位 ≤35% + 当日涨 ≥2% + 量比 ≥1.3）
   *   · 右侧（强势回踩：>MA60/>MA20 + 20 日 ≥20% + 回到 MA10 ±3%）
   * 两条规则的**触发条件与执行方式完全不同**（预挂价一个锚今收、一个锚 MA10；持有/止损也不同），
   * 只有"什么时候可以用"这一条共用同一套实测依据 —— 这正是"各自独立成规则"的含义。
   * 依据：`_rsp_study.js`（499 个交易日 · 事件冷却 10 日 · 次日开盘成交 · 池内超额 · 扣 0.30%）。 */
  function stateGateOf(state, ev, note) {
    if (!state) return { state: null, allow: false, reason: "量能状态取不到 → 按「宁可不用」处理", evidence: ev, note: note };
    const b = ev.byState[state] || null;
    /* ★ 判据（allow）**只读生产面板 `ev.byState`**；`ev.byStateLong` 只作披露 —— 这就是
     *   "改话不改名单"：长样本与原窗口结论冲突时，披露冲突，但不许在这里悄悄翻动作。 */
    const allow = state === "放量" && b != null && b.net > 0;
    return { state: state, allow: allow, basis: "prevDay",
      reason: (allow
        ? "t−1 状态「放量」→ 该状态实测净超额 +" + b.net + "%（5 日 · 非重叠 t " + b.ti + "）⇒ 允许动用这一侧"
        : "t−1 状态「" + state + "」→ 该状态实测净超额 " + (b ? (b.net > 0 ? "+" : "") + b.net + "%" : "不可用") +
          " ⇒ **不新开这一侧**（清单仍照常生成，只是不动手）") +
        (ev.caveat ? "　⚠ " + ev.caveat : ""),
      caveat: ev.caveat || null,
      evidence: ev, note: note };
  }
  const stPrev = (ctx.volStateAt && ctx.n >= 2) ? ctx.volStateAt(ctx.n - 2) : null;
  /* ★ 2026-09-25 复检：两段面板并列（口径不变：次日开盘成交 · 事件冷却 10 日 · 池内超额 · 扣 0.30% · 5 日）。
   *   生产那列与旧文案同源，重跑**逐数复现**（证明口径没漂）；长历史那列是本轮补跑的（另一条复权序列）。 */
  const LS_EV = {
    panel: "次日开盘成交 · 事件冷却 10 日 · 池内超额（减当日全池等权）· 扣 0.30% · 主口径 5 日（_rsp_study.js · 规则 lsTurn）",
    panels: "生产 499 天（2024-08-07~2026-08-27）／冻结长历史 859 天（2023-02-15~2026-08-27）",
    mainH: 5, firings: 6982,
    byState: {
      "中性": { mean: -0.01, net: -0.31, med: -0.57, win: 44.2, t: -1.3, ti: -0.3, days: 226 },
      "缩量": { mean: 0.52, net: 0.22, med: -0.44, win: 46.1, t: -0.1, ti: -1.9, days: 111 },
      "放量": { mean: 1.25, net: 0.95, med: -0.69, win: 44.3, t: 2.6, ti: 0.7, days: 124 }
    },
    byStateLong: {
      "中性": { mean: 0.04, net: -0.26, med: -0.54, win: 44.6, t: 0.4, ti: 0.0, days: 473 },
      "缩量": { mean: 0.49, net: 0.19, med: -0.31, win: 47.3, t: -0.1, ti: 2.0, days: 163 },
      "放量": { mean: 1.27, net: 0.97, med: -0.10, win: 49.0, t: 3.5, ti: 0.8, days: 171 }
    },
    caveat: "**长样本把左侧的「放量档」加强了**（净 +0.95% → +0.97%，非重叠 t 0.7 → 0.8，日 t 3.5），" +
      "所以「只在放量档可用」对左侧仍成立；但长样本里**缩量档也转正**（+0.19%，非重叠 t 2.0）" +
      "⇒ 放量是**最强**的一档，不是唯一可用的一档。中位数为负、胜率 44–49% ⇒ 靠少数大赢家撑均值。"
  };
  const RS_EV = {
    panel: "次日开盘成交 · 事件冷却 10 日 · 池内超额 · 扣 0.30% · 主口径 5 日（_rsp_study.js · 规则 rsp10 = MA10 ±3% 版）",
    panels: "生产 499 天（= 旧文案的来源）／冻结长历史 859 天（另一条复权序列）",
    mainH: 5, firings: rightRaw.length,
    byState: {
      "中性": { mean: 0.21, net: -0.09, med: -1.35, win: 42.6, t: -0.4, ti: -2.8, days: 228 },
      "缩量": { mean: 0.53, net: 0.23, med: -1.04, win: 44.6, t: 0.8, ti: 1.6, days: 111 },
      "放量": { mean: 0.67, net: 0.37, med: -1.06, win: 43.8, t: 1.7, ti: 0.4, days: 130 }
    },
    byStateLong: {
      "中性": { mean: 0.64, net: 0.34, med: -0.90, win: 44.4, t: 1.9, ti: 0.3, days: 448 },
      "缩量": { mean: 0.05, net: -0.25, med: -1.15, win: 42.3, t: -1.1, ti: -1.1, days: 160 },
      "放量": { mean: 0.26, net: -0.04, med: -1.46, win: 43.0, t: 0.1, ti: -2.2, days: 159 }
    },
    caveat: "⚠ **长样本推翻了「放量最强」**：冻结 859 天上顺序是 中性 +0.34% > 缩量 −0.25% > **放量 −0.04%**" +
      "（放量档非重叠 t **−2.2**）。生产 499 天那列（三档全为正、放量最强）**不能外推**。" +
      "⇒ 右侧这条「只在放量档可用」属**待重估**：本轮只披露冲突、不改动作（改动作要走预注册走查）。"
  };
  const stateGates = {
    basis: "prevDay（t−1）：当日状态收盘后才成立，开盘前唯一可得的读数是前一交易日",
    asOfBars: ctx.meta.last, prevState: stPrev,
    left: stateGateOf(stPrev, LS_EV, "左侧 = 低位转折（预测跌透了会反转）"),
    right: stateGateOf(stPrev, RS_EV, "右侧 = 强势回踩（预测强势股回均线再上）"),
    note: "两条规则的**触发与执行互不相同**（左侧锚今收、右侧锚 MA10；持有期与止损也不同），" +
      "只有「什么时候可以用」这一条共用同一套实测依据：**两者都只在放量档有正净超额**。"
  };
  /* 精选观察池 / 精选预告：在全集上加「质量 A/B + 成交额 ≥2 亿」两条工程约束（与中线榜同阈值）。
   * 不是 alpha 主张 —— 只是把"还在地上的全集"收窄成"可操作的质量低位名单"（左侧交易改造方案.md §五 P4-P7）。
   * 预告同样收窄：质量 D 或成交额不足的「放量首阳」可能是反弹一日游，不是可执行的质量转折。 */
  const SELECT_GRADES = ["A", "B"], SELECT_AMT_YI = 2;
  const selOk = r => SELECT_GRADES.indexOf(r.grade) >= 0 && r.amountYi != null && r.amountYi >= SELECT_AMT_YI;
  const poolSelect = pool.filter(selOk);
  const turnsSelect = turns.filter(selOk);
  const nStale = rows.filter(r => r.stale).length;

  return {
    gen: TZ.isoLocal(), asOf: ctx.meta.calendarLast, snapTs: ctx.snap ? ctx.snap.ts : null,
    todayUsed: today, barLast: ctx.meta.last, n: ctx.stocks.length,
    rule: { posMax: cfg.ls.posMax, volX: cfg.ls.volX, chgMin: cfg.ls.chgMin, posWin: cfg.ls.posWin,
      pool: "收盘 < MA60 且 61日区间位 ≤ " + cfg.ls.posMax + "%",
      turn: "观察池 + 当日涨 ≥ " + cfg.ls.chgMin + "% + 量比 ≥ " + cfg.ls.volX,
      select: "观察池 + 质量 A/B + 成交额 ≥ 2 亿（与中线榜同口径的工程约束，不声称 alpha）",
      right: "收盘 > MA60 且 > MA20 · 近 20 日涨幅 ≥ " + RS_CFG.r20Min + "% · 现价在 MA10 ±" +
        RS_CFG.band + "% 内；预挂限价 = MA10，止损 −" + RS_CFG.stopPct + "%" +
        (RS_CFG.takePct ? "，目标 +" + RS_CFG.takePct + "%（20 日涨幅 ≥ 60% 的过热票不给目标价）" : "") },
    counts: { pool: rows.length, turn: turns.length, stale: nStale,
      poolSelect: poolSelect.length, turnSelect: turnsSelect.length,
      right: rightRaw.length, rightSelect: rsSelect.length, rightHot: rightRaw.filter(r => r.hot).length,
      poolPct: +(rows.length / ctx.stocks.length * 100).toFixed(1) },
    /* ★ 陈旧度：界面上必须能看出"这份清单对哪一次开盘有效"。
     *   收盘后跑 → 日线已含当日 → 对**下一个交易日**开盘有效；
     *   盘前跑（快照比日线新）→ 引擎会用实时价补一根 → 对**今天**开盘有效。
     *   两种情况都合法，但读的人必须知道是哪种（判错的后果是照着一份过期清单挂单）。 */
    staleness: (function () {
      const last = String(ctx.meta.last || "").replace(/[^0-9]/g, "");
      const used = todayUsed;
      return { barLast: ctx.meta.last, todayUsed: used, fresh: last === used, note: last === used
        ? "日线已含当日（收盘后口径）→ 清单对**下一个交易日开盘**有效"
        : "日线尚未含当日（盘前口径，用快照价补了一根）→ 清单对**今天开盘**有效" };
    })(),
    disclaimer: "观察/预告清单，非买入信号；无已验证超额（文档口径 净 +0.07%/3日、t≈1.9；本窗口全部触发口径 5 日池内净 −0.00%、非重叠 t 0.76）。" +
      "入场价有一点优势（转折日开盘仅高于前收盘 0.37%），但按「预挂限价 = 今收」下单只成交 88.9% —— 挂不到的高开票 5 日 +8.32%、" +
      "成交组仅 +1.23%（判据 node tools/ls_fill_audit.js）；「精选」层两组 |t|<2 ⇒ 它只是工程约束，不是选股优势。",
    turns: turns, pool: pool, poolSelect: poolSelect, turnsSelect: turnsSelect,
    /* ★ 右侧强势回踩：与左侧池**形态相反**的一栏（趋势已启动、回落到均线）。
     *   它的依据与证据强度写在 rightNote 里，随数据一起进包 —— 界面不需要另写一份解释。 */
    rightSide: rightRaw.slice(0, RS_CFG.top), rightSelect: rsSelect.slice(0, RS_CFG.top), rightAll: rightRaw.map(r => r.code),
    stateGates: stateGates,
    rightNote: {
      /* ★ 结构化的证据块（界面直接渲染，不写死数字）。口径：_mom_study.js +
       *   _rsp_study.js，2024-08-07 ~ 2026-08-27 / 499 个交易日 / 全池 929 只 /
       *   **次日开盘成交** / 池内超额（减当日全池等权）/ 事件冷却 10 日 / 扣往返 0.30%。
       *   ⚠ §九十八 的教训必须带上：同一形态的超额由**大盘量能状态**决定，
       *   所以这里给的是状态分档，不是池化总均值。 */
      chase: {
        title: "①「近期大涨」本身不是买点（这是本节最重要的结论）",
        /* ⚠ 2026-09-25 复检披露：这一节的行**来自早期 _mom_study.js 运行**（2024-05-14~2026-08-27 · 559 天），
         *   本轮把同一个脚本在**现版**下重跑了生产与冻结两段，**没能逐数复现这组数**
         *   （现版 _mom_study.js 的分档口径与它们不同：它给的是各档均值与档5−档1价差，不是这几个数）。
         *   所以这里**不编新数**，只标注来源与"不可当精确读数用"，并把它登记为待重跑的研究。
         *   方向性结论（追涨不占优、隔夜跳空吃掉当日收益）在两段面板上都仍然成立。 */
        source: "来源：早期 _mom_study.js 运行（559 天 · 次日开盘成交）。⚠ 本轮复检**未能用当前脚本逐数复现**" +
          "⇒ 把它当**方向性结论**，不要当精确读数。待办：重跑一版可复现的分档研究（见《四条逻辑复检与改良方案》§四·1）。",
        rows: [
          { label: "按 20 日涨幅分 5 档：最强档(档5) 次日开盘超额", v: "1日 −0.01% / 3日 −0.31% / 5日 −0.47% / 10日 −0.05% / 20日 +0.05%" },
          { label: "档5 − 档1 价差（全期限最大）", v: "+0.01%" },
          { label: "按「创 60 日新高」分档：未创新高 vs 创新高（20 日）", v: "+2.34% vs −0.59%（价差 −2.93%）" },
          { label: "收盘买入那天的 +0.49%（1 日）去哪了", v: "次日开盘只剩 −0.01% —— 全在隔夜跳空里" },
          { label: "最强档的胜率 / 中位数", v: "39–44% / 显著为负" }
        ],
        verdict: "→ 追「已经涨了很多」在数据上是负期望或零期望，且买不到（隔夜跳空先吃掉）。"
      },
      pullback: {
        title: "② 能落地的那一半：强势股**回踩到 MA10**（本栏就是它）",
        pooled: { label: "池化（次日开盘 · 全池超额 · 扣费后净）· 生产 499 天",
          v: "1日 +0.10 / 3日 +0.20 / 5日 +0.45 / 10日 +0.73 / 20日 +1.39%" },
        /* ★ 2026-09-25 复检：同口径补跑**冻结长历史 859 天**（另一条复权序列；_rsp_study.js）。 */
        pooledLong: { label: "同口径 · 冻结长历史 859 天（另一条复权序列）",
          v: "1日 +0.14 / 3日 +0.23 / 5日 +0.42 / 10日 +0.66 / 20日 +0.96%" },
        byState: [
          { state: "中性", n: "1727 事件 / 228 天", mean: "+0.21%", net: "−0.09%", med: "−1.35%", win: "42.6%", t: "t−0.4", ti: "i−2.8" },
          { state: "缩量", n: "947 / 111", mean: "+0.53%", net: "+0.23%", med: "−1.04%", win: "44.6%", t: "t0.8", ti: "i1.6" },
          { state: "放量", n: "1477 / 130", mean: "+0.67%", net: "+0.37%", med: "−1.06%", win: "43.8%", t: "t1.7", ti: "i0.4" }
        ],
        byStateLong: [
          { state: "中性", n: "3091 事件 / 448 天", mean: "+0.64%", net: "+0.34%", med: "−0.90%", win: "44.4%", t: "t1.9", ti: "i0.3" },
          { state: "缩量", n: "1345 / 160", mean: "+0.05%", net: "−0.25%", med: "−1.15%", win: "42.3%", t: "t−1.1", ti: "i−1.1" },
          { state: "放量", n: "1171 / 159", mean: "+0.26%", net: "−0.04%", med: "−1.46%", win: "43.0%", t: "t0.1", ti: "i−2.2" }
        ],
        verdict: "→ **生产 499 天**三种量能状态均值全为正、放量最强（+0.37%）；但**冻结长历史 859 天**上顺序反了：" +
          "中性 +0.34% > 缩量 −0.25% > **放量 −0.04%** ⇒ **「放量最强」是窗口效应**。" +
          "两段面板共同成立的是：**非重叠 t 全部 < 2**（生产 0.4 / 长历史 −2.2，后者是负的、同样不算过门槛）、" +
          "**中位数为负（−0.9 ~ −1.5）**、胜率 42–45% ⇒ 靠少数大赢家撑均值，不是靠胜率赢 —— **未过门槛**。"
      },
      action: {
        title: "③ 执行（这条形态的钱不在选得更准，而在挂单价与止损）",
        items: [
          "预挂限价 = MA10（表里那一列）：股价没回到均线就不成交；不要按现价追。",
          "止损 −8% / 目标 +10%（盈亏比 1.25:1）——中位数为负 ⇒ 必须机械止损，靠盈亏比不靠胜率。",
          "持有 5–10 天：20 日 +1.39% / 10 日 +0.73% / 5 日 +0.45% / 1 日 +0.10%；成本/天 = 0.30% ÷ 持有天数。",
          "单票 5–8% 仓位，分 2–3 笔；20 日涨幅 ≥60% 的过热票不给目标价。"
        ]
      },
      meyer: {
        title: "④ 万业企业(600641) 现在的位置（用户提到的个例）",
        rows: [
          { label: "近 20 日 / 近 60 日涨幅", v: "+51.6% / +6.9%" },
          { label: "61 日区间位 / 当日涨幅", v: "100% / +7.87%" },
          { label: "距 MA10 / 距 MA20", v: "+47.2% / +40.0%（远在均线上方）" },
          { label: "当前成交额 / 距 10% 涨停上限", v: "80.2 亿 / 还需 +1.4% 即涨停（追不进）" },
          { label: "它为什么不在左侧池 / 本栏可挂单行", v: "左侧要求区间位 ≤35%，它 100%；本栏要求回到 MA10 ±3%，它 +47.2%" },
          { label: "它在本项目记分卡上被扣的分", v: "①位置 >65% 档 −6 分 + ②20日涨幅 ≥25% 档 −5 分（这两条就是「不追已大涨」的规则化）" },
          { label: "它历史上 45 次「20日涨幅≥30% 且 区间位≥90%」时点的后续", v: "后1日 +0.75% / 后5日 +2.53% / 后20日 −4.46%；胜率 52%→35%" },
          { label: "结论", v: "它若要买，只有「次日开盘（含涨停上限）追入 + 1–5 天必走」一条，且要接受 45–50% 的亏钱概率" }
        ]
      },
      heat: {
        title: "⑤ 本项目最像「买活跃股」的那条信号，point-in-time 复核后是**负的**",
        rows: [
          { label: "backtest_data.js 里的读数（**用当前快照**算历史日）", v: "股性升温 20 日 超额 +7.21% · 胜率 80%（n=60）" },
          { label: "_heat_study.js 的 point-in-time 复核（30/60 日股性逐日重算 + 逐日截面排名）", v: "触发 272 次 / 559 天" },
          { label: "次日开盘 池内超额 1 / 3 / 5 / 10 / 20 日", v: "−0.59 / −1.70 / −2.24 / −2.05 / +0.28%（扣费 −0.89 ~ −2.54%）" },
          { label: "胜率 / 原始收益（升温组 vs 全池）", v: "31–47% / 5 日 −2.32% vs +0.67%" },
          { label: "量能状态分档（1 日）", v: "缩量 −1.04% · 中性 −0.45% · 放量 +0.08%" }
        ],
        verdict: "→ **+7.2% 是「用当前股性给历史日打分」造出来的假读数**：今天活跃的票，历史那天也被记成活跃。" +
          "真正逐日重算后，最活跃的那批次日到 10 日**一直被池子跑输**。⇒ 「买股性升温」这条最诱人的路，本项目已经自行否证过。"
      },
      sustained: {
        title: "⑥ 顺便量了万业企业自己的股性：它不是「升温」，是**持续高活跃**",
        rows: [
          { label: "最近 12 日的 s30 / s60", v: "s30 43.8~56.2（在**下降**）· s60 89.3~95.8（一直很高）" },
          { label: "判断", v: "s60 远高于 s30 ⇒ 属 signals_core 明确定义的「持续活跃」，**不是**升温触发（升温度要求 60 日排名还没进前列）" },
          { label: "含义", v: "它是「已经热了很久的票」，不是「刚开始热」；本项目对前者（股性因子）实测 IC 全为负、后者（升温）point-in-time 复核为负" }
        ]
      },
      basis: "口径：全池 929 只 · **次日开盘成交** · 池内超额（减当日全池等权）· 往返成本 0.30% · 事件冷却 10 日。" +
        "两段面板：**生产 499 天**（2024-08-07~2026-08-27 · daily_bars_long.js）与**冻结长历史 859 天**" +
        "（2023-02-15~2026-08-27 · backups/longhist/data · 另一条复权序列）；冻结那份是把**同一个脚本**指向副本跑的" +
        "（`DSH_DATA_DIR=…\\backups\\longhist\\data`），口径一字未改 —— 所以两列可直接比。" +
        "复现：`node tools/dev/_mom_study.js` · `node tools/dev/_rsp_study.js` · `node tools/dev/_heat_study.js`。" +
        "与本项目既有结论的关系：roadmap §九十八 已实测「上升趋势中的回调」同一形态的超额由大盘量能状态决定" +
        "（放量 +0.59%/5日 t2.6 对 缩量 −0.62% t−2.4）—— 上面的状态分档就是按那条教训复核的。" +
        "★ 2026-09-25 复检的结论：**那条状态依赖只在短窗口成立** —— 长样本上右侧的档位顺序会反过来（见 verdict）。"
    }
  };
}
/* 瘦身：数据包要的是"能照着下单的那几行"，不是 429 只全集（全集会让包超预算）。
 *
 * ★ 两个上限都必须有，而且**必须披露被截掉多少**：
 *   · 观察池 429 只 → 只留前 poolN（按距 MA60 深→浅）；
 *   · 预告**通常** 20–30 只，但它是"当天放量收阳"的集合，**没有上界** —— 普涨日可以到几百只。
 *     所以预告也要截（turnsN），否则某一天就会把数据包顶爆（实测单行 ≈250B：
 *     100 只 = +25KB，而包里只剩 4KB 余量）。截掉的部分让界面写清"共 M 只，看 CLI"。
 *   截断只影响**展示**：counts.turn / counts.pool 始终是真实规模，不做假。 */
function trim(out, poolN, turnsN) {
  if (!out || out.error) return out;
  const n = poolN == null ? 20 : poolN;
  const tn = turnsN == null ? 30 : turnsN;
  /* ★ 2026-10-09 瘦身：Select 块**不再重复整行**（主清单发并集、Select 只发码集）；并集**必须截断**（否则会把全量 79/526 塞进包）。 */
  const mk = function (base, sel, n) {
    const b = (base || []).filter(function (r) { return r && r.code; }).slice(0, n);
    const s = (sel || []).filter(function (r) { return r && r.code; }).slice(0, n);
    const codes = s.map(function (r) { return r.code; }), seen = new Set(b.map(function (r) { return r.code; }));
    return { rows: b.concat(s.filter(function (r) { return codes.indexOf(r.code) >= 0 && !seen.has(r.code) && seen.add(r.code); })), codes: codes };
  };
  const T = mk(out.turns, out.turnsSelect, tn), P = mk(out.pool, out.poolSelect, n);
  const rAll = Array.isArray(out.rightAll) ? out.rightAll : (out.rightSide || []).map(r => r.code);
  return { gen: out.gen, asOf: out.asOf, snapTs: out.snapTs, todayUsed: out.todayUsed,
    barLast: out.barLast, n: out.n, rule: out.rule, counts: out.counts, staleness: out.staleness, disclaimer: out.disclaimer,
    turns: T.rows, turnsShown: Math.min(tn, out.turns.length), turnsTotal: out.turns.length,
    pool: P.rows, poolShown: Math.min(n, out.pool.length), poolTotal: out.pool.length, poolSelect: P.codes,
    poolSelectShown: Math.min(n, (out.poolSelect || []).length), poolSelectTotal: (out.poolSelect || []).length,
    turnsSelect: T.codes,
    turnsSelectShown: Math.min(tn, (out.turnsSelect || []).length), turnsSelectTotal: (out.turnsSelect || []).length,
    /* 右侧强势回踩：上限与预告同口径（tn），并同样披露真实规模 */
    rightSide: (out.rightSide || []).slice(0, tn), rightShown: Math.min(tn, (out.rightSide || []).length),
    rightTotal: out.counts ? out.counts.right : null, rightNote: out.rightNote || null,
    rightSelectShown: Math.min(tn, (out.rightSelect || []).length),
    rightSelectTotal: out.counts ? out.counts.rightSelect : null,
    /* 左右两侧各自的量能状态适用规则（纯标量，很小） */
    stateGates: out.stateGates || null,
    /* ★ 过滤码集（2026-09-25 用户要求"标志做成可过滤选项"）。
     *   与展示列表**故意分开**：`pool` 只发 20 行（省体积），但过滤必须覆盖**全池 489 只** ——
     *   否则用户点"左侧·低位池"只能筛出前 20 只，那是错的。这里只发代码、且**逗号连接成一个字符串**
     *   （而不是 JSON 数组）：省掉 489 对引号与逗号 ≈ 1.6KB。
     *   ★ 2026-09-26 用户决定**去掉左侧两枚徽章与两个侧别芯片**（同一条规则已由信号家族的
     *     「低位观察 / 低位转折」表达，实时口径），所以 `leftPool` / `leftTurn` 不再下发 ——
     *     这是数据包里最大的一处集合适配，省 **≈3.4KB**（489 个 6 位代码 + 逗号）。
     *   ⚠ 只发**界面真的会筛的**；加键之前先问"界面有没有这个 chip"—— 额度是按字节卡的。 */
    filterCodes: {
      rightSide: rAll.join(",")
    } };
}

function writeJson(out, dir) {
  const p = path.join(dir || __dirname, WF_NAME);
  fs.writeFileSync(p, JSON.stringify(out, null, 1));
  return { saved: true, path: p, bytes: fs.statSync(p).size,
    counts: out.counts, asOf: out.asOf, barLast: out.barLast };
}
function readJson(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || __dirname, WF_NAME), "utf8")); }
  catch (e) { return null; }
}

/* 收盘链入口：与 picks_core.refresh 同一套守卫形状（≥15:05 且当日未生成），
 * 这样它可以和别的 do* 步骤并排挂在收盘链上，重复调用不会写第二遍。 */
let doneDay = null;
function refresh(dir, opts) {
  const o = opts || {};
  const d = dir || __dirname;
  const now = new Date();
  const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  if (!o.force) {
    if (now.getHours() * 60 + now.getMinutes() < 15 * 60 + 5) return { saved: false, reason: "未到收盘时间" };
    if (doneDay === day) return { saved: false, reason: "当天已生成" };
  }
  try {
    /* 工程化 P8：不再 require picks_core（那与 `picks_core → leftside_core` 构成环）。
     * ctx 与 panelDays 由调用方注入：close_chain / leftside_watch（server 层）或 picks_core（同层）。 */
    const buildCtx = o.buildCtx, panelDays = o.panelDays;
    const ctx = (o.ctx && !o.ctx.error) ? o.ctx
      : (typeof buildCtx === "function" ? buildCtx(d, o) : null);
    if (!ctx || ctx.error) return { saved: false, reason: (ctx && ctx.error) || "未注入 ctx/buildCtx：core 不直接依赖 picks_core" };
    const out = compute(ctx);
    if (out.error) return { saved: false, reason: out.error };
    /* 历史复盘（前瞻收益）写进 json，供界面显示「过去 N 日预告的实测收益」。
     * 复盘依赖 panelDays（约 7s），只在收盘链重算时算一次；不幂等也不影响清单本体。 */
    try { out.verify = verify(ctx, {}, panelDays); }
    catch (e) { out.verify = { error: e.message }; }
    /* 幂等：同一交易日的日线已经算过就跳过（force 可覆盖）。
     * 用 barLast 而不是内存变量判断 —— 进程重启后仍然正确。 */
    const prev = readJson(d);
    if (!o.force && prev && String(prev.barLast) === String(out.barLast) &&
        String(prev.todayUsed) === String(out.todayUsed)) {
      doneDay = day;
      return { saved: false, reason: "当天已生成（" + out.barLast + "）", counts: out.counts };
    }
    const w = writeJson(out, d);
    doneDay = day;
    return Object.assign({ date: out.asOf, stale: out.counts.stale }, w);
  } catch (e) { return { saved: false, error: e.message }; }
}

/* 左侧交易 · 历史复盘（前瞻收益验证）
 * 把"没有已验证超额"从文档结论（左侧交易改造方案.md §四/§六）变成**可重跑**的入口：
 * 回放生产规则"转折触发"（low = dev60<0 且 pos≤posMax；turn = low + 涨≥chgMin + 量比≥volX），
 * 用 picks_core.panelDays 的历史面板（含 fo{h} 次日开盘口径前瞻收益），
 * 逐日统计 turn 集合的前瞻收益与当日全池均值（超额基准），输出均值/胜率/非重叠 t。
 * 口径与 _ls_leftside.js 一致；依赖 panelDays → 与短线/中线回测同一套面板，不另起回放。 */
function verify(ctx, opts, panelDaysFn) {
  const o = opts || {};
  const hs = (o.horizons || [3, 5, 10]).slice().sort((a, b) => a - b);
  const cfg = (ctx.cfg && ctx.cfg.ls) || { posMax: 35, chgMin: 2, volX: 1.3 };
  let built;
  /* 工程化 P8：panelDays 必须由调用方注入（picks_core 自己就是注入者）——
   * 不再回退 require picks_core，否则又是 core 内部环。 */
  if (typeof panelDaysFn !== "function") return { error: "未注入 panelDays：core 不直接依赖 picks_core" };
  built = panelDaysFn(ctx, { horizons: hs });
  if (!built || built.error) return { error: (built && built.error) || "面板缺失" };

  const isNum = v => v != null && isFinite(v);
  const stats = a => { const x = a.filter(isNum); if (!x.length) return { n: 0, mean: null, sd: null };
    const m = x.reduce((p, q) => p + q, 0) / x.length;
    return { n: x.length, mean: m, sd: x.length > 1 ? Math.sqrt(x.reduce((p, q) => p + (q - m) * (q - m), 0) / (x.length - 1)) : null }; };
  /* 非重叠 t：每 h 天取一格（与 _ls_leftside.js 同一口径） */
  const tIndep = (daily, h) => { const s = []; for (let i = 0; i < daily.length; i += h) if (isNum(daily[i])) s.push(daily[i]);
    const st = stats(s); return { n: st.n, t: (st.n && st.sd > 0) ? st.mean / (st.sd / Math.sqrt(st.n)) : null }; };

  const byH = {};
  hs.forEach(h => {
    const turnDaily = [], turnRaw = [];
    let turnN = 0, dayN = 0;
    built.days.forEach(d => {
      const pool = stats(d.rows.map(r => r['fo' + h])).mean;
      if (pool == null) return;
      const t = d.rows.filter(r => {
        const low = isNum(r.fx_dev60) && r.fx_dev60 < 0 && isNum(r.f_pos) && r.f_pos <= cfg.posMax;
        return low && isNum(r.f_vol) && r.f_vol >= cfg.volX && isNum(r.chg1) && r.chg1 >= cfg.chgMin;
      });
      if (!t.length) return;
      dayN++;
      const exs = t.map(r => (isNum(r['fo' + h]) ? r['fo' + h] - pool : null));
      turnN += t.length;
      turnDaily.push(stats(exs).mean);
      t.forEach(r => { if (isNum(r['fo' + h])) turnRaw.push(r['fo' + h]); });
    });
    const raw = stats(turnRaw), ex = stats(turnDaily), ti = tIndep(turnDaily, h);
    byH[h] = {
      turnN, dayN,
      rawMean: raw.mean == null ? null : +raw.mean.toFixed(2),
      winPct: raw.n ? +(turnRaw.filter(x => x > 0).length / raw.n * 100).toFixed(1) : null,
      exMean: ex.mean == null ? null : +ex.mean.toFixed(2),
      tIndep: ti.t == null ? null : +ti.t.toFixed(2), nIndep: ti.n
    };
  });
  RowStore.release(built.days, ctx);                 /* L5：verify 只留统计量 */
  return { horizons: hs, days: built.days.length,
    rule: { posMax: cfg.posMax, chgMin: cfg.chgMin, volX: cfg.volX }, byH };
}

module.exports = { compute, verify, trim, writeJson, readJson, refresh, WF_NAME };
