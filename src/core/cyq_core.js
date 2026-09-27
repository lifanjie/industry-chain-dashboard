/* =============================================================================
 * cyq_core.js — 筹码分布（CYQ / Cost-distribution）计算内核（server / 浏览器 / 测试共用）
 *
 * 为什么是"本地算"而不是"调接口"：
 *   **筹码分布没有公开查询接口** —— 所有行情软件都是拿日K + 换手率在本地递推出来的。
 *   本项目因此不需要新增任何数据源：腾讯前复权日K `newfqkline` 的第 8 个字段就是换手率(%)
 *   （实测 sh600519 2026-09-16：成交量 26235 手 ÷ 换手率 0.21% ⇒ 流通股本 12.49 亿股，
 *     与茅台 12.56 亿股流通盘一致 ⇒ 字段含义确认），而 OHLC/换手率历史本项目本来就在抓。
 *
 * 算法（与东方财富前端 CYQCalculator 同构，逐行对应，可被外部实现交叉验证）：
 *   ① 价格域切成 150 个桶（步长 = max(0.01, (窗口最高 − 窗口最低) / 149)）；
 *   ② 逐日递推：存量筹码 × (1 − 当日换手率)，当日换手筹码按**三角分布**撒在 [最低, 最高] 上、
 *      峰值在 (开+收+高+低)/4；一字板（高==低）整日筹码堆进单个桶；
 *   ③ 由归一化后的筹码分布取分位：
 *        平均成本 = 50% 分位价；获利比例 = 成本 ≤ 收盘价 的筹码占比；
 *        90% 区间 = [5%,95%] 分位，集中度 = (高−低)/(高+低)（越小越集中）；70% 区间同理。
 *
 * 口径与已知局限（写在这里，避免下游当成"真值"）：
 *   · 换手率来自腾讯**前复权**K线 ⇒ 历史价位被折算到今天的价格基准上，分布与当前价可比；
 *     但若期间发生大比例送转，早期价格会被前复权整体平移（分布形状不变、绝对价位变）。
 *   · 窗口（range）截断：真实筹码从上市首日累积。窗口取 480 根（≈2 年）时，累积换手率通常
 *     已远超 100%，窗口外残留筹码权重极小；`range:0` 表示"从抓到的第一根开始累积"（akshare 口径）。
 *     两种窗口**数字不同**，所以窗口参数写进数据包 meta，不藏在代码里。
 *   · 停牌/极低换手股：窗口内累积换手太小 ⇒ 分布被首根堆叠主导，需谨慎（数据包会标 lowTurnover）。
 *   · 本模块只产出**描述性统计**；任何"筹码集中=要涨"之类的因果主张都不在本模块内，也未经回测。
 * ==========================================================================*/
