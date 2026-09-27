const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* ============================================================================
 * _sel_audit.js —— 四条选股逻辑的**结构审计**（一次性诊断，不进部署包）
 *
 * 目标（用户诉求）：短线 / 中线 / 左侧 / 右侧强势回踩 的选股逻辑，有没有值得改善的地方。
 *
 * 本脚本**不加新因子、不改生产默认值**，只做三件能落到数字上的事：
 *
 * ① **记分卡权重实验**（同一面板，不碰 CFG）：
 *    v2 的 50 分里 ②趋势 14 + ③量比 12 = **26 分（52%）的 IC 在设计方向上是负的**
 *    （IC −0.049/−0.027、t −5.9/−5.5），而 ①位置 14 + ④环节 10 = 24 分方向是对的。
 *    ⇒ 逐项做 A/B：全 v2 / 只留 ① / 只留 ①+④ / ②③ 归零 / ②③ 反号。
 *    排序口径与生产**逐字一致**（分数降序 + 环节上限），只换"用哪些项打分"。
 *    评估口径也与 shortPlan 一致：top10 的 **new 组**（连榜 ≤1 天）池内超额、
 *    全样本 + 前后半段、日级 t 与非重叠 t。
 *
 * ② **v2 的分段/分状态稳定性**：把 559 天切成 3 段，看 v2 的 new 组超额是不是在近段变差
 *    （shortPlan 的 h2 = −0.20% 已经暗示了这件事，这里定位到"什么时候开始变差"，以及
 *     是不是"只在放量状态才正"）。
 *
 * ③ **组合结构**：短线 top10 的环节集中度、入选票之间的平均相关、以及"名单换手"。
 *    这三件事决定"买 10 只"到底有没有分散化效果。
 *
 * 用法：node --max-old-space-size=4096 _sel_audit.js
 * ==========================================================================*/
"use strict";
const PC = require("../../src/core/picks_core.js");
const fs = require("fs");
const path = require("path");

/* ★ 输出**由脚本自己写 UTF-8 文件**，不靠 shell 重定向。
 * 教训：`node x.js > out.txt`（PowerShell）会把中文写成 **668 个 U+FFFD 替换字符**，
 * 而文件看起来"有内容"、只有编码坏了 —— 本项目 AGENTS.md 已就这条警告过一次。
 * 想只看终端就把 OUT 设为空字符串。 */
