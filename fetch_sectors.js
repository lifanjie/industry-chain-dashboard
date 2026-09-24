#!/usr/bin/env node
/* =============================================================================
 * fetch_sectors.js — 板块级资金流 / 两融趋势 / 北向总额（sectors_data.js）
 *
 * 解决什么问题：
 *   链级轮动矩阵只有"链内成分股聚合"这一个视角，看不到**全市场板块**（东财行业/概念）的资金流向，
 *   也没有两融逐日变化与北向总额——而"钱从哪条链流到哪条链"恰恰需要板块层参照。
 *
 * 数据源（东财公开接口，逐级降级）：
 *   ① 板块资金流：push2 ulist（m:90+t:2 行业 / m:90+t:3 概念）→ 失败再走 push2his 单板块
 *   ② 两融逐日：datacenter RPTA_WEB_RZRQ_GGMX 按日期取最近 N 个交易日（池内个股序列 + 市场合计）
 *   ③ 北向：沪深港通每日净买入（东财 datacenter；自 2024-08 起个股实时数据已停，只有总额）
 *
 * 输出：sectors_data.js
 *   const SECTORS = {
 *     boards: [{name, type, chg, mainFlow(亿), mainPct, limitUp, rank}],       // 板块资金流排行
 *     chainMatch: { 存储产业链: {board:"半导体", flow:12.3, chg:1.2} },        // 链 → 板块映射（关键词自动配）
 *     margin: { date, market:{bal, buy, net}, top:[{code,name,bal,chgBal,chgPct}], series:[{d,bal}] },  // 两融
 *     north: { date, net, series:[{d,net}] },                                  // 北向总额
 *     heat: { up, down, flat, limitUp, limitDown, maxStreak, amount(亿), amountPctile }  // 市场温度计
 *   }
 *
 * 用法：
 *   node fetch_sectors.js                  # 全量抓取并写 sectors_data.js
 *   node fetch_sectors.js --dry            # 只打印不写文件
 *   node fetch_sectors.js --days 10        # 两融回溯交易日数
 *   node fetch_sectors.js --only boards    # 只抓板块（boards|margin|north|heat）
 *
 * 被 server.js 调用：sectors.refresh(dir)（收盘后每天一次）
 * 保护：0 有效数据时不覆盖已有文件
 * ==========================================================================*/
"use strict";
const TZ = require("./tz.js");
const fs = require("fs");
const https = require("https");
const vm = require("vm");
const path = require("path");
const Signals = require("./signals_core.js");
/* ★ 日线缓存走新鲜读取：收盘链里 doBars 先写、doSectors 再读，同进程裸 require 会拿到前一天的内容 */
const FR = require("./fresh_require.js");

const DIR = __dirname;
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const HAS = n => args.indexOf(n) >= 0;
const ONLY = (() => { const i = args.indexOf("--only"); return i >= 0 ? String(args[i + 1]) : null; })();
const DAYS = gi("--days", 10);
const DRY = HAS("--dry");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = v => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };

/* ---------- HTTP ---------- */
function fetchJson(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: headers || { "User-Agent": UA }, timeout: timeoutMs || 15000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => d += c);
      r.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("JSON 解析失败 len=" + d.length)); } });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("超时")); });
  });
}
async function getJsonRetry(url, headers, tries) {
  for (let t = 0; t < (tries || 3); t++) {
    try { return await fetchJson(url, headers); } catch (e) { await sleep(400 + t * 500); }
  }
  return null;
}
/* 多节点：push2 主站常返 502 或 socket hang up，push2delay 是官方延时源（实测可用）
 * 顺序：主站 → delay；与 server.js 的 /api/ulist 降级链同一思路 */
