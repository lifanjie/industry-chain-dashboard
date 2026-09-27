/* 第四关复核：资金流因子是不是"把 ③量比 换个名字"？
 * 以及把 t 改成**非重叠窗口**上算（h>1 时相邻日的窗口重叠，日级 t 会被高估）。
 */
"use strict";
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
const Picks = require("../../src/core/picks_core.js");
const BT = require("../../src/core/backtest_core.js");
const { FLOWS_LONG } = require("../../data/flows_long.js");
const statsOf = BT.statsOf;
const key = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);

function avgRanks(vals) {
  const n = vals.length, idx = vals.map((v, i) => ({ i, v })).sort((a, b) => a.v - b.v);
  const r = new Array(n); let k = 0;
  while (k < n) { let j = k; while (j + 1 < n && idx[j + 1].v === idx[k].v) j++;
    const avg = (k + j) / 2 + 1; for (let t = k; t <= j; t++) r[idx[t].i] = avg; k = j + 1; }
  return r;
}
function rankIC(pairs) {
  const n = pairs.length;
  if (n < 8 || new Set(pairs.map(p => p[0])).size < 2) return null;
  const xr = avgRanks(pairs.map(p => p[0])), yr = avgRanks(pairs.map(p => p[1]));
  const m = (n + 1) / 2; let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xr[i] - m, dy = yr[i] - m; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}
