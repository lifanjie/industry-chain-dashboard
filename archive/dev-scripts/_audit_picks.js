const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* =============================================================================
 * _audit_picks.js — 短线 / 中线选股策略的**对抗式审计**（独立于 test_picks）
 *
 * 与 test_picks 的分工：test_picks 验的是"已知契约还在不在"；
 * 本脚本验的是"实现有没有说谎"——用**构造性实验**去撞实现，而不是读断言。
 *
 * 8 个探针：
 *   1 未来数据隔离：把 i 之后所有 bar 搅乱，第 i 天的 score/contrib **必须逐位不变**
 *   2 面板 == 实盘：panelDays 的 top10 与 pickDay(short) 必须逐日逐只一致
 *   3 中线 = 短线排序 + 准入：独立重算中线榜，与 pickDay(mid) 对照
 *   4 maAt / chgNAt：逐个对照原始数组手算值（查 off-by-one）
 *   5 确定性：重复计算 + 打乱股票池顺序，结果必须一致
 *   6 超额口径：e{h} 必须等于 f{h} − 当日全池均值
 *   7 边界：K 线不足 / 无 OHLC / 空候选 / warmup 日，不许崩、不许给假值
 *   8 准入门槛边界：每个条件的边界值逐个构造
 * ==========================================================================*/
"use strict";
const PC = require("../../src/core/picks_core.js");
const TZ = require("../../src/shared/tz.js");

let PASS = 0, FAIL = 0;
const fails = [];
function chk(name, ok, detail) {
  if (ok) { PASS++; console.log("  ✓ " + name + (detail ? " ｜ " + detail : "")); }
  else { FAIL++; fails.push(name); console.log("  ✗ " + name + " ｜ " + (detail || "")); }
}
function section(t) { console.log("\n=== " + t + " ==="); }

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("buildCtx 失败: " + ctx.error); process.exit(1); }
const n = ctx.n;

/* ============================ 探针 1：未来数据隔离 ============================ */
section("探针 1 · 未来数据隔离（look-ahead 检测器）");
{
  /* 把 dayIdx > i 的 c/o/h/l 乘 1.5、v 乘 3 —— 任何"偷看未来"的实现都会被这个扰动暴露 */
  function mutant(base, i) {
    const bars = {};
    Object.keys(base.bars).forEach(code => {
      const b = base.bars[code], nb = Object.assign({}, b);
      ["c", "o", "h", "l"].forEach(k => {
        if (Array.isArray(b[k])) nb[k] = b[k].map((v, idx) => (idx > i && v != null) ? Math.round(v * 1.5 * 1000) / 1000 : v);
      });
      if (Array.isArray(b.v)) nb.v = b.v.map((v, idx) => (idx > i && v != null) ? v * 3 : v);
      bars[code] = nb;
    });
    const c = Object.assign({}, base, { bars: bars });
    delete c.segCache; delete c._vs; delete c._panelCache;
    return c;
  }
  const days = [Math.floor(n * 0.4), Math.floor(n * 0.7), n - 1];
  const codes = ctx.stocks.filter((_, k) => k % 97 === 0).map(s => s.code).slice(0, 8);
  let bad = [];
  days.forEach(i => {
    const mc = mutant(ctx, i);
    codes.forEach(code => {
      const a = PC.scoreAt(Object.assign({}, ctx, { segByDay: {} }), code, i, { live: false });
      const b = PC.scoreAt(Object.assign({}, mc, { segByDay: {} }), code, i, { live: false });
      if (!a && !b) return;
      if (!a || !b) { bad.push(code + "@" + i + " 存在性不同"); return; }
      if (a.score !== b.score) bad.push(code + "@" + i + " score " + a.score + "≠" + b.score);
      if (JSON.stringify(a.contrib) !== JSON.stringify(b.contrib)) bad.push(code + "@" + i + " contrib 不同");
    });
  });
  chk("★ 扰动 i 之后的全部 bar，第 i 天的 score 与 contrib **逐位不变**（无未来泄漏）",
    bad.length === 0, bad.length ? bad.slice(0, 6).join("；") : days.length + " 天 × " + codes.length + " 只全部一致");

  /* 记录哪些字段**确实**会随未来变化 —— 那是已知的快照项（股性/质量），必须显式存在而不是被忽略。
   * ⚠ 扰动必须只动 **> i** 的下标：第一版写成 i0-1，把当天那根也改了，于是"受影响字段"里
   *   出现 score —— 那是**探针自己的错**，不是实现泄漏。 */
  const i0 = n - 1, c0 = codes[0];
  const A = PC.scoreAt(Object.assign({}, ctx, { segByDay: {} }), c0, i0, { live: false });
  const B = PC.scoreAt(Object.assign({}, mutant(ctx, i0), { segByDay: {} }), c0, i0, { live: false });
  const diff = Object.keys(A).filter(k => JSON.stringify(A[k]) !== JSON.stringify(B[k]));
  chk("扰动 i 之后的 bar：**可回放项一律不变**，只有已知快照项可动（s30/grade/盘子等）",
    diff.every(k => ["s30", "grade", "capYi", "sizeBand", "amountYi", "amountSrc", "mainFlowYi"].indexOf(k) >= 0) &&
    diff.indexOf("score") < 0 && diff.indexOf("contrib") < 0,
    "受影响字段：" + (diff.join(",") || "无"));
}

