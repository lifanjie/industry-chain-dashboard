/* 一次性：用补写代码里**逐字节相同**的 URL 打东财，看它到底回什么（只读） */
"use strict";
const https = require("https");
/* 与 history_backfill.fetchFlowRows 完全一致：hosts / lmt / fields1 / fields2 */
const hosts = ["push2his.eastmoney.com", "push2.eastmoney.com"];
const code = process.argv[2] || "002565";
const secid = (/^6/.test(code) ? "1." : "0.") + code;
const qs = "lmt=110&klt=101&secid=" + secid +
  "&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65";
const H = { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" };
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 10000, headers: H }, x => { let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res({ http: x.statusCode, body: d })); });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", body: "" }); });
  r.on("error", e => res({ http: "ERR", body: e.code || "" }));
});
(async () => {
  for (const h of hosts) {
    const r = await get("https://" + h + "/api/qt/stock/fflow/kline/get?" + qs);
    let kl = null, parsed = null;
    try { parsed = JSON.parse(r.body); } catch (e) {}
    kl = parsed && parsed.data && parsed.data.klines;
    const hasToday = Array.isArray(kl) && kl.some(y => String(y).startsWith("2026-10-09"));
    console.log(h.padEnd(26) + " ⇒ HTTP " + r.http + " · data=" + (parsed && parsed.data ? "有" : "**" + (parsed ? "null/无" : "非JSON") + "**") +
      " · klines=" + (Array.isArray(kl) ? kl.length : "无") + " · 含 2026-10-09？ " + hasToday);
    if (Array.isArray(kl) && kl.length) console.log("   末条：" + String(kl[kl.length - 1]).slice(0, 90) + " · 字段数 " + String(kl[kl.length - 1]).split(",").length);
    await new Promise(x => setTimeout(x, 500));
  }
})();
