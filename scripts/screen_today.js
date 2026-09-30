#!/usr/bin/env node
/* =============================================================================
 * screen_today.js — 隔夜外部行情（美股/期货）+ 昨日A股 → 今日建仓/加仓候选
 *
 * 为什么单独写：把"美股强、所以A股跟"这种想当然的判断，换成可复核的量化组合。
 * 三个独立证据轴，各自打分后加权，并把**背离**显式标出来（最重要）：
 *   ① 板块资金（09-15 收盘，sectors_data.js）：主力净流入/涨幅 —— A股自己的钱
 *   ② 美股映射（隔夜实时，us_data.js 的 US_MAP）：同链条美股涨跌
 *   ③ 商品联动（隔夜实时期货）：原油/铜/黄金按环节传导
 * 再加两条硬轴：**弹性**（user 优先项）与**个股资金确认**。
 *
 * ⚠️ 不是涨停预测，也不构成投资建议。隔夜美股凌晨仍在交易，读数会变。
 *
 * 用法：node screen_today.js [--top 10] [--no-fetch]
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--top","--no-fetch","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/screen_today.js [--top] [--no-fetch]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs"), path = require("path"), vm = require("vm"), https = require("https");
const DIR = path.resolve(__dirname, "..");
const argv = process.argv.slice(2);
const TOP = (() => { const i = argv.indexOf("--top"); return i >= 0 ? +argv[i + 1] : 10; })();
const NO_FETCH = argv.includes("--no-fetch");

const globals = (file, names) => {
  const sb = {}; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DIR, file), "utf8") +
    "\n;this.__R={" + names.map(n => n + ":(typeof " + n + "!=='undefined'?" + n + ":undefined)").join(",") + "};", sb);
  return sb.__R;
};
const snap = JSON.parse(fs.readFileSync(path.join(DIR, "market_latest.json"), "utf8"));
const { DAILY_BARS } = globals("daily_bars.js", ["DAILY_BARS"]);
const { PRESETS } = globals("presets.js", ["PRESETS"]);
const { QUAL } = globals("quality.js", ["QUAL"]);
const { FIN } = globals("fin_data.js", ["FIN"]);
const { CHARACTER } = globals("character_data.js", ["CHARACTER"]);
const { HISTORY_RECENT } = globals("history_recent.js", ["HISTORY_RECENT"]);
const { SECTORS } = globals("sectors_data.js", ["SECTORS"]);
const { US_MAP } = globals("us_data.js", ["US_MAP"]);
const HC = require("../src/core/history_core.js");
const Signals = require("../src/core/signals_core.js");

/* ---------------- 外部行情 ---------------- */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126 Safari/537.36";
function getBuf(url, headers) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: Object.assign({ "User-Agent": UA }, headers), timeout: 12000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return rej(new Error("HTTP " + r.statusCode)); }
      const c = []; r.on("data", d => c.push(d)); r.on("end", () => res(Buffer.concat(c)));
    });
    req.on("timeout", () => req.destroy(new Error("超时")));
    req.on("error", rej);
  });
}
const dec = (b, e) => { try { return new TextDecoder(e).decode(b); } catch (x) { return b.toString("latin1"); } };

const US_CODES = ["usDJI", "usIXIC", "usINX", "usNDX", "hkHSI", "hkHSCEI", "hkHSTECH"];
Object.keys(US_MAP || {}).forEach(k => { if (US_CODES.indexOf(k) < 0) US_CODES.push(k); });
/* 新浪 hf_ 外盘期货：[0]=现价 [4]=最高 [5]=最低 [6]=时间 [7]=昨收 [8]=今开 [12]=日期 [13]=名称 */
const FUT_CODES = ["hf_CHA50CFD", "hf_CL", "hf_HG", "hf_GC", "hf_SI", "hf_ES", "hf_NQ", "hf_NK"];

