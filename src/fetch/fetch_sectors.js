#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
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
 *     margin: { date, market:{bal,buy,net}, top:[{code,name,bal,chgBal,chgPct}], series:[{d,bal}],   // 两融（raw 只内部用）
 *               verify:{src:HOST,exchange:"SSE",date,n,exact,maxAbs,ok,why,truncated?} },  // ★ 上交所官方第二源逐只对拍（只核不改）
 *     north: { date, metric:"dealAmt", dealAmt, ratio, series:[{d,dealAmt}],     // ★ 北向**成交活跃度**（不是净流入）
 *              net:null, src },                                                  //   net 自 2024-08 起停披露，明确 null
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
const TZ = require("../shared/tz.js");
const fs = require("fs");
const https = require("https");
const vm = require("vm");
const path = require("path");
const Signals = require("../core/signals_core.js");
/* ★ 日线缓存走新鲜读取：收盘链里 doBars 先写、doSectors 再读，同进程裸 require 会拿到前一天的内容 */
const FR = require("../shared/fresh_require.js");
const SV = require("./sectors_verify.js");   /* 两融独立复核：上交所官方第二源（见 docs/roadmap.md §一百八十五） */
const EM = require("../shared/em_urls.js");   /* ★ C3：东财 URL/参数唯一实现 */
const TD = require("../shared/trading_days.js");   /* ★ C4：上一交易日走日历（周末启发式只做回退） */
/* ★ C4（2026-11-17）：两融"上一交易日"唯一入口。日历判不了（年份没公告/早于日历起点）才回退
 *   旧的周末启发式（UTC 锚日历平移，语义正确但不跳节假日）——回退时如实 note，不装作日历判的。 */
const prevTradeDayOf = latest => require("./academic_feeds.js").prevTradeDayOf(latest, TD);

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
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
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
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
  /* 字段两轮尝试：东财对不存在的字段会整包报错。
   * ★ 2026-11-11 改**宽集优先**（原先窄集在前，一成功就 break ⇒ `f128/f140/f104/f105` **从未落盘**，
   *   实测 1027 个板块的 `leader` 覆盖率 0/1027，面板「领涨股」列全是"—"）。宽集失败再退窄集，只少几列、不丢板块。 */
  const fieldSets = ["f12,f14,f2,f3,f62,f184,f104,f105,f128,f140", "f12,f14,f2,f3,f62,f184"];
  const specs = [{ type: "industry", fs: "m:90+t:2" }, { type: "concept", fs: "m:90+t:3" }];
  for (const sp of specs) {
    const primary = await require("./academic_feeds.js").sector(sp, r2);
    if (primary) { out[sp.type] = primary; out[sp.type + "Source"] = "academic-research"; continue; }
    let diff = null, usedErr = "";
    /* 分页取全：单页 100 会漏掉一半板块（行业/概念各约 500 个），漏了就会有链匹配不到 */
    for (let page = 1; page <= 6; page++) {
      let got = null;
      for (const fields of fieldSets) {
        const path = EM.clistUrl({ page: page, fs: sp.fs, fields: fields });   /* ★ C3：URL 唯一实现 */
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
      if (x.f140) b.leaderCode = String(x.f140);   /* f140 = 领涨股代码 ⇒ 面板点得开它的图表 */
      out[sp.type].push(b);
    });
    console.log("    ✓ " + sp.type + " " + out[sp.type].length + " 个板块");
    await sleep(300);
  }
  return out;
}

/* ---------- ①b 板块资金流**第二源**：腾讯板块排行（东财 push2 被限流时） ----------
 * 实现与实测依据都在 `src/fetch/boards_fallback.js`（含"为什么不是 datacenter-web"的结论：
 * 那个主机没有板块资金流报表，6 个候选 reportName 全 9501）。这里只做**注入**：
 * 带 UA/Referer 的 transport 是本文件的 `getJsonRetry`，模块自己不发请求（离线可测）。 */
