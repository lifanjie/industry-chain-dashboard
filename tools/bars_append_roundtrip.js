#!/usr/bin/env node
/* =============================================================================
 * bars_append_roundtrip.js — 「追加一根 + 复用生产渲染」与「全量重抓写出来的文件」**逐字节对拍**（只读）
 *
 * 为什么要有它：`tools/bars_append_replay.js` 只证明"追加出来的数值对"；
 *   但生产路径还要走 `bars_fetch` 的写盘（`renderBars` + `DATES_LONG` + 排序 + 补齐）。
 *   本工具把**整条生产流水线**离线跑一遍：
 *     ① 读当前 `daily_bars_long.js`（bars + DATES_LONG）；
 *     ② 把每只票的**末根**丢掉（模拟"今天还没抓"）；
 *     ③ 用 `market-kline` 的当日一根按规则补回（含按板归一取整）；
 *     ④ 用**生产同一个** `renderBars()` 重新渲染；
 *     ⑤ 把渲染出来的 `const DAILY_BARS_LONG = {…};` **正文**与磁盘上那份逐字节比（不含头部注释与 meta）。
 *   一致 ⇒ "追加 + 生产渲染"与"全量重抓"产出同一份数据。
 *   除权的票（当日 `EX_DIVIDEND_DATE`）**不参与**这条判据（它们本来就要全量重抓）。
 *
 * 用法：node tools/bars_append_roundtrip.js [--n=0（全池）] [--json] [--help]
 * 判据（预注册）：正文 **逐字节一致**（除权票除外）；不一致的代码必须能被解释，否则不许接进生产。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(process.argv.slice(2), ["--n", "--json", "--help", "-h"],
  "用法：node tools/bars_append_roundtrip.js [--n=0] [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const argv = process.argv.slice(2);
const valOf = (n, d) => { const a = argv.filter(x => String(x).indexOf(n + "=") === 0)[0]; if (a) return a.slice(n.length + 1); const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !String(argv[i + 1]).startsWith("--") ? argv[i + 1] : d; };
const MO = require(path.join(ROOT, "src", "shared", "market_of.js"));
const PR = require(path.join(ROOT, "src", "fetch", "prev_data_read.js"));
const A = require(path.join(ROOT, "src", "fetch", "ashare_source.js"));
const BARS = require(path.join(ROOT, "src", "fetch", "bars_fetch.js"));

const isStar = c => /^(688|689)/.test(String(c));
const volToLocal = (c, v) => { const n = Number(v); return isFinite(n) ? (isStar(c) ? Math.round(n) : Math.round(n / 100)) : null; };
/** 抠出 `const DAILY_BARS_LONG = { … };` 的正文（从常量名到行首 `};`）—— 头部注释与 meta 不参与比较。 */
function bodyOf(txt, name) {
  const i = txt.indexOf("const " + name + " = {");
  if (i < 0) return null;
  const j = txt.indexOf("\n};", i);
  return j < 0 ? null : txt.slice(i, j + 3);
}
const sha = s => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);

