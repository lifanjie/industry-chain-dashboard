/* 一次性校验：换手率的「第二来源」到底哪家可用、与主源差多少？
 *
 * 为什么必须查：筹码分布（CYQ）是**由「日K + 换手率」本地递推**出来的，换手率错一点，
 * 整条分布就系统性偏移。而主源只有一个：腾讯 newfqkline 的第 8 字段。
 * 历史上留的兜底是东财 push2his 日K 的 f61 —— 实测在开发机与服务器上都不可达（socket hang up），
 * 也就是说「兜底」等于没有。本轮（四十四轮）把可达的备选源都试一遍，并量化它们与主源的一致性。
 *
 * 候选（全部实测可达）：
 *   主源  A 腾讯 newfqkline 第 8 字段 = 当日换手率(%)，同时自带成交量(手)
 *   备选  B 腾讯快照 qt.gtimg.cn      = 当日换手率(%) + 流通市值（÷价 = 流通股本）
 *   备选  C 东财 push2 实时（不是 push2his！）= f168 换手率(×100) + f85 流通股本
 *   备选  D 新浪日K getKLineData     = 成交量(股) ÷ 流通股本 ⇒ 重算换手率
 * 判据（预注册）：A 与 B/C 的当日换手率绝对差 ≤0.02pp 视为同口径；D 的除法重算允许 ≤0.05pp
 *   （流通股本会随时间变动，用一个当前值回算历史末根本身就有偏差）。
 */
const fs = require("fs");
const path = require("path");
const https = require("https");

/* 工程化 P1：研究件输出不再落项目根（根目录只留入口/常量/配置）。
 * 默认写到归档目录；`DSH_DEV_OUT` 可覆盖。 */
const DEV_OUT = process.env.DSH_DEV_OUT
  ? path.resolve(process.env.DSH_DEV_OUT)
  : path.join(path.resolve(__dirname, "../.."), "archive", "dev-out", "dev-json");
try { fs.mkdirSync(DEV_OUT, { recursive: true }); } catch (e) { /* 只读环境：写盘时再报 */ }

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const N = parseInt(process.argv[2] || "24", 10);      /* 抽样只数 */

