const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* ai_api.js —— 给 AI 助手（DeepSeek Harness / 任何 LLM 工具链）用的**只读数据与公式接口**
 *
 * 为什么要有这一层：看板的选股是**记分卡**（picks-v2，满分见 /api/ai/formula 的 `scorecard.max`，只用可回放项），但"记分卡怎么算"
 * 原先只存在于 `picks_core.scoreAt()` 的代码里；AI 拿到 `picks_data.js` 只能看到结果、看不到口径，
 * 更没法把**消息面**（新闻/公告/政策，AI 自己带来的信息）叠加上去。这一层做三件事：
 *   ① 把**公式**变成机器可读的 JSON（**从 `CFG`/`MC` 现算**，绝不手抄一份 —— 抄一份必然漂移）；
 *   ② 把**逐股打分拆解**暴露出来（直接调 `scoreAt()`，它是唯一实现）；
 *   ③ 给消息面留一个**并列层**：`ai_news.json`。它**不进记分卡、不进门槛、不进排序**，
 *      只作为"AI 的判断"与量化结果并排展示 —— 项目纪律：未经回测的主张不许污染可回放口径。
 *
 * 数据契约（所有返回都是 JSON 可序列化、自描述）：
 *   · 每个载荷都带 `dataAsOf`（数据日期）与 `caveats`（该载荷的局限）；
 *   · 字段带单位后缀：`*Yi`=亿元、`*Pct`=百分数、`*Ratio`=比值、`*Day`=交易日序号；
 *   · 表格式载荷带 `columns`（自描述列定义），AI 不需要猜列含义。
 *
 * 预注册的**口径纪律**（写进代码，不靠文档记）：
 *   · 分数只能来自 `scoreAt()`；本模块**不重算**任何分数；
 *   · 消息面（`ai_news.json`）只出现在 `news` 字段，且 `overlay.appliedToScore === false`；
 *   · 证据等级（E0–E4）来自 `picks_data.ledger`，由实测数字算出，本模块不写死。
 */
const fs = require("fs");
const path = require("path");
const PC = require("../core/picks_core.js");
const AISig = require("./ai_signals.js");
const LAYER = require("./ai_picks_layer.js");   /* 短线榜连榜分层（streak/layer 唯一装配点；实现拆出去是因为本文件贴 lint ② 长度棘轮） */

const API_VERSION = "ai-api-v1";
const NEWS_NAME = "ai_news.json";

/* ---------- 上下文缓存：buildCtx 要解析 13.7MB 长历史（~1-2s），不能每个请求都建一次 ----------
 * 60 秒 TTL + `?fresh=1` 可绕过；收盘链写完文件后最多 60 秒内自动跟上（写完 mtime 就变了）。 */
let _ctxCache = { dir: null, at: 0, ctx: null };
function ctxFor(dir, opts) {
  const o = opts || {};
  const now = Date.now();
  if (!o.fresh && _ctxCache.ctx && _ctxCache.dir === dir && now - _ctxCache.at < (o.ttlMs || 60000)) return _ctxCache.ctx;
  const ctx = PC.buildCtx(dir, {});
  _ctxCache = { dir: dir, at: now, ctx: ctx };
  return ctx;
}
function ctxInfo(ctx) {
  return {
    barsDays: ctx.n, barsLast: ctx.meta && ctx.meta.last, barsSource: ctx.meta && ctx.meta.source,
    barsLong: !!(ctx.meta && ctx.meta.long),
    chipOk: !!ctx.cyqOk, chipWarn: ctx.cyqWarn || null,
    calendarExact: !!ctx.calendar,
    range: ctx.calendar ? [ctx.calendar[0], ctx.calendar[ctx.calendar.length - 1]] : [(ctx.meta && ctx.meta.last) || null],
    calendarNote: ctx.calendarNote || null
  };
}

/* 面板日下标 → 真实交易日。★ 日历在 `ctx.calendar`（`buildCtx` 里从 DATES_LONG 尾部对齐取），
 * 不是 `ctx.dates` —— 第一版写错成 ctx.dates，结果历史日期的 `dataAsOf` 全部退化成"最新一天"
 * 而**不报错**（有测试故意指定历史日来钉住这一条）。 */
function dateOf(ctx, dayIdx) {
  if (ctx.calendar && dayIdx >= 0 && dayIdx < ctx.calendar.length) return ctx.calendar[dayIdx];
  if (typeof ctx.ymdOf === "function") return ctx.ymdOf(dayIdx);
  return (ctx.meta && ctx.meta.last) || null;
}

/* 口径：**最后一个交易日默认走「实盘口径」**（用快照的成交额/资金流/质量等级），
 * 历史日一律走「回放口径」（只能用日线推算）。两条口径的分数可能不同 ——
 * 这正是"同一套记分卡的两种输入"，必须在每个载荷里显式声明 `mode`，否则 AI 会以为数据自相矛盾。
 * （实测踩到：/api/ai/stock 默认回放给出 40 分，而同一天的 /api/ai/picks 是实盘口径 50 分。） */
function modeOf(ctx, dayIdx, o) {
  const isLast = dayIdx === ctx.n - 1;
  const live = o.live != null ? o.live === true : isLast;
  return { live: live, mode: live ? "live" : "replay",
    note: live ? "实盘口径：成交额/资金流/质量等级取当前快照"
      : "回放口径：只能用日线推算，资金流与质量等级既不计分也不作标签" };
}

