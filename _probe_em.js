/* 一次性探针：东财两个节点失败是"快速 reset"还是"长超时"？
 * 决定 791 次抓取要不要加熔断（circuit breaker）。 */
const https = require("https");
const qs = "lmt=110&klt=101&secid=1.600176&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65";
const H = { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" };

function probe(host) {
  return new Promise(res => {
    const t0 = Date.now();
    const req = https.get("https://" + host + "/api/qt/stock/fflow/kline/get?" + qs, { headers: H, timeout: 12000 }, r => {
      let n = 0;
      r.on("data", d => { n += d.length; });
      r.on("end", () => res({ host, ms: Date.now() - t0, status: r.statusCode, bytes: n }));
    });
    req.on("timeout", () => { req.destroy(new Error("timeout")); });
    req.on("error", e => res({ host, ms: Date.now() - t0, err: e.message }));
  });
}

(async () => {
  for (const h of ["push2his.eastmoney.com", "push2.eastmoney.com", "push2delay.eastmoney.com"]) {
    for (let i = 0; i < 2; i++) {
      const r = await probe(h);
      console.log("  " + r.host.padEnd(28) + " " + String(r.ms).padStart(6) + "ms  " +
        (r.err ? "ERR " + r.err : "HTTP " + r.status + "  " + r.bytes + "B"));
    }
  }
})();
