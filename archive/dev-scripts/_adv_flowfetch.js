const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* 一次性抓取：新浪 zjlrqs 给的**完整**个股资金流日序列（不是 40 天 —— 实测无参数时返回全历史）。
 *
 * 为什么值得抓：项目自己的台账写着"中线的慢变量输入没有历史（情绪面存档 1 天 / 需 60 天）"，
 * 并把"毛超额无法转正"归因于"需要新的信息源"。但**资金流这一族其实是有历史的** ——
 * history_backfill.js 早就知道新浪返回完整序列（见其 149 行注释），只是只用了它补 10 天快照的缺口，
 * 从未把整条序列落成可回放的长历史（像 daily_bars_long.js 那样）。
 *
 * 产出：flows_long.js —— FLOWS_LONG[code] = [[date, netamount, r0_net], ...]（只留最近 KEEP 个交易日）
 *       口径：netamount = 主力净额（元）= 项目存档里的 mainFlow（新浪口径，全项目统一）。
 *       只读不写核心文件；即便本脚本被删掉，也不影响任何既有链路。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");

const KEEP = 300;              // 每只股票保留最近多少条日序列（面板只需 ~150，留一倍余量）
const CONC = 6;
const OUT = path.join(path.resolve(__dirname, "../.."), "flows_long.js");
const RAW = path.join(path.resolve(__dirname, "../.."), "_adv_flows_raw.json");
const H = { "User-Agent": "Mozilla/5.0", Referer: "https://finance.sina.com.cn/" };

function get(u, tries) {
  const left = tries == null ? 2 : tries;
  return new Promise((resolve, reject) => {
    const r = https.get(u, { headers: H, timeout: 25000 }, x => {
      let b = ""; x.on("data", d => { b += d; });
      x.on("end", () => {
        if (x.statusCode !== 200) return reject(new Error("HTTP " + x.statusCode));
        resolve(b);
      });
    });
    r.on("timeout", () => r.destroy(new Error("timeout")));
    r.on("error", e => {
      if (left > 0) setTimeout(() => get(u, left - 1).then(resolve, reject), 700);
      else reject(e);
    });
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 代码 → 新浪前缀。北交所（4/8 开头）新浪这条接口不一定有，失败就如实记下来 */
function daima(code) {
  if (/^6/.test(code)) return "sh" + code;
  if (/^[03]/.test(code)) return "sz" + code;
  if (/^[48]/.test(code)) return "bj" + code;
  return "sz" + code;
}

(async () => {
  const Picks = require("../../src/core/picks_core.js");
  const ctx = Picks.buildCtx(DATA, {});
  if (ctx.error) { console.error("[flow] " + ctx.error); process.exit(1); }
  const codes = ctx.stocks.map(s => s.code);
  console.log("[flow] 池 " + codes.length + " 只 · 保留最近 " + KEEP + " 条 · 并发 " + CONC);

  const out = {};
  let ok = 0, empty = 0, fail = 0;
  const fails = [];
  const url = c => "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/" +
    "MoneyFlow.ssl_qsfx_zjlrqs?daima=" + daima(c);

  let idx = 0;
  async function worker() {
    while (idx < codes.length) {
      const my = idx++;
      const c = codes[my];
      try {
        const b = await get(url(c));
        const j = JSON.parse(b.replace(/,\s*([}\]])/g, "$1"));
        if (!Array.isArray(j) || !j.length) { empty++; continue; }
        const rows = [];
        for (const x of j) {
          if (!x || !x.opendate) continue;
          const v = parseFloat(x.netamount);
          if (!isFinite(v)) continue;
          const s = parseFloat(x.r0_net);
          rows.push([x.opendate, Math.round(v), isFinite(s) ? Math.round(s) : null]);
        }
        if (!rows.length) { empty++; continue; }
        /* 新浪按时间倒序返回（最新在前）→ 翻正序，再取尾部 KEEP 条 */
        rows.sort((a, b2) => (a[0] < b2[0] ? -1 : a[0] > b2[0] ? 1 : 0));
        out[c] = rows.length > KEEP ? rows.slice(rows.length - KEEP) : rows;
        ok++;
      } catch (e) {
        fail++; if (fails.length < 12) fails.push(c + ":" + e.message);
      }
      if ((ok + empty + fail) % 100 === 0) {
        console.log("  ... 已处理 " + (ok + empty + fail) + "/" + codes.length +
          "（成功 " + ok + " 空 " + empty + " 失败 " + fail + "）");
      }
      await sleep(60);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));

  const sample = out[codes[0]];
  console.log("\n[flow] 成功 " + ok + " · 空 " + empty + " · 失败 " + fail);
  if (fails.length) console.log("  失败样例：" + fails.join(" | "));
  if (sample) console.log("  样例 " + codes[0] + " → " + sample.length + " 条 " +
    sample[0][0] + " .. " + sample[sample.length - 1][0]);

  fs.writeFileSync(RAW, JSON.stringify(out));

  const meta = {
    gen: new Date().toISOString(), source: "sina MoneyFlow.ssl_qsfx_zjlrqs",
    field: "mainFlow = netamount（**新浪**口径）; super = r0_net。⚠ 与 history/ 存档及 market_latest 的 mainFlow " +
      "**口径不同、不可互换**：那两处走东财 f62。实测同一交易日同一只（002281, 2026-09-16）新浪 +36.42 亿 vs 东财 20.32 亿；" +
      "全池 |主力占比| 中位 8.34% vs 5.23%（约 1.6 倍）。见 资金流口径核查.md §四",
    keep: KEEP, codes: Object.keys(out).length, requested: codes.length
  };
  const js = "/* flows_long.js — 个股资金流**长历史**（由 _adv_flowfetch.js 现场抓取）\n" +
    " * 口径：main = netamount（新浪）; super = r0_net。只留最近 " + KEEP + " 个交易日。\n" +
    " * ⚠ **不是** history/ 存档或 market_latest 的同一口径（那两处是东财 f62）—— 不可直接相减/互换。\n" +
    " * 生成于 " + meta.gen + " · " + meta.codes + "/" + meta.requested + " 只\n" +
    " * ⚠ 这是**研究用**的长历史，尚未接入 picks_core 的因子池 —— 接入前须过四关判据。\n" +
    " */\n" +
    '"use strict";\n' +
    "const FLOWS_LONG = " + JSON.stringify(out) + ";\n" +
    "const FLOWS_META = " + JSON.stringify(meta, null, 1) + ";\n" +
    "module.exports = { FLOWS_LONG, FLOWS_META };\n";
  fs.writeFileSync(OUT, js);
  console.log("[flow] → " + OUT + "（" + Math.round(js.length / 1024) + " KB）与 " + RAW);
})();
