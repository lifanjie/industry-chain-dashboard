#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * history_backfill.js — 历史快照增量回填（补齐 history/ 的覆盖断层）
 *
 * 为什么需要它：
 *   history/ 里早期存档（如 2026-09-06~09-14）只有 613 只，而股票池已扩到 792 只。
 *   直接拿这些日期做"今日 vs 昨日"对比，会把 179 只从未入档的标的误判成"新进/掉榜"。
 *   本脚本用免费历史K线把这 179 只按日回填进原文件，让多日对比有可信口径。
 *
 * 数据源（逐级降级，与 bars_fetch.js / snapshot_core.js 同一策略）：
 *   ① 腾讯 proxy.finance.qq.com newfqkline  day=不复权（价/量/额）→ 算 price/chg/chgAmt/vol/amount/high/low/open/prevClose
 *   ② 东财 push2his fflow kline（日级，lmt=100）→ 算 mainFlow/xlFlow/mainPct
 *   注：换手率/PE/市值 这几个字段历史接口不可得，回填行里为 null（不影响涨幅榜与资金流对比）。
 *
 * 用法（★ N245：`--x=v` 与 `--x v` **两种写法都认**；`--help` 退 0、**未知标志退 2**，两者都在**抓取之前**停住）：
 *   node history_backfill.js [--dry] [--days N] [--file 20260914.json]   # 全量 / 只统计不写盘 / 只处理最近 N 日 / 单日
 *   node history_backfill.js --flow-gap [--conc 2 --pace 400] [--no-flow]  # 只补"行在但 mainFlow 空"的缺口（并发/步频/跳过东财）
 *   node history_backfill.js --code=300795 [--no-flow]   # ★ 2026-12-11：只补**指定代码**（实现层 `history_code_fill.js`）
 *
 * 特性：
 *   - 幂等：某日某只已有记录就跳过；重复执行不会改变结果
 *   - 续跑：抓取失败的标的写入 history_backfill_fail.txt，下次自动重试
 *   - 保护：某日回填后仍缺标的 → 该日标记 partial:true（前端据此禁用对比）
 * ==========================================================================*/
"use strict";
const fs = require("fs"); const https = require("https");
const vm = require("vm"); const path = require("path");
/* ★ 2026-11-27：作为主程序时加载仓库根 `.env`（环路把本文件当子进程拉起；测试 require 时不加载 ⇒ 不碰网络）。 */
if (require.main === module) { try { require("../shared/env_file.js").load(path.join(__dirname, "../../.env")); } catch (e) {} }

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const sinaFlow = require("../shared/sina_flow.js");   /* 新浪资金流 URL 的唯一实现（参数组合见该模块） */
const ROW = require("../shared/ulist_row.js");   /* ★ C1：新浪三字段解析的唯一实现（parseSinaFlow） */
const EM = require("../shared/em_urls.js");   /* ★ C3：东财 URL/参数唯一实现 */
const FTFlow = require("../fetch/ftshare_flow.js");   /* ★ FTShare 东财同口径全市场资金流（整市场一次补齐空行） */
const HLS = require("./history_latest_sync.js");   /* ★ 2026-11-27：把当天存档的资金流同步回 market_latest（看板/信号读的是它） */
const HIST = path.join(DATA, "history");
const args = process.argv.slice(2);
const _val = (n) => { const eq = args.filter(a => a.indexOf(n + "=") === 0)[0]; if (eq) return eq.slice(n.length + 1); const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };   /* ★ N245：`--days=7` 与 `--days 7` **两种都认** —— 环路传的是等号形式，而旧解析只认空格 ⇒ `--days/--conc/--pace` **全被静默丢掉**（实测 `--flow-gap --dry`：等号形式报「存档 21 个 | 并发 4」，空格形式报「存档 7 个 | 并发 2」）⇒ R6 的"温和档"根本没生效 */
const gi = (n, d) => { const v = _val(n); return v == null ? d : parseInt(v, 10); };
const HAS = n => args.indexOf(n) >= 0 || args.some(a => a.indexOf(n + "=") === 0);
/* ★ N246：入参白名单（**宁松勿严**）—— 判定走共享闸门 `src/shared/cli_flags.js`（`--help` 退 0、未知标志退 2）。 */
const KNOWN = ["--dry", "--no-flow", "--conc", "--days", "--file", "--pace", "--throttle", "--flow-days", "--flow-gap", "--flow-final", "--keepalive", "--code", "--help", "-h"];
const DRY = HAS("--dry"); const NO_FLOW = HAS("--no-flow");
const CONC = Math.max(1, Math.min(8, gi("--conc", 4)));
const DAYS = gi("--days", 0);
const FILE = (() => { const v = _val("--file"); if (v && !/^\d{8}\.json$/.test(v)) { console.error("✗ --file 需要 YYYYMMDD.json（收到 " + v + "）"); process.exit(2); } return v; })();   /* ★ 2026-11-27 修：旧写法只认 `--file x`，`--file=x` 被静默忽略 ⇒ 退化成扫全部存档 */
/* ★ 2026-12-11：`--code` 只补指定标的（实现层 `history_code_fill.js`，本文件贴死长度棘轮）；解析不出 ⇒ 退 2 —— 静默当"没给"会掉进全量回填那条重路 */
const HCF = require("./history_code_fill.js");
const CODEQ = HCF.parse(HAS("--code") ? _val("--code") : null);
if (CODEQ.error) { console.error("✗ " + CODEQ.error); process.exit(2); }
/* 步频与限流冷却：--pace 400 --conc 2 是实测不易触发 456 的稳健档；
 * 默认值偏保守，因为"失败后重试"比"一开始就慢"更贵。 */