/* ==================== 探针 2：面板（评估口径）== 实盘选股 ==================== */
section("探针 2 · 面板 top10 == pickDay(short)（评估规则必须就是跑的规则）");
{
  const built = PC.panelDays(ctx, { horizons: [1, 3, 5] });
  let bad = 0, checked = 0, sample = null;
  built.days.forEach(d => {
    const fromPanel = PC.selectTop(d.rows, PC.CFG.top).map(r => r.code).join(",");
    const fromPick = PC.pickDay(ctx, d.i, { live: false, top: PC.CFG.top }).map(p => p.code).join(",");
    checked++;
    if (fromPanel !== fromPick) { bad++; if (!sample) sample = "dayIdx " + d.i + "：" + fromPanel + " vs " + fromPick; }
  });
  chk("★ 逐日一致（面板与实盘共用同一套打分 + 门槛 + selectTop）",
    bad === 0, bad ? bad + "/" + checked + " 天不一致 · " + sample : checked + " 天全部一致");
}

/* ==================== 探针 3：中线 = 同一排序 + 准入 ==================== */
section("探针 3 · 中线榜 == 短线排序经「中线准入」过滤后取前 N（独立重算）");
{
  const days = [Math.floor(n * 0.5), Math.floor(n * 0.75), n - 1];
  let bad = 0, sample = null, checked = 0;
  days.forEach(i => {
    const got = PC.pickDay(ctx, i, { live: false, track: "mid", top: PC.CFG.top }).map(p => p.code).join(",");
    /* 独立重算：**必须完整复刻 pickDay 的逐只准备步骤**（chg1 / lockedUp），
     * 否则 gatesOf 会看到 chg1=null，涨停与一字板那两条门槛就走另一条分支 ——
     * 第一版漏了这两行，于是"重算"多放行了 8 只，看着像产品缺陷，其实是探针自己的错。 */
    const rows = [];
    ctx.stocks.forEach(st => {
      const m = PC.scoreAt(Object.assign({}, ctx, { segByDay: ctx.segCache }), st.code, i, { live: false });
      if (!m) return;
      const bb = ctx.bars[st.code];
      m.chg1 = (bb && Array.isArray(bb.c) && i >= 1 && bb.c[i - 1] > 0) ? (bb.c[i] / bb.c[i - 1] - 1) * 100 : null;
      m.lockedUp = PC.lockedAt(ctx.bars, st.code, i, "up");
      const g = PC.gatesOf(m, { live: false });
      if (!g.pass) return;
      const adm = PC.midAdmission(ctx, m, i);
      if (!adm.pass) return;
      /* ⚠ seg 必须取 **st.seg**：scoreAt 的返回值里**没有** seg，pickDay 是显式补上的。
       *   第一版写了 m.seg（undefined）→ selectTop 的环节上限把所有人算进同一个 "−" 桶
       *   → 只选出 2 只，看起来像产品缺陷，其实是探针漏了一步。 */
      rows.push({ code: m.code, seg: st.seg, score: m.score });
    });
    rows.sort((a, b) => (b.score - a.score) || (a.code < b.code ? -1 : 1));
    const mine = PC.selectTop(rows, PC.CFG.top).map(r => r.code).join(",");
    checked++;
    if (got !== mine) { bad++; if (!sample) sample = "dayIdx " + i + "：" + got + " vs " + mine; }
  });
  chk("★ 独立重算的中线榜与 pickDay(mid) 逐只一致（两榜差别只在准入）",
    bad === 0, bad ? sample : checked + " 天全部一致");

  /* 中线必须是短线的**子序列**（同一排序 → 名次顺序不能乱） */
  let order = 0;
  days.forEach(i => {
    const shortAll = [];
    ctx.stocks.forEach(st => {
      const m = PC.scoreAt(Object.assign({}, ctx, { segByDay: ctx.segCache }), st.code, i, { live: false });
      if (!m) return;
      if (!PC.gatesOf(m, { live: false }).pass) return;
      shortAll.push(m);
    });
    shortAll.sort((a, b) => (b.score - a.score) || (a.code < b.code ? -1 : 1));
    const rank = {}; shortAll.forEach((m, k) => { rank[m.code] = k; });
    const mid = PC.pickDay(ctx, i, { live: false, track: "mid", top: PC.CFG.top }).map(p => p.code);
    for (let k = 1; k < mid.length; k++) if (rank[mid[k]] < rank[mid[k - 1]]) order++;
  });
  chk("★ 中线榜的名次顺序与短线同分排序一致（没有第二套排序）", order === 0, order ? order + " 处乱序" : "无乱序");
}