const BFB = require("./boards_fallback.js");
const TX_H = Object.assign({ "User-Agent": UA }, BFB.TX_H);
const { tencentBoardUrl, txBoardRow, mergeBoards } = BFB;
const fetchBoardsTencent = (opts) => BFB.fetchBoardsTencent(Object.assign({ getJson: u => getJsonRetry(u, TX_H, 2) }, opts || {}));
const fetchBoardsFtshare = (o) => (String(process.env.SECTORS_FTSHARE || "") === "0" ? Promise.resolve({ industry: [], concept: [], day: null, ok: false, error: "SECTORS_FTSHARE=0" }) : BFB.fetchBoardsFtshare(o));   /* 板块资金流**同口径第二源**：FTShare `eastmoney-sector-flow`（只有资金流列，见 ftshare_boards.js） */

/* ---------- ①c 板块资金流**第三源**：ashareapi `/v1/sector`。解析/单位分档/三源顺序都在 `boards_ashare.js`，
 * 这里只注入取数口：`ashare_source` 是唯一对接实现（**可选依赖**，SDK 没装即 not_configured ⇒ 照走前两源）。 */
const BS = require("./boards_ashare.js");
const fetchBoardsAshare = (o) => { const A = require("./ashare_source.js"); return BS.fetchBoardsAshare(Object.assign({ sector: (x) => A.api.sector(x) }, o || {})); };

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
  const prevDate = prevTradeDayOf(latest);   /* ★ C4：日历优先，判不了才回退周末启发式 */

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
      map[c] = { name: String(r.SECNAME || ""), bal: r2(num(r.RZYE) != null ? num(r.RZYE) / 1e8 : null), buy: r2(num(r.RZMRE) != null ? num(r.RZMRE) / 1e8 : null), pct: r2(r.RZYEZB), raw: num(r.RZYE) };
    });
    return map;
  }

  const dLatest = await fetchDay(latest); await sleep(200);
  const dPrev = await fetchDay(prevDate); await sleep(200);
  if (!dLatest && !dPrev) { console.log("    ⚠ 两融明细未取到"); return null; }
  const useNew = dLatest || {}; const useOld = dPrev || {};
  console.log("    ✓ 两融明细 " + prevDate + "：" + Object.keys(useOld).length + " 只 / " + latest + "：" + Object.keys(useNew).length + " 只（池内 792）");
  /* ★ 独立复核（第二源 = 上交所官方）：只对拍、不改数；失败/休市一律 ok:null，不影响落盘 */
  const verify = await SV.verifyMarginWithSSE(latest, useNew, { fetchJson: fetchJson, pool: pool.list }).catch(e => ({ ok: null, why: e.message }));
  if (verify) console.log("      " + (verify.ok === true ? "✓" : verify.ok === false ? "⚠" : "○") + " 两融独立复核（" + SV.HOST + "）：" + SV.describe(verify));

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
    date: latest, prevDate: prevDate, market: market, verify: verify,
    top: top.slice(0, 20), bottom: top.slice(-20).reverse(),
    crowded: top.filter(x => x.pct != null).sort((a, b) => b.pct - a.pct).slice(0, 15)   // 杠杆拥挤度
  };
}
function day(s) { return String(s || "").slice(0, 10); }

/* ---------- ③ 北向成交活跃度（★ 不是净流入） ----------
 * ⚠️ 口径（2026-09-25 穷举核实，见 `docs/数据来源与计算规则登记.md` §8 与 `docs/roadmap.md` §一百四十六）：
 *   · 北向**净流入**字段 `NET_DEAL_AMT` / `FUND_INFLOW` **自 2024-08 起变为 `null`**（政策性停披露）
 *     —— 对照 2024-07-31 的行这些字段都有真实值 ⇒ **不再返回 net，也不编造**。
 *   · 同一张表**仍在更新** `DEAL_AMT`（成交额）⇒ 改用它表达「**活跃度**」。
 *   · 为什么只给**比值**、不给绝对亿元数：东财 `DEAL_AMT` 的**单位未核实**（无法与已知口径对齐），
 *     展示绝对数有"编数字"的风险；「当日 ÷ 近 20 日均值」与单位无关，是这里唯一能诚实展示的量。
 *   · **只累加北向类型**（001 沪股通 / 003 深股通）：002/004/005 是南向，混入会**静默错**（旧实现未过滤）。
 *   · 报表名只留**实测存在**的那个：`QUOTA_HISTORY` 与 `DEAL_HISTORY_NEW` 实测 **9501「报表配置不存在」**。
 */
