#!/usr/bin/env node
/* =============================================================================
 * pool_scan.js — **股票池候选扫描**（只读；研究用途，非投资建议）
 *
 * 干什么：按既有补池口径（见 `docs/roadmap.md` §五百九十四 / N383）给出**池外候选**：
 *   池外 · 非 ST/非退 · 流通市值 ≥ 30 亿 · 20 日涨幅 ≥ 阈值 · **能挂到现有链的具体环节**。
 *   前四项本工具机器判定；**第四项（挂哪条链/哪个环节）只给"猜不出来就说猜不出来"**，
 *   由人裁 —— 工具不替人编环节。
 *
 * 为什么需要它：N383 那次是手工跑的一遍，没有留下工具 ⇒ 同样的问题（"某只没进池"）再来一次
 *   就得从零开始。这一次把它落成可复跑的检查。
 *
 * 取数（与仓库既有源一致，不另立一份）：
 *   · 全市场清单：东财 `push2/api/qt/clist/get`（`fetch_sectors.js` 用的同一族；**带重试+退避**，
 *     实测直连第 2 页就被掐 ⇒ 必须退避）。
 *   · 20 日涨幅：东财 clist **没有**该字段 ⇒ 用腾讯 `fqkline/get`（前复权日线，与 `daily_bars` 同源口径）
 *     逐只算"今收 / 20 交易日前收 − 1"。
 *   · 当前简称/价格/市值：腾讯 `qt.gtimg.cn`（GBK；与 `snapshot_core`/`name_audit` 同源）。
 *
 * ⚠ 只读：不写任何文件、不改 `data/presets.js`、不跑生成器。
 * ⚠ 完整性纪律（照抄 `name_audit.js` 那条）：**答不全就明说答不全**，退非 0，不把"没答"混进"没这只"。
 *
 * 用法：node tools/pool_scan.js [--min-gain=35] [--min-mv=30] [--top=60] [--json] [--pool-check]
 * ==========================================================================*/
"use strict";
const path = require("path");
const fs = require("fs");
const https = require("https");
const vm = require("vm");

const DIR = path.resolve(__dirname, "..");
const { DATA } = require(path.join(DIR, "data_root.js"));
/* ⚠ 这一条**必须写成字面量**（与 `name_audit.js` 同一写法）：N293 的探测器按字面量
 *   `require("…/cli_flags.js")` 判"有没有闸门"，写 `require(path.join(DIR, …))` 会被判成**无闸门**
 *   —— 本轮实测踩过（`tools/pool_scan.js` 被点名为"未登记且无闸门的入口"，而它其实有闸门）。 */
const CF = require("../src/shared/cli_flags.js");
const BO = require(path.join(DIR, "src", "shared", "upstream_backoff.js"));

const args = process.argv.slice(2);
const USAGE = "用法：node tools/pool_scan.js [--min-gain=35] [--min-mv=30] [--max-mv=0] [--top=60] [--json] [--pool-check]\n" +
  "  [--use-cache] [--save-cache] [--no-gain]\n" +
  "  --min-gain  20 日涨幅门槛（默认 35，%）；--min-mv 流通市值门槛（默认 30，亿）\n" +
  "  --max-mv    流通市值上限（默认 0=不限，亿）；--no-gain 跳过 20 日涨幅逐只取数（只按市值过滤，用于补中小盘池）\n" +
  "  --top       只打印前 N 只（默认 60）；--pool-check 只对拍池内/池外，不全市场扫\n" +
  "  --use-cache/--save-cache  复用/写当日报价缓存（$TEMP/pool_scan_quotes.json，**不写仓库**）\n" +
  "  ⚠ 只读：不写文件、不改 presets.js、不跑生成器。";
const g = CF.apply(args, ["--min-gain", "--min-mv", "--max-mv", "--top", "--json", "--pool-check",
  "--use-cache", "--save-cache", "--no-gain"], USAGE);
