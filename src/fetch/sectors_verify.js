#!/usr/bin/env node
/* =============================================================================
 * sectors_verify.js — 用**交易所官方**数据独立复核"两融"（东财 RPTA_WEB_RZRQ_GGMX）
 *
 * 解决什么问题：
 *   `fetch_sectors.js` 的两融余额**只有一个来源**（东财 `RPTA_WEB_RZRQ_GGMX`）。单源无对照时，
 *   一旦上游改了字段单位（元/万元）、换了字段含义、或日期对齐错位，看板上的"两融余额/加仓榜"
 *   会**静默错下去** —— 而它正是用来判断"杠杆资金在加仓还是撤退"的读数。
 *   这里拿**上交所官方**融资融券明细做第二源，逐只对拍，把"一致/不一致"变成一条可核的结论。
 *
 * ⚠️ 口径与边界（2026-09-26 实测，见 `docs/roadmap.md` §一百八十五）：
 *   · **独立的是来源与实现，不是底层数字**：东财本就转发交易所数据，所以"完全相等"是**预期结果**。
 *     本模块能发现的是**解析/单位/字段/日期对齐**四类错误，**不是**"用另一个测量值去校准真值"。
 *   · **只覆盖上交所（60xxxx/68xxxx）**：池内 SSE 标的 429/929 ≈ 46%；其中 411 只出现在官方明细里
 *     （其余为非两融标的）⇒ 复核样本 n≈411，足够判定。深交所需另找官方端点（未做）。
 *   · 官方端点**单页硬顶 2000 行**，且 `pageHelp.pageNo` **实测无效**（翻到第 2 页拿到的仍是第 1 页，
 *     pageSize 取 2000/1000/500 去重后唯一数恒等于单页行数）⇒ "取全"只有一次请求这条路：
 *     2000/2002 行，缺的那几行**如实**记进 `truncated`，不假装完整。
 *   · 该端点**按交易日发布**：休市日返回 0 行（实测 2026-09-25 中秋 = 0 行，09-24 = 2002 行）
 *     ⇒ "0 行"判为**无法判定**，而不是"不一致"（两者混淆会把节假日误报成数据出错）。
 *
 * 设计：HTTP 传输由调用方**注入**（复用 `fetch_sectors.js` 的 `fetchJson` 与超时/重试思路），
 *       本模块只负责"构造 URL / 解析 / 比较"，所以**全部可离线单测**（见 `test/test_sectors_verify.js`）。
 *
 * 用法：
 *   node src/fetch/sectors_verify.js [YYYY-MM-DD]   # 手工复核某个交易日（自己取东财再对拍，只读）
 *   （正常路径：`fetch_sectors.js` 抓完两融后自动调用它，结论落 `SECTORS.margin.verify`）
 * ==========================================================================*/
"use strict";

const HOST = "query.sse.com.cn";
const SSE_PATH = "/marketdata/tradedata/queryMargin.do";
/* 该站要求带 Referer，否则拒答 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const HEADERS = { "User-Agent": UA, Referer: "https://www.sse.com.cn/" };
const PAGE_SIZE = 2000;    /* 实测单页硬顶（写 5000 也只给 2000） */
const MIN_SAMPLE = 20;     /* 可比样本 < 20 只 ⇒ 判「无法判定」，既不报 ok 也不报不一致 */

function num(v) { const x = parseFloat(v); return isNaN(x) ? null : x; }
function isSSE(code) { return /^(60|68)/.test(String(code == null ? "" : code)); }

/* 官方明细 URL（纯函数，便于断言参数） */
function sseDetailUrl(date, pageSize) {
  const q = {
    isPagination: "true", tabType: "mxtype", detailsDate: String(date || "").replace(/-/g, ""),
    stockCode: "", beginDate: "", endDate: "",
    "pageHelp.pageSize": String(pageSize || PAGE_SIZE), "pageHelp.pageCount": "50",
    "pageHelp.pageNo": "1", "pageHelp.beginPage": "1", "pageHelp.cacheSize": "1", "pageHelp.endPage": "21"
  };
  return "https://" + HOST + SSE_PATH + "?" + Object.keys(q).map(k => k + "=" + q[k]).join("&");
}

/* 解析官方明细 → { map:{code:融资余额(元)}, n, skipped }
 * ⚠️ 行是**具名对象**（实测键形唯一：opDate/rzye/stockCode/…）。位置下标只当兜底，不依赖它 ——
 *    akshare 那套位置映射正是脆在"上游一调键序就静默错列"，这里用键名读。 */
