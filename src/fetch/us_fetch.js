#!/usr/bin/env node
/* =============================================================================
 * us_fetch.js — 美股/隔夜行情（Node 端专用；node_core 的隔夜环境层用它）
 *
 * 为什么单独成模块：上游抓取（新浪 hq.sinajs + Referer 防盗链 + GBK + 30s 缓存）
 * 与 futures_fetch.js 是同一套。写成独立模块是为了让「隔夜环境」这一层
 * **可注入假数据做离线测试**（fetchText 可注入），不必打网络。
 *
 * 数据源：新浪 hq.sinajs.cn/list=gb_<symbol>（与 /api/fx、/api/futures 同一套路）
 *
 * ★ 字段布局的**独立校验**（本项目对未验证布局有明确禁令：宁可不给，也不给错）：
 *   实测 gb_ 行 = 名称,现价,涨跌幅%,时间,涨跌额,开,高,低,52高,52低,量,...,[26]=昨收,...
 *   本模块不直接相信 f[2]：用 (f[1]/f[26]-1)*100 反算一遍，两者相差 > 0.15pp 就标 suspect
 *   并把该标的**排除出环境档位**（宁可不给）。
 *
 * 用法：node us_fetch.js            # 抓一遍并打印（自检布局）
 *       node us_fetch.js --json
 * 被 server.js 的 doNight（22:00 定时）调用。
 * ==========================================================================*/
"use strict";
const https = require("https");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const TTL = 30 * 1000;              // 30 秒缓存：同一轮里多处读只打一次
const MAX_CODES = 60;
const SUSPECT_PCT = 0.15;           // 反算涨跌幅与上游给的涨跌幅允许的最大差（pp）

/* 腾讯风格代码 → 新浪 gb_ 代码。指数要单列（新浪对指数用 $dji / $inx 这种写法） */
const SINA_SPECIAL = { usDJI: "gb_$dji", usIXIC: "gb_ixic", usINX: "gb_$inx", usNDX: "gb_ndx" };
function toSina(code) {
  if (SINA_SPECIAL[code]) return SINA_SPECIAL[code];
  if (/^us[A-Z.]+$/.test(code)) return "gb_" + code.slice(2).toLowerCase().replace(/\./g, "$");
  return null;                       // hk* / 其它：**本模块不管**（新浪港股是另一套布局，未验证）
}
function normalizeCodes(list) {
  const out = [], seen = {};
  (list || []).forEach(c => { const s = toSina(String(c || "")); if (s && !seen[s]) { seen[s] = 1; out.push([c, s]); } });
  return out.slice(0, MAX_CODES);
}

let cache = { t: 0, key: "", data: null };
function getBuf(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://finance.sina.com.cn/" }, timeout: 15000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      const bufs = []; r.on("data", c => bufs.push(c));
      r.on("end", () => resolve(Buffer.concat(bufs)));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("超时")));
  });
}
/* 只取 ASCII 数字，中文名 GBK 解不出也无所谓（名字用本地 US_DEFAULT 的中文标签） */
function parseText(text, pairs) {
  const out = {};
  pairs.forEach(([code, sina]) => {
    const m = text.match(new RegExp("hq_str_" + sina.replace(/\$/g, "\\$") + '="([^"]*)"'));
    if (!m) { out[code] = null; return; }
    const f = m[1].split(",");
    const last = parseFloat(f[1]), chgPct = parseFloat(f[2]), prev = parseFloat(f[26]);
    if (!isFinite(last) || !isFinite(chgPct)) { out[code] = null; return; }
    /* ★ 独立校验：用现价/昨收反算涨跌幅，与上游给的对比 */
    const calc = (isFinite(prev) && prev > 0) ? (last / prev - 1) * 100 : null;
    const diff = calc == null ? null : Math.abs(calc - chgPct);
    out[code] = { code: code, last: last, chgPct: chgPct, prevClose: isFinite(prev) ? prev : null,
      chgCalcPct: calc == null ? null : Math.round(calc * 100) / 100,
      diff: diff == null ? null : Math.round(diff * 1000) / 1000,
      suspect: diff != null && diff > SUSPECT_PCT, ts: String(f[3] || "") };
  });
  return out;
}
async function fetchQuotes(codes, opts) {
  const o = opts || {};
  const pairs = normalizeCodes(codes);
  if (!pairs.length) return { quotes: {}, error: "无可用代码（本模块只处理 us* 代码）" };
  const key = pairs.map(p => p[1]).join(",");
  const now = Date.now();
  if (!o.noCache && cache.data && cache.key === key && now - cache.t < TTL) return { quotes: cache.data, cached: true };
  const fetchText = o.fetchText || (async (url) => (await getBuf(url)).toString("latin1"));
  const url = "https://hq.sinajs.cn/list=" + pairs.map(p => p[1]).join(",");
  try {
    const text = await fetchText(url);
    const quotes = parseText(text, pairs);
    cache = { t: now, key: key, data: quotes };
    return { quotes: quotes, url: url };
  } catch (e) { return { quotes: {}, error: e.message, url: url }; }
}
module.exports = { fetchQuotes, normalizeCodes, parseText, toSina, TTL, MAX_CODES, SUSPECT_PCT };

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--json", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/us_fetch.js [--json]"); if (_g.exit !== null) process.exit(_g.exit);
  const CODES = ["usDJI", "usIXIC", "usINX", "usNDX", "usNVDA", "usAMD", "usTSM"];
  fetchQuotes(CODES, {}).then(r => {
    if (r.error) { console.error("[us] " + r.error); process.exit(1); }
    if (process.argv.indexOf("--json") >= 0) { console.log(JSON.stringify(r.quotes, null, 1)); return; }
    Object.keys(r.quotes).forEach(c => {
      const q = r.quotes[c];
      console.log((q ? (q.last + "").padStart(12) + "  " + (q.chgPct > 0 ? "+" : "") + q.chgPct + "%" +
        "  反算 " + q.chgCalcPct + "%  差 " + q.diff + (q.suspect ? "  ⚠suspect" : "") + "  " + q.ts : "—").padStart(0) + "  " + c);
    });
    console.log("\n[us] " + Object.keys(r.quotes).filter(c => r.quotes[c]).length + "/" + CODES.length +
      " 可用，suspect " + Object.keys(r.quotes).filter(c => r.quotes[c] && r.quotes[c].suspect).length + " 个");
  }).catch(e => { console.error("[us] 异常：" + e.message); process.exit(1); });
}