if (g.exit !== null) process.exit(g.exit);
const num = (k, d) => { const a = args.find(x => x.indexOf("--" + k + "=") === 0); return a ? Number(a.slice(k.length + 3)) : d; };
const MIN_GAIN = num("min-gain", 35), MIN_MV = num("min-mv", 30), MAX_MV = num("max-mv", 0), TOP = num("top", 60);
const AS_JSON = args.includes("--json"), POOL_CHECK = args.includes("--pool-check"), NO_GAIN = args.includes("--no-gain");
/* 报价缓存（`$env:TEMP/pool_scan_quotes.json`）：报价是**当日快照**，同一交易日内可复用。
 * 默认仍每次真取；`--use-cache` 才读缓存、`--save-cache` 才写（**都不写仓库**）—— 目的是让"改进汇总口径"
 * 这种只想重算的迭代不必再花 5 分钟打 280 批请求。**过期判据**：缓存的 asOf 日期 ≠ 今天就不用。 */
const CACHE_FILE = path.join(process.env.TEMP || "/tmp", "pool_scan_quotes.json");
const USE_CACHE = args.includes("--use-cache"), SAVE_CACHE = args.includes("--save-cache");
const todayStr = () => new Date().toISOString().slice(0, 10);

/* ---------- 池子（与 name_audit / picks_load 同一手法：vm 里跑 presets.js） ---------- */
function loadPool() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + "; this.__R = { PRESETS };", sb);
  const byCode = new Map();
  Object.keys(sb.__R.PRESETS).forEach(k => (sb.__R.PRESETS[k].stocks || []).forEach(s => {
    if (!byCode.has(s.code)) byCode.set(s.code, []);
    byCode.get(s.code).push({ preset: k, seg: s.seg, name: s.name, def: !!s.def });
  }));
  return byCode;
}

/* ---------- 取数层 ---------- */
function getBuf(url, headers, timeoutMs) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: Object.assign({ "User-Agent": "Mozilla/5.0" }, headers || {}) }, r => {
      if (r.statusCode !== 200) { r.resume(); return rej(new Error("HTTP " + r.statusCode)); }
      const parts = []; r.on("data", d => parts.push(d));
      r.on("end", () => res(Buffer.concat(parts)));
    });
    req.on("error", rej);
    req.setTimeout(timeoutMs || 15000, () => req.destroy(new Error("超时")));
  });
}
const decodeGbk = b => { try { return new TextDecoder("gbk").decode(b); } catch (e) { return b.toString("latin1"); } };
const TX_H = { Referer: "https://gu.qq.com/" };
/* 交易所前缀：`920`=北交所必须排最前（name_audit 踩过两次，这里照抄同一口径） */
const sym = code => (/^920/.test(code) ? "bj" : (/^(6|9)/.test(code) ? "sh" : (/^[48]/.test(code) ? "bj" : "sz"))) + code;

/** 带退避的重试：连接被掐（socket hang up / ECONNRESET）要**退避**，不是立刻重来。
 *  ⚠ 退避用仓库既有的 `upstream_backoff.createBackoff`（唯一实现）—— 它的接口是
 *    `fail()/ok()/cooling()/remainingMs()`，**没有 `next()`**（本轮第一版写成 `bk.next(msg)` ⇒ 一调就抛）。 */
async function tryGet(url, headers, tries, label) {
  const bk = BO.createBackoff({ baseMs: 400, maxMs: 8000 });
  let last = null;
  for (let t = 0; t < (tries || 4); t++) {
    try { const r = await getBuf(url, headers); bk.ok(); return r; }
    catch (e) {
      last = e;
      const until = bk.fail();
      if (t + 1 < (tries || 4)) await new Promise(r => setTimeout(r, Math.min(8000, Math.max(0, until - Date.now()))));
    }
  }
  throw last || new Error("取数失败" + (label ? "（" + label + "）" : ""));
}

/* 全市场清单：**穷举代码段 + 腾讯报价批量**。
 * 为什么不走东财 `push2/api/qt/clist/get`（那本是首选）：**本机直连被掐**（`socket hang up`，
 *   与 `name_audit.js` 里记的"东财本机实测直连被掐、不作主源"一致）；镜像 `82.push2` / `push2his`
 *   同样被掐。腾讯那个 `stock.gtimg.cn/data/index.php` 老清单接口也已废弃（`total:1, data:''`）。
 * ⇒ 用**本机可达**的报价接口批量探：非股票代码天然空响应，被过滤掉。
 *   ⚠ 代价是请求数多（约 50 批），所以与 `txQuotes` 共用同一套批量/间隔/退避。
 * ⚠ 段位必须**按实际前缀枚举全**（本轮第一版漏了深主板 `001/002/003` ⇒ 只拿到 2448 只，
 *   被下面的 `< 3000` 完整性闸门拦住 —— 那条闸门就是为这种"宇宙漏一半还不自知"设的）。 */
