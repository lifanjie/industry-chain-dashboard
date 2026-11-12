#!/usr/bin/env node
/* =============================================================================
 * tools/signal_reliability.js — 信号体系**可靠性体检**（只读）+ **固定向量自检**（门禁）
 *
 * 为什么要有它（来历）：
 *   2026-10-10 的信号体系体检（`docs/信号可靠性体检与优化提示词-20261010.html`）是**一次性脚本**跑的：
 *   规模 / 冗余 / 阈值 / 名单质量 / 台账覆盖 五项读数当时只活在报告里 —— 报告会过期，读数不会自己复现，
 *   于是「信号是不是变差了」每次都靠人（或 AI）**主观判断**。本工具把那套逻辑固化成可重跑的两支：
 *     · `--selftest`：**固定向量 → 冻结输出**（零数据依赖、零网络）—— 判**规则本身**有没有被改漂。
 *       它已接进 `npm run check`（每次改动必跑）⇒「改坏了」是**机器判红**，不是"我说没变差"。
 *     · 默认（实盘）：在**当前数据**上打印同一套体检（规模/冗余/名单质量/台账覆盖/双管道一致性），
 *       改前改后各跑一次**对比这些数字**。只读、不写任何文件、不打上游。
 *
 * ⚠ 本工具**只量、不改**。任何"提升信号效果"的改动都必须先写**预注册假设**（改动 / 样本 / 通过线），
 *   跑完**如实记录**（过了/不过都记，含反例），再决定要不要落地；过了也要一次人工提交、一次只改一处。
 *   发现长样本与生产面板冲突时：**只披露，不许悄悄翻动作**（台账 L24/L36/L44 与 `AGENTS.md` §0d）。
 *
 * 用法：
 *   node tools/signal_reliability.js              # 实盘体检（人看）
 *   node tools/signal_reliability.js --json       # 实盘体检（机器面）
 *   node tools/signal_reliability.js --selftest   # 固定向量自检（退 0 = 全过）← 门禁跑这条
 * ==========================================================================*/
"use strict";
const CF = require("../src/shared/cli_flags.js");
const ARGS = process.argv.slice(2);
const _g = CF.apply(ARGS, ["--selftest", "--json", "--help", "-h"],
  "用法：node tools/signal_reliability.js [--selftest|--json]（只读；--selftest 零数据依赖，退 0 = 全过）");
if (_g.exit !== null) process.exit(_g.exit);
const HAS = n => CF.has(ARGS, n);

const DATA = require("../data_root.js").DATA;
const SG = require("../src/core/signals_core.js");
const META_SAME = { last: "2026-10-09", today: "2026-10-09" };

/* =============================================================================
 * §1 --selftest：固定向量 → 冻结输出（零数据依赖）。**门禁跑的就是这一支。**
 *   口径：只钉"规则"（阈值 / 边界 / 缺口语义 / 派生关系 / 名单顺序），不钉"当日数据"。
 *   加一处自检就同步抬 §1i 的 `MIN_CHECKS` —— 少跑一项也是漂移。
 * ==========================================================================*/
function lsBars(lastClose) {
  return { c: new Array(60).fill(20).concat([lastClose]), v: new Array(61).fill(10) };
}
/* ⚠ `lsState`/`volBreak` 收的是 **code → bar 的字典**，不是单只 bar —— 传错会静默得到 null。 */
const LS_CODE = "600000";
function lsBarsOf(lastClose) { return { [LS_CODE]: lsBars(lastClose) }; }

