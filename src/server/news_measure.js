#!/usr/bin/env node
/* =============================================================================
 * news_measure.js — 消息面 → 收益 测量台（E0 因子：先测量、再上线）
 *
 * 回答的问题：AI 写的消息面（sentiment/impact/confidence）能不能预测次日/后续收益？
 * 这是把消息面从「并列层」升级为「参与排序的因子」之前的**唯一门槛**（见 ai_news_agent.md §5、
 * methodology.md §10）：news_archive.js 攒够 ≥60 个交易日存档后，用本脚本量 IC / 方向 / 显著性；
 * 过了才谈得上上线。在那之前，任何「消息面导致收益」的说法都只能是 E0。
 *
 * 输入：news/YYYYMMDD.json（news_archive.js 逐日冻结）+ daily_bars_long.js（DATES_LONG + DAILY_BARS_LONG）。
 *
 * 信号编码（**预注册**，不做网格搜索、不在同一段数据上调参）：
 *   s = sign(sentiment) × impactWeight(impact) × confidence（缺省 0.5）
 *   sign：bull=+1 / bear=-1 / neutral=0；impactWeight：high=1.0 / mid=0.6 / low=0.3。
 *
 * 收益口径（与 picks_core.panelDays 的 f+h 一致）：
 *   ret(H)  = c[i+H] / c[i] − 1（消息日收盘 → H 日后收盘，close-to-close，×100%）
 *   excess(H) = ret(H) − 当日全池均值（减市场共同走势，与项目「池内超额」同口径）
 *   ⚠ 执行上仍是「次日开盘入场」（entryOpenAt 那套）；本脚本先量**毛方向**，四关里的
 *     「本」（有效价差是否盖过 0.3% 往返成本）在样本足够后另算，别在这里混。
 *
 * 输出（每个 H）：n / 多头均值 / 空头均值 / 多空价差 / rankIC / 近似 t / 命中率，
 *   另报**按日归并的非重叠 rankIC**（每天坍缩成一个点，防同日多条消息互相吹显著性）。
 * 用法：
 *   node news_measure.js                # 读 news/ 全量存档
 *   node news_measure.js --dir news --min-days 60
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const FR = require("../shared/fresh_require.js");   // 数据文件走新鲜读取（daily_bars_long 是收盘链产物）

const DIR = __dirname;
const HORIZONS = [1, 3, 5, 10, 20];
const MIN_DAYS = 60;   // 与 news_archive.GATE_DAYS 一致：≥60 个交易日才谈得上「可判」
const MIN_N = 8;       // rankIC 的最小样本（与 picks_core.rankIC 一致：n<8 返回 null）

const args = process.argv.slice(2);
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const num = (n, d) => { const x = parseInt(val(n, String(d)), 10); return isNaN(x) ? d : x; };

/* ---------- 信号编码（预注册） ---------- */
function signalOf(x) {
  const sign = x.sentiment === "bull" ? 1 : (x.sentiment === "bear" ? -1 : 0);
  const w = x.impact === "high" ? 1.0 : (x.impact === "mid" ? 0.6 : 0.3);
  const conf = (typeof x.confidence === "number" && x.confidence >= 0 && x.confidence <= 1) ? x.confidence : 0.5;
  return sign * w * conf;
}

/* ---------- 排名 / rankIC（Spearman，并列取平均秩，与 picks_core 同一实现） ---------- */
function avgRanks(vals) {
  const n = vals.length, idx = vals.map((v, i) => ({ i: i, v: v })).sort((a, b) => a.v - b.v);
  const r = new Array(n);
  let k = 0;
  while (k < n) {
    let j = k;
    while (j + 1 < n && idx[j + 1].v === idx[k].v) j++;
    const avg = (k + j) / 2 + 1;
    for (let t = k; t <= j; t++) r[idx[t].i] = avg;
    k = j + 1;
  }
  return r;
}
function rankIC(pairs) {
  const n = pairs.length;
  if (n < MIN_N) return null;
  if (new Set(pairs.map(p => p[0])).size < 2) return null;   // 常数因子
  const xr = avgRanks(pairs.map(p => p[0])), yr = avgRanks(pairs.map(p => p[1]));
  const m = (n + 1) / 2;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xr[i] - m, dy = yr[i] - m; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}
/* Spearman 显著性近似：t = r·√((n−2)/(1−r²))，df = n−2。**不是**项目的非重叠口径，
 * 只作第一眼的量级参考；真正的「四关/留出」要等样本足够后另跑（见 methodology.md）。 */
