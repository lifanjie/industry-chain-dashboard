#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * bars_fetch.js — 日线缓存生成器（daily_bars.js）
 *
 * 为什么要它：
 *   看板原来靠 /api/kline 实时抓 792 只的日K（服务端 792 个外网请求，1~3 分钟），
 *   而日线一天只变一次。本脚本把日线缓存成静态文件，前端直接读 → 秒开、服务端零请求，
 *   并且为「信号扫描 / 链级指数 / 预警 / 持仓止损」提供本地序列基础。
 *
 * 数据源：腾讯 proxy.finance.qq.com newfqkline（前复权，含成交量/换手率）→ 新浪 KLineData 降级
 *
 * 输出（daily_bars.js，约 400~500 KB）：
 *   BARS_META  = { gen, last, n, vn, codes, src }
 *   DAILY_BARS = { "300058": { c:[...], v:[...], y0: 13.2 }, ... }
 *     c  = 最近 61 个交易日收盘价（升序，最后一个是最新）
 *     v  = 最近 21 个交易日成交量（手，升序）
 *     y0 = 年初首个交易日收盘价（用于 YTD 兜底计算，数据源不可得时为 null）
 *
 * 用法：
 *   node bars_fetch.js                # 全库抓取并写出 daily_bars.js
 *   node bars_fetch.js --limit 50     # 调试
 *   node bars_fetch.js --conc 6       # 并发（默认 5）
 *   node bars_fetch.js --days 260     # 抓取行数（默认 210，覆盖年内交易日）
 *
 * 被 server.js 调用：bars.refresh(dir)（收盘后每天自动生成一次）
 * 保护：本轮 0 只成功 → 不覆盖已有文件；部分成功 → 与已有缓存合并
 * ==========================================================================*/
"use strict";
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));
 const alignToCalendar = require("./bars_align.js").alignToCalendar; // R75
const TZ = require("../shared/tz.js");
const fs = require("fs");
const PrevRead = require("./prev_data_read.js");   /* ★ 读上一份生成数据的唯一实现（受限沙箱，不用 eval） */
const https = require("https");
const vm = require("vm");
const path = require("path");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
/* 字符串参数（--out/--out-long）不能用 gi：gi 会对文件名做 parseInt → NaN → 静默落回默认名，
 *   于是 `--out 临时.js` 实际上写进了 daily_bars.js（曾因此覆盖过 792 只的生产文件）。 */
const gs = (n, d) => { const i = args.indexOf(n); const v = i >= 0 ? args[i + 1] : null; return (v && !String(v).startsWith("--")) ? String(v) : d; };
const LIMIT = gi("--limit", 0);
const CONC = gi("--conc", 5);
const FC = require("../shared/fetch_conc.js");   /* ★ P2：并发度可配（链里传 o.conc / 环境变量 BARS_CONC），默认仍是 5 */
/* ★ 抓取行数与长历史长度（520/400 → 1300/640，源端上限约 641 根）：
 *   中线的"不可判"不是统计结论而是**算术**——面板日 = bars − 最长前瞻 − 60，
 *   640 根 → 560 天 ÷ 20 日 = **28 个非重叠窗口**，20 日档留出段 12 窗口。
 *   这是当前腾讯/新浪数据源的上限（--long-c 1000 实测只取到 640 天，见 roadmap §六十）。
 *   ⚠ NEED 必须 ≥ 641（源端按请求行数返回、硬顶 641），否则 640 根里前 120 根是补的 null。 */
const NEED = gi("--days", 1300);
const KEEP_C = 61;      // 浏览器用：收盘价保留个数
const KEEP_V = 21;      // 浏览器用：成交量保留个数
/* 服务端分析用（picks / backtest）：把**已经抓下来的行留下来**。
 * 曾经无论抓多少都只留 61/21 —— 于是回放面板被硬限制在 21 个交易日，
 * methodology.md 里反复写的"独立样本不足""量能无法回测"其实是**自设**的限制，不是数据限制。
 * 长历史单独成文件：浏览器继续只下 61/21 的 daily_bars.js，长文件不进壳缓存与白名单。 */
/* ⚠ LONG_C 与 LONG_V **必须相等**：c/o/h/l 用 LONG_C、v 用 LONG_V，不等就会出现
 * "c 长 640、v 长 210" 的错位数组，而 extraFactors 用 `v.length === c.length` 判断量能可用性
 * → 全部量能因子会**静默关闭**（不报错，只是悄悄少算）。由 run() 显式挡住。
 * ⚠ 默认值必须与**已经落盘的 640 根长历史一致**：§六十把数据扩到 640 时没同步这里，
 *   收盘链 doBars 自动重跑会拿旧默认 400 把 daily_bars_long.js 从 640 静默截断回 400。 */
