#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * night_core.js — 「🌙 明日作战单」：每天晚上 22:00 后生成次日候选池（短线/中线/左侧三策略）
 *
 * 输入：A股当日收盘（daily_bars_long.js 的最后一根 K + 收盘快照）
 *       + 美股（us_fetch，当晚盘中）
 *       + 期货（futures_fetch，夜盘）
 * 输出：night_data.js
 *   · short.picks  短线 10 只（v2 记分卡 + 现有门槛）
 *   · mid.picks    中线 10 只（**同一套排序** + 更严的中期准入过滤器）
 *   · 每只带：分数/环节/建议仓位/外部联动标签/失效条件（止损价·离场均线·最晚持有日）
 *   · plan.fade    昨日在池、今日掉出的代码（"退潮"名单，供减仓参考；不依赖持仓）
 *   · cross        隔夜跨市场环境（美股档位 + 期货异动 + 联动标签）
 *   · leftside     左侧交易方案（低位观察池 + 预告 + 预挂限价；同源于 leftside_core）
 *
 * ★★ 两条必须写在文件里的诚实约束 ★★
 *  ① 短线池与中线池的**排序是同一个 v2 记分卡** —— 因为 IC 矩阵显示中线只有 6 个非重叠窗口，
 *    没有证据支持换排序。两池的差别落在**准入过滤器**与**持有期**上，不在打分公式上。
 *    界面与 CLI 都会报出两池的**重叠率**，让"它们到底有多不同"变成可读的数字。
 *  ② 美股/期货那一层**不可回放**，因此**不参与排序**、不改分数，只做环境档位与联动标签。
 *
 * 用法：
 *   node night_core.js                  # 抓美股+期货，生成 night_data.js
 *   node night_core.js --json           # 只打印不写盘
 *   node night_core.js --offline        # 不抓网络（美股/期货层留空并如实标注）
 *   node night_core.js --no-write
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const TZ = require("../shared/tz.js");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const OUT_NAME = "night_data.js";

/* 中线准入过滤器（**工程约束，不是收益主张** —— 它们说的是"能不能拿住 20 天"）。
 * ★ 定义只有一处：picks_core.CFG.MID_FILTER。这里**不重新声明**，否则"选股连榜的中线榜"
 *   与"明日作战单的中线池"会慢慢分叉成两套准入（本项目最忌讳的那种缺陷）。 */
const PC0 = require("./picks_core.js");
const MID_FILTER = PC0.CFG.MID_FILTER;

/* 隔夜档位 → 仓位系数（**建议，不是硬拦**）。
 * 这一层不可回放，所以它只改"建议仓位"，**不改名单、不改分数** —— 名单仍由可回放的 v2 决定。
 * 系数是约定值，不是拟合出来的；写在这里是为了可审计、可覆盖（NIGHT_REGIME_FACTOR）。 */
const REGIME_FACTOR = { "risk-on": 1.0, neutral: 0.7, "risk-off": 0.5 };
const REGIME_PLAYBOOK = {
  "risk-on": "隔夜风险偏好回升：建仓按建议仓位执行；加仓可正常做。",
  neutral: "隔夜中性：建仓按建议仓位的七成；加仓只在已浮盈时做。",
  "risk-off": "隔夜风险偏好回落：建仓按建议仓位的五成、且只做前 5 只；加仓需已浮盈；减仓优先级最高。",
  unknown: "隔夜档位未知（美股抓取失败）：仓位建议不可用，只按名单执行，并自行降低总仓位。"
};
function regimeFactor(level) {
  const env = process.env.NIGHT_REGIME_FACTOR;
  if (env) { try { const o = JSON.parse(env); if (o && typeof o[level] === "number") return o[level]; } catch (e) { /* 非法 JSON 忽略 */ } }
  return REGIME_FACTOR[level] == null ? null : REGIME_FACTOR[level];
}