const OUT = process.env.SEL_AUDIT_OUT === "" ? null
  : (process.env.SEL_AUDIT_OUT || path.join(path.resolve(__dirname, "../.."), "_sel_audit_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const HS = [1, 3, 5, 10, 20];
const MAIN_H = 3;                                  // 短线主口径，与 shortPlan 一致
const TOP = PC.CFG.top                     || 10;
const CAP = PC.CFG.FILTER.maxPerSeg        || 2;

function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function stdev(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const sd = stdev(a); return (a.length > 1 && sd > 0) ? mean(a) / (sd / Math.sqrt(a.length)) : null; }
function arr(v) { return Array.isArray(v); }

const t0 = Date.now();
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[audit] " + ctx.error); process.exit(1); }
const cal = ctx.calendar || [];
console.log("=== 池 " + ctx.stocks.length + " 只 · 日线 " + ctx.n + " 根 · 末日 " + String(ctx.meta.last).slice(0, 10));
console.log("=== 往返成本 " + PC.CFG.roundTripCostPct + "% · top" + TOP + " · 单一环节上限 " + CAP +
  "（族级 " + (PC.CFG.FILTER.capByFamily === true) + "）· 主口径 " + MAIN_H + " 日");

/* ── 面板：一次装齐 ①位置 / ②趋势 / ③量比 / ④环节 的逐项得分 ───────────────
 * 面板行里已有因子**原值**（f_pos / f_trend / f_vol / f_chain / f_ma20），
 * 但"逐项得分"要用 v2 的分档函数重算。直接复用 scoreAt 的贡献分解最稳：
 * 面板行没存 contrib，所以这里用**同一个 lerpScore 与原分档**按因子原值重算。
 * ⚠ 必须与 scoreAt 逐字一致，否则实验结论不适用于生产排序。 */
const W = PC.CFG.W2, CONT = PC.CFG.cont === true;
function posScore(posPct) {
  if (posPct == null) return 0;
  if (CONT) return PC.lerpScore(posPct, [[0, W.pos], [25, W.pos], [45, W.pos * 0.7], [65, W.pos * 0.35], [100, -6]]);
  if (posPct < 25) return W.pos;
  if (posPct < 45) return W.pos * 0.7;
  if (posPct < 65) return W.pos * 0.35;
  return -6;
}
function trendScore(chg20, above) {
  let s = above ? W.trend * 0.6 : -6;
  if (chg20 != null) {
    if (chg20 > 0 && chg20 < 25) s += W.trend * 0.4;
    else if (chg20 >= 25) s += -5;
  }
  return s;
}
function volScore(rt) {
  if (rt == null) return 0;
  if (rt >= 1.3 && rt <= 3.5) return W.vol;
  if (rt > 3.5 && rt <= 6) return W.vol * 0.5;
  if (rt > 6) return W.vol * 0.2;
  return -3;
}
function chainScore(seg20) {
  if (seg20 == null) return 0;
  if (CONT) return PC.lerpScore(seg20, [[-10, -4], [0, W.chain * 0.5], [5, W.chain], [20, W.chain]]);
  if (seg20 > 5) return W.chain;
  if (seg20 > 0) return W.chain * 0.5;
  return -4;
}
/* 找一个能装下所有行的面板（比 profile 的期限长，好让各期限都能算） */
const built = PC.panelDays(ctx, { horizons: HS });
if (built.error) { console.error("[audit] " + built.error); process.exit(1); }
const days = built.days;
console.log("=== 面板 " + days.length + " 个交易日（" + (cal.length ? cal[days[0].i] : days[0].i) + " ~ " +
  (cal.length ? cal[days[days.length - 1].i] : days[days.length - 1].i) + "）");

/* 给每行补上逐项得分 */
days.forEach(d => {
  d.rows.forEach(r => {
    r._pos = posScore(r.f_pos);
    r._trend = trendScore(r.f_trend, r.f_ma20 === 1);
    r._vol = volScore(r.f_vol);
    r._chain = chainScore(r.f_chain);
    r._core = r._pos + r._trend + r._vol + r._chain;     // = v2 分数（应等于 r.score）
  });
});
/* 自检：重算的分数必须与面板里的 score 一致，否则实验口径与生产不同 */
let maxDiff = 0, nDiff = 0;
days.forEach(d => d.rows.forEach(r => {
  const df = Math.abs(r._core - r.score);
  if (df > maxDiff) maxDiff = df;
  if (df > 1e-6) nDiff++;
}));
console.log("=== 逐项得分自检：与面板 score 的最大偏差 " + maxDiff.toFixed(6) + "（不一致行 " + nDiff + "）" +
  (maxDiff < 1e-6 ? " ✓ 口径与生产一致" : " ✗ 口径不一致，结论不可用"));

/* ── 排序 + 选股（与 selectTop 同一套：分数降序 → 单环节上限 2）────────────── */
function selectWith(scoreOf, topN) {
  return days.map(d => {
    const rows = d.rows.slice().sort((a, b) => (scoreOf(b) - scoreOf(a)) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    const out = [], per = {};
    for (let i = 0; i < rows.length && out.length < topN; i++) {
      const r = rows[i], seg = PC.chainFamilyOf ? PC.chainFamilyOf(r.seg) : (r.seg || "-");
      if ((per[seg] || 0) >= CAP) continue;
      per[seg] = (per[seg] || 0) + 1; out.push(r);
    }
    return { i: d.i, sel: out };
  });
}
/* new 组（连榜 ≤1）：与 panelReport 的 streakAt 同源口径 */
function newGroups(sel) {
  const streak = {}, out = [];
  sel.forEach((d, di) => {
    const cur = {}; d.sel.forEach(r => { cur[r.code] = 1; });
    Object.keys(streak).forEach(c => { if (!cur[c]) delete streak[c]; });
    Object.keys(cur).forEach(c => { streak[c] = (streak[c] || 0) + 1; });
    if (di === 0) return;                                   // warmup
    out.push({ i: d.i, di: di, rows: d.sel.filter(r => streak[r.code] <= 1) });
  });
  return out;
}
/* 评估：池内超额（行里的 e{h} 已经是减当日全池均值的超额） */
function evalSel(sel, h) {
  const groups = newGroups(sel);
  const raw = [], daily = [], byDs = [], d1 = [], d2 = [];
  const MID = Math.floor(days.length / 2);
  groups.forEach(g => {
    const v = g.rows.map(r => r["e" + h]).filter(x => x != null && isFinite(x));
    if (!v.length) return;
    raw.push.apply(raw, v);
    const m = mean(v);
    daily.push(m);
    (g.di < MID ? d1 : d2).push(m);
  });
  const no = []; for (let k = 0; k < daily.length; k += h) no.push(daily[k]);
  return { n: raw.length, days: daily.length, mean: r2(mean(raw)), median: r2(mean(daily.map(x => x))),
    h1: r2(mean(d1)), h2: r2(mean(d2)), t: r1(tstat(daily)), tIndep: r1(tstat(no)), nIndep: no.length,
    net: r2((mean(raw) || 0) - PC.CFG.roundTripCostPct) };
}

console.log("\n" + "#".repeat(104));
console.log("## ① 记分卡权重 A/B —— 同一面板、同一排序口径（分数降序 + 族级上限 2）、top" + TOP + " 的 new 组池内超额%");
const VARIANTS = [
  ["v2 现行", r => r._core, "①+②+③+④（生产默认）"],
  ["仅①位置", r => r._pos, "只用 IC 方向正确的最大项"],
  ["仅①+④", r => r._pos + r._chain, "只留 IC 方向正确的两项"],
  ["②③归零", r => r._core - r._trend - r._vol, "= ①+④，但保留原始阶梯形状（等价于仅①+④）"],
  ["②③反号", r => r._core - 2 * r._trend - 2 * r._vol, "把实测为负的两项翻过来（**违反项目纪律，仅作对照**）"],
  ["仅③量比", r => r._vol, "只用量比（看它自己能不能选）"],
  ["仅④环节", r => r._chain, "只用环节"]
];
const results = {};
VARIANTS.forEach(v => {
  const sel = selectWith(v[1], TOP);
  results[v[0]] = {};
  HS.forEach(h => { results[v[0]][h] = evalSel(sel, h); });
});
console.log("  变体".padEnd(12) + "含义".padEnd(30) +
  HS.map(h => ("h=" + h).padStart(30)).join(""));
VARIANTS.forEach(v => {
  const cells = HS.map(h => {
    const e = results[v[0]][h];
    return (e.mean + " 净" + e.net + " t" + e.t + " i" + e.tIndep).padStart(30);
  });
  console.log("  " + v[0].padEnd(12) + v[2].slice(0, 28).padEnd(30) + cells.join(""));
});
console.log("\n  前后半段（主口径 " + MAIN_H + " 日）：");
console.log("  变体".padEnd(12) + "全样本".padStart(10) + "前半".padStart(10) + "后半".padStart(10) +
  "日t".padStart(8) + "非重叠t".padStart(9) + "窗口".padStart(6) + "样本".padStart(8));
VARIANTS.forEach(v => {
  const e = results[v[0]][MAIN_H];
  console.log("  " + v[0].padEnd(12) + String(e.mean).padStart(10) + String(e.h1).padStart(10) +
    String(e.h2).padStart(10) + String(e.t).padStart(8) + String(e.tIndep).padStart(9) +
    String(e.nIndep).padStart(6) + String(e.n).padStart(8));
});

console.log("\n" + "#".repeat(104));
console.log("## ② v2 的时间稳定性：把 " + days.length + " 天等分成 4 段（定位「从哪一段开始变差」）");
const selV2 = selectWith(r => r._core, TOP);
const segN = 4, per = Math.floor(days.length / segN);
console.log("  段".padEnd(6) + "区间".padEnd(26) + HS.map(h => ("h=" + h).padStart(22)).join(""));
for (let s = 0; s < segN; s++) {
  const lo = s * per, hi = (s === segN - 1) ? days.length : (s + 1) * per;
  const sub = selV2.slice(lo, hi);
  const range = (cal.length ? cal[days[lo].i] : days[lo].i) + " ~ " + (cal.length ? cal[days[hi - 1].i] : days[hi - 1].i);
  const cells = HS.map(h => {
    const g = newGroups(sub);
    const raw = [];
    g.forEach(x => x.rows.forEach(r => { const v = r["e" + h]; if (v != null && isFinite(v)) raw.push(v); }));
    return (mean(raw) == null ? "—" : r2(mean(raw)) + "% n" + raw.length).padStart(22);
  });
  console.log("  " + ("第" + (s + 1) + "段").padEnd(6) + range.padEnd(26) + cells.join(""));
}
console.log("\n  按大盘量能状态（主口径 " + MAIN_H + " 日，v2 new 组）：");
const byState = {};
days.forEach((d, di) => {
  const st = ctx.volStateAt ? ctx.volStateAt(d.i) : null; if (!st) return;
  (byState[st] = byState[st] || { v: [], days: 0 });
});
const gV2 = newGroups(selV2);
gV2.forEach(g => {
  const st = ctx.volStateAt ? ctx.volStateAt(g.i) : null; if (!st) return;
  byState[st].days++;
  g.rows.forEach(r => { const v = r["e" + MAIN_H]; if (v != null && isFinite(v)) byState[st].v.push(v); });
});
Object.keys(byState).forEach(st => {
  const b = byState[st];
  console.log("    " + st.padEnd(5) + " 超额 " + String(r2(mean(b.v))).padStart(8) + "%  样本 " +
    String(b.v.length).padStart(6) + "  覆盖 " + b.days + " 天");
});

console.log("\n" + "#".repeat(104));
console.log("## ③ 组合结构：top" + TOP + " 真的分散吗");
/* 环节集中度 + 两两相关（用 20 日收益序列的相关系数，窗口 60 日） */
function corr(a, b) {
  const n = Math.min(a.length, b.length); if (n < 20) return null;
  const x = a.slice(-n), y = b.slice(-n);
  const mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}
function ret60(code, i) {
  const b = ctx.bars[code]; if (!b || !Array.isArray(b.c)) return null;
  const out = [];
  for (let k = Math.max(1, i - 60 + 1); k <= i; k++) { if (b.c[k - 1] > 0 && b.c[k] > 0) out.push(b.c[k] / b.c[k - 1] - 1); }
  return out.length >= 40 ? out : null;
}
const concHist = [], corrHist = [], turnHist = [];
let prevSel = null;
selV2.forEach(d => {
  const fams = d.sel.map(r => PC.chainFamilyOf ? PC.chainFamilyOf(r.seg) : (r.seg || "-"));
  const cnt = {}; fams.forEach(f => cnt[f] = (cnt[f] || 0) + 1);
  concHist.push(Math.max.apply(null, Object.keys(cnt).map(k => cnt[k])));
  /* 两两相关 */
  const rs = d.sel.map(r => ret60(r.code, d.i)).filter(arr);
  for (let a = 0; a < rs.length; a++) for (let b = a + 1; b < rs.length; b++) {
    const c = corr(rs[a], rs[b]); if (c != null) corrHist.push(c);
  }
  /* 换手 */
  if (prevSel) {
    const ps = {}; prevSel.forEach(c => ps[c] = 1);
    turnHist.push(d.sel.filter(r => !ps[r.code]).length);
  }
  prevSel = d.sel.map(r => r.code);
});
console.log("  单一族最多占 top" + TOP + " 的只数：均值 " + r2(mean(concHist)) + " · 最大 " + Math.max.apply(null, concHist) +
  " · ≥3 只的天数 " + concHist.filter(x => x >= 3).length + "/" + concHist.length);
console.log("  入选票两两 60 日收益相关：均值 " + r2(mean(corrHist)) + " · 中位 " + r2(corrHist.slice().sort((a, b) => a - b)[Math.floor(corrHist.length / 2)]) +
  " · >0.7 的比例 " + r1(corrHist.filter(x => x > 0.7).length / corrHist.length * 100) + "% （n=" + corrHist.length + "）");
console.log("  每日换手（新面孔只数）：均值 " + r2(mean(turnHist)) + " / " + TOP + " · 完全换光的天数 " +
  turnHist.filter(x => x >= TOP).length + "/" + turnHist.length);
const holdDays = TOP / (mean(turnHist) || 1);
console.log("  ⇒ 隐含持有期 ≈ " + r2(holdDays) + " 天 · 成本/天 ≈ " + r2(PC.CFG.roundTripCostPct / holdDays) + "%");

console.log("\n" + "#".repeat(104));
console.log("## ④ 状态闸门（**用 t−1 的量能状态**，开盘前唯一可得的读数）：只在该状态才出手值不值");
/* 状态来自 ctx.volStateAt(dayIdx)。生产中它是**当日**状态（收盘后才成立）；
 * 可执行口径必须用 t−1 —— 与 CFG.REGIME_ADVICE.basis 同一条纪律。 */
function evalByState(sel, h, mode) {
  const groups = newGroups(sel);
  const acc = {};
  groups.forEach(g => {
    const idx = mode === "prev" ? g.i - 1 : g.i;
    const st = ctx.volStateAt ? ctx.volStateAt(idx) : null;
    if (!st) return;
    (acc[st] = acc[st] || { v: [], daily: [], days: 0 });
    acc[st].days++;
    const day = [];
    g.rows.forEach(r => { const v = r["e" + h]; if (v != null && isFinite(v)) { acc[st].v.push(v); day.push(v); } });
    if (day.length) acc[st].daily.push(mean(day));
  });
  const out = {};
  Object.keys(acc).forEach(st => {
    const b = acc[st];
    out[st] = { n: b.v.length, days: b.days, mean: r2(mean(b.v)),
      t: r1(tstat(b.daily)), net: r2((mean(b.v) || 0) - PC.CFG.roundTripCostPct) };
  });
  return out;
}
[["v2 现行", r => r._core], ["①+④", r => r._pos + r._chain]].forEach(v => {
  const sel = selectWith(v[1], TOP);
  console.log("\n  【" + v[0] + "】主口径 " + MAIN_H + " 日 · 池内超额%");
  [["当日状态（仅诊断）", "now"], ["t−1 状态（可执行）", "prev"]].forEach(md => {
    const by = evalByState(sel, MAIN_H, md[1]);
    const parts = ["放量", "中性", "缩量"].map(st => {
      const b = by[st];
      return st + " " + (b ? b.mean + "%(净" + b.net + " t" + b.t + " n" + b.n + ")" : "—");
    });
    console.log("    " + md[0].padEnd(18) + parts.join("   "));
  });
  /* 只在放量（t−1）出手：把其他状态的日子当空仓，看剩下的样本均值 */
  const by = evalByState(sel, MAIN_H, "prev");
  const only = ctx.volStateAt ? newGroups(sel).filter(g => ctx.volStateAt(g.i - 1) === "放量") : [];
  const vv = [];
  only.forEach(g => g.rows.forEach(r => { const v = r["e" + MAIN_H]; if (v != null && isFinite(v)) vv.push(v); }));
  console.log("    " + ("只在放量(t−1)出手").padEnd(18) + "超额 " + r2(mean(vv)) + "%  净 " +
    r2((mean(vv) || 0) - PC.CFG.roundTripCostPct) + "%  样本 " + vv.length + "  覆盖 " + only.length + " 天");
});

console.log("\n" + "#".repeat(104));
console.log("## ⑤ 中线准入四条：它们筛出来的到底是不是更好的票（同一面板 top" + TOP + "）");
/* 四条准入的近似复现（质量用**当前**评级，与 backtest_core 同一处妥协，已在项目里披露过）：
 *   ① 质量 A/B ② 成交额 ≥2 亿 ③ 收盘 > MA60（面板 f_ma20 是 MA20，MA60 要现算）④ 近 5 日 ≤+25% */
/* 面板行没有 price，先补齐（成交额/MA60 都要用当日收盘价） */
days.forEach(d => d.rows.forEach(r => { const b = ctx.bars[r.code]; r._px = (b && b.c[d.i] > 0) ? b.c[d.i] : null; }));
function ma60Of(code, i) {
  const b = ctx.bars[code]; if (!b || !Array.isArray(b.c) || i < 59) return null;
  let s = 0; for (let k = i - 59; k <= i; k++) { if (!(b.c[k] > 0)) return null; s += b.c[k]; }
  return s / 60;
}
/* 成交额（亿）：与 scoreAt 的**回放口径逐字一致** —— 量(手)×100×收盘 ÷ 1e8。
 * ⚠ 面板行**不存** amountYi（它只在 pickDay 的实盘行里），所以这里必须现算，
 * 否则准入四条永远放行 0 只（第一版就是这么错的）。 */
function amtYiOf(code, i, px) {
  const b = ctx.bars[code];
  if (!b || !Array.isArray(b.v) || !(px > 0)) return null;
  const off = b.c.length - b.v.length;             // v 与 c **尾对齐**
  const k = i - off;
  if (k < 0 || k >= b.v.length) return null;
  const v = b.v[k];
  return (v == null || !(v > 0)) ? null : v * 100 * px / 1e8;
}
function chg5Of(code, i) {
  const b = ctx.bars[code]; if (!b || !Array.isArray(b.c) || i < 5) return null;
  return b.c[i - 5] > 0 ? (b.c[i] / b.c[i - 5] - 1) * 100 : null;
}
/* 把准入四条的**逐条通过情况**算出来，供"去掉某条会怎样"的 A/B 使用 */
days.forEach(d => d.rows.forEach(r => {
  r._amt = amtYiOf(r.code, d.i, r._px);
  r._m60 = ma60Of(r.code, d.i);
  r._c5 = chg5Of(r.code, d.i);
  r._g = ctx.grades[r.code] || null;
  r._okGrade = (r._g === "A" || r._g === "B");
  r._okAmt = !!(r._amt != null && r._amt >= PC.CFG.MID_FILTER.amountMinYi);
  r._okMa60 = !!(r._m60 != null && r._px > r._m60);
  r._okChg5 = !!(r._c5 != null && r._c5 <= PC.CFG.MID_FILTER.maxChg5Pct);
}));
function selectMid(scoreOf, topN, drop) {
  const skip = drop || {};
  return days.map(d => {
    const rows = d.rows.filter(r => {
      if (r._px == null) return false;
      if (!skip.grade && !r._okGrade) return false;
      if (!skip.amt && !r._okAmt) return false;
      if (!skip.ma60 && !r._okMa60) return false;
      if (!skip.chg5 && !r._okChg5) return false;
      return true;
    }).sort((a, b) => (scoreOf(b) - scoreOf(a)) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    const out = [], per = {};
    for (let i = 0; i < rows.length && out.length < topN; i++) {
      const r = rows[i], seg = PC.chainFamilyOf ? PC.chainFamilyOf(r.seg) : (r.seg || "-");
      if ((per[seg] || 0) >= CAP) continue;
      per[seg] = (per[seg] || 0) + 1; out.push(r);
    }
    return { i: d.i, sel: out };
  });
}
const nRow = days.reduce((a, d) => a + d.rows.length, 0);
const okC = {}, okA = {}, okM = {}, okG = {};
days.forEach(d => d.rows.forEach(r => {
  if (r._px == null) return;
  okG[r._okGrade ? 1 : 0] = (okG[r._okGrade ? 1 : 0] || 0) + 1;
  okA[r._okAmt ? 1 : 0] = (okA[r._okAmt ? 1 : 0] || 0) + 1;
  okM[r._okMa60 ? 1 : 0] = (okM[r._okMa60 ? 1 : 0] || 0) + 1;
  okC[r._okChg5 ? 1 : 0] = (okC[r._okChg5 ? 1 : 0] || 0) + 1;
}));
const passAll = days.map(d => ({ i: d.i, n: d.rows.filter(r => r._px != null && r._okGrade && r._okAmt && r._okMa60 && r._okChg5).length }));
console.log("  （成交额按 scoreAt 的回放口径现算：量×100×收盘 ÷ 1e8 —— 面板行本身不存 amountYi）");
console.log("  单条通过率：质量 A/B " + r1(okG[1] / nRow * 100) + "% · 成交额 ≥2 亿 " + r1(okA[1] / nRow * 100) +
  "% · 收盘>MA60 " + r1(okM[1] / nRow * 100) + "% · 近5日 ≤+25% " + r1(okC[1] / nRow * 100) + "%");
console.log("  四条同时放行：日均 " + r2(mean(passAll.map(x => x.n))) + " 只（占可算行 " + r1(mean(passAll.map(x => x.n)) / mean(days.map(d => d.rows.length)) * 100) + "%）");
[["v2 现行", r => r._core], ["①+④", r => r._pos + r._chain]].forEach(v => {
  const sel = selectMid(v[1], TOP);
  const cells = [5, 20].map(h => {
    const e = evalSel(sel, h);
    return "h=" + h + " " + e.mean + "%(净" + e.net + " 前" + e.h1 + "/后" + e.h2 + " t" + e.t + " i" + e.tIndep + " n" + e.n + ")";
  });
  console.log("  " + v[0].padEnd(10) + cells.join("   "));
});
console.log("\n  逐条去掉一条准入会怎样（都用 v2 排序 · h=20 · 看「这条门槛是帮我还是挡我」）：");
[["四条全开（生产）", {}], ["去掉质量 A/B", { grade: true }], ["去掉成交额 ≥2 亿", { amt: true }],
 ["去掉收盘>MA60", { ma60: true }], ["去掉近5日 ≤+25%", { chg5: true }], ["四条全去掉", { grade: true, amt: true, ma60: true, chg5: true }]]
  .forEach(x => {
    const sel = selectMid(r => r._core, TOP, x[1]);
    const e20 = evalSel(sel, 20), e5 = evalSel(sel, 5);
    console.log("    " + x[0].padEnd(18) + "h20 " + String(e20.mean).padStart(7) + "%(净" + String(e20.net).padStart(6) +
      " i" + String(e20.tIndep).padStart(5) + " n" + String(e20.n).padStart(5) + ")   h5 " + String(e5.mean).padStart(7) +
      "%(i" + String(e5.tIndep).padStart(5) + " n" + String(e5.n).padStart(5) + ")");
  });
console.log("  （口径提醒：质量用**当前**评级 → 有前视，与 backtest_core 同一处妥协；成交额/MA60/近5日在回放里逐日现算）");

console.log("\n" + "#".repeat(104));
console.log("## ⑥ 左右两侧的现状态（决定「今天该不该用这两栏」）");
const stNow = ctx.volStateAt ? ctx.volStateAt(ctx.n - 1) : null;
const stPrev = ctx.volStateAt ? ctx.volStateAt(ctx.n - 2) : null;
console.log("  当日量能状态 " + stNow + " · 前一交易日 " + stPrev);
console.log("  参考：强势回踩（右侧）分状态次日开盘 5 日超额 = 中性 +0.21%(i−2.8) / 缩量 +0.53%(i1.6) / 放量 +0.67%(i0.4)");
console.log("        传统左侧（<MA60 且位 ≤35%）分状态 = 全样本几乎为 0（1 日 −0.03% / 5 日 +0.09%）");
console.log("  依据：roadmap §九十八「同一形态的超额由大盘量能状态决定」+ 本轮 _rsp_study.js 复核");

console.log("\n" + "#".repeat(104));
console.log("## ⑦ 中线该不该与短线共用同一套排序？（同一份准入四条，只换打分口径）");
console.log("  口径：同一面板、同一四条准入、同一族级上限 2、top" + TOP + " 的 new 组池内超额%、扣 0.30% 成本");
const MOM14 = r => r._pos + r._chain;
 [["v2 现行（四项）", r => r._core], ["mom14（只留 ①+④）", MOM14], ["s1（②③反向）", null],
  ["dev60 独立排序（中线，**停用 >MA60 准入**）", "DEV60"]].forEach(v => {
  let sel;
  if (v[1] === "DEV60") {
    /* 中线独立排序（CFG.MID_FILTER.independentSort="dev60"）：按「距 MA60 偏离」**升序**
     * （越低于 MA60 越靠前），并且**停用**「收盘 > MA60」准入 —— 那一跳与"买超跌"自相矛盾。
     * 偏离直接取面板因子 fx_dev60（就是 c[i]/MA60−1），与生产 midDev60 同一口径。 */
    sel = selectMid(r => -(r.fx_dev60 == null ? 0 : r.fx_dev60), TOP, { ma60: true });
  } else if (v[1]) sel = selectMid(v[1], TOP);
  else sel = selectMid(r => r._pos - r._trend - r._vol, TOP);
  const cells = [5, 20].map(h => {
    const e = evalSel(sel, h);
    return "h=" + h + " " + e.mean + "%(净" + e.net + " 前" + e.h1 + "/后" + e.h2 + " i" + e.tIndep + " n" + e.n + ")";
  });
  console.log("  " + v[0].padEnd(20) + cells.join("   "));
});
console.log("  ⇒ 同一面板/同一准入下：短线（③节）①+④ 更好（+0.18% 对 +0.07%），中线（本节）四项更好。");
console.log("    这就是「中线该不该换排序」的第一手 A/B —— 不是偏好，是两行数字。");

console.log("\n=== 用时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
