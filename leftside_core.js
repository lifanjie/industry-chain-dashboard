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
 * 依赖：只依赖 tz.js / signals_core.js（**不依赖 picks_core**，否则 picks_core 引用它就成了循环）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const TZ = require("./tz.js");
const Signals = require("./signals_core.js");

const WF_NAME = "leftside_watch.json";

/* 计算：入参是 picks_core.buildCtx 的 ctx（需要 ctx.bars / ctx.meta / ctx.snap / ctx.stocks / ctx.grades）。
 * 返回 { gen, asOf, snapTs, todayUsed, barLast, n, rule, counts, staleness, disclaimer, turns, pool }。 */
function compute(ctx) {
  if (!ctx || ctx.error) return { error: (ctx && ctx.error) || "上下文缺失" };

  /* ★ 关键：meta.today 必须给出，否则 lsState / volBreak 无法判断"当日是否已在日线里"
   *   —— 判错的后果是今日被算两次（收盘序列多一根、量比把今天算进均量）。
   *   这里取**快照的交易日**：收盘后 == meta.last（当日已在日线里），
   *   次日盘前 > meta.last（日线仍是昨天，用实时价补一根）。两种情况都自动正确。 */
  const today = ctx.snap && ctx.snap.ts ? TZ.ymdLocal(ctx.snap.ts) : ctx.meta.calendarLast;
  const meta = Object.assign({}, ctx.meta, { today: String(today).replace(/-/g, "") });

  /* 历史截面（连续资金流用）—— 与 signals_view.js 的 sigHistIndex 同一形状。
   * 走 __dirname：leftside_core 与 history_export 同目录，三处调用方都跑在单进程看板的同一目录下。 */
  let hist = [];
  try {
    const HE = require("./history_export.js");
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
    rows.push({ code: st.code, name: st.name, seg: st.seg, price: d.f2, chg: d.f3,
      pos: ls.pos, dev60: ls.dev60, ma60: ls.ma60, volRatio: ls.volRatio, turn: ls.turn,
      stale: stale, barLast: b ? b.ld : null,
      /* 精选观察池的工程约束字段（与中线榜同口径：质量 A/B + 成交额 ≥2 亿） */
      grade: grades[st.code] || null, amountYi: d.f6 != null ? d.f6 / 1e8 : null,
      /* 预告价：方案 §4.4 实测"转折日开盘仅高于前收盘 0.37%" → 用今收作预挂限价的锚 */
      limitHint: d.f2,
      /* 止损价：执行层 P7「止损 −8% ~ −10%（不是 −4%）」—— 机械取 −8%（今收 × 0.92），
       * 落到每一行让"照着下单"更完整（纯机制，不涉及预测力）。 */
      stopPrice: (d.f2 != null && d.f2 > 0) ? +(d.f2 * 0.92).toFixed(2) : null });
  });
  const turns = rows.filter(r => r.turn).sort((a, b) => b.chg - a.chg);
  const pool = rows.slice().sort((a, b) => a.dev60 - b.dev60);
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
      select: "观察池 + 质量 A/B + 成交额 ≥ 2 亿（与中线榜同口径的工程约束，不声称 alpha）" },
    counts: { pool: rows.length, turn: turns.length, stale: nStale,
      poolSelect: poolSelect.length, turnSelect: turnsSelect.length,
      poolPct: +(rows.length / ctx.stocks.length * 100).toFixed(1) },
    /* ★ 陈旧度：界面上必须能看出"这份清单对哪一次开盘有效"。
     *   收盘后跑 → 日线已含当日 → 对**下一个交易日**开盘有效；
     *   盘前跑（快照比日线新）→ 引擎会用实时价补一根 → 对**今天**开盘有效。
     *   两种情况都合法，但读的人必须知道是哪种（判错的后果是照着一份过期清单挂单）。 */
    staleness: (function () {
      const last = String(ctx.meta.last || "").replace(/[^0-9]/g, "");
      const used = String(today || "").replace(/[^0-9]/g, "");
      return { barLast: ctx.meta.last, todayUsed: used, fresh: last === used, note: last === used
        ? "日线已含当日（收盘后口径）→ 清单对**下一个交易日开盘**有效"
        : "日线尚未含当日（盘前口径，用快照价补了一根）→ 清单对**今天开盘**有效" };
    })(),
    disclaimer: "观察/预告清单，非买入信号；无已验证超额（净超额 +0.07%/3日，t≈1.9，三段切分反号）。" +
      "唯一确定的优势在入场价：实测转折日开盘仅高于前收盘 0.37% → 必须**开盘前预挂限价**，" +
      "等信号确认再买会贵约 11%（002281：169.00 vs 188.00）。",
    turns: turns, pool: pool, poolSelect: poolSelect, turnsSelect: turnsSelect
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
  return { gen: out.gen, asOf: out.asOf, snapTs: out.snapTs, todayUsed: out.todayUsed,
    barLast: out.barLast, n: out.n, rule: out.rule, counts: out.counts, staleness: out.staleness,
    disclaimer: out.disclaimer,
    turns: out.turns.slice(0, tn), turnsShown: Math.min(tn, out.turns.length), turnsTotal: out.turns.length,
    pool: out.pool.slice(0, n), poolShown: Math.min(n, out.pool.length), poolTotal: out.pool.length,
    poolSelect: (out.poolSelect || []).slice(0, n),
    poolSelectShown: Math.min(n, (out.poolSelect || []).length), poolSelectTotal: (out.poolSelect || []).length,
    turnsSelect: (out.turnsSelect || []).slice(0, tn),
    turnsSelectShown: Math.min(tn, (out.turnsSelect || []).length), turnsSelectTotal: (out.turnsSelect || []).length };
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
    const pc = require("./picks_core.js");           // 延迟 require：避免与 picks_core → leftside_core 形成加载顺序耦合
    const ctx = (o.ctx && !o.ctx.error) ? o.ctx : pc.buildCtx(d, o);
    if (!ctx || ctx.error) return { saved: false, reason: (ctx && ctx.error) || "上下文构建失败" };
    const out = compute(ctx);
    if (out.error) return { saved: false, reason: out.error };
    /* 历史复盘（前瞻收益）写进 json，供界面显示「过去 N 日预告的实测收益」。
     * 复盘依赖 panelDays（约 7s），只在收盘链重算时算一次；不幂等也不影响清单本体。 */
    try { out.verify = verify(ctx, {}, pc.panelDays); }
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
  if (typeof panelDaysFn === "function") {
    built = panelDaysFn(ctx, { horizons: hs });
  } else {
    try { built = require("./picks_core.js").panelDays(ctx, { horizons: hs }); }
    catch (e) { return { error: "依赖 picks_core 失败：" + e.message }; }
  }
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
  return { horizons: hs, days: built.days.length,
    rule: { posMax: cfg.posMax, chgMin: cfg.chgMin, volX: cfg.volX }, byH };
}

module.exports = { compute, verify, trim, writeJson, readJson, refresh, WF_NAME };
