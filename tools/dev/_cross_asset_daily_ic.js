#!/usr/bin/env node
/* =============================================================================
 * _cross_asset_daily_ic.js — usONR（隔夜美股联动）的**逐日截面 IC** 复算（2026-10-11）
 *
 * 为什么要补这一条：
 *   `_cross_asset_study.js` / `_cross_asset_full_neutral.js` 报的 IC 是**池化口径** ——
 *   把 (日 x 股) 全部铺平算一次 Spearman（n=44163）。但同一天的股票彼此高度相关
 *   ⇒ 池化把 t 系统性抬高（伪重复）。usONR 已经落地 `EXTRA_FACTORS`，
 *   所以必须用**日内截面 IC 再对天求均值**这个诚实口径复核一次。
 *
 * 口径：
 *   ① 池化 IC（复现旧读数，作对照 —— 看 t 被抬高了多少）
 *   ② **逐日截面 IC**（每个交易日对当日成员算一次 Spearman，再对天求均值 / t；D≈639 独立日）
 *   三套因变量：
 *     cc    = c[T]/c[T-1]-1  全天收益
 *     gap   = o[T]/c[T-1]-1  开盘跳空
 *     intra = c[T]/o[T]-1    **开盘买入 -> 收盘卖出**（可交易的那一段；恒等式 cc = gap + intra）
 *   因子：只取 strength=1 的映射（与 picks_load.js 里 ctx.usONR 的生产定义一致）
 *
 * 用法: node --max-old-space-size=4096 tools/dev/_cross_asset_daily_ic.js
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "data");

/* -- 统计 -- */
function rankArr(a) {
  const idx = a.map((v, i) => ({ v, i })).sort((x, y) => x.v - y.v);
  const r = new Array(a.length);
  let i = 0;
  while (i < idx.length) {
    let j = i; while (j < idx.length && idx[j].v === idx[i].v) j++;
    const avg = (i + j - 1) / 2 + 1;
    for (let k = i; k < j; k++) r[idx[k].i] = avg;
    i = j;
  }
  return r;
}
function spearman(x, y) {
  const n = x.length; if (n < 5) return { ic: NaN, t: NaN };
  const rx = rankArr(x), ry = rankArr(y);
  let sxy = 0, sx = 0, sy = 0, sx2 = 0, sy2 = 0;
  for (let i = 0; i < n; i++) { sxy += rx[i] * ry[i]; sx += rx[i]; sy += ry[i]; sx2 += rx[i] * rx[i]; sy2 += ry[i] * ry[i]; }
  const num = n * sxy - sx * sy, den = Math.sqrt((n * sx2 - sx * sx) * (n * sy2 - sy * sy));
  if (den === 0) return { ic: 0, t: 0 };
  const rho = num / den, r2 = rho * rho;
  return { ic: rho, t: r2 >= 1 ? 0 : rho * Math.sqrt((n - 2) / (1 - r2)) };
}
/* 对「每日一个 IC」的序列求均值与 t（D = 天数，独立日观测） */
function dailyICStats(perDay) {
  const v = perDay.filter(x => isFinite(x));
  const D = v.length;
  if (D < 10) return { D, meanIC: NaN, t: NaN, windows: 0, h1: NaN, h2: NaN, same: "N/A" };
  const mu = v.reduce((a, b) => a + b, 0) / D;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mu) * (b - mu), 0) / (D - 1));
  const t = sd > 0 ? mu / (sd / Math.sqrt(D)) : 0;
  const mid = Math.floor(D / 2);
  const m1 = v.slice(0, mid).reduce((a, b) => a + b, 0) / mid;
  const m2 = v.slice(mid).reduce((a, b) => a + b, 0) / (D - mid);
  const same = (m1 > 0 && m2 > 0) || (m1 < 0 && m2 < 0) ? "同号" : "反号";
  return { D, meanIC: mu, t, sd, windows: D, h1: m1, h2: m2, same };
}

