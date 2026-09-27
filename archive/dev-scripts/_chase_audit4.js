/* _chase_audit4.js — 追高审计 ④：与规则自相矛盾的那一类入场（已触发退出条件的新仓）
 *
 * 逻辑：短线规则是「t+1 开盘买入」。若在 t+1 开盘、按次日开盘价算，**建仓当天就已经满足**
 * 某条退出条件（破 MA5 / −4% / +8%），那这笔仓在规则内部就是自相矛盾的（一建仓即该平），
 * 它是「追高」里唯一不需要新参数、不需要挑阈值就能定义的子集。
 *
 * 用法：node archive/dev-scripts/_chase_audit4.js
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const LOG = require(path.join(ROOT, "data", "picks_log.json"));
const BARS = require(path.join(ROOT, "data", "daily_bars_long.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js"));
const HOLD = CFG.CFG.PROFILES.short.hold;       // {maxDays:5, maExit:5, stopPct:-4, takePct:8}
const D = BARS.DATES_LONG.map(x => x.replace(/-/g, ""));
const IDX = {}; D.forEach((x, i) => IDX[x] = i);
const B = BARS.DAILY_BARS_LONG;
const CODES = Object.keys(B);
const H = 3, COST = CFG.CFG.roundTripCostPct != null ? CFG.CFG.roundTripCostPct / 100 : 0.003;

const ma = (a, i, n) => { if (i < n - 1) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k]; return s / n; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tstat = a => { const s = sd(a); return (s && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; };
const pct = x => (x >= 0 ? "+" : "") + x.toFixed(2);
console.log("HOLD =", JSON.stringify(HOLD), "| H =", H, "| 成本 =", (COST * 100).toFixed(2) + "%");

function poolAt(i) {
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
    if (!isFinite(sc) || !isFinite(no) || !isFinite(xc) || no <= 0) continue;
    /* 以**信号日收盘**为参照锚计算三条退出线（可成交价用次日开盘） */
    const m5sig = ma(b.c, i, HOLD.maExit);
    const stop = sc * (1 + HOLD.stopPct / 100), take = sc * (1 + HOLD.takePct / 100);
    /* 以**次日开盘**（真实成交价）为参照：建仓当日就触发的判定 */
    const m5ent = ma(b.c, ent, HOLD.maExit);
    const selfContradict = (no >= take) || (no <= stop) || (m5ent != null && no < m5ent);
    /* 备选读数：信号日收盘价本身已经 ≥ 止盈线（离目标空间被吃掉多少） */
    const eaten = (sc / take - 1) * 100;   // 距止盈还有多少 %（负 = 已超过）
    rows.push({ code: s.code, ent, selfContradict,
      sigChg: (sc / b.c[i - 1] - 1) * 100,
      distTake: (take / no - 1) * 100, distStop: (stop / no - 1) * 100,
      exc: (xc / no - 1 - pr) * 100 - COST * 100 });
  }
  if (rows.length) days.push({ date: day.date, rows });
}

const all = days.reduce((a, d) => a.concat(d.rows), []);
const bad = all.filter(r => r.selfContradict), ok = all.filter(r => !r.selfContradict);
console.log();
console.log("样本 " + all.length + " 条 / " + days.length + " 个信号日");
console.log("★ 「建仓当日即满足退出条件」的条数：" + bad.length + "（" + (bad.length / all.length * 100).toFixed(1) + "%）");
console.log("   其中 次日开盘 ≥ 止盈线：" + all.filter(r => r.distTake <= 0).length +
  " · 次日开盘 ≤ 止损线：" + all.filter(r => r.distStop >= 0).length);
console.log();
console.log("分组           n     池内超额/日(t)");
for (const [lab, set] of [["全部", all], ["自相矛盾子集", bad], ["其余", ok]]) {
  const per = set.map(r => r.exc);
  console.log(lab.padEnd(14), String(set.length).padStart(4), "  " + pct(mean(per)) + "% (t " + (tstat(per) || 0).toFixed(2) + ")");
}
console.log();
console.log("被标出的条目（逐条）：");
for (const d of days) for (const r of d.rows) if (r.selfContradict)
  console.log("  " + d.date, r.code, "信号日chg " + pct(r.sigChg) + "%", "| 开盘距止盈 " + pct(r.distTake) + "%", "| 距止损 " + pct(r.distStop) + "%", "| 3日超额 " + pct(r.exc) + "%");
