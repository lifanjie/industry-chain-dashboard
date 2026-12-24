#!/usr/bin/env node
/* =============================================================================
 * futures_bars_fetch.js — 期货**日线归档**（服务端专用）
 *
 * 解决什么问题：期货层原本只有"当前值"（futures_fetch 是 30s 缓存），于是
 *   · 告警说「IF0 −1.95%」时，没人知道**这是不是 20 日新低 / 连续第几天跌**；
 *   · 「期货 → 次日 A股」这类问题**没有可回放序列**，连预注册检验的门都进不去。
 * 本文件只做**归档**，把日线留下来；怎么用是下游的事。
 *
 * ⚠️ **红线（与既有设计一致，不要越界）**：`cross_core.js` 的既有定位是
 *   「美股/期货层**不可回放** ⇒ **不参与排序、不改分数**，只做环境档位与联动标签」。
 *   本归档**不得**被接进 picks 的分数或排序。它只服务两件事：
 *   ① 给"期货异动"提供日线上下文（是否新低/连跌）；② 为日后**预注册**的
 *   「期货 → A股」研究留下可回放序列（要过四关 + 留出，不是"看着像就上"）。
 *
 * 数据源：新浪期货日线（**纯 HTTP**，两族端点都已实测，2026-09-25）：
 *   · `nf_`（中金所**与国内商品共用同一服务**）：
 *       https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_<SYM>=/InnerFuturesNewService.getDailyKLine?symbol=<SYM>
 *       字段 `{d,o,h,l,c,v,p,s}`；实测 CFFEX 8 个 + 商品 RB0 4251 行 / CU0 5287 / SC0 2065 / LC0 773 / M0 5290 / LH0 1386。
 *   · `hf_`（外盘）：**另一个服务**，且**字段键名不同**（`{date,open,high,low,close,volume,…}`）：
 *       https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20_<SYM>=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=<SYM>
 *       实测 CL 7691 行（1996 起）/ GC 2590 / ES 2593 / CHA50CFD 2594。
 *   ⚠️ 外盘末根可能是**当天**（纽约时段在 A股收盘后），所以 `histCtx` 的"末根=当天就剔掉"那条分支对外盘尤其重要。
 *
 * 覆盖范围：`data/futures_data.js` 的 **FUT_DEFAULT 全部 `hf_`/`nf_` 品种**（三族：中金所 / 国内商品 / 外盘）。
 *   范围**只从 FUT_DEFAULT 取**，不另立硬编码名单 —— 两处名单必然漂。
 *
 * 产物：data/futures_bars.js
 *   const FUTURES_BARS = { "nf_IF0": { d:[...], c:[...], v:[...] }, ... };
 *   const FUTURES_BARS_META = { gen, last, codes, n, src, days };
 *   ★ **服务端专用**：不进 sw.js 壳缓存、不进 server.js 的 STATIC_ALLOW
 *     （与 daily_bars_long.js / index_bars.js / cyq_bars_long.js 同规矩）。
 *
 * 用法：
 *   node src/fetch/futures_bars_fetch.js               # 全量归档
 *   node src/fetch/futures_bars_fetch.js --days 500    # 每品种保留 500 根
 *   node src/fetch/futures_bars_fetch.js --dry         # 只打印不写文件
 * 保护：本轮 0 个成功 → 不覆盖已有文件；部分成功 → 与已有缓存合并（失败的不抹掉）。
 * ==========================================================================*/
"use strict";
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));

const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */
const TZ = require("../shared/tz.js");
const PrevRead = require("./prev_data_read.js");   /* ★ 「从生成物里读上一份常量」的唯一实现 */
const fs = require("fs");
const path = require("path");
const https = require("https");
const vm = require("vm");

const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const HAS = n => args.indexOf(n) >= 0;
const DAYS = gi("--days", 250);
const DRY = HAS("--dry");
const ONLY = (() => { const i = args.indexOf("--only"); return i >= 0 ? String(args[i + 1] || "") : ""; })();
const OUT = "futures_bars.js";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";

/* ---------- 标的：取 futures_data.js 的 FUT_DEFAULT 全部 hf_/nf_ 品种 ---------- */
function loadCodes() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "futures_data.js"), "utf8") +
    "; this.__F = { def: (typeof FUT_DEFAULT !== 'undefined' ? FUT_DEFAULT : []) };", sb);
  const def = (sb.__F && sb.__F.def) || [];
  return def.filter(x => x && x.c && /^(hf|nf)_/.test(x.c)).map(x => ({ c: x.c, l: x.l || x.c }));
}