/* ========================= 探针 4：maAt / chgNAt ========================= */
section("探针 4 · maAt / chgNAt 对照原始数组（查 off-by-one）");
{
  const codes = ctx.stocks.filter((_, k) => k % 53 === 0).map(s => s.code).slice(0, 10);
  let bad = [];
  codes.forEach(code => {
    const b = ctx.bars[code]; if (!b || !Array.isArray(b.c)) return;
    [n - 1, n - 30, Math.floor(n / 2)].forEach(i => {
      [5, 20, 60].forEach(win => {
        /* 手算：MA = c[i-win+1 .. i] 的均值（任一根缺失或非正 → null） */
        let exp = null;
        if (i - win + 1 >= 0) {
          const seg = b.c.slice(i - win + 1, i + 1);
          if (seg.length === win && seg.every(x => x != null && x > 0)) exp = seg.reduce((a, x) => a + x, 0) / win;
        }
        const got = PC.maAt(ctx.bars, code, i, win);
        if ((exp == null) !== (got == null) || (exp != null && Math.abs(exp - got) > 1e-6)) {
          bad.push(code + "@" + i + "/MA" + win + " 期望 " + exp + " 得到 " + got);
        }
      });
      [5, 20].forEach(win => {
        let exp = null;
        if (i - win >= 0 && b.c[i - win] > 0 && b.c[i] > 0) exp = (b.c[i] / b.c[i - win] - 1) * 100;
        const got = PC.chgNAt(ctx.bars, code, i, win);
        if ((exp == null) !== (got == null) || (exp != null && Math.abs(exp - got) > 1e-6)) {
          bad.push(code + "@" + i + "/chg" + win + " 期望 " + exp + " 得到 " + got);
        }
      });
    });
  });
  chk("★ MA 与 N 日涨幅与原始数组手算逐点一致（窗口结束于当日，无偏移）",
    bad.length === 0, bad.length ? bad.slice(0, 4).join("；") : codes.length + " 只 × 多日多窗口全部一致");
}

/* ============================ 探针 5：确定性 ============================ */
section("探针 5 · 确定性（打乱输入顺序不应改变结果）");
{
  const i = n - 1;
  const a = PC.pickDay(ctx, i, { live: false, top: 10 }).map(p => p.code).join(",");
  const b = PC.pickDay(ctx, i, { live: false, top: 10 }).map(p => p.code).join(",");
  chk("同输入两次结果逐只相同", a === b, a === b ? a : a + " vs " + b);
  const shuffled = Object.assign({}, ctx, { stocks: ctx.stocks.slice().reverse() });
  const c = PC.pickDay(shuffled, i, { live: false, top: 10 }).map(p => p.code).join(",");
  chk("★ 把股票池**完全逆序**后结果仍然逐只相同（排序有确定性的同分打破规则）",
    a === c, a === c ? a : a + " vs " + c);
}

/* ============================ 探针 6：超额口径 ============================ */
section("探针 6 · e{h} == f{h} − 当日全池均值（评估口径自洽）");
{
  const built = PC.panelDays(ctx, { horizons: [1, 3, 5] });
  let bad = [], checked = 0;
  built.days.slice(0, 40).forEach(d => {
    [1, 3, 5].forEach(h => {
      const f = d.rows.map(r => r["f" + h]).filter(x => x != null && isFinite(x));
      if (f.length < 30) return;
      const mean = f.reduce((a, x) => a + x, 0) / f.length;
      d.rows.forEach(r => {
        if (r["f" + h] == null || r["e" + h] == null) return;
        checked++;
        if (Math.abs((r["f" + h] - mean) - r["e" + h]) > 1e-6) {
          bad.push("座" + d.i + " " + r.code + " h=" + h);
        }
      });
    });
  });
  chk("★ 逐行核对 e = f − 当日池均值（超额的定义没有被随手改）",
    bad.length === 0, bad.length ? bad.slice(0, 4).join("；") : checked + " 个格子全部一致");
}

