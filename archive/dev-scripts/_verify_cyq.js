/* 临时校验：cyq_core.calcSeries 与外部实现（stock-sdk 的东财 CYQ 移植）逐字段比对
 * 用法：node _verify_cyq.js
 * 注：外部实现仅作为**测试基准**装在 %TEMP%\cyqref，不进本项目依赖（本项目零依赖）。 */
"use strict";
const https = require("https");
const Cyq = require("../../src/core/cyq_core.js");
let Ref = null;
try { Ref = require(process.env.TEMP + "/cyqref/node_modules/stock-sdk/dist/indicators.cjs"); }
catch (e) { console.log("⚠ 未找到基准实现:", e.message); }

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126 Safari/537.36";
function get(url, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: 20000 }, r => {
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => d += c);
      r.on("end", () => resolve(d));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}
async function txBars(code, need) {
  const sym = (code.startsWith("6") ? "sh" : "sz") + code;
  const txt = await get("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" + sym + ",day,,," + need + ",qfq",
    { "User-Agent": UA, Referer: "https://gu.qq.com/" });
  const j = JSON.parse(txt);
  const node = j.data[sym], rows = node.qfqday || node.day;
  return rows.map(x => {
    const f = Array.isArray(x) ? x : String(x).split(",");
    return { d: String(f[0]), o: +f[1], c: +f[2], h: +f[3], l: +f[4], v: +f[5], tr: +f[7] };
  });
}
const fmt = v => v == null ? "null" : (typeof v === "number" ? v.toFixed(4) : v);
(async () => {
  const codes = ["600519", "000001", "300058", "002415"];
  const RANGES = [0, 120, 480];
  let worst = { field: "", diff: 0, code: "", range: null, date: "" };
  let compared = 0;
  for (const code of codes) {
    const bars = await txBars(code, 520);
    console.log("\n=== " + code + " bars=" + bars.length + " last=" + bars[bars.length - 1].d +
      " tr[-1]=" + bars[bars.length - 1].tr + " tr[-2]=" + bars[bars.length - 2].tr);
    for (const range of RANGES) {
      const mine = Cyq.calcSeries(bars, { range, tail: 5 });
      if (!Ref) continue;
      const klines = bars.map(b => ({ date: b.d, open: b.o, high: b.h, low: b.l, close: b.c, turnoverRate: b.tr }));
      const theirs = Ref.calcChipDistribution(klines, { range, tail: 5 });
      for (let i = 0; i < mine.length; i++) {
        const m = mine[i], t = theirs[i];
        if (!t) { console.log("  基准缺行", m.d); continue; }
        const pairs = [["w", m.w, t.profitRatio], ["ac", m.ac, t.avgCost], ["l90", m.l90, t.cost90Low],
          ["h90", m.h90, t.cost90High], ["k90", m.k90, t.concentration90],
          ["l70", m.l70, t.cost70Low], ["h70", m.h70, t.cost70High], ["k70", m.k70, t.concentration70]];
        for (const [f, a, b] of pairs) {
          compared++;
          const diff = (a == null || b == null) ? (a === b ? 0 : 999) : Math.abs(a - b);
          if (diff > worst.diff) worst = { field: f, diff, code, range, date: m.d, mine: a, ref: b };
        }
      }
      const last = mine[mine.length - 1], tl = theirs[theirs.length - 1];
      console.log("  range=" + String(range).padEnd(3) + " " + last.d +
        " | 我 w=" + fmt(last.w) + " ac=" + fmt(last.ac) + " 90=[" + fmt(last.l90) + "," + fmt(last.h90) + "] k90=" + fmt(last.k90) +
        "\n        基准 w=" + fmt(tl.profitRatio) + " ac=" + fmt(tl.avgCost) + " 90=[" + fmt(tl.cost90Low) + "," + fmt(tl.cost90High) + "] k90=" + fmt(tl.concentration90));
    }
    if (!Ref) {
      const mine = Cyq.calcSeries(bars, { range: 480, tail: 3 });
      mine.forEach(r => console.log("  我 range=480", r.d, "w=" + fmt(r.w), "ac=" + fmt(r.ac), "k90=" + fmt(r.k90), "k70=" + fmt(r.k70), "pk=" + fmt(r.pk)));
    }
  }
  console.log("\n比较字段数 " + compared + " | 最大偏差 " + worst.diff + " @ " + JSON.stringify(worst));
})();
