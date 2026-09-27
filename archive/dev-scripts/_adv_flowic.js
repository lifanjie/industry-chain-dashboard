const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* 一次性 PoC：把**资金流长历史**放上项目自己的四关判据（稳 / 显 / 向 / 本）。
 *
 * 为什么值得做：项目台账把"毛超额无法转正"归因于"缺新的信息源"，而候选因子池
 * （EXTRA_FACTORS）里 **11 个全是 OHLCV 因子 + 1 个股性** —— 资金流一族从未进入 IC 矩阵，
 * 理由一直是"没有历史、不可回放"。本脚本用刚抓到的 flows_long.js 把这条理由拿掉，
 * 然后**按与 factorIC 完全相同的口径**（逐日截面 rank-IC、前后半段、日级 t、独立窗口 = n/h）
 * 量一遍，看它到底是"新信息源"还是"又一批噪声"。
 *
 * 只读，不改任何核心文件。
 */
"use strict";
const Picks = require("../../src/core/picks_core.js");
const BT = require("../../src/core/backtest_core.js");
const { FLOWS_LONG } = require("../../data/flows_long.js");
const statsOf = BT.statsOf;

const HORIZONS = [1, 3, 5, 20];

/* ---- 与 picks_core 同款：含并列的平均秩 + Spearman ---- */
function avgRanks(vals) {
  const n = vals.length, idx = vals.map((v, i) => ({ i: i, v: v })).sort((a, b) => a.v - b.v);
  const r = new Array(n);
  let k = 0;
  while (k < n) {
    let j = k;
    while (j + 1 < n && idx[j + 1].v === idx[k].v) j++;
    const avg = (k + j) / 2 + 1;
    for (let t = k; t <= j; t++) r[idx[t].i] = avg;
    k = j + 1;
  }
  return r;
}
function rankIC(pairs) {
  const n = pairs.length;
  if (n < 8) return null;
  if (new Set(pairs.map(p => p[0])).size < 2) return null;
  const xr = avgRanks(pairs.map(p => p[0])), yr = avgRanks(pairs.map(p => p[1]));
  const m = (n + 1) / 2;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xr[i] - m, dy = yr[i] - m; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}
const key = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);
const r4 = (v, d) => (v == null || !isFinite(v)) ? null : Math.round(v * Math.pow(10, d)) / Math.pow(10, d);

/* ---- 因子定义：全部只用「资金流序列」本身，方向假设 = 净流入越多越好（+1） ----
 * 归一化统一用**该股过去 20 日的平均 |净额|**：跨股票可比，且不引入任何未来信息。 */
const FLOW_FACTORS = [
  { key: "f1z", label: "当日主力净额 / 20日均|净额|" },
  { key: "f5z", label: "5日主力净额合计 / 20日均|净额|" },
  { key: "fpos5", label: "5日内净流入天数（0–5）" },
  { key: "f20z", label: "20日主力净额合计 / 20日均|净额|" },
  { key: "s5z", label: "5日超大单(r0)净额合计 / 20日均|净额|" }
];

function buildFlowIndex() {
  const idx = {};
  Object.keys(FLOWS_LONG).forEach(code => {
    const rows = FLOWS_LONG[code];
    const dts = [], main = [], sup = [];
    rows.forEach(r => { dts.push(key(r[0])); main.push(r[1]); sup.push(r[2]); });
    idx[code] = { dts: dts, main: main, sup: sup, pos: {} };
    dts.forEach((d, i) => { idx[code].pos[d] = i; });
  });
  return idx;
}

/* 给定 (code, 日期) → 各因子值；数据不足一律**缺席（null）**，不给 0 */
function flowFactorsAt(F, code, ymd) {
  const s = F[code];
  if (!s) return null;
  const i = s.pos[key(ymd)];
  if (i == null || i < 20) return null;
  const m = s.main, sp = s.sup;
  let absSum = 0, n = 0;
  for (let k = i - 20; k < i; k++) { const v = m[k]; if (v != null) { absSum += Math.abs(v); n++; } }
  if (n < 15 || absSum <= 0) return null;
  const base = absSum / n;
  const out = {};
  if (m[i] != null) out.f1z = m[i] / base;
  let s5 = 0, ok5 = 0, cnt = 0, s20 = 0, ok20 = 0, ss5 = 0, okS = 0;
  for (let k = i - 4; k <= i; k++) {
    if (k < 0) continue;
    if (m[k] != null) { s5 += m[k]; ok5++; if (m[k] > 0) cnt++; }
    if (sp[k] != null) { ss5 += sp[k]; okS++; }
  }
  if (ok5 === 5) { out.f5z = s5 / base; out.fpos5 = cnt; }
  if (okS === 5) out.s5z = ss5 / base;
  for (let k = i - 19; k <= i; k++) { if (k >= 0 && m[k] != null) { s20 += m[k]; ok20++; } }
  if (ok20 >= 15) out.f20z = s20 / base;
  return out;
}

