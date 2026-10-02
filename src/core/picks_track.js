/* =============================================================================
 * picks_track.js — **轨道读数族**：轨道解析 + 连榜 + 前瞻验证 + 单轨完整读数（P2 第 12 步拆出，210 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `trackOf` / `listFieldOf`   轨道解析（缺省 short；未知 track 名回退并显性标 fallback）
 *   `listDays`                  **可测量**日志日筛选（老日志缺 `picksMid` 字段：既不算入选也不算缺席）
 *   `streaks`                   连榜（含缺日、gaps、flowDays/bfDays 与 missedDays 如实上报）
 *   `verify`                    连榜档位 × 前瞻收益的验证（分桶 + 显著性判据）
 *   `trackMetaOf`               轨道元信息（前端表头照它写，不许前端自己拼一套口径）
 *   `trackPack`                 单条轨道的**完整读数**：连榜表 / 今日清单 / 组合 / 可测量天数
 *
 * 为什么合成一族：这七个符号共同构成「**这份名单连续几天在榜、它的前瞻收益到底算什么**」这条链 ——
 *   连榜语义（缺日怎么算）、可测量天数、验证分桶必须**同一套口径**，拆到两个模块就会各自漂移。
 * `--group=…` 量出「② = 1」（`profileOf`，本模块只借它取持有期档位）；③ 的 `statsOf`/`maeOf`/`verdict`
 * 与 ③b 的 `round`/`verifyOut` 由本模块自己 require。
 *
 * ★ 依赖注入（2 项）：`CFG`（对象本身）· `profileOf`（引擎的口径表，留在 core）。
 * ==========================================================================*/
"use strict";
const BTStats = require("./backtest_stats.js");   /* ★ 统计原语是零依赖叶子：不再反向 require backtest_core（那会成加载期环） */
const Stats = require("./picks_stats.js");
const Gates = require("./picks_gates.js");
/* 出包时补入场可行性标记：日志**逐日写入**、历史行不会被回放重写 ⇒ 只能在**服务时**算（否则老行永远没有它）。
 * ⚠ 坐标取自**日记录的 date**（`picks` 行里没有 date 字段 —— 用 `p.date` 会静默全 null）；详见 roadmap §一百九十七。 */
function enrichRisk(picks, dayDate, ctx) {
  const i = (ctx.dayIdxOfDate && dayDate) ? ctx.dayIdxOfDate(dayDate) : null;
  return (picks || []).map(function (p) {
    const r = i == null ? null : Gates.entryRiskOf(ctx.bars, p.code, i);
    return r ? Object.assign({}, p, { entryRisk: r }) : p;
  });
}
const statsOf = BTStats.statsOf, maeOf = BTStats.maeOf, verdict = BTStats.verdict;
const round = Stats.round;
const Tools = require("./picks_tools.js");
const verifyOut = Tools.verifyOut;   /* 验证输出 → 界面用的舍入版（模块间直接 require，不成环） */

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null, profileOf = null;
const REQUIRED = ["CFG", "profileOf"];
const depValue = { CFG: () => CFG, profileOf: () => profileOf };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  if (deps.profileOf) profileOf = deps.profileOf;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_track.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}

/* ---------- 轨道解析（短线 / 中线）----------
 * 缺省 short：**不传 track 的调用点与拆分前逐字一致**（有测试锁住）。
 * 未知 track 名一律回退 short，并在返回值上标出 fallback，避免静默变成第三套口径。 */
function trackOf(opts) {
  const o = opts || {};
  const k = o.track == null ? "short" : String(o.track);
  const t = CFG.TRACKS[k];
  if (t) return t;
  return Object.assign({}, CFG.TRACKS.short, { fallbackFrom: k });
}
function listFieldOf(opts) { return trackOf(opts).listField || "picks"; }
/* ---------- 连榜 ---------- */
/* 日志日的**可测量**筛选：一条轨道只有在"那一天确实记了这份名单"时才能参与连榜。
 *
 * 为什么必须这样：拆榜之前的老日志只有 `picks`（=短线榜），没有 `picksMid`。
 * 把"缺字段"当成"当天没入选"会**凭空打断中线连榜**（历史越长，假断裂越多）；
 * 当成"入选"更糟（虚构记录）。正确做法是**既不算入选也不算缺席** —— 与"服务端漏跑"
 * 同一套语义（不打断、用 gaps 如实暴露），并把漏测天数报出来（unmeasuredDays）。
 * 返回 { field, days, unmeasured, total }。 */
