/* 一次性校验：新浪 netamount 与东财 fflow 的 mainFlow 是否同口径？
 *
 * 为什么必须查：连续资金流要求"同一只股票连续 3 天 mainFlow 同号"。
 * 若 0914 用新浪、0915/0916 用东财，而两个源系统性偏差（甚至符号相反），
 * 那 flowIn/flowOut 会变成"数据源差异检测器"，而不是资金流检测器。
 *
 * 做法：取 0915（东财原生）作基准，用新浪重抓同一天同一批股票，比较符号一致率与量级比。
 */
const fs = require("fs");
const path = require("path");
const https = require("https");

const H = { "User-Agent": "Mozilla/5.0", Referer: "https://finance.sina.com.cn/" };

function get(url) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: H, timeout: 15000 }, r => {
      let b = "";
      r.on("data", d => { b += d; });
      r.on("end", () => {
        if (r.statusCode !== 200) return rej(new Error("HTTP " + r.statusCode));
        try { res(JSON.parse(b.replace(/,\s*([}\]])/g, "$1"))); } catch (e) { rej(e); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function sinaMain(code) {
  const daima = (code.startsWith("6") ? "sh" : "sz") + code;
  const url = "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/" +
    "MoneyFlow.ssl_qsfx_zjlrqs?daima=" + daima + "&num=40";
  const j = await get(url);
  const out = {};
  (Array.isArray(j) ? j : []).forEach(x => {
    if (x && x.opendate) { const v = parseFloat(x.netamount); if (!isNaN(v)) out[x.opendate] = v; }
  });
  return out;
}

(async () => {
  const DAY = process.argv[2] || "2026-09-15";
  const key = DAY.replace(/-/g, "");
  const snap = JSON.parse(fs.readFileSync(path.join(path.resolve(__dirname, "../.."), "history", key + ".json"), "utf8"));
  const stocks = snap.stocks || {};
  const codes = Object.keys(stocks).filter(c => {
    const r = stocks[c];
    const mf = Array.isArray(r) ? r[3] : (r || {}).mainFlow;
    return mf != null && !isNaN(mf) && Number(mf) !== 0;
  });
  /* 均匀抽样，避免只取到某一板块 */
  const step = Math.max(1, Math.floor(codes.length / 60));
  const sample = codes.filter((_, i) => i % step === 0).slice(0, 60);
  console.log("基准日 " + DAY + "（东财原生）｜可比较 " + codes.length + " 只｜抽样 " + sample.length + " 只\n");

  const rows = [];
  for (const c of sample) {
    try {
      const m = await sinaMain(c);
      const sv = m[DAY];
      const em = Number(Array.isArray(stocks[c]) ? stocks[c][3] : stocks[c].mainFlow);
      if (sv == null) { rows.push({ c, em, sv: null }); continue; }
      rows.push({ c, em, sv });
    } catch (e) {
      rows.push({ c, em: null, sv: null, err: e.message });
    }
    await sleep(120);
  }

  const ok = rows.filter(r => r.em != null && r.sv != null);
  const errs = rows.filter(r => r.err);
  const missing = rows.filter(r => r.em != null && r.sv == null);
  console.log("成功 " + ok.length + "｜新浪无该日 " + missing.length + "｜请求失败 " + errs.length +
    (errs.length ? "（" + errs[0].err + "）" : ""));

  if (ok.length) {
    const sameSign = ok.filter(r => Math.sign(r.em) === Math.sign(r.sv)).length;
    const emPos = ok.filter(r => r.em > 0).length;
    const svPos = ok.filter(r => r.sv > 0).length;
    const ratios = ok.filter(r => Math.abs(r.sv) > 1e6).map(r => r.em / r.sv).sort((a, b) => a - b);
    const med = ratios.length ? ratios[Math.floor(ratios.length / 2)] : NaN;
    console.log("\n符号一致率      " + (sameSign / ok.length * 100).toFixed(1) + "%  (" + sameSign + "/" + ok.length + ")");
    console.log("东财为正比例    " + (emPos / ok.length * 100).toFixed(1) + "%");
    console.log("新浪为正比例    " + (svPos / ok.length * 100).toFixed(1) + "%");
    if (ratios.length) {
      const q = p => ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * p))];
      console.log("量级比 东财/新浪  中位 " + med.toFixed(3) + "  P10 " + q(0.1).toFixed(3) +
        "  P90 " + q(0.9).toFixed(3) + "  (n=" + ratios.length + ")");
    }
    console.log("\n符号不一致样本（最多 8 条）：");
    ok.filter(r => Math.sign(r.em) !== Math.sign(r.sv)).slice(0, 8).forEach(r =>
      console.log("  " + r.c + "  东财 " + (r.em / 1e8).toFixed(3) + "亿  新浪 " + (r.sv / 1e8).toFixed(3) + "亿"));
  }
})();