(async function main() {
  /* -- 数据 -- */
  const barsSrc = fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8");
  const sb = {}; vm.createContext(sb);
  vm.runInContext(barsSrc + ";this.DATES_LONG=DATES_LONG;this.DAILY_BARS_LONG=DAILY_BARS_LONG;", sb);
  const DATES = sb.DATES_LONG, BARS = sb.DAILY_BARS_LONG;

  const usSrc = fs.readFileSync(path.join(DATA, "us_data.js"), "utf8");
  const usb = {}; vm.createContext(usb);
  vm.runInContext(usSrc + ";this.US_MAP=US_MAP;", usb);
  const US_MAP = usb.US_MAP;

  /* A股 -> strength=1 的美股代码（与生产 ctx.usONR 同定义） */
  const aToUs1 = {};
  for (const uc of Object.keys(US_MAP)) {
    for (const it of ((US_MAP[uc] || {}).items || [])) {
      if (it[2] !== 1) continue;
      const ac = it[0];
      if (!BARS[ac]) continue;
      (aToUs1[ac] = aToUs1[ac] || []).push(uc);
    }
  }
  const codes = Object.keys(aToUs1);
  console.log("=== 数据 ===");
  console.log("  A股 " + Object.keys(BARS).length + " 只 / " + DATES.length + " 天；strength=1 映射覆盖 " + codes.length + " 只");

  /* 美股收盘（cross_us 回填） */
  const crossDir = path.join(DATA, "cross_us");
  const files = fs.readdirSync(crossDir).filter(f => /^\d{8}\.json$/.test(f)).sort();
  const usClose = {};   /* YYYYMMDD -> { usCode: close } */
  const need = new Set();
  codes.forEach(c => aToUs1[c].forEach(u => need.add(u)));
  const lastKey = DATES[DATES.length - 1].replace(/-/g, "");
  for (const f of files) {
    const dk = f.slice(0, 8);
    if (dk < "20240201" || dk > lastKey) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(crossDir, f), "utf8"));
      const e = {};
      need.forEach(u => { if (raw.stocks && raw.stocks[u] && raw.stocks[u].c != null) e[u] = raw.stocks[u].c; });
      if (Object.keys(e).length) usClose[dk] = e;
    } catch (err) { /* 单份坏了不影响其余 */ }
  }
  const usDates = Object.keys(usClose).sort();
  console.log("  cross_us: " + usDates.length + " 天（" + usDates[0] + " ~ " + usDates[usDates.length - 1] + "）");
  function usRetBefore(dk) {
    let lo = 0, hi = usDates.length - 1, best = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (usDates[m] < dk) { best = m; lo = m + 1; } else hi = m - 1; }
    if (best <= 0) return null;
    return { cur: usClose[usDates[best]], prev: usClose[usDates[best - 1]] };
  }

  /* -- 逐日截面 -- */
  const DEPS = ["cc", "gap", "intra"];
  const perDay = { cc: [], gap: [], intra: [] };
  const pooled = { cc: { f: [], r: [] }, gap: { f: [], r: [] }, intra: { f: [], r: [] } };
  let namesTotal = 0, days = 0;

  for (let t = 1; t < DATES.length; t++) {
    const dk = DATES[t].replace(/-/g, "");
    const snap = usRetBefore(dk);
    if (!snap) continue;
    const F = [], C = [], G = [], I = [];
    for (const code of codes) {
      const b = BARS[code];
      if (!b || !Array.isArray(b.c) || b.c.length !== DATES.length) continue;
      const c = b.c, o = b.o;
      if (!(c[t] > 0) || !(c[t - 1] > 0)) continue;
      /* 因子 = strength=1 对应美股 T-1 涨跌幅均值 */
      const vs = [];
      aToUs1[code].forEach(u => {
        const a = snap.cur[u], p = snap.prev[u];
        if (a != null && p != null && p > 0) vs.push(a / p - 1);
      });
      if (!vs.length) continue;
      const f = vs.reduce((x, y) => x + y, 0) / vs.length;
      const hasO = Array.isArray(o) && o[t] > 0;
      F.push(f);
      C.push(c[t] / c[t - 1] - 1);
      G.push(hasO ? o[t] / c[t - 1] - 1 : NaN);
      I.push(hasO ? c[t] / o[t] - 1 : NaN);
    }
    if (F.length < 5) continue;
    days++;
    namesTotal += F.length;
    perDay.cc.push(spearman(F, C).ic);
    const okG = G.every(x => isFinite(x));
    const okI = I.every(x => isFinite(x));
    if (okG) perDay.gap.push(spearman(F, G).ic);
    if (okI) perDay.intra.push(spearman(F, I).ic);
    pooled.cc.f.push(...F); pooled.cc.r.push(...C);
    if (okG) { pooled.gap.f.push(...F); pooled.gap.r.push(...G); }
    if (okI) { pooled.intra.f.push(...F); pooled.intra.r.push(...I); }
  }
  console.log("  有效截面 " + days + " 天，日均成员 " + (namesTotal / Math.max(days, 1)).toFixed(1) + " 只");

  /* -- 输出 -- */
  const DEPNOTE = {
    cc: "全天收益 c[T]/c[T-1]-1",
    gap: "开盘跳空 o[T]/c[T-1]-1",
    intra: "开盘买->收盘卖 c[T]/o[T]-1（可交易的那一段）"
  };
  console.log("\n=== 口径1 池化 IC（旧读数，伪重复 => t 虚高，仅作对照）===");
  for (const dep of DEPS) {
    const s = spearman(pooled[dep].f, pooled[dep].r);
    console.log("  " + dep.padEnd(6) + " " + DEPNOTE[dep].padEnd(40) + " IC=" + s.ic.toFixed(4) + "  t=" + s.t.toFixed(2) + "  n=" + pooled[dep].f.length);
  }

  console.log("\n=== 口径2 逐日截面 IC —— 诚实口径（D 个独立日观测）===");
  const verdict = [];
  for (const dep of DEPS) {
    const s = dailyICStats(perDay[dep]);
    const ok = s.meanIC > 0 && s.D >= 12 && s.same === "同号" && Math.abs(s.t) >= 2;
    if (ok) verdict.push(dep);
    console.log("  " + dep.padEnd(6) + " 日均 IC=" + (isFinite(s.meanIC) ? s.meanIC.toFixed(4) : "—") +
      "  t=" + (isFinite(s.t) ? s.t.toFixed(2) : "—") +
      "  D=" + s.D + "  IC标准差=" + (isFinite(s.sd) ? s.sd.toFixed(3) : "—") +
      "  半段=" + s.same + "(" + (isFinite(s.h1) ? s.h1.toFixed(4) : "—") + "/" + (isFinite(s.h2) ? s.h2.toFixed(4) : "—") + ")" +
      (ok ? "  ★过线" : ""));
  }
  console.log("\n判据（IC>0 且 D>=12 且 两半段同号 且 |t|>=2）：" + (verdict.length ? verdict.join(", ") + " 过线" : "无"));
  console.log("\n完成。");
})();
