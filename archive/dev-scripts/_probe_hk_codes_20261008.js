/* 一次性探针：腾讯能否取到**港股**标的（信达生物/康方生物等港股创新药；只读）
 * 用法：node archive/dev-scripts/_probe_hk_codes_20261008.js
 */
"use strict";
const https = require("https");
const CAND = ["hk01801", "hk09926", "hk06160", "hk01177", "hk02359", "hk09688", "hk06618", "hkHSI"];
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
  if (!r.body) return console.log("失败", r.err || r.code);
  r.body.split(";").forEach(l => {
    const m = l.match(/v_([A-Za-z0-9]+)="([^"]*)"/);
    if (!m) return;
    const f = m[2].split("~");
    console.log(m[1].padEnd(10), "status=" + f[0], "mkt=" + String(f[2]).padEnd(10), "px=" + String(f[3]).padStart(9), "vol=" + String(f[6] || "").padStart(11));
  });
})();