(async () => {
  const ctx = Picks.buildCtx(DATA, {});
  if (ctx.error) { console.error("[poc] " + ctx.error); process.exit(1); }
  const built = Picks.panelDays(ctx, { horizons: HORIZONS });
  if (built.error) { console.error("[poc] " + built.error); process.exit(1); }
  const days = built.days;
  const F = buildFlowIndex();

  /* 抽样检查日期对齐（这是最容易静默出错的地方：对不齐会得到"没信号"的假结论） */
  const d0 = days[0], ymd0 = ctx.ymdOf(d0.i);
  const c0 = d0.rows[0].code;
  const sampleHit = !!(F[c0] && F[c0].pos[key(ymd0)] != null);
  console.log("===== 资金流因子 · 四关判据（与 factorIC 同口径）=====");
  console.log("面板 " + days.length + " 个交易日 × 池 " + ctx.stocks.length +
    " 只 · 资金流覆盖 " + Object.keys(FLOWS_LONG).length + " 只");
  console.log("日期对齐自检：dayIdx=" + d0.i + " → ymd=" + ymd0 + "，样例 " + c0 +
    " 在该日" + (sampleHit ? "**有**" : "★无★") + "资金流记录");
  if (!sampleHit) { console.error("[poc] 日期对不齐 → 终止（继续跑会得出「没信号」的假结论）"); process.exit(1); }

  const res = {};
  FLOW_FACTORS.forEach(f => { res[f.key] = {}; });

  HORIZONS.forEach(h => {
    const perDayByF = {}; FLOW_FACTORS.forEach(f => { perDayByF[f.key] = { ic: [], q: [] }; });
    days.forEach(d => {
      const ymd = ctx.ymdOf(d.i);
      const cols = {}; FLOW_FACTORS.forEach(f => { cols[f.key] = []; });
      d.rows.forEach(r => {
        const fv = flowFactorsAt(F, r.code, ymd);
        if (!fv) return;
        const y = r["f" + h];
        if (y == null || !isFinite(y)) return;
        FLOW_FACTORS.forEach(f => { if (fv[f.key] != null && isFinite(fv[f.key])) cols[f.key].push([fv[f.key], y]); });
      });
      FLOW_FACTORS.forEach(f => {
        const pairs = cols[f.key];
        const ic = rankIC(pairs);
        if (ic != null) perDayByF[f.key].ic.push({ i: d.i, ic: ic });
        if (pairs.length >= 30) {
          const s = pairs.slice().sort((a, b) => a[0] - b[0]);
          const k = Math.max(1, Math.floor(s.length * 0.2));
          const mb = statsOf(s.slice(0, k).map(p => p[1])).mean;
          const mt = statsOf(s.slice(s.length - k).map(p => p[1])).mean;
          perDayByF[f.key].q.push(mt - mb);
        }
      });
    });
    FLOW_FACTORS.forEach(f => {
      const pd = perDayByF[f.key].ic, q = perDayByF[f.key].q;
      const st = statsOf(pd.map(x => x.ic));
      const mid = Math.floor(pd.length / 2);
      const m1 = statsOf(pd.slice(0, mid).map(x => x.ic)).mean;
      const m2 = statsOf(pd.slice(mid).map(x => x.ic)).mean;
      const sameSign = (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null;
      const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
      const qs = q.length ? statsOf(q) : null;
      const qt = (qs && qs.mean != null && qs.std > 0 && qs.n > 1) ? qs.mean / (qs.std / Math.sqrt(qs.n)) : null;
      res[f.key][h] = {
        n: st.n, ic: r4(st.mean, 4), h1: r4(m1, 4), h2: r4(m2, 4), sameSign: sameSign,
        t: r4(t, 2), indep: Math.floor(pd.length / h),
        edge: qs ? r4(qs.mean, 2) : null, edgeT: r4(qt, 2), edgeMed: qs ? r4(qs.median, 2) : null
      };
    });
  });

  const COST = Picks.CFG.roundTripCostPct;
  console.log("\n口径：IC = 逐日截面 rank-IC 平均；edge = 当日因子值前20% − 后20% 的前瞻收益（逐日算再平均，%）；");
  console.log("      独立窗口 = 天数 ÷ 期限；方向假设 = 净流入越多越好（+1）；往返成本 = " + COST + "%\n");
  FLOW_FACTORS.forEach(f => {
    console.log("── " + f.label);
    console.log("   期限   天数/独立窗口      IC      前半      后半   同号   t(日级)     edge    edge中位  edge_t  四关");
    HORIZONS.forEach(h => {
      const x = res[f.key][h];
      /* 四关：稳（两半段同号）/ 显（|t|≥2）/ 向（IC>0，与方向假设一致）/ 本（edge ≥ 往返成本） */
      const stable = x.sameSign === true;
      const signif = x.t != null && Math.abs(x.t) >= 2;
      const dirOk = x.ic != null && x.ic > 0;
      const enough = x.edge != null && x.edge >= COST;
      const pass = stable && signif && dirOk && enough;
      const miss = [];
      if (!stable) miss.push("稳");
      if (!signif) miss.push("显");
      if (!dirOk) miss.push("向");
      if (!enough) miss.push("本");
      console.log("   " + String(h + "日").padStart(5) + String(x.n).padStart(9) + "/" + String(x.indep).padStart(3) +
        String(x.ic == null ? "—" : x.ic.toFixed(4)).padStart(10) +
        String(x.h1 == null ? "—" : x.h1.toFixed(3)).padStart(9) +
        String(x.h2 == null ? "—" : x.h2.toFixed(3)).padStart(9) +
        String(stable ? "同号" : "反号").padStart(6) +
        String(x.t == null ? "—" : x.t.toFixed(2)).padStart(8) +
        String(x.edge == null ? "—" : x.edge.toFixed(2) + "%").padStart(9) +
        String(x.edgeMed == null ? "—" : x.edgeMed.toFixed(2) + "%").padStart(10) +
        String(x.edgeT == null ? "—" : x.edgeT.toFixed(2)).padStart(8) +
        (pass ? "  ★全过" : "  缺" + miss.join("")));
    });
    console.log("");
  });

  /* 等权合成（先把各因子逐日转秩再平均），看"整族"是否比单因子强 */
  console.log("── 等权合成（逐日截面：各因子先转秩、再平均）");
  console.log("   期限   天数/独立窗口      IC      前半      后半   同号   t(日级)     edge    edge_t  四关");
  HORIZONS.forEach(h => {
    const pd = [], qs = [];
    days.forEach(d => {
      const ymd = ctx.ymdOf(d.i);
      const cols = { vals: {}, ys: {} };
      const codes = [];
      d.rows.forEach(r => {
        const fv = flowFactorsAt(F, r.code, ymd);
        const y = r["f" + h];
        if (!fv || y == null || !isFinite(y)) return;
        const ks = FLOW_FACTORS.map(f => f.key).filter(k => fv[k] != null && isFinite(fv[k]));
        if (ks.length < 3) return;
        cols.vals[r.code] = { fv: fv, ks: ks }; cols.ys[r.code] = y; codes.push(r.code);
      });
      if (codes.length < 30) return;
      const ranks = {};
      FLOW_FACTORS.forEach(f => {
        const sub = codes.filter(c => cols.vals[c].ks.indexOf(f.key) >= 0);
        if (sub.length < 30) return;
        const rr = avgRanks(sub.map(c => cols.vals[c].fv[f.key]));
        sub.forEach((c, i) => { (ranks[c] = ranks[c] || []).push(rr[i]); });
      });
      const pairs = codes.filter(c => ranks[c] && ranks[c].length >= 3)
        .map(c => [ranks[c].reduce((a, x) => a + x, 0) / ranks[c].length, cols.ys[c]]);
      const ic = rankIC(pairs);
      if (ic != null) pd.push(ic);
      if (pairs.length >= 30) {
        const s = pairs.slice().sort((a, b) => a[0] - b[0]);
        const k = Math.max(1, Math.floor(s.length * 0.2));
        qs.push(statsOf(s.slice(s.length - k).map(p => p[1])).mean - statsOf(s.slice(0, k).map(p => p[1])).mean);
      }
    });
    const st = statsOf(pd), mid = Math.floor(pd.length / 2);
    const m1 = statsOf(pd.slice(0, mid)).mean, m2 = statsOf(pd.slice(mid)).mean;
    const sameSign = (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null;
    const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    const qst = statsOf(qs);
    const qt = (qst.mean != null && qst.std > 0 && qst.n > 1) ? qst.mean / (qst.std / Math.sqrt(qst.n)) : null;
    const stable = sameSign === true, signif = t != null && Math.abs(t) >= 2;
    const dirOk = st.mean != null && st.mean > 0, enough = qst.mean != null && qst.mean >= COST;
    const miss = [];
    if (!stable) miss.push("稳"); if (!signif) miss.push("显");
    if (!dirOk) miss.push("向"); if (!enough) miss.push("本");
    console.log("   " + String(h + "日").padStart(5) + String(st.n).padStart(9) + "/" + String(Math.floor(pd.length / h)).padStart(3) +
      String(st.mean == null ? "—" : st.mean.toFixed(4)).padStart(10) +
      String(m1 == null ? "—" : m1.toFixed(3)).padStart(9) + String(m2 == null ? "—" : m2.toFixed(3)).padStart(9) +
      String(stable ? "同号" : "反号").padStart(6) + String(t == null ? "—" : t.toFixed(2)).padStart(8) +
      String(qst.mean == null ? "—" : qst.mean.toFixed(2) + "%").padStart(9) +
      String(qt == null ? "—" : qt.toFixed(2)).padStart(8) +
      (stable && signif && dirOk && enough ? "  ★全过" : "  缺" + miss.join("")));
  });
  console.log("\n⚠ 读法提醒：IC 为正不等于选出的票能赚（见 roadmap 二十八·C①）；");
  console.log("   本表 edge 是**分组的**价差，还没到组合层（top10），要转正仍需过组合层与留出检验。");
})();
