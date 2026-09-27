const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* 「买上升趋势中的回调」——策略定义 / 当日名单 / 面板检验（三合一）
 *
 * 策略定义（**回放与实盘共用同一个 evalAt()**，不是两套口径）：
 *   趋势层：收盘 > MA20 且 MA20 上行（> 5 日前）且 收盘 > MA60 且 MA60 不降（>= 10 日前）且 20 日涨幅 > 0
 *   回调层：昨日下跌 且 距 20 日最高价回撤在 [-18%, -2%] 之间（有回调，但没崩）
 *   变体：  base = 趋势 + 回调；tight = base 再叠加「回调缩量（量比 < 1）」
 * 只读，不写任何文件。
 *
 * 用法：
 *   node _scan_uptrend_pullback.js                 # 当日名单（默认 流通 ≤300 亿）
 *   node _scan_uptrend_pullback.js --cap 0         # 不限市值
 *   node _scan_uptrend_pullback.js --test          # 面板检验（前瞻超额 + 分量能状态）
 */
"use strict";
const PC = require("../../src/core/picks_core.js");
const DIR = path.resolve(__dirname, "../..");
const args = process.argv.slice(2);
const gi = (nm, d) => { const i = args.indexOf(nm); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const CAP = gi("--cap", 300);
const TOP = gi("--top", 14);
const TEST = args.indexOf("--test") >= 0;
const DAYS = gi("--days", 420);

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error(ctx.error); process.exit(1); }
const n = ctx.n;

/* ---------- 策略定义 ---------- */
const DD_MIN = -18, DD_MAX = -2;
function rollMean(arr, i, w) {           // 要求 [i-w+1 .. i] 全部 > 0
  if (!arr || i - w + 1 < 0) return null;
  let s = 0;
  for (let k = i - w + 1; k <= i; k++) { const x = arr[k]; if (!(x > 0)) return null; s += x; }
  return s / w;
}
function evalAt(code, i) {
  const b = ctx.bars[code];
  if (!b || !Array.isArray(b.c)) return null;
  const c = b.c, h = b.h, v = b.v;
  const px = c[i];
  if (!(px > 0)) return null;
  const ma20 = rollMean(c, i, 20), ma20p = rollMean(c, i - 5, 20);
  const ma60 = rollMean(c, i, 60), ma60p = rollMean(c, i - 10, 60);
  if (ma20 == null || ma20p == null || ma60 == null || ma60p == null) return null;
  if (!(c[i - 1] > 0)) return null;
  const chg1 = (px / c[i - 1] - 1) * 100;
  const c20 = c[i - 20];
  if (!(c20 > 0)) return null;
  const chg20 = (px / c20 - 1) * 100;
  let hi = -Infinity;
  for (let k = i - 19; k <= i; k++) { const x = h ? h[k] : null; if (!(x > 0)) return null; if (x > hi) hi = x; }
  const dd = (px / hi - 1) * 100;
  let volRatio = null;
  if (Array.isArray(v) && v[i] > 0) {
    let s = 0, cnt = 0;
    for (let k = i - 5; k < i; k++) { if (v[k] > 0) { s += v[k]; cnt++; } }
    if (cnt === 5) volRatio = v[i] / (s / 5);
  }
  const trend = px > ma20 && ma20 > ma20p && px > ma60 && ma60 >= ma60p && chg20 > 0;
  const pull = chg1 < 0 && dd <= DD_MAX && dd >= DD_MIN;
  const dist20 = (px / ma20 - 1) * 100;            // 距 MA20 的偏离：越小 = 回踩越到位
  return { code: code, px: px, ma20: ma20, ma60: ma60, chg1: chg1, chg20: chg20, dd: dd, volRatio: volRatio,
    dist20: dist20, trend: trend, pull: pull, base: trend && pull,
    tight: trend && pull && volRatio != null && volRatio < 1 };
}