const EM_NODES = ["push2.eastmoney.com", "push2delay.eastmoney.com"];
async function getJsonHosts(pathAndQuery, headers, tries) {
  let last = null;
  for (const host of EM_NODES) {
    const j = await getJsonRetry("https://" + host + pathAndQuery, headers, tries || 2);
    if (j) return j;
    last = host;
    await sleep(250);
  }
  return null;
}
const EM_H = { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" };
const DC_H = { "User-Agent": UA, Referer: "https://data.eastmoney.com/" };

/* ---------- 标的池 ---------- */
function loadStocks() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DIR, "presets.js"), "utf8") + `
    ; this.__list = []; this.__presets = {};
    for (const k of Object.keys(PRESETS)) {
      PRESETS[k].stocks.forEach(s => this.__list.push({code:s.code,name:s.name,seg:s.seg,note:s.note||""}));
      this.__presets[k] = {
        label: PRESETS[k].label,
        codes: PRESETS[k].stocks.map(s=>s.code),
        segs: PRESETS[k].stocks.map(s=>s.seg).filter(function (v, i, a) { return v && a.indexOf(v) === i; })
      };
    }
  `, sb);
  const seen = {}, list = [];
  (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; list.push(x); } });
  return { list: list, presets: sb.__presets || {} };
}

/* 链 → 板块 关键词映射：链名 + 成员 seg 都参与，命中"最长词"优先；支持 sectors_match.json 手工覆盖
 * 匹配不到的链**不硬凑**（宁可没有，也不要给出错误的板块对照） */
function matchChains(presets, boards, stocks, overrides) {
  const all = (boards.industry || []).concat(boards.concept || []);
  const byName = {};
  all.forEach(b => { if (!byName[b.name]) byName[b.name] = b; });
  const res = {}, unmatched = [];
  const ov = overrides || {};
  Object.keys(presets || {}).forEach(k => {
    if (ov[k] && byName[ov[k]]) {
      const b = byName[ov[k]];
      res[k] = { board: b.name, chg: b.chg, mainFlow: b.mainFlow, mainPct: b.mainPct, matched: "手工指定" };
      return;
    }
    const label = String(presets[k].label || "").replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, "");
    const src = [label].concat((presets[k].segs || []).map(s => String(s).replace(/[^\u4e00-\u9fa5A-Za-z]/g, "")));
    const words = [];
    src.forEach(txt => { for (let n = 6; n >= 2; n--) for (let i = 0; i + n <= txt.length; i++) words.push(txt.slice(i, i + n)); });
    let best = null, bestLen = 0;
    words.forEach(w => {
      if (w.length < 2) return;
      Object.keys(byName).forEach(bn => {
        if (bn.indexOf(w) >= 0 && w.length > bestLen) { best = byName[bn]; bestLen = w.length; }
      });
    });
    if (best) res[k] = { board: best.name, chg: best.chg, mainFlow: best.mainFlow, mainPct: best.mainPct, matched: bestLen };
    else unmatched.push(k + "（" + String(presets[k].label || k).replace(/[^\u4e00-\u9fa5A-Za-z]/g, "") + "）");
  });
  res.__unmatched = unmatched;
  return res;
}

/* 手工覆盖映射（可选）：{"chainKey": "板块名"} */
function loadMatchOverrides() {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, "sectors_match.json"), "utf8")); } catch (e) { return {}; }
}

/* ---------- ① 板块资金流（东财 push2 板块列表） ---------- */
async function fetchBoards() {
  const out = { industry: [], concept: [] };
  /* 字段按"能取到"+逐步加字段两轮尝试：东财对不存在的字段会整包报错，先窄后宽更稳 */
  const fieldSets = ["f12,f14,f2,f3,f62,f184", "f12,f14,f2,f3,f62,f184,f104,f105,f128"];
  const specs = [{ type: "industry", fs: "m:90+t:2" }, { type: "concept", fs: "m:90+t:3" }];
  for (const sp of specs) {
    let diff = null, usedErr = "";
    /* 分页取全：单页 100 会漏掉一半板块（行业/概念各约 500 个），漏了就会有链匹配不到 */
    for (let page = 1; page <= 6; page++) {
      let got = null;
      for (const fields of fieldSets) {
        const path = "/api/qt/clist/get?pn=" + page + "&pz=100&po=1&np=1&fltt=2&invt=2&fid=f62&fs=" +
          encodeURIComponent(sp.fs) + "&fields=" + fields;
        const j = await getJsonHosts(path, EM_H, 2);
        if (j && j.data) {
          const d = Array.isArray(j.data.diff) ? j.data.diff : Object.keys(j.data.diff || {}).map(k => j.data.diff[k]);
          if (Array.isArray(d)) { got = d; break; }
        }
        usedErr = j ? "返回无 diff（" + JSON.stringify(j).slice(0, 80) + "）" : "所有节点请求失败（限流/网络）";
        await sleep(250);
      }
      if (!got || !got.length) break;
      diff = (diff || []).concat(got);
      if (got.length < 100) break;
      await sleep(300);
    }
    if (!diff) { console.log("    ⚠ " + sp.type + " 板块列表未取到：" + usedErr); continue; }
    diff.forEach(x => {
      const flow = num(x.f62);
      if (flow == null) return;
      /* 只保留有值的字段：东财对 f104/f105/f128 常返回 null，全存会把文件撑大一倍 */
      const b = { name: String(x.f14 || ""), code: String(x.f12 || ""), chg: r2(x.f3), mainFlow: r2(flow / 1e8), mainPct: r2(x.f184) };
      if (num(x.f104) != null) b.upN = num(x.f104);
      if (num(x.f105) != null) b.dnN = num(x.f105);
      if (x.f128) b.leader = String(x.f128);
      out[sp.type].push(b);
    });
    console.log("    ✓ " + sp.type + " " + out[sp.type].length + " 个板块");
    await sleep(300);
  }
  return out;
}

