/* _chase_audit2.js — 追高审计 ②：配对显著性 + 「次日回避规则」净效益 + 逐日路径
 * 一次性研究脚本（archive/dev-scripts/）。用法：node archive/dev-scripts/_chase_audit2.js
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const LOG = require(path.join(ROOT, "data", "picks_log.json"));
const BARS = require(path.join(ROOT, "data", "daily_bars_long.js"));
const D = BARS.DATES_LONG.map(x => x.replace(/-/g, ""));
const IDX = {}; D.forEach((x, i) => IDX[x] = i);
const B = BARS.DAILY_BARS_LONG;
const CODES = Object.keys(B);
const H = 3, COST = 0.30;

const ma = (a, i, n) => { if (i < n - 1) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k]; return s / n; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tstat = a => { const s = sd(a); return (s && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; };

const POOL = {};
function poolAt(i) {
  if (i in POOL) return POOL[i];
  const ent = i + 1, ext = i + 1 + H;
  if (ext >= D.length) return (POOL[i] = null);
  const rs = [];
  for (const c of CODES) {
    const b = B[c];
    if (!b || !isFinite(b.o[ent]) || !isFinite(b.c[ext]) || b.o[ent] <= 0) continue;
    rs.push(b.c[ext] / b.o[ent] - 1);
  }
  return (POOL[i] = rs.length >= 100 ? mean(rs) : null);
}

const byDay = {};   // date -> rows[]
for (const day of LOG.days) {
  const i = IDX[day.date]; if (i == null) continue;
  const ent = i + 1, ext = i + 1 + H;
  if (ext >= D.length) continue;
  const pr = poolAt(i); if (pr == null) continue;
  const rows = [];
  for (const s of (day.picks || [])) {
    const b = B[s.code]; if (!b) continue;
    const sc = b.c[i], no = b.o[ent], xc = b.c[ext];
    if (!isFinite(sc) || !isFinite(no) || !isFinite(xc) || no <= 0) continue;
    const m5 = ma(b.c, i, 5);
    rows.push({
      code: s.code, rank: s.rank,
      sigChg: (sc / b.c[i - 1] - 1) * 100,
      c2c: (xc / sc - 1) * 100,          // 信号日收盘 → 出场（含隔夜跳空）
      o2c: (xc / no - 1) * 100,          // 实际成交（次日开盘）→ 出场
      exc: (xc / no - 1 - pr) * 100 - COST,
      raw: (xc / no - 1) * 100 - COST,
      dev5: m5 ? (sc / m5 - 1) * 100 : null
    });
  }
  if (rows.length) byDay[day.date] = rows;
}
const allDays = Object.keys(byDay).sort();

/* ── 1. 配对显著性：桶 A（信号日涨 0~+2%）对 桶 B（+2~+5%）逐日配对 ── */
function pairTest(fA, fB) {
  const ds = [];
  for (const d of allDays) {
    const a = byDay[d].filter(fA), b = byDay[d].filter(fB);
    if (!a.length || !b.length) continue;
    ds.push(mean(a.map(r => r.exc)) - mean(b.map(r => r.exc)));
  }
  return { days: ds.length, diff: mean(ds), t: tstat(ds), win: ds.filter(x => x > 0).length, lose: ds.filter(x => x < 0).length };
}
console.log("=== 配对检验（逐日「组均值之差」，独立单位 = 日） ===");
const p1 = pairTest(r => r.sigChg >= 0 && r.sigChg < 2, r => r.sigChg >= 2 && r.sigChg < 5);
console.log("信号日 0~+2% 对 +2~+5%：", "天数", p1.days, "差", p1.diff.toFixed(2) + "%", "t", p1.t.toFixed(2), "赢/输", p1.win + "/" + p1.lose);
const p2 = pairTest(r => r.sigChg < 2, r => r.sigChg >= 2);
console.log("信号日 <+2% 对 ≥+2%   ：", "天数", p2.days, "差", p2.diff.toFixed(2) + "%", "t", p2.t.toFixed(2), "赢/输", p2.win + "/" + p2.lose);
console.log();

/* ── 2. 「次日回避规则」：若信号日涨幅 ≥ 阈值，则次日不开这一条 ── */
console.log("=== 回避规则的组合层账（按日等权，含被回避日的空仓=0 超额） ===");
console.log("阈值".padEnd(22), "参与条数".padStart(9), "组合超额/日".padStart(12), "t".padStart(7), "保留%".padStart(7));
const base = allDays.map(d => mean(byDay[d].map(r => r.exc)));
console.log("不过滤（基线）".padEnd(22), String(byDay ? allDays.reduce((s, d) => s + byDay[d].length, 0) : 0).padStart(9),
  ((mean(base) >= 0 ? "+" : "") + mean(base).toFixed(3)).padStart(12), tstat(base).toFixed(2).padStart(7), "100.0%".padStart(7));
for (const th of [2, 3, 4, 5, 6, 7, 9.5]) {
  let kept = 0, tot = 0;
  const per = allDays.map(d => {
    const g = byDay[d].filter(r => r.sigChg < th);
    tot += byDay[d].length; kept += g.length;
    return g.length ? mean(g.map(r => r.exc)) : 0;
  });
  console.log(("排除信号日 ≥ +" + th + "%").padEnd(22), String(kept).padStart(9),
    ((mean(per) >= 0 ? "+" : "") + mean(per).toFixed(3)).padStart(12), tstat(per).toFixed(2).padStart(7),
    (kept / tot * 100).toFixed(1).padStart(6) + "%");
}
console.log();

/* ── 3. 同样测「进场价滑点」读数：信号日接近 MA5 是否更好 ── */
console.log("=== 与进场价纪律相关的读数 ===");
const g = (f) => { const a = []; for (const d of allDays) for (const r of byDay[d]) if (f(r)) a.push(r.exc); return a; };
const nearMa5 = g(r => r.dev5 != null && r.dev5 < 3), farMa5 = g(r => r.dev5 != null && r.dev5 >= 3);
console.log("信号日收盘距 MA5 < 3%：n", nearMa5.length, "超额", mean(nearMa5).toFixed(2) + "%", "t", tstat(nearMa5).toFixed(2));
console.log("信号日收盘距 MA5 ≥ 3%：n", farMa5.length, "超额", mean(farMa5).toFixed(2) + "%", "t", tstat(farMa5).toFixed(2));
const pf = pairTest(r => r.dev5 != null && r.dev5 < 3, r => r.dev5 != null && r.dev5 >= 3);
console.log("  配对：天数", pf.days, "差", pf.diff.toFixed(2) + "%", "t", pf.t.toFixed(2), "赢/输", pf.win + "/" + pf.lose);
console.log();
console.log("=== 两个实例的追高读数 ===");
for (const [name, code] of [["帝尔激光", "300776"], ["立昂微", "605358"]]) {
  for (const d of allDays) {
    const r = byDay[d].find(x => x.code === code);
    if (r) console.log(d, name, "信号日chg", r.sigChg.toFixed(2) + "%", "| 距MA5", r.dev5 == null ? "—" : r.dev5.toFixed(1) + "%", "| 实际入场到出场", r.o2c.toFixed(2) + "%", "| 池内超额", r.exc.toFixed(2) + "%");
  }
}