const NORTH_TYPES = { "001": "沪股通", "003": "深股通" };
async function fetchNorth() {
  const API = "https://datacenter-web.eastmoney.com/api/data/v1/get";
  const rep = "RPT_MUTUAL_DEAL_HISTORY";
  const url = API + "?reportName=" + rep +
    "&columns=" + encodeURIComponent("TRADE_DATE,MUTUAL_TYPE,DEAL_AMT,DEAL_NUM,NET_DEAL_AMT") +
    "&sortColumns=TRADE_DATE&sortTypes=-1&pageNumber=1&pageSize=200&source=WEB&client=WEB";
  const j = await getJsonRetry(url, DC_H, 2);
  const rows = (j && j.result && Array.isArray(j.result.data)) ? j.result.data : [];
  if (!rows.length) return null;
  const byDate = {};
  rows.forEach(r => {
    if (!NORTH_TYPES[String(r.MUTUAL_TYPE)]) return;    /* ★ 只取北向 */
    const d = day(r.TRADE_DATE);
    const v = num(r.DEAL_AMT);
    if (!d || v == null) return;
    byDate[d] = (byDate[d] || 0) + v;
  });
  const series = Object.keys(byDate).sort().reverse().slice(0, 20)
    .map(d => ({ d: d, dealAmt: r2(byDate[d]) }))
    .filter(x => x.dealAmt != null && x.dealAmt > 0);
  if (series.length < 2) return null;                   /* 少于 2 天算不出比值 */
  const base = series.reduce((s, x) => s + x.dealAmt, 0) / series.length;
  return {
    date: series[0].d,
    metric: "dealAmt",                                  /* ★ 口径标记：UI 必须据此改文案（不许当净流入展示） */
    dealAmt: series[0].dealAmt,                         /* 原始值（东财口径，单位未核实） */
    ratio: base > 0 ? r2(series[0].dealAmt / base) : null,
    series: series,
    net: null,                                          /* ★ 净流入：已停披露，明确 null，绝不编 */
    src: rep + "(DEAL_AMT)"
  };
}

/* ---------- ③b 北向成交额**日频归档**（north_long.js） ----------
 * 为什么必须归档（2026-09-25 复检发现）：
 *   `fetchNorth` 只留**最新 20 天**（单页 slice(0,20)）⇒ 它在项目里只能当"当前快照"，
 *   按《选股方法论》规律 2（当前快照会伪造优势）**不能进任何排序**。
 *   但同一张报表分页可取全量：实测 `count=15503` / 32 页 / 北向（001+003）**2760 个交易日**
 *   （2014-11-17 起，DEAL_AMT 零空值）⇒ 归档之后它才是**可回放**的状态序列。
 *   研究侧已按预注册判据量过（`archive/dev-scripts/_north_study.js`）：与 A 股量能**中度相关**
 *   （r=0.415，不冗余）、对短线超额分档**单调**，但**非重叠 t < 2 ⇒ 暂不进任何排序**。
 *
 * 口径与 `fetchNorth` **完全同源**：只累加北向 001/003 的 `DEAL_AMT`；
 *   **不编净流入**（`NET_DEAL_AMT` 自 2024-08 起停披露，恒 null）；单位未核实 ⇒ 下游只该用**比值**。
 * 增量策略：page 1 覆盖 ≈84 天 ⇒ 正常情况下**只需 1 页**；只有归档缺失/落后很多时才多拉
 *   （早停条件：本页最老日期 ≤ 已有归档末日，或本页不足一页）。
 * 守卫（沿用本仓"失败绝不抹数据"）：本次 0 行 → 不写、保留旧文件。 */
