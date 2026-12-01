const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */
/* =============================================================================
 * snapshot_core.js — 行情快照核心模块（供 server.js 定时器 与 CLI snapshot.js 共用）
 *
 * 导出：
 *   loadCodes()                    读取同目录 presets.js → [{code,name,preset,seg}]
 *   fetchAll()                     抓全库 → { ts, count, stocks } 一次快照对象
 *   saveResult(snap, dir, keep)    写 market_latest.json (+history)
 *   startServerSnapshot(opts)      server.js 调用：跟随交易时段每 N 分钟自动快照
 *
 * 数据源：东财 push2 ulist.np（与看板 /api/ulist 同源），字段见下。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const https = require("https");
const http = require("http");
const vm = require("vm");
const path = require("path");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const sinaFlow = require("../shared/sina_flow.js");   /* 新浪日级资金流的唯一实现（URL 参数/取数/缓存） */
const ROW = require("../shared/ulist_row.js");   /* ★ C1：新浪三字段解析的唯一实现（parseSinaFlow） */
const MO = require("../shared/market_of.js");   /* ★ C2：secid/前缀唯一实现 */
const PrevRead = require("./snapshot_prev_read.js");   /* ★ 读「上一份快照」的唯一实现（三态 + 损坏时存证） */
const backoff = require("../shared/upstream_backoff.js");   /* 上游限流「止损 + 指数退避」的唯一实现 */
const sched = require("./snapshot_schedule.js");   /* ★ N287：「该不该自动快照一次」的唯一实现（含**收盘后补一次**） */
const TD = require("../shared/trading_days.js");   /* ★ 「今天是不是交易日/现在是否该抓行情」的唯一判定（含法定节假日） */
const SP = require("./snapshot_paid.js");   /* ★ P3b：付费当快照主源（`cfg.fetchSnapRows` 注入才生效，见该文件抬头） */
const SFT = require("./snapshot_ftflow.js");   /* ★ FTShare 东财同口径资金流：只补 mainFlow 为空的行 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");
const pad = n => String(n).padStart(2, "0");
const stamp = d => d.getFullYear() + "" + pad(d.getMonth() + 1) + "" + pad(d.getDate()) + "_" + pad(d.getHours()) + "" + pad(d.getMinutes());
const nowIso = () => new Date().toISOString();

/* 与看板一致字段：f2价格 f3涨跌幅 f4涨跌额 f5量 f6额 f7振幅 f8换手 f9市盈率(动)
 * f12代码 f14名称 f15高 f16低 f17开 f18昨收 f20总市值 f21流通市值
 * f62主力净流入 f66超大单净额 f184主力净占比 */
const FIELDS = "f2,f3,f4,f5,f6,f7,f8,f9,f12,f14,f15,f16,f17,f18,f20,f21,f62,f66,f124,f184";

/* ---------- 1. 代码提取 ---------- */
function loadCodes() {
  const sandbox = {};
  vm.createContext(sandbox);
  let src;
  try { src = read("presets.js"); } catch (e) { throw new Error("缺少 presets.js：" + e.message); }
  vm.runInContext(src + `
    ; this.__list = [];
    for (const k of Object.keys(PRESETS))
      PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name, preset: k, seg: s.seg }));
  `, sandbox);
  const codeMap = {};
  (sandbox.__list || []).forEach(x => { if (!codeMap[x.code]) codeMap[x.code] = x; });
  return Object.values(codeMap);
}

const market = code => MO.secidOf(code); // 沪1/深0（★ C2：唯一实现 market_of.secidOf）

/* ---------- 2. 东财批量抓取（增强健壮性：多域名轮询 + 自适应批量 + 二次重试） ---------- */
/* 东财 push2 有多个等价节点，单节点限流时轮换可显著降低整库失败率 */
const PUSH2_HOSTS = [
  "push2.eastmoney.com",
  "82.push2.eastmoney.com",
  "1.push2.eastmoney.com",
  "7.push2.eastmoney.com",
  "push2delay.eastmoney.com"
];
let hostIdx = 0;
const nextHost = () => PUSH2_HOSTS[hostIdx++ % PUSH2_HOSTS.length];

/* =============================================================================
 * ★ 上游限流止损（2026-09-27 实测）：东财 push2 按**连接**限流 —— 静默 90s 后第 1 发 ✓200/114ms，
 *   紧接着第 2 发立刻 ECONNRESET。旧实现每轮全库快照要打 112 批 × 3 ≈ **336 个连接**
 *   （交易时段每 5 分钟一轮 ⇒ ~2.2 万/天），等于自己把 IP 永久钉在封禁里。
 *   纪律（连接层失败不重试 / 连续 6 批止损 / 冷却期零请求 / 成功即归零）见
 *   `src/shared/upstream_backoff.js` —— 那里有完整的实测过程，也是 server.js 的同一份实现。
 * ==========================================================================*/
const CONN_ABORT_BATCHES = 6;              /* 连续这么多批"连接层失败"就止损 */
const emBackoff = backoff.createBackoff({ baseMs: 15 * 60000, maxMs: 2 * 3600000 });   /* 15min → 封顶 2h */

/** 只读快照（给 /api/health 与日志用；不暴露可变引用） */
function upstreamState() { return emBackoff.info(); }
function _resetUpstreamState() { emBackoff.reset(); }

const HEADERS = {
  "User-Agent": UA,
  "Referer": "https://quote.eastmoney.com/",
  "Origin": "https://quote.eastmoney.com",
  "Accept": "*/*",
  "Accept-Language": "zh-CN,zh;q=0.9",
  "Connection": "keep-alive"
};

/* 诊断计数（供日志排查） */
const diag = { ok: 0, fail: 0, lastErrors: [] };
const noteErr = (msg) => { diag.lastErrors.push(msg); if (diag.lastErrors.length > 8) diag.lastErrors.shift(); };

