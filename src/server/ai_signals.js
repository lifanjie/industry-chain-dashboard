"use strict";
/* =============================================================================
 * ai_signals.js —— 把「今日标记」暴露成只读 JSON（`/api/ai/signals` 与 `bulk` 的标记列共用）
 *
 * 四个标记 + 完整信号族（7 类）各走**唯一实现**，本模块**不重算任何判定**：
 *   · 低位转折 / 低位观察 / 右侧回踩（强势回踩）→ `leftside_core.compute(ctx)`（唯一实现，N317 口径）
 *   · 量价齐升 / 资金背离 → `signals_core.qsOf`（唯一实现；render_table/mobile_app 徽章同调它）
 *   · 连续净流入/净流出·放量新高·股性升温·质量动量 → `signals_core.evalAll`（唯一实现，看板「今日信号」面板同源）
 * 为什么独立成文件：`ai_api.js` 贴死长度棘轮（547 行），标记逻辑放这里，ai_api 只留一行转发。
 * ==========================================================================*/
const PC = require("../core/picks_core.js");
let LS = null, SG = null;
const leftside = () => (LS || (LS = require("../core/leftside_core.js")));
const signals = () => (SG || (SG = require("../core/signals_core.js")));

/* 追加到 ai_api.BULK_COLUMNS 之后的标记列（自描述，WorkBuddy 不需要猜列含义） */
const MARKER_COLUMNS = [
  { key: "chgPct", desc: "当日涨跌 %（量价齐升的第三个输入，来自快照）" },
  { key: "lsTurn", desc: "🎯低位转折（唯一实现 signals_core.lsTurn；非买入信号，只作预告）" },
  { key: "lsPool", desc: "🎯低位观察（唯一实现 signals_core.lsPool；超集、非精选名单）" },
  { key: "rightSide", desc: "🚀强势回踩（唯一实现 leftside_core.rightSide；预挂限价锚 MA10）" },
  { key: "qs", desc: "📈量价齐升=up / ⚠️资金背离=div / null（唯一实现 signals_core.qsOf；up=当日上涨 ∩ 质量动量）" },
  { key: "flowIn", desc: "💰连续净流入（signals_core.flowIn：连续 ≥3 日主力净流入且日均 ≥0.2 亿）" },
  { key: "flowOut", desc: "💸连续净流出（signals_core.flowOut：反向）" },
  { key: "volBreak", desc: "📊放量新高（signals_core.volBreak：当日量 ≥ 前 20 日均量 ×1.8 且收盘创 20 日新高）" },
  { key: "qMom", desc: "💎质量动量（signals_core.qMom：质量 A/B + 20 日转正 + 主力净流入）" },
  { key: "gatesPass", desc: "🚦门槛是否通过（唯一实现 gatesOf.pass：ST/退市/质量D/涨停/成交额下限等；false = 这只进不了今日榜）" },
  { key: "gatesHardOut", desc: "🚫永久/中期真出局（gatesOf.hardOut：ST/退市/质量D/科创板 ⇒ 永远不进榜；false 的失败多为「今日涨停/成交额不足」类，可等次日）" }
];

function setOf(arr) { const s = {}; (arr || []).forEach(x => { if (x) s[x.code || x] = 1; }); return s; }

/* chg20 = (今收/20日前收 − 1)×100 —— 与 scoreAt 的 chg20（`price = c[n−1]`）、前端 `trendInds` 三者同一公式 */
function chg20Of(ctx, code) {
  const b = ctx.bars[code];
  if (!b || !Array.isArray(b.c) || b.c.length < 21) return null;
  const c = b.c, n = c.length;
  return (c[n - 1] > 0 && c[n - 21] > 0) ? (c[n - 1] / c[n - 21] - 1) * 100 : null;
}

