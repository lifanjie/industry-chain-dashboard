/* 一次性：**资金流**接口上北证该用哪个前缀（带沪深对照，各测两轮；只读） */
"use strict";
const https = require("https");
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 12000, headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
    x.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) {} const kl = j && j.data && j.data.klines;
      res({ http: x.statusCode, n: Array.isArray(kl) ? kl.length : (j && j.data === null ? "null" : "无"),
        last: Array.isArray(kl) && kl.length ? String(kl[kl.length - 1]).split(",")[0] : "" }); });
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", n: "-", last: "" }); });
  r.on("error", e => res({ http: "ERR", n: "-", last: "" }));
});
const Q = "https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=3&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65&secid=";
const CASES = [["0.920627", "北证·旧写法"], ["1.920627", "北证·新写法"], ["0.002565", "深市对照"], ["1.600000", "沪市对照"]];
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  for (let round = 1; round <= 2; round++) {
    console.log("--- 第 " + round + " 轮 ---");
    for (const [id, label] of CASES) {
      const r = await get(Q + id);
      console.log("  " + id.padEnd(10) + " " + label.padEnd(12) + " ⇒ klines=" + r.n + " · 末日=" + (r.last || "-") + " · HTTP " + r.http);
      await sleep(700);
    }
    await sleep(3000);
  }
})();