const NORTH_LONG_NAME = "north_long.js";
const NORTH_PAGE_SIZE = 500;
function northPageUrl(p) {
  return "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_MUTUAL_DEAL_HISTORY" +
    "&columns=" + encodeURIComponent("TRADE_DATE,MUTUAL_TYPE,DEAL_AMT") +
    "&sortColumns=TRADE_DATE&sortTypes=-1&pageNumber=" + p + "&pageSize=" + NORTH_PAGE_SIZE +
    "&source=WEB&client=WEB";
}
/* 一页原始行 → { date: 北向合计 }（只累加 001/003；与 fetchNorth 同一套口径） */
function foldNorthRows(rows) {
  const byDate = {};
  (rows || []).forEach(r => {
    if (!NORTH_TYPES[String(r.MUTUAL_TYPE)]) return;
    const d = day(r.TRADE_DATE), v = num(r.DEAL_AMT);
    if (!d || !(v > 0)) return;
    byDate[d] = (byDate[d] || 0) + v;
  });
  return byDate;
}
function northByDateToSeries(byDate) {
  return Object.keys(byDate).sort().map(d => ({ d: d, dealAmt: r2(byDate[d]) }));
}
/* 逐日合并：新值覆盖同日的旧值，返回**升序**序列（与 flows_long 同写法） */
function mergeNorth(oldSeries, freshSeries) {
  const m = {};
  (oldSeries || []).forEach(x => { if (x && x.d) m[String(x.d).slice(0, 10)] = x.dealAmt; });
  (freshSeries || []).forEach(x => { if (x && x.d) m[String(x.d).slice(0, 10)] = x.dealAmt; });
  return Object.keys(m).sort().map(d => ({ d: d, dealAmt: m[d] }));
}
function readNorthLong(dir) {
  try {
    const m = FR.freshRequire(path.join(dir || DATA, NORTH_LONG_NAME));
    const s = (m && m.NORTH_LONG) || [];
    return Array.isArray(s) ? s : [];
  } catch (e) { return []; }
}
/* 归档入口：可注入 fetchPage（离线可测）；dry=true 只算不写 */
async function updateNorthLong(dir, opts) {
  const o = opts || {};
  const d = dir || DATA;
  const old = Array.isArray(o.oldSeries) ? o.oldSeries : readNorthLong(d);
  const lastOld = old.length ? String(old[old.length - 1].d).slice(0, 10) : null;
  const fetchPage = o.fetchPage || (p => getJsonRetry(northPageUrl(p), DC_H, 2));
  const maxPages = o.maxPages || 32;
  const got = {};
  let pages = 0;
  for (let p = 1; p <= maxPages; p++) {
    let j = null;
    try { j = await fetchPage(p); } catch (e) { j = null; }
    const rows = (j && j.result && Array.isArray(j.result.data)) ? j.result.data : [];
    pages++;
    if (!rows.length) break;
    const bd = foldNorthRows(rows);
    const ds = Object.keys(bd);
    if (!ds.length) break;
    ds.forEach(k => { got[k] = (got[k] || 0) + bd[k]; });
    ds.sort();
    /* 早停：已经接到已有归档的末日（含）→ 不必再往前拉 */
    if (lastOld && ds[0] <= lastOld) break;
    if (rows.length < NORTH_PAGE_SIZE) break;                  /* 最后一页 */
  }
  const fresh = northByDateToSeries(got);
  if (!fresh.length) return { saved: false, reason: "本次 0 行（保护已有归档）", pages: pages, have: old.length };
  const merged = mergeNorth(old, fresh);
  const added = merged.length - old.length;
  const meta = { gen: TZ.isoLocal(), days: merged.length, first: merged[0].d, last: merged[merged.length - 1].d,
    added: added, pages: pages, src: "RPT_MUTUAL_DEAL_HISTORY(DEAL_AMT · 001+003)", metric: "dealAmt", unit: "unverified" };
  if (o.dry) return { saved: false, dry: true, days: merged.length, added: added, pages: pages, meta: meta };
  const p2 = path.join(d, NORTH_LONG_NAME);
  fs.writeFileSync(p2,
    "/* north_long.js — 北向**成交额**日频归档（fetch_sectors.js 于 " + meta.gen + " 生成）\n" +
    " * 口径：东财 RPT_MUTUAL_DEAL_HISTORY，只累加北向 001(沪股通)+003(深股通) 的 DEAL_AMT。\n" +
    " * ★ **不是净流入**：NET_DEAL_AMT 自 2024-08 起停披露（恒 null），本文件不编该数字。\n" +
    " * ★ DEAL_AMT **单位未核实** ⇒ 下游只应用**比值**（当日 ÷ 近 20 日均值），不要展示绝对亿元数。\n" +
    " * 服务端专用（与 daily_bars_long.js / futures_bars.js 同规矩）：不进 STATIC_ALLOW / sw.js / 前端清单。 */\n" +
    "const NORTH_LONG = " + JSON.stringify(merged) + ";\n" +
    "const NORTH_LONG_META = " + JSON.stringify(meta) + ";\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { NORTH_LONG: NORTH_LONG, NORTH_LONG_META: NORTH_LONG_META };\n");
  return { saved: true, path: p2, days: merged.length, added: added, pages: pages,
    bytes: fs.statSync(p2).size, meta: meta };
}

