/* 一次性探针：消息面候选源的**可达性**（不改仓库、不写数据）
 * 判据：能拿到 JSON 且条数 > 0 ⇒ 可用；否则如实打印 HTTP/错误。
 * 用法：node archive/dev-scripts/_probe_news_20261008.js
 */
"use strict";
const https = require("https");
function get(u, h) {
  return new Promise(r => {
    const req = https.get(u, { headers: Object.assign({ "User-Agent": "Mozilla/5.0" }, h || {}), timeout: 12000 }, res => {
      let s = ""; res.setEncoding("utf8");
      res.on("data", d => { s += d; });
      res.on("end", () => r({ code: res.statusCode, body: s }));
    });
    req.on("error", e => r({ err: e.message }));
    req.on("timeout", () => { req.destroy(); r({ err: "timeout" }); });
  });
}
const EM = p => "https://newsapi.eastmoney.com/kuaixun/v1/getlist_102_ajaxResult_50_" + p + "_.html";
(async () => {
  for (const p of [1, 2, 3, 5]) {
    const r = await get(EM(p), { Referer: "https://kuaixun.eastmoney.com/" });
    let j = null;
    try { j = JSON.parse(String(r.body).replace(/^[^=]*=\s*/, "").replace(/;\s*$/, "")); } catch (e) { }
    const L = (j && j.LivesList) || [];
    console.log("eastmoney 7x24 page", p, "http", r.code || r.err, "n", L.length,
      L.length ? ("| " + L[0].showtime + " … " + L[L.length - 1].showtime) : "");
  }
})();
