/* =============================================================================
 * sectors_heat.js — 市场温度计（**唯一实现**，纯函数、零请求、可离线断言）
 *
 * 为什么单独成文件：它原本长在 `fetch_sectors.js` 里（那个文件贴着长度棘轮的上限）。
 * 本轮要修一个**恒等于 100 的死指标** + 补上"区间/天数"这类可核读数，放不进去 ⇒ 拆出来。
 *
 * ★ 本轮修掉的缺陷（2026-10-02 实测确认）：
 *   旧的 `volPctile` 计算是
 *     `cur = sorted[sorted.length-1]`（= 全池"20 日均量"的**最大值**）
 *     `pctile = round(sorted.filter(x => x <= cur).length / sorted.length * 100)`
 *   —— 拿**最大值**去数"有多少个 ≤ 最大值"，恒等于 **100**，与数据无关（实测当日该字段就是 100）。
 *   而且全仓 grep 只有产出方、**没有任何消费方**（面板也没显示它）⇒ 一条静默的死数据。
 *
 * 现在给的是**真实**的市场成交额分位：
 *   · 逐日把池内 `成交量 × 当日收盘价` 求和（成交额近似 —— 日线里 `v` 是**份额**，没有逐笔金额）；
 *   · 再算"最新一日"在这 N 日序列里的分位（N = 日线实际带的量能天数，`daily_bars.js` 实测 21 天）；
 *   · 另附 `volLatest / volMin / volMax / volDays`，界面据这些把口径与区间**说清楚**
 *     （只说一个"分位 29%"而不给区间与天数，读的人无法判断它是不是放量）。
 * ⚠ 口径边界（不许含糊）：这是**池内 941 只**的合计，不是全市场成交额；且是 `量×收盘价` 的近似，
 *   不是逐笔成交金额。所以界面上必须写成"池内成交额（量×收盘价近似）"。
 *
 * ⚠ 对齐假设：每只票的 `c`（收盘）与 `v`（量能）都按**各自数组末尾**对齐到同一个交易日，
 *   取第 k 个就是从末尾往前第 k 天。实测 941 只的 `v` 长度**全部 = 21**、`c` 长度全部 = 61
 *   ⇒ 末尾对齐成立；仍逐票判 `vi/ci >= 0`，缺量的票**不参与那一天的合计**（不拿 0 冒充）。
 *
 * ★ 2026-10-02 第二批补（用户点名「温度计可加连板高度」）：
 *   · **连板高度** `lbHeight` = 从最新一根往回**连续涨停**的天数里的全池最大值，
 *     `lbCount` = 连板 ≥2 的只数（"几家在连板"比"最高几板"更能说明情绪）；
 *   · 同时**修正涨停幅度**：旧口径一律 9.8%，于是创业板/科创板 +12%（20cm 板还没涨停）被算成涨停。
 *     现在按板块判（主板 10 / 创业板·科创 20 / 北交所 30 / ST 5），**涨停跌停与连板高度共用它**
 *     —— 同一张卡片里不许出现两套涨停口径。⚠ 这会让 `limitUp/limitDown` 的读数**变化**（是修正，不是漂移）。
 * ==========================================================================*/
"use strict";

/** 量能窗口上限：日线里最多带多少天量能就用多少天（`daily_bars.js` 的 `v` 长度，实测 21）。 */
const VOL_WIN_MAX = 60;

/** 涨停幅度（按板块，百分数）：主板 10 / 创业板·科创板 20 / 北交所 30 / ST（含 *ST）5。
 *  ⚠ 旧口径一律用 **9.8%**：于是创业板 +12% 这种"20cm 板还没涨停"的日子被算成涨停
 *    （实测 2026-10-02 的 `limitUp` 就是这么来的）⇒ 本轮修正，且**涨停/跌停与连板高度共用它**，
 *    免得同一张卡片里出现两套涨停口径。
 *  判不了板块（代码形状不认识）按主板 10 处理 —— 与旧口径最接近的那一档。 */
function limitPctOf(code, name) {
  const c = String(code == null ? "" : code);
  if (/ST/i.test(String(name == null ? "" : name))) return 5;   /* ST / *ST：风险警示 5% */
  if (/^(688|689)/.test(c)) return 20;                          /* 科创板 */
  if (/^(300|301|302)/.test(c)) return 20;                      /* 创业板 */
  if (/^(4|8|920)/.test(c)) return 30;                          /* 北交所（43/83/87/920 开头） */
  return 10;
}

