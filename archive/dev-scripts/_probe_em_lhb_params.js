/* 一次性：调东财龙虎榜端点参数（只读）
 * 用法：node archive/dev-scripts/_probe_em_lhb_params.js
 */
"use strict";
const https = require("https");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const get = url => new Promise(res => {
  const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://data.eastmoney.com/" }, timeout: 15000 }, r => {
    let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => res(d));
  });
  req.on("error", e => res("")); req.on("timeout", () => { req.destroy(); res(""); });
});
const DAY = "2026-10-09";
const REPORTS = ["RPT_DAILYBILLBOARD_DETAILSNEW", "RPT_BILLBOARD_DAILYDETAILSBUY", "RPT_ORGANIZATION_TRADE_DETAILS", "RPT_DAILYBILLBOARD_DETAILS"];
(async () => {
  for (const rn of REPORTS) {
    for (const filt of ["(TRADE_DATE='" + DAY + "')", "(TRADE_DATE%3D%27" + DAY + "%27)", ""]) {
      const url = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=" + rn +
        "&columns=ALL&pageSize=50&pageNumber=1&sortColumns=NET_BUY_AMT&sortTypes=-1" + (filt ? "&filter=" + filt : "");
      const b = await get(url);
      let n = "?", note = "";
      try { const j = JSON.parse(b); n = j.result ? j.result.data.length : 0; if (j.result && j.result.data[0]) note = Object.keys(j.result.data[0]).slice(0, 6).join(","); }
      catch (e) { note = "解析失败"; }
      console.log(rn.padEnd(36) + " filter=" + (filt ? "有" : "无").padEnd(3) + " ⇒ 条数 " + String(n).padEnd(4) + " " + note + (n === 0 && b.length < 200 ? " · " + b.slice(0, 80) : ""));
    }
  }
})();
