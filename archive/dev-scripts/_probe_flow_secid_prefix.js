/* 一次性：资金流接口上，北证用错前缀 vs 对前缀（只读） */
"use strict";
const https = require("https");
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 12000, headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
    x.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) {} const kl = j && j.data && j.data.klines; res({ http: x.statusCode, kl: Array.isArray(kl) ? kl.length : (j && j.data === null ? "data:null" : "无"), last: Array.isArray(kl) && kl.length ? String(kl[kl.length - 1]).slice(0, 60) : "" }); });
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", kl: "-", last: "" }); });
  r.on("error", e => res({ http: "ERR", kl: "-", last: e.code || "" }));
});
const Q = "?lmt=110&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65&secid=";
(async () => {
  for (const [label, id] of [["错：0.920627（代码现在的写法）", "0.920627"], ["对：1.920627（沪深北统一用 1.）", "1.920627"],
    ["错：0.920201", "0.920201"], ["对：1.920201", "1.920201"], ["对照：0.002565", "0.002565"]]) {
    for (const h of ["push2his.eastmoney.com", "push2.eastmoney.com"]) {
      const r = await get("https://" + h + "/api/qt/stock/fflow/kline/get" + Q + id);
      console.log(id.padEnd(10) + " @ " + h.padEnd(24) + " ⇒ HTTP " + r.http + " · klines=" + r.kl + (r.last ? " · " + r.last : ""));
      await new Promise(x => setTimeout(x, 500));
    }
    console.log("  " + label);
  }
})();