function fetchGet(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, { headers: HEADERS, timeout: timeoutMs || 12000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("HTTP " + res.statusCode)); }
      let d = "";
      res.setEncoding("utf8");
      res.on("data", c => (d += c));
      res.on("end", () => {
        try {
          const j = d.trim().startsWith("{") ? d : d.substring(d.indexOf("(") + 1, d.lastIndexOf(")"));
          const parsed = JSON.parse(j);
          resolve(parsed);
        } catch (e) { reject(new Error("JSON解析失败(len=" + d.length + ")")); }
      });
    });
    req.on("error", e => { const err = new Error("网络:" + e.message); err.code = e.code; reject(err); });
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}

/* 单批抓取：域名轮询 + 重试；返回 { rows, conn }
 *   rows = 行数组（可能为空数组）或 null（失败）
 *   conn = 失败是否属**连接层**（被限流/封禁）⇒ 调用方据此决定"不重试 + 止损" */
async function fetchBatch(secidList, host, getImpl) {
  const url = "https://" + host + "/api/qt/ulist.np/get?fltt=2&secids=" +
    encodeURIComponent(secidList.join(",")) + "&fields=" + FIELDS + "&np=1";
  const get = getImpl || fetchGet;
  try {
    const j = await get(url);
    if (j && j.data && Array.isArray(j.data.diff) && j.data.diff.length) return { rows: j.data.diff, conn: false };
    if (j && j.data && Array.isArray(j.data.diff)) return { rows: [], conn: false }; // 接口正常但无数据
    noteErr(host + " 返回结构异常");
    return { rows: null, conn: false };
  } catch (e) {
    noteErr(host + " " + e.message);
    return { rows: null, conn: backoff.isConnFail(e.message) || backoff.isConnFail(e.code) };
  }
}

/* 带降级的分批抓取：50 → 30 → 15 只；每轮只重试上一轮失败的代码（不重复抓取）
 * slow=true 时用更小批量+更长间隔（限流环境/增量补抓时使用）
 * @returns {{aborted:boolean, connStreak:number, calls:number}} —— `calls` = 本轮真正发出的上游请求数（供测试/日志量证）
 * ⚠ 连接层失败**不重试**、连续 `CONN_ABORT_BATCHES` 批即**止损退出**（见本文件顶部的实测说明）。 */
async function fetchWithFallback(codes, out, failed, slow, opts) {
  const o = opts || {};
  const getImpl = o.get || null;                       /* 注入点（离线测试用；生产不传） */
  const SIZES = slow ? [10, 5] : [50, 30, 15];
  /* 限速参数也可注入：离线测试传 0 就不必真等（生产默认 280ms / 300+400a —— 故意慢，降限流概率） */
  const gap = o.gap == null ? (slow ? 1200 : 280) : o.gap;
  const backoff = o.backoff || (a => 300 + a * 400);
  let pending = codes.slice();
  let connStreak = 0, calls = 0, aborted = false;
  for (let si = 0; si < SIZES.length; si++) {
    if (!pending.length || aborted) break;
    const size = SIZES[si];
    const nextPending = [];
    for (let i = 0; i < pending.length; i += size) {
      const batch = pending.slice(i, i + size);
      let rows = null;
      for (let attempt = 0; attempt < 3 && !rows; attempt++) {
        calls++;
        const r = await fetchBatch(batch.map(x => market(x.code)), nextHost(), getImpl);
        rows = r.rows;
        if (!rows) {
          /* ★ 连接层失败（ECONNRESET/超时…）：同批再打一次不会成功，只会加深限流 ⇒ 立刻停止重试 */
          if (r.conn) { connStreak++; break; }
          await sleep(backoff(attempt)); // HTTP 层失败（5xx 等）仍保留退避重试
        } else connStreak = 0;
      }
      if (connStreak >= CONN_ABORT_BATCHES) { aborted = true; break; }
      if (rows) {
        rows.forEach(r => {
          const c = String(r.f12);
          const meta = batch.find(x => x.code === c);
          if (!meta) return;
          const _p = num(F(r.f2));
          voteDate(out, ymdOfSec(num(F(r.f124))));
          /* ★ 2026-12-01：f62 空 ⇒ 没有资金流，**不许**标口径（实测 20261129：1801 行标东财却是 null ⇒ 空值率被低估 17 倍） */
          const _mf = num(F(r.f62));
          out.stocks[c] = {
            name: r.f14 || meta.name,
            /* 停牌股东财会返回 f2=0：0 不是价格，是"没有价格"。
             * 原样写盘会让下游把它当现价 → 页面显示 -100%、涨跌家数多算几档、
             * 历史存档的"有效行"统计被污染（实测 5 只：600301/601059/601238/601995/000627）。 */
            price: (_p != null && _p > 0) ? _p : null,
            chg: num(F(r.f3)), chgAmt: num(F(r.f4)),
            vol: num(F(r.f5)), amount: num(F(r.f6)), turnover: num(F(r.f8)), pe: num(F(r.f9)),
            high: num(F(r.f15)), low: num(F(r.f16)), open: num(F(r.f17)), prevClose: num(F(r.f18)),
            mcap: num(F(r.f20)), fcap: num(F(r.f21)),
            mainFlow: _mf, xlFlow: num(F(r.f66)), mainPct: num(F(r.f184)),
            preset: meta.preset, seg: meta.seg,
            /* ★ 每行都标数据来源。此前只有**降级路径**（txRow）写 src，东财路径不写 ⇒
             *   702 行是"无标记"，读的人无法区分"东财原生"与"旧快照/来路不明"，
             *   而且这两种路径的 mainFlow 口径不同（东财 f62 vs 新浪 netamount，
             *   |mainPct| 中位 5.23 vs 8.34）⇒ 同一列不可跨股票比较。
             *   注意 fetchWithTencentFallback 靠 `src === "tencent"` 挑出需要补抓新浪资金流的行，
             *   所以这里必须写 "eastmoney" 而不是省略。详见 资金流口径核查.md §二。 */
            src: "eastmoney",
            /* ★ 资金流的**口径**来源（与 src 表示"行情来源"区分开）：
             *   东财 f62 → "eastmoney"；降级走新浪 netamount → "sina"；补抓失败 → null。
             *   两个口径尺度不同（|mainPct| 中位 5.23 vs 8.34）⇒ 同一列不可跨股票比较。
             *   详见 资金流口径核查.md §二。 */
            mainFlowSrc: _mf != null ? "eastmoney" : null
          };
          diag.ok++;
        });
        // 本批未返回的代码进入下一轮降级重试
        batch.forEach(x => { if (!out.stocks[x.code]) nextPending.push(x); });
      } else {
        nextPending.push(...batch);
      }
      console.log("  [快照] batch=" + size + " 本批" + batch.length + " 累计成功 " + Object.keys(out.stocks).length + " 待重试 " + nextPending.length);
      await sleep(gap); // 限速：降低东财限流概率
    }
    pending = nextPending;
  }
  if (aborted) {
    /* ★ 止损：本轮不再打东财。把**尚未成功的**代码全部记失败（调用方随后走腾讯降级链，
     *   那条路不受影响）；并进冷却 —— 冷却期内连快照都不发起。 */
    const coolMs = emBackoff.info().nextCooldownMs;   /* 本次要冷却多久（在 fail() 之前取，避免时钟漂移） */
    const untilMs = emBackoff.fail();
    /* 把"本轮为什么降级"写进快照对象 ⇒ 会随 meta 落盘、被 /api/health 读到、在健康横幅里说明原因 */
    out.blocked = true;
    out.blockedUntil = new Date(untilMs).toISOString();
    noteErr("连续 " + connStreak + " 批连接层失败 ⇒ 本轮止损，冷却 " + Math.round(coolMs / 60000) + " 分钟（第 " + emBackoff.info().streak + " 次）");
    console.log("  [快照] ⛔ 东财连续 " + connStreak + " 批连接层失败（限流/封禁）⇒ 本轮止损：只发出 " + calls +
      " 个请求（旧实现 336 个），冷却 " + Math.round(coolMs / 60000) + " 分钟");
    const miss = codes.filter(x => !out.stocks[x.code]);
    /* ★ 2026-10-09 真缺陷：原来压的是字符串（`x.code`），而降级函数要对象（`mktOf(x.code)+x.code`）⇒
     *   字符串上取 `.code`=undefined ⇒ URL 拼成 `q=undefined,…`、**静默补回 0 只**（实测东财被封时 975 全失败）。 */
    failed.push(...miss);
    return { aborted: true, connStreak: connStreak, calls: calls };
  }
  // 三轮后仍失败
  failed.push(...pending);
  return { aborted: false, connStreak: 0, calls: calls };
}

