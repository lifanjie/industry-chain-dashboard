/* 一次性：**批量报价**接口（ulist.np）上北证该用哪个市场号（带沪深对照，重试到窗口）
 * 用法：node archive/dev-scripts/_probe_ulist_secid.js
 */
"use strict";
const https = require("https");
const FIELDS = "f2,f3,f12,f14";
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 10000, headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
    x.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) {} const diff = j && j.data && j.data.diff;
      const n = diff ? (Array.isArray(diff) ? diff.length : Object.keys(diff).length) : 0;
      const codes = diff ? (Array.isArray(diff) ? diff.map(x => x.f12) : Object.keys(diff)) : [];
      res({ http: x.statusCode, n: n, codes: codes.slice(0, 4).join("/") }); });
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", n: 0, codes: "" }); });
  r.on("error", e => res({ http: "ERR", n: 0, codes: e.code || "" }));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const CASES = [
    ["1.600000", "沪对照"], ["0.000001", "深对照"],
    ["0.920627", "北证·当前写法(0.)"], ["1.920627", "北证·另一写法(1.)"],
    ["0.002565,0.920627", "深+北证 混合(0.)"], ["0.002565,1.920627", "深+北证 混合(1.)"]
  ];
  for (let round = 1; round <= 4; round++) {
    const res = [];
    for (const [id, label] of CASES) {
      const r = await get("https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=" + encodeURIComponent(id) + "&fields=" + FIELDS + "&np=1");
      res.push([id, label, r]);
      await sleep(600);
    }
    const anyOk = res.some(([,, r]) => r.n > 0);
    if (anyOk) {
      console.log("第 " + round + " 轮（拿到窗口）—— 批量报价接口 ulist.np：");
      res.forEach(([id, label, r]) => console.log("  " + id.padEnd(20) + label.padEnd(18) + " ⇒ HTTP " + r.http + " · 行数 " + r.n + (r.codes ? " · " + r.codes : "")));
      return;
    }
    console.log("第 " + round + " 轮：push2 被掐（全 0 行）");
    await sleep(15000);
  }
  console.log("⇒ 没等到窗口：**如实收工**（不据此改代码）");
})();