/* 完整信号族（6 类：连续净流入/净流出 · 放量新高 · 质量动量 · 低位转折 · 低位观察）——
 * `signals_core.evalAll` 是**唯一实现**。ctx 组装与 `leftside_core.compute` **同一条**（map/hist/grades/trendOf），
 * `meta.today` 直接复用 `L.staleness.todayUsed`（compute 里 effectiveSnapDay → N317 的产物），
 * 避免「两个地方各自定 today」漂移。hist 走数据根的 `history/`（不用 leftside 那个 `__dirname` 旧写）。 */
function signalIndex(ctx, L, dir) {
  let hist = [];
  try { hist = require("../core/history_index.js").loadIndex(dir) || []; } catch (e) { hist = []; }
  const stocks = ctx.stocks || [];
  const map = {}, snap = (ctx.snap && ctx.snap.stocks) || {};
  Object.keys(snap).forEach(c => { const s = snap[c]; map[c] = { f2: s.price, f3: s.chg, f5: s.vol, f6: s.amount, f62: s.mainFlow }; });
  const grades = {};
  stocks.forEach(st => { grades[st.code] = (ctx.grades || {})[st.code]; });
  const today = (L && L.staleness && L.staleness.todayUsed) ? String(L.staleness.todayUsed) : String((ctx.meta && ctx.meta.last) || "").replace(/-/g, "");
  const meta = Object.assign({}, ctx.meta, { today: today });
  return signals().evalAll({
    stocks: stocks, map: map, bars: ctx.bars, meta: meta, hist: hist,
    char: ctx.char || null, grades: grades,
    trendOf: code => {
      const b = ctx.bars[code];
      if (!b || !b.c || b.c.length < 21) return { chg20: null };
      const c = b.c, n = c.length;
      return { chg20: (c[n - 1] / c[n - 21] - 1) * 100 };
    }
  });
}

/* 给 bulk 的每一行就地补标记（调用方已含 code / chg20Pct；这里再补 4 个侧别标记 + 5 类信号布尔） */
function enrichBulkRows(ctx, rows, dir) {
  let L = null;
  try { L = leftside().compute(ctx); } catch (e) { L = null; }
  let sig = null;
  try { sig = signalIndex(ctx, L, dir); } catch (e) { sig = null; }
  const turn = setOf(L && L.turns), pool = setOf(L && L.pool), right = setOf(L && L.rightSide);
  const byType = (sig && sig.byType) || {};
  const sigSet = k => setOf((byType[k] || {}).items);
  const flowIn = sigSet("flowIn"), flowOut = sigSet("flowOut"), volBreak = sigSet("volBreak"), qMom = sigSet("qMom");
  const snap = (ctx.snap && ctx.snap.stocks) || {};
  rows.forEach(r => {
    const s = snap[r.code] || {};
    r.chgPct = s.chg == null ? null : s.chg;
    r.lsTurn = !!turn[r.code];
    r.lsPool = !!pool[r.code];
    r.rightSide = !!right[r.code];
    r.flowIn = !!flowIn[r.code];
    r.flowOut = !!flowOut[r.code];
    r.volBreak = !!volBreak[r.code];
    r.qMom = !!qMom[r.code];
    /* chg20 用记分卡口径（= bulk 的 chg20Pct）；mainFlow 用快照原值（元，与前端 d.f62 同源）；
     * grade 用 bulk 行自带的质量等级（= ctx.grades，与 qMom 同源）⇒ up = 当日上涨 ∩ qMom */
    r.qs = signals().qsOf(r.chg20Pct, s.mainFlow == null ? null : s.mainFlow, r.chgPct, r.grade);
  });
  return rows;
}