/* ---------- 3. 全库快照 ---------- */
const F = v => (v === "-" || v == null) ? null : v;
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };
/* 行情更新时间戳 → YYYYMMDD。两处来源：腾讯 f[30]="YYYYMMDDHHMMSS"、东财 f124=unix 秒。
 * 都按**北京时间**取日期（行情时间戳是本地交易时间，不是 UTC）。 */
const ymdOfTx = s => { const m = String(s || "").match(/^(\d{8})/); return m ? m[1] : null; };
const ymdOfSec = sec => {
  const n = num(sec);
  if (n == null || n <= 0) return null;
  const d = new Date(n * 1000 + 8 * 3600 * 1000);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10).replace(/-/g, "");
};
/* 交易归属日投票：把每条行情的更新时间计入投票箱（东财与腾讯两条路径共用） */
function voteDate(out, d) {
  if (!out || !out._dateVotes || !d || !/^\d{8}$/.test(d)) return;
  out._dateVotes[d] = (out._dateVotes[d] || 0) + 1;
}

/* ---------- 3b. 降级源：腾讯行情（东财三轮仍失败的标的） ----------
 * 字段映射来自腾讯 qt.gtimg 报价串（与 server.js 的 /api/ulist 降级保持一致）：
 *   f[3]现价 f[4]昨收 f[5]今开 f[31]涨跌额 f[32]涨跌幅% f[33]最高 f[34]最低
 *   f[36]成交量(手) f[37]成交额(万元) f[38]换手率% f[39]市盈率 f[44]流通市值(亿) f[45]总市值(亿)
 * 资金流（主力/超大单）腾讯串里没有 → 可选走新浪（数量少时才补，避免拖慢整轮） */
const TX_HEADERS = { "User-Agent": UA, "Referer": "https://gu.qq.com/" };
const FLOW_MAX = 150; // 降级标的多于此数时跳过新浪资金流逐只补抓

function fetchText(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, { headers: headers, timeout: timeoutMs || 10000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("HTTP " + res.statusCode)); }
      let d = "";
      res.setEncoding("utf8");
      res.on("data", c => (d += c));
      res.on("end", () => resolve(d));
    });
    req.on("error", e => reject(new Error("网络:" + e.message)));
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}

function txRow(code, f, meta) {
  const _p = num(f[3]);
  return {
    name: meta.name || (f && f[1]) || code,
    price: (_p != null && _p > 0) ? _p : null, chg: num(f[32]), chgAmt: num(f[31]),
    vol: num(f[36]), amount: num(f[37]) != null ? num(f[37]) * 10000 : null,
    turnover: num(f[38]), pe: num(f[39]),
    high: num(f[33]), low: num(f[34]), open: num(f[5]), prevClose: num(f[4]),
    mcap: num(f[45]) != null ? num(f[45]) * 1e8 : null,
    fcap: num(f[44]) != null ? num(f[44]) * 1e8 : null,
    mainFlow: null, xlFlow: null, mainPct: null,
    preset: meta.preset, seg: meta.seg, src: "tencent",
    /* 资金流口径：本路径行情来自腾讯，资金流由 fillFlowFromSina 补抓 → 补上了才是 "sina" */
    mainFlowSrc: null
  };
}

