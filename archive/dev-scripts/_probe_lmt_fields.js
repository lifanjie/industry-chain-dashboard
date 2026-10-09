/* 一次性：同一 secid，改 lmt 看东财回多少字段（只读） */
"use strict";
const https = require("https");
const code = "002565", secid = "0." + code;
const H = { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" };
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 10000, headers: H }, x => { let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res({ http: x.statusCode, body: d })); });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", body: "" }); });
  r.on("error", e => res({ http: "ERR", body: e.code || "" }));
});
const F2 = "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65";
(async () => {
  const sleep = ms => new Promise(x => setTimeout(x, ms));
  const CASES = [["lmt=3（我探针用的）", "lmt=3"], ["lmt=110（代码里用的）", "lmt=110"], ["不传 lmt", ""], ["lmt=0", "lmt=0"]];
  for (let round = 1; round <= 8; round++) {
    const res = [];
    for (const [label, lmt] of CASES) {
      const u = "https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get?klt=101&secid=" + secid +
        (lmt ? "&" + lmt : "") + "&fields1=f1,f2,f3,f7&fields2=" + F2;
      const r = await get(u);
      let kl = null;
      try { kl = JSON.parse(r.body).data && JSON.parse(r.body).data.klines; } catch (e) {}
      const last = Array.isArray(kl) && kl.length ? String(kl[kl.length - 1]) : "";
      res.push(label.padEnd(24) + " ⇒ " + r.http + " · klines=" + (Array.isArray(kl) ? kl.length : "无") +
        " · 末条字段数 " + (last ? last.split(",").length : "-") + (last ? " · " + last.slice(0, 60) : ""));
      await sleep(700);
    }
    /* 只有"至少一个真的拿到数据"那轮才把四条一起打印（证明是同一窗口内的对照） */
    if (res.some(x => /字段数 [0-9]+/.test(x))) { console.log("第 " + round + " 轮（抓到窗口，同窗口对照）："); res.forEach(x => console.log("  " + x)); return; }
    console.log("第 " + round + " 轮：全 ERR（窗口未开）");
    await sleep(15000);
  }
  console.log("⇒ 没等到窗口，如实收工");
})();
