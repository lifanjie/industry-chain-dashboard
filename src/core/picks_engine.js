/* =============================================================================
 * picks_engine.js — **打分与面板引擎族**：打分 / 选择 / 面板 / 口径（P2 第 14 步拆出，508 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `scoreAt`      单只票的 v2 记分卡（因子贡献分解 + 各类标签，回放/实盘两口径）
 *   `varKey`/`varOf`  口径解析（v2 / s1 / legacy；未知一律回退 v2 并显性标注）
 *   `selectTop`    选择逻辑**只此一处**（分数降序 → 单一环节上限 → 取前 top；含族级上限与粘性 band）
 *   `pickDay`      某一天的选股（实盘与回放共用）
 *   `profileOf`    持有期档位表（短线/中线/自定义档的共同来源）
 *   `exitOutcome`  离场归因（谁在触发离场：止损/止盈/均线/到期）
 *   `panelDays`    逐日面板（**最重的一个**：一次调用要 5–10 份、常驻 234–273MB）
 *
 * 为什么合成一族：从「给一只票打分」到「给一段区间出面板」是同一条链的四个环节，
 *   共用 `CFG` 的一套口径（`VARIANTS` / `TRACKS` / `FILTER`）与 `selectTop` 这一处选择逻辑。
 *   `--group=…` 量出「② = **0**」——**没有一个要注入的核心函数**：
 *   ③b 的 15 个符号全都来自**已拆出的兄弟模块**，本模块直接 require 即可（不成环）。
 *
 * ★ 依赖注入（1 项）：只有 `CFG`（对象本身）。`Signals` / `statsOf` 与全部兄弟模块符号自己 require。
 * ==========================================================================*/
"use strict";
const Signals = require("./signals_core.js");
const BTStats = require("./backtest_stats.js");   /* ★ 统计原语是零依赖叶子：不再反向 require backtest_core（那会成加载期环） */
const Stats = require("./picks_stats.js");
const Admit = require("./picks_admit.js");
const Gates = require("./picks_gates.js");
const Screen = require("./picks_screen.js");
const Factors = require("./picks_factors.js");
const LuYear = require("./lu_year.js");
const Track = require("./picks_track.js");
const Tools = require("./picks_tools.js");   /* ★ L1：段内 GC 点复用同一份 gcPoint（判据见 panelDays 内注释） */
const RowStore = require("./rowstore.js");   /* ★ L5：按日 v8 blob + 单日懒解码（见模块抬头） */
const statsOf = BTStats.statsOf;
const lerpScore = Stats.lerpScore, round1 = Stats.round1, round2 = Stats.round2, maAt = Stats.maAt;
const autoRoute = Admit.autoRoute, segFor = Admit.segFor, midAdmission = Admit.midAdmission,
  suggestWeights = Admit.suggestWeights, chainFamilyOf = Admit.chainFamilyOf;
const lockedAt = Gates.lockedAt, passes = Gates.passes, entryOpenAt = Gates.entryOpenAt, gatesOf = Gates.gatesOf;
const residualize = Screen.residualize;
const extraFactors = Factors.extraFactors;
/* `trackOf` 来自 picks_track（它自己持有 CFG 的注入；宿主在本模块之前 init 它）。 */
const trackOf = Track.trackOf;

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null;
const REQUIRED = ["CFG"];
const depValue = { CFG: () => CFG };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_engine.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}