/* ★ 打分必须走**和 pickDay 完全相同的准备步骤**：先 `segFor(ctx, dayIdx)` 铺当日环节缓存，
 * 再把 `segByDay` 注入给 scoreAt。少了这一步，④环节那一项会**静默变成 0 分**
 * （实测踩到：同一只票、同一天，接口给 40 分而榜单给 50 分，差的正是环节的 10 分）。
 * 这条也解释了为什么"重构打分入口"很危险：scoreAt 的入参不止 ctx，还依赖调用方铺好的 seg 缓存。 */
function scoreWithSeg(ctx, code, dayIdx, live) {
  PC.segFor(ctx, dayIdx);
  return PC.scoreAt(Object.assign({}, ctx, { segByDay: ctx.segCache }), code, dayIdx, { live: live === true });
}

/* ---------- 公式：从 CFG / MC 现算（单一真相源） ---------- */
function formulaPayload() {
  const W = PC.CFG.W2, C = PC.CFG;
  /* 每个组件的**锚点与分档**与 scoreAt() 里的分支一一对应；改 weight 会自动反映到这里。
   * 注意 anchors 是"连续化口径"（CFG.cont 默认 true）——分档口径(else 分支)另列在 rules 里。 */
  const components = [
    { key: "pos", label: "① 位置（61 日区间位）", weight: W.pos, source: "close / 61日最高最低",
      field: "posPct", unit: "百分数（0=区间最低，100=区间最高）", direction: "越低越好",
      anchors: [[0, W.pos], [25, W.pos], [45, W.pos * 0.7], [65, W.pos * 0.35], [100, -6]],
      discrete: ["<25 → 满分", "25~45 → 0.7×", "45~65 → 0.35×", "≥65 → −6"],
      reproducible: true },
    { key: "trend", label: "② 趋势（MA20 + 20 日涨幅）", weight: W.trend, source: "close / MA20 / 21 日前收盘",
      field: "aboveMa20 + chg20", unit: "布尔 + 百分数", direction: "站上 MA20 且温和上涨",
      rules: ["站上 MA20 → +0.6×权重；跌破 → −6", "20 日涨幅 0~25% → +0.4×权重", "≥25% → −5（已大涨）", "下跌 → 该项 0"],
      variants: "s1/auto 会把②整项反向；反转变体 fade 只反 20 日涨幅", reproducible: true },
    { key: "vol", label: "③ 量能（当日量 / 前 5 日均量）", weight: W.vol, source: "volume",
      field: "volRatio", unit: "比值", direction: "温和放量最好",
      rules: ["1.3~3.5 → 满分", "3.5~6 → 0.5×", ">6 → 0.2×", "其余（含缩量）→ −3"],
      caveat: "成交量序列只有近若干日（短历史 21 日）；缺失则该项跳过（不是记 0）", reproducible: true },
    { key: "chain", label: "④ 环节强度（同环节其它成员 20 日等权涨幅，剔除自身）", weight: W.chain, source: "产业链成员日线",
      field: "seg20", unit: "百分数", direction: "越强越好",
      anchors: [[-10, -4], [0, W.chain * 0.5], [5, W.chain], [20, W.chain]],
      discrete: [">5% → 满分", "0~5% → 0.5×", "≤0 → −4"],
      caveat: "leave-one-out，可回放；环节只有 1~2 只时噪声大（segSize 会一起给出）", reproducible: true },
    { key: "lu", label: "★ 近一年涨停次数（244 个交易日的收盘涨停计数）", weight: W.lu, source: "close / limitOf",
      field: "lu1y", unit: "次数（线性 0~10，≥10 封顶）", direction: "越多越好（**实测 IC 全期限为负**，见 roadmap 2026-10-08）",
      caveat: "口径与 gatesOf 的涨停判据**同一个 limitOf**；窗口不足/停牌 ⇒ 缺席（不加分也不减分）", reproducible: true }
  ];
  return {
    apiVersion: API_VERSION,
    scorecard: {
      rule: "picks-v2", max: C.MAX2, window: "POS_WIN=" + C.POS_WIN + " 交易日",
      composition: "score = Σ(组件分) ；再按 variant 的符号表重算（默认 v2 = 全 +1）",
      components: components,
      notScored: [
        { name: "筹码（获利盘/集中度/成本区间）", role: "标签 + 风控提示", reason: "只进了候选因子池与风险提示，**不进记分卡**（有测试锁住 scoreAt 里不出现 cyq）" },
        { name: "资金流（主力净流入/连续流入）", role: "标签", reason: "唯一无法回放的信息 ⇒ 不许参与排序" },
        { name: "股性/质量/流通盘", role: "标签或门槛", reason: "股性已降级为标签；质量与成交额是门槛" }
      ]
    },
    variants: C.VARIANTS,
    filters: C.FILTER,
    cost: { roundTripPct: C.roundTripCostPct, note: "每次换仓的往返成本，已从所有净收益里扣掉" },
    hold: C.HOLD,
    profiles: C.PROFILES,
    tracks: C.TRACKS,
    gates: PC.MC.gates,
    screenT: PC.MC.screenT,
    grades: PC.MC.levelLabel,
    banned: PC.MC.banned,
    exitRules: PC.shortPlan ? null : null,
    reproducible: {
      entry: "所有回放一律按**次日开盘**入场（flow/收盘数据当日收盘后才可得）",
      costApplied: true,
      noFutureData: "筹码与因子都只用到 ≤t 的数据（有测试：追加未来K线后历史值逐位不变）"
    }
  };
}

