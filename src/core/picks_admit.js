/* =============================================================================
 * picks_admit.js — 环节识别 / 准入 / 路由（P2 第 9 步从 picks_core.js 拆出，142 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `indexPrimaryFor`  主基准选择：按池子流通市值中位数实测选 sh000300/905/852（不许写死）
 *   `flowInSet`        连续资金流入集合（读 history_index 的逐日截面）
 *   `limitOf`          涨跌停幅度（创业板 30x / 科创板 68x = 20%，其余 10%）
 *   `midAdmission`     中线准入四条（质量 A/B · 成交额 ≥ 2 亿 · 收盘 > MA60 · 近 5 日 ≤ +25%）
 *   `segFor`           逐日环节强度（带 ctx.segCache，避免每天都重算 792 只）
 *   `chainFamilyOf` + `SEG_FAMILY_RE`  环节 → 产业链**族名**（组合约束粒度开关 capByFamily 用）
 *   `suggestWeights`   建议仓位：逆波动率 + **水填充**上限 + 整数基点收敛（合计正好 100.0%）
 *   `autoRoute`        状态 → 规则的路由（**唯一一处定义**，scoreAt 与 shortPlan 都读它）
 *
 * 为什么这么切：`--group=…` 量出「② 需要注入的顶层函数 = **0**」（只有 `CFG` 一个注入项）；
 *   ③ 的 `Signals`（signals_core）、`statsOf`（backtest_core）与 `SEG_FAMILY_RE`（随
 *   `chainFamilyOf` 一起搬，本模块内自洽）由本模块自己 require；
 *   ③b 的 `maAt`/`chgNAt`/`round`/`round1`（picks_stats）与 `chainStrengthAt`（picks_screen）同理。
 *   **唯独不 require 回 picks_core**：那会成环且静默拿到半成品 exports。
 * ==========================================================================*/
"use strict";
const Signals = require("./signals_core.js");
const BTStats = require("./backtest_stats.js");   /* ★ 统计原语是零依赖叶子：不再反向 require backtest_core（那会成加载期环） */
const Stats = require("./picks_stats.js");
const Screen = require("./picks_screen.js");
const statsOf = BTStats.statsOf;
const maAt = Stats.maAt, chgNAt = Stats.chgNAt, round = Stats.round, round1 = Stats.round1;
const chainStrengthAt = Screen.chainStrengthAt;

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null;
const REQUIRED = ["CFG"];
const depValue = { CFG: () => CFG };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_admit.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}

/* 主基准**不能写死**：池子是大盘股还是中小盘股决定了该跟谁比，写死等于用一个假设掩盖另一个假设。
 * 用池子流通市值中位数实测选择（数据来自同一份快照，不引入新数据源）。 */
function indexPrimaryFor(ctx) {
  const caps = [];
  (ctx.stocks || []).forEach(st => {
    const row = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks[st.code] : null;
    const f = row && row.fcap != null ? row.fcap / 1e8 : null;
    if (f > 0) caps.push(f);
  });
  const med = caps.length ? statsOf(caps).median : null;
  const pick = med == null ? "sh000300" : (med >= 500 ? "sh000300" : (med >= 200 ? "sh000905" : "sh000852"));
  return { medianCapYi: med == null ? null : round1(med), n: caps.length, primary: pick,
    byBand: { "≥500亿": "sh000300", "200~500亿": "sh000905", "<200亿": "sh000852" } };
}
function flowInSet(index) {
  const out = {};
  if (!index || !index.length) return out;
  const codes = index[index.length - 1].byCode || {};
  Object.keys(codes).forEach(c => {
    const r = Signals.flowStreak(index, c, Signals.CFG.flowYi * 1e8);
    if (r.days >= Signals.CFG.streak && r.sign > 0 && Math.abs(r.amount) / Math.max(1, r.days) >= Signals.CFG.flowYi * 1e8) out[c] = r.days;
  });
  return out;
}
/* ---------- 门槛层（硬性剔除 + 可成交性 + 组合约束） ----------
 * 每一项都记录"回放是否真的评估过"：checked = 评估了，skipped = 数据缺失跳过了。
 * 只写"有这条门槛"而不报覆盖率，就会重蹈"回测里没有、实盘里有"的覆辙。 */
