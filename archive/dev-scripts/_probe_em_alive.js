/* 一次性：东财资金流现在通不通（带沪市对照；只读） */
"use strict";
const https = require("https");
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 10000, headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
    x.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) {} const kl = j && j.data && j.data.klines;
      res({ http: x.statusCode, n: Array.isArray(kl) ? kl.length : (j && j.data === null ? "null" : "-") }); });
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", n: "-" }); });
  r.on("error", e => res({ http: "ERR", n: "-" }));
});
const Q = "https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=5&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65&secid=";
(async () => {
  let ok = 0;
  for (const [id, label] of [["1.600000", "沪市对照"], ["0.002565", "深市(缺口票)"], ["0.301699", "创业板(缺口票)"], ["0.920201", "北证(缺口票)"]]) {
    const r = await get(Q + id);
    if (typeof r.n === "number") ok++;
    console.log(id.padEnd(10) + " " + label.padEnd(14) + " ⇒ klines=" + r.n + " · HTTP " + r.http);
    await new Promise(x => setTimeout(x, 600));
  }
  console.log(ok >= 3 ? "\n⇒ 东财**已恢复**，可以复验 flow-gap 的修复" : "\n⇒ 东财仍不通（" + ok + "/4）：复验留到可用窗口");
})();
