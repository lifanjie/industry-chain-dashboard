#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * character_fetch.js — 计算股性（三窗口：30/60/120 日；数据源：东财优先 → 腾讯 → 新浪）
 *
 * 为什么三个窗口：
 *   30 日  = 当期活跃度 / 新题材雷达（能抓到刚启动的题材）
 *   60 日  = 主口径（与 120 日秩相关 0.953、Top30 重合 70%，最稳）
 *   120 日 = 结构弹性（前期活跃度，识别"缩量蓄势"的票）
 *   一次请求同时算三个窗口，零额外成本；另给 w = 三个窗口中排名进入前 120 的个数（稳定性）
 *   实测依据见 character_window_report.md
 *
 * 数据源策略（逐级降级）：
 *   ① 东财 push2his 日K（多节点轮询）—— 含 振幅/涨跌幅/换手率，股性用 5 项公式
 *        · 连续失败 8 次触发熔断，本轮剩余标的直接走降级源（避免整轮卡在超时上）
 *   ② 腾讯 proxy.finance.qq.com newfqkline 日K(前复权) —— 含 换手率，5 项公式
 *   ③ 新浪 money.finance.sina.com.cn KLineData —— 仅 OHLCV，无换手率，4 项公式
 *
 * 股性评分：
 *   5 项（东财/腾讯）：σ×3 + 平均振幅×1.5 + 平均换手×0.8 + 大涨次数(≥7%)×2 + 涨停次数×3
 *   4 项（新浪）    ：σ×3 + 平均振幅×1.5 + 大涨次数(≥7%)×2 + 涨停次数×3
 *
 * 用法：
 *   node character_fetch.js                # 主口径 60 日（同时输出 s30/s60/s120）
 *   node character_fetch.js --days 30       # 主口径改为 30 日
 *   node character_fetch.js --limit 20      # 只抓前 20 只（调试）
 *   node character_fetch.js --conc 8        # 并发数（默认 4）
 *   node character_fetch.js --out character_60.js   # 写到别的文件（多窗口对比用）
 *   node character_fetch.js --src em|tx|sina   # 强制只用某个源（调试）
 *
 * 输出：character_data.js（看板"股性"列数据源）+ character_fail.txt
 * 保护：若本轮 0 只成功，不覆盖已有 character_data.js；部分成功则与已有文件合并
 * ==========================================================================*/
"use strict";
if (require.main === module) require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env"));

const TZ = require("../shared/tz.js");
const fs = require("fs");
const https = require("https");
const http = require("http");
const vm = require("vm");
const path = require("path");
const LuYear = require("../core/lu_year.js");   /* ★ 近一年涨停次数的**唯一实现**（同一个判定函数、同一个 limitOf） */

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const getArg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const WINDOWS = [30, 60, 120];              // 始终计算的三窗口
const DAYS = getArg("--days", 60);           // 主口径窗口
const FETCH_N = Math.max(WINDOWS[WINDOWS.length - 1] + 10, DAYS + 20, LuYear.WIN + 16);   // 单次抓取行数（★ 含「近一年涨停次数」的 244 日窗口）
const LIMIT = getArg("--limit", 0);
const CONC = getArg("--conc", 4);
const OUT_NAME = args.indexOf("--out") >= 0 ? args[args.indexOf("--out") + 1] : "character_data.js";
const FORCE_SRC = args.indexOf("--src") >= 0 ? args[args.indexOf("--src") + 1] : null;
/* ★ N291：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**停住。与 `src/fetch/*` 同规矩：闸门必须在 `require.main` 块内（本文件被收盘链之外的脚本 require 时，别拿父进程的 argv 判）。 */
const KNOWN = ["--days", "--limit", "--conc", "--out", "--src", "--help", "-h"];
if (require.main === module) { const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/character_fetch.js [--days N] [--limit N] [--conc N] [--out F] [--src S]"); if (_g.exit !== null) process.exit(_g.exit); }
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 1. 标的列表（presets 去重） ---------- */
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
  ; this.__list = [];
  for (const k of Object.keys(PRESETS))
    PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name, preset: k }));
