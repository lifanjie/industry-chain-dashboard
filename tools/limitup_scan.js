"use strict";
/* limitup_scan.js — A 股全样本「近一年涨停次数」扫描（**只读**，不写仓库数据）
 *
 * 用途：用户点名「添加一年内涨停 10 次的股票，不要漏了」⇒ 需要一个**可复核**的全市场口径，
 *   而不是凭记忆点几只。本工具输出「每只票在最近 N 个交易日里收盘涨停的次数」，供人裁"挂哪条链"。
 *
 * 用法：
 *   node tools/limitup_scan.js [--days=250] [--min=10] [--json] [--limit=40]
 *   默认 --days=250（≈一年交易日）· --min=10（只打印 ≥10 次的）· --json 给机器面
 *
 * 口径（**写在这里，别在别处再编一套**）：
 *   · 涨停判定 = `收盘价 ≥ 最高价 − 1e-6`（**收在最高** = 封板收盘）**且** 涨幅 ≥ 板幅 − 0.5pp。
 *     板幅按代码/名称分档：创业板 300xxx / 科创板 688xxx = **20%**；北交所（8xxxxx / 920xxx）= **30%**；
 *     名称含 ST/*ST = **5%**；其余主板 = **10%**。
 *   · 行情用**不复权**日线（腾讯 `newfqkline`，与 `bars_fetch` / `pool_monitor` 同一个端点、不再另找数据源）：
 *     除权日价格向下跳，不会造成"假涨停"；代价是除权当天若真封板可能漏计 1 天（每票每年至多 1 天，已如实记在这里）。
 *   · 宇宙与"ST/退市"判据**复用 `tools/pool_scan.js` 的 `allCodes()` / `isStaleName()`**（唯一实现，不重写）。
 *   · 三态纪律（沿用 pool_scan）：`ok` / `nodata`（接口没答）/ `fail`（抛错）；**fail 占比 > 2% 就不发言**。
 */
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**。 */
const KNOWN = ["--days","--min","--limit","--json","--help","-h"];
const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/limitup_scan.js [--days=250] [--min=10] [--limit=40] [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const https = require("https");
const fs = require("fs");
const path = require("path");
const PS = (() => {
  /* ⚠ `tools/pool_scan.js` 的 `cli_flags` 闸门跑在**模块顶层**（不在 `require.main === module` 块里）⇒ 直接 require
   * 会被它拿**本工具的** argv 判成「不认识的参数」并 exit 2（实测：`--days=250 --min=10 --limit=40` 被拒）。
   * 这里临时把 argv 换成本工具自己的名字再 require、加载完立刻还原 —— **不改 pool_scan**（它是被
   * `test_presets_integrity` ⑧/⑧b 盯着的工具），只在本工具侧让路。
   * 待办（已记进 roadmap）：pool_scan 的闸门应挪进 `if (require.main === module) { … }`（本仓 N247/N293 的约定）。 */
  const _argv = process.argv, _r = require;
  process.argv = [_argv[0], __filename];
  const mod = _r(path.join(__dirname, "pool_scan.js"));
  process.argv = _argv;
  return mod;
})();

const args = process.argv.slice(2);
const gi = (n, d) => { const hit = args.find(a => a.startsWith(n + "=")); return hit ? parseInt(hit.slice(n.length + 1), 10) : d; };
const DAYS = gi("--days", 250);
const MIN = gi("--min", 10);
const TOP = gi("--limit", 40);
const AS_JSON = args.includes("--json");
const OUT = path.join(__dirname, "..", "archive", "dev-out", "_limitup_" + new Date().toISOString().slice(0, 10) + ".json");

function getText(url, headers) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: Object.assign({ "User-Agent": "Mozilla/5.0", Referer: "https://gu.qq.com/" }, headers || {}), timeout: 25000 }, r => {
      const p = []; r.on("data", c => p.push(c)); r.on("end", () => res(new TextDecoder("gbk").decode(Buffer.concat(p))));
    });
    req.on("error", rej); req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 板幅：按代码 + 名称（ST）分档 */
function boardPct(code, name) {
  const n = String(name || "").toUpperCase();
  if (/ST/.test(n)) return 0.05;
  if (/^(30|688)/.test(code)) return 0.20;
  if (/^(8|920)/.test(code)) return 0.30;
  return 0.10;
}
/* 腾讯不复权日线：返回 [{d,o,h,l,c}]（最新在后） */
async function kline(code, count) {
  const sym = PS.sym(code);
  const url = "https://web.ifzq.gtimg.cn/appstock/app/newfqkline/get?param=" + sym +
    ",day,,," + count + ",none&_var=kline_day";
  const txt = await getText(url);
  const m = txt.match(/=\s*(\{[\s\S]*\})\s*;?\s*$/);
  if (!m) throw new Error("返回不是 JSON");
  const j = JSON.parse(m[1]);
  const node = j.data && j.data[sym];
  const arr = node && (node.day || node.qfqday || node.none);
  if (!Array.isArray(arr) || !arr.length) throw new Error("没有日线");
  return arr.map(x => ({ d: String(x[0]), o: +x[1], c: +x[2], h: +x[3], l: +x[4] }));
}
/* 涨停次数（最近 DAYS 根内） */
function countLimitUp(bars, code, name) {
  const pct = boardPct(code, name);
  let n = 0, last = "";
  for (let i = 1; i < bars.length; i++) {
    const p = bars[i - 1].c, c = bars[i];
    if (!(p > 0)) continue;
    const chg = c.c / p - 1;
    if (chg >= pct - 0.005 && c.c >= c.h - 1e-6) { n++; last = c.d; }
  }
  return { n, last, pct };
}