function limitOf(code) { const c = String(code || ""); return (c.indexOf("30") === 0 || c.indexOf("68") === 0) ? 20 : 10; }
/* ---------- 中线准入（**工程约束**层：回答"能不能拿住 20 天"，不回答"能不能赚"）----------
 * 与短线共用同一套 v2 打分与基础门槛，只在这里多出四条。
 * 返回 checked / skipped 两份清单：**每一条都要能说清回放里到底评没评到** ——
 * 只写"有这条门槛"而不报覆盖率，就会重蹈"回测里没有、实盘里有"的覆辙。
 * 质量等级：回放日走 point-in-time（ctx.gradeAt），实盘日走当前评级；
 * 成交额：实盘用快照，回放用量×价估算（与基础门槛同一套来源，见 scoreAt）。
 *
 * ★ fails 用**稳定标签**（不带数值），detail 才带数值：
 *   剔除法要用 fail 计数，若标签里带上成交额（"成交额 1.28 亿 < 2亿"）就会碎成几百个桶，
 *   "这条准入到底剔掉了多少只"反而读不出来。每只票只记**第一条**未过的准入，
 *   于是 `剔除只数 = 候选 − 放行` 这条守恒关系成立（有测试锁住）。 */
function midAdmission(ctx, m, dayIdx) {
  const F = CFG.MID_FILTER;
  const out = { pass: false, fails: [], detail: [], checked: [], skipped: [] };
  if (!m) { out.fails.push("无数据"); out.detail.push("无数据"); return out; }
  const bad = (label, detail) => { out.fails.push(label); out.detail.push(detail); };
  /* ① 质量 A/B */
  if (m.grade != null) {
    out.checked.push("中线·质量 A/B");
    if (F.grades.indexOf(m.grade) < 0) bad("质量非 A/B", "质量 " + m.grade + "（需 A/B）");
  } else out.skipped.push("中线·质量 A/B（未评级）");
  /* ② 成交额 ≥ 2 亿 */
  if (m.amountYi != null) {
    out.checked.push("中线·成交额 ≥ " + F.amountMinYi + "亿");
    if (m.amountYi < F.amountMinYi) bad("成交额 < " + F.amountMinYi + "亿", "成交额 " + m.amountYi + " 亿 < " + F.amountMinYi + "亿");
  } else out.skipped.push("中线·成交额（未知）");
  /* ③ 收盘 > MA60（中期结构）—— 独立排序 dev60 实验模式下**停用**：
   *   均值回归要买的正是 MA60 下方的超跌票，这条趋势约束与它相反。 */
  const m60 = maAt(ctx.bars, m.code, dayIdx, 60);
  if (m60 == null) out.skipped.push("中线·收盘 > MA60（K 线不足 60 根）");
  else if (F.independentSort !== "dev60") {
    out.checked.push("中线·收盘 > MA60");
    if (!(m.price > m60)) bad("收盘 ≤ MA60", "收盘 " + round(m.price, 2) + " ≤ MA60 " + round(m60, 2));
  }
  /* ④ 近 5 日涨幅 ≤ 25%（不追高） */
  const c5 = chgNAt(ctx.bars, m.code, dayIdx, 5);
  if (c5 == null) out.skipped.push("中线·近 5 日 ≤ +" + F.maxChg5Pct + "%（K 线不足）");
  else {
    out.checked.push("中线·近 5 日 ≤ +" + F.maxChg5Pct + "%");
    if (c5 > F.maxChg5Pct) bad("近5日 > +" + F.maxChg5Pct + "%", "近5日 +" + c5.toFixed(1) + "% > " + F.maxChg5Pct + "%");
  }
  /* 只把**第一条**未过的准入算作"这只被谁剔掉"，保证 fail 计数与只数守恒 */
  if (out.fails.length > 1) out.fails = [out.fails[0]];
  out.pass = out.detail.length === 0;
  return out;
}
/* 逐日预算环节强度（有缓存，避免每天都重算 792 只） */
function segFor(ctx, dayIdx) {
  if (!ctx.segCache) ctx.segCache = {};
  if (!ctx.segCache[dayIdx]) ctx.segCache[dayIdx] = chainStrengthAt(ctx.bars, ctx.stocks, dayIdx);
  return ctx.segCache[dayIdx];
}
/* 产业链**族名**：环节名到第一个分隔符为止。
 * 用途只有一个 —— 当 `CFG.FILTER.capByFamily` 打开时，把组合约束的粒度从
 * "精确子环节"提升到"同一条产业链"（见 CFG.FILTER 里 D2 的说明）。
 * 分隔符与审计脚本一致（`_audit_select.js` / `test_picks` 的族级监控锁用的是同一套），
 * 三处必须同源，否则"监控看到的"和"实际生效的"会是两件事。 */
