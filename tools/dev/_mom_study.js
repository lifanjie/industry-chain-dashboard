/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--code","--minAmt","--horizons","--help","-h"]; const _g = require("../../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/dev/_mom_study.js [--code] [--minAmt] [--horizons]"); if (_g.exit !== null) process.exit(_g.exit);
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* ============================================================================
 * _mom_study.js —— 「近期大涨的股票还该不该追」的**直接证据**脚本（一次性诊断，不进部署包）
 *
 * 起因：用户问「万业企业(600641)近期涨了很多，希望短线/中线/左侧方案多考虑这种股票，目的是快速赚钱」。
 * 本项目现行记分卡恰好**惩罚**这种股票：①位置 61 日区间位 >65% 每只 −6 分、②趋势 20 日涨幅 ≥+25% 再 −5 分，
 * 中线准入还有一条「近 5 日 ≤ +25%」硬门槛。所以问题不是"要不要加个开关"，而是
 * **数据支不支持追这种票**。本脚本不复用任何打分逻辑，直接从原始日线算：
 *
 *   · 个股 T 日的「近期涨幅」因子（5/10/20/60 日、距 MA20/MA60 偏离、是否创 60 日新高）
 *   · 之后 h 日的前瞻收益（收盘价成交 + 次日开盘成交两种口径）
 *   · **池内超额**（减当日全池等权均值）—— 否则普涨日会把所有分组都推成正数
 *   · 按因子**当日截面分 5 档**（等频），报每档的 均值/中位/胜率/n
 *   · 日级 t（同一天多只相关，必须先按日算再平均）与非重叠 t（相邻窗口重叠会被系统性高估）
 *   · **两半段**（前后各一半交易日）—— 只有两半同号才算稳定
 *   · 扣往返成本 0.30% 后的净超额
 *
 * 另附：把 600641 当成具体个例，逐日打印它最近的涨幅与之后 1/3/5/10 日的实际结果。
 *
 * 用法：node --max-old-space-size=4096 _mom_study.js [--code 600641] [--minAmt 1]
 * ==========================================================================*/
"use strict";
const PC = require("../../src/core/picks_core.js");
const TZ = require("../../src/shared/tz.js");
const fs = require("fs");
const path = require("path");

/* ★ 输出**由脚本自己写 UTF-8**：`node x.js > out.txt`（PowerShell）会把中文写成 U+FFFD 替换字符，
 * 文件"有内容"但编码已坏（本项目 AGENTS.md 警告过）。SEL_OUT="" 可关闭、只看终端。
 * ⚠ 2026-10-01（N331）：默认落点改 `os.tmpdir()` —— 原默认的仓库根文件会被结构门禁判成"不在预期清单里"。 */