function allCodes() {
  /* 按**已知前缀**枚举（不重叠，避免把同一代码枚举两遍白花请求）：
   *   沪主板 600/601/603/605 · 科创板 688/689 · 深主板 000/001/002/003 · 创业板 300/301 ·
   *   北交所 43x/83x/87x/920。非股票号段回空响应，天然被过滤。 */
  const PRE = ["600", "601", "603", "605", "688", "689",
    "000", "001", "002", "003", "300", "301",
    "430", "830", "831", "832", "833", "834", "835", "836", "837", "838", "839",
    "870", "871", "872", "873", "920"];
  const out = [];
  PRE.forEach(p => { for (let i = 0; i <= 999; i++) out.push(p + String(i).padStart(3, "0")); });
  return out;
}

/** 腾讯批量报价（GBK）：返回 { code: f[] }；答不到的进 unanswered（**不混进"没这只"**） */
async function txQuotes(codes, log) {
  const out = {}, unanswered = [];
  const BATCH = 100, GAP = 300;
  for (let i = 0; i < codes.length; i += BATCH) {
    const batch = codes.slice(i, i + BATCH);
    let txt = null;
    try { txt = decodeGbk(await tryGet("https://qt.gtimg.cn/q=" + batch.map(sym).join(","), TX_H, 3)); }
    catch (e) { /* 整批失败 ⇒ 全进未答 */ }
    if (txt == null) { batch.forEach(c => unanswered.push(c)); }
    else {
      const got = {};
      txt.split(";").forEach(line => {
        const m = line.match(/v_((?:sh|sz|bj)\d{6})="([^"]*)"/);
        if (!m) return;
        const f = m[2].split("~");
        if (f.length < 46 || !f[1]) return;
        got[m[1].slice(2)] = f;
      });
      batch.forEach(c => { if (got[c]) out[c] = got[c]; else unanswered.push(c); });
    }
    if (i + BATCH < codes.length) await new Promise(r => setTimeout(r, GAP));
  }
  return { quotes: out, unanswered };
}

/* 日线源：**两路**（2026-10-03 实测可用性，与 `name_audit.js` 记源同一纪律）：
 *   ① 腾讯 `appstock/app/kline/kline`（**通**）—— ⚠ 旧的 `fqkline/get?…,qfq` 现在回 **HTTP 501**
 *      （接口变更）；线上照抄那一条会**整片失败**（实测 800/800 全失败、命中恒为 0）。
 *   ② 新浪 `CN_MarketData.getKLineData`（**通**，兜底）。
 *   ❌ 东财全族（push2 / push2his / 82.push2）本机被掐；网易 chddata 回 502。
 * ⚠ 两路都是**不复权**收盘：20 日涨幅用它算（量级正确；期间除权的个股会略偏，属已知口径，写在 --json 里）。 */
const SINA_H = { Referer: "https://finance.sina.com.cn/" };
async function klineTx(code) {
  const url = "https://web.ifzq.gtimg.cn/appstock/app/kline/kline?param=" + sym(code) + ",day,,,90";
  const j = JSON.parse((await tryGet(url, TX_H, 3)).toString("utf8"));
  const d = (j.data || {})[sym(code)] || {};
  const k = d.day || d.qfqday || [];
  return k.map(r => Number(r[2])).filter(v => isFinite(v));
}
async function klineSina(code) {
  const url = "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData" +
    "?symbol=" + sym(code) + "&scale=240&ma=no&datalen=90";
  const j = JSON.parse((await tryGet(url, SINA_H, 3)).toString("utf8"));
  return (j || []).map(r => Number(r.close)).filter(v => isFinite(v));
}

/** 腾讯前复权日线 → 最近 N 日涨幅（%）。
 *  ★ 返回**三态**，不把"取数失败"混进"数据不足"（照 `name_audit.js` 的完整性纪律）：
 *    `{ ok:true, ret20, ret60 }` · `{ ok:false, why:"nodata" }`（答了但日线不够） ·
 *    `{ ok:false, why:"fail", err }`（**没答**，必须计入失败率、超过阈值就不发言）。
 *  ⚠ 实测踩过（2026-10-03）：第一版把两者都返回 `null` ⇒ 同一份输入两次跑出 **9 命中 vs 0 命中**，
 *    而"为什么少"当时查不出来 —— 因为失败根本没被计数。**判不了与不满足必须分开报**。 */
