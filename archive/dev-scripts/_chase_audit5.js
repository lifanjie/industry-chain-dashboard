/* _chase_audit5.js — 追高审计 ⑤（最终口径）：入场可行性 + 过度延伸，全部以**信号日收盘**为锚
 *
 * 规则（短线 profile）：次日开盘买入；之后每天收盘前按「破 MA5 / −4% / +8%」判一次。
 * 因此以信号日收盘为锚的止盈线 = C×(1+8%)、止损线 = C×(1−4%)。
 *
 * 判别（都不需要新参数，阈值全部来自 CFG）：
 *   A. 不可成交：次日开盘 ≥ 止盈线（开盘就把 +8% 走完）或 ≤ 止损线（开盘已破 −4%）
 *   B. 过度延伸：信号日收盘距 MA5 的偏离 ≥ 2/3/4/6%（分档复检）
 * 用法：node archive/dev-scripts/_chase_audit5.js
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const LOG = require(path.join(ROOT, "data", "picks_log.json"));
const BARS = require(path.join(ROOT, "data", "daily_bars_long.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js"));
const HOLD = CFG.CFG.PROFILES.short.hold;
const COST = (CFG.CFG.roundTripCostPct != null ? CFG.CFG.roundTripCostPct : 0.3);
const D = BARS.DATES_LONG.map(x => x.replace(/-/g, ""));
const IDX = {}; D.forEach((x, i) => IDX[x] = i);
const B = BARS.DAILY_BARS_LONG;
const CODES = Object.keys(B);
const H = 3;

const ma = (a, i, n) => { if (i < n - 1) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k]; return s / n; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tstat = a => { const s = sd(a); return (s && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; };
const pct = x => (x >= 0 ? "+" : "") + x.toFixed(2);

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

const days = [];
for (const day of LOG.days) {
  const i = IDX[day.date]; if (i == null) continue;
  const ent = i + 1, ext = i + 1 + H;
  if (ext >= D.length) continue;
  const pr = poolAt(i); if (pr == null) continue;
  const rows = [];
  for (const s of (day.picks || [])) {
    const b = B[s.code]; if (!b) continue;
    const sc = b.c[i], no = b.o[ent], xc = b.c[ext];
    if (!isFinite(sc) || !isFinite(no) || !isFinite(xc) || no <= 0 || !isFinite(b.c[i - 1])) continue;
    const hold = { takePrice: sc * (1 + HOLD.takePct / 100), stopPrice: sc * (1 + HOLD.stopPct / 100) };
    const m5 = ma(b.c, i, HOLD.maExit);
    const gap = (no / sc - 1) * 100;
    const dev5 = m5 ? (sc / m5 - 1) * 100 : null;
    const unfillable = (no >= hold.takePrice) || (no <= hold.stopPrice);
    rows.push({
      code: s.code, sigChg: (sc / b.c[i - 1] - 1) * 100, gap, dev5, unfillable,
      distTake: (hold.takePrice / no - 1) * 100, distStop: (hold.stopPrice / no - 1) * 100,
      exc: (xc / no - 1 - pr) * 100 - COST
    });
  }
  if (rows.length) days.push({ date: day.date, rows });
}
const all = days.reduce((a, d) => a.concat(d.rows), []);
const perDayExcess = (set) => {
  const byD = {};
  for (const d of days) { const g = d.rows.filter(r => set(r)); if (g.length) byD[d.date] = mean(g.map(r => r.exc)); }
  return Object.values(byD);
};
const line = (lab, set) => {
  const rows = all.filter(set), per = perDayExcess(set);
  console.log(lab.padEnd(26), String(rows.length).padStart(4),
    ("日均/日 " + pct(mean(per)) + "%").padStart(18),
    ("t " + (tstat(per) || 0).toFixed(2)).padStart(8),
    ("| 逐条 " + pct(mean(rows.map(r => r.exc))) + "%").padStart(16),
    ("t " + (tstat(rows.map(r => r.exc)) || 0).toFixed(2)).padStart(8));
};

console.log("样本 " + all.length + " 条 / " + days.length + " 个信号日 · 次日开盘买入 → 第 " + H + " 日收盘 · 池内超额 · 扣 " + COST + "%");
console.log();
console.log("── A. 不可成交（开盘就跨过止盈/止损线）──");
line("全部", () => true);
line("A 不可成交", r => r.unfillable);
line("其余", r => !r.unfillable);
const uf = all.filter(r => r.unfillable);
console.log("  明细：" + uf.map(r => r.code + "@" + r.date0).join(","));
for (const r of uf) console.log("   ", r.code, "次日开盘距止盈 " + pct(r.distTake) + "%", "距止损 " + pct(r.distStop) + "%", "| 3日池内超额 " + pct(r.exc) + "%");
console.log();
console.log("── B. 过度延伸（信号日收盘距 MA5）──");
line("全部", () => true);
for (const th of [2, 3, 4, 6]) {
  line("偏离 ≥ " + th + "%（排除）", r => r.dev5 != null && r.dev5 >= th);
  line("偏离 < " + th + "%", r => r.dev5 == null || r.dev5 < th);
}
console.log();
console.log("── C. 信号日涨幅（复检，重叠与非重叠并列）──");
for (const th of [2, 3, 5]) {
  line("信号日 ≥ +" + th + "%（排除）", r => r.sigChg >= th);
}
