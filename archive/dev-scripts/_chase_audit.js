/* _chase_audit.js — 短线榜「追高暴露」审计（一次性研究脚本，不进生产链，放在 archive/dev-scripts/）
 *
 * 目的：把用户提出的「短线追高的隐患」变成可核数字 —— 三组候选追高读数各自的后 3 日结果。
 *   ① 信号日涨幅        chg1 = 信号日收盘/前一日收盘 - 1（用户看到的 "当日 chg"）
 *   ② 隔夜跳空          gap  = 次日开盘/信号日收盘 - 1（信号价 → 成交价 的滑点）
 *   ③ 离 MA5/MA20 偏离  dev5/dev20 = 信号日收盘/MA - 1
 *   ④ 区间位            pos  = 61 日区间位（越小越低位）
 *
 * 口径（与项目头条口径一致）：
 *   · 名单来自 data/picks_log.json 的真实逐日 top10（短线榜 field = picks）
 *   · 入场 = 信号日**次日开盘**，出场 = 第 3 个交易日**收盘**（= profile short 的 mainH=3）
 *   · 超额 = 个股收益 − 当日全池（929 只）等权收益；再扣往返成本 0.30%
 *   · 分组用**信号日可得**的读数 ⇒ 无前视
 *
 * 用法：node archive/dev-scripts/_chase_audit.js
 *      node archive/dev-scripts/_chase_audit.js --by=gap --cost=0.3
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");

const args = process.argv.slice(2);
const gi = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const by = (args.find(a => a.startsWith("--by=")) || "--by=chg1").split("=")[1];
const COST = gi("--cost", 0.30);
const H = gi("--h", 3);

const LOG = require(path.join(ROOT, "data", "picks_log.json"));
const BARS = require(path.join(ROOT, "data", "daily_bars_long.js"));
const D = BARS.DATES_LONG.map(x => x.replace(/-/g, ""));
const IDX = {}; D.forEach((x, i) => IDX[x] = i);
const B = BARS.DAILY_BARS_LONG;
const CODES = Object.keys(B);

const ma = (a, i, n) => { if (i < n - 1) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k]; return s / n; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tstat = a => { const m = mean(a), s = sd(a); return (s && s > 0) ? m / (s / Math.sqrt(a.length)) : null; };

/* 全池等权收益（t+1 开盘 → t+1+H 收盘），同一天同一口径，用作超额基准 */
function poolRet(i) {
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
const POOL = {};   // 按信号日索引缓存
const poolAt = i => (i in POOL ? POOL[i] : (POOL[i] = poolRet(i)));

const rows = [];
for (const day of LOG.days) {
  const i = IDX[day.date]; if (i == null) continue;
  const ent = i + 1, ext = i + 1 + H;
  if (ext >= D.length) continue;
  const pr = poolAt(i); if (pr == null) continue;
  for (const s of (day.picks || [])) {
    const b = B[s.code]; if (!b) continue;
    const sc = b.c[i], no = b.o[ent], xc = b.c[ext];
    if (!isFinite(sc) || !isFinite(no) || !isFinite(xc) || no <= 0) continue;
    const m5 = ma(b.c, i, 5), m20 = ma(b.c, i, 20);
    const w = b.c.slice(Math.max(0, i - 60), i + 1);
    const hi = Math.max.apply(null, w), lo = Math.min.apply(null, w);
    rows.push({
      date: day.date, code: s.code, rank: s.rank,
      chg1: (sc / b.c[i - 1] - 1) * 100,
      gap: (no / sc - 1) * 100,
      dev5: m5 ? (sc / m5 - 1) * 100 : null,
      dev20: m20 ? (sc / m20 - 1) * 100 : null,
      pos: hi > lo ? (sc - lo) / (hi - lo) * 100 : null,
      exc: ((xc / no - 1) - pr) * 100 - COST,   // 池内超额，已扣成本（%）
      raw: (xc / no - 1) * 100 - COST
    });
  }
}
console.log("样本 n =", rows.length, "| 口径：信号日次日开盘买入 → 第 " + H + " 交易日收盘 · 池内超额 · 扣 " + COST + "%");
console.log();

const buckets = {
  chg1: [[-99, 0, "信号日下跌"], [0, 2, "0 ~ +2%"], [2, 5, "+2 ~ +5%"], [5, 9.5, "+5 ~ +9.5%"], [9.5, 999, "≥ +9.5%（涨停）"]],
  gap: [[-99, -1, "低开 < −1%"], [-1, 0, "低开 −1~0%"], [0, 1, "高开 0~+1%"], [1, 2, "高开 +1~+2%"], [2, 999, "高开 ≥ +2%"]],
  dev5: [[-99, 0, "收盘 < MA5"], [0, 3, "MA5 上 0~3%"], [3, 6, "+3~6%"], [6, 999, "≥ +6%"]],
  dev20: [[-99, 0, "< MA20"], [0, 5, "MA20 上 0~5%"], [5, 10, "+5~10%"], [10, 999, "≥ +10%"]],
  pos: [[-1, 20, "区间位 < 20%"], [20, 35, "20~35%"], [35, 50, "35~50%"], [50, 70, "50~70%"], [70, 999, "≥ 70%"]]
}[by];
if (!buckets) { console.error("未知 --by=" + by + "（可选 chg1/gap/dev5/dev20/pos）"); process.exit(2); }

console.log("按 " + by + " 分组：");
console.log("分组".padEnd(18), "n".padStart(5), "池内超额".padStart(10), "t".padStart(7), "绝对收益".padStart(10), "胜率".padStart(7));
for (const [lo, hi, label] of buckets) {
  const g = rows.filter(r => r[by] != null && r[by] >= lo && r[by] < hi);
  if (!g.length) continue;
  const ex = g.map(r => r.exc), ra = g.map(r => r.raw);
  console.log(label.padEnd(18), String(g.length).padStart(5),
    (mean(ex) >= 0 ? "+" : "") + mean(ex).toFixed(2).padStart(9),
    (tstat(ex) == null ? "—" : tstat(ex).toFixed(2)).padStart(7),
    (mean(ra) >= 0 ? "+" : "") + mean(ra).toFixed(2).padStart(9),
    (ex.filter(x => x > 0).length / ex.length * 100).toFixed(1).padStart(6) + "%");
}
console.log();
const all = rows.map(r => r.exc);
console.log("全样本：n " + rows.length + " · 池内超额 " + (mean(all) >= 0 ? "+" : "") + mean(all).toFixed(2) + "% · t " + (tstat(all) || 0).toFixed(2));