function selftest() {
  let pass = 0, fail = 0;
  const chk = (label, ok, extra) => { ok ? pass++ : fail++; console.log("  " + (ok ? "✓" : "✗") + " " + label + (extra ? "  ｜ " + extra : "")); };

  console.log("§1a 冻结的规则常量（改这些数 = 改全部信号）");
  chk("CFG.streak=3 · flowYi=0.2 · volX=1.8",
    SG.CFG.streak === 3 && SG.CFG.flowYi === 0.2 && SG.CFG.volX === 1.8,
    "streak=" + SG.CFG.streak + " flowYi=" + SG.CFG.flowYi + " volX=" + SG.CFG.volX);
  chk("CFG.qMom = 质量 A/B · chg20>0 · flowYi>0（三档都不许悄悄放宽）",
    JSON.stringify(SG.CFG.qMom) === JSON.stringify({ grades: ["A", "B"], chg20: 0, flowYi: 0 }), JSON.stringify(SG.CFG.qMom));
  chk("CFG.ls = {posWin:61, posMax:35, volX:1.3, chgMin:2}（左侧预注册阈值，不许网格搜索）",
    JSON.stringify(SG.CFG.ls) === JSON.stringify({ posWin: 61, posMax: 35, volX: 1.3, chgMin: 2 }), JSON.stringify(SG.CFG.ls));

  console.log("§1b 信号族的形状（2026-10-10 的下架/降级不许被悄悄改回）");
  chk("ORDER = 六类且顺序固定",
    JSON.stringify(SG.ORDER) === JSON.stringify(["flowIn", "lsTurn", "volBreak", "qMom", "lsPool", "flowOut"]), SG.ORDER.join(","));
  chk("★ heat 已下架（TYPES 与 ORDER 都不许再出现）", SG.TYPES.heat === undefined && SG.ORDER.indexOf("heat") < 0);
  chk("★ qMom.level = flat（实测未过门槛 ⇒ 不许升回 up）", SG.TYPES.qMom.level === "flat", "level=" + SG.TYPES.qMom.level);
  chk("★ 买入类只剩 flowIn/lsTurn/volBreak（qsUp 派生视图不算独立买入信号）",
    SG.ORDER.filter(k => SG.TYPES[k].level === "up").join(",") === "flowIn,lsTurn,volBreak",
    SG.ORDER.filter(k => SG.TYPES[k].level === "up").join(","));

  console.log("§1c qsOf：量价齐升（派生视图）与资金背离的唯一实现");
  const q = SG.qsOf;
  chk("up = 当日涨>0 ∧ 质量 A/B ∧ 20日>0 ∧ 主力>0", q(10, 1e8, 1, "A") === "up" && q(10, 1e8, 1, "B") === "up");
  chk("★ 质量 C/D/空 ⇒ 不是 up（2026-10-10 起继承 qMom 的质量门槛）",
    q(10, 1e8, 1, "C") === null && q(10, 1e8, 1, "D") === null && q(10, 1e8, 1, null) === null);
  chk("up 的四个输入任一不成立 ⇒ null",
    q(10, 1e8, 0, "A") === null && q(10, 1e8, -1, "A") === null && q(0, 1e8, 1, "A") === null && q(10, 0, 1, "A") === null);
  chk("div = 20日>5 ∧ 主力<0 ∧ 当日跌<0（口径未动；20日=5 不算）",
    q(6, -1e8, -1, "A") === "div" && q(5, -1e8, -1, "A") === null && q(6, -1e8, 0, "A") === null && q(6, 1e8, -1, "A") === null);
  chk("缺输入（null）⇒ null，不猜", q(null, -1e8, -1, "A") === null && q(6, null, -1, "A") === null && q(6, -1e8, null, "A") === null);

  console.log("§1d flowStreak：连续资金流（跳过休市快照 / 缺口即停）");
  const X = "600000";
  const day = f => ({ byCode: { [X]: { mainFlow: f } } });
  {
    const r = SG.flowStreak([day(1e8), { nonTrade: true }, day(2e8), { byCode: { [X]: { mainFlow: 3e8, bf: 1 } } }, day(2e8)], X, 0.2e8);
    chk("从最新往前数同号 + 跳过 nonTrade + 记回填行",
      r.days === 4 && r.sign === 1 && r.amount === 8e8 && r.backfilled === 1 && r.partialSkipped === 1,
      "days=" + r.days + " amount=" + r.amount + " bf=" + r.backfilled + " skip=" + r.partialSkipped);
  }
  chk("遇 mainFlow=null 立即停（有行但缺资金流 = 序列到此为止）",
    SG.flowStreak([day(1e8), day(null), day(2e8)], X, 0).days === 1);
  {
    const r = SG.flowStreak([day(1e8), day(-1e8), day(2e8)], X, 0);
    chk("符号翻转即停（不跨正负号硬拼）", r.days === 1 && r.sign === 1 && r.amount === 2e8);
  }
  {
    const r = SG.flowStreak([day(1e8), { byCode: { OTHER: { mainFlow: 1e8 } } }, day(2e8)], X, 0);
    chk("该票当天不在池里 ⇒ 跳过该日（不算缺口、也不硬拼）", r.days === 2 && r.partialSkipped === 1);
  }
  chk("★ 日级 partial 不再整天跳过（只跳 nonTrade）—— 否则单只缺口把功能打死（N363）",
    SG.flowStreak([{ partial: true, byCode: { [X]: { mainFlow: 1e8 } } }, { partial: true, byCode: { [X]: { mainFlow: 1e8 } } }], X, 0).days === 2);

  console.log("§1e liveBarState：当日是否已在日线里（唯一实现，三处调用点共用）");
  const lb = SG.liveBarState;
  {
    const r = lb({ c: [10] }, META_SAME, 9, 9, true);
    chk("回放（序列已切到该日）⇒ 不补 / inclToday=true", r.append === false && r.inclToday === true);
  }
  {
    const r = lb({ c: [10] }, META_SAME, 12, 99, false);
    chk("收盘后（last===today）⇒ 不补 / sameDay=true（与回放口径一致）", r.append === false && r.inclToday === true && r.sameDay === true);
  }
  {
    const r = lb({ c: [10], v: [5] }, { last: "2026-10-08", today: "2026-10-09" }, 10, 5, false);
    chk("★ 休市/隔夜刷新（日期领先但报价与末根相同）⇒ 不补（同一根算两遍是 2026-09-25 的真缺陷）",
      r.append === false && r.inclToday === true && r.newQuote === false);
  }
  {
    const r = lb({ c: [10], v: [5] }, { last: "2026-10-08", today: "2026-10-09" }, 11, 5, false);
    chk("真盘前（价不同）⇒ 补一根 / inclToday=false", r.append === true && r.inclToday === false && r.newQuote === true);
  }
  {
    const r = lb({ c: [10] }, { last: "2026-10-08", today: "2026-10-09" }, 0, 5, false);
    chk("无有效报价（停牌/缺快照）⇒ 以日线为准、不补", r.append === false && r.inclToday === true && r.newQuote === false);
  }
  {
    const r = lb({ c: [10], v: [5] }, { last: "2026-10-08", today: "2026-10-09" }, 10, 9, false);
    chk("量变**不再**算「新报价」（价同量不同 ⇒ 不补：成交量有 100× 单位异常，见 2026-11-12 修）",
      r.append === false && r.newQuote === false && r.inclToday === true);
  }

  console.log("§1f lsState：低位观察 / 低位转折（左侧预注册阈值）");
  {
    const r = SG.lsState(lsBarsOf(6), META_SAME, LS_CODE, 6, 1, 15, SG.CFG, false);
    chk("低位 = dev60<0 ∧ 61日区间位≤35（涨 1 不足 2 ⇒ 只观察、不转折）",
      r && r.low === true && r.turn === false && Math.abs(r.dev60 + 69.65) < 0.05 && r.pos < 0.01,
      r ? "dev60=" + r.dev60.toFixed(2) + " pos=" + r.pos.toFixed(2) : "返回 null（字典传错？）");
  }
  chk("转折 = 低位 ∧ 涨≥2 ∧ 量比≥1.3（三条同时）",
    (SG.lsState(lsBarsOf(6), META_SAME, LS_CODE, 6, 3, 15, SG.CFG, false) || {}).turn === true);
  {
    const r = SG.lsState(lsBarsOf(6), META_SAME, LS_CODE, 6, 1.9, 15, SG.CFG, false) || {};
    chk("涨 1.9 < chgMin=2 ⇒ 不转折（阈值边界）", r.turn === false && r.low === true);
  }
  {
    const r = SG.lsState(lsBarsOf(6), META_SAME, LS_CODE, 6, 3, 12, SG.CFG, false) || {};
    chk("量比 1.2 < volX=1.3 ⇒ 不转折", r.turn === false && Math.abs(r.volRatio - 1.2) < 1e-9);
  }
  {
    const r = SG.lsState(lsBarsOf(30), META_SAME, LS_CODE, 30, 3, 15, SG.CFG, false) || {};
    chk("站上 MA60（dev60>0）⇒ 不是低位（锚是 MA60、不是 MA20）", r.low === false && r.turn === false && r.dev60 > 0);
  }
  chk("序列 < 61 根 ⇒ null（缺数据不出信号，绝不猜）",
    SG.lsState({ [LS_CODE]: { c: new Array(60).fill(10), v: new Array(60).fill(10) } }, META_SAME, LS_CODE, 10, 3, 15, SG.CFG, false) === null);

  console.log("§1g volBreak：放量新高（当日被排除在均量与新高之外）");
  const vb1 = () => ({ c: new Array(21).fill(10).concat([12]), v: new Array(21).fill(10) });
  const vbHigh = () => { const c = new Array(21).fill(10); c[20] = 12; c.push(11.5); return { c: c, v: new Array(21).fill(10) }; };
  {
    const r = SG.volBreak({ T: vb1() }, META_SAME, "T", 30, 12, SG.CFG);
    chk("量 3× ≥1.8 且收盘 ≥ 前 20 日高 ⇒ 出信号", !!r && Math.abs(r.x - 3) < 1e-9 && r.high20 === 10);
  }
  chk("量 1.5× <1.8 ⇒ 不出", SG.volBreak({ T: vb1() }, META_SAME, "T", 15, 12, SG.CFG) === null);
  chk("收盘未创前 20 日新高 ⇒ 不出", SG.volBreak({ T: vbHigh() }, META_SAME, "T", 30, 11.5, SG.CFG) === null);
  chk("日线 < 21 根 ⇒ null（硬前置）",
    SG.volBreak({ T: { c: new Array(20).fill(10), v: new Array(20).fill(10) } }, META_SAME, "T", 30, 12, SG.CFG) === null);
  chk("★ 收盘后且只有 21 根 ⇒ 剔除当日后不足 20 日 ⇒ null（不许把今天算进均量）",
    SG.volBreak({ T: { c: new Array(21).fill(10), v: new Array(21).fill(10) } }, META_SAME, "T", 30, 12, SG.CFG) === null);

  console.log("§1h qMom 与 evalAll 端到端（合成面板 → 冻结的 byType 计数与名单顺序）");
  chk("qMom：A/B + 20日>0 + 主力>0 ⇒ 出；C、20日=0、主力=0 ⇒ 不出",
    !!SG.qMom("A", { chg20: 5 }, 1e8, SG.CFG) && !!SG.qMom("B", { chg20: 5 }, 1e8, SG.CFG)
    && SG.qMom("C", { chg20: 5 }, 1e8, SG.CFG) === null && SG.qMom("A", { chg20: 0 }, 1e8, SG.CFG) === null
    && SG.qMom("A", { chg20: 5 }, 0, SG.CFG) === null);
  {
    const hist = ["2026-10-01", "2026-10-02", "2026-10-03"].map(d => ({ date: d, byCode: { S1: { mainFlow: 1e8 }, S2: { mainFlow: 1e8 } } }));
    const r = SG.evalAll({
      stocks: [{ code: "S1", name: "甲" }, { code: "S2", name: "乙" }],
      map: { S1: { f2: 6, f3: 3, f5: 15, f62: 1e8 }, S2: { f2: 6, f3: 3, f5: 15, f62: 1e8 } },
      bars: { S1: lsBars(6), S2: lsBars(6) }, meta: META_SAME, hist: hist,
      grades: { S1: "A", S2: "D" }, trendOf: function () { return { chg20: 5 }; }
    });
    const cnt = {};
    SG.ORDER.forEach(k => { cnt[k] = r.byType[k].items.length; });
    const want = { flowIn: 2, lsTurn: 2, volBreak: 0, qMom: 1, lsPool: 2, flowOut: 0 };
    chk("byType 六类计数 = 冻结值（两只连续净流入 + 两只低位转折/观察 + 一只质量动量）",
      JSON.stringify(cnt) === JSON.stringify(want), JSON.stringify(cnt));
    chk("list 按信号数降序（S1 四类 > S2 三类）、count=2",
      r.count === 2 && r.list.length === 2 && r.list[0].code === "S1" && r.list[0].signals.length === 4 && r.list[1].signals.length === 3,
      r.list.map(x => x.code + ":" + x.signals.length).join(" "));
    chk("days 与 flowStreak 同口径（hist 3 / complete 3 / flowDays 3）",
      r.days.hist === 3 && r.days.complete === 3 && r.days.flowDays === 3, JSON.stringify(r.days));
  }

  console.log("§1i 反空转");
  const MIN_CHECKS = 38;
  const total = pass + fail;
  chk("自检项数 ≥ " + MIN_CHECKS + "（删掉自检项本身也是漂移；加项时同步抬这个下限）", total >= MIN_CHECKS, "实跑 " + total + " 项");
  return { pass: pass, fail: fail };
}