async function txReturns(code, log) {
  let closes = null, errs = [];
  try { closes = await klineTx(code); if (!closes || closes.length < 21) closes = null; }
  catch (e) { errs.push("腾讯:" + e.message); }
  if (closes == null) {                                    /* 兜底：新浪 */
    try { const c2 = await klineSina(code); if (c2 && c2.length >= 21) closes = c2; }
    catch (e) { errs.push("新浪:" + e.message); }
  }
  if (closes == null) {
    return errs.length ? { ok: false, why: "fail", err: errs.join(" | ") } : { ok: false, why: "nodata" };
  }
  const n = closes.length;
  const last = closes[n - 1], c20 = closes[n - 21], c60 = n >= 61 ? closes[n - 61] : null;
  if (!isFinite(last) || !isFinite(c20) || !c20) return { ok: false, why: "nodata" };
  return { ok: true, ret20: (last / c20 - 1) * 100, ret60: c60 ? (last / c60 - 1) * 100 : null, bars: n };
}

/* ★ 陈旧代码判据（模块层，供 `selftest()` 直接测）：报价串 `f[30]` 是**报价时间戳**。
 *   在用的标的是当日 `16:1x`（或盘中正常时段），而**已退市/长期停牌的残留记录**是 `09:00~09:10`
 *   且涨跌幅恒 `0.00%`。2026-10-03 实测抓出 6 只（`000562 宏源证券`（已退市）· `600205 S山东铝` ·
 *   `600296 S兰铝` · `601299 中国北车`（已合并）· `600832 东方明珠`（已变更）· `000549 S湘火炬`）
 *   —— 它们**会带着巨大的"20 日涨幅"混进候选**，只按 `ST/退` 过滤是拦不住的。 */
const ST_NAME_RE = /ST|退/i;
const S_NAME_RE = /^S[A-Z\u4e00-\u9fa5]/;
const isStaleName = nm => ST_NAME_RE.test(String(nm || "")) || S_NAME_RE.test(String(nm || ""));
const isAlive = f => {
  const ts = String((f || [])[30] || "");                 // 例 20260930161457
  if (ts.length >= 12) {
    const hh = Number(ts.slice(8, 10)), mm = Number(ts.slice(10, 12));
    if (hh < 9 || (hh === 9 && mm < 15)) return false;    // 09:15 之前 ⇒ 不是当日有效报价
  }
  const pct = Number((f || [])[32]);
  return isFinite(pct) && !(f[3] !== "" && Number(f[3]) > 0 && pct === 0 && Number(f[4]) === Number(f[3]));
};

/* 自证（`test/test_picks_split.js` 会调）：**三处"错过一次"的逻辑**的固定向量，零联网、< 1s。
 *   ① `allCodes()` 段位枚举（第一版漏了深主板 001/002/003 ⇒ 只拿到 2448 只，靠完整性闸门拦下）；
 *   ② `sym()` 交易所前缀（北交所 `920` **踩过两次**：先写 `sh`、再写成"`920` 但排在 `^(6|9)` 之后"）；
 *   ③ `isAlive` / `isStaleName`（6 只退市/残留代码带着巨大涨幅混进候选，只按 ST/退 拦不住）。 */
