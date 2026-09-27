#!/usr/bin/env node
/* =============================================================================
 * _fut_lead_study.js —— 预注册研究：**中金所股指期货能否预示次日 A股？**
 *
 * 为什么单独立档：期货层在本项目里**不进排序**（cross_core 的既有定位）。
 * 要让归档数据影响任何决策，必须先过"预注册 + 四关 + 留出"这一关 —— 本文件就是那条通道。
 * 归档本身在 data/futures_bars.js（收盘链 futuresBars 步骤），这里**只读不改**。
 *
 * ⚠️ 预注册（**先写判据，再看结果**；看完结果再改判据就等于自欺）
 *   问题：股指期货当日涨跌幅 → **次日** A股全池等权收益，是否有可验证的预示力？
 *   样本：`daily_bars_long.js` 的交易日历 × 期货日线（取交集，按日期对齐）
 *   切分：**按时间顺序** 70% 训练 / 30% 留出，留出段不参与任何选择
 *   统计量：Pearson 相关（日频，不重叠）
 *   判据（全部满足才算"过"）：
 *     ① 训练段 |t| ≥ 2（非重叠样本的 t 检验）
 *     ② 留出段相关系数与训练段**同号**
 *     ③ 留出段 |r| 不为 0（用同款 t 检验，|t| ≥ 1 即"方向未反转"的最低门槛）
 *   预期（写清以防事后编故事）：**大概率不通过** —— 若期货已领先定价，日频上不该还有免费信息。
 *   通过后的处置：仍**不得**直接进分数，只能作为"环境层强度"的证据提交人工复核。
 *
 * 用法：node archive/dev-scripts/_fut_lead_study.js
 * ==========================================================================*/
"use strict";
const path = require("path");
const fs = require("fs");
const DIR = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(DIR, "data_root.js")).DATA;
const FB = require(path.join(DIR, "src", "fetch", "futures_bars_fetch.js"));

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

function fetchText(url) {
  return new Promise((resolve, reject) => {
    const https = require("https");
    const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://finance.sina.com.cn/" }, timeout: 20000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => resolve(d));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}

/* Pearson 相关 + 斜率 t（日频、不重叠；样本量小，不做任何平滑） */
function pearson(xs, ys) {
  const n = xs.length;
  if (n < 10) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const a = xs[i] - mx, b = ys[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
  if (!(sxx > 0) || !(syy > 0)) return null;
  const r = sxy / Math.sqrt(sxx * syy);
  const t = Math.abs(r) * Math.sqrt((n - 2) / Math.max(1e-12, 1 - r * r));
  return { n: n, r: r, t: t };
}

(async () => {
  /* ① A股全池等权日收益（用长历史，与面板同一份数据） */
  const bm = require(path.join(DATA, "daily_bars_long.js"));
  const BARS = bm.DAILY_BARS_LONG || {};
  const DATES = bm.DATES_LONG || [];
  if (!DATES.length) { console.log("✗ daily_bars_long.js 没有 DATES_LONG，无法对齐日期"); process.exit(1); }
  const poolRet = {};                       /* date → 全池等权收益 */
  Object.keys(BARS).forEach(code => {
    const b = BARS[code];
    for (let i = 1; i < DATES.length; i++) {
      const a = b.c[i - 1], c = b.c[i];
      if (a == null || c == null || !(a > 0)) continue;
      const d = DATES[i];
      if (!poolRet[d]) poolRet[d] = { s: 0, n: 0 };
      poolRet[d].s += c / a - 1; poolRet[d].n++;
    }
  });
  const pool = {}; Object.keys(poolRet).forEach(d => { if (poolRet[d].n >= 100) pool[d] = poolRet[d].s / poolRet[d].n * 100; });
  console.log("A股面板：" + DATES.length + " 个交易日（" + DATES[0] + " ~ " + DATES[DATES.length - 1] + "），" +
    Object.keys(BARS).length + " 只；可用池等权收益 " + Object.keys(pool).length + " 天");

  /* ② 期货日线（现抓全历史，取与 A股日历的交集） */
  const SYMS = ["IF0", "IC0", "IM0", "IH0"];
  const fut = {};
  for (const s of SYMS) {
    let rows = null;
    try {
      rows = FB.parseKline(await fetchText("https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_" + s +
        "=/InnerFuturesNewService.getDailyKLine?symbol=" + s));
    } catch (e) { rows = null; }
    if (!rows) { console.log("  ✗ " + s + " 日线抓取失败"); continue; }
    const pct = {};
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1].c, c = rows[i].c;
      if (a > 0 && c > 0) pct[rows[i].d] = (c / a - 1) * 100;
    }
    fut[s] = pct; console.log("  ✓ " + s + " 日线 " + rows.length + " 根（" + rows[0].d + " ~ " + rows[rows.length - 1].d + "）");
  }

  /* ③ 对齐：signal = 期货当日涨跌(%)，target = **次日**池等权收益(%) */
  const CUT = 0.7;   /* 预注册：前 70% 训练 / 后 30% 留出 */
  console.log("\n===== 预注册判据：训练段 |t|≥2 ＋ 留出段同号（日频不重叠 Pearson）=====");
  console.log("品种   区间(训练/留出)      训练 n     r       t     | 留出 n     r       t     判读");
  let passN = 0;
  for (const s of SYMS) {
    if (!fut[s]) continue;
    const xs = [], ys = [];
    for (let i = 1; i < DATES.length; i++) {
      const dPrev = DATES[i - 1], dNext = DATES[i];
      if (fut[s][dPrev] === undefined || pool[dNext] === undefined) continue;
      xs.push(fut[s][dPrev]); ys.push(pool[dNext]);
    }
    if (xs.length < 60) { console.log("  " + s + " 交集样本不足（" + xs.length + "）→ 不可判"); continue; }
    const k = Math.floor(xs.length * CUT);
    const tr = pearson(xs.slice(0, k), ys.slice(0, k));
    const ho = pearson(xs.slice(k), ys.slice(k));
    const okTrain = tr && tr.t >= 2;
    const okSame = tr && ho && Math.sign(tr.r) === Math.sign(ho.r);
    const okHo = ho && Math.abs(ho.r) > 0 && ho.t >= 1;
    const pass = !!(okTrain && okSame && okHo);
    if (pass) passN++;
    console.log("  " + s.padEnd(6) +
      (DATES[1] + "~" + DATES[k]).padEnd(22) +
      String(tr ? tr.n : 0).padStart(6) + (tr ? (tr.r >= 0 ? "  +" : "  ") + tr.r.toFixed(4) : "   n/a").padStart(10) +
      (tr ? tr.t.toFixed(2) : "n/a").padStart(7) + "  | " +
      String(ho ? ho.n : 0).padStart(6) + (ho ? (ho.r >= 0 ? "  +" : "  ") + ho.r.toFixed(4) : "   n/a").padStart(10) +
      (ho ? ho.t.toFixed(2) : "n/a").padStart(7) + "   " +
      (pass ? "✅ 过" : "✗ 未过（" + [!okTrain && "训练不显著", !okSame && "留出反号", !okHo && "留出无信息"].filter(Boolean).join("、") + "）"));
  }
  console.log("\n结论：" + (passN === 0
    ? "**0 个品种通过预注册判据** → 期货层**不得**因这份数据改变任何决策（继续只做展示与联动标签）。"
    : "有 " + passN + " 个品种通过 —— 但**仍不得直接进分数**，需另行人工复核与跨样本复现。"));
  console.log("样本上限说明：本检验受**A股长历史**（" + DATES.length + " 天）限制；期货侧最长 2353 天，不是瓶颈。");
})();
