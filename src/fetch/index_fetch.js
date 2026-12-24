#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */
/* =============================================================================
 * index_fetch.js — 指数日线缓存（index_bars.js），**服务端专用**
 *
 * 为什么要它：
 *   在此之前，本项目**一个指数都没有**。所谓"超额"一直是减"当日全池等权均值"
 *   （见 panelReport 的 exc）—— 那是**池内相对**口径，只回答了"在池子里选得准不准"，
 *   完全没回答"这套池子/这套选股相对大盘有没有超额"。两者是不同的东西：
 *   全池一起跑输大盘时，池内超额可以很漂亮。
 *   本文件落地后 panelReport 才能给出 theme（池子 − 大盘）与 vsIndex（个股 − 大盘）。
 *
 * 数据源：腾讯 proxy.finance.qq.com newfqkline（与 bars_fetch.js 同一个端点、同一套解析）。
 *   指数没有复权概念，qfqday 与 day 内容一致。
 *
 * ★ 抓取行数必须 ≥ daily_bars_long 的 640 根：指数是「大盘基准」，要与日线**按序列末尾对齐**，
 *   行数比日线短会让 indexOffOf 算出负偏移 → 面板把指数降级为不可用（大盘对比整体失效）。
 *   §六十 把日线扩到 640 时没同步这里（仍 600），曾让 11c 四个断言红。这里按 1300 要、拿满源端上限。 
 *
 * 输出（index_bars.js，约 25 KB）：
 *   INDEX_META = { gen, last, codes, src }
 *   INDEX_BARS = { "sh000852": { c:[...], v:[...], ld:"2026-09-16" }, ... }
 *     c  = **全部**抓下来的收盘价（升序，最后一个是最新）
 *     ld = 该指数末根 K 线的日期
 *
 * ★ 与 daily_bars_long.js 同款：**故意不进** sw.js 的壳缓存，也**不进** server.js 的
 *   STATIC_ALLOW —— 浏览器不需要指数原始序列，只需要 picks_data.js 里算好的标量。
 *
 * 用法：
 *   node index_fetch.js              # 抓取并写出 index_bars.js
 *   node index_fetch.js --days 600   # 抓取行数
 * 被 server.js 调用：indexer.refresh(dir)（收盘链里在 doBars 之后跑）
 * 保护：本轮 0 个成功 → 不覆盖已有文件
 * ==========================================================================*/
"use strict";
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));

const TZ = require("../shared/tz.js");
const fs = require("fs");
const https = require("https");
const path = require("path");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const NEED = gi("--days", 1300);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const H = { "User-Agent": UA, Referer: "https://gu.qq.com/" };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = v => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;

/* ---------- 基准清单 ----------
 * role 只是给人看的；**主基准不在这里写死**，而是在 picks_core 里按股票池实测的
 * 流通市值中位数来选（见 indexPrimaryFor）—— 写死等于用一个假设去掩盖另一个假设。 */
const INDICES = [
  { code: "sh000001", name: "上证指数", kind: "综合" },
  { code: "sz399001", name: "深证成指", kind: "综合" },
  { code: "sz399006", name: "创业板指", kind: "成长" },
  { code: "sh000300", name: "沪深300", kind: "大盘" },
  { code: "sh000905", name: "中证500", kind: "中盘" },
  { code: "sh000852", name: "中证1000", kind: "中小盘" }
];
const NAME = "index_bars.js";

/* ---------- HTTP ---------- */
function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: H, timeout: 20000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => d += c);
      r.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("JSON 解析失败 len=" + d.length)); } });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}
async function fetchOne(code) {
  const rowsAcademic = await require("./academic_data.js").bars(code, 21, false);
  if (rowsAcademic) return { src: "academic", rows: rowsAcademic };
  const j = await fetchJson("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" +
    code + ",day,,," + NEED + ",qfq");
  const node = j && j.data && j.data[code];
  const kl = node && (node.qfqday || node.day);
  if (!Array.isArray(kl) || kl.length < 21) return null;
  const rows = kl.map(x => {
    const f = Array.isArray(x) ? x : String(x).split(",");
    /* 与 bars_fetch 同一行格式：[日期, 开, 收, 高, 低, 量] */
    return { d: String(f[0]).slice(0, 10), c: parseFloat(f[2]), v: parseFloat(f[5]) };
  }).filter(x => x.d && !isNaN(x.c));
  if (rows.length < 21) return null;
  return { rows: rows };
}
function pack(rows) {
  return {
    c: rows.map(x => r2(x.c)),
    v: rows.map(x => (x.v == null || isNaN(x.v)) ? 0 : Math.round(x.v)),
    ld: rows.length ? String(rows[rows.length - 1].d).slice(0, 10) : null
  };
}