/* ---------- ② 两融逐日（全市场按日分页，一次拿全，避免"按代码分组"打成百上千请求） ---------- */
async function fetchMargin(pool, days) {
  const API = "https://datacenter-web.eastmoney.com/api/data/v1/get";
  const RZ_COLS = "DATE,SCODE,SECNAME,RZYE,RZMRE,RZYEZB";
  const q = async (cols, filter, opts) => {
    const o = opts || {};
    const url = API + "?reportName=RPTA_WEB_RZRQ_GGMX&columns=" + encodeURIComponent(cols) +
      (filter ? "&filter=" + encodeURIComponent(filter) : "") +
      "&sortColumns=" + (o.sort || "DATE,SCODE") + "&sortTypes=" + (o.types || "-1,1") +
      "&pageNumber=" + (o.page || 1) + "&pageSize=" + (o.pageSize || 500) + "&source=WEB&client=WEB";
    const j = await getJsonRetry(url, DC_H, 3);
    const data = (j && j.result && Array.isArray(j.result.data)) ? j.result.data : [];
    return { data: data, pages: (j && j.result && j.result.pages) || 0 };
  };
  /* 最新两个交易日（用于余额变化 + 增减仓榜） */
  const latestRows = await q("DATE", "", { pageSize: 1 });
  const latest = latestRows.data.length ? day(latestRows.data[0].DATE) : null;
  if (!latest) { console.log("    ⚠ 两融日期未取到"); return null; }
  const prevDate = (() => {
    const t = Date.parse(latest + "T00:00:00Z") - 86400000;
    const d = new Date(t);
    if (d.getUTCDay() === 0) return new Date(t - 2 * 86400000).toISOString().slice(0, 10);
    if (d.getUTCDay() === 6) return new Date(t - 86400000).toISOString().slice(0, 10);
    return d.toISOString().slice(0, 10);
  })();

  const poolCodes = pool.list.map(s => s.code);
  const poolSet = {}; poolCodes.forEach(c => { poolSet[c] = 1; });
  const dayData = {};        // date → { code: {bal,buy,pct,name} }
  async function fetchDay(d) {
    const rows = [];
    const first = await q(RZ_COLS, "(DATE='" + d + "')", { pageSize: 500, page: 1, sort: "SCODE", types: "1" });
    if (!first.data.length) return null;
    first.data.forEach(r => rows.push(r));
    const pages = Math.min(first.pages || 1, 12);           // 安全上限：12 页 × 500 = 6000 只
    for (let p = 2; p <= pages; p++) {
      const nx = await q(RZ_COLS, "(DATE='" + d + "')", { pageSize: 500, page: p, sort: "SCODE", types: "1" });
      if (!nx.data.length) break;
      nx.data.forEach(r => rows.push(r));
      await sleep(120);
    }
    const map = {};
    rows.forEach(r => {
      const c = String(r.SCODE);
      if (!poolSet[c]) return;
      map[c] = { name: String(r.SECNAME || ""), bal: r2(num(r.RZYE) != null ? num(r.RZYE) / 1e8 : null), buy: r2(num(r.RZMRE) != null ? num(r.RZMRE) / 1e8 : null), pct: r2(r.RZYEZB) };
    });
    return map;
  }

  const dLatest = await fetchDay(latest); await sleep(200);
  const dPrev = await fetchDay(prevDate); await sleep(200);
  if (!dLatest && !dPrev) { console.log("    ⚠ 两融明细未取到"); return null; }
  const useNew = dLatest || {}; const useOld = dPrev || {};
  console.log("    ✓ 两融明细 " + prevDate + "：" + Object.keys(useOld).length + " 只 / " + latest + "：" + Object.keys(useNew).length + " 只（池内 792）");

  const top = [];
  Object.keys(useNew).forEach(c => {
    const b = useNew[c], a = useOld[c];
    if (!b || b.bal == null) return;
    top.push({
      code: c, name: b.name, bal: b.bal, pct: b.pct,
      chgBal: a && a.bal != null ? r2(b.bal - a.bal) : null,
      chgPct: a && a.bal ? r2((b.bal / a.bal - 1) * 100) : null,
      d: latest
    });
  });
  top.sort((x, y) => (y.chgBal == null ? -1e9 : y.chgBal) - (x.chgBal == null ? -1e9 : x.chgBal));
  const withChg = top.filter(x => x.chgBal != null);
  const market = {
    date: latest, prevDate: prevDate,
    bal: top.reduce((s, x) => s + (x.bal || 0), 0),
    prevBal: withChg.reduce((s, x) => s + ((x.bal || 0) - x.chgBal), 0),
    n: top.length
  };
  market.chgBal = r2(market.bal - market.prevBal);
  market.chgPct = market.prevBal ? r2((market.bal / market.prevBal - 1) * 100) : null;
  return {
    date: latest, prevDate: prevDate, market: market,
    top: top.slice(0, 20), bottom: top.slice(-20).reverse(),
    crowded: top.filter(x => x.pct != null).sort((a, b) => b.pct - a.pct).slice(0, 15)   // 杠杆拥挤度
  };
}
function day(s) { return String(s || "").slice(0, 10); }