`, sandbox);
const seen = {}, list = [];
(sandbox.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; list.push(x); } });
const targets = LIMIT ? list.slice(0, LIMIT) : list;
console.log("[fetch] 标的 " + targets.length + " 只；主口径 " + DAYS + " 日，同时输出 " + WINDOWS.join("/") + " 日三窗口（单次抓取 " + FETCH_N + " 行）");

/* ---------- 2. 通用 GET ---------- */
function httpGet(url, opts) {
  return new Promise(resolve => {
    const o = opts || {};
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, { headers: o.headers || { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" }, timeout: o.timeout || 12000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return resolve(null); }
      let buf = [];
      r.on("data", c => buf.push(c));
      r.on("end", () => resolve({ buf: Buffer.concat(buf), status: r.statusCode }));
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}
async function retry(fn, times) {
  for (let i = 0; i < (times || 2); i++) {
    const r = await fn();
    if (r) return r;
    await sleep(300);
  }
  return null;
}
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };

/* ---------- 3. 源① 东财日K（多节点轮询） ---------- */
const EM_HOSTS = ["push2his.eastmoney.com", "1.push2his.eastmoney.com", "82.push2his.eastmoney.com", "7.push2his.eastmoney.com"];
let emHostIdx = 0, emFailStreak = 0, emDisabled = FORCE_SRC === "tx" || FORCE_SRC === "sina";
function emUrl(code, beg) {
  const secid = MO.secidOf(code);
  return "/api/qt/stock/kline/get?secid=" + secid + "&klt=101&fqt=1&beg=" + beg + "&end=20500101" +
    "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61";
}
function fetchKlineEM(code, beg) {
  return retry(async () => {
    const host = EM_HOSTS[emHostIdx++ % EM_HOSTS.length];
    const r = await httpGet("https://" + host + emUrl(code, beg));
    if (!r) return null;
    try {
      const j = JSON.parse(r.buf.toString("utf8"));
      const kl = j && j.data && j.data.klines;
      if (!Array.isArray(kl) || kl.length < 5) return null;
      // 行: 日期,开,收,高,低,量,额,振幅,涨跌幅,涨跌额,换手率
      const rows = kl.map(s => String(s).split(",")).map(f => ({
        date: f[0], open: num(f[1]), close: num(f[2]), high: num(f[3]), low: num(f[4]),
        amp: num(f[7]), chg: num(f[8]), to: num(f[10])
      })).filter(x => x.date && x.close != null);
      if (rows.length < 6) return null;
      return { src: "eastmoney", rows: rows };
    } catch (e) { return null; }
  }, 2);
}

/* 市场前缀（含北证）的唯一实现：`src/shared/market_of.js`（原 6 处拷贝已漂移，2026-10-08 收敛）。
 * 北证实测：920961 用 sz 前缀空、bj 前缀正常返回。 */
const MO = require("../shared/market_of.js"); const mktOf = MO.prefixOf;   /* ★ C2：secid 也走唯一实现 */

/* ---------- 4. 源② 腾讯日K（前复权，含换手率/成交额） ---------- */
// 返回数组元素: [日期, 开, 收, 高, 低, 量(手), {}, 换手率%, 成交额(万), ...]  —— 顺序与旧 fqkline 一致
function fetchKlineTX(code, want) {
  const symbol = mktOf(code) + code;
  const n = Math.max(want + 10, 60);
  const url = "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" +
    symbol + ",day,,," + n + ",qfq";
  return retry(async () => {
    const r = await httpGet(url, { headers: { "User-Agent": UA, Referer: "https://gu.qq.com/" } });
    if (!r) return null;
    try {
      const j = JSON.parse(r.buf.toString("utf8"));
      const node = j && j.data && j.data[symbol];
      const kl = node && (node.qfqday || node.day);
      if (!Array.isArray(kl) || kl.length < 5) return null;
      const rows = kl.map(x => {
        const f = Array.isArray(x) ? x : String(x).split(",");
        return { date: f[0], open: num(f[1]), close: num(f[2]), high: num(f[3]), low: num(f[4]), to: num(f[7]) };
      }).filter(x => x.date && x.close != null);
      if (rows.length < 6) return null;
      return { src: "tencent", rows: rows };
    } catch (e) { return null; }
  }, 2);
}

/* ---------- 5. 源③ 新浪日K（仅 OHLCV，无换手率） ---------- */
function fetchKlineSina(code, want) {
  const symbol = mktOf(code) + code;
  const url = "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=" +
    symbol + "&scale=240&ma=no&datalen=" + Math.max(want + 10, 60);
  return retry(async () => {
    const r = await httpGet(url, { headers: { "User-Agent": UA, Referer: "https://finance.sina.com.cn/" } });
    if (!r) return null;
    try {
      const j = JSON.parse(r.buf.toString("utf8"));
      if (!Array.isArray(j) || j.length < 5) return null;
      const rows = j.map(x => ({
        date: x.day, close: num(x.close), high: num(x.high), low: num(x.low), to: null
      })).filter(x => x.date && x.close != null);
      if (rows.length < 6) return null;
      return { src: "sina", rows: rows };
    } catch (e) { return null; }
  }, 2);
}

/* ---------- 6. 统一抓取（逐级降级） ---------- */
function fmtDate(d) { return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0"); }
const LONGEST = Math.max.apply(null, WINDOWS.concat([DAYS, LuYear.WIN]));
const BEG = fmtDate(new Date(Date.now() - Math.ceil(LONGEST * 1.8) * 86400000));

async function fetchOne(code) {
  const acad = !FORCE_SRC && await require("./academic_data.js").bars(code, 6, true);
  if (acad) return { src: "academic", rows: acad.map(r => ({ date: r.d, open: r.o, close: r.c, high: r.h, low: r.l, to: r.tr })) };
  const only = FORCE_SRC;
  if (only) {
    if (only === "em") return await fetchKlineEM(code, BEG);
    if (only === "tx") return await fetchKlineTX(code, FETCH_N);
    if (only === "sina") return await fetchKlineSina(code, FETCH_N);
  }
  if (!emDisabled) {
    const em = await fetchKlineEM(code, BEG);
    if (em) { emFailStreak = 0; return em; }
    if (++emFailStreak === 8) console.log("  [源] 东财连续失败 8 次，本轮剩余标的改用降级源（腾讯→新浪）");
    if (emFailStreak >= 8) emDisabled = true;
  }
  const tx = await fetchKlineTX(code, FETCH_N);
  if (tx) return tx;
  const sina = await fetchKlineSina(code, FETCH_N);
  if (sina) return sina;
  return null;
}

/* ---------- 7. 由日K序列算日涨跌/振幅/换手 ---------- */
function buildDays(rows, want) {
  const use = rows.slice(-(want + 1));
  const days = [];
  for (let i = 1; i < use.length; i++) {
    const prev = use[i - 1], cur = use[i];
    if (!prev || prev.close == null || cur.close == null) continue;
    const chg = cur.chg != null ? cur.chg : (cur.close - prev.close) / prev.close * 100;
    let amp = cur.amp != null ? cur.amp : null;
    if (amp == null && cur.high != null && cur.low != null) amp = (cur.high - cur.low) / prev.close * 100;
    days.push({ chg: chg, amp: amp, to: cur.to != null ? cur.to : null });
  }
  return days.filter(x => x.chg != null && !isNaN(x.chg)).slice(-want);
}

/* 单个窗口的股性评分（样本不足返回 null） */
function scoreWindow(rows, want) {
  const days = buildDays(rows, want);
  if (days.length < Math.min(5, Math.max(3, Math.floor(want * 0.6)))) return null;
  const n = days.length;
  const avg = days.reduce((a, x) => a + x.chg, 0) / n;
  const sigma = Math.sqrt(days.reduce((a, x) => a + Math.pow(x.chg - avg, 2), 0) / n);
  const ampsOk = days.filter(x => x.amp != null && !isNaN(x.amp));
  const avgAmp = ampsOk.length ? ampsOk.reduce((a, x) => a + x.amp, 0) / ampsOk.length : 0;
  const tos = days.filter(x => x.to != null && !isNaN(x.to));
  const avgTo = tos.length >= Math.max(3, n * 0.6) ? tos.reduce((a, x) => a + x.to, 0) / tos.length : null;
  const big = days.filter(x => Math.abs(x.chg) >= 7).length;
  const lu = days.filter(x => x.chg >= 9.5).length;
  const cum = days.reduce((a, x) => a + x.chg, 0);
  const s = sigma * 3 + avgAmp * 1.5 + (avgTo != null ? avgTo * 0.8 : 0) + big * 2 + lu * 3;
  return {
    s: Math.round(s * 10) / 10, sigma: Math.round(sigma * 100) / 100,
    amp: Math.round(avgAmp * 100) / 100,
    to: avgTo != null ? Math.round(avgTo * 100) / 100 : null,
    big: big, lu: lu, cum: Math.round(cum * 10) / 10, days: n
  };
}

/* ---------- 8. 并发抓取 + 计算（一次请求算三窗口） ---------- */
const result = {};
const srcStat = { academic: 0, eastmoney: 0, tencent: 0, sina: 0 };
let ok = 0, fail = [];
let idx = 0;
async function worker() {
  while (idx < targets.length) {
    const t = targets[idx++];
    const got = await fetchOne(t.code);
    await sleep(90 + Math.floor(Math.random() * 80));
    if (!got) { fail.push(t.code + " " + t.name); continue; }
    const main = scoreWindow(got.rows, DAYS);
    if (!main) { fail.push(t.code + " " + t.name + "(样本不足)"); continue; }
    const row = { name: t.name, preset: t.preset, src: got.src };
    WINDOWS.forEach(w => { const r = scoreWindow(got.rows, w); row["s" + w] = r ? r.s : null; });
    /* ★ 近一年涨停次数：**同一个实现**（`lu_year.count`，按该股涨跌停幅度判）；窗口不足（新股/停牌缺口）⇒ null */
    const luY = LuYear.count({ [t.code]: { c: got.rows.map(r => r.close) } }, t.code, got.rows.length - 1);
    Object.assign(row, { s: main.s, sigma: main.sigma, amp: main.amp, to: main.to, big: main.big, lu: main.lu, cum: main.cum, days: main.days, lu244: luY ? luY.n : null });
    result[t.code] = row;
    srcStat[got.src]++;
    ok++;
    if (idx % 50 === 0 || idx === targets.length) console.log("  进度 " + idx + "/" + targets.length + " 成功 " + ok + " 失败 " + fail.length);
  }
}

/* 稳定性 w：三个窗口中有几个排名进入前 120（≈全库前 15%） */
function markStability(res) {
  const ranks = {};
  WINDOWS.forEach(w => {
    const key = "s" + w;
    const ks = Object.keys(res).filter(c => res[c][key] != null).sort((a, b) => res[b][key] - res[a][key]);
    ranks[w] = {};
    ks.forEach((c, i) => { ranks[w][c] = i + 1; });
  });
  const LIMIT_RANK = 120;
  Object.keys(res).forEach(c => {
    res[c].w = WINDOWS.filter(w => ranks[w][c] && ranks[w][c] <= LIMIT_RANK).length;
  });
}

(async () => {
  console.log("[fetch] 开始抓取（并发 " + CONC + (FORCE_SRC ? "，强制源 " + FORCE_SRC : "") + "）…");
  await Promise.all(Array.from({ length: CONC }, worker));

  const outPath = path.join(DIR, OUT_NAME);
  /* 保护①：本轮 0 成功 → 不覆盖 */
  if (!Object.keys(result).length) {
    console.log("[fetch] ⚠️ 无数据，未覆盖 " + OUT_NAME + "（保护已有文件）");
    process.exit(1);
  }
  /* 保护②：与已有文件合并 —— 本轮抓到的覆盖，未抓到的保留（避免局部运行/部分失败丢数据） */
  let prev = {};
  try { delete require.cache[require.resolve(outPath)]; prev = require(outPath) || {}; } catch (e) { prev = {}; }
  const prevKeys = Object.keys(prev);
  let kept = 0;
  prevKeys.forEach(c => { if (!result[c]) { result[c] = prev[c]; kept++; } });
  markStability(result);
  const keys = Object.keys(result).sort();
  if (kept) console.log("[fetch] 合并已有数据：保留 " + kept + " 只旧记录（本轮未抓到），合计 " + keys.length + " 只");
  const lines = keys.map(c => {
    const d = result[c];
    const f = k => (d[k] === undefined || d[k] === null) ? "null" : d[k];
    return `  "${c}":{s:${f("s")},s30:${f("s30")},s60:${f("s60")},s120:${f("s120")},sigma:${f("sigma")},amp:${f("amp")},to:${f("to")},big:${f("big")},lu:${f("lu")},cum:${f("cum")},days:${f("days")},w:${f("w")},lu244:${f("lu244")}}`;
  });
  const toCount = keys.filter(c => result[c].to != null).length;
  const w3 = keys.filter(c => result[c].w === 3).length;
  const w1 = keys.filter(c => result[c].w === 1).length;
  const header = "/* character_data.js — 股性指标（由 character_fetch.js 于 " + TZ.isoLocal() +
    " 生成；主口径 " + DAYS + " 日，三窗口 " + WINDOWS.join("/") + " 日；数据源 东财 " + srcStat.eastmoney + " / 腾讯 " + srcStat.tencent +
    " / 新浪 " + srcStat.sina + " 只，含换手率 " + toCount + " 只；三窗口一致 " + w3 + " 只 / 仅单窗口 " + w1 + " 只）\n" +
    " * 字段：s=主口径股性(" + DAYS + "日) s30/s60/s120=各窗口股性 w=三窗口中排名进前120的个数(3=三窗口都活跃)\n" +
    " *       sigma=日均波动% amp=平均振幅% to=平均换手%(无换手率源为null) big=大涨次数(≥7%) lu=涨停次数 cum=区间累计涨跌% days=主口径样本天数\n" +
    " *       lu244=近一年(244 交易日)收盘涨停次数（按该股涨跌停幅度判：创业板/科创板 20%、其余 10%；窗口不足为 null）\n" +
    " *       hs/hd=历史快照版评分/样本天数（由 character.js 从 history/ 补写，可与主口径交叉验证） */\n";
  fs.writeFileSync(outPath, header + "const CHARACTER = {\n" + lines.join(",\n") + "\n};\n" +
    "if (typeof window !== \"undefined\") window.CHARACTER = CHARACTER;\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = CHARACTER;\n");
  if (fail.length) fs.writeFileSync(path.join(DIR, "character_fail.txt"), fail.join("\n"));
  console.log("\n[fetch] 完成：成功 " + ok + " 只（东财 " + srcStat.eastmoney + " / 腾讯 " + srcStat.tencent + " / 新浪 " + srcStat.sina + "）/ 失败 " + fail.length + " 只");
  console.log("[fetch] 三窗口一致(w=3) " + w3 + " 只 | 仅单窗口活跃(w=1) " + w1 + " 只");
  if (emDisabled && srcStat.eastmoney === 0 && !FORCE_SRC) console.log("[fetch] 注：本轮东财 K 线接口不可达（socket hang up），已全程降级到腾讯/新浪");
  console.log("[fetch] → " + outPath + "（主口径 " + DAYS + " 日，含换手率 " + toCount + " 只）");
})();