/* 市场前缀（含北证）的唯一实现是 `src/shared/market_of.js`。原先这里与另外 5 处各拷一份，
 * **已漂移**（`history_backfill.js` 漏北证、会当深市取数）⇒ 2026-10-08 收敛成一处。
 * 北证实测：新浪 MoneyFlow bj920961 正常返回、sz 前缀为空。 */
const mktOf = require("../shared/market_of.js").prefixOf;

async function fillFlowFromSina(code, row) {
  if (!row) return;
  try {
    /* ★ 走共享实现：必须带 page/sort/asc，否则新浪忽略 num 回全部历史（实测 1067KB/只，
     *   这里最多逐只补 FLOW_MAX=150 只 ⇒ 漏参数就是 160MB / 轮）。 */
    const a = await sinaFlow.rows(mktOf(code) + code, 1);
    if (a[0]) {
      const f = ROW.parseSinaFlow(a[0]);   /* ★ C1：解析唯一实现（保 0 / NaN→null / ratio×100），不内联抄 */
      row.mainFlow = f.f62; row.mainPct = f.f184; row.xlFlow = f.f66;
      /* 只有真的拿到 mainFlow 才算"新浪口径"；拿不到就保持 null（= 无资金流，不是"东财"） */
      if (row.mainFlow != null) row.mainFlowSrc = "sina";
    }
  } catch (e) { /* 单只失败忽略 */ }
}

/* 返回仍未成功的代码数组 */
async function fetchWithTencentFallback(codes, out, cfg) {
  /* ★ 2026-10-09 哨兵：调用方一度传的是**字符串数组**（`x.code` 得到 undefined）⇒ URL 拼成 `q=undefined,…`
   *   且**静默**一只都对不上（实测补回 0 只）。这里两件事：① 容错接受字符串（自动归成 `{code}`）；
   *   ② 真拼出 `undefined` 就**大声报**出来 —— 这条兜底路是"主源被掐时唯一的活路"，不许再无声失败。 */
  codes = (codes || []).map(x => (typeof x === "string" ? { code: x } : x)).filter(x => x && x.code);
  const BATCH = 60;
  const stillFailed = [];
  for (let i = 0; i < codes.length; i += BATCH) {
    const batch = codes.slice(i, i + BATCH);
    let okRows = null;
    for (let attempt = 0; attempt < 2 && !okRows; attempt++) {
      try {
        const txt = await fetchText("https://qt.gtimg.cn/q=" +
          batch.map(x => mktOf(x.code) + x.code).join(","), TX_HEADERS, 12000);
        const qmap = {};
        const re = /v_([a-z]{2}\d{6})="([^"]*)"/g;
        let m;
        while ((m = re.exec(txt))) qmap[m[1].slice(2)] = m[2].split("~");
        if (Object.keys(qmap).length) okRows = qmap;
      } catch (e) { noteErr("腾讯降级 " + e.message); }
      if (!okRows) await sleep(400);
    }
    if (!okRows) { stillFailed.push(...batch.map(x => x.code)); continue; }
    batch.forEach(meta => {
      const f = okRows[meta.code];
      if (!f || f.length < 46 || !num(f[3])) { stillFailed.push(meta.code); return; }
      /* 腾讯行情串 f[30] = 该笔行情的时间戳（YYYYMMDDHHMMSS）——交易归属日投票用 */
      if (out._dateVotes) voteDate(out, ymdOfTx(f[30]));
      out.stocks[meta.code] = txRow(meta.code, f, meta);
    });
    await sleep(150);
  }
  // 资金流补抓（新浪）：仅当降级标的较少时执行
  const flowOn = process.env.SNAPSHOT_FLOW_FALLBACK !== "0" && codes.length <= FLOW_MAX;
  if (flowOn) {
    const rows = codes.filter(x => out.stocks[x.code] && out.stocks[x.code].src === "tencent");
    let qi = 0;
    const w = async () => { while (qi < rows.length) { const m = rows[qi++]; await fillFlowFromSina(m.code, out.stocks[m.code]); await sleep(60); } };
    await Promise.all(Array.from({ length: Math.min(4, rows.length) }, w));
  }
  return stillFailed;
}

/* ---------- 资金流口径分布 ----------
 * 一份快照里的 mainFlow 可能来自两个厂商：东财 f62（主）与新浪 netamount（降级补抓）。
 * 两者尺度不同（|主力占比| 中位 5.23% vs 8.34%）⇒ **同一列不可跨股票比较**。
 * 把分布算出来，前端/AI 层才能给这一列加注（而不是靠人抽样才发现）。
 * 独立成函数是为了可测：见 test_ai.js §8b。
 * ★ 2026-12-01：加 `missing`/`total` —— 旧实现按标签数，把"标了东财但值是 null"算成东财（实测 20261129：none=113，实际 null 1914）；四个旧键语义不变。 */
function flowSourceCounts(stocks) {
  const c = { eastmoney: 0, sina: 0, ftshare: 0, none: 0, missing: 0, suspended: 0, total: 0 }, LABELS = { eastmoney: 1, sina: 1, ftshare: 1 };
    Object.keys(stocks || {}).forEach(k => { const r = stocks[k] || {}, v = Array.isArray(r) ? r[3] : r.mainFlow, vv = Array.isArray(r) ? r[2] : r.vol; c.total++; if (v == null) { c.missing++; if (!(Number(vv) > 0)) c.suspended++; } if (LABELS[r.mainFlowSrc]) c[r.mainFlowSrc]++; else c.none++; });
  return c;
}

