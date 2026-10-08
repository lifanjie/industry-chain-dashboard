/* 一次性探针：腾讯报价里的**市场后缀**（决定 ETF/ADR 能不能排到真实行情，而不是同名代码）
 * 用法：node archive/dev-scripts/_probe_us_mkt_20261008.js
 */
"use strict";
const https = require("https");
const CAND = ["usXBI", "usIBB", "usLABU", "usARKG", "usIHI", "usXLV", "usVHT", "usPPH", "usSBGSY",
  "usSIMO", "usSMI", "usCRWV", "usNBIS", "usGEV", "usARM", "usAZN", "usNVS", "usMRK", "usLEGN",
  "usBGNE", "usZLAB", "usGRFS", "usBNTX", "usASND", "usARGX", "usICLR", "usHALO", "usBIIB"];
function get(u, h) {
  return new Promise(r => {
    const req = https.get(u, { headers: Object.assign({ "User-Agent": "Mozilla/5.0" }, h || {}), timeout: 15000 }, res => {
      let s = ""; res.setEncoding("binary");
      res.on("data", d => { s += d; });
      res.on("end", () => r({ code: res.statusCode, body: s }));
    });
    req.on("error", e => r({ err: e.message }));
    req.on("timeout", () => { req.destroy(); r({ err: "timeout" }); });
  });
}
(async () => {
  const r = await get("https://qt.gtimg.cn/q=" + CAND.join(",") + "&_=" + Date.now(), { Referer: "https://gu.qq.com/" });
  r.body.split(";").forEach(line => {
    const m = line.match(/v_(us[\w.]+)="([^"]*)"/);
    if (!m) return;
    const f = m[2].split("~");
    console.log(m[1].padEnd(10), "status=" + f[0], "mkt=" + String(f[2]).padEnd(9), "px=" + String(f[3]).padStart(9), "vol=" + String(f[6] || "").padStart(12));
  });
})();
