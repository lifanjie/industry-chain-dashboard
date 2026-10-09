/* 一次性：取「今日涨停板」全名单（只读，东财公开接口）
 * 用法：node archive/dev-scripts/_probe_limitup_list.js
 */
"use strict";
const https = require("https");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const get = (url, headers) => new Promise((res, rej) => {
  const req = https.get(url, { headers: Object.assign({ "User-Agent": UA }, headers || {}), timeout: 15000 }, r => {
    let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => res({ code: r.statusCode, body: d }));
  });
  req.on("error", e => res({ err: e.code || e.message }));
  req.on("timeout", () => { req.destroy(); res({ err: "timeout" }); });
});
(async () => {
  /* 东财涨停板池：push2ex（公开行情接口，与 push2 同族） */
  const u = "https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=200&sort=fbt%3Aasc&date=20261009";
  const r = await get(u, { Referer: "https://quote.eastmoney.com/" });
  if (r.err) { console.log("东财 push2ex ⇒ **" + r.err + "**（与 push2 同族，本机被网络层封禁）"); return; }
  console.log("东财 push2ex ⇒ HTTP " + r.code + " · " + r.body.length + "B");
  try {
    const j = JSON.parse(r.body);
    const pool = ((j.data || {}).pool) || [];
    console.log("涨停池 " + pool.length + " 只（接口自报 " + ((j.data || {}).tc || "?") + " 家）");
    pool.slice(0, 40).forEach(x => console.log("  " + x.c + " " + x.n + " 涨幅 " + (x.zdp) + "% 封单 " + (x.fund / 1e8).toFixed(2) + "亿 首封 " + x.fbt + " 连板 " + (x.lbc || 1)));
  } catch (e) { console.log("解析失败：" + e.message + " · 前 200 字：" + r.body.slice(0, 200)); }
})();