async function fetchAll(opts) {
  const cfg = opts || {};
  /* 注入点（离线测试用；生产不传）：`loadCodes` 换掉就不用读 data/presets.js，`get` 换掉就不碰网络 */
  const load = cfg.loadCodes || loadCodes;
  let codes = load();
  if (cfg.codes && cfg.codes.length) codes = codes.filter(x => cfg.codes.indexOf(x.code) >= 0);
  if (cfg.limit) codes = codes.slice(0, cfg.limit);
  const out = { ts: nowIso(), count: 0, pool: codes.length, source: "eastmoney", stocks: {} };
  /* ★ 上游冷却中 ⇒ **一次东财请求都不发**（越打越封，见本文件顶部实测）；判定放在付费主源**之前**，
   *   这样 `codes` 保持"付费源没覆盖到的那些"，喂给东财的是 `emCold ? [] : codes`。
   *   ★ 2026-10-09 真缺陷：原写法在这里**整轮 return**，把"东财在冷却"当成"这轮什么都不做" —— 而冷的只是
   *   **东财**、腾讯是好的。实测 `冷却中 ⇒ 本轮跳过` 紧接 `快照失败(0只)`（冷却 15→30min 指数增长）⇒ 彻底停摆。
   *   改成东财发 0 个请求、其余照走：降级链照常抓腾讯，纪律一字未动。 */
  const emCold = !cfg.ignoreCooldown && emBackoff.cooling();
  /* ★ 交易归属日投票（2026-09-25 补）：`ts` 只是**写入时刻**，盘后/凌晨写入时它的北京日会跨到次日，
   *   于是 test_dashboard §9 会出现"快照日 09-25 > 日线末根 09-24"这种假跳过。
   *   这里用行情**自带的更新时间戳**投票定出快照真正归属的交易日：
   *     腾讯 f[30] = YYYYMMDDHHMMSS；东财 f124 = 更新时间的 unix 秒。
   *   取不到票时退回 tradingDayOf()（历史存档用的同一条口径）。 */
  out._dateVotes = {};
  diag.ok = 0; diag.lastErrors = [];
  const emFailed = [];
  const emRun = await fetchWithFallback(emCold ? [] : codes, out, emFailed, !!cfg.slow, cfg);
  /* 冷却期里东财一个请求都没发 ⇒ 如实把 `blocked` 透给健康面/界面（原因仍是"东财限流"）。 */
  if (emCold) {
    out.blocked = true;
    out.blockedUntil = emBackoff.info().blockedUntil;
    out.upstream = upstreamState();
    /* ⚠ 不往 `diag.lastErrors` 塞话（下面会重置它）；"东财在冷却"由 `blocked`/`upstream` 表达，日志见降级那段。 */
  }
  /* 本轮没止损且东财真的给了数据 ⇒ 上游恢复：清冷却与连续计数（下次真限流重新从 15 分钟起步） */
  if (!emRun.aborted && diag.ok > 0) emBackoff.ok();
  out.upstreamCalls = emRun.calls;
  let failed = emFailed;
  /* 降级：东财没抓到的改用腾讯（优先东财，降级腾讯）。⚠ P4：只对**还没有行**的代码降级 ——
   *   实测付费覆盖 974/975 时，剩 1 只东财被掐后自己重试三轮（batch=50/30/15）再交腾讯，整轮被拖到 **53.9s**，而那 1 只本就有行。
   *   ★ 2026-10-09：`emCold`（东财冷却）时东财一个请求都没发 ⇒ `emFailed` 是空的，必须**在这里**把全量交给腾讯
   *   （否则"放走兜底路"等于没放：实测降温期快照仍 0 只）。 */
  const fallbackList = emCold ? codes.filter(x => !out.stocks[x.code]) : emFailed;
  if ((emFailed.length || emCold) && cfg.fallback !== false && fallbackList.length) {
    failed = fallbackList.filter(x => !out.stocks[x.code]);
    console.log("  [快照] " + (emCold ? "东财冷却中 ⇒ 全部 " : "东财未返回 ") + fallbackList.length + " 只 → 降级腾讯行情…");
    const still = await fetchWithTencentFallback(failed, out, cfg);
    const recovered = failed.length - still.length;
    if (recovered > 0) { out.fallbackCount = recovered; out.source = out.source === "ashareapi" ? "ashareapi+tencent" : "eastmoney+tencent"; }
    console.log("  [快照] 腾讯降级补回 " + recovered + " 只" + (still.length ? "，仍失败 " + still.length + " 只" : ""));
    failed = still;
  }
  /* ★ 2026-11-12：付费改成**最后兜底** —— `/v1/quote` 无 PE/市值/流通市值，当主源会整列变空（见 snapshot_paid.js） */
  if (failed.length && SP.hasKey()) {
    const paidN = await SP.tryFallback(out, failed.map(c => (typeof c === "string" ? { code: c } : c)), cfg);
    if (paidN) failed = failed.filter(c => !out.stocks[typeof c === "string" ? c : c.code]);
  }
  out.count = Object.keys(out.stocks).length;
  /* 定出交易归属日：得票最多的那个日期；一张票都没有就退回 tradingDayOf()（并标出来源） */
  const votes = Object.keys(out._dateVotes);
  let best = null;
  votes.forEach(d => { if (!best || out._dateVotes[d] > out._dateVotes[best]) best = d; });
  if (best) { out.date = best.slice(0, 4) + "-" + best.slice(4, 6) + "-" + best.slice(6, 8); out.dateSrc = "quote"; }
  else {
    const t = tradingDayOf();
    /* ★ 2026-10-09：`tradingDayOf()` 给的是**本地** Date ⇒ 必须按**本地日历**取年月日。
     *   原来写 `t.toISOString().slice(0,10)`（UTC）⇒ 本地 00:00–08:00 差一天：实测本地 10-09 01:52 时
     *   `t` = 本地 10-08 00:00 ⇒ `toISOString()` = 10-07T16:00Z ⇒ `out.date` = **2026-10-07**，
     *   而 `out.date` 正是 picks/徽章读的「快照交易日」（同一函数写在**文件名**里是对的：`stamp()` 走本地日历）。 */
    out.date = t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
    out.dateSrc = "tradingDayOf";
  }
  delete out._dateVotes;
  /* ★ FTShare：东财同口径的全市场资金流，只补 mainFlow 为空的行（见 snapshot_ftflow.js 抬头） */
  const _ft = await SFT.fill(out, out.date, cfg);
  /* ★ 2026-11-27：无论成功/失败/跳过都落盘原因 —— 旧实现只在 filled 时写，11-25 那 104 次失败连原因都没留下 */
  out.ftFlow = { filled: _ft.filled, missing: _ft.missing, rows: _ft.rows, pages: _ft.pages, complete: _ft.complete, error: _ft.error || null, skipped: _ft.skipped || null };
  if (_ft.filled || _ft.error) console.log("[快照] FTShare 资金流补 " + _ft.filled + "/" + _ft.missing + " 只" + (_ft.error ? "（" + _ft.error + "）" : ""));
  /* 资金流口径分布：让"这一列混了两种口径"变成可读的数，而不是靠人抽样发现。
   * 前端（/api/health → snapshot.flowSources）与 AI 层都据此加注。 */
  out.flowSources = flowSourceCounts(out.stocks);
  out.failed = failed;
  out.diag = { ok: diag.ok, fail: failed.length, lastErrors: diag.lastErrors.slice() };
  return out;
}