/** 市场温度计（纯函数）：`bars` = `{code:{c:[],v:[]}}`（daily_bars 的 DAILY_BARS）；
 *  `stocks` = 池内标的 `[{code,name}]`（presets 的池子；也接受 `[{code}]` 的最小形状）。
 *  @returns 涨跌家数 / 涨跌停 / 上涨占比 / **成交额分位**（含区间与天数）/ **连板高度** —— 见文件抬头口径。
 *  ⚠ 判不了就给 `null`（`volPctile` / `lbHeight`），**绝不**拿 0 或 100 冒充。 */
function buildHeat(bars, stocks) {
  const up = { n: 0 }, down = { n: 0 }, flat = { n: 0 };
  let limitUp = 0, limitDown = 0, volDays = 0, lbHeight = 0, lbCount = 0;
  const withVol = [];
  (stocks || []).forEach(st => {
    const b = bars && bars[st && st.code];
    if (!b || !Array.isArray(b.c) || b.c.length < 21) return;   /* 与旧口径一致：至少 21 根才参与涨跌统计 */
    const n = b.c.length;
    const c1 = b.c[n - 1], c0 = b.c[n - 2];
    if (!(c0 > 0)) return;
    const chg = (c1 / c0 - 1) * 100;
    if (chg > 0.0001) up.n++; else if (chg < -0.0001) down.n++; else flat.n++;
    /* 涨停/跌停按**该票所属板块**的幅度判（容差 0.2 个百分点，抵掉四舍五入） */
    const lim = limitPctOf(st.code, st.name) - 0.2;
    if (chg >= lim) limitUp++;
    if (chg <= -lim) limitDown++;
    /* ★ 连板高度：从**最新一根**往回数连续涨停的天数（同样用该票自己的涨停幅度）。
     *   `lbHeight` = 全池最高连板数；`lbCount` = 连板 ≥2 的只数。 */
    let streak = 0;
    for (let i = n - 1; i >= 1; i--) {
      const a = b.c[i], p = b.c[i - 1];
      if (!(p > 0)) break;
      if (((a / p - 1) * 100) >= lim) streak++; else break;
    }
    if (streak > lbHeight) lbHeight = streak;
    if (streak >= 2) lbCount++;
    if (Array.isArray(b.v) && b.v.length) {
      withVol.push(b);
      volDays = Math.max(volDays, Math.min(b.v.length, VOL_WIN_MAX));
    }
  });
  const total = up.n + down.n + flat.n;
  /* 逐日池内成交额（亿元）：k = 0 是**最新一日**，往前数 */
  const series = [];
  for (let k = 0; k < volDays; k++) {
    let sum = 0, cnt = 0;
    for (let i = 0; i < withVol.length; i++) {
      const b = withVol[i];
      const vi = b.v.length - 1 - k, ci = b.c.length - 1 - k;
      if (vi < 0 || ci < 0) continue;
      const v = b.v[vi], px = b.c[ci];
      if (v > 0 && px > 0) { sum += v * px; cnt++; }
    }
    if (cnt) series[k] = sum / 1e8;
  }
  const cur = series.length && series[0] != null ? series[0] : null;
  const vals = series.filter(x => x != null);
  const r1 = x => Math.round(x * 10) / 10;
  return {
    up: up.n, down: down.n, flat: flat.n, total: total,
    limitUp: limitUp, limitDown: limitDown,
    upRatio: total ? Math.round(up.n / total * 1000) / 10 : null,
    /* ★ 成交额分位（量×收盘价近似）：最新一日在近 volDays 日序列里的分位；判不了 ⇒ null */
    volPctile: (cur != null && vals.length) ? Math.round(vals.filter(x => x <= cur).length / vals.length * 100) : null,
    volDays: vals.length,
    volLatest: cur == null ? null : r1(cur),
    volMin: vals.length ? r1(Math.min.apply(null, vals)) : null,
    volMax: vals.length ? r1(Math.max.apply(null, vals)) : null,
    /* ★ 连板高度（按各票所属板块的涨停幅度算）：最高几连板 + 连板 ≥2 的只数 */
    lbHeight: lbHeight, lbCount: lbCount
  };
}

module.exports = { buildHeat, limitPctOf, VOL_WIN_MAX };