function listDays(days, opts) {
  const o = opts || {};
  const field = o.listField || "picks";
  const all = (days || []).slice();
  const ruleOk = o.rule ? all.filter(d => !d.rule || d.rule === o.rule) : all;
  const measured = ruleOk.filter(d => Array.isArray(d[field]));
  measured.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { field: field, days: measured, total: ruleOk.length, unmeasured: ruleOk.length - measured.length };
}
/* 连榜语义（见计划）：以最后一个**可测量**日志日结尾的连续入选段。
 * 服务端没跑的日子（以及该轨道当时还没开始记的日子）在序列里不存在 → 既不打断连榜、
 * 也不虚构，而是用 gaps 如实显示。opts.listField 决定读哪一份名单（短线 picks / 中线 picksMid）。 */
function streaks(days, opts) {
  const o = opts || {};
  const ld = listDays(days, o);
  const list = ld.days;
  const field = ld.field;
  if (!list.length) return [];
  const inDay = list.map(d => { const s = {}; (d[field] || []).forEach(p => { s[p.code] = p; }); return s; });
  const lastIdx = list.length - 1;
  const lastDate = list[lastIdx].date;
  const codes = {};
  inDay.forEach(s => Object.keys(s).forEach(c => { codes[c] = 1; }));
  const dayMs = d => { const t = Date.parse(String(d).slice(0, 4) + "-" + String(d).slice(4, 6) + "-" + String(d).slice(6, 8) + "T00:00:00Z"); return isNaN(t) ? null : t; };
  const out = [];
  Object.keys(codes).forEach(c => {
    /* 末次入选日 */
    let end = -1;
    for (let i = lastIdx; i >= 0; i--) { if (inDay[i][c]) { end = i; break; } }
    if (end < 0) return;
    /* 从 end 往前找连续段 */
    let start = end;
    while (start - 1 >= 0 && inDay[start - 1][c]) start--;
    const seg = list.slice(start, end + 1);
    const flowDays = seg.filter(d => d.flowOk && (d[field] || []).some(p => p.code === c)).length;
    const bfDays = seg.filter(d => d.bf).length;
    const d0 = dayMs(seg[0].date), d1 = dayMs(seg[seg.length - 1].date);
    const spanDays = (d0 != null && d1 != null) ? Math.round((d1 - d0) / 86400000) + 1 : seg.length;
    const lastPick = inDay[end][c];
    const missed = end === lastIdx ? 0 : (function () {
      const a = dayMs(lastDate), b = dayMs(seg[seg.length - 1].date);
      return (a != null && b != null) ? Math.round((a - b) / 86400000) : null;
    })();
    out.push({
      code: c, name: lastPick.name, seg: lastPick.seg, preset: lastPick.preset,
      streak: seg.length, spanDays: spanDays, gaps: Math.max(0, spanDays - seg.length),
      flowDays: flowDays, bfDays: bfDays, track: o.track || null, listField: field,
      lastDate: seg[seg.length - 1].date, isCurrent: end === lastIdx,
      missedDays: missed, bestRank: Math.min.apply(null, seg.map(d => inDay[list.indexOf(d)][c].rank)),
      lastScore: lastPick.score, lastRank: lastPick.rank, reasons: lastPick.reasons
    });
  });
  out.sort((a, b) => (b.isCurrent - a.isCurrent) || (b.streak - a.streak) || (a.code < b.code ? -1 : 1));
  return o.current === true ? out.filter(x => x.isCurrent) : out;
}
/* ---------- 前瞻收益验证：连榜越长是否越值得建仓（**按轨道分别验**） ---------- */
function verify(days, ctx, opts) {
  const o = opts || {};
  const hs = o.horizons || CFG.horizons;
  const field = o.listField || "picks";
  const rows = streaks(days, { listField: field });
  const byCode = {}; rows.forEach(r => { byCode[r.code] = r; });
  /* opts.rule：只统计该规则的日志日（同 streaks，避免混规则）；同样只统计**可测量**的日子 */
  const list = listDays(days, { listField: field, rule: o.rule }).days;
  /* 逐日回放：算出"那一天"该股的连榜天数，再取其前瞻收益 —— 用当天的连榜状态，
   * 而不是用今天的连榜天数去追溯历史（那是前视） */
  const streakAt = {};
  const acc = {};       // bucket → h → [ret]
  const maeAcc = {};    // bucket → h → [mae]
  const buckets = ["1", "2", "3", "4+"];
  const flowBuckets = ["有资金确认", "无资金确认"];
  buckets.concat(flowBuckets).forEach(b => { acc[b] = {}; maeAcc[b] = {}; hs.forEach(h => { acc[b][h] = []; maeAcc[b][h] = []; }); });
  /* 每个期限下"真正贡献了成熟样本的交易日"集合：样本量 ≠ 证据量，独立性要单独报 */
  const dayHit = {}; hs.forEach(h => { dayHit[h] = new Set(); });
  let pending = 0, matured = 0, dateFallback = 0;
  const n = ctx.n;
  list.forEach(d => {
    const present = {};
    (d[field] || []).forEach(p => { present[p.code] = 1; });
    /* ⚠ 必须把"这一天没入选"的代码清零 —— 否则隔了几天又出现会被错算成连续入选，
     * 而这个数正是 verify 要检验的对象（拿错的自变量去验证因变量毫无意义）。 */
    Object.keys(streakAt).forEach(c => { if (!present[c]) delete streakAt[c]; });
    (d[field] || []).forEach(p => {
      const prev = streakAt[p.code] || 0;
      const cur = prev + 1;
      streakAt[p.code] = cur;
      const b = cur >= 4 ? "4+" : String(cur);
      /* ★ 用**日期**定位 bar，而不是用 ago —— 见 ctx.dayIdxOfDate 的注释。
       *   ago 是记录时相对的：向后追加一根 bar，所有历史记录的 ago 就整体少算一天。
       *   日期是绝对坐标；查不到才回退 ago（并计入 dateFallback，供上面如实披露）。 */
      const byDate = ctx.dayIdxOfDate ? ctx.dayIdxOfDate(d.date) : null;
      if (byDate == null) dateFallback++;
      const i = byDate != null ? byDate : (n - 1) - p.ago;
      const bb = ctx.bars[p.code];
      if (!bb || !Array.isArray(bb.c) || i < 0 || !(bb.c[i] > 0)) return;
      hs.forEach(h => {
        if (i + h >= bb.c.length) { pending++; return; }
        const ret = (bb.c[i + h] / bb.c[i] - 1) * 100;
        acc[b][h].push(ret);
        maeAcc[b][h].push(maeOf(bb.c, i, h));
        acc[d.flowOk ? "有资金确认" : "无资金确认"][h].push(ret);
        dayHit[h].add(d.date);          // 该期限下真正贡献了成熟样本的**交易日**数（独立性口径）
        matured++;
      });
    });
    /* 出现缺日（日志日不连续）时不要把连榜续上 —— 用日期跨度判断 */
  });
  const pack = (keys) => {
    const out = {};
    keys.forEach(b => {
      out[b] = {};
      hs.forEach(h => {
        const st = statsOf(acc[b][h]);
        const mae = statsOf(maeAcc[b][h]);
        out[b][h] = { n: st.n, mean: st.mean, median: st.median, win: st.win, std: st.std,
          mae: mae.mean, verdict: verdict(st, CFG.minSample) };
      });
    });
    return out;
  };
  const H = hs[hs.length - 1];
  return { horizons: hs, buckets: pack(buckets), flow: pack(flowBuckets),
    sample: { matured: matured, pending: pending, days: list.length,
      maturedDays: dayHit[H] ? dayHit[H].size : 0,
      maturedDaysByH: (function () { const m = {}; hs.forEach(h => { m[h] = dayHit[h].size; }); return m; })() } };
}
/* ---------- 轨道元信息（前端表头照它写，不许前端自己拼一套口径）---------- */
function trackMetaOf(key) {
  const trk = CFG.TRACKS[key];
  const prof = profileOf({ profile: trk.profile });
  const h = prof.hold;
  return {
    key: key, label: trk.label, listField: trk.listField,
    profile: prof.key, profileLabel: prof.label,
    horizons: prof.horizons, mainH: prof.mainH,
    hold: { maxDays: h.maxDays, maExit: h.maExit, stopPct: h.stopPct, takePct: h.takePct },
    exitRule: h.maxDays + " 日内：硬止损 " + h.stopPct + "% / 止盈 +" + h.takePct +
      "% / 收盘跌破 MA" + h.maExit + " / 到期平仓",
    midFilter: trk.midFilter ? { grades: CFG.MID_FILTER.grades.slice(), amountMinYi: CFG.MID_FILTER.amountMinYi,
      aboveMa60: CFG.MID_FILTER.aboveMa60, maxChg5Pct: CFG.MID_FILTER.maxChg5Pct,
      sameRanking: CFG.MID_FILTER.sameRanking } : null
  };
}
/* ---------- 单条轨道的完整读数 ----------
 * 连榜、前瞻验证、今日清单、组合、可测量天数**全部按轨道各算各的** ——
 * 两榜共用一份"连榜表"就等于没拆（那正是拆分前的问题）。 */
