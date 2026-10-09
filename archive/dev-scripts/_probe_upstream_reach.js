/* 一次性：直接探测各行情上游端点是否可达（只读，不发写请求）
 * 用法：node archive/dev-scripts/_probe_upstream_reach.js
 */
"use strict";
const https = require("https");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const get = (name, url, headers) => new Promise(res => {
  const t0 = Date.now();
  const req = https.get(url, { headers: Object.assign({ "User-Agent": UA }, headers || {}), timeout: 12000 }, r => {
    let n = 0; r.setEncoding("utf8");
    r.on("data", d => { n += d.length; });
    r.on("end", () => res({ name: name, code: r.statusCode, ms: Date.now() - t0, bytes: n, sample: "" }));
  });
  req.on("error", e => res({ name: name, err: e.code || e.message, ms: Date.now() - t0 }));
  req.on("timeout", () => { req.destroy(); res({ name: name, err: "timeout", ms: Date.now() - t0 }); });
});
(async () => {
  const list = [
    ["东财 push2 实时（快照主源）", "https://push2.eastmoney.com/api/qt/ulist.np/get?secids=1.600667&fields=f2,f3,f5", { Referer: "https://quote.eastmoney.com/" }],
    ["东财 push2delay", "https://push2delay.eastmoney.com/api/qt/ulist.np/get?secids=1.600667&fields=f2,f3,f5", { Referer: "https://quote.eastmoney.com/" }],
    ["腾讯报价（兜底源）", "https://qt.gtimg.cn/q=sh600667", { Referer: "https://gu.qq.com/" }],
    ["新浪行情（兜底源）", "https://hq.sinajs.cn/list=sh600667", { Referer: "https://finance.sina.com.cn/" }]
  ];
  for (const [n, u, h] of list) {
    const r = await get(n, u, h);
    console.log("· " + n.padEnd(24) + (r.err ? ("**" + r.err + "**") : ("HTTP " + r.code + " · " + r.bytes + "B")) + " · " + r.ms + "ms");
  }
})();