/* =============================================================================
 * §2 实盘体检（默认；只读）。四处读数 + 一处"结构/双管道一致性"。
 *   ⚠ 这里打印的是**当前数据**的读数：它会随行情变 ⇒ 它是**对比用的镜子**，不是门禁。
 *     （门禁只有 `--selftest`：那里的数字与数据无关。）
 * ==========================================================================*/
function setOf(a) { const s = new Set(); (a || []).forEach(x => { if (x) s.add(x.code || x); }); return s; }
function diffSets(a, b) {
  const onlyA = [...a].filter(x => !b.has(x)), onlyB = [...b].filter(x => !a.has(x));
  return { onlyA: onlyA, onlyB: onlyB, n: onlyA.length + onlyB.length };
}

/** §A 规模：六类信号 + 八个标记 + 名单/存档 */
function scaleFace(p) {
  const byType = (p.signals && p.signals.byType) || {};
  const counts = {};
  SG.ORDER.forEach(k => { counts[k] = ((byType[k] || {}).items || []).length; });
  const m = p.markers || {};
  const markerCounts = {};
  ["lsTurn", "lsPool", "turnSelect", "poolSelect", "rightSide", "rightSelect", "qsUp", "qsDiv"]
    .forEach(k => { markerCounts[k] = (m[k] || []).length; });
  return { counts: counts, markerCounts: markerCounts, list: p.signals.count, full: p.signals.fullCount,
    pureLsPoolFiltered: p.signals.filteredPureLsPool, days: p.signals.days, pool: p.counts };
}