/* ---------- 端点：按前缀分两族（都已实测） ---------- */
function endpointOf(code) {
  const c = String(code);
  const sym = c.replace(/^(hf|nf)_/, "");
  return c.indexOf("hf_") === 0
    ? ("https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20_" + c +
       "=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=" + sym)
    : ("https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_" + c +
       "=/InnerFuturesNewService.getDailyKLine?symbol=" + sym);
}

/* ---------- HTTP（fetchText 可注入，便于离线测试） ---------- */
function defaultFetchText(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://finance.sina.com.cn/" }, timeout: 20000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => d += c);
      r.on("end", () => resolve(d));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}

/* ---------- 解析 JSONP → [{d,c,v}] ----------
 * ⚠️ **两族字段键名不同**：nf_ 是 `{d,o,h,l,c,v,p,s}`，hf_ 是 `{date,open,high,low,close,volume,…}`
 *    —— 只认一套的话另一族会全空（且不报错），所以这里两套都接。 */
function parseKline(text) {
  const m = String(text || "").match(/\((\[.*\])\)/s);
  if (!m) return null;
  let arr; try { arr = JSON.parse(m[1]); } catch (e) { return null; }
  if (!Array.isArray(arr)) return null;
  const pick = (x, a, b) => (x[a] !== undefined ? x[a] : x[b]);
  const rows = arr.map(x => ({
    d: String(pick(x, "d", "date") || "").slice(0, 10),
    c: parseFloat(pick(x, "c", "close")),
    v: parseFloat(pick(x, "v", "volume"))
  })).filter(x => x.d && isFinite(x.c));
  return rows.length ? rows : null;
}

/* ---------- 日线上下文（纯函数，服务端与测试共用） ----------
 * 回答"这条异动放在日线里是什么位置"：是不是 20 日新低/新高、连涨连跌几天、20 日涨幅多少。
 * ⚠️ 只描述**已经发生的事实**，不给方向判断 —— 期货层不参与排序（cross_core 的既有定位）。
 * `date` 传行情自身的交易日（futures_core 解析出的 [36]）：归档末根若已经是当天，
 * 先把它剔出历史窗口，避免"今天"被同时当作历史基准重复计一次。 */
function histCtx(bars, code, price, date) {
  const b = bars && bars[code];
  if (!b || !Array.isArray(b.c) || !Array.isArray(b.d)) return null;
  if (!isFinite(price) || price <= 0) return null;
  let closes = b.c, dates = b.d;
  if (date && dates.length && dates[dates.length - 1] === date) closes = closes.slice(0, -1);
  const n = closes.length;
  if (n < 20) return null;
  const win = closes.slice(-20);
  const hi20 = Math.max.apply(null, win), lo20 = Math.min.apply(null, win);
  const base = closes[n - 20];
  const chg20 = base > 0 ? (price / base - 1) * 100 : null;
  /* 连涨/连跌：先把"今天"当作最新一根，再逐日往前比；方向一变就停 */
  let streak = 0, prev = price;
  for (let i = n - 1; i >= 0; i--) {
    const d = prev - closes[i];
    if (!isFinite(closes[i])) break;
    if (d > 1e-6) { if (streak < 0) break; streak++; }
    else if (d < -1e-6) { if (streak > 0) break; streak--; }
    else break;
    prev = closes[i];
  }
  return {
    n: n,
    chg20: chg20 === null ? null : Math.round(chg20 * 100) / 100,
    newLow20: price < lo20,
    newHigh20: price > hi20,
    hi20: hi20, lo20: lo20,
    streak: streak,
    asOf: dates[dates.length - 1] || null
  };
}

/* ---------- 渲染（与 bars_fetch 同风格：文件头写清口径与用途） ---------- */
function render(result, meta) {
  const codes = Object.keys(result).sort();
  const lines = codes.map(c => {
    const b = result[c];
    return `"${c}":{"d":[${b.d.map(x => '"' + x + '"').join(",")}],"c":[${b.c.join(",")}],"v":[${b.v.join(",")}]}`;
  });
  return "/* " + OUT + " — 期货日线归档（futures_bars_fetch.js 于 " + TZ.isoLocal() + " 生成）\n" +
    " * 覆盖：中金所股指/国债连续合约（" + codes.length + " 个）| 数据源：新浪期货日线（纯 HTTP）\n" +
    " * 每品种最近 " + meta.n + " 个交易日，升序；d=日期 c=收盘 v=成交量\n" +
    " * ⚠️ **只做归档，不进排序/不改分数**（cross_core 的既有定位：期货层不参与选股）\n" +
    " * ⚠️ **服务端专用**：不进 sw.js 壳缓存、不进 server.js 的 STATIC_ALLOW */\n" +
    "const FUTURES_BARS_META = " + JSON.stringify(meta) + ";\n" +
    "const FUTURES_BARS = {\n" + lines.join(",\n") + "\n};\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { FUTURES_BARS: FUTURES_BARS, FUTURES_BARS_META: FUTURES_BARS_META };\n";
}

