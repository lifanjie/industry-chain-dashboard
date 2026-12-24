#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * fetch_fin.js — 从东方财富批量抓取财务数据，补齐 fin_data.js 与 h1_data.js
 *
 * 覆盖三个报告期（一次抓全市场，再按股票池筛选 —— 比逐只请求快约 50 倍）：
 *   2025-12-31 → r25 营收 / n25 归母净利 / roe 加权ROE
 *   2026-03-31 → rq1 营收 / nq1 归母净利 / yq1 同比
 *   2026-06-30 → h1 归母净利（写入 h1_data.js）/ roeH1 / gm 毛利率 / nd 中报公告日
 *
 * 数据源：东财 datacenter RPT_LICO_FN_CPD（免费公开）
 * 注意字段名：是 REPORTDATE（不是 REPORT_DATE）、YSTZ=营收同比、SJLTZ=净利同比
 *
 * 用法：
 *   node fetch_fin.js            # 抓取 + 预览统计（不写文件）
 *   node fetch_fin.js --apply    # 抓取并合并写回（自动备份 .bak）
 *   node fetch_fin.js --pages 3  # 每期限抓 3 页（调试）
 *
 * 合并策略（保护手工整理的成果）：
 *   - 已有条目的 note 一律保留；数值字段只在"原本为空"时填补
 *   - 新代码整体新增，note 自动生成（含 26H1 同比/ROE/毛利率）
 * ==========================================================================*/
"use strict";
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));

const fs = require("fs");
const https = require("https");
const vm = require("vm");
const path = require("path");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const APPLY = process.argv.indexOf("--apply") >= 0;
const pi = process.argv.indexOf("--pages");
const MAX_PAGES = pi >= 0 ? parseInt(process.argv[pi + 1], 10) : 0;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const COLS = "SECURITY_CODE,SECURITY_NAME_ABBR,REPORTDATE,TOTAL_OPERATE_INCOME,YSTZ,PARENT_NETPROFIT,SJLTZ,WEIGHTAVG_ROE,XSMLL,BASIC_EPS,NOTICE_DATE";

/* ---------- 1. 股票池 ---------- */
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
  ; this.__list = [];
  for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name }));
