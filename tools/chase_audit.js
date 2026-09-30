/* =============================================================================
 * chase_audit.js — 短线榜「追高暴露」审计（只读，改任何短线规则前先跑它）
 *
 * 为什么需要它：短线榜是四条轨道里**唯一没有任何"不追高"约束**的一条
 *   （中线有 CFG.MID_FILTER.maxChg5Pct = 25 等四条工程约束；短线一条也没有）。
 *   于是"今天第 1 名是不是已经涨完了"这个问题在数据包里没有答案。
 *   本脚本把三组追高读数各自的后 3 日结果算出来，并按**独立窗口**（非重叠）复检。
 *
 * 口径（与项目头条口径一致）：
 *   · 名单 = data/picks_log.json 的真实逐日 top10（短线字段 picks）
 *   · 入场 = 信号日**次日开盘**；出场 = 第 H 个交易日**收盘**（默认 H=3 = profile short 的 mainH）
 *   · 超额 = 个股收益 − 当日全池（≥100 只）等权收益；再扣 CFG.roundTripCostPct
 *   · 分组只用**信号日可得**的读数 ⇒ 无前视
 *
 * 三组读数：
 *   A 不可成交：次日开盘 ≥ C×(1+8%) 或 ≤ C×(1−4%)（C = 信号日收盘，阈值取自 CFG.PROFILES.short.hold）
 *   B 过度延伸：信号日收盘距 MA5 的偏离
 *   C 信号日涨幅 chg1
 *
 * 用法：
 *   node tools/chase_audit.js                 # H=3，全部三组
 *   node tools/chase_audit.js --h=5           # 换期限
 *   node tools/chase_audit.js --indep         # 只打非重叠子样本（独立性口径）
 *
 * ⚠ 结论（2026-09-26 实测，680 条 / 68 个信号日）：**追高假设被推翻的比成立的多** ——
 *   隔夜跳空均值 −0.285%（59.3% 低开）；A 类只有 11 条（1.6%）；B/C 两组在非重叠子样本上
 *   符号翻转、|t| < 2。真正的隐患是**短线榜全样本超额 −0.57%（t −2.39）**，
 *   即"没有正期望"，这与追高无关。详见 roadmap 与 picks_ledger 的 L36。
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--indep","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/chase_audit.js [--indep]"); if (_g.exit !== null) process.exit(_g.exit);
const path = require("path");
const ROOT = path.join(__dirname, "..");

const args = process.argv.slice(2);
const gi = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const H = gi("--h", 3);
const ONLY_INDEP = args.indexOf("--indep") >= 0;

const LOG = require(path.join(ROOT, "data", "picks_log.json"));
const BARS = require(path.join(ROOT, "data", "daily_bars_long.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG;
const HOLD = CFG.PROFILES.short.hold;
const COST = CFG.roundTripCostPct != null ? CFG.roundTripCostPct : 0.3;

const D = BARS.DATES_LONG.map(x => x.replace(/-/g, ""));
const IDX = {}; D.forEach((x, i) => IDX[x] = i);
const B = BARS.DAILY_BARS_LONG;
const CODES = Object.keys(B);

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

/* ── 建样本 ── */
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
    const takePrice = sc * (1 + HOLD.takePct / 100), stopPrice = sc * (1 + HOLD.stopPct / 100);
    const m5 = ma(b.c, i, HOLD.maExit);
    rows.push({
      date: day.date, code: s.code,
      sigChg: (sc / b.c[i - 1] - 1) * 100,
      gap: (no / sc - 1) * 100,
      dev5: m5 ? (sc / m5 - 1) * 100 : null,
      unfillable: (no >= takePrice) || (no <= stopPrice),
      distTake: (takePrice / no - 1) * 100, distStop: (stopPrice / no - 1) * 100,
      exc: (xc / no - 1 - pr) * 100 - COST
    });
  }
  if (rows.length) days.push({ date: day.date, rows });
}