function scoreAt(ctx, code, dayIdx, opts) {
  const o = opts || {};
  const legacy = o.legacy === true;
  const live = o.live === true;
  const CONT = o.cont != null ? o.cont === true : CFG.cont === true;   // 分档连续化（默认开）
  const W = legacy ? CFG.W : CFG.W2;
  const bb = Signals.barsAt(ctx.bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.c) || bb.c.length < 21) return null;
  const c = bb.c, n = c.length, price = c[n - 1];
  if (!(price > 0)) return null;
  const why = [];
  let score = 0;
  /* 因子贡献分解：①位置 / ②趋势 / ③量能 / ④环节 分别累加。
   * 只在 v2 口径下有四个因子；v1 的股性/质量/盘子不经过 add()，因此
   * `score - raw` 恰好剥离四个因子、留下 v1 的其余项（不会串味）。 */
  const contrib = { pos: 0, trend: 0, vol: 0, chain: 0, lu: 0 }, add = (k, v) => { contrib[k] += v; score += v; };
  /* o.chg1v：**前一日收益**（信号日涨幅）作为可打分项，默认不传 ⇒ v2 逐位不变；载体是 `rev1`
   * （候选因子 sign=−1，1 日 IC −0.016~−0.05 全期限同号），只有 pmom 变体要求它。 */
  const mom1 = (CFG.VARIANTS[varKey(o.variant)].momW != null && n >= 2 && c[n - 2] > 0) ? (c[n - 1] / c[n - 2] - 1) * 100 : null;
  if (mom1 != null) { const w = CFG.VARIANTS.pmom.momW; add("mom", Math.max(-w, Math.min(w, w * mom1))); why.push("信号日 " + mom1.toFixed(1) + "%（pmom：跌了加分）"); }
  /* ① 位置：区间位越低、上方空间越大。窗口**固定** POS_WIN（不足则用现有根数并如实上报 posWinUsed） */
  const posWinLen = Math.min(n, CFG.POS_WIN);
  const win = c.slice(-posWinLen);
  const hi = Math.max.apply(null, win), lo = Math.min.apply(null, win);
  const posPct = hi > lo ? (price - lo) / (hi - lo) * 100 : null;
  if (posPct != null) {
    if (CONT) {
      /* 连续化：锚点取原分档的端点，形状与方向不变，只去掉跳变 */
      add("pos", lerpScore(posPct, [[0, W.pos], [25, W.pos], [45, W.pos * 0.7], [65, W.pos * 0.35], [100, -6]]));
    } else if (posPct < 25) { add("pos", W.pos); why.push("区间位 " + posPct.toFixed(0) + "%（低位）"); }
    else if (posPct < 45) { add("pos", W.pos * 0.7); why.push("区间位 " + posPct.toFixed(0) + "%（中低）"); }
    else if (posPct < 65) { add("pos", W.pos * 0.35); why.push("区间位 " + posPct.toFixed(0) + "%"); }
    else { add("pos", -6); why.push("区间位 " + posPct.toFixed(0) + "%（偏高）"); }
    if (CONT) why.push("区间位 " + posPct.toFixed(0) + "%（连续口径）");
  }

  /* ② 趋势：MA20 上/下 + 20 日涨幅（用日线自身算，回放与实盘同源）
   * opts.fade=true → **短线反转变体**：把 20 日涨幅那一项反过来（跌得多反而加分）。
   * 依据是实测的短线反转（个股昨日最强组次日 −0.047%、偏弱组 +0.241%）。
   * MA20 那一项**不反转** —— 反转趋势过滤是最激进的一步，没有证据支持就先不动。
   * ⚠ 与 variant=s1 的区别：s1 把 **MA20 与 20 日涨幅一起**反向，依据是 IC 矩阵的 1 日列
   *   （MA20 的 IC=−0.014、两半段同号且为负）；fade 只反 20 日涨幅。两者是不同假设。 */
  const ma20 = c.slice(-20).reduce((a, x) => a + x, 0) / 20;
  const above = price > ma20;
  const chg20 = (price / c[n - 21] - 1) * 100;
  if (above) { add("trend", W.trend * 0.6); why.push("站上 MA20"); } else { add("trend", -6); why.push("跌破 MA20"); }
  if (o.fade === true) {
    if (chg20 < 0 && chg20 > -25) { add("trend", W.trend * 0.4); why.push("20日 " + chg20.toFixed(1) + "%（反转口径：跌了加分）"); }
    else if (chg20 <= -25) { add("trend", -5); why.push("20日 " + chg20.toFixed(1) + "%（跌太多）"); }
  } else {
    if (chg20 > 0 && chg20 < 25) { add("trend", W.trend * 0.4); why.push("20日 " + chg20.toFixed(1) + "%"); }
    else if (chg20 >= 25) { add("trend", -5); why.push("20日 " + chg20.toFixed(1) + "%（已大涨）"); }
  }

  /* ③ 量能：当日量 / 前 5 日均量（v 只覆盖序列末尾的若干天，null 表示该日无量 → 该项跳过） */
  const v = bb.v;
  let volRatio = null;                      // ★ 因子原值：IC 矩阵要用（此前算完就丢了）
  if (Array.isArray(v) && v.length >= 6 && v[v.length - 1] != null) {
    const prev5 = v.slice(-6, -1).filter(x => x != null && x > 0);
    if (prev5.length >= 3) {
      const avg = prev5.reduce((a, x) => a + x, 0) / prev5.length;
      const rt = avg > 0 ? v[v.length - 1] / avg : null;
      volRatio = rt;
      if (rt != null) {
        if (rt >= 1.3 && rt <= 3.5) { add("vol", W.vol); why.push("量比 " + rt.toFixed(2) + "（温和放量）"); }
        else if (rt > 3.5 && rt <= 6) { add("vol", W.vol * 0.5); why.push("量比 " + rt.toFixed(2) + "（放量偏猛）"); }
        else if (rt > 6) { add("vol", W.vol * 0.2); why.push("量比 " + rt.toFixed(2) + "（异常放量）"); }
        else { add("vol", -3); why.push("量比 " + rt.toFixed(2) + "（缩量）"); }
      }
    }
  }

  /* ④ 环节强度：同环节**其它成员**的 20 日等权涨幅（leave-one-out，可回放） */
  const segRow = ctx.segByDay && ctx.segByDay[dayIdx] ? ctx.segByDay[dayIdx] : null;
  const seg20 = segRow && segRow.segLoo ? segRow.segLoo[code] : (segRow ? segRow.seg[ctx.segOf[code]] : null);
  const segSize = segRow && segRow.segN ? segRow.segN[ctx.segOf[code]] : null;
  if (seg20 != null) {
    const tag = segSize ? "（环节 " + segSize + " 只，已剔除自身）" : "";
    if (CONT) {
      /* 连续化：0% 处原本有 +5 → −4 的 9 分跳变，锚点保留、中间插值 */
      add("chain", lerpScore(seg20, [[-10, -4], [0, W.chain * 0.5], [5, W.chain], [20, W.chain]]));
      why.push("环节20日 " + seg20.toFixed(1) + "%（连续口径）" + tag);
    } else if (o.fade === true) {
      /* 反转口径：环节**弱**才加分（实测"板块 20 日强度 → 后 20 日 强组 +0.13% vs 弱组 +5.18%"） */
      if (seg20 < 0) { add("chain", W.chain); why.push("环节20日 " + seg20.toFixed(1) + "%（反转口径：弱加分）" + tag); }
      else if (seg20 <= 5) { add("chain", W.chain * 0.5); why.push("环节20日 +" + seg20.toFixed(1) + "%" + tag); }
      else { add("chain", -4); why.push("环节20日 +" + seg20.toFixed(1) + "%（反转口径：强减分）" + tag); }
    } else {
      if (seg20 > 5) { add("chain", W.chain); why.push("环节20日 +" + seg20.toFixed(1) + "%（强）" + tag); }
      else if (seg20 > 0) { add("chain", W.chain * 0.5); why.push("环节20日 +" + seg20.toFixed(1) + "%" + tag); }
      else { add("chain", -4); why.push("环节20日 " + seg20.toFixed(1) + "%（弱）" + tag); }
    }
  }

  /* ---- 以下四项在 v2 里**不计分**，只作门槛与标签 ---- */
  const ch = ctx.char[code] || {};
  /* 质量：回放日用 **point-in-time** 分级（只用到该日已公告的财报），实盘日用当前评级 */
  const g = live ? (ctx.grades[code] || null) : (ctx.gradeAt ? ctx.gradeAt(code, dayIdx) : (ctx.grades[code] || null));
  const snapRow = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks[code] : null;
  const capRaw = snapRow && snapRow.fcap != null ? snapRow.fcap / 1e8 : null;
  /* 回放把市值按当日价折回历史值（股数不变假设），避免用今天的市值给历史日打分 */
  const capYi = capRaw == null ? null : round1(live ? capRaw : capRaw * (price / (ctx.lastClose[code] || price)));
  const s30 = ch.s30 == null ? null : ch.s30;
  /* 成交额：**实盘**才用快照的 amount；回放只能用 量(手)×100×收盘 估算。
   * ⚠ 曾经把快照 amount 也用在回放里 —— 那是拿"最新一天"的成交额去过历史日的门槛，
   *   又是一次前视。v 只覆盖序列末尾若干天，覆盖不到就返回 null 并计入 skipped。 */
  let amountYi = null, amountSrc = null;
  if (live && snapRow && snapRow.amount > 0) { amountYi = round1(snapRow.amount / 1e8); amountSrc = "快照"; }
  else if (Array.isArray(bb.v) && bb.v[bb.v.length - 1] > 0) {
    amountYi = round1(bb.v[bb.v.length - 1] * 100 * price / 1e8); amountSrc = "量×价估算";
  }
  /* 盘子只作**风格标签**，不做门槛：大盘股不是可成交性问题（恰恰相反），
   * 把"只想做中小盘"变成静默的宇宙过滤器会砍掉近两成股票池。风格偏好必须看得见。 */
  const sizeBand = capYi == null ? null
    : (capYi >= CFG.FILTER.sizeBandsYi[0] ? "大盘" : capYi >= CFG.FILTER.sizeBandsYi[1] ? "中盘" : "小盘");
  let mainFlowYi = null;
  if (live && snapRow && snapRow.mainFlow != null) mainFlowYi = round1(snapRow.mainFlow / 1e8);

  if (legacy) {
    /* v1 的 ⑤⑥⑦⑧ —— 只为复现旧口径，选股不再使用 */
    if (ch.s30 != null) {
      if (ch.s30 >= 25) { score += W.char; why.push("30日股性 " + ch.s30 + "（活跃）"); }
      else if (ch.s30 >= 15) { score += W.char * 0.5; why.push("30日股性 " + ch.s30); }
    }
    if (g === "A") { score += W.grade; why.push("质量 A"); }
    else if (g === "B") { score += W.grade * 0.5; why.push("质量 B"); }
    else if (g === "C") { score += W.grade * 0.15; why.push("质量 C"); }
    if (capYi != null) {
      if (capYi > 0 && capYi < 80) { score += W.cap; why.push("流通 " + capYi.toFixed(0) + "亿（小盘易拉）"); }
      else if (capYi < 200) { score += W.cap * 0.5; why.push("流通 " + capYi.toFixed(0) + "亿"); }
      else if (capYi > 800) { score -= 5; why.push("流通 " + capYi.toFixed(0) + "亿（大盘难拉）"); }
    }
    let flow = 0;
    if (live && snapRow) {
      if (snapRow.mainFlow != null) {
        const yi = snapRow.mainFlow / 1e8;
        if (yi >= 1) flow += 7; else if (yi >= 0.3) flow += 4; else if (yi > 0) flow += 2;
        if (yi <= -1) flow -= 6; else if (yi < 0) flow -= 3;
        why.push("主力" + (yi >= 0 ? "+" : "") + yi.toFixed(2) + "亿");
      }
      if (snapRow.mainPct != null) {
        if (snapRow.mainPct >= 8) flow += 5; else if (snapRow.mainPct >= 4) flow += 3;
        why.push("占比 " + snapRow.mainPct.toFixed(1) + "%");
      }
      if (ctx.flowIn && ctx.flowIn[code]) { flow += 3; why.push("连续净流入 " + ctx.flowIn[code] + " 日"); }
    }
    flow = Math.max(CFG.FLOW_FLOOR, Math.min(CFG.FLOW_CAP, flow));
    score += flow;
    return { code: code, score: score, max: live ? 100 : 85, legacy: true,
      posPct: posPct, chg20: chg20, aboveMa20: above, grade: g, s30: s30,
      capYi: capYi, amountYi: amountYi, amountSrc: amountSrc, mainFlowYi: mainFlowYi,
      reasons: why, price: price };
  }

  /* v2：资金不再计分，只作「标签」展示（它是唯一无法回放的信息，不能拿它排序） */
  if (mainFlowYi != null) why.push("主力" + (mainFlowYi >= 0 ? "+" : "") + mainFlowYi.toFixed(2) + "亿（标签）");
  if (ctx.flowIn && ctx.flowIn[code]) why.push("连续净流入 " + ctx.flowIn[code] + " 日（标签）");
  if (s30 != null) why.push("股性 " + s30 + "（标签）");

  /* ★ 第 5 项 近一年涨停次数（用户 2026-10-08 点名；唯一实现 lu_year.js；缺席不加不减分） */
  const luN = LuYear.count(ctx.bars, code, dayIdx);
  if (luN) { add("lu", W.lu * Math.min(1, luN.n / LuYear.CAP)); if (luN.n) why.push("近一年涨停 " + luN.n + " 次"); }

  /* ── 变体应用：把四个因子的贡献按符号表重算 ────────────────────────────────
   * `score - raw` = v2 里除四个因子以外的部分（v2 恒为 0），所以默认 v2 下
   * 这条分支**逐位不变**（有测试锁住：v2 与改动前的分数完全一致）。 */
  const raw = contrib.pos + contrib.trend + contrib.vol + contrib.chain;
  /* 变体解析：auto 是**逐日**路由，必须先定出今天用哪条 */
  const variant = (function () {
    const k = varKey(o.variant);
    if (k !== "auto") return k;
    return autoRoute(ctx.volStateAt ? ctx.volStateAt(dayIdx) : null);
  })();
  const VR = CFG.VARIANTS[variant];
  score = (score - raw) + VR.pos * contrib.pos + VR.trend * contrib.trend +
    VR.vol * contrib.vol + VR.chain * contrib.chain;
  if (variant !== "v2") {
    /* 理由文本描述的是**原始事实**（站上 MA20 / 量比 1.4），权重口径必须显性说明，
     * 否则界面会显示"站上 MA20"却给负分 —— 那是自相矛盾的呈现。 */
    why.unshift("【" + CFG.VARIANTS[variant].label + "】" +
      "①位置 同向；②趋势(含MA20) 反向；③量比 反向；④环节 不计分。" +
      "依据：IC 矩阵 1 日列 —— ②③ 两半段同号且与设计方向相反，④ 两半段反号（不稳定）");
  }

  return { code: code, score: score, max: CFG.MAX2, legacy: false,
    posPct: posPct, chg20: chg20, aboveMa20: above, grade: g, s30: s30, posWinUsed: posWinLen,
    /* ★ 因子原值：因子×期限 IC 矩阵（尺度匹配原则）要用这四个 + aboveMa20 */
    seg20: seg20, volRatio: volRatio, segSize: segSize, lu1y: luN ? luN.n : null,
    /* ★ 候选因子池（可回放的日线因子，只用于筛选，**默认不计分**） */
    extra: extraFactors(ctx, code, dayIdx),
    /* ★ 因子贡献分解 + 口径：改符号这种改动必须能被逐项审计，不能只看到总分变了 */
    variant: variant, variantCfg: varKey(o.variant), contrib: contrib, scoreRaw: round2(score),
    mom1: mom1,
    capYi: capYi, sizeBand: sizeBand, amountYi: amountYi, amountSrc: amountSrc, mainFlowYi: mainFlowYi,
    reasons: why, price: price };
}
function varKey(v) { const k = v || CFG.variant; return CFG.VARIANTS[k] ? k : "v2"; }
function varOf(v) { return CFG.VARIANTS[varKey(v)]; }
/* 选择逻辑只此一处：分数降序（rows 已排好）→ 单一环节上限 → 取前 top。
 * pickDay 与 panelReport 必须共用它，否则"面板测的规则"和"实际跑的规则"又会分叉
 * ——那正是 v1 三套记分卡问题的另一种形态。
 *
 * ★ opts.capByFamily：组合约束的粒度（不传则读 `CFG.FILTER.capByFamily`）。
 *   传 `false`/`true` 可**显式覆盖**，供 `capPlan()` 在同一面板上做 A/B。
 *   关时键 = 精确环节串（与从前逐字相同）；开时键 = 产业链族名。
 *   注意：**两条规则同时生效** —— 精确环节上限永远在，开族级只是再加一层，
 *   不会因为合族而放松任何一个已存在的约束。
 *
 * ★ opts.stickySet（**实验用**，默认不传 = 与从前逐字相同）：
 *   传入"昨日已在名单里"的代码集合与一个**名次带** band（默认 `CFG.STICKY.bandMult × top`）：
 *   第一轮先把**仍在带内的老面孔**按原顺序收进来，第二轮再用新面孔补满剩余名额。
 *   两轮共用同一个环节上限，且顺序完全确定 → 同输入两次跑出同一份名单。
 *   为什么用**名次带**而不是"分数差"：名次与 top 同尺度、跨日可比；
 *   分数差会被当日分数的整体分布带偏（今天普遍高分就全留、普遍低分就全换）。 */
