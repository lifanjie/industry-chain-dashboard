#!/usr/bin/env node
/* =============================================================================
 * _lu_year_ic.js — 量「近一年涨停次数」的 IC（**一次性研发脚本**，不进部署包、不被任何生产路径 require）
 *
 * 为什么先量再接：本项目对"改排序"的纪律是**先有读数再改规则**（没有数字的结论不许写）。
 *   本脚本在**接线之前**就能给数 —— 因子值由 `src/core/lu_year.js` 现算，不必先把它写进
 *   `EXTRA_FACTORS`（那样会连带改 2 个测试的内置因子计数）。
 *
 * 口径与 `picks_factors.factorIC` **逐条对齐**（否则两处数字不可比）：
 *   · rank-IC（Spearman，并列取平均秩），**逐日算完再平均**（不池化）
 *   · h1/h2 = 前后半段各自的日 IC 均值（只有两半同号才允许进策略）
 *   · t = 日 IC 均值 / (日 IC 标准差 / √天数)；tIndep = 每 h 日取一个的**非重叠** t
 *   · qTop/qBottom = 按当日因子值取前后 20% 的前瞻收益均值；spread = qTop − qBottom
 *
 * 判据：`node --max-old-space-size=8192 archive/dev-scripts/_lu_year_ic.js`
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const Lu = require(path.join(ROOT, "src", "core", "lu_year.js"));
const Stats = require(path.join(ROOT, "src", "core", "picks_stats.js"));
const BT = require(path.join(ROOT, "src", "core", "backtest_stats.js"));
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const statsOf = BT.statsOf, rankIC = Stats.rankIC, round = Stats.round, round1 = Stats.round1;

const HS = [1, 3, 5, 10, 20];
const t0 = Date.now();
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("ctx 不可用：" + ctx.error); process.exit(1); }
console.log("面板装载中：" + ctx.n + " 根日线 × " + ctx.stocks.length + " 只（源 " + ctx.barsSource + "）");
const built = PC.panelDays(ctx, { horizons: HS });
if (built.error) { console.error(built.error); process.exit(1); }
const days = built.days;
console.log("面板 " + days.length + " 天（dayIdx " + built.start + "→" + built.end + "）· 装载耗时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s\n");

/* ── 逐日逐股取因子值（**同一个实现**：lu_year.count）────────────────────────── */
let rowsAll = 0, rowsOk = 0, dayOk = 0;
const dist = [];
const perDay = [];       /* [{i, rows:[{code, x, f1..f20, score}]}] */
days.forEach(d => {
  const rs = [];
  d.rows.forEach(r => {
    rowsAll++;
    const c = Lu.count(ctx.bars, r.code, d.i);
    if (!c) return;
    rowsOk++; dist.push(c.n);
    rs.push({ code: r.code, x: c.n, score: r.score, f: r });
  });
  if (rs.length) dayOk++;
  perDay.push({ i: d.i, rows: rs });
});
console.log("覆盖率：因子可算 " + (rowsOk / rowsAll * 100).toFixed(1) + "% 行（" + rowsOk + "/" + rowsAll + "）· 可用交易日 " + dayOk + "/" + days.length +
  "（窗口 244 日 ⇒ 只有 dayIdx ≥ 244 的日子算得出）");
dist.sort((a, b) => a - b);
const q = p => dist.length ? dist[Math.min(dist.length - 1, Math.floor(dist.length * p))] : null;
const mean = dist.reduce((a, x) => a + x, 0) / (dist.length || 1);
console.log("池内分布（次数）：均值 " + mean.toFixed(2) + " · 中位 " + q(0.5) + " · p75 " + q(0.75) + " · p90 " + q(0.9) + " · p99 " + q(0.99) + " · 最大 " + dist[dist.length - 1] + " · =0 占 " + (dist.filter(x => x === 0).length / dist.length * 100).toFixed(1) + "%");

/* ── IC 表（与 factorIC 同口径；sign=+1 ⇒ edge = spread）───────────────────── */
const line = "  " + "期限".padEnd(6) + "天数".padStart(6) + "IC".padStart(10) + "t".padStart(8) +
  "非重叠t".padStart(9) + "前半".padStart(10) + "后半".padStart(10) + "同号".padStart(6) +
  "qTop".padStart(9) + "qBot".padStart(9) + "价差".padStart(9);