/** §B 冗余：两两 Jaccard + 各类「当日上涨占比」（定义上只在上涨日触发的类会露出来） */
function redundancyFace(p) {
  const byType = p.signals.byType || {};
  const keys = SG.ORDER.slice();
  const sets = {};
  keys.forEach(k => { sets[k] = setOf((byType[k] || {}).items); });
  const pairs = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = sets[keys[i]], b = sets[keys[j]];
    const inter = [...a].filter(x => b.has(x)).length;
    const uni = new Set([...a, ...b]).size;
    pairs.push({ a: keys[i], b: keys[j], inter: inter, jaccard: uni ? Math.round(inter / uni * 1000) / 10 : 0 });
  }
  pairs.sort((x, y) => y.inter - x.inter);
  const upShare = {};
  keys.forEach(k => {
    const it = (byType[k] || {}).items || [], n = it.length;
    upShare[k] = n ? Math.round(1000 * it.filter(x => x.chg != null && x.chg > 0).length / n) / 10 : null;
  });
  return { pairs: pairs, upShare: upShare };
}

/** §C 名单质量：精选层/观察层的质量分布、成交额中位、有无预挂价 */
function qualityFace(p) {
  const m = p.markers || {};
  const stat = arr => {
    const a = arr || [], grades = {};
    a.forEach(x => { const g = String(x.grade == null ? "—" : x.grade); grades[g] = (grades[g] || 0) + 1; });
    const amts = a.map(x => x.amountYi).filter(v => typeof v === "number").sort((x, y) => x - y);
    return { n: a.length, grades: grades, amtMedianYi: amts.length ? amts[Math.floor(amts.length / 2)] : null,
      withLimitHint: a.filter(x => x.limitHint != null).length };
  };
  return { lsTurn: stat(m.lsTurn), turnSelect: stat(m.turnSelect), lsPool: stat(m.lsPool),
    poolSelect: stat(m.poolSelect), rightSide: stat(m.rightSide), rightSelect: stat(m.rightSelect) };
}

