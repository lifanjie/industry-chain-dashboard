/* 东财 fflow 到底还有哪个节点能通？
 * push2his / push2 都是 "socket hang up"，但 push2delay 能通 —— 像是主机名/协议问题，
 * 而不是东财整体不可用。东财有大量编号子域名（1.push2his 等），逐个试。
 * 若有一个能返回历史日级 fflow，就能把 0907–0914 全部换成**东财口径**，
 * 连续资金流也就不再跨源。 */
const https = require("https"), http = require("http");
const qs = "lmt=110&klt=101&secid=1.600176&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65";
const H = { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" };

const hosts = [
  "push2his.eastmoney.com", "1.push2his.eastmoney.com", "7.push2his.eastmoney.com",
  "21.push2his.eastmoney.com", "48.push2his.eastmoney.com", "63.push2his.eastmoney.com",
  "push2.eastmoney.com", "1.push2.eastmoney.com", "7.push2.eastmoney.com",
  "82.push2.eastmoney.com", "push2delay.eastmoney.com"
];

function probe(host, proto) {
  return new Promise(res => {
    const mod = proto === "http" ? http : https;
    const t0 = Date.now();
    const req = mod.get(proto + "://" + host + "/api/qt/stock/fflow/kline/get?" + qs, { headers: H, timeout: 10000 }, r => {
      let b = ""; r.setEncoding("utf8");
      r.on("data", d => b += d);
      r.on("end", () => {
        let n = 0, first = "";
        try { const j = JSON.parse(b); const kl = j && j.data && j.data.klines; n = Array.isArray(kl) ? kl.length : 0; first = n ? String(kl[kl.length - 1]).slice(0, 40) : ""; } catch (e) { }
        res({ host, proto, ms: Date.now() - t0, status: r.statusCode, bytes: b.length, n, first });
      });
    });
    req.on("timeout", () => { req.destroy(new Error("timeout")); });
    req.on("error", e => res({ host, proto, ms: Date.now() - t0, err: e.message }));
  });
}

(async () => {
  for (const h of hosts) {
    const r = await probe(h, "https");
    const tag = r.err ? "ERR " + r.err : "HTTP " + r.status + "  klines=" + r.n + "  " + r.bytes + "B";
    console.log("  " + h.padEnd(28) + String(r.ms).padStart(6) + "ms  " + tag + (r.first ? "  末条: " + r.first : ""));
    if (r.n) { console.log("\n  ✓ " + h + " 可用！"); break; }
  }
  /* http 兜底：某些网络只对 443 的 SNI 做拦截 */
  console.log("\n--- http(80) ---");
  for (const h of ["push2his.eastmoney.com", "push2.eastmoney.com"]) {
    const r = await probe(h, "http");
    console.log("  " + h.padEnd(28) + String(r.ms).padStart(6) + "ms  " +
      (r.err ? "ERR " + r.err : "HTTP " + r.status + "  klines=" + r.n + "  " + r.bytes + "B"));
  }
})();