/* ---------- 已有缓存合并用的读取器（失败的不抹掉） ----------
 * ★ 2026-10-04 收口到 `prev_data_read.js`：原来这里自己写了一份"抠 `const FUTURES_BARS = {…}` + 解析"的正则，
 *   与 `character.js` / `cyq_fetch.js` / `bars_fetch.js` 那几处是**同一语义多份实现** —— 正则只要有一处漂了，
 *   "读上一份"就会一边成功一边**静默返回空**（合并保护随之失效 ⇒ 归档被整体盖小）。
 *   ⚠ 收口**没有改变行为**（实测：同一产物旧实现与新实现都是 45 键；损坏/不存在时都返回 `{}`）——
 *   它的价值是"这条正则只有一份"，不是修 bug。（我一度以为旧实现解析失败，那是**探针错了**，见 roadmap §六百一十四。） */
function readExisting(outPath) { return PrevRead.readConst(outPath, "FUTURES_BARS"); }

async function run(o) {
  o = o || {};
  const fetchText = o.fetchText || defaultFetchText;
  const codes = o.codes || loadCodes();
  const only = o.only ? String(o.only).split(",").map(s => s.trim()).filter(Boolean) : null;
  const list = only ? codes.filter(x => only.indexOf(x.c) >= 0) : codes;
  const outPath = path.join(DATA, o.out || OUT);
  const fail = [], result = {};
  const sources = new Set();
  console.log("[futures_bars] 归档 " + list.length + " 个品种（中金所/国内商品/外盘）× 最近 " + (o.days || DAYS) + " 个交易日");
  for (const it of list) {
    let rows = null;
    let origin = "sina";
    rows = await require("./academic_feeds.js").futureRows(it, o, DAYS);
    if (rows) origin = "academic";
    if (o.academicOnly && !rows) { fail.push(it.c); continue; }
    for (let t = 0; t < 2 && !rows; t++) {
      try { rows = parseKline(await fetchText(endpointOf(it.c))); } catch (e) { rows = null; }
      if (!rows) await new Promise(r => setTimeout(r, 300));
    }
    if (!rows) { fail.push(it.c + " " + it.l); console.log("  ✗ " + it.c + " " + it.l); continue; }
    const n = o.days || DAYS;
    sources.add(origin);
    const tail = rows.slice(-n);
    result[it.c] = { d: tail.map(x => x.d), c: tail.map(x => x.c), v: tail.map(x => (isFinite(x.v) ? x.v : 0)) };
    console.log("  ✓ " + it.c.padEnd(8) + it.l.padEnd(12) + rows.length + " 行 → " + tail.length + " 根，末根 " + tail[tail.length - 1].d);
  }
  if (!Object.keys(result).length) {
    console.log("[futures_bars] ⚠️ 无数据，未覆盖 " + OUT + "（保护已有文件）");
    return { count: 0, saved: false, reason: "zero-success-protected" };
  }
  const kept = require("./academic_feeds.js").keepFutures(result, fail, sources, o, DRY, () => readExisting(outPath));
  const codesOut = Object.keys(result).sort();
  let last = null;
  codesOut.forEach(c => { const d = result[c].d[result[c].d.length - 1]; if (d && (!last || d > last)) last = d; });
  const n = codesOut.reduce((m, c) => Math.max(m, result[c].c.length), 0);
  const meta = { gen: TZ.isoLocal(), last: last, codes: codesOut.length, n: n, src: [...sources].join("+"), days: o.days || DAYS };
  if (o.dry || DRY) { console.log("[futures_bars] DRY：不写文件 meta=" + JSON.stringify(meta)); return { saved: false, dry: true, meta: meta, result: result }; }
  fs.writeFileSync(outPath, render(result, meta));
  console.log("\n[futures_bars] → " + outPath + "（" + codesOut.length + " 个品种 × 最多 " + n + " 根，末根 " + last +
    "，约 " + Math.round(fs.statSync(outPath).size / 1024) + " KB）" +
    (kept ? "；合并保留旧缓存 " + kept + " 个" : "") + (fail.length ? "；失败 " + fail.length + " 个" : ""));
  return { count: codesOut.length, saved: true, path: outPath, last: last, meta: meta };
}

module.exports = { run, loadCodes, parseKline, render, readExisting, histCtx, endpointOf, OUT, DAYS };

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--days", "--dry", "--only", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/futures_bars_fetch.js [--days N] [--dry] [--only=…]"); if (_g.exit !== null) process.exit(_g.exit);
  run({ only: ONLY }).catch(e => { console.error("[futures_bars] 异常:", e); process.exit(1); });
}