function fitOLS(X, y) {
  const k = X[0].length, n = X.length;
  const XtX = Array.from({ length: k }, () => new Array(k).fill(0)), Xty = new Array(k).fill(0);
  for (let i = 0; i < n; i++) for (let a = 0; a < k; a++) { Xty[a] += X[i][a] * y[i];
    for (let b = 0; b < k; b++) XtX[a][b] += X[i][a] * X[i][b]; }
  const M = XtX.map((row, i) => row.concat([Xty[i]]));
  for (let c = 0; c < k; c++) {
    let p = c; for (let r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    const t = M[c]; M[c] = M[p]; M[p] = t;
    for (let r = 0; r < k; r++) { if (r === c) continue; const f = M[r][c] / M[c][c];
      for (let cc = c; cc <= k; cc++) M[r][cc] -= f * M[c][cc]; }
  }
  return M.map((row, i) => row[k] / row[i]);
}

(async () => {
  const ctx = Picks.buildCtx(DATA, {});
  const n = ctx.n;
  const cnt = {};
  Object.keys(FLOWS_LONG).forEach(c => FLOWS_LONG[c].forEach(r => { const d = key(r[0]); cnt[d] = (cnt[d] || 0) + 1; }));
  const cal = Object.keys(cnt).filter(d => cnt[d] >= Object.keys(FLOWS_LONG).length * 0.5).sort();
  const map = cal.slice(cal.length - n);
  const idx = {};
  Object.keys(FLOWS_LONG).forEach(c => {
    const pos = {}, main = []; FLOWS_LONG[c].forEach((r, i) => { pos[key(r[0])] = i; main.push(r[1]); });
    idx[c] = { pos, main };
  });
  function f1z(code, dstr) {
    const s = idx[code]; if (!s) return null;
    const i = s.pos[dstr]; if (i == null || i < 20) return null;
    const m = s.main; let a = 0, k = 0;
    for (let j = i - 20; j < i; j++) { if (m[j] != null) { a += Math.abs(m[j]); k++; } }
    if (k < 15 || a <= 0 || m[i] == null) return null;
    return m[i] / (a / k);
  }

  const built = Picks.panelDays(ctx, { horizons: [1, 3, 5, 10, 20] });
  const days = built.days;

  /* ---- ① 与既有因子的截面秩相关 + 正交化后的增量 IC（用次日开盘入场） ---- */
  const RIVALS = [["③量比", "f_vol"], ["总分", "score"], ["②趋势20日", "f_trend"], ["①位置", "f_pos"],
    ["股性30日", "fx_char30"], ["5日均量/20日均量", "fx_amt5_20"],
    ["前1日收益(反转)", "fx_rev1"], ["前5日收益(反转)", "fx_rev5"], ["当日振幅", "fx_amp1"]];
  console.log("===== ① 资金流 f1z 与既有因子的关系（逐日截面，再平均）=====");
  console.log("   对手因子              与f1z秩相关   正交化后IC(3日)  正交化后IC(5日)   结论");
  RIVALS.forEach(([lab, fld]) => {
    const corrs = [];
    const residIC = { 3: [], 5: [] };
    days.forEach(d => {
      const ds = map[d.i];
      [3, 5].forEach(h => {
        const tri = [];
        d.rows.forEach(r => {
          const x = f1z(r.code, ds), z = r[fld], y = r["fo" + h];
          if (x == null || z == null || y == null || !isFinite(z) || !isFinite(y)) return;
          tri.push([x, z, y]);
        });
        if (tri.length >= 30) {
          if (h === 3) { const cz = rankIC(tri.map(t => [t[1], t[0]])); if (cz != null) corrs.push(cz); }
          const bb = fitOLS(tri.map(t => [1, t[1]]), tri.map(t => t[0]));
          if (bb) { const ir = rankIC(tri.map(t => [t[0] - (bb[0] + bb[1] * t[1]), t[2]])); if (ir != null) residIC[h].push(ir); }
        }
      });
    });
    const c = statsOf(corrs).mean, r3 = statsOf(residIC[3]).mean, r5 = statsOf(residIC[5]).mean;
    const redundant = c != null && Math.abs(c) > 0.7 && r3 != null && r3 < 0.015;
    console.log("   " + lab.padEnd(20) +
      (c == null ? "—" : c.toFixed(3)).padStart(10) +
      (r3 == null ? "—" : r3.toFixed(4)).padStart(14) +
      (r5 == null ? "—" : r5.toFixed(4)).padStart(16) +
      "   " + (redundant ? "★可能重复" : "独立信息"));
  });

  /* ---- ② 组合层：非重叠窗口的 t（每 h 天取一个样本，窗口不重叠） ---- */
  console.log("\n===== ② 组合层 · **非重叠窗口**（每 h 天一个样本，窗口互不重叠）=====");
  console.log("   期限  非重叠样本   开盘exc   开盘net   日级t   非重叠t   前半   后半");
  [1, 3, 5, 10].forEach(h => {
    const perDay = [];
    days.forEach((d, di) => {
      if (di % h !== 0) return;                 /* 只取非重叠窗口 */
      const ds = map[d.i];
      const all = d.rows.map(r => r["fo" + h]).filter(v => v != null && isFinite(v));
      if (all.length < 30) return;
      const base = statsOf(all).mean;
      const arr = d.rows.map(r => ({ v: f1z(r.code, ds), o: r["fo" + h] }))
        .filter(x => x.v != null && x.o != null && isFinite(x.o));
      if (arr.length < 30) return;
      arr.sort((a, b) => b.v - a.v);
      const mo = statsOf(arr.slice(0, Picks.CFG.top).map(x => x.o)).mean;
      if (mo != null) perDay.push(mo - base);
    });
    if (perDay.length < 4) { console.log("   " + h + "日   样本不足(" + perDay.length + ")"); return; }
    const st = statsOf(perDay);
    const t = st.std > 0 ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    const mid = Math.floor(perDay.length / 2);
    const h1 = statsOf(perDay.slice(0, mid)).mean, h2 = statsOf(perDay.slice(mid)).mean;
    const P = v => v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%";
    console.log("   " + String(h + "日").padStart(4) + String(st.n).padStart(11) + P(st.mean).padStart(11) +
      P(st.mean - Picks.CFG.roundTripCostPct).padStart(10) +
      (t == null ? "—" : t.toFixed(2)).padStart(9) + P(h1).padStart(8) + P(h2).padStart(8));
  });
  console.log("\n口径：'开盘exc' = 每日按 f1z 取 top10、次日开盘入场、减当日全池均值；net = exc − 0.30%。");
  console.log("非重叠样本数 = 天数 ÷ 期限，这才是该期限真正独立的读数个数（G3 要求 ≥12）。");
})();