/* ---------- 单股：打分拆解 + 各层数据 + 消息面并列 ---------- */
function chipRow(dir, code) {
  try {
    const M = PC.freshRequire(path.join(DATA, "cyq_data.js"));
    const c = M.CYQ && M.CYQ[code];
    if (!c) return null;
    return { wPct: c.w, avgCost: c.ac, devPct: c.dev, l90: c.l90, h90: c.h90, k90: c.k90,
      tw5: c.tw5, tk20: c.tk20, pos: c.pos, turnPct: c.turn, cumTurnPct: c.tcum,
      lowTurn: !!c.lowTurn, stale: !!c.stale, asOf: M.CYQ_META && M.CYQ_META.last,
      riskHint: (M.CYQ_META && M.CYQ_META.risk) ? {
        applies: c.w != null && !c.lowTurn && c.w >= M.CYQ_META.risk.wHigh,
        thresholdPct: M.CYQ_META.risk.wHigh, ledger: M.CYQ_META.risk.ledger, text: M.CYQ_META.risk.text
      } : null };
  } catch (e) { return null; }
}
function eventsRow(dir, code) {
  try {
    const M = PC.freshRequire(path.join(DATA, "events_data.js"));
    const e = M.EVENTS && M.EVENTS[code];
    if (!e) return null;
    return { margin: e.rz || null, convertBond: e.cb || null, blockTrade: e.dz || null,
      forecast: e.yg || null, survey: e.dy || null, lockup: e.jj || null, dragonTiger: e.lh || null,
      asOf: M.EVENTS_META && { from: M.EVENTS_META.from, to: M.EVENTS_META.to, gen: M.EVENTS_META.gen } };
  } catch (e) { return null; }
}
function newsOverlayPath(dir) { return path.join(dir || DATA, NEWS_NAME); }
function loadNews(dir) {
  try { const m = JSON.parse(fs.readFileSync(newsOverlayPath(dir), "utf8")); return Array.isArray(m.items) ? m : { items: [] }; }
  catch (e) { return { items: [] }; }
}
function newsFor(dir, code) {
  const all = loadNews(dir);
  const items = all.items.filter(x => String(x.code) === String(code));
  return items.length ? items : null;
}

function stockPayload(dir, code, opts) {
  const o = opts || {};
  const ctx = o.ctx || ctxFor(dir, o);
  const code6 = String(code || "").trim();
  if (!ctx.stocks) return { error: "上下文不可用" };
  const st = ctx.stocks.filter(s => String(s.code) === code6)[0];
  if (!st) return { error: "不在股票池内：" + code6, hint: "池子来自 presets.js（31 条产业链）；可用 /api/ai/bulk 取全部代码" };
  const dayIdx = o.dayIdx != null ? o.dayIdx : ctx.n - 1;
  const M = modeOf(ctx, dayIdx, o);
  const sc = scoreWithSeg(ctx, code6, dayIdx, M.live);
  if (!sc) return { error: "该日无法打分（数据不足/停牌）：" + code6 };
  const segKey = ctx.segOf ? ctx.segOf[code6] : null;
  const segRow = ctx.segByDay && ctx.segByDay[dayIdx] ? ctx.segByDay[dayIdx] : (ctx.segCache ? ctx.segCache[dayIdx] : null);
  const gt = PC.gatesOf ? PC.gatesOf(sc, { live: M.live }) : null;
  const ex = PC.entryOpenAt && PC.hasOHLC(ctx.bars, code6) ? PC.entryOpenAt(ctx.bars, code6, dayIdx) : null;
  return {
    apiVersion: API_VERSION, dataAsOf: dateOf(ctx, dayIdx),
    mode: M.mode, modeNote: M.note,
    code: code6, name: st.name, seg: st.seg || null, preset: st.preset || null, segKey: segKey,
    price: sc.price,
    score: {
      total: sc.score, max: sc.max, raw: sc.scoreRaw, variant: sc.variant,
      contrib: sc.contrib,
      contribSum: sc.contrib ? Math.round((sc.contrib.pos + sc.contrib.trend + sc.contrib.vol + sc.contrib.chain + (sc.contrib.lu || 0)) * 100) / 100 : null,
      reasons: sc.reasons
    },
    factorValues: { posPct: sc.posPct, posWinUsed: sc.posWinUsed, chg20Pct: sc.chg20, aboveMa20: sc.aboveMa20,
      volRatio: sc.volRatio, seg20Pct: sc.seg20, segSize: sc.segSize,
      amountYi: sc.amountYi, amountSrc: sc.amountSrc, mainFlowYi: sc.mainFlowYi,
      capYi: sc.capYi, sizeBand: sc.sizeBand, grade: sc.grade, s30: sc.s30,
      candidates: sc.extra || null },
    segment: segRow ? { seg20Pct: segRow.seg ? segRow.seg[segKey] : null, segN: segRow.segN ? segRow.segN[segKey] : null,
      segLooPct: segRow.segLoo ? segRow.segLoo[code6] : null } : null,
    /* 门槛层：这只票能不能进榜、被哪一条拦下（checked=评估过，skipped=数据缺失跳过）
     * ★ 2026-09-24 外审新增 failCls/hardOut/whyText：
     *   门槛失败分四类时间尺度（永久/中期/数据缺口/当日价位），**只有 perm/mid 才算真出局**。
     *   不给分类，下游就会把"今天涨停追不进"写成"这只票进不了榜"——
     *   实例：早盘把 VNA 池写成"一只都进不了榜"，当天 301689 +13.45%、002819 二连板。 */
    gates: gt ? { pass: gt.pass, fails: gt.fails || [], failCls: gt.failCls || [],
      hardOut: gt.hardOut === true, softOut: gt.softOut === true,
      whyText: PC.gateReasonText ? PC.gateReasonText(gt) : null,
      checked: gt.checked || [], skipped: gt.skipped || [] } : null,
    /* 可成交性：按**次日开盘**入场的口径（回放与实盘同源），AI 判断"能不能买到"要用它 */
    execution: ex ? { ok: ex.ok, entryPrice: ex.price, why: ex.why || null,
      note: "回放一律次日开盘入场；开盘一字涨停按买不到处理（保守）" } : { ok: null, note: "缺 OHLC（短历史）⇒ 无法判定可成交性" },
    chip: chipRow(dir, code6),
    events: eventsRow(dir, code6),
    flow: { continuousInflowDays: (ctx.flowIn && ctx.flowIn[code6]) || 0 },
    news: newsFor(dir, code6),
    overlay: { appliedToScore: false, note: "消息面（news）**不进记分卡**：它由 AI 提供、未经本项目回测，属 E0。请把它当作并列证据自行权衡，不要回头改 score。" },
    caveats: [
      ctx.cyqWarn || null,
      (ctx.meta && !ctx.meta.long) ? "回退到短历史（" + (ctx.meta && ctx.meta.source) + "）⇒ 面板很短，结论强度下降" : null
    ].filter(Boolean)
  };
}

