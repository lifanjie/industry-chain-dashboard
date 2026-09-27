const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* 对齐修正 + 复核版 PoC。
 *
 * 上一版为什么错（必须留档）：daily_bars_long 只存 `ld`（末根日期），**没有逐日日期数组**，
 * 于是 ctx.ymdOf(i) 是"按自然日回推"的近似值。用近似日期去查资金流序列，等于把
 * **未来 ~40 个交易日**的资金流当成当日因子 → 20 日 IC 高达 0.36、edge 16.6%，
 * 那是前视偏差，不是信号。
 *
 * 本版做法：
 *   ① 用 792 只股票的资金流日期构建**真实交易日历**（某日出现于 ≥50% 股票的即交易日）；
 *   ② 用新浪返回的 `trade`（当日收盘）与本地 bars 的 c[i] **逐日比对价格**，
 *      并搜索最优 lag —— 若最优 lag=0 且价格吻合，映射才算通过；
 *   ③ 只有验证通过才继续做 IC。
 */
"use strict";
const https = require("https");
const Picks = require("../../src/core/picks_core.js");
const BT = require("../../src/core/backtest_core.js");
const { FLOWS_LONG } = require("../../data/flows_long.js");
const statsOf = BT.statsOf;
const HS = [1, 3, 5, 20];
const H = { "User-Agent": "Mozilla/5.0", Referer: "https://finance.sina.com.cn/" };

const key = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);
const r4 = (v, d) => (v == null || !isFinite(v)) ? null : Math.round(v * Math.pow(10, d)) / Math.pow(10, d);

function get(u) {
  return new Promise((res, rej) => {
    const r = https.get(u, { headers: H, timeout: 25000 }, x => {
      let b = ""; x.on("data", d => { b += d; }); x.on("end", () => res(b));
    });
    r.on("timeout", () => r.destroy(new Error("timeout")));
    r.on("error", rej);
  });
}
const daima = c => (/^6/.test(c) ? "sh" : /^[03]/.test(c) ? "sz" : "bj") + c;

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