/** §D 台账覆盖：信号 ↔ `picks_ledger.LEDGER_DEF`（哪些信号**零验证条目**） */
function ledgerFace() {
  let defs;
  try { defs = require("../src/core/picks_ledger.js").LEDGER_DEF || []; }
  catch (e) { return { error: "读不到台账定义：" + e.message }; }
  const ALIAS = {
    flowIn: ["flowIn", "连续净流入", "连续资金流"], flowOut: ["flowOut", "连续净流出"],
    volBreak: ["volBreak", "放量新高"], qMom: ["qMom", "质量动量"],
    lsTurn: ["lsTurn", "低位转折"], lsPool: ["lsPool", "低位观察"],
    qsUp: ["qsUp", "量价齐升"], qsDiv: ["qsDiv", "资金背离"],
    rightSide: ["rightSide", "强势回踩"]
  };
  const texts = defs.map(d => [d.id, d.name, d.note]
    .concat((d.history || []).map(h => String(h.verdict || "") + " " + String(h.detail || ""))).join(" "));
  const keyed = {};
  Object.keys(ALIAS).forEach(k => { keyed[k] = defs.filter((d, i) => ALIAS[k].some(a => texts[i].indexOf(a) >= 0)).map(d => d.id); });
  return { total: defs.length, keyed: keyed, zero: Object.keys(keyed).filter(k => !keyed[k].length) };
}