function parseSSERows(rows) {
  const map = {}; let n = 0, skipped = 0;
  (Array.isArray(rows) ? rows : []).forEach(r => {
    let code = null, bal = null;
    if (r && typeof r === "object" && !Array.isArray(r)) {
      code = r.stockCode != null ? String(r.stockCode) : null;
      bal = num(r.rzye);
    } else if (Array.isArray(r)) {
      code = r[12] != null ? String(r[12]) : null;
      bal = num(r[10]);
    }
    if (!code || bal == null) { skipped++; return; }
    map[code] = bal; n++;
  });
  return { map: map, n: n, skipped: skipped };
}

/* 逐只对拍（纯函数）。
 * emRaw 的值允许两种形态：① number（元）；② `fetch_sectors` 内部的两融条目对象（取 `.raw`）。
 * ⚠️ 必须用**原始元值**：已经四舍五入到"亿"的 bal 分辨率是 0.01 亿 = 100 万元，会把小差异抹平。 */
function compareMargin(date, emRaw, sseMap, poolCodes) {
  const pick = x => (x != null && typeof x === "object") ? x.raw : x;
  const codes = Array.isArray(poolCodes) ? poolCodes : [];
  let covered = 0, n = 0, exact = 0, maxAbs = 0, maxRel = 0, worst = null;
  const samples = [];
  codes.forEach(c => {
    const b = sseMap ? sseMap[c] : null;
    if (b == null) return;                       /* 官方没有 = 非两融标的，不计入 */
    covered++;
    const a = pick(emRaw ? emRaw[c] : null);
    if (a == null) return;                       /* 东财没有（新上市/退市）⇒ 不可比 */
    n++;
    const d = Math.abs(a - b);
    const rel = a ? d / Math.abs(a) : 0;
    if (d === 0) exact++;
    if (d > maxAbs) { maxAbs = d; worst = c; }
    if (rel > maxRel) maxRel = rel;
    if (samples.length < 5 && d !== 0) samples.push({ code: c, em: a, sse: b, diff: d });
  });
  const ok = n >= MIN_SAMPLE ? (exact === n) : null;
  const why = n === 0 ? "无可比标的（官方该日未发布，或池内无 SSE 标的）"
    : (n < MIN_SAMPLE ? "可比样本仅 " + n + " 只（< " + MIN_SAMPLE + "）⇒ 不下结论"
      : (exact === n ? "" : (n - exact) + " 只不一致"));
  return { src: HOST, exchange: "SSE", date: date || null, poolSSE: codes.length, covered: covered,
    n: n, exact: exact, mismatch: n - exact, maxAbs: maxAbs, maxRel: maxRel, worst: worst,
    samples: samples, ok: ok, why: why };
}

/* 取官方数据并复核。**任何异常都降级成 `ok:null`** —— 复核失败绝不能拖垮抓取主链路。 */
async function verifyMarginWithSSE(date, emRaw, deps) {
  const d = deps || {};
  const base = { src: HOST, exchange: "SSE", date: date || null };
  if (!date) return Object.assign(base, { ok: null, why: "无日期（两融主源未取到）" });
  if (typeof d.fetchJson !== "function") return Object.assign(base, { ok: null, why: "未注入 fetchJson" });
  let j = null;
  try { j = await d.fetchJson(sseDetailUrl(date), d.headers || HEADERS, d.timeoutMs || 20000); }
  catch (e) { return Object.assign(base, { ok: null, why: "官方接口取数失败：" + ((e && e.message) || e) }); }
  const rows = (j && Array.isArray(j.result)) ? j.result : null;
  const total = (j && j.pageHelp) ? num(j.pageHelp.total) : null;
  if (!rows || !rows.length) {
    return Object.assign(base, { ok: null, total: total, why: "官方接口该日 0 行（休市日或尚未发布）" });
  }
  const p = parseSSERows(rows);
  /* pool 允许两种形态：① `presets` 的标的对象数组（{code,name,…}，fetch_sectors 传的就是它）；② 纯代码数组。
   * ★ 去重：结论里的 `n` 是"**只**"数，池里同一代码出现多次（备选池与自选池重叠）会把样本数虚增。 */
  const codes = Array.from(new Set((d.pool || []).map(x => (x && typeof x === "object") ? x.code : x).filter(isSSE)));
  const r = compareMargin(date, emRaw, p.map, codes);
  r.rows = rows.length; r.total = total; r.official = p.n;
  if (total != null && total > p.n) r.truncated = total - p.n;   /* 官方单页硬顶，缺几行如实记 */
  return r;
}