async function fetchExternal() {
  const us = {}, fut = {};
  try {
    const txt = dec(await getBuf("https://qt.gtimg.cn/q=" + US_CODES.join(","), { Referer: "https://gu.qq.com/" }), "gbk");
    txt.split(";").forEach(line => {
      const m = line.match(/v_([A-Za-z0-9_]+)="([^"]*)"/); if (!m) return;
      const f = m[2].split("~"); if (f.length < 33) return;
      const chg = parseFloat(f[32]);
      if (isFinite(chg)) us[m[1]] = { name: f[1], price: parseFloat(f[3]), chg: chg };
    });
  } catch (e) { console.log("  ⚠ 美股抓取失败：" + e.message); }
  try {
    const txt = dec(await getBuf("https://hq.sinajs.cn/list=" + FUT_CODES.join(","), { Referer: "https://finance.sina.com.cn/" }), "gbk");
    txt.split(";").forEach(line => {
      const m = line.match(/hq_str_([A-Za-z0-9_]+)="([^"]*)"/); if (!m || !m[2].trim()) return;
      const f = m[2].split(",");
      const px = parseFloat(f[0]), prev = parseFloat(f[7]);
      if (!isFinite(px) || !isFinite(prev) || !prev) return;
      fut[m[1]] = { name: f[13] || m[1], price: px, prev: prev, chg: (px / prev - 1) * 100, t: f[6] || "" };
    });
  } catch (e) { console.log("  ⚠ 期货抓取失败：" + e.message); }
  return { us: us, fut: fut };
}

