#!/usr/bin/env node
/* =============================================================================
 * _futures_metal_oil_study.js — 期货隔夜 → 次日 A股 联动（★ 只做 黄金/白银/原油）
 *
 * 品种（6 个）：
 *   COMEX黄金(GC) / COMEX白银(SI) / NYMEX原油(CL)  ← GlobalFuturesService（`_probe_sina_global_fut.js` 实测可用）
 *   上期黄金(AU0) / 上期白银(AG0) / 上期原油(SC0)  ← InnerFuturesNewService
 *   ⚠ OuterFuturesNewService 对所有 symbol 回 `__ERROR:3`（实测），故海外盘必须走 GlobalFuturesService。
 *
 * 因子（严格无前视）：factor[T] = 该 A 股所映射期货中，**日期严格 < A股T日** 的最大期货日的涨跌幅
 *   （多品种映射取等权均值；strength=1 / strength=2 分别合成）
 *
 * 因变量（用户目标写的是"→ 次日 A股**开盘**"，故两个都测）：
 *   gap = o[T] / c[T-1] - 1   ← 开盘跳空（隔夜因子最该解释的那个）
 *   cc  = c[T] / c[T-1] - 1   ← 全天收益（与既有两个跨资产研究同口径，可比）
 *
 * ── 为什么必须有三套口径（★ 本脚本最重要的一段）────────────────────────────
 *   ① 池化 IC：把 (日×股) 全铺平算 Spearman。**同一商品的股票在同一天拿到同一个因子值**
 *      ⇒ 68 只股票 × 639 天 = 4 万条"样本"其实只有 639 个独立因子观测 ⇒ **伪重复**，
 *      t 被系统性抬高。**只作参照，不作判据。**
 *   ② 逐日篮子时序 IC：每个商品建一个等权篮子，算「期货隔夜涨跌 → 篮子次日 gap/cc」的
 *      日级 Spearman（D≈639 个独立观测）+ 非重叠 t。**这才是这种信号的诚实口径。**
 *      ⚠ 单商品因子**日内没有横截面差异** ⇒ 它本质是**板块/商品择时**，不是选股因子。
 *   ③ 前视对照：把因子换成"最大期货日 < T+1"（即允许含 T 自己的期货 bar）——
 *      若 ③ 远高于 ②，说明信号主要来自 T 当天的期货（=前视）；本脚本的 ② 用严格 <T。
 *
 * 判据（沿用 gate_candidates.CRITERIA，事前写死）：IC > 0 ∧ 非重叠窗口 ≥ 12 ∧ 两半段同号 ∧ 非重叠 |t| ≥ 2
 *
 * 用法: node --max-old-space-size=4096 tools/dev/_futures_metal_oil_study.js
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const https = require("https");

const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "data");
const HEADERS = { "Referer": "https://finance.sina.com.cn/", "User-Agent": "Mozilla/5.0" };

const COMMODITIES = [
  { key: "gold",   label: "黄金", fut: ["hf_GC", "nf_AU0"] },
  { key: "silver", label: "白银", fut: ["hf_SI", "nf_AG0"] },
  { key: "oil",    label: "原油", fut: ["hf_CL", "nf_SC0"] }
];
const FUT_SPEC = {
  hf_GC: { commodity: "gold",   market: "global", sym: "GC"  },
  hf_SI: { commodity: "silver", market: "global", sym: "SI"  },
  hf_CL: { commodity: "oil",    market: "global", sym: "CL"  },
  nf_AU0:{ commodity: "gold",   market: "inner",  sym: "AU0" },
  nf_AG0:{ commodity: "silver", market: "inner",  sym: "AG0" },
  nf_SC0:{ commodity: "oil",    market: "inner",  sym: "SC0" }
};
const COM_LABEL = { gold: "黄金", silver: "白银", oil: "原油" };

const GLOBAL_EP = s => `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=${s}&num=9999`;
const INNER_EP  = s => `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/InnerFuturesNewService.getDailyKLine?symbol=${s}&num=9999`;

function get(url, timeoutMs) {
  return new Promise(resolve => {
    const req = https.get(url, { headers: HEADERS, timeout: timeoutMs || 25000 }, res => {
      let d = ""; res.on("data", c => (d += c));
      res.on("end", () => resolve({ status: res.statusCode, body: d }));
    });
    req.on("error", e => resolve({ error: e.message }));
    req.on("timeout", () => { req.destroy(); resolve({ error: "timeout" }); });
  });
}
function parseJsonp(body) {
  const m = String(body || "").match(/(\[[\s\S]*\])\s*\)\s*;?\s*$/);
  if (!m) return null;
  try { const a = JSON.parse(m[1]); return Array.isArray(a) ? a : null; } catch (e) { return null; }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchFut(futCode, tries) {
  const spec = FUT_SPEC[futCode];
  const url = spec.market === "global" ? GLOBAL_EP(spec.sym) : INNER_EP(spec.sym);
  for (let a = 0; a < (tries || 3); a++) {
    const r = await get(url);
    if (!r.error) {
      const arr = parseJsonp(r.body);
      if (arr && arr.length) {
        const out = {};
        for (const b of arr) {
          const d = String((b && (b.date || b.d)) || "").replace(/[-/]/g, "").slice(0, 8);
          const c = parseFloat(b && (b.close != null ? b.close : b.c));
          if (d.length === 8 && isFinite(c) && c > 0) out[d] = c;
        }
        const keys = Object.keys(out).sort();
        if (keys.length) return { futCode, closes: out, n: keys.length, from: keys[0], to: keys[keys.length - 1] };
      }
      return { futCode, error: "响应无有效数组" };
    }
    await sleep(800);
  }
  return { futCode, error: "重试耗尽" };
}

/* ── 统计 ── */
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
/* 逐日序列：日 IC = 整段 Spearman；非重叠 t = 每 h 天取一格再算 */
function seriesStats(f, r, h) {
  const n = f.length;
  if (n < 10) return { n, ic: NaN, icIndep: NaN, tIndep: NaN, windows: 0, h1: NaN, h2: NaN, same: "N/A" };
  const { ic } = spearman(f, r);
  const fi = [], ri = [];
  for (let i = 0; i + h - 1 < n; i += h) { fi.push(f[i]); ri.push(r[i]); }
  const ind = spearman(fi, ri);
  const mid = Math.floor(n / 2);
  const a = spearman(f.slice(0, mid), r.slice(0, mid));
  const b = spearman(f.slice(mid), r.slice(mid));
  const same = (a.ic > 0 && b.ic > 0) || (a.ic < 0 && b.ic < 0) ? "✓" : "✗";
  return { n, ic, icIndep: ind.ic, tIndep: ind.t, windows: fi.length, h1: a.ic, h2: b.ic, same };
}