(async () => {
  const ctx = Picks.buildCtx(DATA, {});
  if (ctx.error) { console.error("[poc] " + ctx.error); process.exit(1); }
  const n = ctx.n;
  const metaLast = key(ctx.meta.last);

  /* ---- ① 交易日历 ---- */
  const cnt = {};
  Object.keys(FLOWS_LONG).forEach(c => FLOWS_LONG[c].forEach(r => { const d = key(r[0]); cnt[d] = (cnt[d] || 0) + 1; }));
  const all = Object.keys(cnt).sort();
  const cal = all.filter(d => cnt[d] >= Object.keys(FLOWS_LONG).length * 0.5);
  console.log("[cal] 资金流出现的不同日期 " + all.length + " 个；≥50% 股票覆盖的交易日 " + cal.length + " 个");
  console.log("[cal] 首 " + cal[0] + " 末 " + cal[cal.length - 1] + "；本地 bars 末根 " + metaLast +
    "；bars 根数 n=" + n);
  /* bars 的最后 n 根 = 日历的最后 n 个交易日 */
  const map = cal.slice(cal.length - n);
  const dateOfBar = i => map[i];
  console.log("[cal] 日历切片后 " + map.length + " 个；map[n-1]=" + dateOfBar(n - 1) +
    (dateOfBar(n - 1) === metaLast ? "  ✓ 与 bars 末根一致" : "  ✗ 与 bars 末根不一致"));

  /* ---- ② 用真实收盘价验证映射（搜索最优 lag） ---- */
  const sample = Object.keys(FLOWS_LONG).filter((_, i) => i % 100 === 0).slice(0, 8);
  const tradeByCode = {};
  for (const c of sample) {
    try {
      const b = await get("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/" +
        "MoneyFlow.ssl_qsfx_zjlrqs?daima=" + daima(c));
      const j = JSON.parse(b.replace(/,\s*([}\]])/g, "$1"));
      /* ★ 比**当日涨跌幅**而不是价格：本地 bars 的 c 是复权价，与新浪原始 trade 存在
       *   累计复权因子差异（实测均价差 3%），但**涨跌幅**在除权日之外会互相抵消 ——
       *   用它做对齐校验才不会被复权因子污染。 */
      const m = {}; (j || []).forEach(x => {
        if (x && x.opendate) { const v = parseFloat(x.changeratio); if (isFinite(v)) m[key(x.opendate)] = v * 100; }
      });
      tradeByCode[c] = m;
    } catch (e) { /* 忽略 */ }
    await new Promise(r => setTimeout(r, 120));
  }
  console.log("\n[align] 涨跌幅比对（新浪 changeratio vs 本地 c[i]/c[i-1]-1），lag = dateOfBar(i) 相对真值的偏移（交易日）");
  let bestGlobal = null;
  for (const lag of [-3, -2, -1, 0, 1, 2, 3]) {
    let tot = 0, hit = 0, absErr = 0;
    Object.keys(tradeByCode).forEach(c => {
      const b = ctx.bars[c]; if (!b || !b.c) return;
      const m = tradeByCode[c];
      for (let i = n - 120; i < n; i++) {
        const d = dateOfBar(i - lag);
        const t = m[d];
        if (t == null || !(b.c[i] > 0) || !(b.c[i - 1] > 0)) continue;
        const loc = (b.c[i] / b.c[i - 1] - 1) * 100;
        tot++;
        const diff = Math.abs(t - loc);
        if (diff < 0.3) hit++;          /* 涨跌幅差 <0.3pp 视为同一天 */
        absErr += diff;
      }
    });
    const rate = tot ? hit / tot : 0;
    const ae = tot ? absErr / tot : NaN;
    console.log("   lag=" + String(lag).padStart(3) + "  样本 " + String(tot).padStart(5) +
      "  涨跌幅吻合率(<0.3pp) " + (rate * 100).toFixed(1) + "%  平均差 " + ae.toFixed(3) + "pp");
    if (tot > 200 && (!bestGlobal || rate > bestGlobal.rate)) bestGlobal = { lag, rate, tot };
  }
  console.log("[align] 最优 lag = " + (bestGlobal ? bestGlobal.lag + "（吻合率 " + (bestGlobal.rate * 100).toFixed(1) + "%）" : "无"));
  if (!bestGlobal || bestGlobal.lag !== 0 || bestGlobal.rate < 0.9) {
    console.error("\n[poc] ★ 映射未通过验证 → **终止**。用未验证的日期做 IC 只会产出前视偏差（上一版就是这样得到 IC 0.36 的）。");
    process.exit(1);
  }
  console.log("[align] ✓ 映射通过验证（lag=0 且涨跌幅吻合率 ≥90%）\n");

  /* ---- ③ 正确的因子值（严格只用 ≤ 当日 的资金流） ---- */
  const idx = {};
  Object.keys(FLOWS_LONG).forEach(c => {
    const rows = FLOWS_LONG[c]; const pos = {}, main = [], sup = [];
    rows.forEach((r, i) => { pos[key(r[0])] = i; main.push(r[1]); sup.push(r[2]); });
    idx[c] = { pos, main, sup };
  });
  const FF = ["f1z", "f5z", "fpos5", "f20z", "s5z"];
  function vals(code, dstr) {
    const s = idx[code]; if (!s) return null;
    const i = s.pos[dstr]; if (i == null || i < 20) return null;
    const m = s.main, sp = s.sup;
    let absSum = 0, nn = 0;
    for (let k = i - 20; k < i; k++) { const v = m[k]; if (v != null) { absSum += Math.abs(v); nn++; } }
    if (nn < 15 || absSum <= 0) return null;
    const base = absSum / nn, o = {};
    if (m[i] != null) o.f1z = m[i] / base;
    let s5 = 0, ok5 = 0, c5 = 0, ss5 = 0, okS = 0, s20 = 0, ok20 = 0;
    for (let k = i - 4; k <= i; k++) { if (k < 0) continue;
      if (m[k] != null) { s5 += m[k]; ok5++; if (m[k] > 0) c5++; }
      if (sp[k] != null) { ss5 += sp[k]; okS++; } }
    if (ok5 === 5) { o.f5z = s5 / base; o.fpos5 = c5; }
    if (okS === 5) o.s5z = ss5 / base;
    for (let k = i - 19; k <= i; k++) if (k >= 0 && m[k] != null) { s20 += m[k]; ok20++; }
    if (ok20 >= 15) o.f20z = s20 / base;
    return o;
  }

  const built = Picks.panelDays(ctx, { horizons: HS });
  const days = built.days;
  const res = {}; FF.forEach(f => res[f] = {});
  HS.forEach(h => {
    const acc = {}; FF.forEach(f => acc[f] = { ic: [], q: [] });
    days.forEach(d => {
      const ds = dateOfBar(d.i);
      const cols = {}; FF.forEach(f => cols[f] = []);
      d.rows.forEach(r => {
        const fv = vals(r.code, ds); if (!fv) return;
        const y = r["f" + h]; if (y == null || !isFinite(y)) return;
        FF.forEach(f => { if (fv[f] != null && isFinite(fv[f])) cols[f].push([fv[f], y]); });
      });
      FF.forEach(f => {
        const p = cols[f];
        const ic = rankIC(p); if (ic != null) acc[f].ic.push(ic);
        if (p.length >= 30) { const s = p.slice().sort((a, b) => a[0] - b[0]);
          const k = Math.max(1, Math.floor(s.length * 0.2));
          acc[f].q.push(statsOf(s.slice(s.length - k).map(x => x[1])).mean - statsOf(s.slice(0, k).map(x => x[1])).mean); }
      });
    });
    FF.forEach(f => {
      const pd = acc[f].ic, q = acc[f].q, st = statsOf(pd);
      const mid = Math.floor(pd.length / 2);
      const m1 = statsOf(pd.slice(0, mid)).mean, m2 = statsOf(pd.slice(mid)).mean;
      const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
      const qs = statsOf(q);
      const qt = (qs.mean != null && qs.std > 0 && qs.n > 1) ? qs.mean / (qs.std / Math.sqrt(qs.n)) : null;
      res[f][h] = { n: st.n, ic: r4(st.mean, 4), h1: r4(m1, 4), h2: r4(m2, 4),
        same: (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null, t: r4(t, 2),
        indep: Math.floor(pd.length / h), edge: r4(qs.mean, 2), edgeMed: r4(qs.median, 2), edgeT: r4(qt, 2) };
    });
  });

  const COST = Picks.CFG.roundTripCostPct;
  console.log("===== 资金流因子 · 四关判据（**日期已用收盘价验证**，130 日面板）=====");
  console.log("往返成本 " + COST + "% · 方向假设 = 净流入越多越好\n");
  FF.forEach(f => {
    console.log("── " + f);
    console.log("   期限  天数/独立      IC     前半     后半   t(日级)    edge  edge中位  edge_t  四关");
    HS.forEach(h => {
      const x = res[f][h];
      const stable = x.same === true, signif = x.t != null && Math.abs(x.t) >= 2;
      const dirOk = x.ic != null && x.ic > 0, enough = x.edge != null && x.edge >= COST;
      const miss = []; if (!stable) miss.push("稳"); if (!signif) miss.push("显");
      if (!dirOk) miss.push("向"); if (!enough) miss.push("本");
      console.log("   " + String(h + "日").padStart(4) + String(x.n).padStart(6) + "/" + String(x.indep).padStart(4) +
        String(x.ic == null ? "—" : x.ic.toFixed(4)).padStart(9) +
        String(x.h1 == null ? "—" : x.h1.toFixed(3)).padStart(8) +
        String(x.h2 == null ? "—" : x.h2.toFixed(3)).padStart(8) +
        String(x.t == null ? "—" : x.t.toFixed(2)).padStart(8) +
        String(x.edge == null ? "—" : x.edge.toFixed(2) + "%").padStart(9) +
        String(x.edgeMed == null ? "—" : x.edgeMed.toFixed(2) + "%").padStart(9) +
        String(x.edgeT == null ? "—" : x.edgeT.toFixed(2)).padStart(7) +
        (stable && signif && dirOk && enough ? "  ★全过" : "  缺" + miss.join("")));
    });
    console.log("");
  });
})();