const PACE = Math.max(0, gi("--pace", 120)); const THROTTLE_MS = Math.max(1000, gi("--throttle", 8000));
/* 新浪资金流取多少条日记录。40 条 ≈ 8 周，覆盖 history_export 的 20 日窗口有余量 */
const FLOW_DAYS = Math.max(5, gi("--flow-days", 60));
const NEED_ROWS = 260;   // 每只抓多少行日K（覆盖年内交易日，保证窗口起始日也有"昨收"）
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = v => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;

/* ---------- 股票池 ---------- */
function loadPool() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
    ; this.__list = [];
    for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name, seg: s.seg, preset: k }));
  `, sb);
  const seen = {}, out = [];
  (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; out.push(x); } });
  return out;
}

/* ---------- HTTP（带重试） ----------
 * ⚠ 看门狗超时是必须的：https 的 `timeout` 选项**只覆盖已建立 socket 之后的空闲**，
 * 不覆盖 DNS 解析阶段。实测出现过整个进程卡死 20 分钟：CPU 只涨 0.01s、
 * 且没有任何进展——请求在解析阶段就永不结算，于是所有 worker 一起卡在
 * Promise.all 上，`timeout` 事件永远不触发。这里用独立的 setTimeout 兜底，
 * 保证任何请求都在 to 毫秒内结算。
 *
 * ⚠ keep-alive 默认**关闭**（--keepalive 才开）：实测开启后请求会建立 TCP
 * 连接却收不到响应、只能靠看门狗逐个超时（0.02s CPU/30s、6 个空转连接）。
 * 顺序无 agent 的版本反而 12/12 全部 45~170ms 成功。 */
const _agents = {};
function agentFor(u) {
  if (!HAS("--keepalive")) return undefined;
  let host = "default";
  try { host = new URL(u).host; } catch (e) { }
  if (!_agents[host]) _agents[host] = new https.Agent({ keepAlive: true, maxSockets: 6 });
  return _agents[host];
}
function fetchJson(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const to = timeoutMs || 15000;
    let done = false, wd = null;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      if (wd) clearTimeout(wd);
      fn(v);
    };
    wd = setTimeout(() => {
      try { req.destroy(); } catch (e) { }
      finish(reject, new Error("超时(看门狗 " + to + "ms)"));
    }, to);
    const req = https.get(url, { headers: headers, timeout: to, agent: agentFor(url) }, r => {
      if (r.statusCode !== 200) { r.resume(); return finish(reject, new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => d += c);
      r.on("end", () => { try { finish(resolve, JSON.parse(d)); } catch (e) { finish(reject, new Error("JSON 解析失败 len=" + d.length)); } });
    });
    req.on("error", e => finish(reject, e));
    req.on("timeout", () => { req.destroy(); finish(reject, new Error("超时")); });
  });
}
const TX_H = { "User-Agent": UA, Referer: "https://gu.qq.com/" };
const EM_H = { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" };

/* ---------- 共享限流退避 ----------
 * 实测新浪在同一 IP 上约 32 请求/秒时开始返回 HTTP 456：0908 前 300 只全成功、
 * 之后成批失败。关键是 **失败会连锁**——并发越高失败越多，重试又加剧限流。
 * 所以退避必须是全局的（所有 worker 一起等），而不是各自 sleep。 */
let throttleUntil = 0;
function isThrottleErr(e) { return /HTTP (456|429|403)/.test((e && e.message) || ""); }
async function waitThrottle() {
  const d = throttleUntil - Date.now();
  if (d > 0) await sleep(d);
}

/* 市场前缀（含北证）的唯一实现：`src/shared/market_of.js`。⚠ 2026-10-08 修：这里原先两处都只按
 *   「首位是不是 6」判沪深、**漏了北交所**（`4/8` 开头与 `920`）⇒ 北交所被当深市取数（腾讯日K 与
 *   新浪资金流都支持 `bj`，实测 `bj920961` 正常）⇒ 这两条回填路径对北交所**静默取空**。 */
const MO = require("../shared/market_of.js"); const mktOf = MO.prefixOf;   /* ★ C2：secid 也走唯一实现 */

/* 腾讯不复权日K：返回 [{d,o,c,h,l,v,amt}]（v=手, amt=元） */
async function fetchTencentRows(code) {
  const sym = mktOf(code) + code;
  const url = "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" + sym + ",day,,," + NEED_ROWS + ",";
  const j = await fetchJson(url, TX_H);
  const node = j && j.data && j.data[sym];
  const kl = node && (node.day || node.qfqday);
  if (!Array.isArray(kl) || !kl.length) throw new Error("无日K");
  return kl.map(x => {
    const f = Array.isArray(x) ? x : String(x).split(",");
    return {
      d: String(f[0]),
      o: parseFloat(f[1]),
      c: parseFloat(f[2]),
      h: parseFloat(f[3]),
      l: parseFloat(f[4]),
      v: parseFloat(f[5]),
      amt: f[8] == null ? null : parseFloat(f[8]) * 1e4       // 腾讯该列为「万元」
    };
  }).filter(x => x.d && !isNaN(x.c));
}
/* 东财资金流日级：返回 { "YYYY-MM-DD": {main, xl, mainPct} }（元 / %）
 *
 * 降级链：push2his（历史专用）→ push2 → 新浪 zjlrqs。
 * 为什么必须降级：实测 push2his / push2 会持续 `socket hang up`（不是限流，是连不上），
 * 而 push2delay 只返回 1 条当日数据、给不了历史。新浪 zjlrqs 返回完整日序列。
 *
 * ⚠️ 只取 main（= netamount，主力净额，元），**mainPct / xl 一律留 null**：
 * 实测新浪的 `turnover` 不是成交额（拿它算净额占比会得到 4117236% 这种荒谬值，
 * 178 行全部 >100%，而原本正常的 613 行中位数只有 6.59%），`r0_net` 也不等于东财"超大单净额"。
 * 结论：**宁可留空也不写错**。这两个字段只用于详情展示，连续资金流信号只依赖 mainFlow。 */
async function fetchFlowRowsSina(code) {
  const daima = mktOf(code) + code;
  /* ⚠️ page/sort/asc 三个参数**必须带**（现在由 `src/shared/sina_flow.js` 的 `url()` 统一保证）：
   * 只写 &num=40 时新浪会忽略 num，返回全部历史（实测 4013 条 / 1,086,018 字节 / 1650ms），
   * 带上后是 40 条 / 11,669 字节 / 107ms —— 快 15 倍、流量少 93 倍。
   * 之前批量抓取触发 HTTP 456 限流、单日 5 分钟只跑 50 只，根因就在这里。
   * （同样的坑 2026-09-27 在 server.js / snapshot_core 各查到一处漏参数，已一并收归该模块。） */
  const j = await fetchJson(sinaFlow.url(daima, FLOW_DAYS), { "User-Agent": UA, "Referer": "https://finance.sina.com.cn/" });
  if (!Array.isArray(j) || !j.length) throw new Error("新浪无资金流");
  const out = {};
  j.forEach(x => {
    if (!x || !x.opendate) return;
    /* ★ C1（2026-11-17）：解析走唯一实现 ulist_row.parseSinaFlow（保 0 / NaN→null / ratio×100），
     *   与 snapshot_core.fillFlowFromSina / ulist_fallback / ulist_paid 同一条解析路。
     *   **舍入留在调用层**：存档 mainPct 保留 r2（两位小数）的历史口径，解析器不做舍入。
     * 与实时管线同口径很重要——否则同一天里存档的 mainFlow 与 market_latest 的 f62 会对不上
     * （实测 6.06亿 vs 16.50亿）。早先把 xl/mainPct 写成 null 属于过度保守：当时是误用
     * turnover（那是成交量、不是成交额）去算占比，才得到 4117236% 这种荒谬值；接口直接给了
     * ratioamount，不存在这个问题。 */
    const f = ROW.parseSinaFlow(x);
    if (f.f62 == null) return;
    out[x.opendate] = {
      main: f.f62,
      xl: f.f66,
      mainPct: f.f184 == null ? null : r2(f.f184)
    };
  });
  if (!Object.keys(out).length) throw new Error("新浪资金流字段不可用");
  out.__src = "sina";
  return out;
}
/* 东财熔断：实测两个节点均 ~100ms 快速 socket hang up（不是超时，是连不上）。
 * 每只都白试两个死节点要 ~600ms，791 只就是 8 分钟的纯浪费；连续 6 只全败后
 * 直接走新浪。节点恢复也不影响正确性——新浪的 main（netamount）已校验可用。 */
let emDownStreak = 0;
const EM_SKIP_AFTER = 6;
async function fetchFlowRows(code) {
  const secid = MO.secidOf(code);
  const qs = EM.fflowKlineQs(secid, { lmt: 110 });   /* ★ C3：URL/参数唯一实现 */
  const hosts = EM.EM_FFLOW_HOSTS;
  if (emDownStreak < EM_SKIP_AFTER) {
    for (const h of hosts) {
      try {
        const j = await fetchJson("https://" + h + EM.FFLOW_KLINE_PATH + "?" + qs, EM_H);
        const kl = j && j.data && j.data.klines;
        if (!Array.isArray(kl) || !kl.length) throw new Error("无资金流");
        const out = {};
        kl.forEach(line => {
          const f = String(line).split(",");
          /* ★ 2026-10-09 修复：原判 `f.length < 7` ⇒ 东财源**从未生效**（该接口每行只 6 字段：[日期,主力,小单,中单,大单,超大单]）。 */
          if (f.length < 6) return;
          const pct = f.length >= 7 ? parseFloat(f[6]) : NaN;
          out[f[0]] = { main: parseFloat(f[1]), xl: parseFloat(f[5]), mainPct: isNaN(pct) ? null : pct };
        });
        if (!Object.keys(out).length) throw new Error("东财资金流无可解析行");   /* 别拿空对象谎报 __src */
        emDownStreak = 0;        out.__src = "eastmoney";
        return out;
      } catch (e) { await sleep(200); }
    }
    emDownStreak++;
  }
  /* 东财不可用（或已熔断）→ 新浪兜底 */
  return await fetchFlowRowsSina(code);
}
/* 带重试的单只抓取：返回 { rows, flow } */
async function fetchOne(code, needFlow) {
  let rows = null;
  for (let t = 0; t < 3 && !rows; t++) {
    try { rows = await fetchTencentRows(code); } catch (e) { await sleep(400 + t * 500); }
  }
  if (!rows) return null;
  let flow = null;
  if (needFlow) {
    for (let t = 0; t < 2 && !flow; t++) {
      try { flow = await fetchFlowRows(code); } catch (e) { await sleep(600); }
    }
  }
  return { rows: rows, flow: flow };
}

/* ---------- 由日K与资金流构造某一天的快照行 ---------- */
function buildRow(code, meta, rows, flow, date) {
  const i = rows.findIndex(x => x.d === date);
  if (i < 0) return null;                       // 该日停牌/无K线（长期停牌股常见，不算抓取失败）
  const cur = rows[i], prev = i > 0 ? rows[i - 1] : null;
  const fl = flow && flow[date] ? flow[date] : null;
  return {
    name: meta.name,
    price: r2(cur.c),
    chg: prev ? r2((cur.c / prev.c - 1) * 100) : null,
    chgAmt: prev ? r2(cur.c - prev.c) : null,
    vol: cur.v == null || isNaN(cur.v) ? null : Math.round(cur.v),
    amount: cur.amt == null || isNaN(cur.amt) ? null : Math.round(cur.amt),
    turnover: null,                               // 历史换手率不可得
    pe: null,                                     // 历史 PE 不可得
    high: r2(cur.h), low: r2(cur.l), open: r2(cur.o), prevClose: prev ? r2(prev.c) : null,
    mcap: null, fcap: null,
    mainFlow: fl && !isNaN(fl.main) ? Math.round(fl.main) : null,
    xlFlow: fl && !isNaN(fl.xl) ? Math.round(fl.xl) : null,
    mainPct: fl && !isNaN(fl.mainPct) ? r2(fl.mainPct) : null,
    preset: meta.preset, seg: meta.seg,
    bf: 1                                          // 标记：回填行（字段不完整，前端可据此降级）
  };
}

/* ---------- 主流程 ---------- */
/* 非交易日（周末）判定：与 snapshot_health.js 共用同一实现，避免两处口径漂移 */
const isWeekend = (() => {
  try { return require("../core/snapshot_health.js").isWeekend; }
  catch (e) { return dateStr => { const d = new Date(dateStr + "T12:00:00"); return d.getDay() === 0 || d.getDay() === 6; }; }
})();
/* 非交易日：**日历优先**（含节假日），日历判不了才退回周末 */
const TD = (() => { try { return require("../shared/trading_days.js"); } catch (e) { return null; } })();
const IR = require("./intraday_repair.js");
function isNonTradeDay(date) { const t = TD ? TD.isTradingDay(date) : null; return t == null ? isWeekend(date) : !t; }
/* 统计"有行但 mainFlow 为空"的只数。
 * 与 partial **无关**：partial 只管"价格行覆盖是否够做排行"，资金流是否齐全
 * 是另一个维度（0908–0911 就是价格行 791/792 齐全、但资金流被抓取限流打断）。
 * 必须独立记录，否则前端说不清"为什么这天的资金流信号偏少"。 */
function countFlowMissing(stocks) {
  let n = 0;
  Object.keys(stocks || {}).forEach(c => {
    const r = stocks[c];
    const mf = Array.isArray(r) ? r[3] : (r || {}).mainFlow;
    if (mf == null || isNaN(mf)) n++;
  });
  return n;
}
/* 统计资金流来自新浪口径的行数（fsrc==="sina"）。
 * 为什么要单独统计：新浪 netamount 与东财"主力净流入"不是同一指标，
 * 实测在信号真正依赖的 |流|≥0.2亿 区间符号一致率 89%、量级比≈1，
 * 而小额区间只有 56%（散户与主力反向）。判据见 _tag_flowsrc.js。 */
function countFlowSina(stocks) {
  let n = 0;
  Object.keys(stocks || {}).forEach(c => {
    const r = stocks[c];
    if (r && !Array.isArray(r) && r.fsrc === "sina" && r.mainFlow != null) n++;
  });
  return n;
}
/* 统一写入覆盖元信息（原子落盘用 `history_code_fill.writeAtomic`——唯一实现：先 .tmp 再 rename） */
function writeCoverage(fp, snap, pool, opts) {
  const o = opts || {};
  const stocks = snap.stocks || {};
  let withPrice = 0;
  Object.keys(stocks).forEach(c => { if (stocks[c] && stocks[c].price != null) withPrice++; });
  snap.count = Object.keys(stocks).length;
  snap.coverage = Object.assign({}, snap.coverage, {
    have: snap.count, pool: (o.poolN != null ? o.poolN : pool.length), withPrice: withPrice,
    noData: (o.noData != null ? o.noData : (snap.coverage && snap.coverage.noData) || 0),
    flowMissing: countFlowMissing(stocks),
    flowSina: countFlowSina(stocks)
  });
  /* ★ N14：盘中抓取（ts 早于 15:00 收盘）—— 能按本地 K 线修就修，修不了才标 partial（判据/修复见 intraday_repair.js） */
  const intra = !o.nonTrade && IR.ensureCloseBasis(snap, fp);
  if (o.nonTrade) TD.stampNonTrade(snap, fp, true);   /* 非交易日戳的唯一实现在 trading_days（与 snapshot_core 同源） */
  else if (intra) { snap.partial = true; snap.partialReason = "盘中快照（ts 早于当日 15:00 收盘，且本地 K 线补不了）：price/chg 是盘中值"; }
  else if (o.stillFailed != null) {
    /* noData（当日无K线＝停牌/退市）不参与 partial 判定——这正是 buildRow 里
     * 第 349 行注释写明的口径，此前实现却把它算了进来。
     * 后果很具体：791/792 只齐全的交易日，仅因 000627 天茂集团停牌就被判 partial，
     * 而连续资金流（flowIn/flowOut）要求 ≥3 天同向 → 整天被跳过，信号恒为 0。
     * 停牌股的缺席是**事实**，不是缺口；只有"该有却没抓到"（stillFailed）才算覆盖不足。 */
    snap.partial = o.stillFailed > 0;
    if (snap.partial) snap.partialReason = "仍有 " + o.stillFailed + " 只未取到数据，多日对比会自动跳过该日";
    else delete snap.partialReason;
  } else {
    snap.partial = snap.count < pool.length * 0.95;
    if (snap.partial) snap.partialReason = "覆盖不足股票池 95%，不适合参与排行对比";
  }
  /* ★ 原子落盘（2026-09-27 审计 A9）：见 `writeAtomic` —— 正本写入的唯一实现 */
  HCF.writeAtomic(fp, snap);
}

function listDates() {
  if (FILE) return [FILE];
  if (!fs.existsSync(HIST)) return [];
  let files = fs.readdirSync(HIST).filter(f => /^\d{8}\.json$/.test(f)).sort().map(f => f);
  if (DAYS > 0) files = files.slice(-DAYS);
  return files;
}

/* =============================================================================
 * --flow-gap：只补"行存在但资金流为空"的缺口
 *
 * 为什么单独一个模式：原有逻辑判"某日某只已有记录就跳过"（幂等），
 * 所以**补不回"行在、mainFlow 为 null"**——而上次用 --no-flow 回填时，
 * 落盘的正是这种行（178 只/天）。后果很具体：连续资金流信号（flowIn/flowOut）
 * 要求 ≥3 天同向，这些票一天都算不出来 → 看板该类信号恒为 0。
 *
 * 本模式只补 mainFlow / xlFlow / mainPct 三个字段，不动价格与其它字段。
 * ==========================================================================*/
async function runFlowGap(pool) {
  const files = listDates();
  const poolByCode = {};
  pool.forEach(x => { poolByCode[x.code] = x; });
  console.log("[flow-gap] 股票池 " + pool.length + " 只 | 存档 " + files.length + " 个 | 并发 " + CONC +
    (DRY ? " | DRY-RUN" : ""));
  let totalPatched = 0, totalFail = 0;
  const failLines = [];
  /* 逐只抓取结果跨存档复用：新浪一次返回 40 日序列，同一只股票在 6 个存档里
   * 需要的正是同一次响应。不缓存则 6 天各抓一遍（3342 次请求），既慢又容易
   * 触发新浪限流（实测 HTTP 456）。缓存后降到 ~791 次。 */
  const flowCache = new Map();

  for (const f of files) {
    const fp = path.join(HIST, f);
    const snap = JSON.parse(fs.readFileSync(fp, "utf8"));
    const stocks = snap.stocks || {};
    const date = f.replace(/\.json$/, "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    const nonTradeDay = isNonTradeDay(date);
    /* partial 只管"价格行覆盖"。本模式只补资金流、**不动价格行**，所以判定用的
     * 必须是"行数缺口"，而不是资金流抓取失败数——后者属于另一个维度，
     * 已由 coverage.flowMissing 单独记录（见 countFlowMissing）。
     * 把两者混为一谈正是本次要修的毛病：0908 价格行 791/792 齐全，
     * 仅 13 只取不到资金流，不该因此被判 partial。停牌的 noData 同样不算缺口。 */
    const noDataCnt = (snap.coverage && snap.coverage.noData) || 0;
    const rowsN = Object.keys(stocks).length, recPool = (snap.coverage && snap.coverage.pool) || null;   /* ★ 2026-10-03：参照池不许拿**当前池**顶替历史日 —— 实测 0924（行数 929 = 当日池 929、本来完整）被写成「仍有 39 只未取到数据」，而 39 = 968−929 全是后来扩池加进来的票；0907–0915 记着的 `pool=792` 也被覆盖成 968。记的池 ≥ 当前池、又不是最新那份 ⇒ 那是本工具的判定、不可信 ⇒ 以本日行数为参照（判不了就不制造缺口） */
    const refPool = (recPool != null && (f === files[files.length - 1] || recPool < pool.length)) ? recPool : rowsN;
    const rowShort = Math.max(0, refPool - rowsN - noDataCnt);

    /* 缺口 = ①mainFlow 为空（上次 --no-flow 回填留下的行）
     *        ②整日假零（抓取失败被写成 0）——见下方 fakeZero 判定 */
    const readFlow = c => {
      const r = stocks[c];
      if (!r) return null;
      const mf = Array.isArray(r) ? r[3] : r.mainFlow;
      return (mf == null || isNaN(mf)) ? null : Number(mf);
    };
    const vals = Object.keys(stocks).map(readFlow).filter(v => v != null);
    const zeroCnt = vals.filter(v => v === 0).length;
    /* 合法平盘日不会出现"全池恰好 0"（0914 真零 3/791，0915 与 0916 各 5/792）。
     * 必须识别假零：0 在 flowStreak 里是 **中断** 扫描（s===0 → break），
     * 比 null 更具破坏性——它会让连续资金流永远数不到 3 天。 */
    const fakeZero = vals.length >= 50 && zeroCnt / vals.length > 0.5;
    let zeroNulled = 0;
    if (fakeZero && !DRY) {
      Object.keys(stocks).forEach(c => {
        const r = stocks[c];
        if (!r) return;
        if ((Array.isArray(r) ? r[3] : r.mainFlow) === 0) {
          if (Array.isArray(r)) r[3] = null; else r.mainFlow = null;
          zeroNulled++;
        }
      });
    }
    /* ★ FTShare（东财同口径）整市场一次补齐空行；剩下的才逐只打东财/新浪。DRY / 无缺口 ⇒ 不发请求。★ 2026-12-10：`--flow-final` ⇒ **最新那个存档日**再走一次终稿覆盖（`final`），把"同日继承"换成当日终稿。 */
    const fin = HAS("--flow-final") && f === files[files.length - 1];
    const ft = (DRY || (!fin && !Object.keys(stocks).some(c => readFlow(c) == null))) ? { filled: 0 } : await FTFlow.fillStocks(stocks, date, { legacy: true, final: fin });
    if (ft.filled || ft.refreshed) console.log("\n[flow-gap] " + f + "：FTShare 补 " + (ft.filled || 0) + " 只（" + (ft.rows || 0) + " 行整市场，口径=东财）" + (ft.refreshed ? "；终稿覆盖 " + ft.refreshed + " 只" + (ft.refreshedCrossDay ? "（跨日继承 " + ft.refreshedCrossDay + " 只）" : "") : ""));
    /* DRY 下不置空，但缺口计数要一致，故显式把假零也算作缺口 */
    const gap = Object.keys(stocks).filter(c => {
      const v = readFlow(c);
      return v == null || (fakeZero && v === 0);
    });
    if (!gap.length) {
      totalPatched += ft.filled || 0;   /* FTShare 已补的也要计数（否则汇总行说"补齐 0"而文件里已补上） */
      const miss = countFlowMissing(stocks);
      console.log("\n[flow-gap] " + f + "：无缺口" + (miss ? "（但资金流仍缺 " + miss + " 只）" : "") + (ft.refreshed ? "；终稿覆盖 " + ft.refreshed + " 只" : ""));
      /* 必须写回覆盖信息：partial 口径本身刚被修正（noData 不再计入），
       * 而"无缺口"的日期（如 0914 只差停牌的 000627）恰恰最需要被重新判定——
       * 之前直接 continue，导致修好的口径对这些天完全无效。 */
      if (!DRY) writeCoverage(fp, snap, pool, { nonTrade: nonTradeDay, stillFailed: rowShort, noData: noDataCnt, poolN: refPool });
      continue;
    }
    console.log("\n[flow-gap] " + f + "（" + date + "）：缺口 " + gap.length + " 只" +
      (fakeZero ? "（检出整日假零 " + zeroCnt + " 只，占非空 " + (zeroCnt / vals.length * 100).toFixed(1) + "%" +
        (DRY ? "，DRY 不置空" : "，已置空待补") + "）" : "（mainFlow 为空）"));
    if (DRY) { totalPatched += gap.length; continue; }

    let idx = 0, patched = ft.filled || 0;
    const failed = [];
    async function worker() {
      while (idx < gap.length) {
        const code = gap[idx++];
        /* 同一只股票在多个存档里只抓一次：命中缓存则跳过抓取与节流等待 */
        let flow = flowCache.get(code) || null;
        if (!flow) {
          for (let t = 0; t < 3 && !flow; t++) {
            await waitThrottle();
            try {
              /* ★ 2026-10-09 修：这里原来**只**调 `fetchFlowRowsSina`，注释理由是"东财两个节点已确认
               *   不可达，去撞只是白等"。实测推翻：对 `20261009` 那 28 只缺流标的逐只对拍两条源 ——
               *   **新浪 24/24 全无当日数据**（HTTP 200 但那天没有），而**东财 7/24 有**。
               *   ⇒ 「只用新浪」等于把"能补的"也判成失败（下面 `failed.push`），缺口永远清不掉。
               *   改回 `fetchFlowRows`（它自己就是"东财优先 + 新浪兜底"，并在结果里带 `__src`）。
               *   代价：东财真挂时每只多等两跳（`EM_SKIP_AFTER` 仍会在连续 6 败后整轮跳过东财）。 */
              flow = await fetchFlowRows(code);
            } catch (e) {
              if (isThrottleErr(e)) throttleUntil = Date.now() + THROTTLE_MS * (t + 1);
              await sleep(600 * (t + 1));
            }
          }
          if (flow) flowCache.set(code, flow);
          await sleep(PACE + Math.floor(Math.random() * PACE));
        }
        const fl = flow && flow[date] ? flow[date] : null;
        if (!fl || isNaN(fl.main)) { failed.push(code + " " + (poolByCode[code] ? poolByCode[code].name : "")); continue; }
        const r = stocks[code];
        const main = Math.round(fl.main);
        const xl = (fl.xl != null && !isNaN(fl.xl)) ? Math.round(fl.xl) : null;
        const pct = (fl.mainPct != null && !isNaN(fl.mainPct)) ? r2(fl.mainPct) : null;
        if (Array.isArray(r)) { r[3] = main; if (r.length > 4) r[4] = pct; }
        else {
          r.mainFlow = main; r.xlFlow = xl; r.mainPct = pct;
          /* 记下来源：新浪 netamount 与东财"主力净流入"口径不同（实测 |流|≥0.2亿 时
           * 符号一致率 89%、量级比≈1；小流量区因散户与主力反向而只有 56%）。
           * 不标记来源，下游就无法知道自己用的是哪种口径。 */
          r.fsrc = fl.__src || flow.__src || "unknown";
        }
        patched++;
        if (idx % 50 === 0) console.log("  进度 " + idx + "/" + gap.length + " 成功 " + patched + " 失败 " + failed.length);
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker));

    /* 元信息必须跟着事实改：上次 --no-flow 写的是 src:"tencent" 却 note 里说
     * "资金流可用"，**元信息在说谎**。这里按实际补齐情况重写。 */
    const stillNoFlow = Object.keys(stocks).filter(c => {
      const r = stocks[c];
      const mf = Array.isArray(r) ? r[3] : (r || {}).mainFlow;
      return mf == null || isNaN(mf);
    }).length;
    snap._backfill = Object.assign({}, snap._backfill, {
      at: new Date().toISOString().slice(0, 19),
      flowPatched: (snap._backfill && snap._backfill.flowPatched || 0) + patched,
      flowStillMissing: stillNoFlow,
      src: "tencent+eastmoney" + (ft.filled ? "+ftshare" : ""),
      note: "回填行 bf=1，无 turnover/pe/mcap；涨幅、量、额可用" +
        (stillNoFlow === 0 ? "；资金流已补齐" : "；仍有 " + stillNoFlow + " 只无资金流"),
    });
    totalPatched += patched;
    totalFail += failed.length;
    failed.forEach(x => failLines.push(f + "  " + x));
    HLS.retag(snap);   /* ★ 2026-11-27：逐行写 mainFlowSrc 并重算 flowSources（旧实现只有 fsrc，文件级 flowSources 却说 none） */
    writeCoverage(fp, snap, pool, {
      nonTrade: nonTradeDay,
      stillFailed: rowShort,
      noData: noDataCnt,
      poolN: refPool
    });
    console.log("  ✓ 补资金流 " + patched + " 只 → " + f + "（仍缺 " + stillNoFlow + " 只）");
  }

  if (!DRY) { try { const s = HLS.sync(DATA, { overwriteCarried: HAS("--flow-final") }); console.log("[flow-gap] market_latest 同步：" + s.reason); } catch (e) { console.log("[flow-gap] ⚠ market_latest 同步失败：" + e.message); } }
  if (failLines.length) fs.writeFileSync(path.join(DATA, "history_flowgap_fail.txt"), failLines.join("\n"), "utf8");
  /* ★ 2026-10-03 修（实测：`--flow-gap --dry` 报「补齐 43 条，失败 0 条」，紧接着真跑报「补齐 0 条，失败 43 条」）：DRY 分支没发过请求却把"缺口数"记成"补齐数" ⇒ 读那行的人会以为补得上（环路自己不带来 --dry，只坑读 dry 的人）。 */
  console.log("\n[flow-gap] 完成：" + (DRY ? "**DRY 只数缺口、没发请求**（候选 " + totalPatched + " 条）" : "补齐 " + totalPatched + " 条") + "，失败 " + totalFail + " 条");
  return { patched: totalPatched, failed: totalFail };
}

async function run() {
  const pool = loadPool();
  if (HAS("--flow-gap") || HAS("--flow-final")) return runFlowGap(pool);   /* `--flow-final` 必须与 `--flow-gap` 同一条路（单独给它会掉进"全量回填"那条重路） */
  if (CODEQ.codes) return HCF.run({ codes: CODEQ.codes, hist: HIST, files: listDates(), pool: pool, dry: DRY, noFlow: NO_FLOW, pace: PACE, fetchOne: fetchOne, buildRow: buildRow, sleep: sleep });   /* ★ 2026-12-11：只补指定标的（实现层见 history_code_fill.js） */
  const files = listDates();
  if (!files.length) { console.log("[backfill] history/ 下没有 YYYYMMDD.json 存档"); return { files: 0 }; }
  console.log("[backfill] 股票池 " + pool.length + " 只 | 待检查存档 " + files.length + " 个 | 并发 " + CONC +
    (NO_FLOW ? " | 跳过资金流" : "") + (DRY ? " | DRY-RUN（不抓取、不写入）" : ""));

  const poolByCode = {};
  pool.forEach(x => { poolByCode[x.code] = x; });

  let totalFilled = 0, totalFail = 0;
  const failLines = [];
  const report = [];

  for (const f of files) {
    const fp = path.join(HIST, f);
    const snap = JSON.parse(fs.readFileSync(fp, "utf8"));
    const stocks = snap.stocks || {};
    const have = new Set(Object.keys(stocks));
    const missing = pool.filter(x => !have.has(x.code)).map(x => x.code);
    const date = f.replace(/\.json$/, "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    const nonTrade = isNonTradeDay(date);
    console.log("\n[backfill] " + f + "（" + date + (nonTrade ? " 非交易日" : "") + "）：已有 " + have.size + " / 池 " + pool.length + " → 缺 " + missing.length + " 只");
    if (!missing.length) {
      /* 即使没有缺口，也补齐覆盖元信息（供 /api/health 与前端对比口径读取） */
      if (!DRY) writeCoverage(fp, snap, pool, { nonTrade: nonTrade, stillFailed: 0 });
      report.push({ f: f, filled: 0, still: 0 });
      continue;
    }
    if (DRY) { report.push({ f: f, filled: missing.length, still: missing.length, dry: true }); continue; }

    const filled = {};
    const stillFailed = [];
    const noData = [];        // 当日无K线（停牌/退市）——不是抓取失败，不参与 partial 判定
    let idx = 0;
    async function worker() {
      while (idx < missing.length) {
        const code = missing[idx++];
        const meta = poolByCode[code];
        const got = await fetchOne(code, !NO_FLOW);
        await sleep(80 + Math.floor(Math.random() * 80));
        if (!got) { stillFailed.push(code + " " + meta.name); if (idx % 50 === 0) console.log("  进度 " + idx + "/" + missing.length); continue; }
        const row = buildRow(code, meta, got.rows, got.flow, date);
        if (row && row.price != null) filled[code] = row;
        else noData.push(code + " " + meta.name);
        if (idx % 50 === 0) console.log("  进度 " + idx + "/" + missing.length + " 成功 " + Object.keys(filled).length + " 失败 " + stillFailed.length);
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker));

    const n = Object.keys(filled).length;
    totalFail += stillFailed.length;
    if (!n) {
      /* 该日无可回填（非交易日/长假/全部停牌）：不写明细，但仍要写回覆盖元信息并保护原文件 */
      console.log("  ⚠ 该日无可回填（非交易日或长期停牌），仅更新覆盖元信息");
      writeCoverage(fp, snap, pool, { nonTrade: nonTrade, stillFailed: stillFailed.length, noData: noData.length });
      report.push({ f: f, filled: 0, still: stillFailed.length, noData: noData.length });
      stillFailed.forEach(x => failLines.push(f + "  " + x));
      continue;
    }
    totalFilled += n;
    Object.keys(filled).forEach(c => { stocks[c] = filled[c]; });

    /* 覆盖统计：写回 coverage 与 partial，供前端对比口径使用 */
    snap.stocks = stocks;
    snap._backfill = {
      at: new Date().toISOString().slice(0, 19),
      filled: n,
      stillMissing: stillFailed.length,
      noData: noData.length,
      src: NO_FLOW ? "tencent" : "tencent+eastmoney",
      note: "回填行 bf=1，无 turnover/pe/mcap；涨幅、量、额、资金流可用"
    };
    writeCoverage(fp, snap, pool, { nonTrade: nonTrade, stillFailed: stillFailed.length, noData: noData.length });
    console.log("  ✓ 回填 " + n + " 只 → " + f + "（现有 " + snap.count + " / " + pool.length +
      "，无数据 " + noData.length + (snap.partial ? "，partial:true（" + snap.partialReason + "）" : "，覆盖完整") + "）");
    if (stillFailed.length) stillFailed.forEach(x => failLines.push(f + "  " + x));
    report.push({ f: f, filled: n, still: stillFailed.length });
  }

  if (failLines.length) fs.writeFileSync(path.join(DATA, "history_backfill_fail.txt"), failLines.join("\n"), "utf8");
  console.log("\n[backfill] 完成：共回填 " + totalFilled + " 条，失败 " + totalFail + " 条" +
    (failLines.length ? "（明细 history_backfill_fail.txt，可重跑续抓）" : ""));
  return { files: files.length, filled: totalFilled, fail: totalFail, report: report };
}

module.exports = { run, loadPool, fetchOne, buildRow, isWeekend, isNonTradeDay, writeCoverage, writeAtomic: HCF.writeAtomic, countFlowMissing, countFlowSina };

if (require.main === module) {
  /* ★ N245/N246：**`--help` 与未知标志必须在抓取之前停住**（共享闸门 `src/shared/cli_flags.js`）—— 实测 2026-09-30（第 200 轮）我敲了 `--help`，旧实现静默忽略它、直接跑了整套上游回填（3 个存档日 / ~270 次请求写进 `data/history/`）；与 N232 的 `close_chain --only=` 同一族。 */
  { const g = require("../shared/cli_flags.js").apply(args, KNOWN, "用法：node src/server/history_backfill.js [--dry] [--days N] [--file F] [--code 300795] [--flow-gap] [--flow-final] [--no-flow] [--conc N] [--pace MS] [--throttle MS] [--flow-days N]（`--help` 退 0、**未知标志退 2**；两者都在抓取之前停住：不抓取、不写盘）"); if (g.exit !== null) process.exit(g.exit); }
  run().catch(e => { console.error("[backfill] 异常:", e); process.exit(1); });
}
