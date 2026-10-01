const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* ============================================================================
 * _heat_study.js —— 「股性升温」的 **point-in-time** 复核（一次性诊断，不进部署包）
 *
 * 为什么必须做这件事：项目里唯一"最像用户诉求"的信号是 `signals_core` 的 **股性升温**
 * （30 日股性排名进前 15%、60 日排名还没进前 40%、且非单窗口脉冲），
 * `backtest_data.js` 里它 20 日 **+7.26%（超额 +7.21%）· 胜率 80%** —— 是全项目最漂亮的读数。
 * 但那份回测用的是 **character_data.js 的当前快照**（`backtest_core.js` 开头自己写着
 * "股性升温用当前 character_data …严格说不是 point-in-time"），而股性本身是会变的
 * ⇒ 存在选择性偏差（今天活跃的票，历史那天也被记成活跃）。
 *
 * 本脚本把它做成**真正可回放**：股性 = σ×3 + 平均振幅×1.5 + 大涨(≥7%)×2 + 涨停(≥9.5%)×3
 * （与 `picks_core.charAt` 逐字同一套公式、同一窗口 30/60 日），逐日截面算 30 日与 60 日
 * 排名，再按 `signals_core.CFG.heat`（rank30 0.15 / rank60 0.40 / w ≥ 1）判定触发，
 * 最后量它的前瞻**池内超额**（次日开盘成交 + 收盘成交两种口径。
 *
 * 用法：node --max-old-space-size=4096 _heat_study.js [--code 600641]
 * ==========================================================================*/
"use strict";
const PC = require("../../src/core/picks_core.js");
const fs = require("fs");
const path = require("path");

/* ★ 输出**由脚本自己写 UTF-8**（见 _mom_study.js 同一段注释）。SEL_OUT="" 可关闭。
 * ⚠ 2026-10-01（N331）：默认落点改 `os.tmpdir()` —— 原默认的仓库根文件会被结构门禁判成"不在预期清单里"。 */
