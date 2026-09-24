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

const DIR = __dirname;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");
const pad = n => String(n).padStart(2, "0");
const stamp = d => d.getFullYear() + "" + pad(d.getMonth() + 1) + "" + pad(d.getDate()) + "_" + pad(d.getHours()) + "" + pad(d.getMinutes());
const nowIso = () => new Date().toISOString();

/* 与看板一致字段：f2价格 f3涨跌幅 f4涨跌额 f5量 f6额 f7振幅 f8换手 f9市盈率(动)
 * f12代码 f14名称 f15高 f16低 f17开 f18昨收 f20总市值 f21流通市值
 * f62主力净流入 f66超大单净额 f184主力净占比 */
const FIELDS = "f2,f3,f4,f5,f6,f7,f8,f9,f12,f14,f15,f16,f17,f18,f20,f21,f62,f66,f184";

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

const market = code => (code.startsWith("6") ? "1" : "0") + "." + code; // 沪1/深0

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
    req.on("error", e => reject(new Error("网络:" + e.message)));
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}

/* 单批抓取：域名轮询 + 重试；返回 rows 或 null */
async function fetchBatch(secidList, host) {
  const url = "https://" + host + "/api/qt/ulist.np/get?fltt=2&secids=" +
    encodeURIComponent(secidList.join(",")) + "&fields=" + FIELDS + "&np=1";
  try {
    const j = await fetchGet(url);
    if (j && j.data && Array.isArray(j.data.diff) && j.data.diff.length) return j.data.diff;
    if (j && j.data && Array.isArray(j.data.diff)) return []; // 接口正常但无数据
    noteErr(host + " 返回结构异常");
    return null;
  } catch (e) {
    noteErr(host + " " + e.message);
    return null;
  }
}

/* 带降级的分批抓取：50 → 30 → 15 只；每轮只重试上一轮失败的代码（不重复抓取）
 * slow=true 时用更小批量+更长间隔（限流环境/增量补抓时使用） */
async function fetchWithFallback(codes, out, failed, slow) {
  const SIZES = slow ? [10, 5] : [50, 30, 15];
  const GAP = slow ? 1200 : 280;
  let pending = codes.slice();
  for (let si = 0; si < SIZES.length; si++) {
    if (!pending.length) break;
    const size = SIZES[si];
    const nextPending = [];
    for (let i = 0; i < pending.length; i += size) {
      const batch = pending.slice(i, i + size);
      let rows = null;
      for (let attempt = 0; attempt < 3 && !rows; attempt++) {
        rows = await fetchBatch(batch.map(x => market(x.code)), nextHost());
        if (!rows) await sleep(300 + attempt * 400); // 退避
      }
      if (rows) {
        rows.forEach(r => {
          const c = String(r.f12);
          const meta = batch.find(x => x.code === c);
          if (!meta) return;
          const _p = num(F(r.f2));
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
            mainFlow: num(F(r.f62)), xlFlow: num(F(r.f66)), mainPct: num(F(r.f184)),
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
            mainFlowSrc: "eastmoney"
          };
          diag.ok++;
        });
        // 本批未返回的代码进入下一轮降级重试
        batch.forEach(x => { if (!out.stocks[x.code]) nextPending.push(x); });
      } else {
        nextPending.push(...batch);
      }
      console.log("  [快照] batch=" + size + " 本批" + batch.length + " 累计成功 " + Object.keys(out.stocks).length + " 待重试 " + nextPending.length);
      await sleep(GAP); // 限速：降低东财限流概率
    }
    pending = nextPending;
  }
  // 三轮后仍失败
  failed.push(...pending.map(x => x.code));
}

/* ---------- 3. 全库快照 ---------- */
const F = v => (v === "-" || v == null) ? null : v;
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };

/* ---------- 3b. 降级源：腾讯行情（东财三轮仍失败的标的） ----------
 * 字段映射来自腾讯 qt.gtimg 报价串（与 server.js 的 /api/ulist 降级保持一致）：
 *   f[3]现价 f[4]昨收 f[5]今开 f[31]涨跌额 f[32]涨跌幅% f[33]最高 f[34]最低
 *   f[36]成交量(手) f[37]成交额(万元) f[38]换手率% f[39]市盈率 f[44]流通市值(亿) f[45]总市值(亿)
 * 资金流（主力/超大单）腾讯串里没有 → 可选走新浪（数量少时才补，避免拖慢整轮） */
const TX_HEADERS = { "User-Agent": UA, "Referer": "https://gu.qq.com/" };
const SINA_HEADERS = { "User-Agent": UA, "Referer": "https://finance.sina.com.cn/" };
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

/* 市场前缀：北证（920xxx/8xxxxx/4xxxxx）必须用 bj；原先一律 sz ⇒ 北证资金流静默取不到。
 * 实测 新浪 MoneyFlow bj920961 正常返回（sz 前缀为空）。 */
const mktOf = c => String(c).startsWith("6") ? "sh" : /^([48]\d{5}|920)/.test(String(c)) ? "bj" : "sz";

async function fillFlowFromSina(code, row) {
  if (!row) return;
  try {
    const txt = await fetchText("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_zjlrqs?daima=" +
      mktOf(code) + code + "&num=1", SINA_HEADERS, 8000);
    const a = JSON.parse(txt);
    if (Array.isArray(a) && a[0]) {
      row.mainFlow = num(a[0].netamount);
      row.mainPct = a[0].ratioamount != null ? num(a[0].ratioamount) * 100 : null;
      row.xlFlow = num(a[0].r0_net);
      /* 只有真的拿到 mainFlow 才算"新浪口径"；拿不到就保持 null（= 无资金流，不是"东财"） */
      if (row.mainFlow != null) row.mainFlowSrc = "sina";
    }
  } catch (e) { /* 单只失败忽略 */ }
}