/* ---------- 渲染 ---------- */
function render(result, meta, o) {
  const codes = Object.keys(result).sort();
  const lines = codes.map(c => {
    const b = result[c];
    return `"${c}":{"c":[${b.c.join(",")}],"v":[${b.v.join(",")}],"ld":${b.ld ? '"' + b.ld + '"' : "null"}}`;
  });
  const head = "/* " + NAME + " — 指数日线缓存（由 index_fetch.js 于 " + TZ.isoLocal() + " 生成）\n" +
    " * 数据源：" + meta.src + " 日K| " + codes.length + " 个指数\n" +
    " * c=收盘价（升序，最后一个是最新，全部抓取行）  v=成交量  ld=该指数末根 K 线日期\n" +
    " * ★ 服务端专用：不在 sw.js 壳缓存、不在 server.js 的 STATIC_ALLOW 里。\n" +
    " * 用途：" + o.purpose + " */\n";
  return head +
    "const INDEX_META = " + JSON.stringify(meta) + ";\n" +
    "const INDEX_BARS = {\n" + lines.join(",\n") + "\n};\n" +
    "/* 6 个指数 × 601 行都是标量数组，纯数据、无行为 —— 直接导出，不做浏览器分支 */\n" +
    "module.exports = { INDEX_BARS: INDEX_BARS, INDEX_META: INDEX_META };\n";
}

/* ---------- 主流程 ---------- */
async function run() {
  console.log("[index] 抓取 " + INDICES.length + " 个指数 × " + NEED + " 行");
  const result = {}, fail = [], sources = {};
  for (const it of INDICES) {
    let got = null;
    for (let t = 0; t < 2 && !got; t++) {
      try { got = await fetchOne(it.code); } catch (e) { /* 重试 */ }
      if (!got) await sleep(300);
    }
    await sleep(80);
    if (!got) { fail.push(it.code + " " + it.name); console.log("  ✗ " + it.code + " " + it.name); continue; }
    sources[it.code] = got.src || "tencent";
    result[it.code] = pack(got.rows);
    console.log("  ✓ " + it.code + " " + it.name + "  " + got.rows.length + " 行 → " +
      got.rows[got.rows.length - 1].d);
  }
  if (!Object.keys(result).length) {
    console.log("[index] ⚠️ 无数据，未覆盖 " + NAME + "（保护已有文件）");
    return { count: 0, saved: false, reason: "zero-success-protected" };
  }
  /* 部分失败时与已有缓存合并（同 bars_fetch 的保护策略） */
  const outPath = path.join(DIR, NAME);
  const kept = require("./academic_feeds.js").keepIndices(() => require(outPath), result, sources);
  const codes = Object.keys(result).sort();
  let last = null;
  codes.forEach(c => { const d = result[c].ld; if (d && (!last || d > last)) last = d; });
  const meta = { gen: TZ.isoLocal(), last: last, codes: codes.length, src: Array.from(new Set(Object.values(sources))).join("+"), sources,
    names: (function () { const m = {}; INDICES.forEach(x => { m[x.code] = x.name; }); return m; })(),
    kinds: (function () { const m = {}; INDICES.forEach(x => { m[x.code] = x.kind; }); return m; })() };
  fs.writeFileSync(outPath, render(result, meta, {
    purpose: "picks/backtest 的**大盘基准**：面板给出 池等权 − 指数（theme）与 个股 − 指数（vsIndex）。" +
      "此前只有「池内相对」的 exc，无法回答「相对大盘有没有超额」"
  }));
  console.log("\n[index] 完成：成功 " + (INDICES.length - fail.length) + " / 失败 " + fail.length +
    (kept ? "，合并保留旧缓存 " + kept + " 个" : ""));
  console.log("[index] → " + outPath + "（" + codes.length + " 个指数，末根 " + last +
    "，约 " + Math.round(fs.statSync(outPath).size / 1024) + " KB，服务端专用）");
  return { count: codes.length, saved: true, path: outPath, last: last, meta: meta };
}

/* ---------- 收盘后自动刷新（供 server.js 调用） ---------- */
let doneDay = null;
/* 与 bars_fetch.existingFresh 同一套守卫：只比日期不够 —— 午休时生成的文件日期也是"今天"，
 * 收盘后会被误判为"已是最新"，整晚用午休价当收盘价。
 * ★ 注意：本文件用 JSON.stringify(meta) 写 meta，格式是 `"gen":"2026-…"`（gen 前后有引号），
 *   而 bars_fetch 写的是 `gen:"2026-…"`（无前引号）。若照抄 bars 的 /gen:"/ 正则，这里永远
 *   匹配不到 → existingFresh 恒 false → 「当天已是最新」守卫失效、每次重启都重抓指数。 */
function existingFresh() {
  try {
    const head = fs.readFileSync(path.join(DIR, NAME), "utf8").slice(0, 400);
    const m = head.match(/["']?gen["']?\s*:\s*"(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    if (!m) return false;
    const now = new Date();
    const today = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    if (m[1] !== today) return false;
    const genMin = parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
    const nowMin = now.getHours() * 60 + now.getMinutes();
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
    if (existingFresh()) { doneDay = day; return { skipped: true, reason: "当天文件已是最新" }; }
  }
  try {
    const r = await run();
    if (r.saved) doneDay = day;
    return r;
  } catch (e) { return { saved: false, error: e.message }; }
}

module.exports = { run, refresh, INDICES, NAME, pack, render, fetchOne, existingFresh };

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--days", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/index_fetch.js [--days N]"); if (_g.exit !== null) process.exit(_g.exit);
  run().catch(e => { console.error("[index] 异常:", e); process.exit(1); });
}