/* ---------- 快照新鲜度：产物用的快照 vs 磁盘上现在的快照 ----------
 * 为什么要显式报：picks 的**资金流/成交额/质量**三个标签都取自 market_latest.json，
 * 而榜单产物里这些标签**不带时间戳**（只有一个总的 snapTs 在 track 上）。
 * 实测踩过：ai_bundle.json 比 market_latest.json 早 **14 秒**生成，10 只里 4 只的主力净流入
 * 与快照不一致（含反号：光迅科技 +6.74 亿 vs −9.12 亿），读的人会以为"两处口径打架"。
 * 把它比出来，陈旧就是可见的，而不是靠人记得去核 snapTs。见 资金流口径核查.md §一。 */
function snapFreshness(dir, usedTs) {
  let latestTs = null;
  try {
    latestTs = JSON.parse(fs.readFileSync(path.join(dir || DATA, "market_latest.json"), "utf8")).ts || null;   /* ★ N193：`DIR` 在本模块里从未定义（地雷：dir 为空即 ReferenceError）⇒ 数据根是 DATA */
  } catch (e) { /* 快照缺失：不猜，按"无法判定"处理 */ }
  const used = usedTs || null;
  const stale = !!(used && latestTs && String(used) !== String(latestTs));
  let ageMin = null;
  if (stale) {
    const a = Date.parse(used), b = Date.parse(latestTs);
    if (!isNaN(a) && !isNaN(b)) ageMin = Math.round((b - a) / 60000);
  }
  return {
    usedSnapTs: used, latestSnapTs: latestTs, stale: stale, ageMinutes: ageMin,
    note: !used ? "产物未携带 snapTs（无法判定是否陈旧）"
      : !latestTs ? "磁盘上没有 market_latest.json（无法判定是否陈旧）"
      : stale ? "⚠ 本产物的资金流/成交额/质量标签取自**旧快照** " + used + "，磁盘上现在是 " + latestTs +
        (ageMin != null ? "（晚 " + ageMin + " 分钟）" : "") +
        " —— 标签没跟着快照重写。所以它与 market_latest.json / 看板页面对不上是**预期现象**，不是数据错误；要一致请重跑生成器。"
      : "产物快照与磁盘快照一致"
  };
}