function ma(bars, code, dayIdx, n) {
  const b = bars[code];
  if (!b || !Array.isArray(b.c)) return null;
  const off = b.c.length - (dayIdx + 1);
  const end = b.c.length - off;                 // = dayIdx+1
  if (end < n) return null;
  const seg = b.c.slice(end - n, end);
  if (seg.some(x => x == null || !(x > 0))) return null;
  return seg.reduce((a, x) => a + x, 0) / n;
}
function chgN(bars, code, dayIdx, n) {
  const b = bars[code];
  if (!b || !Array.isArray(b.c)) return null;
  const end = dayIdx + 1;
  if (end - 1 - n < 0) return null;
  const a = b.c[end - 1 - n], z = b.c[end - 1];
  return (a > 0 && z > 0) ? (z / a - 1) * 100 : null;
}

function buildPools(ctx, opts) {
  const o = opts || {};
  const PC = require("./picks_core.js");
  const dayIdx = o.dayIdx == null ? ctx.n - 1 : o.dayIdx;
  const live = o.live !== false;                 // 22:00 用收盘快照（与 15:05 那次同源）
  /* ★ 两池直接复用 picks_core 的两条轨道（track: short / mid）——
   *   「选股连榜拆成短线和中线」之后，作战单的两池与连榜面板的两榜必须是**同一份定义**，
   *   否则同一只票在 22:00 的单子里叫"中线候选"、在 15:05 的连榜里却进不了中线榜。
   *   权重也由 pickDay 按最终的 10 只算好（此前在 night 里重算，还踩过共享对象被覆盖的坑）。 */
  const sStats = {}, mStats = {}, rej = {};
  const short = PC.pickDay(ctx, dayIdx, { live: live, top: 10, variant: o.variant, track: "short", statsOut: sStats });
  const mid = PC.pickDay(ctx, dayIdx, { live: live, top: 10, variant: o.variant, track: "mid",
    statsOut: mStats, rejectOut: rej });
  return { dayIdx: dayIdx, live: live, cands: sStats.candidates, short: short, mid: mid,
    midCandidates: mStats.candidates, midRejected: rej, filter: MID_FILTER,
    universe: ctx.stocks.length };
}

/* 失效条件：把"什么时候该走"变成可执行的价格与日期 */
function exitPlan(p, profile, ctx, code, dayIdx) {
  const b = ctx.bars[code];
  const last = b ? b.c[b.c.length - 1] : null;
  const hold = profile === "mid" ? { maxDays: 20, maExit: 20, stopPct: -8, takePct: 25 }
    : { maxDays: 5, maExit: 5, stopPct: -4, takePct: 8 };
  const mExit = ma(ctx.bars, code, dayIdx, hold.maExit);
  return {
    stopPrice: last == null ? null : Math.round(last * (1 + hold.stopPct / 100) * 100) / 100,
    takePrice: last == null ? null : Math.round(last * (1 + hold.takePct / 100) * 100) / 100,
    maExitPrice: mExit == null ? null : Math.round(mExit * 100) / 100,
    maExitName: "MA" + hold.maExit,
    maxDays: hold.maxDays,
    rule: "次日开盘买入；之后每天收盘前按「破 MA" + hold.maExit + " / " + hold.stopPct + "% / +" +
      hold.takePct + "%」三条线判一次，最晚第 " + hold.maxDays + " 个交易日平掉"
  };
}

/* 某一天"在池"的代码集合。★ 必须取**两条轨道的并集**：
 * 作战单的两池就是「短线榜 ∪ 中线榜」（picks ∪ picksMid），只看短线会把
 * "只在中线榜里"的持仓误判成"已掉出池子" —— 而掉出池子正是减仓弱信号的输入。
 * 拆榜前只有 picks，所以老日志的行为不变。 */
function codesOfDay(d) {
  const s = {};
  if (!d) return s;
  ["picks", "picksMid"].forEach(f => { (d[f] || []).forEach(p => { if (p && p.code) s[p.code] = 1; }); });
  return s;
}