(async () => {
  const longPath = path.join(DATA, BARS.LONG_NAME);
  const raw = fs.readFileSync(longPath, "utf8");
  const bars = PR.readConst(longPath, "DAILY_BARS_LONG");
  const dates = PR.readArray(longPath, "DATES_LONG");
  let codes = Object.keys(bars).sort();
  const n = parseInt(valOf("--n", "0"), 10) || 0;
  if (n > 0) codes = codes.slice(0, n);
  const day = dates[dates.length - 1], prevDay = dates[dates.length - 2];
  console.log("[roundtrip] 文件 " + Object.keys(bars).length + " 只 · 日历 " + dates.length + " 天 · 回放 " + day + "（前一日 " + prevDay + "）· 本次比 " + codes.length + " 只");

  /* ① 丢掉末根（模拟"今天还没抓"） */
  const sim = {};
  codes.forEach(c => {
    const b = bars[c] || {};
    sim[c] = {
      c: (b.c || []).slice(0, -1), v: (b.v || []).slice(0, -1),
      o: (b.o || []).slice(0, -1), h: (b.h || []).slice(0, -1), l: (b.l || []).slice(0, -1),
      y0: b.y0 == null ? null : b.y0, last: prevDay
    };
  });
  /* ② 当日一根 */
  const r = await A.restGet("/v1/market-kline", { date: day, codes: codes.map(MO.symbolOf).join(",") });
  const dayMap = {};
  ((r.body && r.body.data) || []).forEach(x => {
    const c = String(x.code || "").replace(/^(sh|sz|bj)/, "");
    dayMap[c] = { o: Number(x.open), h: Number(x.high), l: Number(x.low), c: Number(x.close), v: volToLocal(c, x.volume) };
  });
  /* ③ 除权清单（这些票不参与判据：它们本来就要全量重抓） */
  const exdiv = new Set();
  try {
    const u = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_SHAREBONUS_DET&columns=ALL&filter=" +
      encodeURIComponent("(EX_DIVIDEND_DATE='" + day + "')") + "&pageNumber=1&pageSize=500";
    const j = await (await fetch(u, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://data.eastmoney.com/" } })).json();
    ((j.result && j.result.data) || []).forEach(x => { if (x.SECURITY_CODE) exdiv.add(String(x.SECURITY_CODE)); });
  } catch (e) { }
  /* ④ 追加 + 生产渲染 */
  const skipped = { exdiv: [], noDay: [], short: [], unaligned: [] };
  const out = {};
  codes.forEach(c => {
    /* ★ 生产规则（本工具第一次跑就撞出来的）：只追加 `ld === 日历末根` 的票；
     *   `ld` 是 null 或更早的，说明这一只**没和日历对齐**（停牌 / 合并旧缓存留下的），
     *   硬追加会把错位写进长历史 ⇒ 一律回退全量重抓。实测全池 2232 只里 25 只属于这一类。 */
    if (bars[c].ld !== day) { skipped.unaligned.push(c); return; }
    if (exdiv.has(c)) { skipped.exdiv.push(c); return; }
    const d = dayMap[c];
    if (!d) { skipped.noDay.push(c); return; }
    const b = sim[c];
    if (!b.c.length) { skipped.short.push(c); return; }
    b.c.push(d.c); b.v.push(d.v); b.o.push(d.o); b.h.push(d.h); b.l.push(d.l); b.last = day;
    out[c] = b;
  });
  const rendered = BARS.renderBars(out, Object.keys(out).sort(), BARS.LONG_C, BARS.LONG_V, {
    dates: dates.slice(1).concat([day]), withOHLC: true,
    file: BARS.LONG_NAME, constC: "DAILY_BARS_LONG", constM: "BARS_META_LONG", purpose: "roundtrip"
  });
  /* 两边都抽成 {code: 该行文本}，只比**参与**的代码（除权/无行情的本来就不该相同） */
  const linesOf = body => { const m = {}; String(body || "").split("\n").forEach(ln => { const x = ln.match(/^"([^"]+)":/); if (x) m[x[1]] = ln.replace(/,$/, ""); }); return m; };
  const keep = Object.keys(out).sort();
  const gotMap = linesOf(bodyOf(rendered, "DAILY_BARS_LONG")), diskMap = linesOf(bodyOf(raw, "DAILY_BARS_LONG"));
  const got = keep.map(c => gotMap[c]).join("\n"), wantBody = keep.map(c => diskMap[c]).join("\n");
  const same = sha(got) === sha(wantBody);
  const res = { day: day, codes: codes.length, compared: Object.keys(out).length, skipped: { exdiv: skipped.exdiv.length, noDay: skipped.noDay.length, short: skipped.short.length, unaligned: skipped.unaligned.length }, same: same, shaSim: sha(got), shaDisk: sha(wantBody) };
  if (argv.indexOf("--json") >= 0) { console.log(JSON.stringify(res, null, 2)); process.exit(same ? 0 : 1); }
  console.log("[roundtrip] 参与 " + res.compared + " 只 · 跳过 除权 " + res.skipped.exdiv + " / 无当日行情 " + res.skipped.noDay + " / 无历史 " + res.skipped.short + " / 未对齐日历 " + res.skipped.unaligned);
  console.log("[roundtrip] 正文 sha 模拟 " + res.shaSim + " vs 磁盘 " + res.shaDisk + " ⇒ " + (same ? "**逐字节一致**" : "**不一致（要逐只定位）**"));
  if (!same) {
    /* 逐只定位第一处差异 */
    for (let i = 0; i < keep.length; i++) {
      const a = gotMap[keep[i]], b2 = diskMap[keep[i]];
      if (a !== b2) {
        let k = 0; while (k < a.length && k < b2.length && a[k] === b2[k]) k++;
        console.log("[roundtrip] 首处差异 " + keep[i] + " · 第 " + k + " 字符\n  模拟: …" + String(a).slice(Math.max(0, k - 70), k + 70) + "\n  磁盘: …" + String(b2).slice(Math.max(0, k - 70), k + 70));
        break;
      }
    }
  }
  process.exit(same ? 0 : 1);
})();