function selftest() {
  const cases = [];
  const mk = (o) => {
    const f = new Array(61).fill("");
    f[1] = o.name == null ? "某某" : o.name;
    f[3] = o.price == null ? "10.00" : String(o.price);
    f[4] = o.prev == null ? "10.00" : String(o.prev);
    f[30] = o.ts == null ? "20261003161457" : o.ts;
    f[32] = o.pct == null ? "1.00" : String(o.pct);
    f[44] = "50"; f[45] = "60";
    return f;
  };
  /* ① 代码段枚举 */
  const codes = allCodes();
  cases.push(["allCodes 非空且都是 6 位数字", codes.length > 0 && codes.every(c => /^\d{6}$/.test(c)), codes.length + " 个"]);
  cases.push(["allCodes 无重复（不把同一代码枚举两遍白花请求）", new Set(codes).size === codes.length, "唯一 " + new Set(codes).size]);
  const pre = new Set(codes.map(c => c.slice(0, 3)));
  cases.push(["★ 覆盖各市场前三位（沪主板/科创/深主板/创业板/北交所都在）",
    ["600", "601", "688", "000", "001", "002", "003", "300", "301", "920"].every(x => pre.has(x)),
    [...pre].sort().join(",")]);
  cases.push(["★ 深主板 001/002/003 必须在（第一版就漏在这里 ⇒ 只拿到 2448 只，被完整性闸门拦下）",
    ["001", "002", "003"].every(x => pre.has(x)), "深主板段 " + ["000", "001", "002", "003"].filter(x => pre.has(x)).join("/")]);
  /* ② 交易所前缀（北交所 920 必须排在最前） */
  cases.push(["sym: 沪市 6 开头 ⇒ sh", sym("600000") === "sh600000" && sym("601988") === "sh601988"]);
  cases.push(["sym: 深市 0/3 开头 ⇒ sz", sym("000001") === "sz000001" && sym("300750") === "sz300750"]);
  cases.push(["★ sym: 北交所 920 ⇒ bj（**踩过两次**：先写成 sh、再写成排在 ^(6|9) 之后）",
    sym("920961") === "bj920961" && sym("920819") === "bj920819", sym("920961")]);
  cases.push(["sym: 北交所 4xx/8xx ⇒ bj", sym("430047") === "bj430047" && sym("831010") === "bj831010"]);
  /* ③ 陈旧代码 / ST 名 */
  cases.push(["isAlive: 当日 16:1x 正常报价 ⇒ 活", isAlive(mk({})) === true]);
  cases.push(["★ isAlive: 时间戳 09:00~09:10 ⇒ **死**（那 6 只残留记录的形态）",
    isAlive(mk({ ts: "20260930091000", pct: "0.00" })) === false &&
    isAlive(mk({ ts: "20260930090000", pct: "0.00" })) === false]);
  cases.push(["★ isAlive: 09:14 仍算死、09:30 起算活（边界只许在这个方向）",
    isAlive(mk({ ts: "20260930091400", pct: "0.00" })) === false &&
    isAlive(mk({ ts: "20260930093000", pct: "1.20" })) === true]);
  cases.push(["★ isAlive: 有价但涨跌幅恒 0 且现价=昨收 ⇒ 死（长期停牌的另一形态）",
    isAlive(mk({ price: 25.41, prev: 25.41, pct: "0.00" })) === false]);
  cases.push(["isAlive: 涨跌幅非 0 ⇒ 活（不把盘中边缘情况误判成退市）",
    isAlive(mk({ price: 10, prev: 10, pct: "0.01" })) === true]);
  cases.push(["isStaleName: ST/*ST/退 命中", isStaleName("*ST亿晶") && isStaleName("ST信源") && isStaleName("某某退")]);
  cases.push(["★ isStaleName: `S` 开头的未股改残留命中（S山东铝 / S兰铝 / S湘火炬）",
    isStaleName("S山东铝") && isStaleName("S兰铝") && isStaleName("S湘火炬")]);
  cases.push(["isStaleName: 正常名不命中（不误杀）",
    !isStaleName("斯菱智驱") && !isStaleName("近岸蛋白") && !isStaleName("绿的谐波") && !isStaleName("双林股份")]);
  cases.push(["空/undefined 名字不抛且不算陈旧",
    isStaleName("") === false && isStaleName(null) === false && isStaleName(undefined) === false]);
  return cases;
}

/* ★ 真入口守卫：**只有直接运行才扫描**。
 *   ⚠ 这一条是实测踩出来的：本轮给本文件加 `selftest()` 后，`require("…/pool_scan.js")`
 *     会**立刻触发整个全市场网络扫描**（280 批报价 + 几千次日线）—— 一个只想跑自证的探针
 *     把它全跑了。工具被 `require` 时必须只导出、不产生副作用。 */