/* 池子历史：每个代码**最近一次在池是几天前**（0 = 今天）。
 * 为什么要它：实测每日换手 8.39/10 —— "今天不在池里"几乎必然发生，
 * **单日掉出池子不携带任何信息**，不能当减仓理由。只有"连续多日不在池"才算弱信号。 */
function poolHistory(dir, opts) {
  const o = opts || {};
  const maxDays = o.maxDays || 15;
  try {
    const PC = require("./picks_core.js");
    const log = PC.loadLog(dir);
    const ds = (log.days || []).filter(d => (!d.rule || d.rule === PC.CFG.rule));
    if (!ds.length) return { days: 0, lastSeen: {}, maxDays: maxDays, note: "日志为空" };
    const last = {};
    ds.forEach((d, i) => { const s = codesOfDay(d); Object.keys(s).forEach(c => { last[c] = i; }); });
    const n = ds.length, out = {};
    Object.keys(last).forEach(c => {
      const since = n - 1 - last[c];
      if (since <= maxDays) out[c] = since;
    });
    return { days: n, from: ds[0].date, to: ds[n - 1].date, maxDays: maxDays, lastSeen: out,
      tracks: ["picks", "picksMid"],
      note: "值 = 距最近一次在池的天数（0＝今天在池），超过 " + maxDays + " 天的不列出。" +
        "★ 「在池」取**短线榜 ∪ 中线榜**（作战单的两池就是这两榜）；实测每日换手 8.39/10 → " +
        "**单日掉出池子不是信号**；要 since ≥ 3 才算弱信号。" };
  } catch (e) { return { days: 0, lastSeen: {}, maxDays: maxDays, note: "读取失败：" + e.message }; }
}

/* 退潮名单：昨日在池、今日不在池（不依赖持仓，客观可复算）。
 * 同样按**两榜并集**算，否则中线榜的票会被天天判成"退潮"。 */
function fadeList(dir, todayCodes) {
  try {
    const PC = require("./picks_core.js");
    const log = PC.loadLog(dir);
    const days = (log.days || []).filter(d => (!d.rule || d.rule === PC.CFG.rule));
    if (days.length < 2) return { codes: [], note: "日志不足 2 日" };
    const prev = days[days.length - 2], cur = days[days.length - 1];
    const now = {}; (todayCodes || []).forEach(c => { now[c] = 1; });
    const inCur = codesOfDay(cur);
    const out = [];
    Object.keys(codesOfDay(prev)).forEach(c => {
      if (now[c] || inCur[c]) return;
      const p = (prev.picks || []).filter(x => x.code === c)[0] || (prev.picksMid || []).filter(x => x.code === c)[0] || { code: c };
      out.push({ code: c, name: p.name, seg: p.seg, score: p.score, lastDate: prev.date });
    });
    return { codes: out, from: prev.date, note: "昨日在池、今日掉出（两榜并集口径）—— 供减仓参考，**不是卖出信号**" };
  } catch (e) { return { codes: [], note: "读取失败：" + e.message }; }
}

/* 规避标记：近 N 个交易日内有「龙虎榜 / 大宗 / 调研」的池内代码（**纯提示，不改分不改榜**）。
 * 依据：事件回测（roadmap §九十三）——龙虎榜（尤其买方）/大宗 → 10~20 日超额 −1.66% ~ −8.96%，
 * 方向一致但样本不足（E2）→ 只作「不追高 / 减仓参考」的负向提示，不作买卖指令。 */
