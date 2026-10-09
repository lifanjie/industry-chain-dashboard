/* 一次性：取东财龙虎榜（机构榜 RPT_ORGANIZATION_TRADE_DETAILS）全量并列出字段（只读）
 * 用法：node archive/dev-scripts/_probe_em_lhb_fields.js [日期 YYYY-MM-DD]
 */
"use strict";
const https = require("https");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const get = url => new Promise(res => {
  const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://data.eastmoney.com/" }, timeout: 20000 }, r => {
    let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => res(d));
  });
  req.on("error", () => res("")); req.on("timeout", () => { req.destroy(); res(""); });
});
(async () => {
  const day = process.argv[2] || "2026-10-09";
  const url = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ORGANIZATION_TRADE_DETAILS" +
    "&columns=ALL&pageSize=500&pageNumber=1&filter=(TRADE_DATE='" + day + "')";
  const b = await get(url);
  const j = JSON.parse(b || "{}");
  const data = ((j.result || {}).data) || [];
  console.log("日期 " + day + " ⇒ 条数 " + data.length + " · success=" + j.success + (j.message ? " · msg=" + j.message : ""));
  if (data.length) {
    console.log("\n字段：" + Object.keys(data[0]).join(", "));
    console.log("\n前 5 条（挑关键字段）：");
    data.slice(0, 5).forEach(x => console.log("  " + JSON.stringify({ code: x.SECURITY_CODE, name: x.SECURITY_NAME_ABBR, close: x.CLOSE_PRICE, chg: x.CHANGE_RATE, netBuy: x.NET_BUY_AMT, buy: x.BUY_AMT, sell: x.SELL_AMT, org: x.ORG_NAME || x.OPERATEDEPT_NAME, date: x.TRADE_DATE })));
  } else {
    console.log("（空）原始前 200 字：" + b.slice(0, 200));
  }
})();