console.log("\n" + line);
HS.forEach(h => {
  const perIc = [], byIdx = [], qT = [], qB = [], perDayIc = [];
  perDay.forEach(d => {
    const pairs = [];
    d.rows.forEach(r => { const y = r.f["f" + h]; if (r.x != null && y != null && isFinite(y)) pairs.push([r.x, y]); });
    let ic = null;
    if (pairs.length) ic = rankIC(pairs);
    byIdx.push({ ic: ic });
    if (ic != null) { perIc.push(ic); perDayIc.push(ic); }
    if (pairs.length >= 10) {
      const s = pairs.slice().sort((a, b) => a[0] - b[0]);
      const k = Math.max(1, Math.floor(s.length * 0.2));
      qB.push(statsOf(s.slice(0, k).map(p => p[1])).mean);
      qT.push(statsOf(s.slice(s.length - k).map(p => p[1])).mean);
    }
  });
  const st = statsOf(perIc), mid = Math.floor(perDayIc.length / 2);
  const m1 = statsOf(perDayIc.slice(0, mid)).mean, m2 = statsOf(perDayIc.slice(mid)).mean;
  const sameSign = (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null;
  const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
  const nIc = [];
  for (let k = 0; k < byIdx.length; k += h) if (byIdx[k] && byIdx[k].ic != null) nIc.push(byIdx[k].ic);
  const sto = statsOf(nIc);
  const tI = (sto.mean != null && sto.std > 0 && sto.n > 1) ? sto.mean / (sto.std / Math.sqrt(sto.n)) : null;
  const qm = statsOf(qT).mean, qb = statsOf(qB).mean;
  console.log("  " + ("h" + h).padEnd(6) + String(st.n).padStart(6) + String(round(st.mean, 4)).padStart(10) +
    String(round(t, 2)).padStart(8) + String(round(tI, 2)).padStart(9) + String(round(m1, 4)).padStart(10) +
    String(round(m2, 4)).padStart(10) + String(sameSign === null ? "—" : (sameSign ? "是" : "否")).padStart(6) +
    String(round1(qm)).padStart(9) + String(round1(qb)).padStart(9) + String(round1(qm != null && qb != null ? qm - qb : null)).padStart(9));
});

/* ── 最近一年（最后 240 个可用交易日）：全样本会不会掩盖"最近失效" ───────────── */
const recent = perDay.filter(d => d.rows.length).slice(-240);
console.log("\n最近 " + recent.length + " 个可用交易日（只报 1/3/5 日）：");
[1, 3, 5].forEach(h => {
  const perIc = [];
  recent.forEach(d => {
    const pairs = [];
    d.rows.forEach(r => { const y = r.f["f" + h]; if (y != null && isFinite(y)) pairs.push([r.x, y]); });
    const ic = pairs.length ? rankIC(pairs) : null;
    if (ic != null) perIc.push(ic);
  });
  const st = statsOf(perIc);
  const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
  console.log("  h" + h + "：IC " + round(st.mean, 4) + " · t " + round(t, 2) + " · 天数 " + st.n);
});

/* ── 与现行分数/其它因子的重叠：它是不是"把已有因子换个名字" ──────────────────── */
console.log("\n与现行排序的重叠（逐日截面秩相关，再平均）：");
const corrWith = k => {
  const cs = [];
  perDay.forEach(d => {
    const pairs = [];
    d.rows.forEach(r => { const y = r.f[k]; if (y != null && isFinite(y)) pairs.push([r.x, y]); });
    const z = pairs.length >= 12 ? rankIC(pairs) : null;
    if (z != null) cs.push(z);
  });
  return round(statsOf(cs).mean, 3);
};
["score", "f_pos", "f_trend", "f_vol", "f_chain", "fx_char30"].forEach(k => console.log("  vs " + k.padEnd(12) + " " + corrWith(k)));

/* ── 用户诉求的**极限形态**：直接把「涨停次数多」当主排序键，代价是多少 ──────────
 * top10 的池内超额（面板自带 e<h>，逐日再平均）。对照是**现行排序**（不看涨停次数）。 */
const HS3 = HS.filter(h => h <= 5);
const rm = (rows, keyOf) => {
  const rs = rows.map(r => ({ e: r, s: keyOf(r) }));     /* e = 包装对象本身（x/score/f 都在它上面） */
  rs.sort((a, b) => (b.s - a.s) || (a.e.code < b.e.code ? -1 : 1));
  return rs.slice(0, 10);
};
const study = (name, keyOf) => {
  const out = {}; HS3.forEach(h => out[h] = []);
  let share = [], overlap = [];
  perDay.forEach(d => {
    if (!d.rows.length) return;
    const top = rm(d.rows, keyOf);
    if (!top.length) return;
    share.push(top.filter(t => t.e.x >= 5).length / top.length);
    const base = rm(d.rows, r => r.score).map(t => t.e.code);
    overlap.push(top.filter(t => base.indexOf(t.e.code) >= 0).length / Math.max(1, top.length));
    HS3.forEach(h => { const v = top.map(t => t.e.f["e" + h]).filter(x => x != null && isFinite(x)); if (v.length >= 3) out[h].push(statsOf(v).mean); });
  });
  console.log("  " + name.padEnd(34) + HS3.map(h => String(round1(statsOf(out[h]).mean)).padStart(9)).join("") +
    ("  " + (statsOf(share).mean * 100).toFixed(1) + "%").padStart(9) + ("  " + (statsOf(overlap).mean * 100).toFixed(1) + "%").padStart(9));
};
console.log("\n① 排序口径 → top10 池内超额（e1 / e3 / e5，逐日再平均）：");
console.log("  " + "口径".padEnd(34) + HS3.map(h => ("h" + h).padStart(9)).join("") + "  ≥5次占".padStart(9) + "  与现行重叠".padStart(9));
study("现行排序（完全不看涨停次数）", r => r.score);
study("★ 只看涨停次数（诉求的极限形态）", r => r.x);
study("涨停次数优先、分数破并列", r => r.x * 1000 + r.score);
study("现行分数 + 6×min(1,n/10)", r => r.score + 6 * Math.min(1, r.x / Lu.CAP));
study("现行分数 + 12×min(1,n/10)", r => r.score + 12 * Math.min(1, r.x / Lu.CAP));
study("现行分数 + 20×min(1,n/10)", r => r.score + 20 * Math.min(1, r.x / Lu.CAP));

/* 现行 top10 里到底有没有"涨停活跃股"（现状读数） */
let curShare = 0, curN = 0;
perDay.forEach(d => { const t = rm(d.rows, r => r.score); if (!t.length) return; curN++; curShare += t.filter(x => x.e.x >= 5).length / t.length; });
console.log("\n② 现状：现行排序的 top10 里，「近一年涨停 ≥5 次」的占比 = " + (curShare / (curN || 1) * 100).toFixed(1) + "%（" + curN + " 天）");
console.log("\n总耗时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