const AA = require("./auction_archive.js");   /* ★ 2026-11-17 竞价快照单独存档（早/晚两点 → auction_history/，不碰 history/） */
/* ---------- 4. 落盘（零成功保护 + 同日合并补全 + prev 备份） ---------- */
function saveResult(snap, dir, keep, opts) {
  const o = opts || {};
  const outDir = dir || DIR;
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const latestPath = path.join(outDir, "market_latest.json");
  const { failed, ...store } = snap;

  // 保护1：成功数为 0 时，绝不覆盖已有快照
  if (!snap.count || snap.count === 0) {
    const errPath = path.join(outDir, "market_snapshot_error.json");
    fs.writeFileSync(errPath, JSON.stringify({ ts: store.ts, error: "抓取全部失败(0只)，已保留上次有效快照", diag: snap.diag || null }, null, 1));
    if (failed && failed.length) fs.writeFileSync(path.join(outDir, "snapshot_fail.txt"), failed.join("\n"));
    return { path: errPath, saved: false, reason: "zero-success-protected" };
  }
  /* 保护2：本次抓取不完整时用上一份补全（仅同一交易日）。★ 读上一份的**三态与留证**见 `snapshot_prev_read.js` 文件头。 */
  const _r = PrevRead.read(latestPath), prev = _r.prev;
  if (_r.mode === "unreadable") { PrevRead.preserve(latestPath, _r.raw); store.$corruptPrev = _r.mode; console.log("[快照] ⚠ " + PrevRead.why(_r.mode, store.count)); }
  if (prev && prev.stocks) {
    const prevN = Object.keys(prev.stocks).length;
    const sameDay = String(prev.ts || "").slice(0, 10) === String(store.ts || "").slice(0, 10);
    /* ★ --fix 增量补抓（opts.incremental）允许**跨日**合并：它只抓"上次失败/缺失"的那几只，
     *   本次拿到的只是这几只的**当前价**，其余码本来就不在抓取范围内、谈不上"混入过期价"——
     *   不合并的下场是：跨日跑 --fix 时，store.count 只有 1~5 只，却把上一份 ~800 只的快照整个盖掉
     *   （实测 09-23 跑 --fix 把 09-22 的 792 只盖成了 5 只）。合并后沿用旧数据的码仍按原逻辑
     *   标 stale:true，读的人能分辨"这次没重抓"的那批。 */
    if (store.count < prevN && (sameDay || o.incremental === true)) {
      let filled = 0;
      Object.keys(prev.stocks).forEach(c => {
        if (!store.stocks[c]) { store.stocks[c] = Object.assign({}, prev.stocks[c], { stale: true }); filled++; }
      });
      store.count = Object.keys(store.stocks).length;
      store.mergedFromPrev = filled;
    }
    // 备份上一份快照（便于追溯/回滚）
    fs.writeFileSync(path.join(outDir, "market_prev.json"), JSON.stringify(prev));
  }

  /* ★★ 同日**资金流继承**（2026-09-25 补）。
   * 问题：东财 push2 一抖动，整池 mainFlow 就全空 —— 降级腾讯路径**没有资金流**，
   *   新浪逐只补抓又被 FLOW_MAX=150 挡住（池 929 > 150），于是"资金流"整列丢失。
   *   实测 2026-09-24 收盘后重跑快照就丢了 929 只（而 00:55 那份是 929/929 全有）。
   * 规则：**只有同一交易日内**才继承 —— mainFlow 是当日累计量，同一天早先时的读数仍然有效；
   *   跨日的前一天累计值与今天不是一回事，绝不继承。
   * 透明：逐只写 `mainFlowCarriedFrom`（来源交易日）与沿用 `mainFlowSrc`，读的人能分辨。
   * ※ 只补 mainFlow/mainPct/xlFlow 三个资金流字段，价格/量/市值一律用本次抓到的。 */
  if (prev && prev.stocks && store.date) {
    const dayOf = s => (s && (s.date || String(s.ts || "").slice(0, 10))) || null;
    const prevDay = dayOf(prev);
    if (prevDay && prevDay === store.date) {
      let carried = 0;
      Object.keys(store.stocks).forEach(c => {
        const n = store.stocks[c], p = prev.stocks[c];
        if (!n || !p) return;
        if (n.mainFlow == null && p.mainFlow != null) {
          n.mainFlow = p.mainFlow;
          if (n.mainPct == null) n.mainPct = p.mainPct;
          if (n.xlFlow == null) n.xlFlow = p.xlFlow;
          n.mainFlowSrc = p.mainFlowSrc || n.mainFlowSrc;
          n.mainFlowCarriedFrom = prevDay;
          carried++;
        }
      });
      if (carried) store.carriedFlow = carried;
    }
  }

  /* ★ N249：口径分布必须在**合并补全 + 同日继承之后**重算 —— `out.flowSources` 是 `fetchAll` 在两步**之前**按本次
   *   抓到的 `mainFlowSrc` 算的，而两步都会补上它 ⇒ 落盘的分布与行内容自相矛盾（实测真数据根 20260929：929/929 行
   *   `mainFlowCarriedFrom=2026-09-29`（同日继承）、`mainFlowSrc=eastmoney`，文件里却是 none:929 ⇒ 环路报了个假 warn）。 */
  store.flowSources = flowSourceCounts(store.stocks);
  fs.writeFileSync(latestPath, JSON.stringify(store, null, 1));
  if (keep) {
    // 仅当快照足够完整（默认≥500只）才写入历史存档，避免残缺数据污染股性/回测
    const MIN_HIST = 500;
    /* ⚠ 开盘前不写历史存档（只更新 market_latest.json）。
     * 为什么：<09:25 启动服务时抓到的仍是**上一交易日**的收盘截面（tradingDayOf 会把
     * 它归到上一交易日，这本身是对的），但覆盖写会毁掉那份存档里更好的内容——
     * 通常它已做过资金流回填、且带 fsrc 来源标记，被覆盖后就全丢了。
     * 这就是"伪 0916 交易日"的另一半原因：启动快照不受交易时段限制
     * （见下方 setTimeout(doSnapshot("服务启动"))），00:51 启动时按墙钟命名
     * 写出了 20260916.json，而 792 只价格与涨幅和 0915 完全相同。 */
    const _now = new Date();
    const preOpen = (_now.getHours() * 60 + _now.getMinutes()) < 9 * 60 + 25;
    if (store.count >= MIN_HIST && !preOpen) {
      const hdir = path.join(outDir, "history");
      if (!fs.existsSync(hdir)) fs.mkdirSync(hdir, { recursive: true });
      // 每日一份：当天快照覆盖同一文件（YYYYMMDD.json），避免每5分钟产生大量文件。
      // 文件名取"数据所属交易日"而非墙钟日期：09-16 00:51 启动时抓到的仍是 09-15
      // 收盘截面，按墙钟命名会凭空多出一个交易日，虚增连续资金流天数。★ 2026-10-01：非交易日（周末/节假日）的搬移快照必须**自标** nonTrade/partial，否则与日历对不上（N13 真数据判据反复红：当天手工补好、一次重启快照又覆盖回去）—— 下一行走 trading_days 的唯一实现。
      const dayFile = path.join(hdir, stamp(tradingDayOf(new Date())).slice(0, 8) + ".json");
      TD.stampNonTrade(store, dayFile); fs.writeFileSync(dayFile, JSON.stringify(store));
    }
  }
  /* ★ N290：**无条件重写**失败清单（没失败就写成 0 行）—— 旧写法 `if (failed.length)` 只在"有失败"时写 ⇒ 上一轮的清单一直挂着：实测 2026-09-30 15:45 的完整快照（929/929、0 失败）之后文件里仍是 15:04 那轮的 **929 只**，`snapshot_health` ④（无 ts 比较，与 ③ 的 `market_snapshot_error.json` 不同）照报「最近一轮有 929 只未取到」= 一个**并不存在**的失败。契约"最近一轮"由写入方维持；读方 `server.js:945` / `loop_observe` 都把空文件与 ENOENT 读成 0 条。 */ fs.writeFileSync(path.join(outDir, "snapshot_fail.txt"), (failed || []).join("\n"));
  /* ★ 2026-10-09：**成功这一轮要清掉"最近一次全失败"记录** —— N290 只治了 `snapshot_fail.txt`，这个记录
   *   还是"只在失败时写、成功时永不删"。实测（东财被封那几轮）：10:07 那轮**腾讯补回 975 只、完全成功**，
   *   健康面却照样挂 `[warn] 错误样例：上游冷却中…`（那是 **10:01 那轮**的错）。契约同 N290 那句：
   *   **"最近一次"由写入方维持** —— 失败了就写、成功了就删，读方不必再判。 */
  try { fs.unlinkSync(path.join(outDir, "market_snapshot_error.json")); } catch (e2) { /* 本来就没有 ⇒ 正常 */ }
  return { path: latestPath, saved: true, count: store.count, merged: store.mergedFromPrev || 0 };
}