/* ---------- 榜单：今日入选（含理由）+ 前瞻验证 ---------- */
function picksPayload(dir, opts) {
  const o = opts || {};
  let P = null;
  try { P = PC.freshRequire(path.join(dir || DATA, "picks_data.js")).PICKS; } catch (e) { P = null; }   /* ★ N188：`dir` 参数原来被忽略 */
  const track = o.track === "mid" ? "mid" : "short";
  if (!P) {
    /* 数据包缺失时**现算**（部署后首次也能用）：直接调 pickDay，口径完全一致 */
    const ctx = o.ctx || ctxFor(dir, o);
    if (!ctx.stocks) return { error: "上下文不可用", hint: "数据未生成？先跑收盘链：node src/server/close_chain.js" };   /* ★ N193：无上下文时 pickDay 会抛在 picks_screen ⇒ 原来 HTTP 500 */
    const dayIdx = o.dayIdx != null ? o.dayIdx : ctx.n - 1;
    const list = PC.pickDay(ctx, dayIdx, { live: true, top: o.top || 10 });
    return { apiVersion: API_VERSION, track: track, date: dateOf(ctx, dayIdx),
      source: "现算（picks_data.js 未生成）",
      snapTs: (ctx.snap && ctx.snap.ts) || null,
      snapshot: snapFreshness(dir, (ctx.snap && ctx.snap.ts) || null),
      items: list.map(x => Object.assign({}, x, {
        chip: chipRow(dir, x.code), events: eventsRow(dir, x.code), news: newsFor(dir, x.code) })),
      caveats: ["picks_data.js 不存在 ⇒ 用当前数据现算；收盘链跑过后会用日志口径（含连榜/验证）", "连榜分层（items[].streak/layer 与顶层 layer 自描述）需要连榜记录（picks_data.js 的 tracks.short.streak）⇒ 现算分支不带这两个字段（判不了不猜）"] };
  }
  const tr = (P.tracks && P.tracks[track]) || null;
  if (!tr) return { error: "未知 track：" + track, hint: "可用 short / mid" };
  const today = tr.today || {};
  let items = (today.picks || []).slice(0, o.top || 10);
  items = items.map(x => Object.assign({}, x, { chip: chipRow(dir, x.code), events: eventsRow(dir, x.code), news: newsFor(dir, x.code) }, LAYER.attach(track, tr, x)));
  return {
    apiVersion: API_VERSION, track: track, trackLabel: tr.label, date: today.date, asOf: P.meta && P.meta.barsLast, ...LAYER.docs(track, tr, items),
    rule: today.rule, source: "picks_data.js（收盘链产物，含连榜与验证）",
    flowOk: today.flowOk, flowCoveragePct: today.flowCoverage, snapTs: today.snapTs,
    snapshot: snapFreshness(dir, today.snapTs),
    coverage: today.coverage, midRejectedN: today.midRejectedN,
    items: items,
    verify: tr.verify || null,
    verifyLevel: tr.verifyLevel || null,
    streak: tr.streak || null, streakTotal: tr.streakTotal, totalDays: tr.totalDays,
    caveats: [
      "连榜是**入选记录**，不是买入信号；入场一律按次日开盘口径回放",
      "所有净收益已扣往返成本 " + (P.costPlan && P.costPlan.roundTripPct != null ? P.costPlan.roundTripPct : PC.CFG.roundTripCostPct) + "%",
      "筹码/资金流是**标签**，不参与排序（要看排序依据请看每条的 reasons 与 score.contrib）"
    ].concat(snapFreshness(dir, today.snapTs).stale
      ? ["⚠ 本产物用了**旧快照**（见 snapshot）：资金流/成交额标签与 market_latest.json 不一致是预期的，不是数据错误"] : [])
  };
}

/* ---------- 因子证据：IC 矩阵 + 四关 + 晋级检验 + 台账 ---------- */
function factorsPayload(dir, opts) {
  const o = opts || {};
  let P = null;
  /* ★ N188：这里原来写死 `path.join(DATA, …)` ⇒ **`dir` 参数被忽略**（同一函数里快照按 `dir` 读、选股包按 `DATA` 读 —
   *   两个根混用，"用错不会报错、只会读错数据"）。实测：夹具根上 `factorsPayload(dir)` 拿到的是**默认根**的选股包。 */
  try { P = PC.freshRequire(path.join(dir || DATA, "picks_data.js")).PICKS; } catch (e) { P = null; }
  const decl = (PC.EXTRA_FACTORS || []).concat(PC.IC_FACTORS || []).map(f => ({
    key: f.key, label: f.label, field: f.field, sign: f.sign, candidate: !!f.candidate,
    noComposite: !!f.noComposite, residOn: f.residOn || null, note: f.note || null
  }));
  return {
    apiVersion: API_VERSION,
    asOf: P && P.meta ? P.meta.barsLast : null,
    declarations: decl,
    ic: (P && P.ic) || null,
    icScreen: (P && P.icScreen) || null,
    promotion: (P && P.promotion) || null,
    ledger: (P && P.ledger) || null,
    gates: PC.MC.gates, screenT: PC.MC.screenT, banned: PC.MC.banned,
    howToRead: [
      "ic = 逐日 rank-IC 再平均；t 按**日**算；nIndep/tIndep = 每 h 天取一格的非重叠读数（该看这一列）",
      "icScreen.passed = 过四关（稳/显/向/本）的候选；promotion.rows = 过了训练段四关、进入留出段评估的那些",
      "ledger.grade 由实测数字算出（E0–E4 / 风控结论 / 工程约束）；grade 里带「风控」的条目**不是收益主张**",
      "noComposite=true 的因子只作候选，**不许**进等权合成或排序"
    ],
    caveats: P ? [] : ["picks_data.js 未生成 ⇒ 因子面板为空（跑 node picks_core.js --reexport 或等收盘链）"]
  };
}

