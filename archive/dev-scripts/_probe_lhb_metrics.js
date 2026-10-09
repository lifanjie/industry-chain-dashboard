/* 一次性：给"池外龙虎榜候选"取行情+20日涨幅，套既有补池口径（只读）
 * 用法：node archive/dev-scripts/_probe_lhb_metrics.js
 * 取数：腾讯 qt.gtimg.cn 报价（含流通市值 f[44] 等）+ 腾讯 appstock 日线算 20 日涨幅
 */
"use strict";
const https = require("https");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const CODES = ["sh688313", "sh688048", "sh600330", "sz000710", "sz301699", "sz002962", "sz002702", "sz002565",
  "sh688578", "sh600663", "sz002188", "sz301697", "sz002580", "sz300522", "sz002285", "sz300804", "sz002490",
  "sh688196", "sz000850", "sz002316", "sz300530", "sz300619", "sz301686"];
const get = (url, headers) => new Promise((res, rej) => {
  const req = https.get(url, { headers: Object.assign({ "User-Agent": UA }, headers || {}), timeout: 15000 }, r => {
    let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c); r.on("end", () => res(d));
  });
  req.on("error", rej); req.on("timeout", () => { req.destroy(); rej(new Error("timeout")); });
});
(async () => {
  const qt = await get("https://qt.gtimg.cn/q=" + CODES.join(","), { Referer: "https://gu.qq.com/" });
  const q = {};
  qt.replace(/v_([a-z]{2}\d{6})="([^"]*)"/g, (m, mk, body) => { q[mk] = body.split("~"); return m; });
  const out = [];
  for (const mk of CODES) {
    const f = q[mk];
    if (!f) { out.push({ mk, err: "无报价" }); continue; }
    const code = mk.slice(2);
    let gain20 = null, err20 = null;
    try {
      /* ⚠ 照抄 tools/pool_scan.js 的两路：腾讯 `,day,,,90`（**不带 qfq** —— 带 qfq 实测 data.day 为空）+ 新浪兜底 */
      const k = JSON.parse(await get("https://web.ifzq.gtimg.cn/appstock/app/kline/kline?param=" + mk + ",day,,,90", { Referer: "https://gu.qq.com/" }));
      const arr = ((((k || {}).data || {})[mk] || {}).day) || [];
      if (arr.length >= 21) gain20 = (parseFloat(arr[arr.length - 1][2]) / parseFloat(arr[arr.length - 21][2]) - 1) * 100;
      else err20 = "腾讯日线不足(" + arr.length + ")";
    } catch (e) { err20 = "腾讯 " + e.message; }
    if (gain20 == null) {
      try {
        const s = await get("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=" +
          mk + "&scale=240&ma=no&datalen=30", { Referer: "https://finance.sina.com.cn/" });
        const a2 = JSON.parse(s);
        if (Array.isArray(a2) && a2.length >= 21) { gain20 = (parseFloat(a2[a2.length - 1].close) / parseFloat(a2[a2.length - 21].close) - 1) * 100; err20 = null; }
        else err20 = (err20 || "") + " / 新浪不足(" + (Array.isArray(a2) ? a2.length : "?") + ")";
      } catch (e2) { err20 = (err20 || "") + " / 新浪 " + e2.message; }
    }
    out.push({ mk, code, name: f[1], price: parseFloat(f[3]), chg: parseFloat(f[32]),
      mcap: parseFloat(f[44]) || null, floatMcap: parseFloat(f[45]) || null, amount: parseFloat(f[37]), gain20, err20 });
    await new Promise(s => setTimeout(s, 120));
  }
  console.log("| 代码 | 名称 | 现价 | 今日% | 流通市值(亿) | 20日涨幅% | 判定 |");
  console.log("|---|---|---|---|---|---|---|");
  const ok = [];
  out.forEach(r => {
    if (r.err) { console.log("| " + r.mk + " | ? | | | | | **" + r.err + "** |"); return; }
    const st = /^\*?ST|退/.test(r.name);
    const passMv = r.floatMcap != null && r.floatMcap >= 30;
    const passGain = r.gain20 != null && r.gain20 >= 35;
    const verdict = r.err20 ? "**20日涨幅取不到（" + r.err20 + "）⇒ 不发言**" : (st ? "剔（ST/退）" : (!passMv ? "剔（流通<30亿）" : (!passGain ? "剔（20日涨幅<35%）" : "**合格候选**")));
    if (verdict === "**合格候选**") ok.push(r);
    console.log("| " + r.code + " | " + r.name + " | " + (r.price || "?") + " | " + (isNaN(r.chg) ? "?" : r.chg) + " | " +
      (r.floatMcap == null ? "?" : r.floatMcap) + " | " + (r.gain20 == null ? (r.err20 || "?") : r.gain20.toFixed(1)) + " | " + verdict + " |");
  });
  console.log("\n合格候选：" + ok.length + " 只 ⇒ " + ok.map(r => r.code + " " + r.name).join(" · "));
})();