const SEG_FAMILY_RE = /[\/·、,，\-—]/;
function chainFamilyOf(seg) {
  const s = String(seg == null ? "" : seg).trim();
  if (!s) return "-";
  const k = s.split(SEG_FAMILY_RE)[0].trim();
  return k || "-";
}
/* ---------- 建议仓位：波动率缩放（逆波动率） ----------
 * 只用可回放的日线算 σ，是**公式**不是拟合参数：风险预算等权，波动大的少配。
 * ⚠ 上限必须用**水填充**实现：曾经的做法是"截断到 20% 再整体归一化" ——
 *   归一化会把被截断的值重新推过上限（实测出现 20.8%）。正确做法是把超限的钉在上限，
 *   超额部分只在**未钉死**的人里按原比例再分，迭代到收敛。
 * n 很少时 n×cap < 1 无解，此时把有效上限抬到 1/n，保证"合计 = 100% 且单人 ≤ 上限"两条同时成立。 */
function suggestWeights(rows, ctx, dayIdx, raw) {
  const n = rows.length || 1;
  /* ★ 阶段 A：可选**原始风险预算**入参（波动率目标 / 风险平价那两个臂走它）。
   * 归一化与"水填充"上限**仍然只有下面这一份实现**；不传 `raw` 时行为与旧版逐字相同
   * （生产路径 `picks_engine.js` 走的就是这一支）⇒ 既有建议仓位不会漂。 */
  const inv = (typeof raw === "function") ? raw(rows, ctx, dayIdx) : rows.map(m => {
    const bb = Signals.barsAt(ctx.bars, m.code, dayIdx);
    if (!bb || bb.c.length < 21) return null;
    const c = bb.c.slice(-21), rets = [];
    for (let k = 1; k < c.length; k++) if (c[k - 1] > 0) rets.push(c[k] / c[k - 1] - 1);
    if (rets.length < 10) return null;
    const mu = rets.reduce((a, x) => a + x, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, x) => a + (x - mu) * (x - mu), 0) / rets.length);
    return sd > 1e-6 ? 1 / sd : null;
  });
  const sum = inv.reduce((a, x) => a + (x || 0), 0);
  let w = inv.map(x => (sum > 0 && x != null) ? x / sum : 1 / n);
  const cap = Math.max(CFG.WEIGHT_CAP, 1 / n);
  for (let it = 0; it < 30; it++) {
    let over = 0, freeSum = 0;
    w.forEach(x => { if (x > cap + 1e-9) over += x - cap; else freeSum += x; });
    if (over <= 1e-9) break;
    if (freeSum <= 1e-9) break;
    w = w.map(x => x > cap - 1e-9 ? cap : x + over * (x / freeSum));
  }
  const pct = w.map(x => Math.round(x * 1000) / 10);
  /* 用**整数基点**分配，保证"合计正好 100.0% 且单人不超过上限"两条同时成立：
   * 先向下取整，余下的基点只加给当前最小的一项（最小项必然低于上限，除非全部贴顶），
   * 避免把已经被钉在上限的那一项再推上去。上限按 0.1% 精度上取整。 */
  const bp = w.map(x => Math.floor(x * 1000));
  const capBp = Math.ceil(cap * 1000);
  let rem = 1000 - bp.reduce((a, x) => a + x, 0);
  let guard = 0;
  while (rem > 0 && guard++ < 2000) {
    const kMin = bp.indexOf(Math.min.apply(null, bp));
    if (bp[kMin] >= capBp) break;
    bp[kMin] += 1; rem--;
  }
  while (rem < 0 && guard++ < 4000) {
    const kMax = bp.indexOf(Math.max.apply(null, bp));
    if (bp[kMax] <= 0) break;
    bp[kMax] -= 1; rem++;
  }
  return bp.map(x => Math.round(x) / 10);
}
/* 状态 → 规则的路由（**唯一一处定义**：scoreAt 的 auto 与 shortPlan 的建议都读它） */
function autoRoute(state) { return state === "放量" ? "v2" : (state ? "s1" : "v2"); }

module.exports = { init, indexPrimaryFor, flowInSet, limitOf, midAdmission, segFor, chainFamilyOf, suggestWeights, autoRoute };