function selectTop(rows, top, opts) {
  const o = opts || {};
  const byFam = o.capByFamily == null ? CFG.FILTER.capByFamily === true : o.capByFamily === true;
  const out = [], perKey = {}, cap = CFG.FILTER.maxPerSeg, taken = {};
  const keyOf = r => byFam ? chainFamilyOf(r.seg) : (r.seg || "-");
  const take = r => {
    const k = keyOf(r);
    if ((perKey[k] || 0) >= cap) return false;
    perKey[k] = (perKey[k] || 0) + 1;
    out.push(r); taken[r.code] = 1;
    return true;
  };
  const sticky = o.stickySet;
  if (sticky && typeof sticky.has === "function") {
    const band = o.stickyBand || Math.ceil(top * CFG.STICKY.bandMult);
    for (let i = 0; i < rows.length && i < band && out.length < top; i++) {
      if (sticky.has(rows[i].code)) take(rows[i]);
    }
  }
  for (let i = 0; i < rows.length && out.length < top; i++) {
    if (taken[rows[i].code]) continue;
    take(rows[i]);
  }
  return out;
}
/* ---------- 选出某一天的 top-N ----------
 * v2 流程：可回放打分排序 → 门槛过滤 → **轨道准入**（中线多四条）→ **组合约束**
 * （单一环节上限）→ 建议仓位。
 * 组合约束放在排序之后：v1 完全没有它，而第④项按环节加分会让同一环节的票一起冲进 top10，
 * 等于把集中度当成优点在奖励。
 * opts.track：short（缺省，与拆分前逐字一致）/ mid（多四条工程约束）。 */