const LONG_C = gi("--long-c", 640);
const LONG_V = gi("--long-v", 640);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = v => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;
const Lens = require("./bars_len.js");   /* 源端返回行数的可见化（纯函数、可单测；说明见该文件头） */

/* ---------- 标的 ---------- */
function loadCodes() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
    ; this.__list = [];
    for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name }));
  `, sb);
  const seen = {}, out = [];
  (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; out.push(x); } });
  return out;
}

/* ---------- HTTP ---------- */
function fetchJson(url, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: headers, timeout: 15000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => d += c);
      r.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("JSON 解析失败 len=" + d.length)); } });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}
const TX_H = { "User-Agent": UA, Referer: "https://gu.qq.com/" };
const SINA_H = { "User-Agent": UA, Referer: "https://finance.sina.com.cn/" };

/* 市场前缀（含北证）的唯一实现：`src/shared/market_of.js`（原 6 处拷贝已漂移，2026-10-08 收敛）。
 * 北证实测：920961 用 sz 前缀返回空、bj 前缀返回 640 根。 */
const mktOf = require("../shared/market_of.js").prefixOf;
/* ★ 成交量单位校正（股 → 手）：口径与三路互证见 `src/shared/vol_unit.js`；基准取同日快照。 */
const VolUnit = require("../shared/vol_unit.js");
const AppBar = require("./bars_append.js");   /* ★ P4 只追加当日一根（BARS_APPEND=1；默认关，见该文件抬头） */
function snapVolOf() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(DATA, "market_latest.json"), "utf8"));
    const vol = {}; if (j && j.stocks) Object.keys(j.stocks).forEach(c => { vol[c] = j.stocks[c].vol; });
    return { date: String((j && j.date) || ""), vol: vol };
  } catch (e) { return { date: "", vol: {} }; }
}

/* ★ C6（2026-11-17）：基准快照可能是**盘中**的（ts 早于收盘）⇒ 收盘末根量÷盘中量 既非1也非100
 *   ⇒ vol_unit「判不了」⇒ 688/689 上游给"股"的那几只漏校（实测 20261117 五只，长/短文件都中）。
 *   根因修：对「存疑」的那几只改用**腾讯实时报价的量（手）**做第二基准复判；报价日期≠末根日期不判、
 *   仍判不了的原样保留（不猜）。纯函数 parseQuoteVol / rejudgeOdd 导出供 test_vol_unit 向量。 */
function parseQuoteVol(text) {
  const out = {};
  const re = /v_(\w{2})(\d{6})="([^"]*)"/g;
  let m;
  while ((m = re.exec(String(text || "")))) {
    const f = m[3].split("~");
    const v = parseFloat(f[36]);
    const d8 = String(f[30] || "").slice(0, 8);
    if (isFinite(v)) out[m[2]] = { v: v, d8: /^\d{8}$/.test(d8) ? d8 : "" };
  }
  return out;
}
/** 用报价量复判「存疑」 subset（就地改 result 里同一些 bar 对象）；报价日≠快照日的不进基准。 */
function rejudgeOdd(result, odd, quote, snapDate) {
  const DK = require("../shared/day_key.js");
  const want = DK.compactOf(snapDate);
  const subset = {}, vol = {};
  (odd || []).forEach(x => {
    const q = quote && quote[x.code];
    if (!q || !q.d8 || q.d8 !== want || !result[x.code]) return;
    subset[x.code] = result[x.code];
    vol[x.code] = q.v;
  });
  return VolUnit.fixAll(subset, { date: String(snapDate || ""), vol: vol });
}
async function fetchQuoteVol(codes) {
  const out = {};
  for (let i = 0; i < codes.length; i += 60) {
    const part = codes.slice(i, i + 60);
    try {
      const txt = await new Promise((resolve, reject) => {
        const req = https.get("https://qt.gtimg.cn/q=" + part.map(c => mktOf(c) + c).join(","), { headers: TX_H, timeout: 15000 }, r => {
          if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
          let d = ""; r.setEncoding("latin1");   /* 报价串含 GBK 中文名；数值字段是 ASCII，latin1 保字节不乱码 */
          r.on("data", c => d += c);
          r.on("end", () => resolve(d));
        });
        req.on("error", reject);
        req.on("timeout", () => req.destroy(new Error("超时")));
      });
      Object.assign(out, parseQuoteVol(txt));
    } catch (e) { /* 单批失败不猜：这些只留给下次收盘后重跑 */ }
    if (i + 60 < codes.length) await sleep(200);
  }
  return out;
}

/* 源①：腾讯（前复权，量单位=手） */
async function fetchTX(code) {
  const sym = mktOf(code) + code;
  const j = await fetchJson("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" + sym + ",day,,," + NEED + ",qfq", TX_H);
  const node = j && j.data && j.data[sym];
  const kl = node && (node.qfqday || node.day);
  if (!Array.isArray(kl) || kl.length < 21) return null;
  const rows = kl.map(x => {
    const f = Array.isArray(x) ? x : String(x).split(",");
    /* 腾讯行 = [日期, 开, 收, 高, 低, 量, ...]。此前只取 f[2]/f[5]，
     * 把**开/高/低全部丢掉** —— 短线最要紧的次日开盘成交价、涨跌停能否成交、
     * 真实最大回撤（用最低价而不是收盘）全都算不出来。 */
    return { d: String(f[0]), o: parseFloat(f[1]), c: parseFloat(f[2]),
      h: parseFloat(f[3]), l: parseFloat(f[4]), v: parseFloat(f[5]) };
  }).filter(x => x.d && !isNaN(x.c));
  if (rows.length < 21) return null;
  return { src: "tencent", rows: rows };
}

/* 源②：新浪（不复权，量单位=股 → 换算成手） */
async function fetchSina(code) {
  const sym = mktOf(code) + code;
  const j = await fetchJson("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=" +
    sym + "&scale=240&ma=no&datalen=" + NEED, SINA_H);
  if (!Array.isArray(j) || j.length < 21) return null;
  const rows = j.map(x => ({ d: String(x.day), o: parseFloat(x.open), c: parseFloat(x.close),
    h: parseFloat(x.high), l: parseFloat(x.low), v: parseFloat(x.volume) / 100 }))
    .filter(x => x.d && !isNaN(x.c));
  if (rows.length < 21) return null;
  return { src: "sina", rows: rows };
}

/* ---------- 单只抓取 ---------- */
function fetchOne(code) {
  return require("./academic_feeds.js").stockBars(code, fetchTX, fetchSina, sleep);
}

/* ---------- 打包 ---------- */
/* 只保留"抓下来的尾部 LONG_C / LONG_V 行"；写盘时再按需切短，两种长度同源不divergence。
 * OHLC 与收盘同长（同为 LONG_C），因为短线的成交性检验要覆盖整个可评估区间。 */
function pack(rows) {
  const num = f => rows.map(x => r2(f(x)));
  const vols = rows.map(x => (x.v == null || isNaN(x.v)) ? null : Math.round(x.v));
  const year = new Date().getFullYear() + "-01-01";
  let y0 = null;
  for (const x of rows) { if (x.d >= year) { y0 = r2(x.c); break; } }
  /* ★ 尾部取 LONG_C/LONG_V 行，**不足则前向补齐**（c/o/h/l 补 null、v 补 0）。
   * 为什么必须补齐：新股不足 LONG_C 根时 slice(-LONG_C) 会给出**更短**的数组，
   * 而 picks 用同一个 dayIdx 索引所有股票 → 短数组的尾根会被错当成同一根 bar。
   * 补齐后「数组下标 ↔ 交易日历下标」按位对齐，长历史文件才真正可 join。 */
  const padTo = (a, n, dflt) => {
    const t = a.slice(-n).map(v => v == null ? dflt : v);
    return t.length >= n ? t : new Array(n - t.length).fill(dflt).concat(t);
  };
  return {
    c: padTo(num(x => x.c), LONG_C, null),
    v: padTo(vols, LONG_V, 0),
    o: padTo(num(x => x.o), LONG_C, null),
    h: padTo(num(x => x.h), LONG_C, null),
    l: padTo(num(x => x.l), LONG_C, null),
    y0: y0,
    /* ★ 最后一根 K 线的**真实日期**。曾经 meta.last 用的是"抓取当天"的墙钟日期 ——
     *   收盘后跑没问题，但在盘前/非交易日跑就会把 meta.last 标成还没收盘的那一天，
     *   而 picks 是拿 meta.last 当交易日的 → 选股日期与实际快照错位一整天。 */
    last: rows.length ? String(rows[rows.length - 1].d).slice(0, 10) : null,
    /* ★ 本股自己的尾部日期（用于构建 DATES_LONG 交易日历）。不进文件，只在 run() 里汇总。 */
    _d: rows.map(x => String(x.d).slice(0, 10)).slice(-LONG_C)
  };
}
/* 渲染一个日线缓存文件。两个长度共用同一份 result，避免两份数据分叉。 */
function renderBars(result, codes, nc, nv, o) {
  const lines = codes.map(c => {
    const b = result[c];
    const arr = (a, n, dflt) => a ? a.slice(-n).map(v => v == null ? dflt : v).join(",") : "";
    const cs = arr(b.c, nc, "null");
    const vs = arr(b.v, nv, 0);
    /* OHLC 只进长历史文件：浏览器那份保持 c/v/y0/ld 不变（首屏载荷不因为短线分析而变大） */
    const ohlc = o.withOHLC
      ? ',"o":[' + arr(b.o, nc, "null") + '],"h":[' + arr(b.h, nc, "null") + '],"l":[' + arr(b.l, nc, "null") + "]"
      : "";
    return `"${c}":{"c":[${cs}],"v":[${vs}]${ohlc},"y0":${b.y0 == null ? "null" : b.y0},"ld":${b.last ? '"' + b.last + '"' : "null"}}`;
  });
  const CH = o.constC, MH = o.constM;
  /* ★ 真实交易日历（只进长历史文件）。
   * 为什么必须落盘：daily_bars_long 原本只有末根日期 `ld`，picks 的 ctx.ymdOf 只能**按自然日回推**
   * （不跳周末/假期），实测与真实交易日整体偏移约 40 个交易日 —— 用它去 join 任何外部日频序列
   * 都会读到**未来**的数据（本会话实测因此得到过"20 日 IC 0.36"这种前视结论）。 */
  const calLine = o.dates ? "const DATES_LONG = " + JSON.stringify(o.dates) + ";\n" : "";
  const calMeta = o.dates ? (",align:\"calendar\",calendarN:" + o.dates.length +
    ",calendarFirst:\"" + o.dates[0] + "\",calendarLast:\"" + o.dates[o.dates.length - 1] + "\"") : "";
  const calWin = o.dates ? " window.DATES_LONG = DATES_LONG;" : "";
  const calExp = o.dates ? ", DATES_LONG: DATES_LONG" : "";
  /* ★ 2026-10-06：抬头与 meta 用**同一个**时间戳 —— 原来是两次 `TZ.isoLocal()`，跨分钟时两者会差一分钟，
   *   而 `existingFresh` 现在两处都能读（跨分钟会让"≥15:05"在边界上判成另一个答案）。 */
  const genIso = TZ.isoLocal();
  return "/* " + o.file + " — 日线缓存（由 bars_fetch.js 于 " + genIso + " 生成）\n" +
    " * 数据源：academic " + (o.academic || 0) + " 只 / 腾讯前复权日K " + o.tencent + " 只 / 新浪 " + o.sina + " 只 | 股票数 " + codes.length + "\n" +
    " * c=最近 " + nc + " 个交易日收盘价(升序)  v=最近 " + nv + " 个交易日成交量(手)  y0=年初首个交易日收盘价  ld=该股末根 K 线的日期\n" +
    (o.withOHLC ? " * o/h/l=开/高/低（与 c 同长）—— 短线用的次日开盘成交、涨跌停能否成交、真实最大回撤都靠它们\n" : "") +
    (o.dates ? " * DATES_LONG=最近 " + o.dates.length + " 个**真实交易日**（升序，R75 起为日历对齐：下标 i ↔ DATES_LONG[i]；停牌/缺失日 c/o/h/l=null、v=0）—— 精确日期映射与外部数据 join 的唯一依据\n" : "") +
    " * 不足 " + nc + " 根的股票**前向补 null/0**，保证下标与日历按位对齐\n" +
    " * " + o.purpose + " */\n" +
    calLine +
    "const " + MH + " = {gen:\"" + genIso + "\",last:\"" + o.lastDate + "\",n:" + nc + ",vn:" + nv +
    ",codes:" + codes.length + ",src:{academic:" + (o.academic || 0) + ",tencent:" + o.tencent + ",sina:" + o.sina + "}" + calMeta + "};\n" +
    "const " + CH + " = {\n" + lines.join(",\n") + "\n};\n" +
    "if (typeof window !== \"undefined\") { window." + CH + " = " + CH + "; window." + MH + " = " + MH + ";" + calWin + " }\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { " + CH + ": " + CH + ", " + MH + ": " + MH + calExp + " };\n";
}

/* ---------- 读已有缓存（合并用） ----------
 * ★ 必须按**文件名里的常量名**解析：原来是写死的 `const DAILY_BARS`，
 *   于是读长历史文件永远解析失败 → 抓取失败的那几只在长文件里只剩短文件的 61 根，
 *   与全局 n 错位（这正是长度守卫要挡的情形）。 */
function readExisting(outPath, constName) {
  /* ★ 解析走 `prev_data_read.js` 的受限沙箱 —— 原来这里用 `eval`，与"别处一律 vm"的自身口径冲突。 */
  return PrevRead.readConst(outPath, constName || "DAILY_BARS");
}

/* ---------- 主流程 ---------- */
const OUT_NAME = gs("--out", "daily_bars.js");
const LONG_NAME = gs("--out-long", "daily_bars_long.js");

async function run(opts) {
  const o = opts || {};
  const C = FC.resolve({ conc: o.conc, envName: "BARS_CONC", cli: CONC });   /* ★ P2：链可调并发，默认 5 */
  /* ★ 不相等就停：见 LONG_C/LONG_V 声明处的说明 —— 错位数组会让量能因子静默失效 */
  if (LONG_C !== LONG_V) {
    console.log("[bars] ⚠️ --long-c(" + LONG_C + ") 与 --long-v(" + LONG_V + ") 必须相等，" +
      "否则 c 与 v 长度不一致 → 全部量能因子会被静默关闭。本次不写盘。");
    return { count: 0, saved: false, reason: "long-c/long-v-mismatch" };
  }
  const targets = loadCodes();
  const list = LIMIT ? targets.slice(0, LIMIT) : targets;
  const outPath = path.join(DIR, OUT_NAME);
  console.log("[bars] 标的 " + list.length + " 只 | 每只抓 " + NEED + " 行 | 浏览器保留 " + KEEP_C + " 收盘 + " + KEEP_V +
    " 成交量 | 服务端长历史 " + LONG_C + " + " + LONG_V + " | 并发 " + C);
  const appDay = (process.env.BARS_APPEND === "1" && !o.force) ? await AppBar.prepare({ dir: DIR, codes: list.map(t => t.code), day: require("../shared/tz.js").ymdLocal(), log: console.log, longC: LONG_C, longV: LONG_V }) : null;
  const result = {};
  const srcStat = { academic: 0, tencent: 0, sina: 0 };
  const lenStat = { academic: Lens.stat(), tencent: Lens.stat(), sina: Lens.stat() };   /* 每源返回行数统计（成功返回才计入） */
  const fail = [];
  let idx = 0, ok = 0;
  async function worker() {
    while (idx < list.length) {
      const t = list[idx++];
      if (appDay && appDay.map[t.code]) { result[t.code] = appDay.map[t.code]; ok++; continue; }
      const got = await fetchOne(t.code);
      await sleep(70 + Math.floor(Math.random() * 60));
      if (!got) { fail.push(t.code + " " + t.name); continue; }
      Lens.note(lenStat[got.src], t.code, got.rows.length, NEED);
      result[t.code] = pack(got.rows);
      srcStat[got.src]++;
      ok++;
      if (idx % 100 === 0 || idx === list.length) console.log("  进度 " + idx + "/" + list.length + " 成功 " + ok + " 失败 " + fail.length);
    }
  }
  await Promise.all(Array.from({ length: C }, worker));

  /* 源端返回行数：提示先打、真告警后打（`--days ≤ 641` 却少给才是异常 —— 见 bars_len.js）；摘要交回调用方 */
  const barsLen = Lens.print(lenStat, NEED, { academic: 640, tencent: Lens.TX_CAP });
  if (!Object.keys(result).length) {
    console.log("[bars] ⚠️ 无数据，未覆盖 " + OUT_NAME + "（保护已有文件）");
    return { count: 0, saved: false, reason: "zero-success-protected" };
  }
  /* 合并已有缓存：**优先读长历史文件**（长度与本次一致），短文件只作兜底。
   * 原来只读短文件（61 根）→ 失败股票在长文件里会留下 61 根错位数组。 */
  const prevLong = o.skipLong ? {} : readExisting(path.join(DIR, LONG_NAME), "DAILY_BARS_LONG");
  const prev = readExisting(outPath, "DAILY_BARS");
  let kept = 0;
  Object.keys(prevLong).forEach(c => { if (!result[c]) { result[c] = prevLong[c]; kept++; } });
  Object.keys(prev).forEach(c => { if (!result[c]) { result[c] = prev[c]; kept++; } });
  /* ★ 2026-12-12：合并旧缓存只留**可追溯的** —— 既不在池、又没末根日期（ld）的死条目直接丢（实测 2874 只里 193 只属此类，
   *   带 ld 占比掉到 2681/2874=93.3% < 判据 95%）；在池的、或带 ld 的一律保留。 */
  const poolSet = new Set(list.map(t => t.code));
  Object.keys(result).forEach(c => { if (result[c] && !poolSet.has(c) && !result[c].ld) { delete result[c]; kept--; } });
  /* ★ 长度守卫：改了 --long-c 之后，抓取失败的那几只会被**旧长度**的缓存补上，
   *   于是 c/v 长度与全局 n 不一致 —— picks 用同一个 dayIdx 索引所有股票，
   *   短数组的尾根会被错当成同一根 bar（静默算错日期，不报错）。
   *   宁可当天少几只并如实记进 bars_fail.txt，也不能让"下标 ↔ 日期"悄悄失真。 */
  const badLen = [];
  Object.keys(result).forEach(c => {
    const b = result[c];
    const okC = b && Array.isArray(b.c) && b.c.length === LONG_C;
    const okV = b && Array.isArray(b.v) && (b.v.length === 0 || b.v.length === LONG_V);
    if (!okC || !okV) { badLen.push(c); delete result[c]; }
  });
  if (badLen.length) {
    console.log("[bars] ⚠️ 长度不符（旧缓存长度 ≠ LONG_C=" + LONG_C + "）已剔除 " + badLen.length + " 只 —— " +
      "重跑一次通常会补齐： " + badLen.slice(0, 8).join(",") + (badLen.length > 8 ? " …" : ""));
    badLen.forEach(c => fail.push(c + " 长度不符(旧缓存)"));
  }
  /* ★ 成交量单位校正：**必须在合并旧缓存之后**跑（按需只跑几只时，未抓到的那些仍带旧单位）。 */
  const snap = snapVolOf();
  const vu = VolUnit.fixAll(result, snap);
  console.log("[bars] 量单位校正（基准=同日快照 " + (snap.date || "?") + "）：股→手 " + vu.fixed.length + " 只（" +
    vu.fixed.slice(0, 8).join(",") + (vu.fixed.length > 8 ? " …" : "") + "）· 已是手 " + vu.same + " · **存疑 " +
    vu.odd.length + "**（原样保留、不猜）· 判不了 " + vu.skipped + "（缺快照量/日期不等/停牌）");
  if (vu.odd.length) {
    console.log("[bars] ⚠️ 单位存疑留证：" + vu.odd.slice(0, 12).map(x => x.code + "（" + x.why + "）").join(" / "));
    /* ★ C6：盘中基准判不了的，用同日腾讯报价量（手）复判一次（根因修，见 parseQuoteVol 抬头） */
    const vu2 = rejudgeOdd(result, vu.odd, await fetchQuoteVol(vu.odd.map(x => x.code)), snap.date);
    console.log("[bars] ★ C6 报价基准复判（存疑 " + vu.odd.length + " 只）：股→手 " + vu2.fixed.length +
      " · 已是手 " + vu2.same + " · 仍判不了 " + (vu2.skipped + vu2.odd.length) +
      (vu2.fixed.length ? " ｜ 修正：" + vu2.fixed.join(",") : ""));
  }
  const codes = Object.keys(result).sort();
  /* ★ 源端异常可见化（2026-09-25）：长历史里被 padTo **补成 null** 的股票有多少只。
   *   为什么要这一条：长度守卫只校验 `c.length === LONG_C`，而 padTo 恰好会把不足的行**补满**，
   *   所以"某只成熟股源端突然只回几十根"会**静默**通过守卫、以 640 根（前 600 个 null）落盘。
   *   新股不足 LONG_C 根是正常的；成熟股出现在这条提示里，就是源端截断/异常，要去看 meta.tencent/sina。
   *   `--days ≥ 3000` 时腾讯会静默返回 0 根（实测），此时 fetchTX 的 `<21` 守卫会让它降级到新浪 ——
   *   代价是**复权口径从"前复权"变成"不复权"**，这条警告同时也是该口径降级的可见化。 */
  const padded = codes.filter(c => (result[c].c || []).filter(x => x != null).length < LONG_C);
  if (padded.length) {
    console.log("[bars] ⚠️ " + padded.length + "/" + codes.length + " 只不足 " + LONG_C +
      " 根长历史（已前向补 null；新股正常，成熟股出现即源端异常）： " +
      padded.slice(0, 8).join(",") + (padded.length > 8 ? " …" : ""));
  }
  if (!codes.length) {
    console.log("[bars] ⚠️ 长度守卫后无可用数据，未覆盖 " + OUT_NAME + "（保护已有文件）");
    return { count: 0, saved: false, reason: "all-length-mismatch" };
  }
  /* ★ 交易日历：各股尾部日期取并集，只保留**覆盖 ≥50% 标的**的日期（滤掉个别股票的脏日期），
   *   再截最后 LONG_C 个 —— 与补齐后的 c 数组按位对齐。
   *   长度不够就**不发** DATES_LONG（宁可让 picks 走自然日回退并显性降级，也不发一份错的日历）。 */
  const dCount = {};
  codes.forEach(c => { (result[c]._d || []).forEach(d => { dCount[d] = (dCount[d] || 0) + 1; }); });
  const dAll = Object.keys(dCount)
    .filter(d => dCount[d] >= Math.max(1, Math.floor(codes.length * 0.5))).sort();
  let DATES_LONG = dAll.slice(-LONG_C);
  if (DATES_LONG.length !== LONG_C) {
    console.log("[bars] ⚠️ 交易日历只有 " + DATES_LONG.length + " 天（需 " + LONG_C + "）→ 本次**不写 DATES_LONG**，" +
      "picks 会回退到自然日近似并显性降级。");
    DATES_LONG = null;
  }
  if (DATES_LONG) { const __ar = alignToCalendar(result, codes, DATES_LONG); console.log("[bars] 日历对齐重排：对齐 " + __ar.aligned + " 只" + (__ar.unaligned ? "，旧缓存合并条目(无日期序列)保持原样 " + __ar.unaligned + " 只" : "") + "（下标 ↔ DATES_LONG）"); }
  /* meta.last = 全部标的里**最晚那根 K 线的日期**（不是抓取当天的日期） */
  let lastDate = null;
  codes.forEach(c => { const d = result[c].last; if (d && (!lastDate || d > lastDate)) lastDate = d; });
  /* ★ 2026-10-09：兜底取**本地日**。`lastDate` 是 picks / 徽章读的 `BARS_META.last`（"日线末根是哪一天"），
   *   原来写 `toISOString().slice(0,10)`（UTC）⇒ 本地 00:00–08:00 会标成**再前一天** ⇒ 选股日期与快照错位一整天。
   *   触发面很窄（一只票都没抓到"末根日期"时才走到这里），但代价是整条选股链的日期基准。 */
  if (!lastDate) lastDate = require("../shared/tz.js").ymdLocal();
  if (srcStat.academic && snap.date && (!DATES_LONG || DATES_LONG.at(-1) < snap.date)) {
    return { saved: false, error: "academic 多数标的的日线末日落后于行情快照 " + snap.date + "，保留既有文件" };
  }
  const common = { lastDate: lastDate, academic: srcStat.academic, tencent: srcStat.tencent, sina: srcStat.sina };
  /* ① 浏览器用短历史（体积不变：仍 61/21） */
  fs.writeFileSync(outPath, renderBars(result, codes, KEEP_C, KEEP_V, Object.assign({}, common, {
    file: OUT_NAME, constC: "DAILY_BARS", constM: "BARS_META",
    purpose: "用途：看板本地算 5日/20日涨幅、RSI、MA5/MA20、趋势、迷你图、YTD；信号扫描与链级指数的序列基础"
  })));
  /* ② 服务端分析用长历史（**不进** sw.js 壳缓存，也**不进** server.js 的 STATIC_ALLOW —— 它不该被浏览器拉到） */
  let longPath = null;
  if (!o.skipLong && OUT_NAME === "daily_bars.js") {
    longPath = path.join(DIR, LONG_NAME);
    fs.writeFileSync(longPath, renderBars(result, codes, LONG_C, LONG_V, Object.assign({}, common, {
      file: LONG_NAME, constC: "DAILY_BARS_LONG", constM: "BARS_META_LONG", withOHLC: true, dates: DATES_LONG,
      purpose: "用途：**服务端专用**（picks/backtest 的长历史回放 + 短线成交性检验）。故意不叫 DAILY_BARS，避免与浏览器版混淆；也不在 STATIC_ALLOW 里"
    })));
  }
  if (fail.length) fs.writeFileSync(path.join(DATA, "bars_fail.txt"), fail.join("\n"));
  console.log("\n[bars] 完成：成功 " + ok + " 只（academic " + srcStat.academic + " / 腾讯 " + srcStat.tencent + " / 新浪 " + srcStat.sina + "）/ 失败 " + fail.length +
    (kept ? "，合并保留旧缓存 " + kept + " 只" : ""));
  console.log("[bars] → " + outPath + "（" + codes.length + " 只，约 " + Math.round(fs.statSync(outPath).size / 1024) + " KB）");
  if (longPath) console.log("[bars] → " + longPath + "（长历史 " + LONG_C + " 收盘 + " + LONG_V + " 量，约 " +
    Math.round(fs.statSync(longPath).size / 1024) + " KB，服务端专用）");
  return { count: codes.length, saved: true, path: outPath, longPath: longPath, src: srcStat, barsLen: barsLen };
}

/* ---------- 收盘后自动刷新（供 server.js 调用） ---------- */
let doneDay = null;
/* 当天文件是否已是最新（避免服务重启后重复抓 5 分钟）
 *
 * ⚠ 只比对日期是不够的：实测踩过大坑 —— 13:46（午休）生成的文件日期也是"今天"，
 *   于是收盘后 15:05 的守护判定"当天文件已是最新"直接跳过，**整晚都用午休价当收盘价**：
 *   792 只里只有 53 只（6.7%）与收盘一致，偏差中位 0.39%、最大 4.39%，
 *   而 5/20/60 日涨幅、RSI、MA5/MA20、趋势列、链级指数、放量判定全都建立在这根错 bar 上。
 * 所以：收盘后（≥15:05）还要求 gen 时间也 ≥15:05（北京时间）才算"已是最新"。 */
function existingFresh(outName, d) {
  try {
    /* ★ 2026-10-06：**`gen` 不保证在前 400 字节里** —— 长历史的 `BARS_META_LONG` 排在 `DATES_LONG` 之后（实测在 8822），
     *   旧正则只读前 400B ⇒ 它**永远**判"不新鲜" ⇒ 每次收盘后重启都重抓 975 只 × 1300 行。再认一次抬头那行。`d` 可注入（测试用）。 */
    const head = fs.readFileSync(path.join(d || DIR, outName || "daily_bars.js"), "utf8").slice(0, 400);
    const m = head.match(/gen:"(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/) || head.match(/于 (\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    if (!m) return false;
    const now = new Date();
    const today = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    if (m[1] !== today) return false;
    const genMin = parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
    const nowMin = now.getHours() * 60 + now.getMinutes();
    /* 收盘前生成的文件一律视为过期（它拿到的是盘中价，不是收盘价） */
    if (nowMin >= 15 * 60 + 5 && genMin < 15 * 60 + 5) return false;
    return true;
  } catch (e) { return false; }
}
async function refresh(dir, opts) {
  const o = opts || {};
  const now = new Date();
  const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  const afterClose = (now.getHours() * 60 + now.getMinutes()) >= 15 * 60 + 5;
  if (!o.force) {
    if (!afterClose) return { skipped: true, reason: "未到收盘时间" };
    if (doneDay === day) return { skipped: true, reason: "当天已生成" };
    /* 两个文件都要新才算新：升级后首次运行时长历史文件不存在 → 必须真的抓一次 */
    if (existingFresh(OUT_NAME) && existingFresh(LONG_NAME)) { doneDay = day; return { skipped: true, reason: "当天文件已是最新" }; }
  }
  try {
    const r = await run(o);
    if (r.saved) doneDay = day;
    return r;
  } catch (e) { return { saved: false, error: e.message }; }
}

module.exports = { run, refresh, loadCodes, pack, renderBars, existingFresh, parseQuoteVol, rejudgeOdd, alignToCalendar, LONG_NAME, KEEP_C, KEEP_V, LONG_C, LONG_V,
  /* ★ 2026-11-06：单只抓取也导出给 `src/server/chain_fill.js`（补链要判「新股历史够不够 21 根」）。
   *   同一条取数、同一条 ≥21 根判据 —— 补链不许再抄一份，否则「能不能进池」与「bars 抓不抓得到」会分叉。 */
  fetchOne };

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--conc", "--days", "--limit", "--long-c", "--long-v", "--out", "--out-long", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/bars_fetch.js [--days N] [--conc N] [--limit N] [--out F] [--out-long F] [--long-c N] [--long-v N]"); if (_g.exit !== null) process.exit(_g.exit);
  run().catch(e => { console.error("[bars] 异常:", e); process.exit(1); });
}