/* ---------- ③ 北向总额 ---------- */
async function fetchNorth() {
  const API = "https://datacenter-web.eastmoney.com/api/data/v1/get";
  /* 候选接口（东财多次改版/停更）：逐个试；全失败或数据全为 0（= 已停更）→ 返回 null，不编数字 */
  const candidates = [
    { name: "RPT_MUTUAL_DEAL_HISTORY", cols: "TRADE_DATE,NET_DEAL_AMT,BUY_AMT,SELL_AMT", date: "TRADE_DATE", net: "NET_DEAL_AMT" },
    { name: "RPT_MUTUAL_QUOTA_HISTORY", cols: "TRADE_DATE,NET_DEAL_AMT,BUY_AMT,SELL_AMT", date: "TRADE_DATE", net: "NET_DEAL_AMT" },
    { name: "RPT_MUTUAL_DEAL_HISTORY_NEW", cols: "TRADE_DATE,NET_DEAL_AMT", date: "TRADE_DATE", net: "NET_DEAL_AMT" }
  ];
  for (const cd of candidates) {
    const url = API + "?reportName=" + cd.name + "&columns=" + encodeURIComponent(cd.cols) +
      "&sortColumns=" + cd.date + "&sortTypes=-1&pageNumber=1&pageSize=20&source=WEB&client=WEB";
    const j = await getJsonRetry(url, DC_H, 2);
    const rows = (j && j.result && Array.isArray(j.result.data)) ? j.result.data : [];
    if (!rows.length) continue;
    /* 去重（同一日期多行：沪股通/深股通分列）并累加当日净买入 */
    const byDate = {};
    rows.forEach(r => {
      const d = day(r[cd.date]);
      const net = num(r[cd.net]);
      if (!d) return;
      if (!byDate[d]) byDate[d] = 0;
      if (net != null) byDate[d] += net / 1e8;
    });
    const series = Object.keys(byDate).sort().reverse().slice(0, 20).map(d => ({ d: d, net: r2(byDate[d]) }));
    const nonZero = series.filter(x => x.net != null && Math.abs(x.net) > 0.001);
    if (!nonZero.length) { console.log("    接口 " + cd.name + " 返回全 0（北向数据已停更）→ 按不可用处理"); continue; }
    console.log("    使用接口 " + cd.name + "（" + nonZero.length + " 日有数据）");
    return { date: nonZero[0].d, net: nonZero[0].net, series: nonZero, src: cd.name };
  }
  return null;
}