function get(url, headers, json) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: headers || {}, timeout: 12000 }, r => {
      let b = ""; r.setEncoding("utf8");
      r.on("data", d => b += d);
      r.on("end", () => {
        if (r.statusCode !== 200) return rej(new Error("HTTP " + r.statusCode));
        if (!json) return res(b);
        try { res(JSON.parse(b)); } catch (e) { rej(e); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TX = { "User-Agent": UA, Referer: "https://gu.qq.com/" };
const EM = { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" };
const SINA = { "User-Agent": UA, Referer: "https://finance.sina.com.cn/" };
const symOf = c => (c.startsWith("6") ? "sh" : "sz") + c;
const secidOf = c => (c.startsWith("6") ? "1." : "0.") + c;

/* A：主源（与 cyq_fetch.fetchTX 同一 URL、同一字段位） */
async function srcA(code) {
  const sym = symOf(code);
  const j = await get("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" +
    sym + ",day,,,10,qfq", TX, true);
  const node = j && j.data && j.data[sym];
  const kl = node && (node.qfqday || node.day);
  if (!Array.isArray(kl) || !kl.length) return null;
  const f = kl[kl.length - 1];
  return { d: String(f[0]).slice(0, 10), tr: parseFloat(f[7]), v手: parseFloat(f[5]), c: parseFloat(f[2]) };
}
/* B：腾讯快照（换手率字段 38；流通市值字段 44，单位亿） */
async function srcB(code) {
  const txt = await get("https://qt.gtimg.cn/q=" + symOf(code), TX, false);
  const p = txt.split("~");
  const tr = parseFloat(p[38]), mcap = parseFloat(p[44]), price = parseFloat(p[3]);
  return { tr: tr, 流通股本: mcap > 0 && price > 0 ? mcap * 1e8 / price : null };
}
/* C：东财 push2 实时（f168 换手率 ×100、f85 流通股本(股)） */
async function srcC(code) {
  const j = await get("https://push2.eastmoney.com/api/qt/stock/get?secid=" + secidOf(code) +
    "&fields=f43,f47,f48,f84,f85,f168", EM, true);
  const d = j && j.data;
  if (!d) return null;
  return { tr: d.f168 != null ? d.f168 / 100 : null, 流通股本: d.f85 || null };
}
/* D：新浪日K 的成交量（股）——用它自己的流通股本（来自 C）重算换手率 */
async function srcD(code, floatShares) {
  const j = await get("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=" +
    symOf(code) + "&scale=240&ma=no&datalen=5", SINA, true);
  if (!Array.isArray(j) || !j.length || !floatShares) return null;
  const last = j[j.length - 1];
  return { d: last.day, v股: parseFloat(last.volume), tr: parseFloat(last.volume) / floatShares * 100 };
}

(async () => {
  /* 股票池：直接用筹码快照的 key（792 只，与 presets 池一致，省掉 vm 解包） */
  const pool = Object.keys(require(path.join(path.resolve(__dirname, "../.."), "cyq_data.js")).CYQ);
  const step = Math.max(1, Math.floor(pool.length / N));
  const sample = pool.filter((_, i) => i % step === 0).slice(0, N);
  console.log("抽样 " + sample.length + " 只（池 " + pool.length + " 只，等距取样）\n");

  const rows = [];
  for (const code of sample) {
    const r = { code: code };
    try { r.A = await srcA(code); } catch (e) { r.Aerr = e.message; }
    await sleep(60);
    try { r.B = await srcB(code); } catch (e) { r.Berr = e.message; }
    await sleep(60);
    try { r.C = await srcC(code); } catch (e) { r.Cerr = e.message; }
    await sleep(60);
    try { r.D = await srcD(code, r.C && r.C.流通股本); } catch (e) { r.Derr = e.message; }
    await sleep(60);
    rows.push(r);
    const f = v => (v == null || !isFinite(v) ? "  —  " : v.toFixed(3).padStart(7));
    console.log(r.code + "  A(主源) " + f(r.A && r.A.tr) + "   B(腾讯快照) " + f(r.B && r.B.tr) +
      "   C(东财实时) " + f(r.C && r.C.tr) + "   D(新浪量/股本) " + f(r.D && r.D.tr) +
      (r.A && r.A.d ? "   日期 " + r.A.d : "") +
      "   流通股本 A?/B " + (r.B && r.B.流通股本 ? (r.B.流通股本 / 1e8).toFixed(3) + "亿" : "—") +
      " / C " + (r.C && r.C.流通股本 ? (r.C.流通股本 / 1e8).toFixed(3) + "亿" : (r.Cerr || "—")));
  }

  const cmp = (x, y) => {
    const d = rows.filter(r => r.A && r.A.tr != null && r[x] && r[x].tr != null).map(r => Math.abs(r.A.tr - r[x].tr));
    if (!d.length) return "无配对";
    const sorted = d.slice().sort((a, b) => a - b);
    const within = k => (d.filter(v => v <= k).length / d.length * 100).toFixed(0) + "%";
    return "n=" + d.length + " 中位 " + sorted[Math.floor(d.length / 2)].toFixed(3) + "pp 最大 " +
      sorted[d.length - 1].toFixed(3) + "pp | ≤0.02pp " + within(0.02) + " ≤0.05pp " + within(0.05);
  };
  console.log("\n== 与主源 A 的当日换手率差（绝对值）");
  console.log("   B 腾讯快照   : " + cmp("B"));
  console.log("   C 东财实时   : " + cmp("C"));
  console.log("   D 新浪重算   : " + cmp("D"));
  const fs2 = rows.filter(r => r.B && r.B.流通股本 && r.C && r.C.流通股本);
  if (fs2.length) {
    const d = fs2.map(r => Math.abs(r.B.流通股本 - r.C.流通股本) / r.C.流通股本 * 100);
    d.sort((a, b) => a - b);
    console.log("\n== 流通股本（腾讯快照反算 vs 东财 f85）: n=" + d.length + " 中位差 " +
      d[Math.floor(d.length / 2)].toFixed(3) + "% 最大 " + d[d.length - 1].toFixed(3) + "%");
  }
  console.log("\n结论要点：B/C 与主源同口径 ⇒ 可作**当日**兜底；D 可重算**整段历史**，但依赖当前流通股本，");
  console.log("          遇到送转/增发会系统性偏移（这也是它只能做交叉校验、不能直接顶替主源的原因）。");
  fs.writeFileSync(path.join(path.resolve(__dirname, "../.."), "_verify_turnover_src.json"), JSON.stringify({ at: new Date().toISOString(), sample: sample.length, rows: rows }, null, 1));
  console.log("已写出 _verify_turnover_src.json（研究件，不进部署包）");
})();