function pickDay(ctx, dayIdx, opts) {
  const o = opts || {};
  const live = o.live === true;
  const legacy = o.legacy === true;
  const trk = trackOf(o);
  segFor(ctx, dayIdx);
  const rows = [];
  /* 门槛覆盖率：checked / skipped 逐日累计，随当日记录一起落盘 —— 不报覆盖率就等于隐瞒 */
  const cov = {};
  const bump = (kind, name) => { cov[name] = cov[name] || { checked: 0, skipped: 0 }; cov[name][kind]++; };
  ctx.stocks.forEach(st => {
    const snapRow = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks[st.code] : null;
    /* 当日涨跌幅：实盘取快照，回放从日线算（两者同源，收盘后应一致） */
    const bb = Signals.barsAt(ctx.bars, st.code, dayIdx);
    let chg1 = null;
    if (live && snapRow && snapRow.chg != null) chg1 = snapRow.chg;
    else if (bb && bb.c.length >= 2 && bb.c[bb.c.length - 2] > 0) chg1 = (bb.c[bb.c.length - 1] / bb.c[bb.c.length - 2] - 1) * 100;
    const m = scoreAt(Object.assign({}, ctx, { segByDay: ctx.segCache }), st.code, dayIdx, { live: live, legacy: legacy, fade: o.fade === true, cont: o.cont, variant: o.variant });
    /* ★ 因子算不出来（K 线不足 21 根 / 停牌 / 新股）必须**计入覆盖率**，不能静默丢。
     * 这一类是「数据缺口」而不是「被门槛剔除」—— 二者的含义完全不同（见 gatesOf 的 failCls）：
     * 数据缺口会在数据补齐后自动恢复，2026-09-24 外审里它被混进"进不了榜"一起读过。 */
    if (!m) { bump("skipped", "因子可算性（K线不足/停牌/新股）"); return; }
    m.name = st.name; m.seg = st.seg; m.preset = st.preset; m.chg1 = chg1;
    m.lockedUp = lockedAt(ctx.bars, st.code, dayIdx, "up");   // true/false/null(无 OHLC)
    const g = gatesOf(m, { live: live });
    g.checked.forEach(n => bump("checked", n));
    g.skipped.forEach(n => bump("skipped", n));
    if (!g.pass) { (m.gateFails = g.fails); m.gateFailsCls = g.failCls; m.gateHardOut = g.hardOut; return; }
    /* ── 轨道准入（中线多四条工程约束）──────────────────────────────────────
     * 放在基础门槛**之后、排序之前**：两榜的排序都是同一份 v2 分数，
     * 差别只在"谁有资格进榜"。剔除原因逐条计数（rejectOut），不报就等于隐瞒。 */
    if (trk.midFilter) {
      const adm = midAdmission(ctx, m, dayIdx);
      adm.checked.forEach(n => bump("checked", n));
      adm.skipped.forEach(n => bump("skipped", n));
      if (!adm.pass) {
        m.midFails = adm.detail;                       // 完整原因（带数值，供逐只解释）
        if (o.rejectOut) adm.fails.forEach(f => { o.rejectOut[f] = (o.rejectOut[f] || 0) + 1; });
        return;
      }
      m.midAdmission = { pass: true };
      /* 独立中线排序（实验）：dev60 模式按「距 MA60 偏离」从深到浅排，替代 v2 分数 */
      if (CFG.MID_FILTER.independentSort === "dev60") {
        const m60 = maAt(ctx.bars, m.code, dayIdx, 60);
        m.midDev60 = (m60 != null && m60 > 0 && m.price != null && m.price > 0) ? (m.price / m60 - 1) * 100 : 0;
      }
    }
    rows.push(m);
  });
  /* 稳定排序：分数降序、同分按代码升序 —— 保证同输入两次跑出完全一样的榜单。
   * 独立中线排序（`CFG.MID_FILTER.independentSort`）只对**中线轨**生效，比较器与默认口径并列写出：
   *   dev60 → 按 midDev60 升序（越低于 MA60 越靠前；同时停用「收盘 > MA60」准入）
   *   rev20 → 按 20 日涨幅升序（超跌优先；**保留**「收盘 > MA60」准入 —— 它只换排序不换准入）
   * ⚠ 两者的面板口径都比真实 pickDay 路径好看（§一百〇八 已用 dev60 证明这一点），
   *   所以新增候选时**必须**再用真实路径复验，见 `_logic_verify.js` ②/⑨ 节。 */
  const midSort = trk.midFilter ? CFG.MID_FILTER.independentSort : "off";
  const midDev = midSort === "dev60";
  rows.sort(midDev
    ? (a, b) => ((a.midDev60 - b.midDev60) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    : midSort === "rev20"
      ? (a, b) => (((a.chg20 == null ? 0 : a.chg20) - (b.chg20 == null ? 0 : b.chg20)) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
      : (a, b) => (b.score - a.score) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const top = selectTop(rows, o.top || CFG.top);
  const wts = suggestWeights(top, ctx, dayIdx);
  /* 门槛覆盖率经 coverageOut 传出，挂在**当日记录**上 —— 不逐条重复，也不污染选股行 */
  if (o.coverageOut) Object.assign(o.coverageOut, cov);
  /* 过程读数：进了多少只候选、准入放行多少只（界面要报"过滤器把它们分开了多少"） */
  if (o.statsOut) { o.statsOut.candidates = rows.length; o.statsOut.selected = top.length; }
  return top.map((m, i) => ({
    code: m.code, name: m.name, rank: i + 1,
    ago: (ctx.n - 1) - dayIdx,                 // ★ 距最新 K 线的偏移（不是日期）
    /* score 保留**全精度**：舍入只发生在显示层（前端 pkNum(p.score,1)），
     * 数据层四舍五入会让「榜单 /stock /bulk」三个端点分数不一致（实测 49.8 vs 49.8106…）。 */
    score: m.score,
    max: m.max, chg: m.chg1 == null ? null : Math.round(m.chg1 * 100) / 100,
    seg: m.seg, preset: m.preset, grade: m.grade,
    /* 非可回放项以**标签**呈现，不参与排序 */
    s30: m.s30, capYi: m.capYi, sizeBand: m.sizeBand, amountYi: m.amountYi, amountSrc: m.amountSrc,
    flowYi: m.mainFlowYi, weight: wts[i] == null ? null : wts[i],
    reasons: m.reasons.slice(0, 6)
  }));
}
/* profile 解析：期限 + 退出规则。排序不受它影响 —— 它只决定"怎么评估"。 */
function profileOf(opts) {
  const o = opts || {};
  const key = CFG.PROFILE_ALIAS[o.profile] || o.profile || CFG.profile;
  const p = CFG.PROFILES[key] || CFG.PROFILES.short;
  return { key: CFG.PROFILES[key] ? key : "short", label: p.label, mainH: o.mainHorizon || p.mainH,
    horizons: o.horizons || p.horizons, hold: o.hold || p.hold };
}
/* 面板装载：逐日给**全池**打分并排序，附带当日基准、超额、残差。
 * 剔除口径与 pickDay 完全一致（名称/涨停/质量 D），否则面板与真实榜单会对不上。 */
/* 退出规则回放：从**次日**开始逐日判定，先触发的先离场（无前视）。
 * 规则顺序：硬止损 −8% → 止盈 +25% → 收盘跌破 MA20 → 持有满 20 日到期。
 * v1 完全没有退出定义，所以只能算"固定 N 日收益"；有了它才算得出"这笔交易怎么活下来"。 */
function exitOutcome(ctx, code, i, opts) {
  const o = opts || {};
  const bb = ctx.bars[code];
  if (!bb || !Array.isArray(bb.c)) return null;
  const c = bb.c, H = o.hold || CFG.HOLD;
  const entry = c[i];
  if (!(entry > 0)) return null;
  /* 跌停一字卖不掉 → 顺延到下一个能卖的交易日。持有天数**照实累计**（不假装没占用时间），
   * 这就是"套在里面"的真实代价；顺延上限 maxDefer 天，超出就按窗口未走完处理。 */
  const maxDefer = o.maxDefer == null ? 10 : o.maxDefer;
  const maxHold = H.maxDays + maxDefer;
  let deferred = 0, k = 0;
  while (k < maxHold) {
    k++;
    let j = i + k;
    if (j > c.length - 1) return { days: k - 1, gross: null, net: null, why: "窗口未走完", deferred: deferred };
    while (lockedAt(ctx.bars, code, j, "down") === true && k < maxHold && j + 1 <= c.length - 1) {
      deferred++; k++; j++;
    }
    if (j > c.length - 1) return { days: k - 1, gross: null, net: null, why: "窗口未走完", deferred: deferred };
    const ret = (c[j] / entry - 1) * 100;
    if (ret <= H.stopPct) return { days: k, gross: ret, net: ret - CFG.roundTripCostPct, why: "硬止损", deferred: deferred };
    if (ret >= H.takePct) return { days: k, gross: ret, net: ret - CFG.roundTripCostPct, why: "止盈", deferred: deferred };
    const a = Math.max(0, j - H.maExit + 1);
    const seg = c.slice(a, j + 1);
    if (seg.length >= 5) {
      const ma = seg.reduce((x, y) => x + y, 0) / seg.length;
      if (c[j] < ma) return { days: k, gross: ret, net: ret - CFG.roundTripCostPct, why: "跌破MA" + H.maExit, deferred: deferred };
    }
    if (k >= H.maxDays) return { days: k, gross: ret, net: ret - CFG.roundTripCostPct, why: "到期", deferred: deferred };
  }
  return null;
}
/* 面板装载：逐日给**全池**打分并排序，附带当日基准、超额、残差、退出结果。
 * opts.profile 决定期限与退出规则（默认 CFG.profile）。 */
function panelDays(ctx, opts) {
  const o = opts || {};
  RowStore.reset();                                  /* L5：每个面板重建列式 schema（跨面板旧 day 自带 fields） */
  const prof = profileOf(o);
  const hs = (o.horizons || prof.horizons).slice().sort((a, b) => a - b);
  const maxH = Math.max.apply(null, hs);
  const n = ctx.n;
  const start = o.start != null ? o.start : 20;      // 打分需要 21 根（含当日）
  const end = o.end != null ? o.end : n - 1 - maxH;  // 最长前瞻窗口必须走完，否则剔掉该日
  /* ★ memo：**2026-09-18 实测**单次面板 6.0–7.4s（空载）/ 10.5s（并发干扰时），共 335 天 × 日约 643 行；
   *   而一个 buildPack 要用十来份不同的面板 ⇒ 不缓存整条收盘导出确实会多几分钟。
   *   ⚠ **只在 `ctx._panelCache` 存在时启用**（由 buildPack 在一次导出内挂上、结束即清空）。
   *   为什么不做成 ctx 生命周期的默认缓存：**实测一份面板常驻 234–273MB**
   *   （此前注释写的"约 80MB/份"已过时三倍 —— 因子变多 + 面板变长），一个 ctx 挂 6 份就是 1.5GB 以上；
   *   测试进程会建十几个 ctx，实测直接 **V8 heap OOM**（4GB）。
   *   默认不缓存 → 语义与从前完全一致（可被 GC、无隐藏保留），只在真正需要它的那条路径上开。
   *   命中即返回**同一个对象**；契约：调用方不得原地修改返回值。
   * ★ 2026-09-18 补：**别打"把面板缓存搬到进程级"的主意** —— 本轮实测过（见 `AI改码效率核查.md`）：
   *   面板级缓存要 GB 级容量才可能命中（shortPlan 一次 5 份、promotionCheck 5 份），
   *   收益上限却只有 ~18%。改走**结果级** memo（文件上方的 `memoWrap`）：
   *   缓存"整次调用的返回值"（3.7–184KB，structuredClone 1ms 级），不缓存面板本身。 */
  /* ★ LRU 容量上限（2026-09-25 内存治理）。
   *   原来缓存**无上限** —— 一次导出十来份面板（每份 240–331MB）同时驻留 ~2.5GB，
   *   默认堆直接 OOM（那是**活对象**，GC 收不掉，不是垃圾）。
   *   上限 `CFG.PANEL_CACHE_MAX`（默认 2 份）：淘汰最久未用的那份，缓存常驻降到 ~0.6GB。
   *   ⚠ 容器**两种都要支持**：`buildPack` 与 `_mem_probe.js` 挂 `new Map()`，
   *     而测试里挂的是普通对象 `{}`（断言"挂上才生效"）。所以这里统一成 put/get/has/drop 四个动作，
   *     LRU 顺序对两种容器都维护 —— 只认 Map 会让普通对象那条路**每次都未命中**（实测踩到）。 */
  const cache = (function () {
    const store = ctx._panelCache;
    if (!store) return null;
    const isMap = typeof store.get === "function" && typeof store.set === "function";
    const order = isMap ? Array.from(store.keys()) : Object.keys(store);
    const touch = k => { const i = order.indexOf(k); if (i >= 0) order.splice(i, 1); order.push(k); };
    return {
      has: k => isMap ? store.has(k) : Object.prototype.hasOwnProperty.call(store, k),
      get: k => isMap ? store.get(k) : store[k],
      put: (k, v) => { if (isMap) store.set(k, v); else store[k] = v; touch(k); },
      drop: k => { if (isMap) store.delete(k); else delete store[k]; const i = order.indexOf(k); if (i >= 0) order.splice(i, 1); },
      order: order
    };
  })();
  const memoKey = cache ? [prof.key, o.variant || CFG.variant, hs.join("-"),
    o.top == null ? CFG.top : o.top, o.fade === true ? 1 : 0, o.cont === false ? 0 : 1,
    o.legacy === true ? 1 : 0, o.start == null ? "" : o.start, o.end == null ? "" : o.end].join("|") : null;
  if (cache && cache.has(memoKey)) { const hit = cache.get(memoKey); cache.put(memoKey, hit); return hit; }
  const done = v => {
    if (cache) {
      cache.put(memoKey, v);
      const cap = CFG.PANEL_CACHE_MAX == null ? 2 : CFG.PANEL_CACHE_MAX;
      while (cache.order.length > cap) cache.drop(cache.order[0]);
    }
    return v;
  };
  if (!(end > start)) return done({ error: "K 线不足：面板需 ≥" + (22 + maxH) + " 根，现有 " + n });
  const days = [];
  const volCov = {};
  let skippedShortWin = 0;
  for (let i = start; i <= end; i++) {
    /* ★ L1 段内回收点：段内垃圾能堆到 GB 级而 gcPoint 原先只在阶段之间 ⇒ 每 32 个交易日给一次机会
     *   （是否真回收仍由 CFG.GC_AT 决定；池 1544 实测活对象峰值 3344MB vs 采样 RSS 峰值 6889MB）。 */
    if (((i - start) % (CFG.GC_EVERY == null ? 32 : CFG.GC_EVERY)) === 0) Tools.gcPoint("panelDays:d" + i);
    /* ★ 最近一年（240 日）的实测 —— **只看全样本会掩盖"最近一年是不是已经失效"**。
   *   用户诉求"验证实际是否有效"，所以面板必须同时给"近期"这一列。
   *   口径与 panelReport 的 new 组**逐字一致**：连榜 ≤1 天（首日 warmup 剔除）、池内超额（行里的 e{h}）。
   *   实测（_logic_verify.js 的真实 pickDay 路径与这里方向一致）：
   *     全样本 v2 3 日 **+0.06%** vs 最近一年 **−0.50%**（净）—— 符号相反。
   *   原因见 `_factor_recent.js`：②趋势/②站上MA20/③量比 在最近一年**全部显著反向**
   *   （IC −0.03，t −2.1~−2.9），而这三项占 50 分里的 40 分。
   *   ⚠ 不许据此翻符号（同段数据二次假设）；这一列的作用是**别让全样本给假信心**。 */

  /* ①（位置）需要完整 POS_WIN 根，否则因子定义会随日期漂移 —— 不足的日子直接剔除 */
    if (i + 1 < CFG.POS_WIN) { skippedShortWin++; continue; }
    segFor(ctx, i);                                   // 先算好该日环节强度，再交给 scoreAt
    const csi = Object.assign({}, ctx, { segByDay: ctx.segCache });
    const rows = [];
    let volOk = 0;
    ctx.stocks.forEach(st => {
      const m = scoreAt(csi, st.code, i, { live: false, legacy: o.legacy === true, fade: o.fade === true, cont: o.cont, variant: o.variant });
      if (!m) return;
      const bb = ctx.bars[st.code];
      if (!bb || !Array.isArray(bb.c)) return;
      const c = bb.c;
      m.name = st.name;
      m.chg1 = (i >= 1 && c[i - 1] > 0) ? (c[i] / c[i - 1] - 1) * 100 : null;
      m.lockedUp = lockedAt(ctx.bars, st.code, i, "up");     // 一字涨停买不到（回放同样成立）
      if (!passes(m)) return;                         // 与 pickDay 同一套硬性剔除
      const bv = Signals.barsAt(ctx.bars, st.code, i);
      if (bv && Array.isArray(bv.v) && bv.v[bv.v.length - 1] != null) volOk++;
      const r = { code: st.code, name: st.name, seg: st.seg, score: m.score, grade: m.grade,
        chg1: m.chg1,   /* 当日涨跌%：左侧复盘(lsTurn)要用"当日涨≥2%"，此前只算了没存 */
        /* ★ 四个因子原值 + MA20 布尔：IC 矩阵（尺度匹配原则）要用。
         * 此前只存总分，于是"哪个因子适合哪个期限"根本无法回答。 */
        f_pos: m.posPct, f_trend: m.chg20, f_vol: m.volRatio, f_chain: m.seg20,
        f_ma20: m.aboveMa20 === true ? 1 : 0,
        /* ★ 候选因子池（可回放）：IC 矩阵逐格量它们 —— 没量过的因子不等于没用的因子。
         * 行映射改由 `formulas_ext.rowOf` 按**已登记的表**生成（只映射登记键 ⇒ 调试字段不会渗进 IC 面；
         * 未取到的键仍存在且为 undefined，与旧写法逐字同一形状）。 */
        ...Factors.rowOf(m.extra, Factors.ALL_KEYS),
        /* ★★ 内存（判据与实测见 docs/picks内存优化策略.md）：f/fo/e/r 四族键必须**先在字面量里占位** ——
         *   事后用 `r["f"+h]=…` 这类**计算键**加字段会把整行推进 dictionary mode（一份面板 1543MB→602MB）。 */
        f1: null, f2: null, f3: null, f5: null, f10: null, f20: null,
        fo1: null, fo2: null, fo3: null, fo5: null, fo10: null, fo20: null,
        e1: null, e2: null, e3: null, e5: null, e10: null, e20: null,
        r1: null, r2: null, r3: null, r5: null, r10: null, r20: null,
        entryOpen: null, entryBlocked: null, xg: null, xn: null, xd: null, xw: null,
        xdef: null, scoreRank: 0,
        prev20: (i >= 20 && c[i - 20] > 0) ? (c[i] / c[i - 20] - 1) * 100 : null };
      hs.forEach(h => { if (i + h <= c.length - 1 && c[i] > 0) r["f" + h] = (c[i + h] / c[i] - 1) * 100; });
      /* 次日开盘入场：这是短线真正拿得到的价格。与上面的"收盘价入场"并列输出，
       * 两者的差就是"信号在隔夜跳空里已经走掉的部分"。开盘涨停则记为不可成交。 */
      const ent = entryOpenAt(ctx.bars, st.code, i);
      if (ent.price != null) {
        r.entryOpen = ent.price;
        r.entryBlocked = !ent.ok;
        if (ent.ok) hs.forEach(h => { const j = i + h; if (j <= c.length - 1 && c[j] > 0) r["fo" + h] = (c[j] / ent.price - 1) * 100; });
      } else r.entryBlocked = null;
      const xo = exitOutcome(ctx, st.code, i, { hold: prof.hold });
      if (xo) { r.xg = xo.gross; r.xn = xo.net; r.xd = xo.days; r.xw = xo.why; r.xdef = xo.deferred || 0; }
      rows.push(r);
    });
    volCov[i] = rows.length ? Math.round(volOk / rows.length * 100) : 0;
    /* 稳定排序与 pickDay 同款：分数降序、同分代码升序。
     * 字段叫 scoreRank（纯分数序）—— pickDay 的 rank 是**选择顺序**（含环节上限后的 1..N），
     * 两者语义不同，曾经同名，容易读错。 */
    rows.sort((a, b) => (b.score - a.score) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    rows.forEach((r, k) => { r.scoreRank = k + 1; });
    const mkt = {}, corrDiag = {};
    hs.forEach(h => {
      const st = statsOf(rows.map(r => r["f" + h]));
      mkt[h] = { n: st.n, mean: st.mean, median: st.median, win: st.win };
      rows.forEach(r => { if (r["f" + h] != null && st.mean != null) r["e" + h] = r["f" + h] - st.mean; });
      const rz = residualize(rows, "f" + h, "r" + h);
      corrDiag[h] = rz ? round1(rz.corr) : null;
    });
    const dayObj = { i: i, rows: rows, mkt: mkt, corr: corrDiag };
    RowStore.attach(dayObj, rows);               // ★ L5：行对象到此为止，之后只留 blob + 单日解码
    days.push(dayObj);
  }
  return done({ days: days, horizons: hs, start: days.length ? days[0].i : start, end: end, maxH: maxH,
    volCoverageByDay: volCov, skippedShortWin: skippedShortWin });
}

module.exports = { init, scoreAt, varKey, varOf, selectTop, pickDay, profileOf, exitOutcome, panelDays };
