/* 一次性探针：候选美股代码在**腾讯报价**里是否真的取得到（只读，不写数据）
 * 判据：`v_usXXX="200~名称~代码.市场~现价~..."` 且 `code=200` ⇒ 可交易/可取
 * 用法：node archive/dev-scripts/_probe_us_codes_20261008.js
 */
"use strict";
const https = require("https");
const CAND = [
  // 现有（搬迁前就在观察列表里）
  "usDJI", "usIXIC", "usINX", "usNDX", "usNVDA", "usAMD", "usAVGO", "usTSM", "usSMCI", "usDELL",
  "usMSFT", "usGOOG", "usMETA", "usORCL", "usPLTR", "usAMZN", "usANET", "usVRT", "usCOHR", "usLITE",
  "usMRVL", "usGLW", "usFN", "usMU", "usWDC", "usSTX", "usSNDK", "usNTAP", "usSMI", "usAMAT",
  "usLRCX", "usKLAC", "usASML", "usKEYS", "usTSLA", "usISRG", "usSYM", "usROK", "usAAPL", "usTXN",
  "usADI", "usNXPI", "usON", "usQCOM", "usLLY", "usNVO",
  // AI 硬件候选
  "usARM", "usINTC", "usQCOM", "usCRDO", "usALAB", "usMPWR", "usMCHP", "usSWKS", "usQRVO", "usTER",
  "usCDNS", "usSNPS", "usWOLF", "usNBIS", "usCRWV", "usIONQ", "usAPLD", "usETN", "usPWR", "usJCI",
  "usTT", "usHUBB", "usSBGSY", "usFLEX", "usCLS", "usJBL", "usANSS", "usPH", "usWCC", "usGEV",
  // AI 软件 / 网络安全
  "usNOW", "usCRM", "usADBE", "usINTU", "usWDAY", "usTEAM", "usSNOW", "usDDOG", "usMDB", "usNET",
  "usZS", "usPANW", "usCRWD", "usFTNT", "usS", "usOKTA", "usCYBR", "usCHKP", "usTENB", "usQLYS",
  "usROP", "usHUBS", "usAI", "usBBAI", "usPATH", "usCFLT", "usESTC", "usGTLB", "usAPP", "usTTD",
  "usDOCN", "usTWLO", "usZM", "usBOX",
  // 医药：ETF / 生物科技
  "usXBI", "usIBB", "usLABU", "usARKG", "usIHI", "usXLV", "usVHT", "usPPH",
  // 医药：BD 交易 / 大药企
  "usAZN", "usNVS", "usMRK", "usLLY", "usPFE", "usJNJ", "usABBV", "usBMY", "usAMGN", "usGILD",
  "usVRTX", "usREGN", "usBIIB", "usMRNA", "usNVO",
  // 医药：中概/创新药 ADR 与生物科技
  "usBGNE", "usLEGN", "usZLAB", "usIMAB", "usHCM", "usGRFS", "usBNTX", "usCRSP", "usNTLA", "usBEAM",
  "usVRNA", "usSRPT", "usALNY", "usINSM", "usGERN", "usSMMT", "usASND", "usARGX", "usICLR", "usHALO"
];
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
  const ok = [], bad = [];
  for (let i = 0; i < CAND.length; i += 30) {
    const chunk = CAND.slice(i, i + 30);
    const r = await get("https://qt.gtimg.cn/q=" + chunk.join(",") + "&_=" + Date.now(), { Referer: "https://gu.qq.com/" });
    if (!r.body) { console.log("整批发失败:", r.err || r.code); continue; }
    r.body.split(";").forEach(line => {
      const m = line.match(/v_(us[\w.]+)="([^"]*)"/);
      if (!m) return;
      const sym = m[1], f = m[2].split("~");
      const code = f[0], name = f[1], mkt = f[2], price = f[3];
      if (code === "200" && price && parseFloat(price) > 0) ok.push([sym, name, mkt, price]);
      else bad.push([sym, code, name]);
    });
  }
  console.log("=== 可取（" + ok.length + "/" + CAND.length + "）===");
  ok.forEach(x => console.log("  ✓ " + x[0].padEnd(10) + " " + String(x[3]).padStart(9) + "  " + x[2].padEnd(8) + " " + x[1]));
  console.log("\n=== 取不到（" + bad.length + "）===");
  bad.forEach(x => console.log("  ✗ " + x[0] + "  code=" + x[1] + " " + x[2]));
})();