const OUT = process.env.SEL_OUT === "" ? null : (process.env.SEL_OUT || path.join(require("os").tmpdir(), "_mom_study_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseFloat(args[i + 1]) : d; };
const CODE = (function () { const i = args.indexOf("--code"); return i >= 0 ? String(args[i + 1]) : "600641"; })();
const MIN_AMT = gi("--minAmt", 0);          // 可选：只用当日成交额 ≥ X 亿的票（0=不过滤）
const HS = (function () {                    // --horizons 1 → 只算 1 日（快速核对「快钱」口径）
  const i = args.indexOf("--horizons");
  if (i < 0 || !args[i + 1]) return [1, 3, 5, 10, 20];
  return String(args[i + 1]).split(",").map(x => parseInt(x, 10)).filter(x => x > 0);
})();

function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function median(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function stdev(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const sd = stdev(a); return (a.length > 1 && sd > 0) ? mean(a) / (sd / Math.sqrt(a.length)) : null; }

const t0 = Date.now();
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[mom] " + ctx.error); process.exit(1); }
const bars = ctx.bars, stocks = ctx.stocks;
const cal = ctx.calendar || [];
const N = ctx.n;
console.log("=== 池 " + stocks.length + " 只 · 日线 " + N + " 根 · 来源 " + ctx.barsSource +
  " · 日历 " + (ctx.calendarExact ? "精确" : "缺失") + " · 末日 " + String(ctx.meta.last).slice(0, 10));

/* ── 因子定义（全部只用 T 日及之前的收盘价，无前视） ───────────────────────── */
const FACTORS = [
  { key: "r5", label: "近 5 日涨幅", f: (c, i) => i >= 5 ? (c[i] / c[i - 5] - 1) * 100 : null },
  { key: "r10", label: "近 10 日涨幅", f: (c, i) => i >= 10 ? (c[i] / c[i - 10] - 1) * 100 : null },
  { key: "r20", label: "近 20 日涨幅", f: (c, i) => i >= 20 ? (c[i] / c[i - 20] - 1) * 100 : null },
  { key: "r60", label: "近 60 日涨幅", f: (c, i) => i >= 60 ? (c[i] / c[i - 60] - 1) * 100 : null },
  { key: "dev20", label: "距 MA20 偏离%", f: (c, i) => { const m = ma(c, i, 20); return m ? (c[i] / m - 1) * 100 : null; } },
  { key: "dev60", label: "距 MA60 偏离%", f: (c, i) => { const m = ma(c, i, 60); return m ? (c[i] / m - 1) * 100 : null; } },
  { key: "pos61", label: "61 日区间位%", f: (c, i) => { const w = c.slice(Math.max(0, i - 60), i + 1); const hi = Math.max.apply(null, w), lo = Math.min.apply(null, w); return hi > lo ? (c[i] - lo) / (hi - lo) * 100 : null; } },
  { key: "newhi", label: "创 60 日新高(1/0)", f: (c, i) => i >= 60 ? (c[i] >= Math.max.apply(null, c.slice(i - 60, i + 1)) ? 1 : 0) : null }
];
function ma(c, i, n) { if (i + 1 < n) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) { if (!(c[k] > 0)) return null; s += c[k]; } return s / n; }
function amtAt(code, i) {                       // 成交额（亿）：量(手)×100×收盘；v 只覆盖末尾若干天
  const b = bars[code]; if (!b || !Array.isArray(b.v)) return null;
  const off = b.c.length - b.v.length;          // v 与 c 尾对齐
  const k = i - off; if (k < 0 || k >= b.v.length) return null;
  const v = b.v[k]; return (v == null || !(v > 0)) ? null : v * 100 * b.c[i] / 1e8;
}

/* ── 逐日截面：算因子 + 前瞻收益 ──────────────────────────────────────────── */
const start = 61, end = N - 1 - Math.max.apply(null, HS);
const dayRecs = [];                             // [{i,date, rows:[{code,x:{},f:{},e:{},fo:{}}]}]
for (let i = start; i <= end; i++) {
  const rows = [];
  stocks.forEach(st => {
    const b = bars[st.code]; if (!b || !Array.isArray(b.c) || b.c.length <= i) return;
    const c = b.c, p = c[i];
    if (!(p > 0)) return;
    if (MIN_AMT > 0) { const a = amtAt(st.code, i); if (a == null || a < MIN_AMT) return; }
    const x = {};
    let any = false;
    FACTORS.forEach(F => { const v = F.f(c, i); x[F.key] = v; if (v != null) any = true; });
    if (!any) return;
    const f = {}, fo = {};
    HS.forEach(h => {
      if (i + h <= c.length - 1 && c[i + h] > 0) f[h] = (c[i + h] / p - 1) * 100;
      const e = PC.entryOpenAt(bars, st.code, i);
      if (e && e.ok && e.price > 0 && i + h <= c.length - 1 && c[i + h] > 0) fo[h] = (c[i + h] / e.price - 1) * 100;
    });
    rows.push({ code: st.code, name: st.name, price: p, x: x, f: f, fo: fo, chg1: i >= 1 && c[i - 1] > 0 ? (p / c[i - 1] - 1) * 100 : null });
  });
  if (rows.length < 20) continue;
  /* 超额 = 个股 − 当日全池等权均值（**同一批 rows** 的均值，逐日算） */
  HS.forEach(h => {
    const v = rows.map(r => r.f[h]).filter(x => x != null && isFinite(x));
    const m = mean(v);
    rows.forEach(r => { r.e = r.e || {}; r.e[h] = (r.f[h] != null && m != null) ? r.f[h] - m : null; });
    const vo = rows.map(r => r.fo[h]).filter(x => x != null && isFinite(x));
    const mo = mean(vo);
    rows.forEach(r => { r.eo = r.eo || {}; r.eo[h] = (r.fo[h] != null && mo != null) ? r.fo[h] - mo : null; });
  });
  dayRecs.push({ i: i, date: cal.length ? String(cal[i]).replace(/-/g, "") : String(i), rows: rows, mkt: {} });
}
HS.forEach(h => { /* 全池等权均值本身（不是超额）：看这段市场的绝对方向 */
  const v = []; dayRecs.forEach(d => d.rows.forEach(r => { if (r.f[h] != null) v.push(r.f[h]); }));
  dayRecs.mktAll = dayRecs.mktAll || {}; dayRecs.mktAll[h] = mean(v);
});
console.log("=== 面板 " + dayRecs.length + " 个交易日（" + dayRecs[0].date + " ~ " + dayRecs[dayRecs.length - 1].date +
  "），每日约 " + Math.round(mean(dayRecs.map(d => d.rows.length))) + " 只；全池等权前瞻均值 " +
  HS.map(h => h + "日 " + r2(dayRecs.mktAll[h]) + "%").join(" / "));
console.log("    往返成本 " + PC.CFG.roundTripCostPct + "%（净超额 = 毛超额 − 成本）");

/* ── 分档统计 ─────────────────────────────────────────────────────────────── */
const MID = Math.floor(dayRecs.length / 2);
function bucketStats(F, entry) {                // entry: "e"（收盘成交）| "eo"（次日开盘成交）
  const out = {};
  HS.forEach(h => { out[h] = [0, 1, 2, 3, 4].map(() => ({ vals: [], perDay: [], vals1: [], vals2: [] })); });
  dayRecs.forEach((d, di) => {
    const pairs = d.rows.filter(r => r.x[F.key] != null).map(r => ({ r: r, x: r.x[F.key] }))
      .sort((a, b) => a.x - b.x);
    if (pairs.length < 20) return;
    const q = Math.max(1, Math.floor(pairs.length / 5));
    pairs.forEach((p, k) => {
      const g = Math.min(4, Math.floor(k / q));
      HS.forEach(h => {
        const v = p.r[entry] ? p.r[entry][h] : null;
        if (v == null || !isFinite(v)) return;
        const B = out[h][g];
        B.vals.push(v); B.perDay.push(v);
        (di < MID ? B.vals1 : B.vals2).push(v);
      });
    });
  });
  /* 逐日聚合 t：把"当日该档的均值"当成一个观测 */
  const res = {};
  HS.forEach(h => {
    res[h] = out[h].map((B, g) => {
      const perDay = {}; dayRecs.forEach(() => { });
      return {
        g: g, n: B.vals.length, mean: r2(mean(B.vals)), median: r2(median(B.vals)),
        win: B.vals.length ? r1(B.vals.filter(x => x > 0).length / B.vals.length * 100) : null,
        h1: r2(mean(B.vals1)), h2: r2(mean(B.vals2)),
        t: null, tIndep: null, net: r2((mean(B.vals) || 0) - PC.CFG.roundTripCostPct)
      };
    });
    /* 真正的日级 t：每个交易日算该档均值，再对这些日均值做 t；非重叠每 h 天取一个 */
    const byDay = [0, 1, 2, 3, 4].map(() => []);
    dayRecs.forEach(d => {
      const pairs = d.rows.filter(r => r.x[F.key] != null).map(r => ({ r: r, x: r.x[F.key] })).sort((a, b) => a.x - b.x);
      if (pairs.length < 20) return;
      const q = Math.max(1, Math.floor(pairs.length / 5));
      const acc = [[], [], [], [], []];
      pairs.forEach((p, k) => {
        const g = Math.min(4, Math.floor(k / q));
        const v = p.r[entry] ? p.r[entry][h] : null;
        if (v != null && isFinite(v)) acc[g].push(v);
      });
      acc.forEach((a, g) => { if (a.length) byDay[g].push(mean(a)); });
    });
    byDay.forEach((a, g) => {
      res[h][g].t = r1(tstat(a));
      const no = []; for (let k = 0; k < a.length; k += h) no.push(a[k]);
      res[h][g].tIndep = r1(tstat(no));
      res[h][g].days = a.length;
    });
  });
  return res;
}

/* ── 输出 ─────────────────────────────────────────────────────────────────── */
function printFactor(F) {
  console.log("\n############################################################");
  console.log("## 因子：" + F.label + "（" + F.key + "）—— 当日截面等频分 5 档，档5 = 因子值最高");
  const closeB = bucketStats(F, "e");
  const openB = bucketStats(F, "eo");
  HS.forEach(h => {
    console.log("\n  ── 前瞻 " + h + " 日（收盘价成交 · 池内超额%）");
    console.log("    " + "档".padEnd(4) + "均值".padStart(8) + "净超额".padStart(9) + "中位".padStart(8) +
      "胜率%".padStart(8) + "前半".padStart(8) + "后半".padStart(8) + "日t".padStart(7) + "非重叠t".padStart(9) + "n".padStart(9));
    closeB[h].forEach(B => {
      console.log("    " + ("档" + (B.g + 1)).padEnd(4) + String(B.mean).padStart(8) + String(B.net).padStart(9) +
        String(B.median).padStart(8) + String(B.win).padStart(8) + String(B.h1).padStart(8) + String(B.h2).padStart(8) +
        String(B.t).padStart(7) + String(B.tIndep).padStart(9) + String(B.n).padStart(9));
    });
    const sp = r2((closeB[h][4].mean || 0) - (closeB[h][0].mean || 0));
    console.log("    → 档5 − 档1 价差 " + sp + "%（净 " + r2(sp - PC.CFG.roundTripCostPct) + "%）");
    console.log("      次日开盘成交：档5 " + openB[h][4].mean + "% vs 档1 " + openB[h][0].mean +
      "%（价差 " + r2((openB[h][4].mean || 0) - (openB[h][0].mean || 0)) + "%）");
  });
}
FACTORS.forEach(printFactor);

/* ── 个例：600641 ─────────────────────────────────────────────────────────── */
const b = bars[CODE];
if (b && Array.isArray(b.c)) {
  console.log("\n############################################################");
  console.log("## 个例 " + (ctx.nameOf[CODE] || CODE) + "（" + CODE + "）：最近 12 个交易日的实际结果");
  console.log("    " + "日期".padEnd(11) + "收盘".padStart(9) + "当日%".padStart(8) + "20日%".padStart(9) +
    "60日%".padStart(9) + "区间位%".padStart(9) + "成交额亿".padStart(10) +
    HS.map(h => ("后" + h + "日%").padStart(10)).join("") + "  当日全池等权超额(后3日)");
  const lastI = b.c.length - 1;
  for (let i = Math.max(0, lastI - 11); i <= lastI; i++) {
    const c = b.c;
    const d = dayRecs.filter(x => x.i === i)[0];
    const rr = d ? d.rows.filter(x => x.code === CODE)[0] : null;
    const r20 = i >= 20 ? (c[i] / c[i - 20] - 1) * 100 : null;
    const r60 = i >= 60 ? (c[i] / c[i - 60] - 1) * 100 : null;
    const w = c.slice(Math.max(0, i - 60), i + 1); const hi = Math.max.apply(null, w), lo = Math.min.apply(null, w);
    const pos = hi > lo ? (c[i] - lo) / (hi - lo) * 100 : null;
    console.log("    " + (cal.length ? String(cal[i]) : String(i)).padEnd(11) +
      String(r1(c[i])).padStart(9) + String(i >= 1 ? r1((c[i] / c[i - 1] - 1) * 100) : "—").padStart(8) +
      String(r1(r20)).padStart(9) + String(r1(r60)).padStart(9) + String(r1(pos)).padStart(9) +
      String(amtAt(CODE, i)).padStart(10) +
      HS.map(h => { const v = (i + h <= lastI) ? r1((c[i + h] / c[i] - 1) * 100) : "—"; return String(v).padStart(10); }).join("") +
      "  " + (rr && rr.e && rr.e[3] != null ? r2(rr.e[3]) + "%" : "—"));
  }
  /* 它历史上所有「像今天这样已经大涨」的时点，之后发生了什么 */
  console.log("\n    历史上该股所有「20 日涨幅 ≥ +30% 且 区间位 ≥ 90%」的时点 → 之后 1/3/5/10/20 日：");
  const hits = [];
  for (let i = 61; i <= lastI; i++) {
    const c = b.c;
    const r20 = (c[i] / c[i - 20] - 1) * 100;
    const w = c.slice(Math.max(0, i - 60), i + 1); const hi = Math.max.apply(null, w), lo = Math.min.apply(null, w);
    const pos = hi > lo ? (c[i] - lo) / (hi - lo) * 100 : null;
    if (r20 >= 30 && pos != null && pos >= 90) {
      const row = { i: i, r20: r20, pos: pos };
      HS.forEach(h => { row["f" + h] = (i + h <= lastI) ? (c[i + h] / c[i] - 1) * 100 : null; });
      hits.push(row);
    }
  }
  if (!hits.length) console.log("      （无）");
  else {
    hits.slice(-14).forEach(x => console.log("      " + (cal.length ? String(cal[x.i]) : x.i) + "  20日 " +
      r1(x.r20) + "%  位 " + r1(x.pos) + "%  →  " +
      HS.map(h => "后" + h + "日 " + (x["f" + h] == null ? "—" : r1(x["f" + h]) + "%")).join("  ")));
    console.log("      共 " + hits.length + " 个时点；均值 " +
      HS.map(h => { const v = hits.map(x => x["f" + h]).filter(y => y != null); return "后" + h + "日 " + r2(mean(v)) + "%(n=" + v.length + ")"; }).join("  "));
    console.log("      胜率   " + HS.map(h => { const v = hits.map(x => x["f" + h]).filter(y => y != null); return "后" + h + "日 " + r1(v.filter(y => y > 0).length / v.length * 100) + "%"; }).join("  "));
  }
} else console.log("!! 找不到 " + CODE + " 的日线");

console.log("\n=== 用时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