/* ---------- 5. 交易时段判断 —— **唯一判定在 `src/shared/trading_days.js` 的 `sessionOf()`** ----------
 * ★ 2026-10-01 修：这一段原先自己写着"周一~五 + 钟点"（同一规则的第二份实现、认不出节假日）⇒ 国庆长假里
 *   天天返回 true：每 5 分钟打 929 只上游、15:05 照触发收盘链、界面还显示「交易中」。现在连节假日一起判；
 *   判不了（没公告的年份）时退回本窗口的旧口径 —— 绝不因为"没公告"就说休市。 */
function inTradingWindow(now) { return TD.sessionOf(now, DIR).open; }

/* ---------- 5b. 数据所属交易日（历史存档命名用） ----------
 * 开盘前（<09:25）抓到的行情仍是上一交易日的收盘截面，必须归到上一交易日；
 * 若落在周末再往前顺延到最近的工作日。
 * 局限：不识别法定节假日——长假期间启动服务，会把快照归到节前最后一个工作日。
 * 这不产生"假交易日"，只是覆盖该工作日的文件，故不额外处理。 */
function tradingDayOf(now) {
  const d = now || new Date();
  const t = new Date(d.getTime());
  const mins = d.getHours() * 60 + d.getMinutes();
  if (mins < 9 * 60 + 25) {
    do { t.setDate(t.getDate() - 1); } while (t.getDay() === 0 || t.getDay() === 6);
  }
  return t;
}

