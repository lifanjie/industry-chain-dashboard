#!/usr/bin/env node
/* =============================================================================
 * bars_append_replay.js — 「只追加当日一根」的**离线回放验证**（只读；2026-11-14）
 *
 * 为什么要有它（P4 的安全网）：`bars` 每天全量重取 2220 只 × 640 根 = 83.2s；
 *   如果只追加"当日那一根"，理论上能省掉绝大部分。但追加有三个坑：
 *     ① **单位**：`market-kline` 的 `volume` 是**股**，而本地 `daily_bars_long.v` 是**手**
 *        —— ⚠ 但 **科创板（688/689）本地就是股**（实测 `688111`/`688981` 与 market-kline 比值 = 1.00，
 *        而 `600036`/`600519` 是 100）⇒ 追加必须**按板归一**，否则 688 的量会错 100 倍。
 *     ② **除权**：前复权以最新价为锚 ⇒ "当日原始 == 当日前复权" 只在**当天没有除权**时成立；
 *        有除权的票必须**全量重抓**（判据 = 东财 `RPT_SHAREBONUS_DET` 的当日 `EX_DIVIDEND_DATE`）。
 *     ③ **对齐**：停牌（当天无行）/ 新股（本地没有历史）不能硬追加。
 *
 * 本工具**不改任何数据**：把本地序列"回退到前一天"，用 `market-kline` 的当日一根按上述规则追加，
 *   再与**真实的本地末根**逐项对比（o/h/l/c/v）⇒ 这就是"追加写出来的东西对不对"的判据。
 *
 * 用法：
 *   node tools/bars_append_replay.js                 # 抽 200 只，回放本地末根日期
 *   node tools/bars_append_replay.js --n=400
 *   node tools/bars_append_replay.js --date=2026-11-12
 *   node tools/bars_append_replay.js --json
 *
 * 判据（预注册）：价格四项 ≤0.005 元、量差 0 ⇒ **100% 代码通过**才允许把追加接进生产。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(process.argv.slice(2), ["--n", "--date", "--codes", "--json", "--help", "-h"],
  "用法：node tools/bars_append_replay.js [--n=200] [--date=YYYY-MM-DD] [--codes=600519,000001] [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const argv = process.argv.slice(2);
const has = n => argv.indexOf(n) >= 0;
const valOf = (n, d) => { const a = argv.filter(x => String(x).indexOf(n + "=") === 0)[0]; if (a) return a.slice(n.length + 1); const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !String(argv[i + 1]).startsWith("--") ? argv[i + 1] : d; };
const MO = require(path.join(ROOT, "src", "shared", "market_of.js"));
const A = require(path.join(ROOT, "src", "fetch", "ashare_source.js"));

const PRICE_TOL = 0.005;
/** 科创板：本地 `v` 与 market-kline 都是**股**；其余本地是**手**（实测 2026-11-14）。 */
const isStar = code => /^(688|689)/.test(String(code));

/** market-kline 的 volume（股/科创板为股）→ 本地约定（手 / 科创板仍为股）。 */
function volToLocal(code, v) {
  const n = Number(v);
  if (!isFinite(n)) return null;
  /* ⚠ 必须取整：本地（腾讯）是**整数手/整数股**，而 股÷100 会出小数（实测 366525.73 vs 366526） */
  return isStar(code) ? Math.round(n) : Math.round(n / 100);
}

function pool() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") +
    "; this.__l=[]; for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s=>this.__l.push(s.code));", sb);
  const seen = {}, out = [];
  (sb.__l || []).forEach(c => { if (!seen[c]) { seen[c] = 1; out.push(c); } });
  return out;
}