/* ---------- 全池紧凑表：给 AI 自己筛选/排序用（自描述列） ---------- */
const BULK_COLUMNS = [
  { key: "code", desc: "6 位代码" }, { key: "name", desc: "名称" }, { key: "seg", desc: "环节" },
  { key: "preset", desc: "产业链 key" }, { key: "score", desc: "记分卡总分（满分 " + PC.CFG.MAX2 + "，见 /api/ai/formula）" },
  { key: "posPct", desc: "61 日区间位 %（越低越好，组件①）" },
  { key: "chg20Pct", desc: "20 日涨幅 %（组件②）" }, { key: "aboveMa20", desc: "是否站上 MA20（组件②）" },
  { key: "volRatio", desc: "量比（组件③）" }, { key: "seg20Pct", desc: "同环节其它成员 20 日涨幅 %（组件④）" },
  { key: "segSize", desc: "该环节成员数（④的样本量，<3 时噪声大）" },
  { key: "amountYi", desc: "成交额（亿元，门槛/标签）" }, { key: "capYi", desc: "流通市值（亿元，风格标签）" },
  { key: "sizeBand", desc: "大盘/中盘/小盘（标签）" }, { key: "grade", desc: "质量等级（门槛 A/B/C/D）" },
  { key: "mainFlowYi", desc: "主力净流入（亿元，标签、不进分）" },
  { key: "inflowDays", desc: "连续净流入天数（标签）" },
  { key: "wPct", desc: "筹码获利盘 %（标签）" }, { key: "k90Pct", desc: "筹码 90% 集中度 %（标签）" },
  { key: "tw5", desc: "获利盘 5 日变化（标签）" }, { key: "lowTurn", desc: "筹码窗口累计换手不足 ⇒ 分布不可信" },
  { key: "overheated", desc: "筹码获利盘 ≥ 风险阈值（台账 L26：双向波动放大，建议收紧止损；不是看跌信号）" },
  { key: "newsCount", desc: "AI 写入的消息面条数（并列层，不进分）" }
];
function bulkPayload(dir, opts) {
  const o = opts || {};
  const ctx = o.ctx || ctxFor(dir, o);
  if (!ctx.stocks) return { error: "上下文不可用", hint: "数据未生成？先跑收盘链：node src/server/close_chain.js" };   /* ★ N193：无上下文时 PC.segFor 会抛（实测 500） */
  const dayIdx = o.dayIdx != null ? o.dayIdx : ctx.n - 1;
  const MB = modeOf(ctx, dayIdx, o);
  const CYQ_DIR188 = dir || DATA;   /* ★ N188：`dir` 参数原来被忽略（与快照/上下文各读一个根） */
  const chipMeta = (function () { try { return PC.freshRequire(path.join(CYQ_DIR188, "cyq_data.js")).CYQ_META || {}; } catch (e) { return {}; } })();
  const chip = (function () { try { return PC.freshRequire(path.join(CYQ_DIR188, "cyq_data.js")).CYQ || {}; } catch (e) { return {}; } })();
  /* 筹码风险阈值来自台账 L26（单一真相源在 cyq_core.RISK_HINT → CYQ_META.risk）。
   * 它**不进分数**，但值得给 AI 一个可直接筛的布尔列：AI 最常问的就是"高分 + 筹码过热"这种组合。 */
  const wHigh = chipMeta.risk ? chipMeta.risk.wHigh : null;
  const news = loadNews(dir).items;
  const newsN = {};
  news.forEach(x => { newsN[x.code] = (newsN[x.code] || 0) + 1; });
  const rows = [];
  PC.segFor(ctx, dayIdx);          /* ④环节的当日缓存：见 scoreWithSeg 的说明（少这一步会静默丢 10 分） */
  (ctx.stocks || []).forEach(s => {
    if (o.chain && s.preset !== o.chain) return;
    const sc = PC.scoreAt(Object.assign({}, ctx, { segByDay: ctx.segCache }), s.code, dayIdx, { live: MB.live });
    if (!sc) return;
    const c = chip[s.code] || {}; const gt = PC.gatesOf ? PC.gatesOf(sc, { live: MB.live }) : null;
    rows.push({
      code: s.code, name: s.name, seg: s.seg || null, preset: s.preset || null,
      score: sc.score, posPct: sc.posPct, chg20Pct: sc.chg20, aboveMa20: sc.aboveMa20,
      volRatio: sc.volRatio, seg20Pct: sc.seg20, segSize: sc.segSize,
      amountYi: sc.amountYi, capYi: sc.capYi, sizeBand: sc.sizeBand, grade: sc.grade,
      mainFlowYi: sc.mainFlowYi, inflowDays: (ctx.flowIn && ctx.flowIn[s.code]) || 0,
      wPct: c.w == null ? null : c.w, k90Pct: c.k90 == null ? null : c.k90, tw5: c.tw5 == null ? null : c.tw5,
      lowTurn: !!c.lowTurn,
      overheated: (wHigh == null || c.w == null) ? null : (!c.lowTurn && c.w >= wHigh),
      newsCount: newsN[s.code] || 0, gatesPass: gt ? gt.pass : null, gatesHardOut: gt ? gt.hardOut : null
    });
  });
  rows.sort((a, b) => (b.score - a.score) || String(a.code).localeCompare(String(b.code)));
  AISig.enrichBulkRows(ctx, rows, dir);
  return {
    apiVersion: API_VERSION, dataAsOf: dateOf(ctx, dayIdx),
    mode: MB.mode, modeNote: MB.note,
    count: rows.length, columns: BULK_COLUMNS.concat(AISig.MARKER_COLUMNS), rows: rows,
    note: "这是**原始材料**：分数是按 picks-v2 记分卡算的截面值，可以直接筛选/排序，但请把 score 与「证据等级」分开看" +
      "（因子是否已证明有超额，见 /api/ai/factors 的 ledger 与 promotion）",
    caveats: [ctx.cyqWarn || null].filter(Boolean)
  };
}