/* ---------- 面板检验 ---------- */
/* 按「距 MA20 偏离」再切一层：回答"是回踩到均线附近买，还是追离均线远的" */
const BK = [[0, 3, "回踩0~3%"], [3, 7, "偏离3~7%"], [7, 1e9, "偏离>7%"]];
function panelTest() {
  const H = [1, 5, 10, 20];
  const maxH = 20;
  const lo = Math.max(120, n - 1 - DAYS - maxH), hi = n - 1 - maxH;
  const acc = {};                       // key = variant|state|h -> {days:[], cnt:[], ...}
  const get = k => acc[k] = acc[k] || { days: [], cnt: [], abs: [] };
  const bkAcc = {};                     // key = state|bucket|h -> {days:[]}
  const getB = k => bkAcc[k] = bkAcc[k] || { days: [] };
  const mktAcc = {};                    // key = state|h -> 当日全池等权收益均值（判断"放量/缩量"是不是就是大盘涨跌）
  const getM = k => mktAcc[k] = mktAcc[k] || { days: [] };
  const dayCnt = {};

  for (let i = lo; i <= hi; i++) {
    const st = (ctx.volStateAt ? ctx.volStateAt(i) : null) || "未知";
    /* ★ 滞后口径：**昨日**收盘就能算出的量能状态。见下方说明 —— 当日状态含 v[i]，
     *   开盘前拿不到，所以"按当日量能状态择时"在实盘上不可执行。 */
    const stLag = (ctx.volStateAt ? ctx.volStateAt(i - 1) : null) || "未知";
    dayCnt[st] = (dayCnt[st] || 0) + 1;
    const rows = [];
    ctx.stocks.forEach(s => { const r = evalAt(s.code, i); if (r) rows.push(r); });
    if (rows.length < 50) continue;
    /* 当日全截面均值（用**全体可评估股票**做基准，等于策略所处宇宙的平均） */
    const f = {}, mu = {};
    H.forEach(h => {
      let s = 0, k = 0;
      rows.forEach(r => {
        const c = ctx.bars[r.code].c, j = i + h;
        if (j <= c.length - 1 && c[i] > 0 && c[j] > 0) { const x = (c[j] / c[i] - 1) * 100; r["f" + h] = x; s += x; k++; }
        else r["f" + h] = null;
      });
      mu[h] = k ? s / k : null;
    });
    H.forEach(h => {
      if (mu[h] == null) return;
      getM(st + "|" + h).days.push(mu[h]);
      getM("ALL|" + h).days.push(mu[h]);
      ["base", "tight"].forEach(vr => {
        const hit = rows.filter(r => r[vr] && r["f" + h] != null);
        if (!hit.length) return;
        const e = hit.reduce((a, r) => a + (r["f" + h] - mu[h]), 0) / hit.length;
        const ab = hit.reduce((a, r) => a + r["f" + h], 0) / hit.length;
        [st, "ALL"].forEach(key => {
          const A = get(vr + "|" + key + "|" + h);
          A.days.push(e); A.cnt.push(hit.length); A.abs.push(ab);
        });
        /* 滞后口径（昨日状态） */
        [stLag, "ALL"].forEach(key => {
          const A = get(vr + "#lag|" + key + "|" + h);
          A.days.push(e); A.cnt.push(hit.length); A.abs.push(ab);
        });
      });
      /* 回踩深度分桶（只对 base 变体） */
      BK.forEach(bk => {
        const hit = rows.filter(r => r.base && r["f" + h] != null && r.dist20 >= bk[0] && r.dist20 < bk[1]);
        if (hit.length < 5) return;
        const e = hit.reduce((a, r) => a + (r["f" + h] - mu[h]), 0) / hit.length;
        getB(st + "|" + bk[2] + "|" + h).days.push(e);
        getB("ALL|" + bk[2] + "|" + h).days.push(e);
      });
    });
  }
  function stat(a) {
    const m = a.length; if (!m) return null;
    const mu = a.reduce((x, y) => x + y, 0) / m;
    const sd = m > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - mu) * (y - mu), 0) / (m - 1)) : null;
    return { n: m, mean: mu, t: sd ? mu / (sd / Math.sqrt(m)) : null, win: a.filter(x => x > 0).length / m };
  }
  console.log("\n面板 dayIdx " + lo + ".." + hi + "（" + (hi - lo + 1) + " 个交易日）· 状态天数 " + JSON.stringify(dayCnt));
  console.log("\n=== 「上升趋势中的回调」前瞻**超额**（个股 − 当日全截面均值）===");
  console.log(["变体".padEnd(6), "状态".padEnd(5), ...H.map(h => (h + "日").padStart(17))].join(" "));
  ["base", "tight"].forEach(vr => {
    ["缩量", "中性", "放量", "ALL"].forEach(st => {
      const cells = H.map(h => {
        const o = stat(get(vr + "|" + st + "|" + h).days);
        if (!o) return "—".padStart(17);
        return ((o.mean >= 0 ? "+" : "") + o.mean.toFixed(2) + "% t" + (o.t == null ? "—" : o.t.toFixed(1)) + " n" + o.n).padStart(17);
      });
      if (cells.every(c => c.trim() === "—")) return;
      console.log([vr.padEnd(6), st.padEnd(5), ...cells].join(" "));
    });
  });
  console.log("\n（对照）全宇宙同口径超额恒为 0，故上表数字即「相对同一天全池平均」的差；");
  console.log("      平均命中只数 base=" + (stat(get("base|ALL|5").cnt) ? stat(get("base|ALL|5").cnt).mean.toFixed(0) : "—") +
    "、tight=" + (stat(get("tight|ALL|5").cnt) ? stat(get("tight|ALL|5").cnt).mean.toFixed(0) : "—") + " 只/日");

  console.log("\n=== 再切一层：买点离 MA20 多远（base 变体）===");
  console.log(["状态".padEnd(5), ...BK.map(b => b[2].padStart(17))].join(" "));
  ["放量", "中性", "缩量", "ALL"].forEach(st => {
    const cells = BK.map(b => {
      const o = stat(getB(st + "|" + b[2] + "|5").days);
      if (!o) return "—".padStart(17);
      return ((o.mean >= 0 ? "+" : "") + o.mean.toFixed(2) + "% t" + (o.t == null ? "—" : o.t.toFixed(1)) + " n" + o.n).padStart(17);
    });
    if (cells.every(c => c.trim() === "—")) return;
    console.log([st.padEnd(5), ...cells].join(" "));
  });
  console.log("（前瞻 5 日；每格 n = 交易日数）");

  /* ★ 关键对照：放量/缩量 本身是不是就是"大盘涨/跌"？
   * 若是，则上面"放量正、缩量负"很可能只是**策略选了高 beta 的票**，而不是真的有条件 alpha。 */
  console.log("\n=== 对照：当日全池等权收益（= 大盘方向），按量能状态拆 ===");
  console.log(["状态".padEnd(5), ...H.map(h => (h + "日").padStart(12))].join(" "));
  ["放量", "中性", "缩量", "ALL"].forEach(st => {
    const cells = H.map(h => {
      const o = stat(getM(st + "|" + h).days);
      if (!o) return "—".padStart(12);
      return ((o.mean >= 0 ? "+" : "") + o.mean.toFixed(2) + "%").padStart(12);
    });
    console.log([st.padEnd(5), ...cells].join(" "));
  });
  console.log("→ 若「放量日大盘明显涨、缩量日明显跌」，则上表的条件差异**主要来自 beta**，不能当 alpha 用。");

  /* ★★ 关键修正：把"量能状态"换成**昨日**（开盘前唯一拿得到的那一档）再跑一遍。
   *    当日状态含 v[i]，收盘后才知道 —— 用它择时是不可执行的（操作性前视）。 */
  console.log("\n=== ★ 修正：改用**昨日**量能状态（开盘前可执行的口径）· base 变体 ===");
  console.log(["昨日状态".padEnd(8), ...H.map(h => (h + "日").padStart(17))].join(" "));
  ["放量", "中性", "缩量"].forEach(st => {
    const cells = H.map(h => {
      const o = stat(get("base#lag|" + st + "|" + h).days);
      if (!o) return "—".padStart(17);
      return ((o.mean >= 0 ? "+" : "") + o.mean.toFixed(2) + "% t" + (o.t == null ? "—" : o.t.toFixed(1)) + " n" + o.n).padStart(17);
    });
    if (cells.every(c => c.trim() === "—")) return;
    console.log([st.padEnd(8), ...cells].join(" "));
  });
  console.log("（与上表「当日状态」逐格对照：若滞后版不再显著，说明原结论**不可交易**）");

  /* ★ 绝对收益必须与超额并排：普跌日里"超额 +0.2%"对应的可能是"绝对亏 1%" */
  console.log("\n=== 绝对收益 vs 超额（base 变体 · 5 日 · 当日状态口径）===");
  console.log(["状态".padEnd(6), "绝对收益".padStart(11), "池等权(大盘)".padStart(14), "超额".padStart(11)].join(" "));
  ["放量", "中性", "缩量", "ALL"].forEach(st => {
    const A = get("base|" + st + "|5");
    const e = stat(A.days), ab = stat(A.abs), mk = stat(getM(st + "|5").days);
    if (!e || !ab) return;
    console.log([st.padEnd(6),
      ((ab.mean >= 0 ? "+" : "") + ab.mean.toFixed(2) + "%").padStart(11),
      ((mk.mean >= 0 ? "+" : "") + mk.mean.toFixed(2) + "%").padStart(14),
      ((e.mean >= 0 ? "+" : "") + e.mean.toFixed(2) + "%").padStart(11)].join(" "));
  });
  console.log("→ 只看右边那列会把「亏得少」讲成「有效」；左边那列才是账户上发生的事。");
}