function spearmanT(ic, n) {
  if (ic == null || n <= 2 || Math.abs(ic) >= 1) return null;
  return ic * Math.sqrt((n - 2) / (1 - ic * ic));
}

/* ---------- 读逐日存档 ---------- */
function loadArchives(dir) {
  const sub = path.join(dir || DIR, "news");
  let files = [];
  try { files = fs.readdirSync(sub).filter(f => /^\d{8}\.json$/.test(f)).sort(); } catch (e) { return { days: 0, items: [] }; }
  const items = [];
  files.forEach(f => {
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(sub, f), "utf8"));
      (rec.items || []).forEach(x => {
        if (!x || !x.code || !x.date) return;
        items.push({
          code: String(x.code), date: String(x.date).slice(0, 10),
          sentiment: x.sentiment === "bull" || x.sentiment === "bear" ? x.sentiment : "neutral",
          impact: ["high", "mid", "low"].indexOf(x.impact) >= 0 ? x.impact : "mid",
          confidence: x.confidence, signal: signalOf(x)
        });
      });
    } catch (e) { /* 单份损坏不影响其余 */ }
  });
  return { days: files.length, items: items };
}

/* ---------- 主测量（**同步**，只读 news/ + daily_bars_long） ---------- */
function measure(dir, opts) {
  const o = opts || {};
  const bars = o.bars || FR.freshRequire("./daily_bars_long.js");
  const dates = o.dates || bars.DATES_LONG || [];
  const DB = o.db || bars.DAILY_BARS_LONG || {};
  const codes = Object.keys(DB);
  const di = {};
  dates.forEach((d, i) => { di[d] = i; });
  const arch = loadArchives(dir);
  const hs = (o.horizons || HORIZONS).slice().sort((a, b) => a - b);

  const out = {
    gate: { days: arch.days, minDays: o.minDays != null ? o.minDays : MIN_DAYS },
    horizons: hs,
    items: arch.items.length,
    byH: {},
    note: "信号 s = sign(bull+1/bear−1/neutral0)×impact(high1/mid0.6/low0.3)×confidence(缺省0.5)；" +
      "收益 close-to-close c[i+H]/c[i]−1；excess=减当日全池均值。E0：本脚本只测量，不改任何分数/名单。"
  };

  /* 需要的日期下标集合（去重） */
  const needIdx = new Set();
  arch.items.forEach(x => { const i = di[x.date]; if (i != null) needIdx.add(i); });
  const idxList = Array.from(needIdx).sort((a, b) => a - b);

  hs.forEach(h => {
    /* 预计算当日全池均值（每个需要的日期下标一次），避免逐条重扫 792 只 */
    const poolMean = {};
    idxList.forEach(i => {
      let sum = 0, cn = 0;
      for (let k = 0; k < codes.length; k++) {
        const cc = DB[codes[k]] && DB[codes[k]].c;
        if (Array.isArray(cc) && i + h <= cc.length - 1 && cc[i] > 0) { sum += (cc[i + h] / cc[i] - 1) * 100; cn++; }
      }
      poolMean[i] = cn ? sum / cn : 0;
    });

    const rows = [];
    arch.items.forEach(x => {
      const i = di[x.date];
      if (i == null) return;
      const c = DB[x.code] && DB[x.code].c;
      if (!Array.isArray(c) || i + h > c.length - 1 || c[i] <= 0) return;
      const ret = (c[i + h] / c[i] - 1) * 100;
      rows.push({ date: x.date, code: x.code, signal: x.signal, sentiment: x.sentiment, ret: ret, excess: ret - (poolMean[i] || 0) });
    });

    const n = rows.length;
    const bull = rows.filter(r => r.sentiment === "bull");
    const bear = rows.filter(r => r.sentiment === "bear");
    const mean = a => a.length ? a.reduce((s, r) => s + r.excess, 0) / a.length : null;
    const bullMean = mean(bull), bearMean = mean(bear), allMean = mean(rows);
    const spread = (bullMean != null && bearMean != null) ? bullMean - bearMean : null;
    const ic = rankIC(rows.map(r => [r.signal, r.excess]));
    const hit = bull.length ? bull.filter(r => r.excess > 0).length / bull.length : null;

    /* 按日归并的非重叠 rankIC（每天坍缩成一个点，防同日多条消息互相吹显著性） */
    const byDay = {};
    rows.forEach(r => { (byDay[r.date] = byDay[r.date] || []).push(r); });
    const dayPairs = Object.keys(byDay).map(d => {
      const rs = byDay[d];
      const ms = rs.reduce((s, r) => s + r.signal, 0) / rs.length;
      const me = rs.reduce((s, r) => s + r.excess, 0) / rs.length;
      return [ms, me];
    });
    const icDay = rankIC(dayPairs);

    out.byH[h] = {
      n: n, bullN: bull.length, bearN: bear.length, days: Object.keys(byDay).length,
      allMean: allMean, bullMean: bullMean, bearMean: bearMean, spread: spread,
      ic: ic, tApprox: spearmanT(ic, n),
      icDay: icDay, tDay: spearmanT(icDay, dayPairs.length),
      hitRate: hit
    };
  });

  return out;
}