/* ---------- ④ 市场温度计（用本地日线缓存算，零请求） ---------- */
function buildHeat(bars, stocks) {
  /* 用最近一日收盘 vs 前一日收盘统计涨跌家数；成交额用快照不可得 → 用成交量分位近似 */
  const up = { n: 0 }, down = { n: 0 }, flat = { n: 0 };
  let limitUp = 0, limitDown = 0;
  const amounts = [];
  stocks.forEach(st => {
    const b = bars[st.code];
    if (!b || !Array.isArray(b.c) || b.c.length < 21) return;
    const n = b.c.length;
    const c1 = b.c[n - 1], c0 = b.c[n - 2];
    if (!(c0 > 0)) return;
    const chg = (c1 / c0 - 1) * 100;
    if (chg > 0.0001) up.n++; else if (chg < -0.0001) down.n++; else flat.n++;
    if (chg >= 9.8) limitUp++;
    if (chg <= -9.8) limitDown++;
    if (b.v && b.v.length) amounts.push(b.v.slice(-20).reduce((s, x) => s + (x || 0), 0) / Math.min(20, b.v.length));
  });
  const total = up.n + down.n + flat.n;
  const sorted = amounts.slice().sort((a, b) => a - b);
  const cur = sorted.length ? sorted[sorted.length - 1] : null;   // 近似：用当前 20 日均量分位
  const pctile = sorted.length ? Math.round(sorted.filter(x => x <= cur).length / sorted.length * 100) : null;
  return { up: up.n, down: down.n, flat: flat.n, total: total, limitUp: limitUp, limitDown: limitDown, upRatio: total ? Math.round(up.n / total * 1000) / 10 : null, volPctile: pctile };
}

