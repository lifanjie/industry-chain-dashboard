const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* 一次性检验：**「缩量行情不选大市值」**是否在面板上成立。
 *
 * 做法（与 panelDays 同一套硬性剔除口径，不改动任何生产文件）：
 *   逐日 → 逐股 scoreAt 取当日 capYi（快照流通市值按当日价折回，股数不变假设）
 *        → 次日收盘价入场的前瞻收益 f_h = c[i+h]/c[i] − 1
 *        → 超额 e_h = f_h − 当日全截面均值（去掉当天大盘 beta）
 *        → 按当日「市值三分位」×「大盘量能状态（缩量/中性/放量）」分桶
 *   统计：逐日桶均值的均值 + 按天(块)的标准误 t；缩量日「最小市值桶 − 最大市值桶」按天配对。
 * 用法：node _cap_regime_test.js [--days 160] [--h 1,5]
 * 只读，不写文件。 */
"use strict";
const PC = require("../../src/core/picks_core.js");
const DIR = path.resolve(__dirname, "../..");
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const DAYS = gi("--days", 160);
const hArg = (function () { const i = args.indexOf("--h"); return i >= 0 && args[i + 1] ? args[i + 1] : "1,5"; })();
const H = hArg.split(",").map(s => parseInt(s, 10)).filter(x => x > 0);
/* --flatcap：市值一律用**当前快照**（不按当日价折回）。
 * 为什么要做这个对照：scoreAt 的历史 capYi = capToday ×(price_i/price_now)，
 * 于是"历史上价格低"的股票被判成小市值，而它的前瞻收益恰好包含后来的上涨 ⇒
 * 会给「小市值」制造一处**机械的正偏**。两份口径都报，结论必须两边一致才能采信。 */
const FLAT = args.indexOf("--flatcap") >= 0;

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error(ctx.error); process.exit(1); }
const n = ctx.n;
const maxH = Math.max.apply(null, H);
const lo = Math.max(20, n - 1 - DAYS - maxH);
const hi = n - 1 - maxH;
console.log("池 " + ctx.stocks.length + " 只 · 面板 dayIdx " + lo + ".." + hi + "（" + (hi - lo + 1) + " 个交易日）· 前瞻 " + H.join("/") + " 日");

const buckets = {};                       // key = state|tert -> {days:{e_h:[]}}
const states = ["缩量", "中性", "放量", "未知"];
const TERT = ["小市值1/3", "中市值1/3", "大市值1/3"];
function bk(state, t, h) { const k = state + "|" + t + "|" + h; return buckets[k] = buckets[k] || { state: state, t: t, h: h, days: [] }; }
/* 绝对收益桶（不减截面均值）：检验"小盘弹性大"这一**机制**主张 —— 弹性看的是
 * 波动的**幅度**，不是相对强弱，用超额列回答不了它。 */
const absB = {};
function bkA(state, t, h) { const k = state + "|" + t + "|" + h; return absB[k] = absB[k] || { days: [] }; }

const pairedSmallBig = {};                // state -> [{d, h, diff}]
const dayState = {};

