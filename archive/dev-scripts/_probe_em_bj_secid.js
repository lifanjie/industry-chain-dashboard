/* 一次性：北证在东财 push2 批量接口上该用哪个 secid 前缀（只读） */
"use strict";
const https = require("https");
const FIELDS = "f2,f3,f4,f5,f6,f12,f14";
const tryOne = secids => new Promise(res => {
  const u = "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=" + encodeURIComponent(secids.join(",")) + "&fields=" + FIELDS + "&np=1";
  const r = https.get(u, { timeout: 12000, headers: { "User-Agent": "Mozilla/5.0" } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
    x.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) {} const n = j && j.data && j.data.diff ? (Array.isArray(j.data.diff) ? j.data.diff.length : Object.keys(j.data.diff).length) : 0; res({ http: x.statusCode, n: n, body: d.replace(/\s+/g, " ").slice(0, 150) }); });
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", n: 0, body: "" }); });
  r.on("error", e => res({ http: "ERR", n: 0, body: e.code || e.message }));
});
(async () => {
  const CASES = [
    ["0.920627（现在的写法）", ["0.920627"]],
    ["1.920627", ["1.920627"]],
    ["0.920627 + 0.002565 混合", ["0.920627", "0.002565"]],
    ["对照 0.002565", ["0.002565"]]
  ];
  for (const [label, ids] of CASES) {
    const r = await tryOne(ids);
    console.log(label + " ⇒ HTTP " + r.http + " · 返回行数 " + r.n + " · " + r.body.slice(0, 110));
    await new Promise(x => setTimeout(x, 700));
  }
})();