/* 一行摘要（抓取日志用） */
function describe(r) {
  if (!r) return "无结果";
  if (r.ok === null) return "无法判定 —— " + (r.why || "未知原因");
  return "可比 " + r.n + " 只 / 完全一致 " + r.exact + " 只 / 最大差 " + r.maxAbs + " 元" +
    (r.ok ? " ⇒ 与东财口径一致" : " ⇒ ⚠ " + r.mismatch + " 只不一致（最差 " + r.worst + "）");
}

module.exports = { HOST: HOST, PAGE_SIZE: PAGE_SIZE, MIN_SAMPLE: MIN_SAMPLE, sseDetailUrl: sseDetailUrl,
  parseSSERows: parseSSERows, compareMargin: compareMargin, verifyMarginWithSSE: verifyMarginWithSSE,
  describe: describe, isSSE: isSSE };

if (require.main === module) {
  /* 手工复核：node src/fetch/sectors_verify.js [YYYY-MM-DD]
   * 直接从东财取同日两融再对拍（这一步只为人工核对，不参与收盘链）。 */
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**；
   *   本脚本只吃**位置参数**（日期），所以 `KNOWN` 里只有 `--help`：任何 `--x` 都会被拒（拼错日期格式也不至于静默取"今天"）。 */
  const KNOWN = ["--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/sectors_verify.js [YYYY-MM-DD]"); if (_g.exit !== null) process.exit(_g.exit);
  /* ★ 2026-10-09：默认日期取**本地日**（原来 `toISOString().slice(0,10)` = UTC ⇒ 本地 00:00–08:00
   *   会让"不带参数跑"变成核对**前一天**的两融：两家对拍看着"不一致"，其实是各自在不同日子取的数）。 */
  const date = process.argv[2] || require("../shared/tz.js").ymdLocal();
  const FR = require("../shared/fresh_require.js");
  const DATA = require("../../data_root.js").DATA;
  const https = require("https"), path = require("path");
  const fetchJson = (url, headers, timeoutMs) => new Promise((resolve, reject) => {
    const req = https.get(url, { headers: headers, timeout: timeoutMs || 20000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let s = ""; r.setEncoding("utf8"); r.on("data", c => s += c);
      r.on("end", () => { try { resolve(JSON.parse(s)); } catch (e) { reject(new Error("JSON 解析失败")); } });
    });
    req.on("error", reject); req.on("timeout", () => { req.destroy(); reject(new Error("超时")); });
  });
  (async () => {
    const pool = (() => {
      const vm = require("vm"), fs = require("fs"), sb = {};
      vm.createContext(sb);
      vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") +
        "; this.c=[]; for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s=>this.c.push({code:s.code}));", sb);
      return sb.c;
    })();
    const em = {};
    for (let p = 1; p <= 12; p++) {
      const u = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_WEB_RZRQ_GGMX&columns=" +
        encodeURIComponent("DATE,SCODE,RZYE") + "&filter=" + encodeURIComponent("(DATE='" + date + "')") +
        "&sortColumns=SCODE&sortTypes=1&pageNumber=" + p + "&pageSize=500&source=WEB&client=WEB";
      let j = null; try { j = await fetchJson(u, { "User-Agent": UA, Referer: "https://data.eastmoney.com/" }); } catch (e) { break; }
      const rows = (j && j.result && j.result.data) || [];
      if (!rows.length) break;
      rows.forEach(r => { em[String(r.SCODE)] = { raw: parseFloat(r.RZYE) }; });
      if (p >= ((j.result && j.result.pages) || 1)) break;
    }
    const r = await verifyMarginWithSSE(date, em, { fetchJson: fetchJson, pool: pool });
    console.log("[" + date + "] " + describe(r));
    console.log(JSON.stringify({ poolSSE: r.poolSSE, covered: r.covered, n: r.n, exact: r.exact,
      maxAbs: r.maxAbs, official: r.official, total: r.total, truncated: r.truncated, ok: r.ok, why: r.why }, null, 1));
  })().catch(e => { console.error("复核异常:", e); process.exit(1); });
}