for (let i = lo; i <= hi; i++) {
  PC.segFor(ctx, i);
  const sub = Object.assign({}, ctx, { segByDay: ctx.segCache });
  const st = ctx.volStateAt ? ctx.volStateAt(i) : null;
  const state = st || "未知";
  dayState[state] = (dayState[state] || 0) + 1;
  const rows = [];
  ctx.stocks.forEach(s => {
    const code = s.code;
    const m = PC.scoreAt(sub, code, i, { live: false });
    if (!m) return;
    const c = ctx.bars[code].c;
    m.name = s.name;
    m.chg1 = (i >= 1 && c[i - 1] > 0) ? (c[i] / c[i - 1] - 1) * 100 : null;
    m.lockedUp = PC.lockedAt(ctx.bars, code, i, "up");
    if (!PC.gatesOf(m, { live: false }).pass) return;
    if (!(m.capYi > 0) || !(c[i] > 0)) return;
    let cap = m.capYi;
    if (FLAT) {
      const sr = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks[code] : null;
      const f = sr && sr.fcap != null ? sr.fcap / 1e8 : null;
      if (!(f > 0)) return;
      cap = f;
    }
    const r = { capYi: cap, f: {} };
    let ok = false;
    H.forEach(h => { if (i + h <= n - 1 && c[i + h] > 0) { r.f[h] = (c[i + h] / c[i] - 1) * 100; ok = true; } });
    if (!ok) return;
    rows.push(r);
  });
  if (rows.length < 30) continue;
  /* 当日市值三分位 */
  const caps = rows.map(r => r.capYi).slice().sort((a, b) => a - b);
  const q1 = caps[Math.floor(caps.length / 3)], q2 = caps[Math.floor(caps.length * 2 / 3)];
  const tOf = v => v <= q1 ? 0 : (v <= q2 ? 1 : 2);
  /* 当日截面均值 */
  H.forEach(h => {
    const vals = rows.map(r => r.f[h]).filter(v => v != null);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const acc = [[], [], []];
    const accA = [[], [], []];
    rows.forEach(r => {
      if (r.f[h] == null) return;
      const t = tOf(r.capYi);
      acc[t].push(r.f[h] - mean);
      accA[t].push(Math.abs(r.f[h]));
    });
    acc.forEach((arr, t) => {
      if (!arr.length) return;
      const mu = arr.reduce((a, b) => a + b, 0) / arr.length;
      bk(state, t, h).days.push(mu);
    });
    accA.forEach((arr, t) => {
      if (!arr.length) return;
      const mu = arr.reduce((a, b) => a + b, 0) / arr.length;
      bkA(state, t, h).days.push(mu);
    });
    if (acc[0].length && acc[2].length) {
      const mu = a => a.reduce((x, y) => x + y, 0) / a.length;
      const key = state + "|" + h;
      (pairedSmallBig[key] = pairedSmallBig[key] || []).push(mu(acc[0]) - mu(acc[2]));
    }
  });
}

function stat(arr) {
  const m = arr.length;
  if (!m) return { n: 0 };
  const mu = arr.reduce((a, b) => a + b, 0) / m;
  const sd = m > 1 ? Math.sqrt(arr.reduce((a, b) => a + (b - mu) * (b - mu), 0) / (m - 1)) : null;
  const se = sd == null ? null : sd / Math.sqrt(m);
  return { n: m, mean: mu, t: se ? mu / se : null, win: arr.filter(x => x > 0).length / m };
}

console.log("\n各状态天数：" + JSON.stringify(dayState));
H.forEach(h => {
  console.log("\n=== 前瞻 " + h + " 日 · 超额（当日截面均值已减） ===");
  console.log(["状态".padEnd(4), ...TERT.map(t => t.padStart(14))].join(" "));
  states.forEach(s => {
    const cells = TERT.map((t, ti) => { const o = stat(bk(s, ti, h).days); return (o.n ? (o.mean >= 0 ? "+" : "") + o.mean.toFixed(2) + "% t" + (o.t == null ? "—" : o.t.toFixed(1)) + " n" + o.n : "—").padStart(14); });
    if (cells.every(c => c.trim() === "—")) return;
    console.log([s.padEnd(4), ...cells].join(" "));
  });
  console.log("── 同日配对差（小市值1/3 − 大市值1/3）──");
  states.forEach(s => {
    const o = stat(pairedSmallBig[s + "|" + h] || []);
    if (!o.n) return;
    console.log("  " + s.padEnd(4) + " 差 " + (o.mean >= 0 ? "+" : "") + o.mean.toFixed(3) + "%  t=" +
      (o.t == null ? "—" : o.t.toFixed(2)) + "  胜率 " + (o.win * 100).toFixed(0) + "%  n=" + o.n);
  });
  console.log("── 绝对涨跌幅均值（不减截面均值，看「弹性/振幅」）──");
  states.forEach(s => {
    const cells = TERT.map((t, ti) => { const o = stat(bkA(s, ti, h).days); return (o.n ? o.mean.toFixed(2) + "%" : "—").padStart(10); });
    if (cells.every(c => c.trim() === "—")) return;
    console.log("  " + s.padEnd(4) + cells.join(" "));
  });
});