(function () {
  "use strict";

  var BUCKETS = 150;          /* 东财实现的桶数，不可改（改了就与外部软件不可比） */
  /* 累积窗口（根）：0 = 从抓到的第一根开始累积（akshare 口径，**本项目默认**）。
   *
   * 为什么默认 0 而不是东财 App 的 120 / 也不写死 480 —— 实测选口径（见 _cyq_window_study.js）：
   * 腾讯前复权日K**源端上限只有 641 根**（2024-01-25 起；请求 900/1100/1300 都只回 641），
   * 于是「输出天数 = 可用根数 − range + 1」—— 窗口越长，能回放的天数越少：
   *   range=480 → 162 天 → 20 日口径只有 **5** 个非重叠窗口（G3 要求 ≥12 ⇒ **不可判**）
   *   range=0   → 642 天 → **29** 个窗口（可判）
   * 而两者对**截面排序**几乎无差别（792 只实测：获利比例 Spearman ρ=0.9957、
   * 90% 集中度 ρ=0.9869，获利比例绝对差中位 0.7pp）—— 因为换手衰减下窗口外的老筹码本就所剩无几。
   * 所以取"参数最少 + 可判窗口最多"的那个：全历史累积。 */
  var DEFAULT_RANGE = 0;
  var DEFAULT_TAIL = 21;      /* 输出最近多少天（趋势用）；21 是为了让"20 日变化"有 20 日前的基准 */
  var VERSION = "cyq-v1";

  function r2(v) { return (v == null || !isFinite(v)) ? null : Math.round(v * 100) / 100; }
  function rn(v, n) { var p = Math.pow(10, n); return (v == null || !isFinite(v)) ? null : Math.round(v * p) / p; }
  /* 与东财实现一致的"浮点清理"：15 位有效数字后再累加，避免 1e-17 级残渣影响分位判定 */
  function tidy(v) { return Number(v.toPrecision(12)); }

  function ok(b) {
    return b && b.o != null && b.h != null && b.l != null && b.c != null &&
      isFinite(b.o) && isFinite(b.h) && isFinite(b.l) && isFinite(b.c);
  }
  function turnoverOf(b) {
    var t = b.tr == null ? 0 : Number(b.tr);
    if (!isFinite(t)) t = 0;
    return Math.max(0, Math.min(1, t / 100 || 0));
  }

  function emptyRow(date) {
    return { d: date, w: null, ac: null, l90: null, h90: null, k90: null, l70: null, h70: null, k70: null, pk: null };
  }

  /* 单日筹码分布：用 bars[0..t] 里的最后 range 根递推（严格因果 —— 不含 t 之后任何数据） */
  function calcAt(bars, t, range, decimals, wantHist) {
    var date = String(bars[t].d || "");
    var from = range ? Math.max(0, t - range + 1) : 0;
    var win = bars.slice(from, t + 1);
    var maxH = -Infinity, minL = Infinity, valid = false;
    for (var i = 0; i < win.length; i++) {
      if (!ok(win[i])) continue;
      valid = true;
      if (win[i].h > maxH) maxH = win[i].h;
      if (win[i].l < minL) minL = win[i].l;
    }
    if (!valid) return emptyRow(date);

    var step = Math.max(0.01, (maxH - minL) / (BUCKETS - 1));
    var chips = new Array(BUCKETS);
    for (var z = 0; z < BUCKETS; z++) chips[z] = 0;
    var lowB = 0, highB = 0, peakB = 0, lastPeak = null;

    for (var j = 0; j < win.length; j++) {
      var b = win[j];
      if (!ok(b)) continue;
      var peak = (b.o + b.c + b.h + b.l) / 4;        /* 三角分布峰位 */
      var to = turnoverOf(b);
      var clamp = function (x) { return Math.min(BUCKETS - 1, Math.max(0, x)); };
      var hiB = clamp(Math.floor((b.h - minL) / step));
      var loB = clamp(Math.ceil((b.l - minL) / step));
      /* 一字板：V 取 149、整日筹码堆进单桶（与东财实现一致；该常数只影响直方图归一，
       * 分位数/获利比例都经过归一化，故不影响统计量） */
      var V = (b.h === b.l) ? BUCKETS - 1 : 2 / (b.h - b.l);
      var pkB = clamp(Math.floor((peak - minL) / step));
      for (var k = 0; k < BUCKETS; k++) chips[k] *= (1 - to);
      if (b.h === b.l) {
        chips[pkB] += V * to / 2;
      } else {
        for (var O = loB; O <= hiB; O++) {
          var price = minL + step * O;
          if (price <= peak) {
            chips[O] += Math.abs(peak - b.l) < 1e-8 ? V * to : (price - b.l) / (peak - b.l) * V * to;
          } else {
            chips[O] += Math.abs(b.h - peak) < 1e-8 ? V * to : (b.h - price) / (b.h - peak) * V * to;
          }
        }
      }
      lowB = loB; highB = hiB; peakB = pkB;
    }

    var h = new Array(BUCKETS), total = 0, maxChip = -1, maxChipB = 0;
    for (var q = 0; q < BUCKETS; q++) {
      h[q] = tidy(chips[q]);
      total += h[q];
      if (h[q] > maxChip) { maxChip = h[q]; maxChipB = q; }
    }
    if (total === 0) return emptyRow(date);

    /* R 个筹码处的成本价：沿桶累加，第一次越过 R 就取该桶价格 */
    function priceAt(R) {
      var acc = 0, out = 0;
      for (var x = 0; x < BUCKETS; x++) {
        var M = h[x];
        if (acc + M > R) { out = minL + x * step; break; }
        acc += M;
      }
      return out;
    }
    /* 成本 ≤ p 的筹码占比（获利比例用的就是它，p = 收盘价） */
    function shareBelow(p) {
      var acc = 0;
      for (var x = 0; x < BUCKETS; x++) if (p >= minL + x * step) acc += h[x];
      return acc / total;
    }
    function band(ratio) {
      var lo = priceAt(total * ((1 - ratio) / 2)), hi = priceAt(total * ((1 + ratio) / 2));
      return { low: r2(lo), high: r2(hi), conc: (lo + hi) === 0 ? 0 : (hi - lo) / (hi + lo) };
    }

    var close = bars[t].c, b90 = band(0.9), b70 = band(0.7);
    var out = {
      d: date,
      w: close != null ? rn(shareBelow(close), decimals) : null,   /* 获利比例 0~1 */
      ac: r2(priceAt(total * 0.5)),                               /* 平均成本（50% 分位） */
      l90: b90.low, h90: b90.high, k90: rn(b90.conc, decimals),
      l70: b70.low, h70: b70.high, k70: rn(b70.conc, decimals),
      pk: r2(minL + maxChipB * step)                              /* 筹码峰（最大桶）价格 */
    };
    if (wantHist) {
      var prices = new Array(BUCKETS), ratios = new Array(BUCKETS);
      for (var y = 0; y < BUCKETS; y++) { prices[y] = r2(minL + step * y); ratios[y] = rn(h[y] / total, 6); }
      out.hist = { prices: prices, ratios: ratios, lo: r2(minL), hi: r2(maxH), step: r2(step) };
    }
    return out;
  }

  /* 逐日筹码分布（升序）。bars = [{d,o,h,l,c,tr}]，tr = 换手率(%)；tail = 只算最近 N 天 */
  function calcSeries(bars, opts) {
    var o = opts || {};
    var range = o.range == null ? DEFAULT_RANGE : o.range;
    var decimals = o.decimals == null ? 3 : o.decimals;
    var n = (bars || []).length;
    if (!n) return [];
    var tail = o.tail == null ? DEFAULT_TAIL : o.tail;
    tail = Math.min(n, Math.max(0, Math.floor(tail)));
    var from = n - tail, out = [];
    for (var a = from; a < n; a++) out.push(calcAt(bars, a, range, decimals, !!(o.includeHistogram && a === n - 1)));
    return out;
  }

  /* 分档描述（纯描述性，判据写在 methodology/deploy 文档里，不做因果主张） */
  function wBand(w) {
    if (w == null) return "无数据";
    if (w >= 0.9) return "几乎全部获利";
    if (w >= 0.7) return "获利盘占优";
    if (w >= 0.4) return "多空交错";
    if (w >= 0.15) return "套牢盘占优";
    return "深度套牢";
  }
  function kBand(k) {
    if (k == null) return "无数据";
    if (k < 0.08) return "高度集中";
    if (k < 0.15) return "较集中";
    if (k < 0.25) return "分散";
    return "高度分散";
  }

  /* 把逐日序列整理成看板要用的那几列（含趋势差值与档位文字） */
  function summarize(series, close, opts) {
    var o = opts || {};
    var s = (series || []).filter(function (x) { return x && x.w != null && x.ac != null; });
    if (!s.length) return null;
    var last = s[s.length - 1];
    var pick = function (back) { return s.length > back ? s[s.length - 1 - back] : null; };
    var d5 = pick(o.lag5 == null ? 5 : o.lag5), d20 = pick(o.lag20 == null ? 20 : o.lag20);
    var c = close == null ? null : Number(close);
    var out = {
      d: last.d,
      w: rn(last.w * 100, 1),                 /* 获利比例 % */
      ac: last.ac,
      dev: (c && last.ac) ? rn((c / last.ac - 1) * 100, 2) : null,   /* 现价对平均成本乖离 % */
      l90: last.l90, h90: last.h90, k90: rn(last.k90 * 100, 2),      /* 集中度 % */
      l70: last.l70, h70: last.h70, k70: rn(last.k70 * 100, 2),
      pk: last.pk,
      tw5: d5 ? rn((last.w - d5.w) * 100, 1) : null,                 /* 获利盘 5 日变化（百分点） */
      tw20: d20 ? rn((last.w - d20.w) * 100, 1) : null,
      tk20: d20 ? rn((last.k90 - d20.k90) * 100, 2) : null,          /* 集中度 20 日变化（百分点，负=收敛） */
      n: s.length
    };
    out.wBand = wBand(last.w);
    out.kBand = kBand(last.k90);
    /* 现价在 90% 成本区间中的位置（0=区间下沿，1=上沿；>1 表示已突破上沿） */
    out.pos = (last.l90 != null && last.h90 != null && last.h90 > last.l90 && c)
      ? rn((c - last.l90) / (last.h90 - last.l90), 3) : null;
    return out;
  }

  /* 产业链聚合：给定 {链名: [code...]} 与 {code: summary}，出链级筹码画像。
   * 只用**已有数据的标的**算中位数，并如实报样本数（不做"缺数据当 0"这类填充）。 */
  function chainAgg(chains, per, opts) {
    var o = opts || {};
    var minN = o.minN == null ? 3 : o.minN;
    var median = function (arr) {
      if (!arr.length) return null;
      var a = arr.slice().sort(function (x, y) { return x - y; }), m = a.length >> 1;
      return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
    };
    var out = {};
    Object.keys(chains || {}).forEach(function (key) {
      var list = chains[key] || [], rows = [];
      list.forEach(function (c) { var x = per[c]; if (x) rows.push(x); });
      var ws = rows.map(function (x) { return x.w; }).filter(function (v) { return v != null; });
      var ks = rows.map(function (x) { return x.k90; }).filter(function (v) { return v != null; });
      var tks = rows.map(function (x) { return x.tk20; }).filter(function (v) { return v != null; });
      var wMed = median(ws), kMed = median(ks);
      out[key] = {
        n: rows.length, pool: list.length,
        w: wMed == null ? null : rn(wMed, 1),
        k90: kMed == null ? null : rn(kMed, 2),
        tw5: rows.length ? rn(median(rows.map(function (x) { return x.tw5; }).filter(function (v) { return v != null; })), 1) : null,
        conv: tks.filter(function (v) { return v < 0; }).length,        /* 20 日集中度收敛的只数 */
        div: tks.filter(function (v) { return v > 0; }).length,         /* 发散的只数 */
        deep: ws.filter(function (v) { return v < 15; }).length,        /* 深度套牢（获利盘 <15%）只数 */
        band: wMed == null ? "无数据" : wBand(wMed / 100),
        kBand: kMed == null ? "无数据" : kBand(kMed / 100),
        enough: rows.length >= minN
      };
    });
    return out;
  }

  /* 数据健康自检：覆盖/换手率过低/异常值 —— 供 fetcher 与看板横幅共用 */
  function audit(per, pool) {
    var codes = Object.keys(per || {});
    var lowTurn = codes.filter(function (c) { return per[c] && per[c].lowTurn; });
    var badRange = codes.filter(function (c) {
      var x = per[c];
      return x && x.l90 != null && x.h90 != null && !(x.h90 > x.l90);
    });
    return {
      have: codes.length, pool: (pool == null ? codes.length : pool),
      lowTurnover: lowTurn.length, badRange: badRange.length,
      lowTurnoverCodes: lowTurn.slice(0, 20), badRangeCodes: badRange.slice(0, 20)
    };
  }

  /* ========== 风险提示（持仓页 / 个股筹码块共用；**前端不写死任何数字**） ==========
   * 来源：证据台账 **L26**（kind: "risk"）+ roadmap §四十三。主张是「风险怎么变」，不是「收益更高」：
   *   「获利盘 > 90%」之后 10 日（**次日开盘**起算）：平均最深回撤 MAE **−5.42%**（全池 −4.56%）、
   *   平均最大上冲 MFE **+8.21%**（全池 +6.29%）、池内超额 +0.11%（t=0.74 ≈ 0）
   *   ⇒ **双向波动同时放大**，不是看跌信号 ⇒ 该用的地方是收紧止损/降低加仓幅度，不是清仓。
   * 顶部分辨力（事件簇**锚式去重**后，K=20 日）：顶部簇 10857 里命中 47.9% vs 上涨簇 21320 里误报 26.7%
   *   ⇒ 判别力 **+21.1pp**，按股票 block bootstrap（2000 次）的 95% 区间 **[+20.3, +21.6]pp（不含 0）**。
   *   ⚠ 去重必须**以簇代表点为锚**：上涨点在时间上逐日连续，若按"与上一个点间隔 ≤K 就并入"做链式合并，
   *   整段会被串成一个簇（连续 570 点 → 1 簇，代表点落在第 0 天），"上涨簇"只剩每股 1 个且全挤在
   *   资金流覆盖之前 ⇒ 资金类信号误报率会算成 0/792。`_lead_timing.js` 里有这条对照打印与自检。
   * 阈值 85/90/95 三档都过校正（+21.9 / +21.1 / +19.7pp），最优的 85% 只比锚点高 **0.8pp**
   *   ⇒ 按预注册的「提升 <2pp 不改口径」维持 **90%**（不在噪声里挑好看的那个）。
   * ⚠ **这些数字是"某一份数据包上的快照"**：cyq_data.js 每天收盘后重新生成，筹码序列会随之微动，
   *   重跑 `_lead_timing.js` 时末位（0.0x pp）可能抖动 —— 改口径/换样本才会动量级。
   *   **不变量是「RISK_HINT === CYQ_META.risk」**（生成器逐字拷贝，有测试钉住），不是"永远等于 21.14"。
   * ⚠ 这只是提示：未进预警规则、未进排序、不构成交易指令。 */
  var RISK_HINT = {
    ledger: "L26", kind: "risk",
    wHigh: 90,
    mae: -5.42, maePool: -4.56, mfe: 8.21, mfePool: 6.29,
    clusterN: 10857, clusterUpN: 21320, edgePP: 21.14, edgeCI: [20.3, 21.6],
    text: "筹码获利盘很高：历史上这种状态下 10 日内双向波动同时放大（平均最深回撤 −5.42% vs 全池 −4.56%）" +
      "→ 建议收紧止损 / 降低加仓幅度，**不是看跌信号**"
  };

  var api = {
    VERSION: VERSION, BUCKETS: BUCKETS, DEFAULT_RANGE: DEFAULT_RANGE, DEFAULT_TAIL: DEFAULT_TAIL,
    calcAt: calcAt, calcSeries: calcSeries, summarize: summarize,
    chainAgg: chainAgg, audit: audit, wBand: wBand, kBand: kBand,
    RISK_HINT: RISK_HINT
  };
  if (typeof window !== "undefined") window.CyqCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