/** §E 结构与双管道一致性：同一规则若有两处实现，两边的集合必须一致 */
function structureFace(p) {
  const out = [];
  const add = (label, ok, detail) => out.push({ label: label, ok: !!ok, detail: detail || "" });
  const byType = p.signals.byType || {}, m = p.markers || {};
  add("信号族 6 类、heat 已下架", SG.ORDER.length === 6 && !SG.TYPES.heat);
  add("markers 暴露精选层 turnSelect/poolSelect（此前 counts 报了却不可见）",
    Array.isArray(m.turnSelect) && Array.isArray(m.poolSelect));
  add("counts.turnSelect/poolSelect 与 markers 长度一致",
    p.counts && p.counts.turnSelect === (m.turnSelect || []).length && p.counts.poolSelect === (m.poolSelect || []).length,
    "counts=" + (p.counts ? p.counts.turnSelect + "/" + p.counts.poolSelect : "?") + " markers=" + (m.turnSelect || []).length + "/" + (m.poolSelect || []).length);
  add("markers.qsUp / qsDiv 存在（派生视图）", Array.isArray(m.qsUp) && Array.isArray(m.qsDiv));
  add("list 计数自洽：count = fullCount − 剔除的纯 lsPool",
    p.signals.count === p.signals.fullCount - p.signals.filteredPureLsPool,
    p.signals.count + " = " + p.signals.fullCount + " − " + p.signals.filteredPureLsPool);
  /* ★ 同规则两条管道（这正是 2026-09-26 抓到「6 只不一致」的那条检查）：
   *   byType.* 由 `signals_core.evalAll` 算，markers.* 由 `leftside_core.compute` 算 —— 两边都要对。 */
  const dTurn = diffSets(setOf((byType.lsTurn || {}).items), setOf(m.lsTurn));
  add("★ 双管道一致：byType.lsTurn ↔ markers.lsTurn（signals_core ↔ leftside_core）", dTurn.n === 0,
    dTurn.n ? "仅 signals " + dTurn.onlyA.slice(0, 6) + " ／ 仅 leftside " + dTurn.onlyB.slice(0, 6) : "两个实现给出同一批 " + setOf(m.lsTurn).size + " 只");
  const dPool = diffSets(setOf((byType.lsPool || {}).items), setOf(m.lsPool));
  add("★ 双管道一致：byType.lsPool ↔ markers.lsPool", dPool.n === 0,
    dPool.n ? "仅 signals " + dPool.onlyA.slice(0, 6) + " ／ 仅 leftside " + dPool.onlyB.slice(0, 6) : "同一批 " + setOf(m.lsPool).size + " 只");
  /* qsUp 是「派生视图」⇒ 必须落在 qMom 里（跨两条公式：qsOf 的 chg20Of vs evalAll 的 trendOf） */
  const dQs = diffSets(setOf(m.qsUp), setOf((byType.qMom || {}).items));
  add("★ 派生关系：markers.qsUp ⊆ byType.qMom（当日上涨 ∩ 质量动量）", dQs.onlyA.length === 0,
    dQs.onlyA.length ? "qsUp 里有 " + dQs.onlyA.length + " 只不在 qMom：" + dQs.onlyA.slice(0, 6) : "qsUp " + setOf(m.qsUp).size + " 只全部落在 qMom " + setOf((byType.qMom || {}).items).size + " 只内");
  add("amountCaliber 已声明（成交额口径冲突的正解）", !!(p.amountCaliber && p.amountCaliber.authoritative));
  add("stateGates 存在（左右两侧的量能闸门）", !!(p.stateGates && (p.stateGates.left || p.stateGates.right)));
  add("disclaimer 存在（页面提示的唯一来源）", !!p.disclaimer);
  return out;
}