/* ---------------- 内部数据装配（与 screen_upside.js 同口径）---------------- */
const meta = {}, stocks = [];
Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => {
  if (!meta[s.code]) { meta[s.code] = { name: s.name, seg: s.seg, chains: [] }; stocks.push(s); }
  if (meta[s.code].chains.indexOf(k) < 0) meta[s.code].chains.push(k);
}));
const map = {};
Object.keys(snap.stocks || {}).forEach(c => {
  const d = snap.stocks[c];
  map[c] = { f2: d.price, f3: d.chg, f5: d.vol, f6: d.amount, f8: d.turnover,
    f20: d.mcap, f21: d.fcap, f62: d.mainFlow, f184: d.mainPct, name: d.name };
});
const spark = {};
Object.keys(DAILY_BARS).forEach(c => { const b = DAILY_BARS[c]; if (b && Array.isArray(b.c)) spark[c] = { firstClose: b.y0, closes: b.c, vols: b.v || null }; });
function trendInds(sp) {
  if (!sp || !Array.isArray(sp.closes) || sp.closes.length < 20) return { chg5: null, chg20: null, ma5: null, ma20: null };
  const c = sp.closes, n = c.length;
  return {
    chg5: n >= 6 ? (c[n - 1] / c[n - 6] - 1) * 100 : null,
    chg20: n >= 21 ? (c[n - 1] / c[n - 21] - 1) * 100 : null,
    ma5: c.slice(-5).reduce((a, x) => a + x, 0) / 5,
    ma20: c.slice(-20).reduce((a, x) => a + x, 0) / 20
  };
}
const hist = (() => {
  if (!HISTORY_RECENT || !HISTORY_RECENT.length) return [];
  const maxCount = HISTORY_RECENT.reduce((a, d) => Math.max(a, d.count || 0), 0);
  return HC.buildIndex(HISTORY_RECENT.map(d => ({
    date: d.date, partial: d.partial === true, coverage: { pool: maxCount },
    stocks: Object.keys(d.rows || {}).reduce((o, c) => {
      const r = d.rows[c];
      o[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
      return o;
    }, {})
  }))) || [];
})();

/* ---------------- 板块（09-15 收盘）与"环节→板块"匹配 ---------------- */
const BOARD = {};
["industry", "concept"].forEach(k => (SECTORS.boards[k] || []).forEach(b => {
  if (!BOARD[b.name] || Math.abs(b.mainFlow) > Math.abs(BOARD[b.name].mainFlow)) { BOARD[b.name] = b; }
}));
const boardNames = Object.keys(BOARD);
function boardOf(seg) {
  const toks = String(seg || "").split(/[\/、·\s]+/).filter(t => t.length >= 2);
  let best = null;
  boardNames.forEach(bn => {
    let hit = 0;
    toks.forEach(t => { if (bn.indexOf(t) >= 0 || t.indexOf(bn) >= 0) hit = Math.max(hit, Math.min(bn.length, t.length)); });
    if (hit > 0) {
      const b = BOARD[bn];
      if (!best || hit > best.hit || (hit === best.hit && Math.abs(b.mainFlow) > Math.abs(best.b.mainFlow))) best = { hit: hit, b: b, name: bn };
    }
  });
  return best;
}

/* ---------------- 商品联动（按环节） ---------------- */
function commodityTilt(seg, F) {
  const oil = F["hf_CL"] ? F["hf_CL"].chg : 0, cu = F["hf_HG"] ? F["hf_HG"].chg : 0, au = F["hf_GC"] ? F["hf_GC"].chg : 0;
  const s = String(seg || ""); const why = []; let v = 0;
  if (/油服|石油石化|油气|油运|钻井/.test(s)) { v += oil * 1.2; why.push("原油" + oil.toFixed(2) + "%×1.2(上游/服务)"); }
  if (/航空|机场/.test(s)) { v -= oil * 1.0; why.push("原油" + oil.toFixed(2) + "%×-1.0(燃油成本)"); }
  if (/燃气|煤炭/.test(s)) { v += oil * 0.4; why.push("原油×0.4(能源替代)"); }
  if (/化工|塑料|膜材料|橡胶/.test(s)) { v -= oil * 0.3; why.push("原油×-0.3(原料成本)"); }
  if (/铜/.test(s)) { v += cu * 1.0; why.push("美铜" + cu.toFixed(2) + "%"); }
  if (/黄金/.test(s)) { v += au * 1.0; why.push("黄金" + au.toFixed(2) + "%"); }
  return { v: v, why: why };
}

/* ---------------- 主流程 ---------------- */
(async () => {
  const ext = NO_FETCH ? { us: {}, fut: {} } : await fetchExternal();
  const F = ext.fut, U = ext.us;
  const a50 = F["hf_CHA50CFD"] ? F["hf_CHA50CFD"].chg : null;
  const oil = F["hf_CL"] ? F["hf_CL"].chg : null;
  const es = F["hf_ES"] ? F["hf_ES"].chg : null;

  console.log("=== 隔夜外部行情（抓取于 " + new Date().toLocaleString("zh-CN") + "）===");
  console.log("  美股指数：" + ["usDJI", "usIXIC", "usINX"].filter(k => U[k]).map(k => U[k].name + " " + (U[k].chg >= 0 ? "+" : "") + U[k].chg.toFixed(2) + "%").join("　"));
  console.log("  港股（09-15收盘）：" + ["hkHSI", "hkHSCEI", "hkHSTECH"].filter(k => U[k]).map(k => U[k].name + " " + U[k].chg.toFixed(2) + "%").join("　"));
  console.log("  期货：" + Object.keys(F).map(k => F[k].name + " " + (F[k].chg >= 0 ? "+" : "") + F[k].chg.toFixed(2) + "%").join("　"));
  if (a50 != null) console.log("  → A50期货 " + (a50 >= 0 ? "+" : "") + a50.toFixed(2) + "% ，与美股" +
    ((es != null && a50 * es < 0) ? "**背离**（A股预期相对抗跌）" : "同向") + "；原油 " + (oil >= 0 ? "+" : "") + oil.toFixed(2) + "%");
  console.log("  昨日A股宽度（09-15收盘）：涨 " + SECTORS.heat.up + " / 跌 " + SECTORS.heat.down +
    " / 涨停 " + SECTORS.heat.limitUp + " / 跌停 " + SECTORS.heat.limitDown + "　上涨占比 " + SECTORS.heat.upRatio + "%");

  /* 美股→A股 联动分：权重1记1.0、权重2记0.5 */
  const link = {}, linkWhy = {}, linkW = {};
  Object.keys(US_MAP || {}).forEach(tk => {
    const u = U[tk]; if (!u) return;
    (US_MAP[tk].items || []).forEach(it => {
      const code = it[0], lab = it[1], w = it[2] === 1 ? 1.0 : 0.5;
      link[code] = (link[code] || 0) + u.chg * w;
      linkW[code] = (linkW[code] || 0) + w;
      (linkWhy[code] = linkWhy[code] || []).push(u.name + " " + (u.chg >= 0 ? "+" : "") + u.chg.toFixed(2) + "%→" + lab);
    });
  });

  /* 信号（连续资金流/放量新高/股性升温等） */
  const sig = (() => {
    try {
      const r = Signals.evalAll({
        stocks: stocks, map: map, bars: DAILY_BARS, meta: {}, hist: hist,
        char: CHARACTER || null, grades: null,
        trendOf: code => spark[code] ? trendInds(spark[code]) : { chg20: null }
      }) || {};
      const byCode = {};
      Object.keys(r.byType || {}).forEach(t => (r.byType[t].items || []).forEach(it => { (byCode[it.code] = byCode[it.code] || []).push(t); }));
      return byCode;
    } catch (e) { console.log("  ⚠ 信号计算失败：" + e.message); return {}; }
  })();

  const limitOf = c => (c.startsWith("30") || c.startsWith("68")) ? 20 : 10;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const all = stocks.map(st => {
    const code = st.code, q = map[code] || {}, b = DAILY_BARS[code] || {}, ch = CHARACTER[code] || {};
    const closes = Array.isArray(b.c) ? b.c : [], vols = Array.isArray(b.v) ? b.v : [], n = closes.length;
    /* 名称优先取**收盘快照**里的：PRESETS 里的名字不带头部标记，
     * 用它判 ST 会完全失效（实测 ST 剔除数 = 0，而池里确有 ST华谊/ST荃银/ST南都）。 */
    const nm = q.name || st.name;
    const isST = /ST|退/.test(nm);
    const m = { code: code, name: nm, seg: st.seg, limit: isST ? 5 : limitOf(code), isST: isST,
      price: q.f2, chg: q.f3, turnover: q.f8, mainFlow: q.f62, mainPct: q.f184, fcap: q.f21 };
    const g = QUAL.grade ? QUAL.grade(FIN[code]) : null;
    m.grade = g ? g.grade : null;
    m.lu = ch.lu; m.big = ch.big; m.sigma = ch.sigma; m.amp = ch.amp; m.s30 = ch.s30; m.s = ch.s;
    if (n >= 20) {
      const hi = Math.max.apply(null, closes), lo = Math.min.apply(null, closes);
      m.posPct = hi > lo ? (closes[n - 1] - lo) / (hi - lo) * 100 : null;
      const t = trendInds(spark[code]);
      m.chg5 = t.chg5; m.chg20 = t.chg20; m.ma20 = t.ma20;
      m.aboveMa20 = t.ma20 != null && closes[n - 1] > t.ma20;
      if (vols.length >= 6) { const p5 = vols.slice(-6, -1).reduce((a, x) => a + x, 0) / 5; m.volRatio = p5 > 0 ? vols[vols.length - 1] / p5 : null; }
    }
    m.signals = sig[code] || [];
    m.board = boardOf(st.seg);
    m.link = link[code] || 0; m.linkWhy = linkWhy[code] || [];
    m.comm = commodityTilt(st.seg, F);
    return m;
  });

  /* ---------- 板块级外部信号 ----------
   * 为什么需要：个股常常不在 US_MAP 里（如长川科技 300604），但它所属的**半导体设备**
   * 承接的是 TSM/AMAT/LRCX/KLAC/ASML —— 那批隔夜是跌的。只看个股映射会漏掉这种链条级利空。
   * 做法：把每个美股标的按权重累加到其映射A股所在板块，得到该板块的"美股隐含涨跌"。 */
  const boardExt = {};
  Object.keys(US_MAP || {}).forEach(tk => {
    const u = U[tk]; if (!u) return;
    (US_MAP[tk].items || []).forEach(it => {
      const st = all.find(x => x.code === it[0]);
      if (!st || !st.board) return;
      const w = it[2] === 1 ? 1 : 0.5;
      const e = boardExt[st.board.name] = boardExt[st.board.name] || { sum: 0, w: 0, us: [] };
      e.sum += u.chg * w; e.w += w;
      /* 去重要用**将要 push 的整串**：先前用 u.name 去查、却 push "名称+涨跌幅"，
       * 永远查不到，同一只美股会被重复列出（实测出现"台积电 -0.90%"×3）。 */
      const tag = u.name + " " + (u.chg >= 0 ? "+" : "") + u.chg.toFixed(2) + "%";
      if (e.us.indexOf(tag) < 0) e.us.push(tag);
    });
  });
  Object.keys(boardExt).forEach(k => { boardExt[k].val = boardExt[k].w ? boardExt[k].sum / boardExt[k].w : 0; });
  const boardExtOf = m => (m.board && boardExt[m.board.name]) ? boardExt[m.board.name].val : null;

  /* ---------- 三条轴打分（各 0-100）---------- */
  /* 弹性用**分位数排名**而不是硬阈值：实测硬上限会让大量热门股一起撞顶
   * （一批票挤在 78~99 分），排名制才能把「相对谁更活」分开。
   * 权重合计 1.00：涨停基因 .18 / 异动 .12 / 波动率 .16 / 振幅 .10 /
   *                30日股性 .16 / 盘子小 .13 / 20cm .15 */
  let EL = null;
  function scoreElastic(m) {
    if (!EL) return 50;
    return 100 * (
      0.18 * EL.lu(m) + 0.12 * EL.big(m) + 0.16 * EL.sigma(m) + 0.10 * EL.amp(m) +
      0.16 * EL.s30(m) + 0.13 * EL.fcapInv(m) + 0.15 * (m.limit === 20 ? 1 : 0)
    );
  }
  function scoreSector(m) {
    if (!m.board) return { s: 40, why: "无匹配板块" };
    const b = m.board.b;
    const s = clamp((b.mainFlow + 10) / 50, 0, 1) * 60 + clamp((b.chg + 3) / 6, 0, 1) * 40;
    return { s: s, why: m.board.name + " " + (b.chg >= 0 ? "+" : "") + b.chg.toFixed(2) + "% 主力" + (b.mainFlow >= 0 ? "+" : "") + b.mainFlow.toFixed(1) + "亿" };
  }
  function scoreUS(m) {
    /* 个股映射换算成"等效涨跌幅"（除以权重和），再与板块级外部信号混合，
     * 这样"个股无映射但有板块映射"的票也能拿到正确方向（如半导体设备 → 利空）。 */
    const w = linkW[m.code];
    const own = w ? m.link / w : null;
    const be = boardExtOf(m);
    const raw = (own != null && be != null) ? 0.7 * own + 0.3 * be : (own != null ? own : (be != null ? be : 0));
    const s = clamp((raw + 1.2) / 2.4, 0, 1) * 100;
    const why = m.linkWhy.slice(0, 2);
    if (be != null && m.board) why.push("板块隐含 " + (be >= 0 ? "+" : "") + be.toFixed(2) + "%（" + m.board.name + "）");
    return { s: s, raw: raw, why: why.join("；") || "无美股映射" };
  }
  function scoreComm(m) {
    const s = clamp((m.comm.v + 4) / 8, 0, 1) * 100;
    return { s: s, why: m.comm.why.join("；") || "无商品联动" };
  }
  function scoreCapital(m) {
    let s = 50, why = [];
    if (m.mainFlow != null) {
      const yi = m.mainFlow / 1e8;
      s += clamp(yi / 2, -1, 1) * 25;
      why.push("主力" + (yi >= 0 ? "+" : "") + yi.toFixed(2) + "亿");
    }
    if (m.mainPct != null) { s += clamp(m.mainPct / 15, -1, 1) * 15; why.push("占比" + m.mainPct.toFixed(1) + "%"); }
    if (m.posPct != null) { s += m.posPct < 40 ? 12 : (m.posPct < 65 ? 6 : -10); why.push("区间位" + m.posPct.toFixed(0) + "%"); }
    if (m.volRatio != null) { s += (m.volRatio >= 1.3 && m.volRatio <= 3.5) ? 8 : (m.volRatio > 5 ? -8 : 0); why.push("量比" + m.volRatio.toFixed(2)); }
    if (m.aboveMa20) { s += 6; why.push("站上MA20"); } else { s -= 6; why.push("跌破MA20"); }
    if (m.signals.length) { s += 6 * m.signals.length; why.push("信号" + m.signals.join("+")); }
    return { s: clamp(s, 0, 100), why: why };
  }
  function scoreQuality(m) {
    const g = m.grade;
    return { s: g === "A" ? 100 : g === "B" ? 70 : g === "C" ? 40 : 10, why: "质量" + (g || "?") };
  }

  /* 硬性排除 */
  const excluded = { st: [], limitUp: [], noPrice: [], dGrade: [], flowOut: [] };
  const pool = all.filter(m => {
    if (m.price == null || !(m.price > 0)) { excluded.noPrice.push(m); return false; }
    if (m.isST) { excluded.st.push(m); return false; }
    if (m.grade === "D") { excluded.dGrade.push(m); return false; }
    if (m.chg != null && m.chg >= m.limit - 0.6) { excluded.limitUp.push(m); return false; }   // 09-15 已涨停
    /* 建仓/加仓必须有资金在流入：昨日主力净流出的票，弹性再大也是逆水行舟。
     * 不设这条时选出过"主力 -0.00亿、20日 -22.7%"的票，属于无支撑的纯博弈。 */
    if (m.mainFlow != null && m.mainFlow < 0) { excluded.flowOut.push(m); return false; }
    return true;
  });

  /* 分位数排名器：在**可用池内**排名，衡量的是「相对弹性」而非绝对值 */
  function ranker(get) {
    const vals = pool.map(get).filter(v => v != null && isFinite(v)).slice().sort((a, b) => a - b);
    return m => {
      const v = get(m);
      if (v == null || !isFinite(v) || !vals.length) return 0.5;
      let lo = 0, hi = vals.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (vals[mid] < v) lo = mid + 1; else hi = mid; }
      let up = lo; while (up < vals.length && vals[up] === v) up++;
      return ((lo + up) / 2) / Math.max(1, vals.length - 1);
    };
  }
  EL = {
    lu: ranker(m => m.lu), big: ranker(m => m.big), sigma: ranker(m => m.sigma),
    amp: ranker(m => m.amp), s30: ranker(m => m.s30),
    fcapInv: ranker(m => (m.fcap == null ? null : -m.fcap))
  };

  /* 加权：弹性权重最高（用户优先），但"值得建仓"必须有资金或外部催化支撑 */
  const W = { elastic: 0.30, capital: 0.22, sector: 0.20, us: 0.15, comm: 0.08, quality: 0.05 };
  pool.forEach(m => {
    const e = scoreElastic(m), c = scoreCapital(m), sec = scoreSector(m), u = scoreUS(m), cm = scoreComm(m), q = scoreQuality(m);
    m.parts = { elastic: e, capital: c, sector: sec, us: u, comm: cm, quality: q };
    m.total = e * W.elastic + c.s * W.capital + sec.s * W.sector + u.s * W.us + cm.s * W.comm + q.s * W.quality;
    /* 背离：用**方向明确的原始量**判断，而不是拿 0-100（中性=50）的分去比 ——
     * 后者会把"无美股映射"误判成"外部弱"。 */
    const bx = boardExtOf(m), bf = m.board ? m.board.b.mainFlow : null;
    if (bx != null && bf != null && bx > 0.4 && bf < -20) m.diverge = "外部强/A股资金大幅流出";
    else if (bx != null && bf != null && bx < -0.4 && bf > 10) m.diverge = "A股资金强/外部链条走弱";
    else if (m.comm.v > 1 && bf != null && bf < -3) m.diverge = "商品大涨但A股同链资金流出";
    else m.diverge = "";
  });
  pool.sort((a, b) => b.total - a.total);

  console.log("\n=== 昨日A股（09-15 收盘）宽度与筛除 ===");
  console.log("  样本池 " + all.length + " 只 → 可用 " + pool.length +
    "（剔除：ST " + excluded.st.length + "、质量D " + excluded.dGrade.length + "、09-15已涨停 " + excluded.limitUp.length +
    "、昨日主力净流出 " + excluded.flowOut.length + "、无价 " + excluded.noPrice.length + "）");

  /* 分散约束：同一环节最多 2 只、同一板块最多 3 只。
   * 不加约束时前 10 名里有 7 只 PCB（因为 PCB 的板块分与美股分都最高）——
   * 那是"押注一个板块"，不是"10 个标的"。 */
  const picked = [];
  const segN = {}, boardN = {};
  for (const m of pool) {
    const sg = m.seg, bd = m.board ? m.board.name : "-";
    if ((segN[sg] || 0) >= 2 || (boardN[bd] || 0) >= 3) continue;
    segN[sg] = (segN[sg] || 0) + 1; boardN[bd] = (boardN[bd] || 0) + 1;
    picked.push(m);
    if (picked.length >= TOP) break;
  }

  console.log("\n════════ 今日建仓/加仓候选 TOP " + TOP + "（按 弹性30% + 个股资金22% + 板块资金20% + 美股映射15% + 商品8% + 质量5%）════════");
  console.log("（已加分散约束：同一环节 ≤2 只、同一板块 ≤3 只）");
  picked.forEach((m, i) => {
    const p = m.parts;
    console.log("\n" + String(i + 1).padStart(2) + ". [" + m.total.toFixed(1) + "分] " + m.name + " " + m.code +
      "　" + m.seg + "（" + m.limit + "cm）" + (m.diverge ? "　⚠ " + m.diverge : ""));
    console.log("     现价 " + m.price + "　昨日 " + (m.chg >= 0 ? "+" : "") + (m.chg == null ? "?" : m.chg.toFixed(2)) + "%" +
      "　换手 " + (m.turnover == null ? "—" : m.turnover.toFixed(1) + "%") +
      "　主力 " + (m.mainFlow == null ? "—" : (m.mainFlow / 1e8).toFixed(2) + "亿/" + (m.mainPct == null ? "—" : m.mainPct.toFixed(1) + "%")) +
      "　流通 " + (m.fcap == null ? "—" : (m.fcap / 1e8).toFixed(0) + "亿") + "　质量 " + m.grade);
    console.log("     弹性 " + p.elastic.toFixed(0) + "｜资金 " + p.capital.s.toFixed(0) + "｜板块 " + p.sector.s.toFixed(0) +
      "｜美股 " + p.us.s.toFixed(0) + "｜商品 " + p.comm.s.toFixed(0) + "｜质量 " + p.quality.s.toFixed(0));
    console.log("     弹性因子：涨停基因 " + (m.lu || 0) + " 次 / 异动 " + (m.big || 0) + " 次 / 波动率 " + (m.sigma || "—") +
      " / 振幅 " + (m.amp || "—") + " / 30日股性 " + (m.s30 || "—") + " / 20日 " + (m.chg20 == null ? "—" : m.chg20.toFixed(1) + "%") +
      " / 区间位 " + (m.posPct == null ? "—" : m.posPct.toFixed(0) + "%"));
    console.log("     A股证据：" + p.capital.why.join("；") + "　|　板块：" + p.sector.why);
    console.log("     外部证据：美股 " + p.us.why + "　|　商品 " + p.comm.why);
    console.log("     趋势位置：" + (m.aboveMa20 ? "站上MA20" : "⚠ 跌破MA20（下跌趋势中抢反弹）") +
      "｜20日 " + (m.chg20 == null ? "—" : (m.chg20 >= 0 ? "+" : "") + m.chg20.toFixed(1) + "%") +
      "｜区间位 " + (m.posPct == null ? "—" : m.posPct.toFixed(0) + "%") +
      ((m.fcap || 0) / 1e8 > 1000 ? "｜⚠ 流通 " + (m.fcap / 1e8).toFixed(0) + "亿（大盘，实际弹性受限）" : ""));
  });

  /* 被排除的 09-15 涨停股（隔日风险高，但用户若要"打板"会关心） */
  const lu = excluded.limitUp.slice().sort((a, b) => (b.mainFlow || 0) - (a.mainFlow || 0));
  if (lu.length) {
    console.log("\n──── 09-15 已封涨停（隔日追高风险高，仅供观察）────");
    lu.slice(0, 8).forEach(m => console.log("  " + m.name + " " + m.code + "　" + m.seg +
      "　昨日 +" + m.chg.toFixed(2) + "%　主力 " + (m.mainFlow == null ? "—" : (m.mainFlow / 1e8).toFixed(2) + "亿") +
      "　流通 " + (m.fcap == null ? "—" : (m.fcap / 1e8).toFixed(0) + "亿") + "　质量 " + m.grade));
  }

  /* 外部共振型备选：所属板块的"美股隐含涨跌"为正 → 隔夜外部与A股资金不冲突 */
  const extOk = pool.filter(m => { const bx = boardExtOf(m); return bx != null && bx > 0.25; }).slice(0, 6);
  if (extOk.length) {
    console.log("\n──── 备选：外部共振型（所属板块隔夜美股隐含为正，不与A股资金冲突）────");
    extOk.forEach((m, i) => {
      const bx = boardExtOf(m);
      console.log("  " + (i + 1) + ". " + m.name + " " + m.code + "　" + m.seg + "（" + m.limit + "cm）　" + m.total.toFixed(1) + "分" +
        "　板块隐含 " + (bx >= 0 ? "+" : "") + bx.toFixed(2) + "%　板块资金 " + (m.board.b.mainFlow >= 0 ? "+" : "") + m.board.b.mainFlow.toFixed(1) + "亿" +
        "　弹性 " + m.parts.elastic.toFixed(0) + "｜资金 " + m.parts.capital.s.toFixed(0));
    });
  }

  /* 背离提示：外部与A股资金方向冲突——这是本脚本最该被看到的部分 */
  console.log("\n──── 背离提示（外部与A股资金方向冲突）────");
  const seen = {};
  all.forEach(m => {
    if (!m.board || seen[m.board.name]) return;
    const be = boardExt[m.board.name]; if (!be) return;
    const bf = m.board.b.mainFlow;
    if (be.val > 0.4 && bf < -20) {
      seen[m.board.name] = 1;
      console.log("  ⚠ " + m.board.name + "：隔夜美股同链 " + be.us.slice(0, 3).join(" / ") + " 走强（板块隐含 +" + be.val.toFixed(2) +
        "%）但昨日A股主力净流出 " + bf.toFixed(1) + "亿 → 逆资金流，追高需谨慎");
    } else if (be.val < -0.4 && bf > 10) {
      seen[m.board.name] = 1;
      console.log("  ⚠ " + m.board.name + "：昨日A股主力净流入 +" + bf.toFixed(1) + "亿，但隔夜美股同链 " + be.us.slice(0, 3).join(" / ") +
        " 走弱（板块隐含 " + be.val.toFixed(2) + "%）→ 外部逆风，注意开盘情绪");
    }
  });
  if (oil != null && oil > 3) {
    const oilB = Object.keys(BOARD).filter(n => /石油石化|油服|油气/.test(n));
    oilB.forEach(n => { if (BOARD[n].mainFlow < 0) console.log("  ⚠ " + n + "：原油隔夜 +" + oil.toFixed(2) + "% 但昨日A股主力净流出 " + BOARD[n].mainFlow.toFixed(1) + "亿 → 尚未被A股定价，属博弈项而非资金确认"); });
  }

  console.log("\n⚠ 不是涨停预测，也不构成投资建议。局限：");
  console.log("   · 昨日A股＝2026-09-15 收盘；外部行情抓取于此刻，**美股尚在交易中，收盘前会变**");
  console.log("   · 商品「联动」与美股「映射」来自 us_data.js 的人工映射表与商品→环节规则，是**相关性假设**，不是因果");
  console.log("   · 弹性因子（涨停基因/波动率/振幅/股性）是「波动大」的度量，**波动大是双向的**，放大了回撤风险");
  console.log("   · 无法预判涨停；请自行核实公告、解禁、业绩、监管等基本面信息后再做决定");
})();