if (require.main === module) {
  (async () => {
  const log = m => { if (!AS_JSON) console.log(m); };
  const pool = loadPool();
  const poolCodes = new Set(pool.keys());
  log("池内：" + poolCodes.size + " 只（" + [...new Set([...pool.values()].flat().map(x => x.preset))].length + " 条链）");

  /* --pool-check：只对拍给定代码在不在池里（快） */
  if (POOL_CHECK) {
    const cand = args.filter(a => /^\d{6}$/.test(a));
    const { quotes, unanswered } = await txQuotes(cand, log);
    const out = cand.map(c => ({
      code: c, name: (quotes[c] || [])[1] || null,
      floatMv: quotes[c] ? Number(quotes[c][44]) : null,
      inPool: poolCodes.has(c) ? pool.get(c) : null
    }));
    if (AS_JSON) console.log(JSON.stringify({ out, unanswered }, null, 1));
    else out.forEach(x => console.log("  " + x.code + "  " + String(x.name).padEnd(10) + " 流通 " + String(x.floatMv).padStart(8) +
      "亿  " + (x.inPool ? "池内 " + x.inPool.map(y => y.preset + "/" + y.seg).join(",") : "**池外**")));
    if (unanswered.length) { console.log("✗ 有 " + unanswered.length + " 只没答到（不算缺席）：" + unanswered.join(",")); process.exit(1); }
    return;
  }

  const codes = allCodes();
  let quotes = null, unanswered = [];
  if (USE_CACHE && fs.existsSync(CACHE_FILE)) {
    try {
      const c = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
      if (c.date === todayStr() && c.quotes && Object.keys(c.quotes).length >= 3000) {
        quotes = c.quotes; log("复用当日报价缓存（asOf " + c.asOf + "，" + Object.keys(quotes).length + " 只）");
      } else log("缓存过期或不全（date=" + c.date + "）⇒ 重新真取");
    } catch (e) { log("缓存读取失败 ⇒ 重新真取：" + e.message); }
  }
  if (!quotes) {
    log("穷举代码段：" + codes.length + " 个（含空号，非股票会被空响应过滤）");
    const r = await txQuotes(codes, log);
    quotes = r.quotes; unanswered = r.unanswered;
    if (SAVE_CACHE) {
      try { fs.writeFileSync(CACHE_FILE, JSON.stringify({ asOf: new Date().toISOString().slice(0, 19), date: todayStr(), quotes }), "utf8");
        log("  报价缓存已写：" + CACHE_FILE); } catch (e) { log("  缓存写入失败：" + e.message); }
    }
  }
  const listed = Object.keys(quotes);
  log("实得上市股票：" + listed.length + " 只" + (unanswered.length ? "（未答 " + unanswered.length + " 个代码位，空号属正常）" : ""));
  if (listed.length < 3000) { console.log("✗ 只拿到 " + listed.length + " 只（< 3000）⇒ 宇宙不完整，不发言"); process.exit(1); }

  /* 收窄：流通在 [MIN_MV, MAX_MV] 区间、剔 ST/退、**剔已经不在用的代码**、剔池内（判据见模块层 `isAlive` / `isStaleName`） */
  const mvOk = v => isFinite(v) && v >= MIN_MV && (!MAX_MV || v <= MAX_MV);
  const narrowed = listed.map(c => {
    const f = quotes[c];
    const nm = String(f[1] || "");
    return { code: c, name: nm, floatMv: Number(f[44]), totalMv: Number(f[45]), pct: Number(f[32]),
      _alive: isAlive(f), _stale: isStaleName(nm) };
  }).filter(x => mvOk(x.floatMv) && !x._stale && x._alive && !poolCodes.has(x.code));
  const stale = listed.filter(c => {
    const f = quotes[c]; const nm = String(f[1] || "");
    return mvOk(Number(f[44])) && !poolCodes.has(c) &&
      (isStaleName(nm) || !isAlive(f));
  });
  const mvLabel = "流通 " + MIN_MV + (MAX_MV ? "–" + MAX_MV : "+") + " 亿";
  log("池外 · 非ST · " + mvLabel + "：" + narrowed.length + " 只" +
    (NO_GAIN ? "" : " ⇒ 逐只取日线算 20 日涨幅") +
    "（另剔除 ST/退/S/残留代码 " + stale.length + " 只）");

  const out = [], noData = [], failed = [];
  if (NO_GAIN) {
    /* --no-gain：不做 20 日涨幅逐只取数，直接按市值过滤输出（补中小盘池用） */
    narrowed.forEach(x => out.push(Object.assign({}, x, { ret20: null, ret60: null })));
    out.sort((a, b) => a.floatMv - b.floatMv);   /* 先小后大，贴合「小盘」 */
  } else {
    for (let i = 0; i < narrowed.length; i++) {
      const x = narrowed[i];
      const r = await txReturns(x.code, log);
      if (!r.ok) { (r.why === "fail" ? failed : noData).push(x.code); }
      else if (r.ret20 >= MIN_GAIN) out.push(Object.assign({}, x, r));
      if ((i + 1) % 200 === 0) log("  …" + (i + 1) + "/" + narrowed.length + "（命中 " + out.length +
        " · 未答失败 " + failed.length + " · 日线不足 " + noData.length + "）");
      await new Promise(r2 => setTimeout(r2, 30));
    }
    out.sort((a, b) => b.ret20 - a.ret20);
  }
  const failRate = narrowed.length ? failed.length / narrowed.length : 0;
  const res = { asOf: new Date().toISOString().slice(0, 19), universe: listed.length, narrowed: narrowed.length,
    minGain: MIN_GAIN, minMv: MIN_MV, maxMv: MAX_MV || null, noGain: NO_GAIN, hits: out.length, noData: noData.length, failed: failed.length,
    failRate: Math.round(failRate * 1000) / 10, candidates: out };
  if (AS_JSON) { console.log(JSON.stringify(res, null, 1)); }
  else if (NO_GAIN) {
    console.log("\n=== 候选（池外 · 非ST · 流通 " + MIN_MV + (MAX_MV ? "–" + MAX_MV : "+") + " 亿 · 只看市值）：" + out.length + " 只 ===");
    console.log("代码     简称        流通(亿)  总市值(亿)");
    out.slice(0, TOP).forEach(x => console.log(x.code + "  " + x.name.padEnd(9) + " " +
      x.floatMv.toFixed(1).padStart(8) + " " + x.totalMv.toFixed(1).padStart(9)));
    if (out.length > TOP) console.log("  …另有 " + (out.length - TOP) + " 只（--top 调大）");
    console.log("⚠ 本工具**只给市值/非ST/池外判定**；「挂哪条链/哪个环节」必须人裁 —— 不许编环节。");
  }
  else {
    console.log("\n=== 候选（池外 · 非ST · 流通≥" + MIN_MV + "亿 · 20日涨幅≥" + MIN_GAIN + "%）：" + out.length + " 只 ===");
    console.log("代码     简称        20日%    60日%    流通(亿)  总市值(亿)");
    out.slice(0, TOP).forEach(x => console.log(x.code + "  " + x.name.padEnd(9) + " " +
      x.ret20.toFixed(2).padStart(7) + " " + (x.ret60 == null ? "—" : x.ret60.toFixed(2)).padStart(8) + " " +
      x.floatMv.toFixed(1).padStart(8) + " " + x.totalMv.toFixed(1).padStart(9)));
    if (out.length > TOP) console.log("  …另有 " + (out.length - TOP) + " 只（--top 调大）");
    if (noData.length) console.log("⚠ 日线不足（答了、但少于 21 根）：" + noData.length + " 只 —— " + noData.slice(0, 15).join(",") + (noData.length > 15 ? " …" : ""));
    if (failed.length) console.log("✗ **没答到**（取数失败）：" + failed.length + " 只 —— 它们**既不算合格也不算不合格**：" + failed.slice(0, 15).join(",") + (failed.length > 15 ? " …" : ""));
    console.log("⚠ 本工具**只给前四项的机器判定**；「挂哪条链/哪个环节」必须人裁 —— 不许编环节。");
  }
  /* 完整性（照 N383「缺 ≤2」的精神，但这里分母大）：**没答到**的比例 > 2% ⇒ 不发言（退非 0）。
   * ⚠ 这不是"没找到"，是"没问全" —— 两者绝不能混（实测踩过：混了之后同一输入两次给出 9 vs 0 命中）。 */
  if (failRate > 0.02) { console.log("✗ 没答到 " + (failRate * 100).toFixed(1) + "%（> 2%）⇒ 宇宙不完整，不发言"); process.exit(1); }
  })().catch(e => { console.log("✗ 扫描失败：" + e.message); process.exit(1); });
}

module.exports = { selftest, sym, allCodes, isAlive, isStaleName };
