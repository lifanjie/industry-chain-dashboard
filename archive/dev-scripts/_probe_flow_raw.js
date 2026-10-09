/* 一次性：把东财资金流响应的**原始结构**完整打出来（只读，重试到窗口） */
"use strict";
const https = require("https");
const code = process.argv[2] || "002565";
const secid = (/^6/.test(code) ? "1." : "0.") + code;
const H = { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" };
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 10000, headers: H }, x => { let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res({ http: x.statusCode, body: d })); });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", body: "" }); });
  r.on("error", e => res({ http: "ERR", body: e.code || "" }));
});
const Q = "https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=3&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65&secid=";
(async () => {
  const sleep = ms => new Promise(x => setTimeout(x, ms));
  for (let i = 1; i <= 10; i++) {
    const r = await get(Q + secid);
    let j = null;
    try { j = JSON.parse(r.body); } catch (e) {}
    if (j && j.data) {
      console.log("HTTP " + r.http + " · code=" + j.data.code + " name=" + j.data.name + " · klines 条数=" + (j.data.klines || []).length);
      console.log("data 的键：" + Object.keys(j.data).join(", "));
      (j.data.klines || []).forEach((k, idx) => {
        const f = String(k).split(",");
        console.log("  klines[" + idx + "] 字段数 " + f.length + "：" + JSON.stringify(f));
      });
      console.log("\n⇒ 代码里 `f.length >= 7` 需要 7 个字段；实际 " + String((j.data.klines || [])[0] || "").split(",").length + " 个");
      return;
    }
    console.log("第 " + i + " 次：窗口未开（" + r.http + "）");
    await sleep(12000);
  }
  console.log("⇒ 没等到窗口");
})();