function avoidList(ctx, dir, opts) {
  const o = opts || {};
  const N = o.windowDays || 10;
  try {
    /* events_data.js 是收盘链产物 → 走新鲜读取（防服务器长驻时 require 缓存拿到旧事件） */
    const EV = PC0.freshRequire(path.join(DATA, "events_data.js")).EVENTS || {};
    const now = ctx.n - 1;
    const pool = {};
    (ctx.stocks || []).forEach(s => { pool[s.code] = s; });
    const map = {};
    const hit = (code, kind, date) => {
      const ymd = String(date || "").slice(0, 10).replace(/-/g, "");
      if (!ymd) return;
      const i = ctx.dayIdxOfDate ? ctx.dayIdxOfDate(ymd) : null;
      if (i == null || now - i > N) return;            // 只看近 N 个交易日
      const st = pool[code] || {};
      map[code] = map[code] || { code: code, name: st.name || "", seg: st.seg || "", kinds: {}, last: "" };
      map[code].kinds[kind] = 1;
      if (ymd > map[code].last) map[code].last = ymd;
    };
    Object.keys(EV).forEach(code => {
      const e = EV[code];
      (e.lh || []).forEach(x => hit(code, "龙虎榜", x.d));
      (e.dz || []).forEach(x => hit(code, "大宗", x.d));
      (e.dy || []).forEach(x => hit(code, "调研", x.d));
    });
    return Object.keys(map).map(c => {
      const m = map[c];
      return { code: m.code, name: m.name, seg: m.seg,
        kinds: Object.keys(m.kinds), date: m.last };
    }).sort((a, b) => (a.date < b.date ? 1 : -1));
  } catch (e) { return []; }
}

function build(dir, opts) {
  const o = opts || {};
  const PC = require("./picks_core.js");
  const d = path.resolve(dir || DIR);
  const crossP = o.cross !== undefined ? Promise.resolve(o.cross)
    : (o.offline ? Promise.resolve({ regime: { level: "unknown", note: "离线模式：未抓美股/期货" },
        tags: {}, bySeg: {}, us: { n: 0 }, fut: { hot: [] },
        disclosure: "★ 离线模式：美股/期货层未抓取，档位未知。这一层本来就不参与排序。" })
      /* 工程化 P8：抓取器由调用方注入（core 不直接依赖 fetch 层）—— server.js 会带上。
       * ★ N117：`cross_core.build()` 返回的是**普通值**（不是 Promise）⇒ 这里必须包 `Promise.resolve()`，
       *   否则没注入抓取器时第 221 行崩 `crossP.then is not a function`，把可读的 `{error}` 换成 TypeError。 */
      : Promise.resolve(require("./cross_core.js").build(d, { usFetch: o.usFetch, futFetch: o.futFetch })));
  return crossP.then(cross => assemble(d, cross, o));
}

/* 组装（**同步**）—— 与抓取分开，测试才能在不打网络、不 await 的情况下验全部规则。
 * build() = 解析外部环境（可能 await）→ assemble()。 */