const step = H;
const set0 = ONLY_INDEP ? days.filter((_, k) => k % step === 0) : days;
const all = set0.reduce((a, d) => a.concat(d.rows), []);

const perDay = (set) => {
  const byD = {};
  for (const d of days) { const g = d.rows.filter(set); if (g.length) byD[d.date] = mean(g.map(r => r.exc)); }
  return Object.values(byD);
};
const line = (lab, set) => {
  const rows = all.filter(set), per = perDay(set);
  console.log("  " + lab.padEnd(26), String(rows.length).padStart(4),
    ("日均/日 " + pct(mean(per)) + "%").padStart(18),
    ("t " + (tstat(per) || 0).toFixed(2)).padStart(8),
    ("| 逐条 " + pct(mean(rows.map(r => r.exc))) + "%").padStart(17),
    ("t " + (tstat(rows.map(r => r.exc)) || 0).toFixed(2)).padStart(8));
};

console.log("chase_audit — 短线榜追高暴露审计（只读）");
console.log("样本 " + all.length + " 条 / " + set0.length + " 个信号日" + (ONLY_INDEP ? "（非重叠，步长 " + step + "）" : "") +
  " · 次日开盘买入 → 第 " + H + " 日收盘 · 池内超额 · 扣 " + COST + "%");
console.log("HOLD = " + JSON.stringify(HOLD));
console.log();

/* 0. 隔夜跳空（信号价 → 成交价）*/
const gaps = all.map(r => r.gap).sort((a, b) => a - b);
const q = p => gaps[Math.min(gaps.length - 1, Math.max(0, Math.floor(p * gaps.length)))];
console.log("① 隔夜跳空（信号日收盘 → 次日开盘）");
console.log("  n " + gaps.length + " · 均值 " + pct(mean(gaps)) + "% · 中位 " + pct(q(.5)) + "%" +
  " · p10 " + pct(q(.1)) + "% · p90 " + pct(q(.9)) + "%" +
  " · 低开占比 " + (gaps.filter(g => g < 0).length / gaps.length * 100).toFixed(1) + "%" +
  " · ≥+2% 占比 " + (gaps.filter(g => g >= 2).length / gaps.length * 100).toFixed(1) + "%");
console.log("  ⇒ 若均值为负，则「按次日开盘买」不是追高的来源（成交价比信号价更便宜）。");
console.log();

/* A. 不可成交 */
console.log("② A 不可成交（次日开盘已跨过 +8% 止盈线或 −4% 止损线）");
line("全部", () => true);
line("A 不可成交", r => r.unfillable);
line("其余", r => !r.unfillable);
const uf = all.filter(r => r.unfillable);
if (uf.length) {
  console.log("  明细（" + uf.length + " 条）：");
  for (const r of uf) console.log("    " + r.date + " " + r.code +
    " 信号日 " + pct(r.sigChg) + "% · 开盘距止盈 " + pct(r.distTake) + "% · 距止损 " + pct(r.distStop) +
    "% · 3日超额 " + pct(r.exc) + "%");
}
console.log();

/* B. 过度延伸 */
console.log("③ B 过度延伸（信号日收盘距 MA5）");
line("全部", () => true);
for (const th of [2, 3, 4, 6]) {
  line("≥ " + th + "%（排除该组）", r => r.dev5 != null && r.dev5 >= th);
  line("< " + th + "%（保留该组）", r => r.dev5 == null || r.dev5 < th);
}
console.log();

/* C. 信号日涨幅 */
console.log("④ C 信号日涨幅 chg1");
line("全部", () => true);
for (const th of [2, 3, 5]) {
  line("< +" + th + "%（保留该组）", r => r.sigChg < th);
  line("≥ +" + th + "%（排除该组）", r => r.sigChg >= th);
}
console.log();
console.log("提醒：|t| ≥ " + require(path.join(ROOT, "src", "core", "picks_ledger.js")).MC.screenT +
  " 才算显著；H=" + H + " 时非重叠窗只有 " + set0.length + " 个 ⇒ 不足 12 个窗口时任何分桶差异都只是方向性提示。");