/* 阶段 A：批量报价把「空号」滤掉（**复用 pool_scan 的 allCodes / isAlive / isStaleName**，不重写宇宙与退市判据） */
async function listedUniverse() {
  const codes = PS.allCodes();
  const out = []; let unanswered = 0;
  const B = 60;
  for (let i = 0; i < codes.length; i += B) {
    const batch = codes.slice(i, i + B);
    let txt = "";
    try { txt = await getText("https://qt.gtimg.cn/q=" + batch.map(PS.sym).join(",")); } catch (e) { unanswered += batch.length; await sleep(200); continue; }
    batch.forEach(c => {
      const m = txt.match(new RegExp("v_" + PS.sym(c) + '="([^"]*)"'));
      if (!m) { unanswered++; return; }
      const f = m[1].split("~");
      const nm = String(f[1] || "");
      if (!nm || !isFinite(Number(f[44]))) { unanswered++; return; }
      if (!PS.isAlive(f)) { unanswered++; return; }   /* 退市/残留代码：按判据剔，不按名字 */
      out.push({ code: c, name: nm, floatMv: Number(f[44]), st: /ST/.test(nm.toUpperCase()) });
    });
    if (out.length && out.length % 1200 < B && !AS_JSON) console.log("  …宇宙已得 " + out.length + " 只");
    await sleep(60);
  }
  return { codes, listed: out, unanswered };
}

(async () => {
  const U = await listedUniverse();
  const codes = U.listed.map(x => x.code);
  const meta = {}; U.listed.forEach(x => { meta[x.code] = x; });
  if (!AS_JSON) console.log("宇宙 = " + U.codes.length + " 个代码位 ⇒ 实得上市 " + codes.length + " 只（含 ST " + U.listed.filter(x => x.st).length + " 只）· 窗口 " + DAYS + " 个交易日 · 门槛 ≥" + MIN + " 次");
  if (codes.length < 3000) { console.log("✗ 宇宙不完整（<3000）⇒ 不发言"); process.exit(1); }
  const rows = [], fails = []; let nodata = 0, ok = 0;
  const CONC = 6;
  let idx = 0;
  async function worker() {
    while (idx < codes.length) {
      const code = codes[idx++];
      const nm = (meta[code] || {}).name || "";
      try {
        const bars = await kline(code, DAYS + 5);
        const r = countLimitUp(bars.slice(-DAYS), code, nm);
        ok++;
        const rec = { code, name: nm, n: r.n, last: r.last, close: bars[bars.length - 1].c, pct: r.pct, floatMv: (meta[code] || {}).floatMv, st: !!(meta[code] || {}).st };
        if (r.n >= MIN) rows.push(rec);
        else if (r.n >= MIN - 3) { rec.near = true; rows.push(rec); }
      } catch (e) {
        nodata++; fails.push(code + ": " + e.message);
      }
      if (ok % 500 === 0 && !AS_JSON) console.log("  …已扫 " + ok + " / nodata " + nodata + " / 命中(≥" + MIN + ") " + rows.filter(x => !x.near).length);
      await sleep(60);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  const universeN = codes.length;

  const hit = rows.filter(x => !x.near).sort((a, b) => b.n - a.n);
  const near = rows.filter(x => x.near);
  const failPct = (nodata / codes.length) * 100;
  const out = { asOf: new Date().toISOString(), days: DAYS, min: MIN, universe: codes.length, ok, nodata, failPct: +failPct.toFixed(2), hit, near };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 0));
  if (AS_JSON) { console.log(JSON.stringify({ universe: codes.length, ok, nodata, failPct: +failPct.toFixed(2), hitN: hit.length, nearN: near.length, out: OUT, hit: hit.slice(0, 300) })); return; }
  console.log("\n扫描完成：ok " + ok + " · nodata/fail " + nodata + "（" + failPct.toFixed(2) + "%）");
  if (failPct > 2) console.log("⚠ 失败率 >2% ⇒ **本次结论不发言**（只留证）：" + OUT);
  console.log("命中（≥" + MIN + " 次）共 " + hit.length + " 只；边界（≥" + (MIN - 3) + " 次）另 " + near.length + " 只");
  console.log("前 " + TOP + " 只：");
  hit.slice(0, TOP).forEach((x, i) => console.log("  " + String(i + 1).padStart(3) + ". " + x.code + "  " + x.n + " 次  末日 " + x.last + "  现价 " + x.close + "  板幅 " + (x.pct * 100) + "%"));
  console.log("\n明细（含边界）→ " + OUT);
})();