function assemble(dir, cross, opts) {
  const o = opts || {};
  const PC = require("./picks_core.js");
  const d = path.resolve(dir || DIR);
  const ctx = o.ctx || PC.buildCtx(d, {});
  if (ctx.error) return { error: ctx.error };
  const pools = buildPools(ctx, o);
  const prof = PC.profileOf({ profile: "short" });
  {
    /* 外部环境缺失（离线 / 抓取失败）时**补一个显式的空环境**，而不是让 cross 变成 null：
     * 下游（界面与数据包）永远拿到同一个形状，也永远能看到"这一层没抓到"。 */
    const cx = cross || { regime: { level: "unknown", note: "离线模式：未抓取美股/期货" },
      tags: {}, bySeg: {}, us: { n: 0 }, fut: { hot: [] },
      disclosure: "★ 离线模式：美股/期货层未抓取，档位未知。这一层本来就不参与排序。" };
    cross = cx;
    const level = (cx.regime || {}).level || "unknown";
    const rf = regimeFactor(level);
    const segNet = cx.bySeg || {};
    const tagOf = c => (cx.tags && cx.tags[c]) || null;
    const pack = (list, kind) => list.map(p => {
      const t = tagOf(p.code);
      /* 环节级联动：美国/期货的映射是**代码级**的，而池子里常出现"同环节但不同代码"的标的 ——
       * 这是把映射聚合到环节后的读数，标注为「环节级」，不当成个股映射。 */
      const st = segNet[p.seg] || null;
      const ep = exitPlan(p, kind, ctx, p.code, pools.dayIdx);
      return {
        code: p.code, name: p.name, seg: p.seg, score: p.score, max: p.max, rank: p.rank,
        grade: p.grade, amountYi: p.amountYi, capYi: p.capYi, sizeBand: p.sizeBand,
        chg: p.chg, weight: p.weight,
        adjWeight: (rf == null || p.weight == null) ? null : Math.round(p.weight * rf * 10) / 10,
        lastClose: ctx.bars[p.code] ? ctx.bars[p.code].c[ctx.bars[p.code].c.length - 1] : null,
        /* 外部联动（不可回放的那一层）：net 正=偏利好、负=偏承压；没有联动就是 null */
        tag: t ? { net: t.net, hits: t.hits, level: "个股",
          why: t.us.concat(t.fut).slice(0, 3).map(x => x.symName + " " +
            (x.chg > 0 ? "+" : "") + x.chg + "% → " + x.label + (x.dir < 0 ? "（承压）" : "")) } : null,
        segTag: st ? { net: st.net, n: st.n, level: "环节" } : null,
        exit: ep,
        reasons: (p.reasons || []).slice(0, 5)
      };
    });
    const shortPicks = pack(pools.short, "short");
    const midPicks = pack(pools.mid, "mid");
    /* 两池重叠率 —— 让"它们到底有多不同"变成数字（写死一句"两块板子不同"是没意义的） */
    const sSet = {}; shortPicks.forEach(p => { sSet[p.code] = 1; });
    const both = midPicks.filter(p => sSet[p.code]).length;
    const fade = fadeList(d, shortPicks.map(p => p.code).concat(midPicks.map(p => p.code)));
    const ph = poolHistory(d, {});
    /* ★ 左侧交易方案：与短线/中线并排进「明日作战单」。
     * 算法只在 leftside_core.compute（单一真相源）—— 这里只是**展示**同一份结果，
     * 与 leftside_watch.json / picks_data.js 的 pack.leftside 同源，不会分叉。
     * 左侧不消费美股/期货（只看 A股收盘价/量能），所以 22:00 算与 15:05 收盘链算结果一致。 */
    let leftside = null;
    try {
      const LS = require("./leftside_core.js");
      leftside = LS.trim(LS.compute(ctx), 20, 30);
    } catch (e) { leftside = { error: "左侧清单生成失败：" + e.message }; }

    const data = {
      meta: { gen: TZ.isoLocal(), date: ctx.meta && ctx.meta.last, rule: PC.CFG.rule,
        variant: PC.CFG.variant, universe: pools.universe, candidates: pools.cands,
        barsLast: ctx.meta && ctx.meta.last, finishBy: "次日 09:25 前有效" },
      /* ★ 方向层：必须排在名单**之前**。作战单原来直接给"短线 10 只 / 中线 10 只"，
       *   普跌日里那两份名单的超额只说明"跌得比平均少"，不等于能赚钱（2026-09-24 外审）。
       *   口径：基于生成当日（barsLast）的池内宽度，不是对次日的预测。 */
      breadth: (function () {
        try { return PC.breadthAt(ctx, pools.dayIdx, { live: pools.live }); }
        catch (e) { return { error: "方向层计算失败：" + e.message }; }
      })(),
      /* ★ 量能档位建议（口径 = **前一交易日**，见 CFG.REGIME_ADVICE）。
       *   只出提示：不改名单、不改分数、不加仓位系数。 */
      regimeAdvice: (function () {
        try { return PC.regimeAdviceOf(ctx, pools.dayIdx); }
        catch (e) { return { error: "量能建议计算失败：" + e.message }; }
      })(),
      cross: cross,
      short: { picks: shortPicks, rule: "v2 记分卡 + 现有门槛", hold: prof.hold.label || "短线（5 日档）" },
      mid: { picks: midPicks, filter: pools.filter, rejected: pools.midRejected,
        candidates: pools.midCandidates,
        rule: "**同一套 v2 排序** + 更严的中期准入（质量 A/B · 成交额 ≥ 2 亿 · 收盘 > MA60 · 近 5 日 ≤ +25%）" },
      leftside: leftside,
      overlap: { both: both, pct: midPicks.length ? Math.round(both / midPicks.length * 100) : null,
        note: "两池排序相同 → 重叠率就是「准入过滤器把它们分开了多少」的直接读数" },
      /* 外部联动的**覆盖率**：池子里到底有多少只有联动读数。
       * 不报覆盖率就等于让人以为"每只都有外部依据" —— 实际经常是 0。 */
      tagCover: (function () {
        const all = shortPicks.concat(midPicks);
        const uniq = {}; all.forEach(p => { uniq[p.code] = p; });
        const arr = Object.keys(uniq).map(c => uniq[c]);
        return { picks: arr.length,
          codeLevel: arr.filter(p => p.tag).length,
          segLevel: arr.filter(p => !p.tag && p.segTag).length,
          none: arr.filter(p => !p.tag && !p.segTag).length,
          note: "个股级联动=美股/期货映射里**直接点名**了这只；环节级=同环节有映射；都没有则这一层对这只无话可说" };
      })(),
      playbook: { level: level, factor: rf, text: REGIME_PLAYBOOK[level] || REGIME_PLAYBOOK.unknown,
        note: "★ 档位只改**建议仓位**（adjWeight），不改名单、不改分数 —— 这一层不可回放，" +
          "名单仍只由可回放的 v2 记分卡决定。系数可用 NIGHT_REGIME_FACTOR 覆盖。" },
      plan: { fade: fade, poolHistory: ph, avoid: avoidList(ctx, d, {}),
        note: "建仓/加仓/减仓按**你的持仓**在前端合并计算（持仓是按账号隔离的，服务端不碰）。" +
          "服务端只出候选池、退潮名单、**距最近一次在池的天数**与档位建议。" +
          "★ 减仓判据**不能只看「是否在池」**：实测每日换手 8.39/10，单日掉出几乎必然发生；" +
          "以持仓自己的止损/目标/均线为主，poolHistory 的 since ≥ 3 天只作弱信号。" +
          "「规避」= 近 10 个交易日有龙虎榜/大宗/调研（事件回测负向，纯提示、不改分）。" },
      disclosure: [
        cross.disclosure || "美股/期货层不可回放，不参与排序。",
        "**先看方向层（breadth）再谈名单**：普跌日里名单的「超额」只说明跌得比平均少，不等于赚钱；下跌占比 >60% 时应先降仓位。",
        "短线池与中线池的**排序是同一个**（中线只有 6 个非重叠窗口，没有证据支持换排序）；差别在准入过滤器与持有期。",
        "「建仓/加仓/减仓」是**操作分类**，不是收益预测 —— 本项目当前没有任何结论达到「有超额」。",
        "质量等级用**当前快照**评估（面板层仍有前视）；中线过滤器因此是「工程约束」而不是可回放结论。"
      ]
    };
    if (o.write === false || HAS("--no-write")) return data;
    const file = path.join(d, OUT_NAME);
    fs.writeFileSync(file, "/* " + OUT_NAME + " — 明日作战单（由 night_core.js 于 " + TZ.isoLocal() +
      " 生成）\n * 短线 " + shortPicks.length + " 只 / 中线 " + midPicks.length + " 只 · 数据日 " +
      (data.meta.date || "—") + " · 规则 " + data.meta.rule + "\n" +
      data.disclosure.map(x => " * ⚠ " + x).join("\n") + " */\n" +
      "const NIGHT = " + JSON.stringify(data) + ";\n" +
      "if (typeof window !== \"undefined\") { window.NIGHT = NIGHT; }\n" +
      "if (typeof module !== \"undefined\" && module.exports) module.exports = { NIGHT: NIGHT };\n");
    data.written = file;
    data.bytes = fs.statSync(file).size;
    return data;
  }
}

