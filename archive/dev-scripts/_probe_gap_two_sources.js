/* 一次性：对 28 只缺流标的，分别问【新浪(补写唯一用的源)】与【东财(补写从不试的源)】（只读）
 * ⚠ 用的正是代码里真实的串：新浪走 `sina_flow.url(prefixOf(code)+code)`，东财走 `(startsWith("6")?"1.":"0.")+code`。
 */
"use strict";
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const SF = require(path.join(ROOT, "src", "shared", "sina_flow.js"));
const MKT = require(path.join(ROOT, "src", "shared", "market_of.js"));
const https = require("https");
/* 取真实缺口清单 */
const fs = require("fs");
const j = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "history", "20261009.json"), "utf8"));
const gap = Object.keys(j.stocks).filter(c => j.stocks[c].mainFlow == null).slice(0, 24);
const nameOf = c => (j.stocks[c] || {}).name || "";
const get = (u, h) => new Promise(res => {
  const lib = u.startsWith("https") ? https : require("http");
  const r = lib.get(u, { timeout: 12000, headers: h }, x => { let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res({ http: x.statusCode, body: d })); });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", body: "" }); });
  r.on("error", e => res({ http: "ERR", body: e.code || "" }));
});
(async () => {
  let sinaOK = 0, emOK = 0;
  for (const c of gap) {
    const daima = MKT.prefixOf(c) + c;
    const sr = await get(SF.url(daima, 40), { "User-Agent": "Mozilla/5.0", Referer: "https://finance.sina.com.cn/" });
    let sHas = false;
    try { const a = JSON.parse(sr.body); sHas = Array.isArray(a) && a.some(x => x && x.opendate === "2026-10-09"); } catch (e) {}
    const secid = (/^6/.test(c) ? "1." : "0.") + c;
    const er = await get("https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=5&klt=101&secid=" + secid +
      "&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65", { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" });
    let eHas = false;
    try { const b = JSON.parse(er.body); const kl = b && b.data && b.data.klines; eHas = Array.isArray(kl) && kl.some(x => String(x).startsWith("2026-10-09")); } catch (e) {}
    if (sHas) sinaOK++; if (eHas) emOK++;
    console.log(c + " " + nameOf(c).padEnd(6) + " daima=" + daima.padEnd(9) + " 新浪=" + (sHas ? "有" : "**无**") + "(" + sr.http + ")" +
      " · secid=" + secid.padEnd(9) + " 东财=" + (eHas ? "有" : "**无**") + "(" + er.http + ")");
    await new Promise(r => setTimeout(r, 350));
  }
  console.log("\n小结（" + gap.length + " 只）：新浪有当日 " + sinaOK + " 只 · 东财有当日 " + emOK + " 只");
})();