/* 返回仍未成功的代码数组 */
async function fetchWithTencentFallback(codes, out, cfg) {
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
 * 独立成函数是为了可测：见 test_ai.js §8b。 */
function flowSourceCounts(stocks) {
  const c = { eastmoney: 0, sina: 0, none: 0 };
  Object.keys(stocks || {}).forEach(k => {
    const s = stocks[k] && stocks[k].mainFlowSrc;
    if (s === "eastmoney") c.eastmoney++;
    else if (s === "sina") c.sina++;
    else c.none++;
  });
  return c;
}

async function fetchAll(opts) {
  const cfg = opts || {};
  let codes = loadCodes();
  if (cfg.codes && cfg.codes.length) codes = codes.filter(x => cfg.codes.indexOf(x.code) >= 0);
  if (cfg.limit) codes = codes.slice(0, cfg.limit);
  const out = { ts: nowIso(), count: 0, source: "eastmoney", stocks: {} };
  diag.ok = 0; diag.lastErrors = [];
  const emFailed = [];
  await fetchWithFallback(codes, out, emFailed, !!cfg.slow);
  let failed = emFailed;
  /* 降级：东财没抓到的改用腾讯行情（用户策略：优先东财，降级腾讯） */
  if (emFailed.length && cfg.fallback !== false) {
    const fbCodes = codes.filter(x => emFailed.indexOf(x.code) >= 0);
    console.log("  [快照] 东财未返回 " + fbCodes.length + " 只 → 降级腾讯行情…");
    const still = await fetchWithTencentFallback(fbCodes, out, cfg);
    const recovered = fbCodes.length - still.length;
    if (recovered > 0) { out.source = "eastmoney+tencent"; out.fallbackCount = recovered; }
    console.log("  [快照] 腾讯降级补回 " + recovered + " 只" + (still.length ? "，仍失败 " + still.length + " 只" : ""));
    failed = still;
  }
  out.count = Object.keys(out.stocks).length;
  /* 资金流口径分布：让"这一列混了两种口径"变成可读的数，而不是靠人抽样发现。
   * 前端（/api/health → snapshot.flowSources）与 AI 层都据此加注。 */
  out.flowSources = flowSourceCounts(out.stocks);
  out.failed = failed;
  out.diag = { ok: diag.ok, fail: failed.length, lastErrors: diag.lastErrors.slice() };
  return out;
}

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

  // 保护2：本次抓取不完整时，用上一个快照补全缺失标的（仅同一交易日内合并，避免混入过期价格）
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(latestPath, "utf8")); } catch (e) { prev = null; }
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
      // 收盘截面，按墙钟命名会凭空多出一个交易日，虚增连续资金流天数。
      const dayFile = path.join(hdir, stamp(tradingDayOf(new Date())).slice(0, 8) + ".json");
      fs.writeFileSync(dayFile, JSON.stringify(store));
    }
  }
  if (failed && failed.length) fs.writeFileSync(path.join(outDir, "snapshot_fail.txt"), failed.join("\n"));
  return { path: latestPath, saved: true, count: store.count, merged: store.mergedFromPrev || 0 };
}

/* ---------- 5. 交易时段判断（周一~五，9:25 开盘前至 15:05 收盘存档） ---------- */
function inTradingWindow(now) {
  const d = now || new Date();
  if (d.getDay() === 0 || d.getDay() === 6) return false;
  const m = d.getHours() * 60 + d.getMinutes();
  return m >= 9 * 60 + 25 && m <= 15 * 60 + 5;
}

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
  let snapshotting = false;
  async function doSnapshot(reason) {
    if (snapshotting) return;
    snapshotting = true;
    try {
      log("[" + new Date().toLocaleTimeString() + "] 行情快照开始(" + reason + ")…");
      const snap = await fetchAll();
      const r = saveResult(snap, dir, keep);
      if (r.saved) {
        log("[" + new Date().toLocaleTimeString() + "] 快照完成 " + snap.count + " 只 → " + r.path + (snap.failed.length ? "，失败 " + snap.failed.length : ""));
        if (typeof cfg.onAfterSave === "function") { try { cfg.onAfterSave(r, snap); } catch (e) { log("[快照] onAfterSave 异常:", e.message); } }
      } else {
        log("[" + new Date().toLocaleTimeString() + "] ⚠️ 快照失败(0只，已保留上次有效文件) → " + r.path +
          (snap.diag && snap.diag.lastErrors.length ? " | 错误样例: " + snap.diag.lastErrors.slice(0, 2).join("; ") : ""));
      }
    } catch (e) {
      log("[快照] 异常:", e.message);
    } finally { snapshotting = false; }
  }

  // 服务启动立即快照一次（不受交易时段限制：便于验证 + 非交易时段也留当日底稿）
  setTimeout(() => doSnapshot("服务启动"), 3000);
  // 之后仅在交易时段按周期快照
  setInterval(() => {
    const now = new Date();
    if (inTradingWindow(now)) doSnapshot("定时");
  }, intervalMin * 60 * 1000);
  log("[snapshot] 已启动：交易时段每 " + intervalMin + " 分钟自动快照 → " + dir);
  return { doSnapshot };
}

module.exports = { loadCodes, fetchAll, saveResult, inTradingWindow, tradingDayOf, startServerSnapshot, market, FIELDS, fetchWithTencentFallback, flowSourceCounts };