/* /api/ai/signals 载荷：四个标记的明细名单 + 口径/新鲜度/状态闸门 */
function signalsPayload(dir, opts) {
  const o = opts || {};
  const ctx = o.ctx || PC.buildCtx(dir, o);
  if (ctx.error) return { error: ctx.error };
  let L = null;
  try { L = leftside().compute(ctx); } catch (e) { return { error: "左侧清单计算失败：" + e.message }; }
  if (L.error) return { error: L.error };
  const sig = signalIndex(ctx, L, dir);
  const snap = (ctx.snap && ctx.snap.stocks) || {};
  const qsUp = [], qsDiv = [];
  (ctx.stocks || []).forEach(st => {
    const s = snap[st.code];
    const chg20 = chg20Of(ctx, st.code);
    const q = signals().qsOf(chg20, s ? s.mainFlow : null, s ? s.chg : null, (ctx.grades || {})[st.code]);
    const row = { code: st.code, name: st.name, seg: st.seg || null,
      chg20Pct: chg20,
      mainFlowYi: (s && s.mainFlow != null) ? +(s.mainFlow / 1e8).toFixed(2) : null,
      chgPct: s ? s.chg : null };
    if (q === "up") qsUp.push(row);
    else if (q === "div") qsDiv.push(row);
  });
  /* ---- signals.list：按信号强度排序 + 默认剔除「纯 lsPool」条目 ----
   * 排序键（自描述见下方 sortRule）：① 有买入类信号（level=up：flowIn/lsTurn/volBreak/heat）优先；
   *   ② 组内按记分卡分（scoreAt 唯一实现，与 bulk.score 同源）降序；③ 同分按 code 升序（确定性）。
   * 记分卡分走 scoreAt + 当日 seg 缓存（与 bulkPayload 完全相同的准备步骤，少一步④环节会静默丢 10 分）。 */
  const includePure = o.pureLsPool === true || o.pureLsPool === 1 || o.pureLsPool === "1";
  const dayIdx = ctx.n - 1;
  let scoreOf = {};
  try {
    PC.segFor(ctx, dayIdx);
    const segCtx = Object.assign({}, ctx, { segByDay: ctx.segCache });
    (sig.list || []).forEach(x => {
      const sc = PC.scoreAt(segCtx, x.code, dayIdx, { live: true });
      scoreOf[x.code] = sc ? sc.score : null;
    });
  } catch (e) { scoreOf = {}; }
  const hasBuy = x => (x.signals || []).some(s => s && s.level === "up");
  const isPureLsPool = x => (x.signals || []).length === 1 && (x.signals || [])[0].key === "lsPool";
  let list = (sig.list || []).map(x => Object.assign({}, x, { score: scoreOf[x.code] != null ? scoreOf[x.code] : null }));
  const fullCount = list.length;
  let filteredPureLsPool = 0;
  if (!includePure) {
    const before = list.length;
    list = list.filter(x => !isPureLsPool(x));
    filteredPureLsPool = before - list.length;
  }
  list.sort((a, b) => {
    const ab = hasBuy(a) ? 1 : 0, bb = hasBuy(b) ? 1 : 0;
    if (ab !== bb) return bb - ab;
    const as = a.score == null ? -Infinity : a.score, bs = b.score == null ? -Infinity : b.score;
    if (as !== bs) return bs - as;
    return String(a.code).localeCompare(String(b.code));
  });
  /* ★ amountSrc：给标记逐行标注成交额口径（leftside_core 已把 amountYi 取到两位小数、与 bulk 同源）。
   * 左侧只用**快照 amount**（停牌/无成交 = 0），而 bulk 在快照 amount≤0 时退回「末根量×价估算」
   * （停牌股会报最后交易日的成交额）⇒ 两者对停牌股**有意不同**；权威口径是快照。 */
  const amountSrcOf = m => {
    const s = snap[m.code], a = s ? s.amount : null;
    if (a != null && a > 0) return "快照";
    return (m.stale || (m.barLast != null && String(m.barLast) !== String((ctx.meta && ctx.meta.last) || ""))) ? "停牌/无成交" : "快照缺成交额";
  };
  ["turns", "pool", "turnsSelect", "poolSelect", "rightSide", "rightSelect"].forEach(k => {
    (L[k] || []).forEach(m => { m.amountSrc = amountSrcOf(m); });
  });
  return {
    dataAsOf: L.asOf || (ctx.meta && ctx.meta.last) || null,
    mode: "live",
    modeNote: "标记是「当日」实盘口径（收盘后/盘中同一份计算）；不支持回放历史日 —— 历史看 bulk?date= 或 picks 的 verify",
    signals: {
      count: list.length, fullCount: fullCount, list: list, byType: sig.byType, days: sig.days,
      sortRule: "list 按信号强度排序：① 有买入类信号（level=up：flowIn/lsTurn/volBreak/heat）优先；② 组内按记分卡分（scoreAt，与 bulk.score 同一实现）降序；③ 同分按 code 升序。每条 item 带 score（记分卡总分，可能为 null）。",
      pureLsPool: includePure, filteredPureLsPool: filteredPureLsPool,
      pureLsPoolParam: "?pureLsPool=1 才返回含「纯 lsPool」（只有低位观察一个信号）的条目；默认 0 = 不返回（这类条目约占全库一半、自身无排序信息量）。"
    },
    markers: {
      lsTurn: L.turns, lsPool: L.pool, rightSide: L.rightSide, rightSelect: L.rightSelect,
      /* ★ 精选层（turnSelect / poolSelect）：观察池/预告 ∩ 质量 A/B ∩ 成交额 ≥2 亿（与中线榜同口径的
       * 工程约束，见 leftside_core.compute 的 selOk —— 不是 alpha 主张，只是把"还在地上的全集"收窄成
       * "可操作的质量低位名单"）。字段与 lsTurn/lsPool 同构（code/name/seg/pos/dev60/volRatio/grade/amountYi
       * + 预挂价 limitHint / 止损价 stopPrice），WorkBuddy 可直接按 code 关联 bulk。 */
      turnSelect: L.turnsSelect, poolSelect: L.poolSelect,
      qsUp: qsUp, qsDiv: qsDiv
    },
    counts: L.counts, staleness: L.staleness, rule: L.rule,
    stateGates: L.stateGates, disclaimer: L.disclaimer,
    amountCaliber: {
      markers: "markers.lsPool/lsTurn/poolSelect/turnSelect/rightSide 的 amountYi = 快照成交额（元→亿、两位小数）；停牌/无成交 = 0（amountSrc 逐行标注）。",
      bulk: "bulk.rows[].amountYi = 快照 amount>0 时用快照，否则退回「末根量×价估算」（停牌股会报最后交易日的成交额，如 601059 今日停牌仍报 3.66 亿）。",
      authoritative: "「今日成交额 / 成交额≥2亿」这一门槛的权威口径是**快照**（markers 口径）：停牌今天没成交就是 0。bulk 的估算只是流动性代理，别拿它判断停牌股今天能不能成交。"
    },
    qsCaliber: {
      note: "qsUp/qsDiv 是「量价齐升/资金背离」标记，**不是买入信号**。qsUp 自身没有独立验证的超额（旧规则与 qMom 均未过）：",
      qsUp: "量价齐升（★ 2026-10-10 起 = 当日上涨 ∩ qMom：当日涨>0 ∧ 质量A/B ∧ 20日转正 ∧ 主力>0，继承 qMom 的质量门槛）。旧规则（20日>3% ∧ 主力>0 ∧ 当日涨>0）5日池内净 −0.31%（生产499天·非重叠 t 0.2）／−0.30%（冻结859天·t 0.3）、胜率 ~42%、三状态全负 ⇒ **未过**；派生后其超额等同 qMom（见下）。",
      qsDiv: "资金背离（20日>5% ∧ 主力<0 ∧ 当日跌<0）5日池内净 −0.27%（生产499天·t −0.1）／−0.27%（冻结859天·t −0.1）、胜率 42%、仅放量档微正（+0.07~+0.10%）⇒ **未过**。",
      qMom: "质量动量见 signals.byType.qMom.tip（5日池内净 −0.28%、三状态全负、未过；质量A/B 取自当前快照有前视）。",
      flowCaliber: "qsUp/qsDiv/qMom 回测的主力流用 flows_long（新浪口径、只用符号>0/<0）；其 532 个交易日是并集、仅 300 天覆盖 ≥700 只 ⇒ 有效样本天数见上（约 290 事件天），不是面板全长。"
    }
  };
}

module.exports = { MARKER_COLUMNS, enrichBulkRows, signalsPayload, chg20Of };