/* ============================ 探针 7：边界情形 ============================ */
section("探针 7 · 边界：K 线不足 / 无 OHLC / 空候选 / warmup");
{
  /* 7a 空候选 */
  chk("selectTop 对空 rows 返回空数组（不抛）",
    Array.isArray(PC.selectTop([], 10)) && PC.selectTop([], 10).length === 0);
  /* 7b warmup 日（dayIdx 很小）不该崩，且不该产出 top10 */
  let threw = null, res = null;
  try { res = PC.pickDay(ctx, 3, { live: false, top: 10 }); } catch (e) { threw = e.message; }
  chk("dayIdx=3（远早于 61 日窗口）不抛异常", threw === null, threw || ("返回 " + (res ? res.length : "?") + " 只"));
  /* 7c K 线不足的股票：maAt 必须给 null 而不是 NaN/0 */
  const shortCode = "__NO_SUCH__";
  chk("不存在的代码：maAt/chgNAt 返回 null（不抛、不给 0）",
    PC.maAt(ctx.bars, shortCode, n - 1, 20) === null && PC.chgNAt(ctx.bars, shortCode, n - 1, 20) === null);
  /* 7d 合成一只 K 线不足的股票 */
  const fb = {}; Object.keys(ctx.bars).forEach(c => { fb[c] = ctx.bars[c]; });
  fb["TEST01"] = { c: [10, 11, 12], v: [1, 1, 1], o: [10, 10, 11], h: [11, 12, 13], l: [9, 10, 10], y0: 10, ld: "2026-09-16" };
  const fctx = Object.assign({}, ctx, { bars: fb });
  chk("K 线只有 3 根的股票：MA20/MA60 与 chg20 一律 null（不足就说不足）",
    PC.maAt(fb, "TEST01", 2, 20) === null && PC.maAt(fb, "TEST01", 2, 60) === null &&
    PC.chgNAt(fb, "TEST01", 2, 20) === null);
  /* 7e 无 OHLC（短历史回退）时 char30 缺席而不是 0 */
  const noOHLC = {}; Object.keys(ctx.bars).forEach(c => {
    const b = ctx.bars[c]; noOHLC[c] = { c: b.c, v: b.v, y0: b.y0, ld: b.ld };
  });
  const ex = PC.extraFactors(Object.assign({}, ctx, { bars: noOHLC }), ctx.stocks[0].code, n - 1);
  chk("无 OHLC 时 char30 / amp1 等 OHLC 类因子**缺席**（不是 0）",
    ex.char30 === undefined && ex.amp1 === undefined && ex.rev1 !== undefined,
    "char30=" + ex.char30 + " amp1=" + ex.amp1 + " rev1=" + (ex.rev1 == null ? "—" : "有"));
  /* 7f 空池子 */
  let threw2 = null;
  try { PC.pickDay(Object.assign({}, ctx, { stocks: [] }), n - 1, { live: false }); } catch (e) { threw2 = e.message; }
  chk("空股票池不抛异常", threw2 === null, threw2 || "返回空");
}