/* ---------- 6. server.js 挂载：跟随交易时段循环快照 ---------- */
function startServerSnapshot(opts) {
  const cfg = opts || {};
  const intervalMin = cfg.intervalMin || 5;            // 默认每5分钟
  const dir = cfg.dir || DIR;                          // 默认写到 server.js 所在目录（本机 = D:\dsh\market_latest.json）
  const keep = cfg.keep !== false;
  const silent = !!cfg.silent;
  const log = (...a) => { if (!silent) console.log(...a); };

  let running = false;
  let snapshotting = false, lastPostCloseDay = null, lastAuctionDay = null, lastAuctionLateDay = null;   /* ★ N287 收盘后补一次 / ★ ③ 竞价早窗 / ★ 2026-11-17 晚窗（判定都在 snapshot_schedule.js） */
  async function doSnapshot(reason, kind) {
    if (snapshotting) return;
    snapshotting = true;
    try {
      log("[" + new Date().toLocaleTimeString() + "] 行情快照开始(" + reason + ")…");
      const snap = await fetchAll();
      const r = saveResult(snap, dir, keep);
      if (r.saved) {
        log("[" + new Date().toLocaleTimeString() + "] 快照完成 " + snap.count + " 只 → " + r.path + (snap.failed.length ? "，失败 " + snap.failed.length : ""));
        if (kind === "auction" || kind === "auction-late") { try { AA.append(dir, kind, snap); } catch (e) { log("[竞价存档] 异常:", e.message); } }
        if (typeof cfg.onAfterSave === "function") { try { cfg.onAfterSave(r, snap); } catch (e) { log("[快照] onAfterSave 异常:", e.message); } }
      } else {
        log("[" + new Date().toLocaleTimeString() + "] ⚠️ 快照失败(0只，已保留上次有效文件) → " + r.path +
          (snap.diag && snap.diag.lastErrors.length ? " | 错误样例: " + snap.diag.lastErrors.slice(0, 2).join("; ") : ""));
      }
    } catch (e) {
      log("[快照] 异常:", e.message);
    } finally { snapshotting = false; }
  }

  /* 服务启动立即快照一次 —— ★ 2026-10-09 加**交易时段闸门**（原来"不受交易时段限制"）：休市时段抓上游
   *   **没有新数据可拿**（收盘后到次日 09:25 的报价截面与上一收盘完全相同），却真会打一遍 975 只；上游收盘后
   *   本就容易掐/慢，一失败就写 `market_snapshot_error.json` ⇒ 健康面显示「⛔ 最近一次快照抓取失败（0 只）」
   *   —— **一次重启就制造一次假故障上屏**（实测 2026-10-09 01:52 重启：两页健康盒立刻 `error`、975 只全 socket hang up）。
   *   ⚠ 相位仍是 +3s（`test_phase_windows` §11 钉着"快照 +3s < 盘中标记 +20s"）——闸门只决定跑不跑。 */
  setTimeout(() => {
    if (inTradingWindow(new Date())) doSnapshot("服务启动");
    else log("[快照] 休市中（" + TD.sessionOf(new Date(), DIR).why + "）⇒ 启动不抓上游，交易时段内由 tick 抓");
  }, 3000);
  // ★ N287：交易时段外**收盘后还补一次**（15:05–15:59，一天一次）—— 否则 9 个收盘步骤当天一次都不跑：tick 相位跟着启动时刻走，只有启动分钟 ≡0 (mod 5) 才恰好命中 15:05（实测起于 15:04:29 ⇒ 68 次 tick 全落在 :0x:30、8 次链跑全是「成功 3 / 跳过 10」）
  setInterval(() => {
    /* ★ closedDay：长假里"收盘后补一次"也不补 —— 否则每个假日 15:05 都白跑一遍收盘链 */
    const due = sched.dueSnapshot(new Date(), { inWindow: inTradingWindow, lastPostCloseDay: lastPostCloseDay, lastAuctionDay: lastAuctionDay, lastAuctionLateDay: lastAuctionLateDay, closedDay: (d) => ["holiday", "weekend"].indexOf(TD.dayStateOf(d, DIR).state) >= 0 });
    /* ★ ③ 竞价窗口（早 09:15 / 晚 09:23–09:25，各一天一次）：只更新 market_latest.json + 单独存档（saveResult 的 preOpen 不写 history/） */
    if (due) { if (due.kind === "auction") lastAuctionDay = due.day; else if (due.kind === "auction-late") lastAuctionLateDay = due.day; else if (due.day) lastPostCloseDay = due.day;
      doSnapshot(due.kind === "in-session" ? "定时" : (due.kind === "auction" ? "竞价窗口(早)" : (due.kind === "auction-late" ? "竞价窗口(晚)" : "收盘后补一次")), due.kind); }
  }, intervalMin * 60 * 1000);
  log("[snapshot] 已启动：交易时段每 " + intervalMin + " 分钟自动快照，**竞价窗口 09:15–09:25 补一次**（③ 早）+ 晚点 09:23–09:25 再补一次（两点存档 auction_history/）、收盘后（15:05–15:59）补一次 → " + dir);
  return { doSnapshot };
}

module.exports = { loadCodes, fetchAll, saveResult, inTradingWindow, tradingDayOf, startServerSnapshot, market, FIELDS, fetchWithTencentFallback, flowSourceCounts, isConnFail: backoff.isConnFail, upstreamState, _resetUpstreamState, _fetchWithFallback: fetchWithFallback };