/* ---------- 主流程 ---------- */
async function run() {
  const { list: stocks, presets } = loadStocks();
  console.log("[sectors] 池 " + stocks.length + " 只 | 链 " + Object.keys(presets).length + " 条 | 两融回溯 " + DAYS + " 日" + (ONLY ? " | 只抓 " + ONLY : ""));
  const out = { boards: null, chainMatch: null, margin: null, north: null };
  let ok = 0;

  if (!ONLY || ONLY === "boards") {
    console.log("[1/4] 板块资金流…");
    const b = await fetchBoards();
    if (b.industry.length || b.concept.length) {
      out.boards = { industry: b.industry, concept: b.concept };
      out.chainMatch = matchChains(presets, b, stocks, loadMatchOverrides());
      const matchedKeys = Object.keys(out.chainMatch).filter(k => k !== "__unmatched");
      const un = out.chainMatch.__unmatched || [];
      console.log("    ✓ 链→板块匹配成功 " + matchedKeys.length + "/" + Object.keys(presets).length + " 条" +
        (un.length ? "；未匹配（不硬凑）：" + un.join("、") : ""));
      console.log("      手工覆盖：在目录下放 sectors_match.json（{\"链key\":\"板块名\"}）即可指定");
      ok++;
    } else { out.boards = null; }
  }
  if (!ONLY || ONLY === "margin") {
    console.log("[2/4] 两融逐日…");
    try { out.margin = await fetchMargin({ list: stocks }, DAYS); if (out.margin) ok++; } catch (e) { console.log("    ⚠ 两融失败：" + e.message); }
  }
  if (!ONLY || ONLY === "north") {
    console.log("[3/4] 北向总额…");
    try { out.north = await fetchNorth(); if (out.north) ok++; else console.log("    ⚠ 北向未取到（接口已变更或停更）"); } catch (e) { console.log("    ⚠ 北向失败：" + e.message); }
  }
  if (!ONLY || ONLY === "heat") {
    console.log("[4/4] 市场温度计（本地日线缓存）…");
    try {
      const bars = FR.freshRequire(path.join(DIR, "daily_bars.js")).DAILY_BARS;
      out.heat = buildHeat(bars, stocks);
      console.log("    ✓ 涨 " + out.heat.up + " / 跌 " + out.heat.down + " / 涨停 " + out.heat.limitUp + " / 跌停 " + out.heat.limitDown);
      ok++;
    } catch (e) { console.log("    ⚠ 温度计失败：" + e.message); }
  }

  if (!ok) { console.log("[sectors] ⚠️ 全部数据源失败，未覆盖 sectors_data.js（保护已有文件）"); return { saved: false, reason: "zero-success-protected" }; }
  const meta = {
    gen: TZ.isoLocal(), pool: stocks.length,
    boards: out.boards ? { industry: out.boards.industry.length, concept: out.boards.concept.length } : null,
    chainMatched: out.chainMatch ? Object.keys(out.chainMatch).length : 0,
    marginDate: out.margin ? out.margin.date : null,
    northDate: out.north ? out.north.date : null
  };
  if (DRY) { console.log("\n[sectors] DRY：不写文件。统计 " + JSON.stringify(meta)); return { saved: false, dry: true, meta: meta }; }
  const outPath = path.join(DIR, "sectors_data.js");
  fs.writeFileSync(outPath,
    "/* sectors_data.js — 板块资金流 / 两融趋势 / 北向总额 / 市场温度计（fetch_sectors.js 于 " + meta.gen + " 生成）\n" +
    " * boards: 东财行业+概念板块主力净流入排行（mainFlow 单位：亿）\n" +
    " * chainMatch: 产业链 → 同名板块映射（关键词自动匹配，未匹配到的链不出现）\n" +
    " * margin: 池内两融余额逐日变化 + 增减仓榜（历史不足 2 日时 top 为空）\n" +
    " * north: 沪深港通每日净买入（个股级数据自 2024-08 起停止披露，只有总额）\n" +
    " * heat: 市场温度计（涨跌家数/涨跌停/量能分位），本地日线算出，零请求 */\n" +
    "const SECTORS = " + JSON.stringify(out) + ";\n" +
    "const SECTORS_META = " + JSON.stringify(meta) + ";\n" +
    "if (typeof window !== \"undefined\") { window.SECTORS = SECTORS; window.SECTORS_META = SECTORS_META; }\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { SECTORS: SECTORS, SECTORS_META: SECTORS_META };\n");
  console.log("[sectors] → " + outPath + "（" + Math.round(fs.statSync(outPath).size / 1024) + " KB）");
  return { saved: true, path: outPath, meta: meta };
}

/* ---------- 收盘后自动刷新 ---------- */
let doneDay = null;
function existingFresh(outName) {
  try {
    const head = fs.readFileSync(path.join(DIR, outName || "sectors_data.js"), "utf8").slice(0, 400);
    const m = head.match(/于\s*(\d{4}-\d{2}-\d{2})/);
    return !!m && m[1] === new Date().toISOString().slice(0, 10);
  } catch (e) { return false; }
}
async function refresh(dir, opts) {
  const o = opts || {};
  const now = new Date();
  const dayKey = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  const afterClose = (now.getHours() * 60 + now.getMinutes()) >= 15 * 60 + 5;
  if (!o.force) {
    if (!afterClose) return { skipped: true, reason: "未到收盘时间" };
    if (doneDay === dayKey) return { skipped: true, reason: "当天已生成" };
    if (existingFresh()) { doneDay = dayKey; return { skipped: true, reason: "当天文件已是最新" }; }
  }
  try {
    const r = await run();
    if (r && r.saved) doneDay = dayKey;
    return r || { saved: false };
  } catch (e) { return { saved: false, error: e.message }; }
}

module.exports = { run, refresh, fetchBoards, fetchMargin, fetchNorth, buildHeat, matchChains, loadStocks };

if (require.main === module) {
  run().then(r => { if (r && r.saved) console.log("[sectors] 完成"); process.exit(0); })
    .catch(e => { console.error("[sectors] 异常:", e); process.exit(1); });
}