function report() {
  const AI = require("../src/server/ai_signals.js");
  const p = AI.signalsPayload(DATA, {});
  if (p.error) return { error: p.error };
  return { ts: require("../src/shared/tz.js").isoLocal(), asOf: p.dataAsOf,
    scale: scaleFace(p), redundancy: redundancyFace(p), quality: qualityFace(p),
    ledger: ledgerFace(), structure: structureFace(p) };
}

function printReport(r) {
  const s = r.scale, b = r.redundancy, c = r.quality, lg = r.ledger;
  console.log("===== 信号体系可靠性体检（只读；数据日 " + r.asOf + "）=====");
  console.log("\n§A 规模");
  console.log("  信号族：" + SG.ORDER.map(k => k + " " + s.counts[k]).join(" · "));
  console.log("  标记：" + Object.keys(s.markerCounts).map(k => k + " " + s.markerCounts[k]).join(" · "));
  console.log("  名单：list " + s.list + " / full " + s.full + "（默认剔除纯 lsPool " + s.pureLsPoolFiltered + "）· 观察池 " +
    (s.pool ? s.pool.pool + "（" + s.pool.poolPct + "%）· 精选 turnSelect " + s.pool.turnSelect + " / poolSelect " + s.pool.poolSelect : "?"));
  console.log("  存档：hist " + s.days.hist + " / complete " + s.days.complete + " / flowDays " + s.days.flowDays);
  console.log("\n§B 冗余（Jaccard 前 6 对；「上涨占比」= 该类当日上涨的家数占比）");
  b.pairs.slice(0, 6).forEach(x => console.log("  " + x.a + " ∩ " + x.b + " = " + x.inter + " 只（Jaccard " + x.jaccard + "%）"));
  console.log("  上涨占比：" + Object.keys(b.upShare).filter(k => b.upShare[k] != null).map(k => k + " " + b.upShare[k] + "%").join(" · "));
  console.log("\n§C 名单质量（质量分布 / 成交额中位(亿) / 有预挂价）");
  ["lsTurn", "turnSelect", "lsPool", "poolSelect", "rightSide", "rightSelect"].forEach(k => {
    const v = c[k], g = Object.keys(v.grades).sort().map(x => x + ":" + v.grades[x]).join(",") || "—";
    console.log("  " + k.padEnd(12) + " n=" + String(v.n).padEnd(4) + " 质量 " + g + " · 额中位 " + v.amtMedianYi + " · 预挂价 " + v.withLimitHint);
  });
  console.log("\n§D 台账覆盖（信号 ↔ picks_ledger 条目）");
  if (lg.error) console.log("  ⚠ " + lg.error);
  else {
    console.log("  台账共 " + lg.total + " 条；" + (lg.zero.length
      ? "★ 零验证的信号（" + lg.zero.length + "）：" + lg.zero.join("、")
      : "每个信号都至少有一条条目"));
    console.log("  ⚠ 「零验证」= 台账里没有**以该信号为主张**的条目。L24 测的是**资金流因子**（输入），");
    console.log("     不是「连续净流入/净流出」这两个**信号**本身 —— 两者不许混为一谈（信号仍须自己走预注册检验）。");
    Object.keys(lg.keyed).forEach(k => console.log("    " + k.padEnd(10) + (lg.keyed[k].length ? lg.keyed[k].join(",") : "（无）")));
  }
  console.log("\n§E 结构与双管道一致性");
  let bad = 0;
  r.structure.forEach(x => { if (!x.ok) bad++; console.log("  " + (x.ok ? "✓" : "✗") + " " + x.label + (x.detail ? "  ｜ " + x.detail : "")); });
  console.log("\n（只读；本工具不写任何文件、不打上游。结构/双管道不一致 " + bad + " 处 —— " +
    (bad ? "请先查清再由人决定动作，**不悄悄翻信号**" : "无") + "）");
}

/* ---------- 入口 ---------- */
function main() {
  if (HAS("--selftest")) {
    const s = selftest();
    console.log("\n" + (s.fail ? "✗ 失败 " + s.fail + " 项，" : "") + "✓ 通过 " + s.pass + " 项" + (s.fail ? "" : "（全部通过）"));
    return s.fail ? 1 : 0;
  }
  const r = report();
  if (r.error) { console.error("[signal_reliability] 体检中断：" + r.error); return 1; }
  if (HAS("--json")) { console.log(JSON.stringify(r, null, 1)); return 0; }
  printReport(r);
  return 0;
}
/* ⚠ 不导出 `selftest`（与 `tools/rel_audit.js` 同一处置）：`test_selftest_wiring.js` 要求
 *   "导出了 selftest 就必须在 `test/` 里有真调用点"，而本工具的调用点是 **`npm run check` 的命令行**。 */
module.exports = { scaleFace, redundancyFace, qualityFace, ledgerFace, structureFace };
if (require.main === module) process.exit(main());