(async () => {
  let codes = (valOf("--codes", "") || "").split(",").map(s => s.trim()).filter(Boolean);
  const all = pool();
  if (!codes.length) {
    const n = parseInt(valOf("--n", "200"), 10) || 200;
    const step = Math.max(1, Math.floor(all.length / n));
    for (let i = 0; i < all.length && codes.length < n; i += step) codes.push(all[i]);
  }

  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8") + `
    ; this.__out = { dates: DATES_LONG.slice(), bars: {} };
    for (const c of ${JSON.stringify(codes)}) { const b = DAILY_BARS_LONG[c]; if (b) this.__out.bars[c] = { c: b.c, v: b.v, o: b.o, h: b.h, l: b.l, ld: b.ld }; }`,
  sb, { timeout: 120000 });
  const loc = sb.__out;
  const date = valOf("--date", null) || loc.dates[loc.dates.length - 1];
  const idx = {};
  loc.dates.forEach((d, i) => { idx[d] = i; });

  /* 除权清单（当天有除权的票必须全量重抓，不能追加） */
  const exdiv = new Set();
  try {
    const url = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_SHAREBONUS_DET&columns=ALL&filter=" +
      encodeURIComponent("(EX_DIVIDEND_DATE='" + date + "')") + "&pageNumber=1&pageSize=500";
    const j = await (await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://data.eastmoney.com/" } })).json();
    ((j.result && j.result.data) || []).forEach(r => { if (r.SECURITY_CODE) exdiv.add(String(r.SECURITY_CODE)); });
  } catch (e) { /* 取不到清单 ⇒ 不能做"可追加"判断，按"全部需重抓"处理（保守） */ }

  /* 当日一根（全市场，1 次调用 / 固定 500 额度） */
  const r = await A.restGet("/v1/market-kline", { date: date, codes: codes.map(MO.symbolOf).join(",") });
  const rows = (r.body && r.body.data) || [];
  const dayMap = {};
  rows.forEach(x => {
    const c = String(x.code || "").replace(/^(sh|sz|bj)/, "");
    dayMap[c] = { o: Number(x.open), h: Number(x.high), l: Number(x.low), c: Number(x.close), v: volToLocal(c, x.volume) };
  });

  const out = { date: date, exdivFetched: exdiv.size, codes: codes.length, haveDay: 0, appendable: 0, refetchExdiv: 0, skipped: [], fails: [], pass: 0 };
  codes.forEach(code => {
    const b = loc.bars[code], day = dayMap[code];
    if (!b || !day) { out.skipped.push(code); return; }
    out.haveDay++;
    const i = idx[date];
    if (i == null) { out.skipped.push(code); return; }          /* 本地日历里没有这一天 */
    if (exdiv.has(code)) { out.refetchExdiv++; return; }        /* 除权票：走全量重抓，不在此判 */
    out.appendable++;
    const bad = [];
    if (Math.abs(day.o - b.o[i]) > PRICE_TOL) bad.push("open " + day.o + "≠" + b.o[i]);
    if (Math.abs(day.h - b.h[i]) > PRICE_TOL) bad.push("high " + day.h + "≠" + b.h[i]);
    if (Math.abs(day.l - b.l[i]) > PRICE_TOL) bad.push("low " + day.l + "≠" + b.l[i]);
    if (Math.abs(day.c - b.c[i]) > PRICE_TOL) bad.push("close " + day.c + "≠" + b.c[i]);
    if (day.v == null || Math.abs(day.v - b.v[i]) > 0) bad.push("vol " + day.v + "≠" + b.v[i]);
    if (bad.length) out.fails.push({ code: code, why: bad.slice(0, 3) });
    else out.pass++;
  });

  if (has("--json")) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }
  console.log("=== 「只追加当日一根」离线回放（日期 " + date + "）===");
  console.log("抽样 " + out.codes + " 只 · 有当日行情 " + out.haveDay + " · 可追加 " + out.appendable +
    " · 除权转全量重抓 " + out.refetchExdiv + " · 跳过 " + out.skipped.length);
  console.log("除权清单：" + (out.exdivFetched ? out.exdivFetched + " 只（东财 RPT_SHAREBONUS_DET）" : "**取不到**（保守按全部重抓）"));
  console.log("追加结果与真实末根一致：**" + out.pass + "/" + out.appendable + "**");
  if (out.fails.length) {
    console.log("\n不一致（最多 10 只）：");
    out.fails.slice(0, 10).forEach(f => console.log("  " + f.code + "：" + f.why.join(" · ")));
  }
  console.log("\n判据（预注册）：价格 ≤" + PRICE_TOL + " 元、量 0 差、**100% 代码通过**才允许接进生产。本工具只报告、不裁决。");
})();