/* ---------- 两个窗口的定时入口（供 boot_timers 调用；**窗口判定在 `night_schedule.js`**，★ 2026-10-06 ①） ---------- */
const NS = require("./night_schedule.js");
const TD = require("../shared/trading_days.js");
let doneKey = null;
function refresh(dir, opts) {
  const o = opts || {};
  /* 时钟可注入（o.now）：不然"什么时候才生成"这条守卫只能靠跑测试的钟点去验 ——
   * 那正是本项目刚修掉的那类时间依赖断言。 */
  const now = (o.now instanceof Date) ? o.now : new Date();
  const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  /* 夜窗 ≥22:00 出次日预览（原行为）；早窗 06:00–09:15 **重算一次**——那时美股整场与国内夜盘都已收，
   * 档位/联动比夜窗那份（美股刚开盘/未开盘）完整。两槽各一次（去重键 = 日|槽）。 */
  const due = o.force ? null : NS.dueSlot(now, { lastKey: doneKey });
  /* 早窗只认**交易日**：周末/节假日早上没有新的外部层可吃，跑一次只是重写同一份数据 + 打上游。
   * 夜窗不加这个门（次日开盘的前夜本来就该出，哪怕今天是假日）。 */
  if (due && due.kind === "am" && TD.dayStateOf(now, dir).state !== "trading") {
    return Promise.resolve({ saved: false, reason: "非交易日：早窗不重算（" + NS.dueReason(now, doneKey) + "）", day: day });
  }
  if (!o.force && !due) return Promise.resolve({ saved: false, reason: NS.dueReason(now, doneKey), day: day });
  return Promise.resolve(build(dir, o)).then(r => {
    if (r.error) return { saved: false, error: r.error, day: day };
    if (due) doneKey = due.key;
    return { saved: true, date: r.meta.date, slot: due ? due.kind : null, short: r.short.picks.length, mid: r.mid.picks.length,
      left: (r.leftside && r.leftside.error ? 0 : (r.leftside && r.leftside.counts ? r.leftside.counts.turn : null)),
      overlap: r.overlap.pct, bytes: r.bytes || 0, regime: (r.cross && r.cross.regime || {}).level, day: day };
  }).catch(e => ({ saved: false, error: e.message, day: day }));
}

