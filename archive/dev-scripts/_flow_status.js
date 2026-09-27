/* 一次性诊断：逐日资金流与覆盖状态（判断哪些天能参与连续资金流） */
const fs = require("fs"), path = require("path");
const H = path.join(path.resolve(__dirname, "../.."), "history");
const files = fs.readdirSync(H).filter(f => /^\d{8}\.json$/.test(f)).sort();
console.log("日期        行数 池  partial 非交易  无K线 资金流缺   零  备注");
let usable = 0;
const usableDays = [];
for (const f of files) {
  const s = JSON.parse(fs.readFileSync(path.join(H, f), "utf8"));
  const st = s.stocks || {};
  const ks = Object.keys(st);
  let flow = 0, zero = 0, nul = 0;
  ks.forEach(c => {
    const r = st[c];
    const mf = Array.isArray(r) ? r[3] : (r || {}).mainFlow;
    if (mf == null || isNaN(mf)) nul++;
    else if (Number(mf) === 0) zero++;
    else flow++;
  });
  const cov = s.coverage || {};
  const date = f.replace(/\.json$/, "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  const ok = !s.partial;
  if (ok) { usable++; usableDays.push(date); }
  console.log(f.replace(".json", "") + "  " + String(ks.length).padStart(4) + " " +
    String(cov.pool || 792).padStart(3) + "  " +
    (s.partial === true ? " TRUE " : s.partial === false ? " false" : " unset") + "  " +
    String(s.nonTrade === true ? "是" : "  ").padStart(4) + "  " +
    String(cov.noData != null ? cov.noData : "-").padStart(5) + " " +
    String(cov.flowMissing != null ? cov.flowMissing : "-").padStart(7) + " " +
    String(zero).padStart(5) + "  " +
    (ok ? "✓可用" : (s.partialReason || "").slice(0, 30)));
}
console.log("\n可用（partial=false）交易日 " + usable + " 天: " + usableDays.join(" "));
console.log("连续资金流需要 ≥3 天同向，故 ≥3 天才可能出 flowIn/flowOut。");
