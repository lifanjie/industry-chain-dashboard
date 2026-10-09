/* 一次性：试东财公开的「涨停池 / 龙虎榜」端点能否直连（脚本要可复跑，就得有 HTTP 源）
 * 用法：node archive/dev-scripts/_probe_em_lhb_http.js
 */
"use strict";
const https = require("https");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const get = (url, headers) => new Promise(res => {
  const t0 = Date.now();
  const req = https.get(url, { headers: Object.assign({ "User-Agent": UA }, headers || {}), timeout: 15000 }, r => {
    let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => res({ code: r.statusCode, ms: Date.now() - t0, body: d }));
  });
  req.on("error", e => res({ err: e.code || e.message, ms: Date.now() - t0 }));
  req.on("timeout", () => { req.destroy(); res({ err: "timeout", ms: Date.now() - t0 }); });
});
const DAY = "20261009";
(async () => {
  const tries = [
    ["涨停池 push2ex", "https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=200&sort=fbt%3Aasc&date=" + DAY],
    ["龙虎榜 datacenter 明细", "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_DAILYBILLBOARD_DETAILSNEW&columns=ALL&pageSize=500&sortColumns=NET_BUY_AMT&sortTypes=-1&filter=(TRADE_DATE%3D%27" + DAY.slice(0, 4) + "-" + DAY.slice(4, 6) + "-" + DAY.slice(6, 8) + "%27)"],
    ["龙虎榜 机构榜(营业部)", "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ORGANIZATION_TRADE_DETAILS&columns=ALL&pageSize=500&sortColumns=NET_BUY_AMT&sortTypes=-1&filter=(TRADE_DATE%3D%27" + DAY.slice(0, 4) + "-" + DAY.slice(4, 6) + "-" + DAY.slice(6, 8) + "%27)"],
    ["涨停/跌停统计 push2ex", "https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=10&sort=fbt%3Aasc&date=" + DAY]
  ];
  for (const [name, url] of tries) {
    const r = await get(url, { Referer: "https://quote.eastmoney.com/" });
    if (r.err) { console.log("· " + name.padEnd(24) + "**" + r.err + "** · " + r.ms + "ms"); continue; }
    let n = "?";
    try { const j = JSON.parse(r.body); const d = j.data; n = Array.isArray(d) ? d.length : (d && d.pool ? d.pool.length : (d && d.result ? d.result.data.length : Object.keys(d || {}).length)); } catch (e) { n = "解析失败"; }
    console.log("· " + name.padEnd(24) + "HTTP " + r.code + " · " + r.body.length + "B · 条数 " + n + " · " + r.ms + "ms");
  }
})();