const OUT = process.env.SEL_OUT === "" ? null : (process.env.SEL_OUT || path.join(require("os").tmpdir(), "_heat_study_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const HS = [1, 3, 5, 10, 20];
const HEAT = { rank30: 0.15, rank60: 0.40, w: 1 };     // 与 signals_core.CFG.heat 同值
const CH = PC.CFG.CHAR;

function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function med(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function stdev(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const sd = stdev(a); return (a.length > 1 && sd > 0) ? mean(a) / (sd / Math.sqrt(a.length)) : null; }

const t0 = Date.now();
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[heat] " + ctx.error); process.exit(1); }
const bars = ctx.bars, stocks = ctx.stocks, cal = ctx.calendar || [], N = ctx.n;
console.log("=== 池 " + stocks.length + " 只 · 日线 " + N + " 根 · 日历 " + (ctx.calendarExact ? "精确" : "缺失") +
  " · 末日 " + String(ctx.meta.last).slice(0, 10) + " · 往返成本 " + PC.CFG.roundTripCostPct + "%");
console.log("    股性公式（与 picks_core.charAt 同源）：" + CH.formula + " · 窗口 " + CH.win + "/" + CH.win60 + " 日");
console.log("    触发（与 signals_core.CFG.heat 同源）：30 日排名 ≤ 前 " + (HEAT.rank30 * 100) + "% 且 60 日排名 > 前 " +
  (HEAT.rank60 * 100) + "% 且 30 日内大涨(≥" + CH.bigPct + "%) 天数 ≥ " + HEAT.w);

/* ── 逐股逐日的股性（point-in-time：只用 T 日及之前的 K 线）─────────────────
 * 一次算完 s30/s60/w30 存成扁平数组，避免每天重复算 929 只 × 60 根。 */
const codes = stocks.map(s => s.code);
const IDX = {}; codes.forEach((c, k) => { IDX[c] = k; });
const NS = codes.length;
const S30 = [], S60 = [], BIG30 = [];               // 每项：Float64Array(N)，NaN = 缺席
function charMetrics(code) {
  const b = bars[code];
  const s30 = new Float64Array(N).fill(NaN), s60 = new Float64Array(N).fill(NaN), big30 = new Float64Array(N).fill(NaN);
  if (!b || !Array.isArray(b.c) || !Array.isArray(b.h) || !Array.isArray(b.l)) return { s30: s30, s60: s60, big30: big30 };
  const c = b.c, h = b.h, l = b.l;
  const chg = new Float64Array(N).fill(NaN), amp = new Float64Array(N).fill(NaN), big = new Float64Array(N).fill(0);
  for (let k = 1; k < N; k++) {
    const p0 = c[k - 1], p1 = c[k];
    if (!(p0 > 0) || !(p1 > 0)) continue;
    chg[k] = (p1 / p0 - 1) * 100;
    if (h[k] > 0 && l[k] > 0) amp[k] = (h[k] - l[k]) / p0 * 100;
    big[k] = Math.abs(chg[k]) >= CH.bigPct ? 1 : 0;
  }
  const win = w => {
    for (let i = w; i < N; i++) {
      let ok = true, sc = 0, sa = 0, sg = 0, bl = 0, lu = 0;
      for (let k = i - w + 1; k <= i; k++) {
        if (!isFinite(chg[k]) || !isFinite(amp[k])) { ok = false; break; }
        sg += chg[k]; sa += amp[k]; bl += big[k];
        if (chg[k] >= CH.limitPct) lu++;
      }
      if (!ok) continue;
      const mu = sg / w;
      let vv = 0;
      for (let k = i - w + 1; k <= i; k++) vv += (chg[k] - mu) * (chg[k] - mu);
      const sigma = Math.sqrt(vv / w);
      sc = sigma * CH.W_SIGMA + (sa / w) * CH.W_AMP + bl * CH.W_BIG + lu * CH.W_LU;
      if (w === CH.win) { s30[i] = sc; big30[i] = bl; }
      else s60[i] = sc;
    }
  };
  win(CH.win); win(CH.win60);
  return { s30: s30, s60: s60, big30: big30 };
}
console.log("=== 逐股算 point-in-time 股性（" + NS + " 只 × " + N + " 日）…");
const M30 = [], M60 = [], MB = [];
codes.forEach((c, k) => { const m = charMetrics(c); M30.push(m.s30); M60.push(m.s60); MB.push(m.big30); });

/* ── 前瞻超额（逐日截面均值做基准，与 _mom_study 同口径）─────────────────── */
const start = 61, end = N - 1 - Math.max.apply(null, HS);
const FWD = {}, FWD_O = {};                          // "h" → Float64Array(NS*N) 不好；用稀疏 Map：key = k*N+i
HS.forEach(h => { FWD[h] = new Float64Array(NS * N).fill(NaN); FWD_O[h] = new Float64Array(NS * N).fill(NaN); });
codes.forEach((code, k) => {
  const b = bars[code]; if (!b || !Array.isArray(b.c)) return;
  const c = b.c;
  for (let i = start; i <= end; i++) {
    const p = c[i]; if (!(p > 0)) continue;
    const e = PC.entryOpenAt(bars, code, i);
    HS.forEach(h => {
      if (i + h <= c.length - 1 && c[i + h] > 0) {
        FWD[h][k * N + i] = (c[i + h] / p - 1) * 100;
        if (e && e.ok && e.price > 0) FWD_O[h][k * N + i] = (c[i + h] / e.price - 1) * 100;
      }
    });
  }
});
/* 当日截面均值（基准） */
const MKT = {}, MKTO = {};
HS.forEach(h => { MKT[h] = new Float64Array(N).fill(NaN); MKTO[h] = new Float64Array(N).fill(NaN); });
HS.forEach(h => {
  for (let i = start; i <= end; i++) {
    let s = 0, s2 = 0, n = 0, n2 = 0;
    for (let k = 0; k < NS; k++) {
      const v = FWD[h][k * N + i]; if (isFinite(v)) { s += v; n++; }
      const v2 = FWD_O[h][k * N + i]; if (isFinite(v2)) { s2 += v2; n2++; }
    }
    if (n) MKT[h][i] = s / n;
    if (n2) MKTO[h][i] = s2 / n2;
  }
});

/* ── 逐日：算 30/60 排名 → 判定升温 ─────────────────────────────────────── */
const ev = [];                                        // {i, k, code, s30, s60, w}
let poolDays = 0;
for (let i = start; i <= end; i++) {
  const rows = [];
  for (let k = 0; k < NS; k++) {
    const a = M30[k][i], b = M60[k][i];
    if (!isFinite(a) || !isFinite(b)) continue;
    rows.push({ k: k, a: a, b: b, w: MB[k][i] });
  }
  if (rows.length < 50) continue;
  poolDays++;
  const total = rows.length;
  const by30 = rows.slice().sort((x, y) => y.a - x.a);
  const by60 = rows.slice().sort((x, y) => y.b - x.b);
  const r30 = {}, r60 = {};
  by30.forEach((r, j) => { r30[r.k] = j + 1; });
  by60.forEach((r, j) => { r60[r.k] = j + 1; });
  rows.forEach(r => {
    if (r30[r.k] > total * HEAT.rank30) return;
    if (r60[r.k] <= total * HEAT.rank60) return;
    if (r.w < HEAT.w) return;
    ev.push({ i: i, k: r.k, code: codes[r.k], s30: r.a, s60: r.b, w: r.w, r30: r30[r.k], r60: r60[r.k], total: total });
  });
}
console.log("=== 事件窗口 " + poolDays + " 个交易日（" + (cal.length ? cal[start] : start) + " ~ " + (cal.length ? cal[end] : end) + "）");
console.log("=== 股性升温触发 " + ev.length + " 次（" + r1(ev.length / poolDays) + " 次/天）");

/* ── 统计 ─────────────────────────────────────────────────────────────────── */
function stat(h, field) {
  const raw = [], byDay = {}, d1 = [], d2 = [];
  const MID = Math.floor(poolDays / 2) + start;
  ev.forEach(e => {
    const v = field === "o" ? (FWD_O[h][e.k * N + e.i] - MKTO[h][e.i]) : (FWD[h][e.k * N + e.i] - MKT[h][e.i]);
    if (!isFinite(v)) return;
    raw.push(v);
    (e.i < MID ? d1 : d2).push(v);
    (byDay[e.i] = byDay[e.i] || []).push(v);
  });
  const days = Object.keys(byDay).map(Number).sort((a, b) => a - b);
  const daily = days.map(d => mean(byDay[d]));
  const no = []; for (let j = 0; j < daily.length; j += h) no.push(daily[j]);
  return { n: raw.length, days: days.length, mean: r2(mean(raw)), med: r2(med(raw)),
    win: raw.length ? r1(raw.filter(x => x > 0).length / raw.length * 100) : null,
    net: r2((mean(raw) || 0) - PC.CFG.roundTripCostPct), h1: r2(mean(d1)), h2: r2(mean(d2)),
    t: r1(tstat(daily)), ti: r1(tstat(no)), nIndep: no.length };
}
/* 全池基线：同一段、同一口径下"随便买一只"的超额恒为 0（超额已减池均值）；
 * 所以对照用**原始收益**：升温组 vs 全池，看它是不是只是"高 beta"。 */
function rawStat(h, field) {
  const a = [], pool = [];
  ev.forEach(e => {
    const v = field === "o" ? FWD_O[h][e.k * N + e.i] : FWD[h][e.k * N + e.i];
    if (isFinite(v)) a.push(v);
  });
  for (let i = start; i <= end; i++) for (let k = 0; k < NS; k++) {
    const v = field === "o" ? FWD_O[h][k * N + i] : FWD[h][k * N + i];
    if (isFinite(v)) pool.push(v);
  }
  return { heatMean: r2(mean(a)), poolMean: r2(mean(pool)), n: a.length };
}
console.log("\n" + "=".repeat(100));
console.log("## 股性升温（point-in-time 复现）· 池内超额%");
console.log("  " + "期限".padEnd(7) + "事件数".padStart(8) + "日均值".padStart(9) + "净超额".padStart(9) +
  "中位".padStart(9) + "胜率%".padStart(8) + "前半".padStart(9) + "后半".padStart(9) +
  "日t".padStart(8) + "非重叠t".padStart(9) + "窗口".padStart(7) + "原始(升温/全池)".padStart(18));
HS.forEach(h => {
  const s = stat(h, "o"), r = rawStat(h, "o");
  console.log("  次日开盘 " + String(h + "日").padStart(4) + String(s.n).padStart(8) + String(s.mean).padStart(9) +
    String(s.net).padStart(9) + String(s.med).padStart(9) + String(s.win).padStart(8) + String(s.h1).padStart(9) +
    String(s.h2).padStart(9) + String(s.t).padStart(8) + String(s.ti).padStart(9) + String(s.nIndep).padStart(7) +
    ("  " + r.heatMean + "% / " + r.poolMean + "%").padStart(18));
});
HS.forEach(h => {
  const s = stat(h, "c");
  console.log("  收盘成交 " + String(h + "日").padStart(4) + String(s.n).padStart(8) + String(s.mean).padStart(9) +
    String(s.net).padStart(9) + String(s.med).padStart(9) + String(s.win).padStart(8) + String(s.h1).padStart(9) +
    String(s.h2).padStart(9) + String(s.t).padStart(8) + String(s.ti).padStart(9) + String(s.nIndep).padStart(7));
});
/* ── 量能状态分档（§九十八 的教训）──────────────────────────────────────── */
console.log("\n## 按大盘量能状态分档 · 次日开盘成交 · 池内超额%");
const acc = {};
ev.forEach(e => {
  const st = ctx.volStateAt ? ctx.volStateAt(e.i) : null; if (!st) return;
  (acc[st] = acc[st] || {});
  HS.forEach(h => {
    const v = FWD_O[h][e.k * N + e.i] - MKTO[h][e.i];
    if (!isFinite(v)) return;
    (acc[st][h] = acc[st][h] || []).push(v);
  });
});
HS.forEach(h => {
  const parts = Object.keys(acc).map(st => {
    const a = acc[st][h] || [];
    return st + " " + (a.length ? r2(mean(a)) + "%(n" + a.length + ")" : "—");
  });
  console.log("  " + String(h + "日").padStart(5) + "  " + parts.join("   "));
});

/* ── 个例 ─────────────────────────────────────────────────────────────────── */
const CODE = (function () { const i = process.argv.indexOf("--code"); return i >= 0 ? String(process.argv[i + 1]) : "600641"; })();
const k = IDX[CODE];
if (k != null) {
  console.log("\n## 个例 " + (ctx.nameOf[CODE] || CODE) + "（" + CODE + "）股性 s30 / s60 与排名（最近 12 日）");
  console.log("    " + "日期".padEnd(12) + "s30".padStart(9) + "s60".padStart(9) + "大涨日数".padStart(10) + "  升温?");
  const b = bars[CODE];
  for (let i = N - 12; i < N; i++) {
    const hit = ev.filter(e => e.i === i && e.k === k)[0];
    console.log("    " + String(cal.length ? cal[i] : i).padEnd(12) + String(r1(M30[k][i])).padStart(9) +
      String(r1(M60[k][i])).padStart(9) + String(MB[k][i]).padStart(10) + "  " + (hit ? "★ 是（r30 " + hit.r30 + "/" + hit.total + "）" : ""));
  }
} else console.log("\n(找不到 " + CODE + ")");
console.log("\n=== 用时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