/* ---------- 索引：AI 一进门先看这个 ---------- */
function indexPayload(dir, opts) {
  const o = opts || {};
  const ctx = o.ctx || ctxFor(dir, o);
  const news = loadNews(dir).items;
  return {
    apiVersion: API_VERSION, generatedAt: new Date().toISOString(),
    what: "A 股产业链看板的只读数据与公式接口（给 AI 助手用）",
    endpoints: [
      { path: "/api/ai", desc: "本索引：能取什么、口径与纪律" },
      { path: "/api/ai/formula", desc: "记分卡公式（从 CFG 现算）：四个组件的权重/锚点/分档/方向 + 门槛 + 变体 + 退出规则 + 禁用清单" },
      { path: "/api/ai/picks?track=short|mid&top=10", desc: "今日入选清单（含逐条理由、前瞻验证、连榜；短线每条带 streak/layer 连榜分层 ⇒ 规则与实测依据见载荷 layer 字段，**线索级**）" },
      { path: "/api/ai/stock?code=600519", desc: "单股一站式：打分拆解 + 因子原值 + 筹码 + 事件 + 消息面" },
      { path: "/api/ai/factors", desc: "因子证据：IC 矩阵 / 四关 / 晋级(留出)检验 / 证据台账" },
      { path: "/api/ai/bulk[?chain=xxx]", desc: "全池紧凑表（自描述列），给 AI 自己筛选排序" },
      { path: "/api/ai/news", desc: "消息面并列层（GET 读 / POST 写；**不进记分卡**）" },
      { path: "/api/ai/signals", desc: "今日标记：🎯低位转折 / 🎯低位观察 / 🚀强势回踩 / 📈量价齐升 / ⚠️资金背离（含明细与口径）" },
      { path: "/api/ai/bundle", desc: "上面所有内容的单文件打包（离线给 AI 读也一样）" }
    ],
    data: {
      bars: ctxInfo(ctx),
      picksData: !!safeExists(path.join(DATA, "picks_data.js")),
      chip: !!safeExists(path.join(DATA, "cyq_data.js")),
      /* 筹码「过热」阈值（台账 L26）：bulk 里的 `overheated` 列用的就是它；这里是它的出处 */
      chipRisk: chipRiskOf(dir),
      news: { count: news.length, file: NEWS_NAME, lastWrite: safeMtime(newsOverlayPath(dir)) }
    },
    discipline: [
      "分数只来自 scoreAt()（picks-v2，满分 " + PC.CFG.MAX2 + "，只用可回放项）；接口不重算分数",
      "筹码/资金流/股性是**标签**，不参与排序；消息面是 **E0**，并列展示，`overlay.appliedToScore=false`",
      "回放口径：次日开盘入场、往返成本 " + PC.CFG.roundTripCostPct + "% 已扣",
      "证据等级（E0–E4 / 风控结论 / 工程约束）由实测数字算出，见 /api/ai/factors 的 ledger",
      "要提「某因子有超额」之前，先看 promotion（留出段）与 ledger.grade —— 过四关 ≠ 能用"
    ],
    howToUseWithNews: [
      "① 取 /api/ai/bulk 拿全池量化截面；② 取 /api/ai/factors 确认哪些因子已过留出检验；",
      "③ 用你自己的消息面（新闻/公告/政策）做**独立**判断，把结论用 POST /api/ai/news 记下来（可追溯）；",
      "④ 把两边的结论并列呈现：量化分高的票 + 消息面验证/否证，**不要**把消息面折算成分数去改 picks 的名次；",
      "⑤ 想回溯「当时为什么选它」，用 /api/ai/stock?code=... 的 score.reasons 与 dataAsOf。"
    ]
  };
}
function safeExists(p) { try { return fs.existsSync(p); } catch (e) { return false; } }
function safeMtime(p) { try { return fs.statSync(p).mtime.toISOString(); } catch (e) { return null; } }
/* 筹码「过热」阈值（来自 cyq_core.RISK_HINT → CYQ_META.risk；台账 L26）：
 * 它是**风控提示**，不是收益主张 —— 所以只做并列列/字段，绝不进记分卡。 */
function chipRiskOf(dir) {
  try {
    const M = PC.freshRequire(path.join(DATA, "cyq_data.js")).CYQ_META;
    if (!M || !M.risk) return null;
    return { ledger: M.risk.ledger, wHighPct: M.risk.wHigh, text: M.risk.text,
      note: "获利盘 ≥ 阈值 ⇒ 双向波动放大（收紧止损/降低加仓），**不是看跌信号**；不进分数" };
  } catch (e) { return null; }
}

/* 日期 → 面板日下标：只接受**真实交易日**（ctx.calendar 来自 DATES_LONG，与 c 按位对齐）。
 * 别用自然日回推：那会在节假日错位（项目在别处踩过同类坑）。 */
function resolveDay(ctx, dateStr) {
  if (!dateStr) return { dayIdx: ctx.n - 1 };
  const d = String(dateStr).slice(0, 10);
  if (ctx.calendar) {
    const i = ctx.calendar.indexOf(d);
    if (i >= 0) return { dayIdx: i };
    return { error: "该日期不是交易日或不在数据范围内：" + d,
      range: [ctx.calendar[0], ctx.calendar[ctx.calendar.length - 1]] };
  }
  if (ctx.meta && ctx.meta.last === d) return { dayIdx: ctx.n - 1 };
  return { error: "数据没有日历（短历史回退）⇒ 只支持最新一天：" + (ctx.meta && ctx.meta.last) };
}

/* ---------- 消息面：写入（只做并列层） ---------- */
const NEWS_KINDS = ["news", "announcement", "policy", "research", "rumor", "industry"];
/* ★ 2026-11-10：上限的**唯一常量**。落盘截断与 GET 的 `cap` 都用它；推送端的"复核"必须知道
 *   服务端最多能持有多少条 —— 旧实现拿全部 2000 条去对 GET 的 2000 条，被上限挤掉的最旧条目
 *   必然判"缺"（实测 11-08 added 84 / missing 49；11-09 added 114 / missing 94）。客户端不许硬编码 2000。 */
