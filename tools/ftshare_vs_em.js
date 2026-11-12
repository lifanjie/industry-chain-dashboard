#!/usr/bin/env node
/* =============================================================================
 * ftshare_vs_em.js — FTShare `eastmoney-stock-flow` 与东财 push2 的**逐字段对拍**（只读）
 *
 * 为什么要有它：`src/fetch/ftshare_flow.js` 的核心假设是"FTShare 那个接口就是东财同口径代理"。
 *   本工具把这条假设留成**可复跑的判据**：抽 N 只代码，同一天同时取两边，逐字段比
 *   `mainFlow↔f62` / `mainPct↔f184` / `xlFlow↔f66`，打印匹配数。
 *   实测基线（2026-11-12 收盘后）：**60/60/60 全等**（差 ≤1 元 / 0.01 个百分点）。
 *
 * ⚠ 只在**收盘后**跑：东财 `push2` 的 `f62` 是"当日累计"，盘中与收盘值不同；
 *   FTShare 的历史日是**收盘值**。盘中比对会得到"看着不一致"的假差异（脚本会先提示）。
 *
 * 用法：
 *   set -a; . ./.env; set +a
 *   node tools/ftshare_vs_em.js [--n=60] [--help]
 * 退出码：0=全等 / 1=有不一致（打印前几条）/ 2=参数或 Key 问题
 * ==========================================================================*/
"use strict";

const https = require("https");
const fs = require("fs");
const path = require("path");
const CF = require("../src/shared/cli_flags.js");
const FTF = require("../src/fetch/ftshare_flow.js");
const FTS = require("../src/fetch/ftshare_source.js");

const KNOWN = ["--n", "--help", "-h"];
const g = CF.apply(process.argv.slice(2), KNOWN, "用法：node tools/ftshare_vs_em.js [--n=60]（需要 FTSHARE_API_KEY；只在收盘后跑）");
if (g.exit !== null) process.exit(g.exit);
const N = Math.max(1, Math.min(500, parseInt(CF.value(process.argv.slice(2), "--n", "60"), 10) || 60));

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" }, timeout: 15000 }, r => {
      let b = ""; r.setEncoding("utf8"); r.on("data", c => b += c);
      r.on("end", () => { try { resolve(JSON.parse(b)); } catch (e) { reject(new Error("JSON 解析失败")); } });
    });
    req.on("error", reject); req.on("timeout", () => { req.destroy(); reject(new Error("超时")); });
  });
}

(async () => {
  if (!FTS.apiKey()) { console.error("✗ 缺 FTSHARE_API_KEY（先 `set -a; . ./.env; set +a`）"); process.exit(2); }
  const now = new Date();
  if (now.getHours() * 60 + now.getMinutes() < 15 * 60) console.log("⚠ 现在还没收盘：东财 f62 是当日累计值，比对可能出现假差异（此提示不影响退出码）");
  let day = require("../src/shared/tz.js").ymdLocal();
  let codes = [];
  try {
    const mk = JSON.parse(fs.readFileSync(path.join(require("../data_root.js").DATA, "market_latest.json"), "utf8"));
    codes = Object.keys(mk.stocks || {}).slice(0, N);
    if (mk.date) day = String(mk.date).replace(/\D/g, "").slice(0, 8);
  } catch (e) { console.error("✗ 读不到 market_latest.json（先跑一次快照）：" + e.message); process.exit(2); }
  if (!codes.length) { console.error("✗ market_latest.json 没有行"); process.exit(2); }

  console.log("[对拍] " + codes.length + " 只 · 数据日 " + day);
  const ft = await FTF.flowMap(day);
  if (!ft.ok) { console.error("✗ FTShare 取数失败：" + ft.error); process.exit(2); }
  const secids = codes.map(c => (/^[6]/.test(c) ? "1." : "0.") + c);
  const j = await getJson("https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f12,f14,f62,f184,f66&secids=" + secids.join(","));
  const diff = (j && j.data && j.data.diff) || [];
  if (!diff.length) { console.error("✗ 东财没有返回行（限流？稍后重试）"); process.exit(2); }

  let n = 0, m62 = 0, m184 = 0, m66 = 0;
  const bad = [];
  diff.forEach(r => {
    const f = ft.map[String(r.f12)]; if (!f) return;
    n++;
    const d62 = Math.abs((r.f62 == null ? NaN : +r.f62) - f.main);
    const d184 = Math.abs((r.f184 == null ? NaN : +r.f184) - (f.mainPct == null ? NaN : f.mainPct));
    const d66 = Math.abs((r.f66 == null ? NaN : +r.f66) - (f.xl == null ? NaN : f.xl));
    if (d62 <= 1) m62++;
    if (d184 <= 0.011) m184++;
    if (d66 <= 1) m66++;
    if (bad.length < 5 && (d62 > 1 || d184 > 0.011 || d66 > 1)) bad.push({ code: r.f12, em: { f62: r.f62, f184: r.f184, f66: r.f66 }, ft: { main: f.main, mainPct: f.mainPct, xl: f.xl } });
  });
  console.log("可比 " + n + " 只 · f62 " + m62 + "/" + n + " · f184 " + m184 + "/" + n + " · f66 " + m66 + "/" + n);
  if (bad.length) { console.log("不一致样例："); bad.forEach(x => console.log("  " + JSON.stringify(x))); }
  const ok = n > 0 && m62 === n && m184 === n && m66 === n;
  console.log(ok ? "✓ 三项全等（FTShare 是东财同口径代理）" : "✗ 存在不一致（不要把它当同口径替换）");
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error("✗ " + (e && e.message || e)); process.exit(2); });
