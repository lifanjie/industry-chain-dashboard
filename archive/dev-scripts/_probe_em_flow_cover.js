/* 一次性：直连东财资金流接口，看这些标的到底有没有当日资金流（只读） */
"use strict";
const https = require("https");
const CODES = [["920627", "力王股份"], ["301699", "洛轴股份"], ["002565", "顺灏股份"], ["688048", "长光华芯"], ["600000", "浦发银行(对照)"]];
const secid = c => (/^(6|9)/.test(c) ? "1." + c : "0." + c);
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 12000, headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res({ http: x.statusCode, body: d }));
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", body: "" }); });
  r.on("error", e => res({ http: "ERR", body: e.code || e.message }));
});
(async () => {
  for (const [c, n] of CODES) {
    const u = "https://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=3&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65&secid=" + secid(c);
    const r = await get(u);
    let kl = null;
    try { kl = JSON.parse(r.body).data; } catch (e) { /* 非 JSON */ }
    const lines = kl && Array.isArray(kl.klines) ? kl.klines : null;
    console.log(c + " " + n + " ⇒ HTTP " + r.http + " · data=" + (kl ? "有" : "**null**") +
      " · klines=" + (lines ? lines.length + " 条" : "**无**") +
      (lines && lines.length ? " · 末条=" + String(lines[lines.length - 1]).slice(0, 80) : ""));
  }
})();