/* ---------- 当日名单 ---------- */
function listToday() {
  const i = n - 1;
  PC.segFor(ctx, i);
  const sub = Object.assign({}, ctx, { segByDay: ctx.segCache });
  const rows = [];
  ctx.stocks.forEach(s => {
    const r = evalAt(s.code, i);
    if (!r || !r.base) return;
    const m = PC.scoreAt(sub, s.code, i, { live: false });
    if (!m) return;
    m.name = s.name; m.seg = s.seg; m.chg1 = r.chg1; m.lockedUp = PC.lockedAt(ctx.bars, s.code, i, "up");
    const g = PC.gatesOf(m, { live: false });
    r.name = s.name; r.seg = s.seg; r.score = m.score; r.posPct = m.posPct; r.capYi = m.capYi;
    r.sizeBand = m.sizeBand; r.amountYi = m.amountYi; r.grade = m.grade; r.sigma = (ctx.char[s.code] || {}).sigma;
    r.cyqW = m.extra && m.extra.cyqW; r.dev20 = m.extra && m.extra.dev20;
    r.gateFails = g.fails;
    /* 项目既定偏好 + 用户偏好 */
    r.drop = [];
    if (!g.pass) r.drop.push(g.fails.join(","));
    if (m.grade !== "A" && m.grade !== "B") r.drop.push("质量" + m.grade);
    if (!(m.price > 0) || m.price > 150) r.drop.push("价格>" + m.price);
    if (CAP > 0 && !(m.capYi > 0 && m.capYi <= CAP)) r.drop.push("市值" + (m.capYi == null ? "?" : m.capYi.toFixed(0)) + "亿");
    if (r.cyqW != null && r.cyqW >= 80) r.drop.push("获利盘" + r.cyqW.toFixed(0) + "%");
    if (r.dev20 != null && r.dev20 >= 15) r.drop.push("乖离+" + r.dev20.toFixed(1) + "%");
    rows.push(r);
  });
  const base = rows.length, tight = rows.filter(r => r.tight).length;
  const ok = rows.filter(r => !r.drop.length);
  /* 排序口径：**趋势强度（20 日涨幅）降序**，同分按 σ 降序。
   * 为什么不用 v2 分数排：v2 的 ①位置 奖励"区间位低"，而"上升趋势中的回调"天然是高位的，
   * 拿一个惩罚高位的记分卡排这条策略，等于用错的尺子 —— 面板也显示放量状态下"离 MA20 越远
   * （越强）反而越好"。**但这一条同时受 beta 影响**，所以只作排序、不作"更强"的证据。 */
  ok.sort((a, b) => (b.chg20 - a.chg20) || ((b.sigma || 0) - (a.sigma || 0)));

  console.log("最新交易日 " + ctx.ymdOf(i) + " · 池 " + ctx.stocks.length + " 只 · 市值上限 " + (CAP > 0 ? CAP + "亿" : "不限"));
  console.log("命中「上升趋势 + 回调」 " + base + " 只（其中回调缩量 " + tight + " 只）→ 过全部偏好过滤后 **" + ok.length + " 只**\n");
  console.log("代码    名称        环节           20日   回撤  距MA20 昨日    量比  位置 流通(亿) 成交(亿) σ     质量 缩量");
  ok.slice(0, TOP).forEach(r => {
    console.log([
      r.code, (r.name || "").padEnd(6, "　").slice(0, 6),
      String(r.seg || "?").padEnd(12, " ").slice(0, 12),
      ((r.chg20 > 0 ? "+" : "") + r.chg20.toFixed(1) + "%").padStart(7),
      (r.dd.toFixed(1) + "%").padStart(6),
      ((r.dist20 >= 0 ? "+" : "") + r.dist20.toFixed(1) + "%").padStart(7),
      ((r.chg1 > 0 ? "+" : "") + r.chg1.toFixed(2) + "%").padStart(7),
      (r.volRatio == null ? "—" : r.volRatio.toFixed(2)).padStart(5),
      (r.posPct == null ? "—" : r.posPct.toFixed(0)).padStart(4),
      (r.capYi == null ? "—" : r.capYi.toFixed(0)).padStart(8),
      (r.amountYi == null ? "—" : r.amountYi.toFixed(1)).padStart(8),
      (r.sigma == null ? "—" : r.sigma.toFixed(2)).padStart(5),
      r.grade.padStart(3), r.tight ? " ✓" : "  "
    ].join(" "));
  });
  const band = { 小盘: 0, 中盘: 0, 大盘: 0 };
  ok.slice(0, TOP).forEach(r => { if (band[r.sizeBand] != null) band[r.sizeBand]++; });
  console.log("\n前 " + Math.min(TOP, ok.length) + " 档位: " + JSON.stringify(band));
  /* 被过滤掉的也报出来，避免"静默砍掉" */
  const why = {};
  rows.forEach(r => r.drop.forEach(k => { const kk = String(k).replace(/[-\d.+%]+/g, "#"); why[kk] = (why[kk] || 0) + 1; }));
  console.log("被过滤原因（可重复计数）: " + JSON.stringify(why));
}

listToday();
if (TEST) panelTest();
