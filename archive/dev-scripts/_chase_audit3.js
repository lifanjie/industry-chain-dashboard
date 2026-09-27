/* _chase_audit3.js — 追高审计 ③：非重叠窗（独立样本）复检 + 交叉验证
 * 前两轮用的是重叠的 3 日窗（相邻信号日共享 2 日）⇒ t 会被高估。这里按 3 日步长取样。
 * 用法：node archive/dev-scripts/_chase_audit3.js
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
const COST = 0.30;

const ma = (a, i, n) => { if (i < n - 1) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k]; return s / n; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tstat = a => { const s = sd(a); return (s && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; };
const pct = x => (x >= 0 ? "+" : "") + x.toFixed(2);

function poolAt(i, H) {
  const ent = i + 1, ext = i + 1 + H;
  if (ext >= D.length) return null;
  const rs = [];
  for (const c of CODES) {
    const b = B[c];
    if (!b || !isFinite(b.o[ent]) || !isFinite(b.c[ext]) || b.o[ent] <= 0) continue;
    rs.push(b.c[ext] / b.o[ent] - 1);
  }
  return rs.length >= 100 ? mean(rs) : null;
}

/* 每个信号日先算好各码的读数；H 可变 */
function build(H) {
  const days = [];
  for (const day of LOG.days) {
    const i = IDX[day.date]; if (i == null) continue;
    const ent = i + 1, ext = i + 1 + H;
    if (ext >= D.length) continue;
    const pr = poolAt(i, H); if (pr == null) continue;
    const rows = [];
    for (const s of (day.picks || [])) {
      const b = B[s.code]; if (!b) continue;
      const sc = b.c[i], no = b.o[ent], xc = b.c[ext];
      if (!isFinite(sc) || !isFinite(no) || !isFinite(xc) || no <= 0 || !isFinite(b.c[i - 1])) continue;
      rows.push({
        code: s.code,
        sigChg: (sc / b.c[i - 1] - 1) * 100,
        exc: (xc / no - 1 - pr) * 100 - COST,
        raw: (xc / no - 1) * 100 - COST
      });
    }
    if (rows.length) days.push({ date: day.date, i, rows });
  }
  return days;
}

for (const H of [3, 5, 10]) {
  const days = build(H);
  const step = H;                                   // 非重叠：每 H 个交易日取一天
  const indep = days.filter((_, k) => k % step === 0);
  console.log("================ H = " + H + " 日 ================");
  console.log("信号日数 " + days.length + "（重叠） / " + indep.length + "（非重叠，步长 " + step + "）");

  for (const [label, sel] of [["全部信号日", days], ["非重叠子样本", indep]]) {
    const perDay = sel.map(d => mean(d.rows.map(r => r.exc)));
    const all = sel.reduce((a, d) => a.concat(d.rows.map(r => r.exc)), []);
    console.log("  " + label + "：逐日组合超额/日 " + pct(mean(perDay)) + "%（t " + (tstat(perDay) || 0).toFixed(2) +
      "，n=" + perDay.length + "）· 逐条合并 " + pct(mean(all)) + "%（t " + (tstat(all) || 0).toFixed(2) + "，n=" + all.length + "）");
  }

  /* 分桶：重叠 / 非重叠 两种口径并列，看结论是否同向 */
  const BK = [[-99, 2, "< +2%"], [2, 5, "+2~+5%"], [5, 999, "≥ +5%"]];
  console.log("  分桶（桶内逐日等权组合超额/日）");
  console.log("    " + "桶".padEnd(10) + "重叠: 日均/日 (t, 天数)".padEnd(34) + "非重叠: 日均/日 (t, 天数)");
  for (const [lo, hi, lab] of BK) {
    const cell = (set) => {
      const per = set.map(d => {
        const g = d.rows.filter(r => r.sigChg >= lo && r.sigChg < hi);
        return g.length ? mean(g.map(r => r.exc)) : null;
      }).filter(x => x != null);
      return per.length ? lab && (pct(mean(per)) + "% (t " + (tstat(per) || 0).toFixed(2) + ", " + per.length + ")") : "—";
    };
    console.log("    " + lab.padEnd(10) + cell(days).padEnd(34) + cell(indep));
  }

  /* 阈值回避规则：重叠 / 非重叠 并列 */
  console.log("  回避规则（组合超额/日，被回避日按空仓=0 计入）");
  for (const th of [2, 3, 4, 5]) {
    const cell = (set) => {
      let kept = 0, tot = 0;
      const per = set.map(d => {
        const g = d.rows.filter(r => r.sigChg < th);
        tot += d.rows.length; kept += g.length;
        return g.length ? mean(g.map(r => r.exc)) : 0;
      });
      return pct(mean(per)) + "% (t " + (tstat(per) || 0).toFixed(2) + ", 保留 " + (kept / tot * 100).toFixed(0) + "%)";
    };
    console.log("    排除 ≥ +" + th + "%  " + cell(days).padEnd(34) + cell(indep));
  }
  console.log();
}