const NEWS_CAP = 2000;
function addNews(dir, items, meta) {
  if (!Array.isArray(items)) return { error: "items 必须是数组" };
  const cur = loadNews(dir);
  const key = x => [x.code, x.date || "", (x.title || "").slice(0, 80)].join("|");
  const seen = {};
  cur.items.forEach(x => { seen[key(x)] = x; });
  let added = 0, skipped = 0, updated = 0;
  items.forEach(x => {
    if (!x || !x.code) { skipped++; return; }
    if (NEWS_KINDS.indexOf(x.kind) < 0) x.kind = "news";
    const ex = seen[key(x)];
    if (ex) {
      // 同 code+date+title 已存在 → upsert：只把"变了"的字段就地更新（幂等，不重复入库）
      let changed = false;
      const set = (prop, val) => { if (val !== null && val !== ex[prop]) { ex[prop] = val; changed = true; } };
      if (x.name) set("name", String(x.name));
      if (x.source) set("source", String(x.source).slice(0, 120));
      if (x.url) set("url", String(x.url).slice(0, 500));
      if (x.sentiment === "bull" || x.sentiment === "bear" || x.sentiment === "neutral") set("sentiment", x.sentiment);
      if (["high", "mid", "low"].indexOf(x.impact) >= 0) set("impact", x.impact);
      if (typeof x.confidence === "number" && x.confidence >= 0 && x.confidence <= 1) set("confidence", x.confidence);
      if (x.note) set("note", String(x.note).slice(0, 1000));
      if (changed) updated++; else skipped++;
      return;
    }
    const ni = {
      code: String(x.code), name: x.name || null, date: x.date || null, kind: x.kind,
      title: String(x.title || "").slice(0, 300), source: x.source ? String(x.source).slice(0, 120) : null,
      url: x.url ? String(x.url).slice(0, 500) : null,
      sentiment: (x.sentiment === "bull" || x.sentiment === "bear" || x.sentiment === "neutral") ? x.sentiment : "neutral",
      impact: ["high", "mid", "low"].indexOf(x.impact) >= 0 ? x.impact : "mid",
      confidence: (typeof x.confidence === "number" && x.confidence >= 0 && x.confidence <= 1) ? x.confidence : null,
      note: x.note ? String(x.note).slice(0, 1000) : null,
      addedBy: (meta && meta.by) || "ai", addedAt: new Date().toISOString()
    };
    cur.items.push(ni); seen[key(x)] = ni; added++;
  });
  /* ★ 2026-11-06 修：`count` 旧实现取的是**截断前**的 `cur.items.length` —— 文件满 2000 条时再新增一条，
   *   返回 `total=2001` 而盘上只有 2000（API 在"总数"上说谎，upsert 的 total 断言也因此红）。
   *   现在先截断再取长度：**返回值与落盘内容一致**。 */
  const kept = cur.items.slice(-NEWS_CAP);
  const payload = { version: 1, updatedAt: new Date().toISOString(), count: kept.length, items: kept };
  fs.writeFileSync(newsOverlayPath(dir), JSON.stringify(payload, null, 1));
  return { ok: true, added: added, skipped: skipped, updated: updated, total: payload.count, file: NEWS_NAME,
    warning: "消息面**不进记分卡**：它没进过本项目的回测，属 E0。不要用它改 picks 的名次。" };
}
function newsPayload(dir) {
  const cur = loadNews(dir);
  return { apiVersion: API_VERSION, count: cur.items.length, updatedAt: cur.updatedAt || null,
    cap: NEWS_CAP, kinds: NEWS_KINDS, items: cur.items,
    schema: { code: "6 位代码", date: "YYYY-MM-DD（消息对应的交易日）", kind: NEWS_KINDS,
      title: "标题（≤300 字）", source: "来源", url: "链接", sentiment: "bull|bear|neutral",
      impact: "high|mid|low", confidence: "0~1（AI 自评置信度）", note: "你的判断（≤1000 字）" },
    discipline: "这里是**并列层**：不参与排序、不参与门槛、不影响 picks_data。回测口径仍然只有记分卡那四项。" };
}

/* ---------- 单文件打包：离线给 AI 读（不需要 HTTP / 不需要登录） ---------- */
function bundlePayload(dir, opts) {
  const o = opts || {};
  const idx = indexPayload(dir, o);
  return {
    apiVersion: API_VERSION, generatedAt: new Date().toISOString(),
    index: idx, formula: formulaPayload(),
    picks: { short: picksPayload(dir, Object.assign({}, o, { track: "short", top: o.top || 20 })),
      mid: picksPayload(dir, Object.assign({}, o, { track: "mid", top: o.top || 20 })) },
    factors: factorsPayload(dir, o),
    bulk: o.noBulk ? null : bulkPayload(dir, o),
    news: newsPayload(dir), signals: AISig.signalsPayload(dir, o),
    usage: [
      "这个文件就是 /api/ai/* 的全部内容（同一份实现）——离线场景直接读它即可，无需起服务、无需登录",
      "体积：bulk 是 792 只 × 22 列（约 200-300KB）；不需要就加 --no-bulk",
      "重新生成：node ai_export.js（建议每天收盘链跑完后跑一次，或直接用 API）"
    ]
  };
}

module.exports = {
  API_VERSION, NEWS_NAME, NEWS_KINDS, NEWS_CAP,
  ctxFor, ctxInfo, dateOf, resolveDay, formulaPayload, stockPayload, picksPayload, factorsPayload,
  bulkPayload, indexPayload, addNews, newsPayload, loadNews, bundlePayload, newsOverlayPath, BULK_COLUMNS,
  snapFreshness,
  signalsPayload: AISig.signalsPayload, MARKER_COLUMNS: AISig.MARKER_COLUMNS, enrichBulkRows: AISig.enrichBulkRows
};