`, sandbox);
const nameMap = {};
(sandbox.__list || []).forEach(x => { if (!nameMap[x.code]) nameMap[x.code] = x.name; });
const POOL = Object.keys(nameMap);
console.log("[1/4] 股票池 " + POOL.length + " 只（presets 去重）");

/* ---------- 2. 现有数据（保护手工 note） ---------- */
function loadObj(file, expr) {
  try {
    const sb = {}; sb.window = sb; vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(DIR, file), "utf8") + "; this.__R = (" + expr + ");", sb);
    return sb.__R || {};
  } catch (e) { console.log("  （" + file + " 解析失败，按空处理：" + e.message + "）"); return {}; }
}
const FIN_OLD = loadObj("fin_data.js", "typeof FIN !== 'undefined' ? FIN : {}");
const H1_OLD = loadObj("h1_data.js", "typeof H1 !== 'undefined' ? H1 : {}");
console.log("[2/4] 现有 fin_data " + Object.keys(FIN_OLD).length + " 只 / h1_data " + Object.keys(H1_OLD).length + " 只");

/* ---------- 3. 批量抓取 ---------- */
function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://data.eastmoney.com/", Accept: "application/json" }, timeout: 20000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("HTTP " + res.statusCode)); }
      let d = ""; res.setEncoding("utf8");
      res.on("data", c => (d += c));
      res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("JSON 解析失败")); } });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}
async function fetchPeriod(rd) {
  const primary = await require("./academic_feeds.js").earnings(rd);
  if (primary) return primary;
  const rows = [];
  const filter = encodeURIComponent(`(REPORTDATE='${rd}')(SECURITY_TYPE_CODE="058001001")`);
  for (let page = 1; page <= 30; page++) {
    if (MAX_PAGES && page > MAX_PAGES) break;
    const url = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_LICO_FN_CPD&columns=" + COLS +
      "&filter=" + filter + "&pageNumber=" + page + "&pageSize=500&sortColumns=SECURITY_CODE&sortTypes=1&source=WEB&client=WEB";
    let j = null;
    for (let t = 0; t < 3 && !j; t++) {
      try { j = await fetchJson(url); } catch (e) { await sleep(800); }
    }
    if (!j || !j.result || !Array.isArray(j.result.data)) { if (page === 1) console.log("  ⚠ " + rd + " 第1页失败"); break; }
    rows.push(...j.result.data);
    if (page >= (j.result.pages || 1)) break;
    await sleep(220);
  }
  console.log("  " + rd + " → " + rows.length + " 行");
  return rows;
}

const yi = v => (v == null || isNaN(v)) ? null : Math.round((v / 1e8) * 100) / 100;
const pct = v => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;
const dt = v => (v ? String(v).slice(0, 10) : null);

(async () => {
  console.log("[3/4] 抓取三个报告期…");
  const [y25, q1, h1] = [await fetchPeriod("2025-12-31"), await fetchPeriod("2026-03-31"), await fetchPeriod("2026-06-30")];
  const byPeriod = { y2025: {}, q1: {}, h1: {} };
  y25.forEach(r => { byPeriod.y2025[String(r.SECURITY_CODE)] = r; });
  q1.forEach(r => { byPeriod.q1[String(r.SECURITY_CODE)] = r; });
  h1.forEach(r => { byPeriod.h1[String(r.SECURITY_CODE)] = r; });

  /* ---------- 4. 合并 ---------- */
  const FIN = {};
  Object.keys(FIN_OLD).forEach(c => { FIN[c] = Object.assign({}, FIN_OLD[c]); });
  const H1 = {};
  Object.keys(H1_OLD).forEach(c => { H1[c] = Object.assign({}, H1_OLD[c]); });

  let finNew = 0, finFill = 0, h1New = 0, h1Fill = 0, miss = [];
  POOL.forEach(code => {
    const a = byPeriod.y2025[code], b = byPeriod.q1[code], c = byPeriod.h1[code];
    if (!a && !b && !c) { miss.push(code + " " + (nameMap[code] || "")); return; }
    const had = !!FIN[code];
    if (!FIN[code]) { FIN[code] = { r25: null, n25: null, rq1: null, nq1: null, yq1: null, mcap: null, mcapDate: "", note: "" }; }
    const f = FIN[code];
    const setIfNull = (k, v) => { if ((f[k] == null || f[k] === "") && v != null) { f[k] = v; return true; } return false; };
    let filled = false;
    if (a) { filled = setIfNull("r25", yi(a.TOTAL_OPERATE_INCOME)) || filled; filled = setIfNull("n25", yi(a.PARENT_NETPROFIT)) || filled; filled = setIfNull("roe", pct(a.WEIGHTAVG_ROE)) || filled; }
    if (b) { filled = setIfNull("rq1", yi(b.TOTAL_OPERATE_INCOME)) || filled; filled = setIfNull("nq1", yi(b.PARENT_NETPROFIT)) || filled; filled = setIfNull("yq1", pct(b.SJLTZ)) || filled; }
    if (c) {
      filled = setIfNull("roeH1", pct(c.WEIGHTAVG_ROE)) || filled;
      filled = setIfNull("gm", pct(c.XSMLL)) || filled;
      filled = setIfNull("nd", dt(c.NOTICE_DATE)) || filled;
      filled = setIfNull("grH1", pct(c.YSTZ)) || filled;
    }
    // 自动 note（仅当原本为空）
    if (!f.note) {
      const parts = [];
      if (c) parts.push("26H1净利 " + (yi(c.PARENT_NETPROFIT) == null ? "—" : yi(c.PARENT_NETPROFIT) + "亿") +
        (pct(c.SJLTZ) != null ? "(同比" + (pct(c.SJLTZ) > 0 ? "+" : "") + pct(c.SJLTZ) + "%)" : ""));
      if (pct(c && c.WEIGHTAVG_ROE) != null) parts.push("ROE " + pct(c.WEIGHTAVG_ROE) + "%");
      if (pct(c && c.XSMLL) != null) parts.push("毛利率 " + pct(c.XSMLL) + "%");
      f.note = "自动抓取(东财)｜" + parts.join("｜");
    }
    if (!had) finNew++; else if (filled) finFill++;
    // H1 数据
    if (c) {
      const h1v = yi(c.PARENT_NETPROFIT);
      if (h1v != null) {
        const hadH1 = !!H1[code];
        if (!H1[code]) H1[code] = {};
        if (H1[code].h1 == null) {
          H1[code].h1 = h1v;
          const yoy = pct(c.SJLTZ);
          H1[code].h1note = "中报披露" + (yoy != null ? " " + (yoy > 0 ? "+" : "") + yoy + "%" : "");
          if (hadH1) h1Fill++; else h1New++;
        }
        if (H1[code].h1yoy == null) H1[code].h1yoy = pct(c.SJLTZ);   // 中报净利同比(%)
      }
    }
  });

  /* 4b 业绩预告兜底（★ 2026-10-12 用户拍板 B；**必读**的口径与理由见 docs/roadmap.md 2026-10-12 节）：只给没有 2026-06-30 中报行的池内标的补区间中值，拿不到不补；端点复用 `events_fetch.query`（唯一实现） */
  let ygFilled = 0;
  try { (await require("./events_fetch.js").query("RPT_PUBLIC_OP_NEWPREDICT", "SECURITY_CODE,REPORT_DATE,PREDICT_TYPE,PREDICT_AMT_LOWER,PREDICT_AMT_UPPER", "(REPORT_DATE='2026-06-30')")).forEach(r => { const c = String(r.SECURITY_CODE), lo = num(r.PREDICT_AMT_LOWER), hi = num(r.PREDICT_AMT_UPPER), mid = (lo != null && hi != null) ? (lo + hi) / 2 : (lo != null ? lo : hi); if (!nameMap[c] || mid == null || (H1[c] && H1[c].h1 != null)) return; H1[c] = H1[c] || {}; H1[c].h1 = Math.round(mid / 1e6) / 100; H1[c].h1note = "预告中值（未披露中报）· " + String(r.PREDICT_TYPE || "预告"); ygFilled++; }); } catch (e) { console.log("  ⚠ 业绩预告兜底失败（不影响中报口径）：" + e.message); }
  console.log("  h1 业绩预告兜底：补进 " + ygFilled + " 只（只补没有中报行的标的）");

  /* 统计 */
  const cov = o => POOL.filter(c => o[c]).length;
  console.log("\n[4/4] 合并结果（股票池 " + POOL.length + " 只）");
  console.log("  fin_data：旧 " + Object.keys(FIN_OLD).length + " → 新 " + cov(FIN) + " 只（新增 " + finNew + "，补空 " + finFill + "）");
  console.log("  h1_data ：旧 " + Object.keys(H1_OLD).length + " → 新 " + cov(H1) + " 只（新增 " + h1New + "，补空 " + h1Fill + "）");
  const fields = ["r25", "n25", "rq1", "nq1", "yq1", "roe", "roeH1", "gm", "nd", "grH1"];
  console.log("  字段覆盖：" + fields.map(k => k + " " + POOL.filter(c => FIN[c] && FIN[c][k] != null).length).join(" | "));
  if (miss.length) {
    console.log("  未取到数据的 " + miss.length + " 只（多为退市/停牌/非A股，见 fetch_fail.txt）");
    fs.writeFileSync(path.join(DATA, "fetch_fail.txt"), miss.join("\n"));
  }

  if (!APPLY) {
    console.log("\n未使用 --apply：文件未改动。确认后执行 node fetch_fin.js --apply");
    return;
  }

  /* ---------- 5. 写回（先备份） ---------- */
  /* ★ 2026-10-09：写**本地日**（`TZ.ymdLocal`）。原来用 `toISOString().slice(0,10)` = UTC 日 ⇒ 本地 00:00–08:00
   *   写出的"更新日"会早一天（文件里那句"由 fetch_fin.js 于 X 更新"是给人看的，也与其它产物口径不一致）。 */
  const stamp = require("../shared/tz.js").ymdLocal();
  ["fin_data.js", "h1_data.js"].forEach(f => {
    try { fs.copyFileSync(path.join(DIR, f), path.join(DIR, f + ".bak")); } catch (e) { /* 首次运行无旧文件 */ }
  });
  const num = v => (v == null ? "null" : v);
  const str = v => JSON.stringify(String(v == null ? "" : v));
  const finLines = Object.keys(FIN).sort().map(c => {
    const d = FIN[c];
    return `  "${c}": {r25:${num(d.r25)}, n25:${num(d.n25)}, rq1:${num(d.rq1)}, nq1:${num(d.nq1)}, yq1:${num(d.yq1)}, ` +
      `roe:${num(d.roe)}, roeH1:${num(d.roeH1)}, gm:${num(d.gm)}, grH1:${num(d.grH1)}, nd:${d.nd ? str(d.nd) : "null"}, ` +
      `mcap:${num(d.mcap)}, mcapDate:${str(d.mcapDate || "")}, note:${str(d.note || "")}}`;
  });
  const finHeader = "/**\n" +
    " * 产业链业绩快照（2025年报 + 26Q1 + 26H1，单位：亿元；由 fetch_fin.js 于 " + stamp + " 更新）\n" +
    " * 字段：r25=2025营收, n25=2025归母净利, rq1=26Q1营收, nq1=26Q1归母净利, yq1=26Q1净利同比(%)\n" +
    " *       roe=2025加权ROE(%), roeH1=26H1加权ROE(%), gm=26H1毛利率(%), grH1=26H1营收同比(%), nd=中报公告日\n" +
    " *       mcap=市值快照(亿), mcapDate=市值日期, note=亮点/风险（手工整理的条目优先保留原 note）\n" +
    " * 数据源：东财 datacenter RPT_LICO_FN_CPD（免费公开）\n" +
    " */\n";
  fs.writeFileSync(path.join(DATA, "fin_data.js"), finHeader + "const FIN = {\n" + finLines.join(",\n") + "\n};\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = FIN;\n" +
    "if (typeof window !== \"undefined\") window.FIN = FIN;\n");

  const h1Lines = Object.keys(H1).sort().map(c => {
    const d = H1[c];
    return `  "${c}": {h1:${num(d.h1)}, h1yoy:${num(d.h1yoy)}, h1note:${str(d.h1note || "")}}`;
  });
  fs.writeFileSync(path.join(DATA, "h1_data.js"),
    "/**\n * 2026年半年报/中报业绩数据（单位：亿元；由 fetch_fin.js 于 " + stamp + " 更新）\n" +
    " * h1=2026H1 归母净利；h1yoy=中报净利同比(%)；h1note=数据来源说明（中报披露=精确值）\n */\n" +
    "const H1 = {\n" + h1Lines.join(",\n") + "\n};\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = H1;\n" +
    "if (typeof window !== \"undefined\") window.H1 = H1;\n");
  console.log("\n--apply：已写回 fin_data.js（" + finLines.length + " 条）与 h1_data.js（" + h1Lines.length + " 条），旧文件备份为 .bak");
  console.log("请复核语法：node --check fin_data.js && node --check h1_data.js");
})().catch(e => { console.error("脚本异常:", e); process.exit(1); });