/* ---------- ④ 市场温度计（用本地日线缓存算，零请求） ----------
 * ★ 2026-10-02：整块搬到 `./sectors_heat.js`（**唯一实现**）—— 本文件的长度棘轮只剩几行余量，
 *   而那一块要修一个**恒等于 100 的死指标**（`volPctile` 拿最大值去数分位）并补区间/天数，
 *   放不下。这里只保留**再导出**（`buildHeat` 仍是本模块的对外名字，调用方与测试不用改）。 */
const HEAT = require("./sectors_heat.js");
const buildHeat = HEAT.buildHeat;

/* ---------- 主流程 ---------- */
/* ★ 读上一份 sectors_data.js（用于**字段级**的"别抹掉好数据"保护）。
 * 走 FR.freshRequire：它是收盘链会重写的文件，裸 require 会拿到本进程里的旧副本。 */
function loadOldSectors() {
  try {
    const m = FR.freshRequire(path.join(DATA, "sectors_data.js"));
    return { S: (m && m.SECTORS) || null, meta: (m && m.SECTORS_META) || null };
  } catch (e) { return null; }
}

async function run() {
  const { list: stocks, presets } = loadStocks();
  console.log("[sectors] 池 " + stocks.length + " 只 | 链 " + Object.keys(presets).length + " 条 | 两融回溯 " + DAYS + " 日" + (ONLY ? " | 只抓 " + ONLY : ""));
  const out = { boards: null, chainMatch: null, margin: null, north: null };
  let ok = 0;
  if (!ONLY || ONLY === "boards") {
    console.log("[1/4] 板块资金流…");
    let b = await fetchBoards();
    /* ★ 东财没取全 ⇒ 逐列表回退**腾讯第二源**（实测 datacenter-web 没有这个报表，见 ①b 头注释）。
     *   只补空的那一半：东财有的那一半仍用它自己的口径，避免"半东财半腾讯"被当成同一列。 */
    const emCount = { industry: b.industry.length, concept: b.concept.length }; let ftB = null;
    const academicSrcs = { industry: b.industrySource, concept: b.conceptSource };
    let boardSrcs = { industry: b.industrySource || (emCount.industry ? "eastmoney" : null),
      concept: b.conceptSource || (emCount.concept ? "eastmoney" : null) };
    /* ★★ 降级**逐列表**：东财 →（空则）腾讯 →（行业仍空则）ashareapi。顺序是**口径**决定，在 `mergeThreeSrc` 里。 */
    if (!boardSrcs.industry || !boardSrcs.concept) {
      console.log("    ⚠ 东财板块列表未取全（行业 " + emCount.industry + " / 概念 " + emCount.concept + "）→ 走降级源…");
      ftB = await fetchBoardsFtshare();
      const m = mergeBoards(b, await fetchBoardsTencent(), await fetchBoardsAshare(), ftB);
      b = { industry: m.industry, concept: m.concept }; boardSrcs = m.srcs; console.log("    ↳ 本次板块来源：" + (m.src || "无"));
    }
    /* ★★ 部分失败**不得抹掉**上一次的好数据（2026-09-25 补，**逐列表**判）。
     * 板块列表接口（东财 push2 m:90+t:2 / t:3）限流时不会整体失败：实测同一个接口
     * **行业返回 300 条、概念返回 0 条** —— 原来的写法是"任一非空就整体采用新结果"，
     * 于是这一次限流把上一份 **504 条概念板块**整块抹掉（文件 91KB → 35KB，
     * 而概念那半从未失败过）。更早一次两个列表都空，则把 496+504 全抹掉（93KB → 7KB）。
     * 所以保护必须落到**每个列表**：本次空的那一半，沿用它自己上一份的值。
     * 沿用会标 boardsStale + boardsFrom，读的人能分辨这不是本次抓到的。 */
    const old = loadOldSectors();
    const prevBoards = (old && old.S && old.S.boards) || null;
    const useList = (fresh, name, freshSrc) => {
      const prev = (prevBoards && prevBoards[name]) || [];
      /* ① 本次一条都没取到 → 沿用上一份 */
      if (!fresh || !fresh.length) return { list: prev, stale: prev.length > 0, why: "本次为空" };
      /* ② 取到了但**明显缩水**（不足上一份的一半）→ 判为分页被限流截断，仍沿用上一份。
       *    实测同一接口一次返回行业 496→300、概念 504→0；概念那半靠 ① 兜住，
       *    行业这半如果只判"非空"就会静默少 196 个板块。阈值取一半是保守约定，不参与任何打分。
       * ★ ③ 但这条判据**只对东财成立**（它才是"同一口径下的分页截断"）：腾讯行业只有 31 个
       *    （东财约 300），套同一阈值会被误判成截断而整块沿用东财旧份 ⇒ 界面标着"腾讯源"、
       *    表里却是 8 天前的东财数据（**静默错配**，实测第一次 dry-run 就撞上了）。 */
      if (freshSrc === "eastmoney" && prev.length && fresh.length < prev.length * 0.5) {
        return { list: prev, stale: true, why: "本次仅 " + fresh.length + " 条 < 上一份 " + prev.length + " 条的一半（疑分页截断）" };
      }
      return { list: fresh, stale: false, why: "" };
    };
    for (const type of ["industry", "concept"]) if (academicSrcs[type]) boardSrcs[type] = academicSrcs[type];
    const ind = useList(b.industry, "industry", boardSrcs.industry);
    const con = useList(b.concept, "concept", boardSrcs.concept);
    /* 本轮**实际采用**的来源（沿用旧份的那一半不算，它由 boardsStale/boardsFrom 交代） */
    const usedSrcs = [ind.stale ? null : boardSrcs.industry, con.stale ? null : boardSrcs.concept].filter(Boolean);
    out.boardsSrc = usedSrcs.length ? Array.from(new Set(usedSrcs)).join("+") : undefined; if (out.boardsSrc && out.boardsSrc.indexOf("ftshare") >= 0) out.boardsDate = (ftB && ftB.day) || null;
    if (ind.list.length || con.list.length) {
      out.boards = { industry: ind.list, concept: con.list };
      out.chainMatch = matchChains(presets, { industry: ind.list, concept: con.list }, stocks, loadMatchOverrides());
      const mk = Object.keys(out.chainMatch).filter(k => k !== "__unmatched");
      const un = out.chainMatch.__unmatched || [];
      if (ind.stale || con.stale) {
        out.boardsStale = true;
        /* 来源要**一路往回传**：上一份本身若是沿用的，就继续指它原来的来源，
         * 否则每重跑一次 boardsFrom 就变成"上一次重跑的时间"，真正的新鲜度就丢了。 */
        out.boardsFrom = (old.meta && old.meta.boardsFrom) || (old.meta && old.meta.gen) || null;
        console.log("    ↺ 板块列表本次未取全（东财本次返回 行业 " + emCount.industry + " / 概念 " + emCount.concept +
          "；已尝试腾讯降级源，来源 " + (out.boardsSrc || "无") + "）：");
        if (ind.stale) console.log("      行业沿用上一份 " + ind.list.length + " 条 —— " + ind.why);
        if (con.stale) console.log("      概念沿用上一份 " + con.list.length + " 条 —— " + con.why);
        console.log("      沿用来源：" + (out.boardsFrom || "未知时间") + "（读的人据此判断新鲜度）");
      } else {
        console.log("    ✓ 板块列表本次全部取到：行业 " + ind.list.length + " / 概念 " + con.list.length);
      }
      console.log("    ✓ 链→板块匹配成功 " + mk.length + "/" + Object.keys(presets).length + " 条" +
        (un.length ? "；未匹配（不硬凑）：" + un.join("、") : ""));
      console.log("      手工覆盖：在目录下放 sectors_match.json（{\"链key\":\"板块名\"}）即可指定");
      ok++;
    } else out.boards = null;
  }
  if (!ONLY || ONLY === "margin") {
    console.log("[2/4] 两融逐日…");
    try { out.margin = await fetchMargin({ list: stocks }, DAYS); if (out.margin) ok++; } catch (e) { console.log("    ⚠ 两融失败：" + e.message); }
  }
  if (!ONLY || ONLY === "north") {
    console.log("[3/4] 北向总额…");
    try { out.north = await fetchNorth(); if (out.north) ok++; else console.log("    ⚠ 北向未取到（接口已变更或停更）"); } catch (e) { console.log("    ⚠ 北向失败：" + e.message); }
    /* ③b 日频归档：与 fetchNorth **同源同口径**，只为把它从"20 天快照"变成"可回放序列"。
     * 它**不改任何 section、不改前端文案**；失败只打印，不影响 out.north 与落盘。 */
    try {
      const na = await updateNorthLong(DATA, { dry: DRY });
      if (na.saved) {
        console.log("    ✓ 北向日频归档 → " + NORTH_LONG_NAME + "（共 " + na.days + " 天 · 本次新增 " +
          na.added + " 天 · 拉 " + na.pages + " 页 · " + Math.round(na.bytes / 1024) + " KB）");
      } else if (na.dry) {
        console.log("    ○ 北向日频归档 dry-run：合并后共 " + na.days + " 天（本次新增 " + na.added +
          " 天 · 拉 " + na.pages + " 页），不写文件");
      } else {
        console.log("    ⚠ 北向日频归档未更新：" + (na.reason || "未知") + (na.have ? "（已有 " + na.have + " 天）" : ""));
      }
    } catch (e) { console.log("    ⚠ 北向日频归档失败：" + e.message); }
  }
  if (!ONLY || ONLY === "heat") {
    console.log("[4/4] 市场温度计（本地日线缓存）…");
    try {
      const bars = FR.freshRequire(path.join(DATA, "daily_bars.js")).DAILY_BARS;
      out.heat = buildHeat(bars, stocks);
      console.log("    ✓ 涨 " + out.heat.up + " / 跌 " + out.heat.down + " / 涨停 " + out.heat.limitUp + " / 跌停 " + out.heat.limitDown);
      ok++;
    } catch (e) { console.log("    ⚠ 温度计失败：" + e.message); }
  }

  /* ★ 2026-09-25 修一个**自毁式缺陷**：`--only <sec>` 会把没抓的 section 写 null。
   *   旧行为：`node fetch_sectors.js --only north` 会把 boards / chainMatch / margin / heat **整块抹掉**，
   *   而看板上的空态提示恰恰教用户"可重跑 node fetch_sectors.js --only margin" ⇒ 等于一个自毁按钮。
   *   这里按本仓"失败绝不抹数据"的纪律：**只补 null 的 section，能沿用的沿用上一份**。 */
  if (ONLY) {
    try {
      const prevM = FR.freshRequire(path.join(DATA, "sectors_data.js"));
      const prev = (prevM && prevM.SECTORS) || {},
        prevMeta = (prevM && prevM.SECTORS_META) || {};
      let kept = 0;
      ["boards", "chainMatch", "margin", "north", "heat"].forEach(k => {
        if (out[k] == null && prev[k] != null) { out[k] = prev[k]; kept++; }
      });
      /* ★ 2026-10-02：沿用 section 必须**连它的来源标注一起沿用** —— 否则 `node fetch_sectors.js --only heat`
       *   之后数据仍是"腾讯降级源的 31 个行业板块"，而 `boardsSrc/boardsStale/boardsFrom` 全被丢掉
       *   ⇒ 界面上那两条"降级源 / 沿用旧份"的告警**静默消失**（实测撞上：boardsSrc:"tencent" 没了）。
       *   ⚠ 只在**这一份确实沿用了**（同一个对象）时才带标注：真重抓的那份由本次抓取自己写。 */
      if (out.boards && out.boards === prev.boards) {
        ["boardsStale", "boardsFrom", "boardsSrc"].forEach(k => { if (out[k] == null && prevMeta[k] != null) out[k] = prevMeta[k]; });
      }
      if (kept) console.log("[sectors] ↺ --only " + ONLY + "：沿用上一份未重抓的 " + kept + " 个 section（不写 null）" +
        (out.boards === prev.boards && prevMeta.boardsSrc ? "（含来源标注 " + prevMeta.boardsSrc + "）" : ""));
    } catch (e) { /* 首次生成，没有可沿用的 */ }
  }
  if (!ok) { console.log("[sectors] ⚠️ 全部数据源失败，未覆盖 sectors_data.js（保护已有文件）"); return { saved: false, reason: "zero-success-protected" }; }
  const meta = {
    gen: TZ.isoLocal(), pool: stocks.length,
    boards: out.boards ? { industry: out.boards.industry.length, concept: out.boards.concept.length } : null,
    chainMatched: out.chainMatch ? Object.keys(out.chainMatch).length : 0,
    marginDate: out.margin ? out.margin.date : null, marginVerify: (out.margin && out.margin.verify) ? out.margin.verify.ok : undefined,
    northDate: out.north ? out.north.date : null,
    /* 板块列表本次没抓到、沿用上一份时标出来（缺字段 = 本次真抓到了） */
    boardsStale: out.boardsStale === true ? true : undefined,
    boardsFrom: out.boardsStale ? (out.boardsFrom || null) : undefined,
    /* ★ 本轮板块数字来自哪个源：eastmoney / tencent / eastmoney+tencent。
     *   腾讯是**降级源**（口径与覆盖都不同）⇒ 界面必须说，否则两个尺度混进同一列。 */
    boardsSrc: out.boardsSrc || undefined,
    boardsDate: out.boardsDate || undefined
  };
  if (DRY) { console.log("\n[sectors] DRY：不写文件。统计 " + JSON.stringify(meta)); return { saved: false, dry: true, meta: meta }; }
  const outPath = path.join(DATA, "sectors_data.js");
  fs.writeFileSync(outPath,
    "/* sectors_data.js — 板块资金流 / 两融趋势 / 北向总额 / 市场温度计（fetch_sectors.js 于 " + meta.gen + " 生成）\n" +
    " * boards: 东财行业+概念板块主力净流入排行（mainFlow 单位：亿）\n" +
    " * chainMatch: 产业链 → 同名板块映射（关键词自动匹配，未匹配到的链不出现）\n" +
    " * margin: 池内两融余额逐日变化 + 增减仓榜（历史不足 2 日时 top 为空）\n" +
    " * north: 北向**成交活跃度**（当日成交额 ÷ 近 20 日均值的**比值**；单位无关所以比值是唯一诚实的量）\n" +
    " *        ★ **不是净流入**：北向净流入字段自 2024-08 起停止披露（NET_DEAL_AMT 恒为 null），本文件不编该数字\n" +
    " * heat: 市场温度计（涨跌家数/涨跌停/量能分位），本地日线算出，零请求 */\n" +
    "var SECTORS = " + JSON.stringify(out) + ";\n" +
    "var SECTORS_META = " + JSON.stringify(meta) + ";\n" +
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
    /* ★ 2026-10-09：比的是**本地日**（`TZ.ymdLocal`）—— 用 UTC 日去比，在本地 00:00–08:00 会判反
     *   （实测 01:53：UTC 还是 10-08、文件戳也是 10-08 ⇒ 判"已新鲜"，而按本地日它该重跑）。 */
    return !!m && m[1] === TZ.ymdLocal();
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

module.exports = { run, refresh, fetchBoards, fetchMargin, fetchNorth, buildHeat, matchChains, loadStocks,
  /* ①b 板块第二源（纯函数 + 可注入 getJson，便于离线断言） */
  fetchBoardsTencent, tencentBoardUrl, txBoardRow, mergeBoards,
  /* ③b 北向日频归档（纯函数 + 可注入 fetchPage，便于离线断言） */
  northPageUrl, foldNorthRows, northByDateToSeries, mergeNorth, readNorthLong, updateNorthLong, NORTH_LONG_NAME, prevTradeDayOf };

if (require.main === module) {
  /* ★ 2026-12-13：**只有 CLI 才载入 `.env`** —— 顶层不能载：收盘链（`chain_steps`）与测试都会 `require` 本模块，
   *   载了就把 FTSHARE_API_KEY 泄漏给它们（env_file.js 抬头明确禁止）。不载的后果是手工跑时板块源静默降级成腾讯。 */
  try { require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env")); } catch (e) {}
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--days", "--dry", "--only", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/fetch_sectors.js [--days N] [--dry] [--only=…]"); if (_g.exit !== null) process.exit(_g.exit);
  run().then(r => { if (r && r.saved) console.log("[sectors] 完成"); process.exit(0); })
    .catch(e => { console.error("[sectors] 异常:", e); process.exit(1); });
}