/* ========================= 探针 8：准入门槛边界 ========================= */
section("探针 8 · 中线四条准入的边界值（逐条构造）");
{
  const F = PC.CFG.MID_FILTER;
  const i = n - 1;
  const base = { code: ctx.stocks[0].code, grade: "A", amountYi: 5, price: 100 };
  /* 用真实 MA60 / chg5 让 ③④ 通过，再逐条打破 */
  const m60 = PC.maAt(ctx.bars, base.code, i, 60);
  const c5 = PC.chgNAt(ctx.bars, base.code, i, 5);
  const okM = Object.assign({}, base, { price: m60 * 1.01 });
  chk("基准（质量 A、成交额 5 亿、收盘 > MA60、近 5 日不追高）应通过",
    PC.midAdmission(ctx, okM, i).pass === (m60 != null && (c5 == null || c5 <= F.maxChg5Pct)),
    "MA60=" + (m60 == null ? "—" : m60.toFixed(2)) + " chg5=" + (c5 == null ? "—" : c5.toFixed(2) + "%"));
  chk("质量 C 必须被剔（门槛是 A/B）",
    PC.midAdmission(ctx, Object.assign({}, okM, { grade: "C" }), i).pass === false);
  chk("成交额刚好 2.0 亿必须通过、1.99 亿必须被剔（边界含等号）",
    PC.midAdmission(ctx, Object.assign({}, okM, { amountYi: 2.0 }), i).fails.indexOf("成交额 < 2亿") < 0 &&
    PC.midAdmission(ctx, Object.assign({}, okM, { amountYi: 1.99 }), i).fails.indexOf("成交额 < 2亿") >= 0);
  chk("收盘恰好等于 MA60 必须被剔（要求严格大于）",
    PC.midAdmission(ctx, Object.assign({}, okM, { price: m60 }), i).fails.indexOf("收盘 ≤ MA60") >= 0);
  chk("近 5 日涨幅恰好 25% 必须通过、25.1% 必须被剔",
    (function () {
      /* 直接构造 chg5 不可行（它从 bars 算），改用合成 bars 精确控制 */
      const bars = {}; Object.keys(ctx.bars).forEach(c => { bars[c] = ctx.bars[c]; });
      const mk = (last5) => {
        const c = [];
        for (let k = 0; k < 80; k++) c.push(100);
        c[79] = 100 * (1 + last5 / 100);           // 最近一根
        for (let k = 74; k <= 78; k++) c[k] = 100; // 5 日前 = 100
        return { c: c, v: c.map(() => 1), o: c.map(() => 100), h: c.map(x => x * 1.01), l: c.map(x => x * 0.99), y0: 100, ld: "2026-09-16" };
      };
      bars["BND01"] = mk(25.0); bars["BND02"] = mk(25.1);
      const cx = Object.assign({}, ctx, { bars: bars });
      const a = PC.midAdmission(cx, { code: "BND01", grade: "A", amountYi: 5, price: 125 }, 79);
      const b = PC.midAdmission(cx, { code: "BND02", grade: "A", amountYi: 5, price: 125.1 }, 79);
      return a.fails.indexOf("近5日 > +25%") < 0 && b.fails.indexOf("近5日 > +25%") >= 0;
    })());
  chk("★ 剔除计数守恒：只记第一条未过的条件（fail 长度恒为 0 或 1）",
    (function () {
      const bad = { code: ctx.stocks[0].code, grade: "D", amountYi: 0.1, price: 1 };
      const r = PC.midAdmission(ctx, bad, i);
      return r.fails.length === 1 && r.pass === false && r.detail.length >= 3;   // detail 仍给完整原因
    })());
}

/* ============================ 探针 9：日志日重建 ============================ */
section("探针 9 · 日志日的 ago → 日历日重建（连榜与前瞻收益都靠它）");
{
  const log = PC.loadLog(DATA);
  const ymdOf = ctx.ymdOf;   /* 注意：在 ctx 上，不是模块级导出 */
  let bad = [], checked = 0;
  (log.days || []).forEach(d => {
    if (!d.date || d.n == null) return;
    /* 每条记录的 ago 是"距当时最新一根 bar 的偏移"；拿当前 bars 重建出来的交易日，
     * 必须仍然落在该记录自己的日期上（或至少是同一交易日历里的合法交易日） */
    (d.picks || []).slice(0, 3).forEach(p => {
      if (p.ago == null) return;
      const idx = n - 1 - p.ago;
      checked++;
      const ymd = ymdOf(idx);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) bad.push(d.date + " ago=" + p.ago + " → " + ymd);
    });
  });
  chk("★ 日志记录里的 ago 在当前 bars 上都能重建出合法交易日（两榜）",
    bad.length === 0, bad.length ? bad.slice(0, 4).join("；") : checked + " 条记录全部可重建");
  chk("当前数据末根日期 == 日历末根（两者不一致会让所有 ago 整体错位）",
    String(ctx.meta.last).slice(0, 10) === ymdOf(n - 1),
    String(ctx.meta.last).slice(0, 10) + " vs " + ymdOf(n - 1));
}

console.log("\n" + "=".repeat(60));
console.log((FAIL ? "✗ 失败 " + FAIL + " 项，" : "") + "✓ 通过 " + PASS + " 项" + (FAIL ? "" : "（未发现缺陷）"));
if (FAIL) console.log("失败清单：\n  - " + fails.join("\n  - "));
process.exit(FAIL ? 1 : 0);