function trackPack(curDays, ctx, key, opts) {
  const o = opts || {};
  const meta = trackMetaOf(key);
  const field = meta.listField;
  const ld = listDays(curDays, { listField: field });
  const rows = streaks(curDays, { listField: field, track: key });
  const badge = {}; rows.forEach(r => { if (r.isCurrent) badge[r.code] = r.streak; });
  const ver = verifyOut(verify(curDays, ctx, { horizons: o.horizons, listField: field }));
  const lastDay = curDays.length ? curDays[curDays.length - 1] : null;
  const todayRaw = (lastDay && Array.isArray(lastDay[field])) ? lastDay : null;
  const picks = todayRaw ? enrichRisk(todayRaw[field], todayRaw.date, ctx) : [];
  const bySeg = {};
  picks.forEach(p => { bySeg[p.seg || "-"] = (bySeg[p.seg || "-"] || 0) + 1; });
  const wsum = picks.reduce((a, p) => a + (typeof p.weight === "number" ? p.weight : 0), 0);
  return {
    key: key, label: meta.label, listField: field, meta: meta,
    badges: badge,
    /* 只发**当前在榜**的行：前端只渲染 isCurrent 的那些，全量连榜跑 `--streak` */
    streak: rows.filter(r => r.isCurrent).map(r => ({ code: r.code, name: r.name, seg: r.seg,
      streak: r.streak, spanDays: r.spanDays, gaps: r.gaps, flowDays: r.flowDays, bfDays: r.bfDays,
      lastDate: r.lastDate, isCurrent: r.isCurrent, missedDays: r.missedDays,
      lastScore: round(r.lastScore, 1), lastRank: r.lastRank })),
    streakTotal: rows.length,
    /* 可测量天数 vs 日志天数：老日志没有 picksMid → 「缺字段」既不算入选也不算缺席，
     * 单独报出来（不然"中线连榜只有 1 天"会被误读成"中线票天天换"）。 */
    statDays: ld.days.length, totalDays: ld.total, unmeasuredDays: ld.unmeasured,
    today: todayRaw ? { date: todayRaw.date, bf: !!todayRaw.bf, flowOk: !!todayRaw.flowOk,
      flowCoverage: todayRaw.flowCoverage, snapTs: todayRaw.snapTs, rule: todayRaw.rule || null,
      coverage: todayRaw.coverage || null, coverageMid: todayRaw.coverageMid || null,
      midRejected: todayRaw.midRejected || null,
      midRejectedN: todayRaw.midRejectedN == null ? null : todayRaw.midRejectedN,
      midCandidates: todayRaw.midCandidates == null ? null : todayRaw.midCandidates,
      shortCandidates: todayRaw.shortCandidates == null ? null : todayRaw.shortCandidates,
      picks: picks } : null,
    /* 最新日志日没记这份名单（老日志格式）→ 显性告知，不静默当成"今天没有入选" */
    todayMissing: !!lastDay && !Array.isArray(lastDay[field]),
    latestDate: lastDay ? lastDay.date : null,
    verify: ver,
    portfolio: {
      n: picks.length, bySeg: bySeg, maxPerSeg: CFG.FILTER.maxPerSeg,
      distinctSegs: Object.keys(bySeg).length, weightSum: round(wsum, 1),
      weightNote: "逆波动率（1/日收益σ，用 20 日日线）× 单票上限 20% 后归一化；**建议值，不是下单指令**，且未经收益验证"
    }
  };
}

module.exports = { init, trackOf, listFieldOf, listDays, streaks, verify, trackMetaOf, trackPack };
