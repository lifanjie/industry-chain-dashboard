/* 一次性诊断（2026-10-10）：复现 test_picks §11 与 §11i5 两条红项的数字，只读不改。
 * 判据路径 = 逐字照抄 test_picks.js 的两段（不重写口径），把中间数字印出来。 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));

const ctx = PC.buildCtx(DATA, {});
console.log("ctx.n =", ctx.n, "meta.last =", ctx.meta.last, "dayIdxOfDate(20261009) =", ctx.dayIdxOfDate ? ctx.dayIdxOfDate("20261009") : "n/a");

/* ---- §11 断言复现（同窗口 verify vs panelReport）---- */
const SP0 = PC.panelReport(ctx, {});
const H = SP0.panel.mainHorizon;
const maxH = Math.max.apply(null, SP0.panel.horizons);
{
  const log = PC.loadLog(DATA);
  const okDay = d => (!d.rule || d.rule === PC.CFG.rule) &&
    (typeof ctx.dayIdxOfDate !== "function" ||
      (ctx.dayIdxOfDate(d.date) != null && ctx.dayIdxOfDate(d.date) === d.dayIdx));
  const idx = (log.days || []).filter(d => d.bf && d.dayIdx != null && okDay(d)).map(d => d.dayIdx).sort((a, b) => a - b);
  console.log("\n[§11] 可对账回放日 bf&okDay:", idx.length, "范围", idx[0], "..", idx[idx.length - 1]);
  const lo = Math.max(PC.CFG.POS_WIN - 1, idx[0]);
  const hi = Math.min(ctx.n - 1 - maxH, idx[idx.length - 1]);
  console.log("[§11] 窗口 lo/hi =", lo, hi);
  const sub = log.days.filter(d => d.bf && d.dayIdx != null && d.dayIdx >= lo && d.dayIdx <= hi && okDay(d));
  console.log("[§11] sub 天数 =", sub.length, "缺格（有 idx 无记录）=", (() => { const s = new Set(sub.map(d => d.dayIdx)); const miss = []; for (let i = lo; i <= hi; i++) if (idx.includes(i) && !s.has(i)) miss.push(i); return miss.join(",") || "无"; })());
  const v = PC.verify(sub, ctx, { horizons: [H] });
  const sp = PC.panelReport(ctx, { start: lo, end: hi, horizons: [H], defs: [{ key: "top10", top: 10 }] });
  if (sp.error) { console.log("[§11] panelReport error:", sp.error); } else {
    const G = sp.defs.top10.groups;
    const b2 = v.buckets["2"][H], g2 = G.hold2[H];
    console.log("[§11] 桶2：verify n/mean =", b2.n, b2.mean, "· panel n/mean =", g2.n, g2.mean, "· 差 =", (g2.n - b2.n), (g2.mean - b2.mean).toFixed(3));
    const n3 = v.buckets["3"][H], n4 = v.buckets["4+"][H], g3 = G.hold3[H];
    console.log("[§11] 桶3+：verify n =", n3.n, "+", n4.n, "mean", n3.mean, "/", n4.mean, "· panel n/mean =", g3.n, g3.mean);
  }
  /* 逐日对账：日志分桶名单 vs 面板分桶名单，找第一处分歧日（只数总数，形状缺时跳过） */
  if (!sp.error && sub.length) {
    const dayOf = i => sub.find(d => d.dayIdx === i);
    let firstBad = null;
    for (let i = Math.max(lo, hi - 40); i <= hi; i++) {
      const d = dayOf(i);
      if (!d) continue;
      try {
        const vOne = PC.verify([d], ctx, { horizons: [H] });
        const pOne = PC.panelReport(ctx, { start: i, end: i, horizons: [H], defs: [{ key: "top10", top: 10 }] });
        if (!pOne || pOne.error || !pOne.defs || !pOne.defs.top10 || !pOne.defs.top10.groups) continue;
        const a = vOne.buckets, b = pOne.defs.top10.groups;
        const gN = k => (a[k] && a[k][H]) ? a[k][H].n : 0;
        const pN = k => (b[k] && b[k][H]) ? b[k][H].n : 0;
        const na = gN("1") + gN("2") + gN("3") + gN("4+");
        const nb = pN("hold1") + pN("hold2") + pN("hold3");
        if (na !== nb && !firstBad) firstBad = { i, date: d.date, vTot: na, pTot: nb };
      } catch (e) { /* 单日样本太短导致形状缺失：跳过 */ }
    }
    console.log("[§11] 首个逐日分歧 =", firstBad ? JSON.stringify(firstBad) : "无（逐日都对上，问题在聚合窗口）");
  }
}

/* ---- §11i5 断言复现（walkforward 训练段 vs 存储 shortPlan.auto）---- */
{
  const wf = PC.walkforward(ctx, {});
  const P6 = require(path.join(DATA, "picks_data.js")).PICKS;
  const spAuto = P6.shortPlan.rows.filter(r => r.key === "auto")[0];
  console.log("\n[11i5] wf.train:", JSON.stringify({ mean: wf.train && wf.train.mean, days: wf.train && wf.train.days }));
  console.log("[11i5] wf.fresh days =", wf.fresh && wf.fresh.days, " passed =", wf.passed, " reason =", (wf.reason || "").slice(0, 60));
  console.log("[11i5] 存储 spAuto.full.exc =", spAuto && spAuto.full.exc, " n =", spAuto && spAuto.full.n);
  /* 现算 shortPlan 与存储对照 */
  const live = PC.shortPlan(ctx, {});
  const la = (live.rows || []).filter(r => r.key === "auto")[0];
  console.log("[11i5] 现算 shortPlan.auto.full.exc =", la && la.full.exc, " n =", la && la.full.n, "（picks_data 生成于 " + P6.meta.gen + "）");
}