(async function main() {
  /* ── 1. A 股日线 ── */
  const barsSrc = fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8");
  const sb = {}; vm.createContext(sb);
  vm.runInContext(barsSrc + ";this.DATES_LONG=DATES_LONG;this.DAILY_BARS_LONG=DAILY_BARS_LONG;", sb);
  const DATES = sb.DATES_LONG, BARS = sb.DAILY_BARS_LONG;
  console.log("=== 数据 ===");
  console.log(`  A股: ${Object.keys(BARS).length} 只 / ${DATES.length} 天 (${DATES[0]} ~ ${DATES[DATES.length - 1]})`);

  /* ── 2. futMap → A股映射（只留 6 个品种）── */
  const futSrc = fs.readFileSync(path.join(DATA, "futures_data.js"), "utf8");
  const fsb = {}; vm.createContext(fsb);
  vm.runInContext(futSrc + ";this.FUT_MAP=FUT_MAP;", fsb);
  const FUT_MAP = fsb.FUT_MAP;

  const aMap = {};          /* code → { s1:[fc], s2:[fc], byCom:{gold:[fc]…} } */
  let pairN = 0;
  for (const fc of Object.keys(FUT_SPEC)) {
    const info = FUT_MAP[fc];
    if (!info) { console.log(`  ⚠ futMap 缺 ${fc}`); continue; }
    for (const it of (info.items || [])) {
      const code = it[0], strength = it[2];
      if (!BARS[code]) continue;
      if (!aMap[code]) aMap[code] = { s1: [], s2: [], byCom: {} };
      const bk = strength === 1 ? aMap[code].s1 : aMap[code].s2;
      if (bk.indexOf(fc) < 0) bk.push(fc);
      const ck = FUT_SPEC[fc].commodity;
      (aMap[code].byCom[ck] = aMap[code].byCom[ck] || []);
      if (aMap[code].byCom[ck].indexOf(fc) < 0) aMap[code].byCom[ck].push(fc);
      pairN++;
    }
  }
  const mappedCodes = Object.keys(aMap);
  console.log(`  品种: ${Object.keys(FUT_SPEC).join(", ")}`);
  console.log(`  映射: ${pairN} 对 / ${mappedCodes.length} 只 A 股 (${(mappedCodes.length / Object.keys(BARS).length * 100).toFixed(1)}%)` +
    `  | 金 ${mappedCodes.filter(c => aMap[c].byCom.gold).length} 银 ${mappedCodes.filter(c => aMap[c].byCom.silver).length} 油 ${mappedCodes.filter(c => aMap[c].byCom.oil).length}`);
  /* 每个商品的篮子成员 */
  const baskets = {};
  COMMODITIES.forEach(cm => { baskets[cm.key] = mappedCodes.filter(c => aMap[c].byCom[cm.key]); });

  /* ── 3. 拉期货日K ── */
  console.log("\n=== 拉期货日K（海外走 GlobalFuturesService）===");
  const futCloses = {}, futDates = {};
  for (const fc of Object.keys(FUT_SPEC)) {
    const r = await fetchFut(fc);
    if (r.error) { console.log(`  ✗ ${fc} (${COM_LABEL[FUT_SPEC[fc].commodity]}/${FUT_SPEC[fc].market} symbol=${FUT_SPEC[fc].sym}) → ${r.error}`); continue; }
    futCloses[fc] = r.closes; futDates[fc] = Object.keys(r.closes).sort();
    console.log(`  ✓ ${fc} (${COM_LABEL[FUT_SPEC[fc].commodity]}/${FUT_SPEC[fc].market} symbol=${FUT_SPEC[fc].sym}) → ${r.n} bars (${r.from} ~ ${r.to})`);
    await sleep(400);
  }
  /* 找「日期 < dk」的最大期货日的涨跌幅（严格无前视） */
  function futRetBefore(fc, dk) {
    const ds = futDates[fc]; if (!ds) return null;
    let lo = 0, hi = ds.length - 1, best = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (ds[m] < dk) { best = m; lo = m + 1; } else hi = m - 1; }
    if (best <= 0) return null;
    const c1 = futCloses[fc][ds[best]], c2 = futCloses[fc][ds[best - 1]];
    if (!(c1 > 0) || !(c2 > 0)) return null;
    return c1 / c2 - 1;
  }
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  function comFactor(code, ck, dk) {
    const list = aMap[code].byCom[ck]; if (!list) return null;
    const vs = []; list.forEach(fc => { const v = futRetBefore(fc, dk); if (v != null) vs.push(v); });
    return vs.length ? mean(vs) : null;
  }

  /* ── 4. 池化口径（伪重复，仅参照）── */
  const periods = [1, 3, 5, 10];
  const DEP = ["gap", "cc", "intra"];
  const GLIST = ["all", "s1", "s2", "gold", "silver", "oil"];
  const GLABEL = { all: "全样本", s1: "strength=1", s2: "strength=2", gold: "黄金", silver: "白银", oil: "原油" };
  const pooled = {};
  GLIST.forEach(g => { pooled[g] = {}; DEP.forEach(d => { pooled[g][d] = {}; periods.forEach(h => (pooled[g][d][h] = { f: [], r: [] })); }); });

  /* ── 5. 逐日篮子（诚实口径）+ 前视对照 ──
   * ★ 必须**先按日聚合成篮子均值**再算 IC：把 (股×日) 直接铺平就是把同一个因子值复制 N 遍
   *   ⇒ 伪重复、t 虚高。本脚本初版踩过这个坑（黄金篮子 n=4473 = 7只×639天，t 虚高到 28）。
   *   现在 dayMap 按 t 分桶，聚合后才进 daily（n 应 ≈ 交易日数）。 */
  const dayMap = {};   /* ck → dep → h → { t: { f:[], r:[], fLook:[], rLook:[] } } */
  COMMODITIES.forEach(cm => {
    dayMap[cm.key] = {};
    DEP.forEach(d => { dayMap[cm.key][d] = {}; periods.forEach(h => (dayMap[cm.key][d][h] = {})); });
  });
  function bucket(ck, dep, h, t) {
    const m = dayMap[ck][dep][h];
    if (!m[t]) m[t] = { f: [], r: [], fLook: [], rLook: [] };
    return m[t];
  }

  for (const code of mappedCodes) {
    const b = BARS[code];
    if (!b || !Array.isArray(b.c) || b.c.length !== DATES.length) continue;
    const c = b.c, o = b.o;
    const hasOHLC = Array.isArray(o) && o.length === c.length;
    const info = aMap[code];

    for (let t = 1; t < DATES.length; t++) {
      if (!(c[t] > 0) || !(c[t - 1] > 0)) continue;
      const dk = DATES[t].replace(/-/g, "");
      const dkNext = (t + 1 < DATES.length) ? DATES[t + 1].replace(/-/g, "") : null;

      const vS1 = info.s1.length ? mean(info.s1.map(fc => futRetBefore(fc, dk)).filter(v => v != null)) : null;
      const vS2 = info.s2.length ? mean(info.s2.map(fc => futRetBefore(fc, dk)).filter(v => v != null)) : null;
      const allV = [vS1, vS2].filter(v => v != null);
      const vAll = allV.length ? mean(allV) : null;
      if (vAll == null) continue;
      const perCom = {};
      COMMODITIES.forEach(cm => { const v = comFactor(code, cm.key, dk); if (v != null) perCom[cm.key] = v; });

      const gapRet = (hasOHLC && o[t] > 0) ? o[t] / c[t - 1] - 1 : null;

      for (const h of periods) {
        const ei = t + h - 1;
        if (ei >= c.length || !(c[ei] > 0)) continue;
        const ccRet = c[ei] / c[t - 1] - 1;
        /* ★ intra = 开盘买入、持有 h 天到收盘 —— **这才是可交易的那一段**。
         *   恒等式：cc = gap + intra ⇒ 若 gap 已被期货充分解释而 intra 无预测力，
         *   说明"信息已经在开盘价里"，不是 alpha。 */
        const intraRet = (hasOHLC && o[t] > 0) ? c[ei] / o[t] - 1 : null;
        const depR = { gap: gapRet, cc: ccRet, intra: intraRet };
        const put = (g, v) => {
          if (v == null) return;
          DEP.forEach(dp => {
            const rv = depR[dp];
            if (rv == null) return;
            pooled[g][dp][h].f.push(v); pooled[g][dp][h].r.push(rv);
          });
        };
        put("all", vAll); put("s1", vS1); put("s2", vS2);
        COMMODITIES.forEach(cm => put(cm.key, perCom[cm.key]));

        /* 逐日篮子：按 t 分桶（聚合在循环之后统一做） */
        COMMODITIES.forEach(cm => {
          const v = perCom[cm.key]; if (v == null) return;
          const vLook = dkNext ? comFactor(code, cm.key, dkNext) : null;
          const put2 = (dep, rv) => {
            if (rv == null) return;
            const bk = bucket(cm.key, dep, h, t);
            bk.f.push(v); bk.r.push(rv);
            if (vLook != null) { bk.fLook.push(vLook); bk.rLook.push(rv); }
          };
          put2("gap", gapRet);
          put2("cc", ccRet);
          put2("intra", intraRet);
        });
      }
    }
  }

  /* ── 5b. 聚合成日级序列（每个交易日一条篮子均值；n 应 ≈ 交易日数）── */
  const daily = {};
  COMMODITIES.forEach(cm => {
    daily[cm.key] = {};
    DEP.forEach(d => {
      daily[cm.key][d] = {};
      periods.forEach(h => {
        const m = dayMap[cm.key][d][h];
        const ts = Object.keys(m).map(Number).sort((a, b) => a - b);
        const S = { f: [], r: [], fLook: [], rLook: [] };
        ts.forEach(t => {
          const cell = m[t];
          S.f.push(mean(cell.f));
          S.r.push(mean(cell.r));
          if (cell.fLook.length && cell.rLook.length) { S.fLook.push(mean(cell.fLook)); S.rLook.push(mean(cell.rLook)); }
        });
        daily[cm.key][d][h] = S;
      });
    });
  });

  /* ── 6. 输出：池化（参照）── */
  console.log("\n╔══════════════════════════════════════════════════════════════════════╗");
  console.log("║ 口径① 池化 IC —— ⚠ 伪重复（同商品股票同一天共用一个因子值），仅参照  ║");
  console.log("╚══════════════════════════════════════════════════════════════════════╝");
  for (const d of DEP) {
    console.log(`\n── 因变量 ${d === "gap" ? "gap = o[T]/c[T-1]-1（次日开盘跳空）" : "cc = c[T]/c[T-1]-1（次日全天）"} ──`);
    for (const g of GLIST) {
      const line = periods.map(h => {
        const s = seriesStats(pooled[g][d][h].f, pooled[g][d][h].r, h);
        return isFinite(s.ic) ? `${h}日 IC=${s.ic.toFixed(3)}(t=${s.tIndep.toFixed(1)},w=${s.windows})` : `${h}日 —`;
      }).join("  ");
      console.log(`  ${GLABEL[g].padEnd(11)} ${line}`);
    }
  }

  /* ── 7. 输出：逐日篮子（诚实口径）── */
  console.log("\n╔══════════════════════════════════════════════════════════════════════╗");
  console.log("║ 口径② 逐日篮子时序 IC —— ★ 诚实口径（D≈639 独立日观测）            ║");
  console.log("║   ⚠ 单商品因子日内无横截面差异 ⇒ 这是「板块/商品择时」不是「选股」    ║");
  console.log("╚══════════════════════════════════════════════════════════════════════╝");
  const verdicts = [];
  for (const cm of COMMODITIES) {
    console.log(`\n【${cm.label}】篮子 ${baskets[cm.key].length} 只: ${baskets[cm.key].map(c => (BARS[c] ? "" : "") + c).join(",")}`);
    for (const d of DEP) {
      for (const h of periods) {
        if (d === "gap" && h > 1) continue;      /* gap 只在 h=1 有意义 */
        const S = daily[cm.key][d][h];
        const s = seriesStats(S.f, S.r, h);
        if (!isFinite(s.ic)) continue;
        const ok = s.icIndep > 0 && s.windows >= 12 && s.same === "✓" && Math.abs(s.tIndep) >= 2;
        if (ok) verdicts.push(`${cm.label}/${d}/${h}日`);
        /* 前视对照 */
        const sl = S.fLook.length >= 10 ? seriesStats(S.fLook, S.rLook, h) : null;
        const dL = sl && isFinite(sl.icIndep) ? sl.icIndep : NaN;
        console.log(`  ${d}/${String(h).padStart(2)}日  IC=${s.ic.toFixed(4)}  非重叠 IC=${s.icIndep.toFixed(4)} t=${s.tIndep.toFixed(2)} 窗口=${s.windows} n=${s.n} 半段=${s.same}(${s.h1.toFixed(3)}/${s.h2.toFixed(3)})  ${ok ? "★过线" : ""}` +
          (isFinite(dL) ? `  | 前视对照 IC=${dL.toFixed(4)}（应≈或更低才正常）` : ""));
      }
    }
  }

  /* ── 8. 判据汇总 ── */
  console.log("\n══════ 判据汇总（★ 以口径②为准；IC>0 ∧ 窗口≥12 ∧ 两半段同号 ∧ 非重叠|t|≥2）══════");
  if (verdicts.length) verdicts.forEach(v => console.log("  ★ " + v));
  else console.log("  无任何商品/因变量/期限过线");
  console.log("\n完成。");
})();
