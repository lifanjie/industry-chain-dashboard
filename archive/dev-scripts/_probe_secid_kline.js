/* 一次性：K线接口上旧写法 vs 新写法（北交所），失败就等一会儿重试（只读） */
"use strict";
const https = require("https");
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 12000, headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
    x.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) {} const kl = j && j.data && j.data.klines; res({ http: x.statusCode, kl: Array.isArray(kl) ? kl.length : (j && j.data === null ? "data:null" : "无") }); });
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", kl: "-" }); });
  r.on("error", e => res({ http: "ERR", kl: "-" }));
});
const K = "https://push2his.eastmoney.com/api/qt/stock/kline/get?klt=101&fqt=1&beg=0&end=20500101&lmt=5&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56&secid=";
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  for (let round = 1; round <= 3; round++) {
    const a = await get(K + "0.920627");   await sleep(600);
    const b = await get(K + "1.920627");   await sleep(600);
    const c = await get(K + "0.002565");   /* 对照：深市 */
    console.log("第 " + round + " 轮 ⇒ 0.920627(旧写法)：klines=" + a.kl + "(" + a.http + ") · 1.920627(新写法)：klines=" + b.kl + "(" + b.http + ") · 对照 0.002565：klines=" + c.kl);
    if (a.kl !== "-" && b.kl !== "-" && c.kl !== "-") { console.log("⇒ 已拿到真读数"); return; }
    console.log("   （push2 仍被掐，等 90s 再来）");
    await sleep(90000);
  }
  console.log("⇒ 三轮都被掐：这次取不到对照读数（如实报告，不猜）");
})();