/* ---------- 诚实结论（只报事实，不替它下「有效」的因果结论） ---------- */
function verdict(m) {
  const g = m.gate;
  const L = [];
  if (g.days < g.minDays) {
    L.push("存档不足：仅 " + g.days + " 天 < " + g.minDays + " 天 → 消息面**不可判**。");
    L.push("继续按 ai_news_agent.md 每日写入 + news_archive.js 23:00 冻结，攒够 " + g.minDays + " 个交易日再来量。");
    return L;
  }
  const h = m.byH;
  let any = false;
  Object.keys(h).forEach(k => { if (h[k].n >= MIN_N) any = true; });
  if (!any) {
    L.push("样本不足：各期限有效样本均 < " + MIN_N + " 条 → 无法算 rankIC。");
    return L;
  }
  Object.keys(h).forEach(k => {
    const x = h[k];
    if (x.n < MIN_N) { L.push("H=" + k + "：样本不足（n=" + x.n + "）"); return; }
    const icTxt = x.ic == null ? "—" : (x.ic > 0 ? "+" : "") + x.ic.toFixed(3);
    const tTxt = x.tApprox == null ? "t=—" : "t=" + x.tApprox.toFixed(2);
    const spTxt = x.spread == null ? "—" : (x.spread > 0 ? "+" : "") + x.spread.toFixed(2) + "pp";
    const dir = x.spread == null ? "" : (x.spread > 0 ? "（多头>空头，与设计方向一致）" : "（多头<空头，与设计方向相反）");
    L.push("H=" + String(k).padStart(2) + "：n=" + String(x.n).padStart(3) + " 多=" + String(x.bullN).padStart(3) +
      " 空=" + String(x.bearN).padStart(3) + " 天=" + String(x.days).padStart(3) +
      " ｜ 多头超额 " + (x.bullMean == null ? "—" : (x.bullMean > 0 ? "+" : "") + x.bullMean.toFixed(2) + "%") +
      " ｜ 空头超额 " + (x.bearMean == null ? "—" : (x.bearMean > 0 ? "+" : "") + x.bearMean.toFixed(2) + "%") +
      " ｜ 价差 " + spTxt + dir +
      " ｜ rankIC " + icTxt + "（" + tTxt + "）" +
      " ｜ 非重叠IC " + (x.icDay == null ? "—" : (x.icDay > 0 ? "+" : "") + x.icDay.toFixed(3)) +
      "（" + (x.tDay == null ? "—" : x.tDay.toFixed(2)) + "）" +
      " ｜ 多头命中 " + (x.hitRate == null ? "—" : (x.hitRate * 100).toFixed(0) + "%"));
  });
  L.push("口径：excess 已减当日全池均值、未扣 0.3% 往返成本；t 为 Spearman 近似值，**不是**项目正式的非重叠留出口径。");
  L.push("转正判据（预注册，别事后调）：某期限 rankIC 方向一致、|t|≥2、多空价差盖过成本、且两半段同号，才谈得上把消息面从并列层升级为排序因子。");
  return L;
}

module.exports = { measure, loadArchives, signalOf, rankIC, avgRanks, verdict, HORIZONS, MIN_DAYS, MIN_N };

if (require.main === module) {
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**读数据之前**。 */
  const KNOWN = ["--dir", "--min-days", "--check", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/news_measure.js [--dir D] [--min-days N] [--check]"); if (_g.exit !== null) process.exit(_g.exit);
  const dir = val("--dir", DIR);
  const m = measure(dir, { minDays: num("--min-days", MIN_DAYS) });
  console.log("===== 消息面 → 收益 测量台 =====");
  console.log("存档 " + m.gate.days + " 天（门槛 " + m.gate.minDays + "）· 消息面 " + m.items + " 条 · 期限 [" + m.horizons.join("/") + "]");
  console.log(m.note);
  console.log("");
  verdict(m).forEach(l => console.log(l));
}