module.exports = { build, assemble, buildPools, refresh, fadeList, poolHistory, avoidList, exitPlan, ma, chgN, MID_FILTER, codesOfDay, OUT_NAME };

if (require.main === module) {
  const KNOWN = ["--json", "--no-write", "--offline", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/core/night_core.js [--json] [--no-write] [--offline]"); if (_g.exit !== null) process.exit(_g.exit);   /* ★ N248：入参闸门（唯一实现 src/shared/cli_flags.js）—— `--help` 退 0、未知标志退 2，都在**写盘之前** */
  /* ★ N117：`build()` 可能**同步**返回（没注入抓取器时它递归一次就回一个错误对象）⇒ 直接 `.then` 会崩
   *   `crossP.then is not a function`，而文件头第 24 行恰把裸 `node night_core.js` 写成用法（这条入口一直是坏的）。 */
  Promise.resolve(build(DIR, { write: !HAS("--json") && !HAS("--no-write"), offline: HAS("--offline") })).then(r => {
    if (r.error) { console.error("[night] " + r.error); process.exit(1); }
    if (HAS("--json")) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
    console.log("\n===== 明日作战单（数据日 " + r.meta.date + " · " + r.meta.gen + "）=====");
    console.log("外部环境：" + ((r.cross || {}).regime || {}).level + "  " + (((r.cross || {}).regime || {}).note || ""));
    const hot = ((r.cross || {}).fut || {}).hot || [];
    if (hot.length) console.log("期货异动：" + hot.slice(0, 5).map(x => (x.pct > 0 ? "▲" : "▼") + x.name +
      " " + x.pct.toFixed(2) + "%").join(" · "));
    const show = (title, list, note) => {
      console.log("\n── " + title + "（" + list.length + " 只）" + (note ? "  " + note : ""));
      console.log("  " + "代码".padEnd(8) + "名称".padEnd(10) + "环节".padEnd(14) + "分".padStart(4) +
        "质量".padStart(5) + "成交额".padStart(8) + "仓位".padStart(7) + "  外部联动");
      list.forEach(p => console.log("  " + p.code.padEnd(8) + String(p.name).padEnd(10) +
        String(p.seg).padEnd(14) + String(p.score).padStart(4) + String(p.grade || "?").padStart(5) +
        String(p.amountYi == null ? "—" : p.amountYi + "亿").padStart(8) +
        String(p.weight == null ? "—" : p.weight + "%").padStart(7) + "  " +
        (p.tag ? (p.tag.net > 0 ? "+" : "") + p.tag.net + " " + p.tag.why[0] : "—")));
    };
    show("短线 10 只", r.short.picks);
    show("中线 10 只", r.mid.picks, "（过滤器剔除：" +
      Object.keys(r.mid.rejected).map(k => k + " " + r.mid.rejected[k]).join(" · ") + "；候选 " + r.mid.candidates + " 只）");
    if (r.leftside && !r.leftside.error) {
      const c = r.leftside.counts || {};
      console.log("\n── 左侧交易方案（观察池 " + c.pool + " 只 · 预告 " + c.turn + " 只 · 精选 " +
        c.poolSelect + "/" + c.turnSelect + "）—— 预挂限价锚 = 今收，见 leftside_watch.json");
      (r.leftside.turns || []).slice(0, 8).forEach(t => console.log("  " + t.code.padEnd(8) +
        String(t.name).padEnd(10) + String(t.seg).padEnd(12) + "涨 " + String(t.chg).padStart(6) +
        "%  预挂 " + (t.limitHint == null ? "—" : t.limitHint) + "  止损 " + (t.stopPrice == null ? "—" : t.stopPrice)));
    }
    console.log("\n两池重叠 " + r.overlap.pct + "%（" + r.overlap.both + "/" + r.mid.picks.length + "）—— " + r.overlap.note);
    console.log("外部联动覆盖率：" + r.tagCover.note + "\n  个股级 " + r.tagCover.codeLevel +
      " / 环节级 " + r.tagCover.segLevel + " / 无 " + r.tagCover.none + "（共 " + r.tagCover.picks + " 只）");
    console.log("档位手册（" + r.playbook.level + "，系数 " + r.playbook.factor + "）：" + r.playbook.text);
    console.log("  " + r.playbook.note);
    if (r.plan.fade.codes.length) {
      console.log("\n退潮（昨日在池、今日掉出，" + r.plan.fade.from + "）：" +
        r.plan.fade.codes.map(x => x.name + "(" + x.code + ")").join(" "));
      console.log("  " + r.plan.fade.note);
    }
    if ((r.plan.avoid || []).length) {
      console.log("\n规避（近 10 交易日有龙虎榜/大宗/调研，纯提示、不改分）：" +
        r.plan.avoid.map(x => x.name + "(" + x.code + "·" + x.kinds.join("/") + ")").join(" "));
    }
    console.log("\n失效条件示例（第 1 只）：" + JSON.stringify(r.short.picks[0] && r.short.picks[0].exit));
    console.log("\n" + r.disclosure.map(x => "⚠ " + x).join("\n⚠ "));
    if (r.written) console.log("\n→ " + r.written + "（" + Math.round(r.bytes / 1024) + " KB）");
  }).catch(e => { console.error("[night] 异常：" + e.message); process.exit(1); });
}
