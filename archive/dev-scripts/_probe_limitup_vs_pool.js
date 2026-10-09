/* 一次性：今日涨停池 × 股票池 对拍 + 池外标的按补池口径量（只读）
 * 用法：node archive/dev-scripts/_probe_limitup_vs_pool.js
 */
"use strict";
const https = require("https"), fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const get = (url, headers) => new Promise(res => {
  const req = https.get(url, { headers: Object.assign({ "User-Agent": UA }, headers || {}), timeout: 15000 }, r => {
    let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => res(d));
  });
  req.on("error", e => res("")); req.on("timeout", () => { req.destroy(); res(""); });
});
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8") + "; this.__P=PRESETS;", sb);
const pool = {}; Object.keys(sb.__P).forEach(k => (sb.__P[k].stocks || []).forEach(s => { (pool[s.code] = pool[s.code] || []).push(k + "/" + (s.seg || "")); }));
const sym = c => require(path.join(ROOT, "src", "shared", "market_of.js")).symbolOf(c);   /* 唯一实现（含北证 92 段） */
(async () => {
  const day = fs.existsSync(path.join(ROOT, "data", "market_latest.json")) ? JSON.parse(fs.readFileSync(path.join(ROOT, "data", "market_latest.json"), "utf8")).date.replace(/-/g, "") : "20261009";
  const body = await get("https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=200&sort=fbt%3Aasc&date=" + day, { Referer: "https://quote.eastmoney.com/" });
  const pool2 = (JSON.parse(body).data || {}).pool || [];
  const inside = pool2.filter(x => pool[String(x.c)]);
  const outside = pool2.filter(x => !pool[String(x.c)]);
  console.log("涨停池 " + pool2.length + " 只 · **池内 " + inside.length + "** · **池外 " + outside.length + "**（日期 " + day + "）");
  console.log("\n池内的 " + inside.length + " 只（只更新数据、不加池）：");
  inside.forEach(x => console.log("  " + x.c + " " + String(x.n).padEnd(8) + " 连板 " + (x.lbc || 1) + " · 已属 " + pool[String(x.c)].join(",")));
  console.log("\n池外 " + outside.length + " 只（按补池口径量：非ST · 流通≥30亿 · 20日涨幅≥35%）：");
  for (const x of outside) {
    const code = String(x.c), mk = sym(code);
    const qt = await get("https://qt.gtimg.cn/q=" + mk, { Referer: "https://gu.qq.com/" });
    const f = (/v_([a-z]{2}\d{6})="([^"]*)"/.exec(qt) || [])[2];
    const arr = f ? f.split("~") : [];
    const name = arr[1] || x.n, fcap = parseFloat(arr[44]) || null;
    let gain20 = null, why = "";
    const k = JSON.parse((await get("https://web.ifzq.gtimg.cn/appstock/app/kline/kline?param=" + mk + ",day,,,90", { Referer: "https://gu.qq.com/" })) || "{}");
    const ks = (((k || {}).data || {})[mk] || {}).day || [];
    if (ks.length >= 21) gain20 = (parseFloat(ks[ks.length - 1][2]) / parseFloat(ks[ks.length - 21][2]) - 1) * 100;
    else {
      const s = JSON.parse((await get("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=" + mk + "&scale=240&ma=no&datalen=30", { Referer: "https://finance.sina.com.cn/" })) || "[]");
      if (Array.isArray(s) && s.length >= 21) gain20 = (parseFloat(s[s.length - 1].close) / parseFloat(s[s.length - 21].close) - 1) * 100;
      else why = "20日取不到(腾讯" + ks.length + "/新浪" + (Array.isArray(s) ? s.length : "?") + ")";
    }
    const st = /^\*?ST|退/.test(name);
    const v = why ? "**" + why + " ⇒ 不发言**" : st ? "剔(ST)" : !(fcap >= 30) ? "剔(流通" + (fcap == null ? "?" : fcap.toFixed(0)) + "亿)" : !(gain20 >= 35) ? "剔(20日" + gain20.toFixed(1) + "%)" : "**合格候选**";
    console.log("  " + code + " " + String(name).padEnd(8) + " 连板 " + (x.lbc || 1) + " · 封单 " + ((x.fund || 0) / 1e8).toFixed(2) + "亿 · 流通 " + (fcap == null ? "?" : fcap.toFixed(0)) + "亿 · 20日 " + (gain20 == null ? "?" : gain20.toFixed(1) + "%") + " ⇒ " + v);
    await new Promise(s => setTimeout(s, 100));
  }
})();
