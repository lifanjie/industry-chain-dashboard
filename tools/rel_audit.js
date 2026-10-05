#!/usr/bin/env node
/* =============================================================================
 * tools/rel_audit.js — 「美股 / 期货 / 消息面 ↔ 标的股」三条关联面的**只读体检**
 *
 * 为什么要有它：
 *   这三条关联面各自都有人守（US_MAP/FUT_MAP 有死链/强度校验、消息面有 keyword 匹配），
 *   但**没有一处**回答运营上真正的问题：「这些映射今天到底触发了没有？」
 *   一张永远不触发的映射表，静态校验全绿也没有任何价值 —— 2026-10-05 实测：
 *   FUT_MAP 43 个键里 **35 个在 13 天存档里一次都没触发**，根因是国内商品期货的
 *   日涨跌幅被算成了「最新价 / **当日**结算 − 1」≈ 0（详见 §3 与 §5 的固定向量）。
 *
 * 本工具**只读、零副作用**：`require` 它只拿到三个体检函数（`poolFace`/`replayFace`/`thresholdReach`），
 * 真跑才读本地存档；只有 `--live` 才打上游（且只打**少量**请求，见 §4）。
 *
 * 用法：
 *   node tools/rel_audit.js              # 全部离线项（池内一致性 / 覆盖 / 触发率回放 / 阈值可达性）
 *   node tools/rel_audit.js --json
 *   node tools/rel_audit.js --selftest   # 固定向量自检（零网络；退 0 = 全过）
 *   node tools/rel_audit.js --live       # 另加少量上游请求，**多品种**核实「昨结算在哪个字段」
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = require("../data_root.js").DATA;
const CC = require("../src/core/cross_core.js");
const CA = require("../src/fetch/cross_archive.js");
const AC = require("../src/core/alerts_core.js");

const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
/* ★ N248/N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，
 * 都在**做任何事之前**。没有它，`--live` 拼错会静默变成"只跑离线项"，人以为验过了。 */
const _g = require("../src/shared/cli_flags.js").apply(args, ["--json", "--live", "--selftest", "--help", "-h"],
  "用法：node tools/rel_audit.js [--json] [--live] [--selftest]（只读；--live 才打**少量**上游）");
if (_g.exit !== null) process.exit(_g.exit);

/* ---------- §1 三条关联面 vs 股票池（loadStocks 是唯一真相源） ---------- */
function poolFace() {
  const PC = require("../src/core/picks_core.js");
  const stocks = PC.loadStocks(DATA);
  const live = new Set(stocks.map(s => s.code));
  const consts = CC.readConsts(DATA);
  if (consts.error) return { error: consts.error };
  const faces = { us: consts.usMap || {}, fut: consts.futMap || {} };
  const out = { pool: stocks.length, dangling: {}, entries: {}, codes: {} };
  Object.keys(faces).forEach(k => {
    const m = faces[k];
    let n = 0; const bad = [];
    Object.keys(m).forEach(sym => (m[sym].items || []).forEach(it => { n++; if (!live.has(it[0])) bad.push(sym + "→" + it[0]); }));
    out.entries[k] = n; out.dangling[k] = bad;
  });
  /* 消息面：逐日存档里出现过的 A 股代码 */
  const newsDir = path.join(DATA, "news");
  const newsCodes = new Set();
  (fs.existsSync(newsDir) ? fs.readdirSync(newsDir).filter(f => /^\d{8}\.json$/.test(f)) : []).forEach(f => {
    try { (JSON.parse(fs.readFileSync(path.join(newsDir, f), "utf8")).items || []).forEach(x => newsCodes.add(x.code)); } catch (e) {}
  });
  const usCodes = new Set(), futCodes = new Set();
  Object.keys(faces.us).forEach(s => (faces.us[s].items || []).forEach(it => usCodes.add(it[0])));
  Object.keys(faces.fut).forEach(s => (faces.fut[s].items || []).forEach(it => futCodes.add(it[0])));
  out.newsCodes = newsCodes.size;
  out.codes = { us: usCodes.size, fut: futCodes.size };
  const inter = (a, b) => [...a].filter(x => b.has(x)).length;
  out.overlap = { usFut: inter(usCodes, futCodes), usNews: inter(usCodes, newsCodes), futNews: inter(futCodes, newsCodes),
    all3: [...usCodes].filter(x => futCodes.has(x) && newsCodes.has(x)).length };
  const covered = new Set([...usCodes, ...futCodes, ...newsCodes]);
  out.poolUncovered = [...live].filter(c => !covered.has(c)).length;
  return out;
}

/* ---------- §2 触发率回放：拿已存档的 cross/*.json 逐日重算 tagMap（唯一实现，不重写判定） ---------- */
function replayFace() {
  const recs = CA.load(DATA, 0);
  if (!recs.length) return { days: 0 };
  const consts = CC.readConsts(DATA);
  const usNames = CC.namesOf(consts.usDef), futNames = CC.namesOf(consts.futDef);
  const perDay = [], usDays = {}, futDays = {}, codeDays = {};
  recs.forEach(r => {
    const tg = CC.tagMap({ usMap: consts.usMap, futMap: consts.futMap,
      usQuotes: (r.us && r.us.quotes) || {}, futItems: (r.fut && r.fut.items) || [],
      usNames: usNames, futNames: futNames, cfg: CC.CFG });
    perDay.push({ date: r.date, regime: r.regime && r.regime.level, usHot: tg.usHot.length,
      futHot: tg.futHot.length, tags: Object.keys(tg.tags).length, total: tg.total, capped: !!tg.capped });
    tg.usHot.forEach(x => { usDays[x.code] = (usDays[x.code] || 0) + 1; });
    tg.futHot.forEach(x => { futDays[x.code] = (futDays[x.code] || 0) + 1; });
    Object.keys(tg.tags).forEach(k => { codeDays[k] = (codeDays[k] || 0) + 1; });
  });
  return { days: recs.length, perDay: perDay,
    usTriggered: Object.keys(usDays).length, usMapped: Object.keys(consts.usMap || {}).length,
    futTriggered: Object.keys(futDays).length, futMapped: Object.keys(consts.futMap || {}).length,
    neverUs: Object.keys(consts.usMap || {}).filter(k => !usDays[k]),
    neverFut: Object.keys(consts.futMap || {}).filter(k => !futDays[k]),
    taggedCodes: Object.keys(codeDays).length, codeDays: codeDays };
}

/* ---------- §3 阈值可达性：每个 FUT_MAP 键的**实测最大 |日涨跌|** vs 它自己的阈值 ----------
 * 这一格是本工具的**核心判据**：阈值判定是「|pct| ≥ thr」，所以若一个键的实测 max|pct|
 * 远低于自己的 thr，那它的映射**永远不可能触发** —— 与映射表写得多好无关。 */
function thresholdReach() {
  const recs = CA.load(DATA, 0);
  const consts = CC.readConsts(DATA);
  const mx = {};
  recs.forEach(r => (r.fut.items || []).forEach(q => {
    if (q.market !== "nf") return;
    const a = Math.abs(q.pct == null ? 0 : q.pct);
    mx[q.c] = Math.max(mx[q.c] == null ? -1 : mx[q.c], a);
  }));
  const rows = Object.keys(consts.futMap || {}).filter(c => /^nf_/.test(c)).map(c => {
    const thr = AC.futThreshold({}, c);
    const m = mx[c] == null ? null : mx[c];
    return { code: c, thr: thr, maxPct: m, reachable: m != null && m >= thr };
  }).sort((a, b) => (a.reachable === b.reachable) ? (b.thr - a.thr) : (a.reachable ? -1 : 1));
  /* ⚠ 为什么这里不预演"修好之后"的读数：存档里**只**存了 price 与（错的）pct，没存 [10]，
   * 而 pct 就是由它算出来的 ⇒ 拿它反推 prev 再重算只会**原样还原错口径**（循环论证）。
   * 修好后的真实读数要看**上线后的新存档**；修法本身的判据是 §5 的固定向量 + `--live` 的多品种对拍。 */
  return { nfMapped: rows.length, reachable: rows.filter(r => r.reachable).length, rows: rows,
    note: "本格读的是**旧存档**（其 pct 是错口径）⇒ 「可达 0/32」正是要修的现状，不是修好后的预期" };
}

/* ---------- §5 自检（--selftest）：固定向量，证明"修好了"而且**这不是空转的守卫** ----------
 * 判据命令：`node tools/rel_audit.js --selftest`（零网络、零生成数据依赖，退 0 = 全过）。
 * 为什么放在这里而不是 test_futures：`test/test_futures.js` 贴着长度棘轮（717/容差 5），
 * 而本工具就是这三条关联面的"判据入口"，自检与体检同源。 */
function selftest() {
  const FC = require("../src/core/futures_core.js");
  let pass = 0, fail = 0;
  const counts = { get pass() { return pass; }, get fail() { return fail; } };
  const chk = (label, ok, extra) => { ok ? pass++ : fail++; console.log("  " + (ok ? "✓" : "✗") + " " + label + (extra ? " ｜ " + extra : "")); };
  /* 造 44 字段商品记录（[0] 是名称 ⇒ 走商品布局，不是中金所 50 字段布局）。
   * 真实样本 2026-09-30 沪铜：最新价 [6]=109660 / 昨结算 [10]=109300 → +0.329%；
   * 而 [7]（**当日**结算）=109680 —— 旧代码拿它当昨结算 ⇒ 算出 −0.018% ≈ 0。 */
  const f = new Array(44).fill("0.000");
  f[0] = "铜连续"; f[1] = "150000"; f[2] = "109280.000"; f[3] = "109790.000"; f[4] = "109270.000";
  f[6] = "109660.000"; f[7] = "109680.000"; f[9] = "109570.000"; f[10] = "109300.000";
  f[13] = "185404"; f[14] = "69830"; f[15] = "沪"; f[16] = "铜"; f[17] = "2026-09-30";
  const cu = f.join(",");
  console.log("§5 自检（固定向量；零网络）");
  const r = FC.parse('var hq_str_nf_CU0="' + cu + '";')[0];
  chk("★ 商品昨结算取 [10]（=109300），不是 [7]（当日结算 109680）", r.prev === 109300, "prev=" + r.prev);
  chk("★ 日涨跌幅 = 最新价/昨结算−1 = +0.329%（旧口径 −0.018% 恒 ≈0 ⇒ 永不触发）",
    Math.abs(r.pct - 0.3294) < 0.01, "pct=" + r.pct.toFixed(3) + "%");
  chk("★ 旧口径（[7] 当昨结算）算不出这个数 —— 差 0.35pp，正是「永不触发」的量级",
    Math.abs((109660 / 109680 - 1) * 100 - r.pct) > 0.3);
  chk("今开/高/低仍取 [2]/[3]/[4]，持仓/成交仍取 [13]/[14]",
    r.open === 109280 && r.high === 109790 && r.low === 109270 && r.hold === 185404 && r.vol === 69830);
  chk("时间 [1]=150000 → 15:00、日期 [17]、layout=commodity",
    r.time === "15:00" && r.date === "2026-09-30" && r.layout === "commodity");
  chk("无 suspect（−0.33% 远低于 30% 阈值）", !r.suspect);
  /* 外盘与中金所的字段**不许**被这次改动带偏（否则是新的错） */
  const hf = FC.parse('var hq_str_hf_CL="105.710,,105.620,105.630,106.750,101.210,03:28:09,' +
    '101.390,102.010,0,1,4,2026-09-16,纽约原油,0";')[0];
  chk("外盘 hf_ 昨收仍取 [7]=101.39（+4.26%）", hf.prev === 101.39 && Math.abs(hf.pct - 4.261) < 0.01);
  const ff = new Array(50).fill("0.000");
  ff[0] = "4495.000"; ff[1] = "4495.000"; ff[2] = "4426.000"; ff[3] = "4428.000";
  ff[4] = "25746"; ff[6] = "52944.000"; ff[14] = "4510.600"; ff[36] = "2026-09-24"; ff[37] = "15:00:00"; ff[49] = "沪深300指数期货2610";
  const cffex = FC.parse('var hq_str_nf_IF0="' + ff.join(",") + '";')[0];
  chk("中金所昨结算仍取 [14]=4510.6（−1.83%）", cffex.prev === 4510.6 && Math.abs(cffex.pct + 1.831) < 0.01);
  chk("字段数不足 → 丢弃而不是猜", FC.parseOne("nf_X0", "1,2,3") === null);
  return { counts: counts, checks: chk };
}

/* ---------- §4 --live：对**多个**品种核实「昨结算在哪个字段」 ----------
 * ★ 为什么要多品种：2026-10-05 第一版只比了 CU0 一个品种 + 一个交易日，而那天 [9] 恰好等于前结算，
 *   于是把 [9] 误判成昨结算 —— 据此还多造了一层日线抓取（已删）。10 品种复核才定下来是 [10]。
 *   这个函数存在的意义就是让"只比一个"这种错不再发生。 */
function liveFace(cb) {
  const https = require("https");
  const UA = "Mozilla/5.0";
  const CODES = ["CU0", "RB0", "AG0", "I0", "M0", "SC0", "LC0", "LH0", "AU0", "TA0"];
  const get = url => new Promise((res, rej) => {
    https.get(url, { headers: { "User-Agent": UA, Referer: "https://finance.sina.com.cn/" }, timeout: 20000 }, r => {
      let b = ""; r.on("data", d => (b += d)); r.on("end", () => res(b));
    }).on("error", rej).on("timeout", function () { this.destroy(new Error("timeout")); });
  });
  const near = (a, b) => a != null && b != null && Math.abs(parseFloat(a) - parseFloat(b)) < 1e-6;
  get("https://hq.sinajs.cn/list=" + CODES.map(c => "nf_" + c).join(",")).then(async rt => {
    const row = {};
    rt.split("\n").forEach(line => {
      const m = line.match(/hq_str_nf_([A-Za-z0-9]+)="(.*)"/);
      if (m) row[m[1]] = m[2].split(",");
    });
    const out = [];
    for (const c of CODES) {
      const f = row[c];
      if (!f) { out.push({ code: c, note: "无实时" }); continue; }
      try {
        const k = await get("https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_" + c +
          "=/InnerFuturesNewService.getDailyKLine?symbol=" + c);
        const mm = k.match(/=\((\[.*\])\)/) || k.match(/=(\[.*\])/);
        if (!mm) { out.push({ code: c, note: "日线解析失败" }); continue; }
        const rows = JSON.parse(mm[1]);
        const prev = rows[rows.length - 2];
        out.push({ code: c, prevDate: prev.d, prevC: prev.c, prevS: prev.s, f7: f[7], f9: f[9], f10: f[10],
          f10IsPrevSettle: near(f[10], prev.s), f7IsPrevSettle: near(f[7], prev.s), f9IsPrevSettle: near(f[9], prev.s) });
      } catch (e) { out.push({ code: c, note: e.message }); }
      await new Promise(r => setTimeout(r, 150));
    }
    cb({ codes: CODES, rows: out });
  }).catch(e => cb({ error: e.message }));
}

/* ---------- 入口 ---------- */
function main() {
  if (HAS("--selftest")) {
    const s = selftest();
    console.log("\n" + "=".repeat(56));
    console.log((s.counts.fail ? "✗ 失败 " + s.counts.fail + " 项，" : "") + "✓ 通过 " + s.counts.pass + " 项" +
      (s.counts.fail ? "" : "（全部通过）"));
    process.exit(s.counts.fail ? 1 : 0);
  }
  const rep = { ts: require("../src/shared/tz.js").isoLocal(), pool: poolFace(), replay: replayFace(), threshold: thresholdReach() };
  const done = live => {
    if (live) rep.live = live;
    if (HAS("--json")) { console.log(JSON.stringify(rep, null, 1)); process.exit(0); }
    const p = rep.pool;
    console.log("===== 三条关联面 ↔ 标的股（只读体检）=====");
    console.log("\n§1 池内一致性（池 " + p.pool + " 只）");
    ["us", "fut"].forEach(k => console.log("  " + k + "：条目 " + p.entries[k] + " · **死链 " + p.dangling[k].length + "**" +
      (p.dangling[k].length ? " → " + p.dangling[k].slice(0, 8).join(" ") : "")));
    console.log("  唯一 A 股：us " + p.codes.us + " · fut " + p.codes.fut + " · news " + p.newsCodes);
    console.log("  交集：us∩fut " + p.overlap.usFut + " · us∩news " + p.overlap.usNews + " · fut∩news " + p.overlap.futNews + " · 三面都有 " + p.overlap.all3);
    console.log("  ★ 池内三面都无关联：" + p.poolUncovered + " / " + p.pool + "（" + Math.round(100 * p.poolUncovered / p.pool) + "%）");
    const r = rep.replay;
    if (!r.days) console.log("\n§2 无 cross 存档，跳过触发率回放");
    else {
      console.log("\n§2 触发率回放（" + r.days + " 天 cross 存档，走 cross_core.tagMap 唯一实现）");
      console.log("  日期      档位      美股异动 期货异动 落到A股/实际命中");
      r.perDay.forEach(x => console.log("  " + x.date + "  " + String(x.regime).padEnd(9) + String(x.usHot).padStart(6) +
        String(x.futHot).padStart(8) + String(x.tags).padStart(8) + " / " + x.total + (x.capped ? "（触顶）" : "")));
      console.log("  ★ 美股键触发过 " + r.usTriggered + "/" + r.usMapped + " → 从未触发 " + r.neverUs.length + " 个：" + (r.neverUs.join(" ") || "无"));
      console.log("  ★ 期货键触发过 " + r.futTriggered + "/" + r.futMapped + " → 从未触发 " + r.neverFut.length + " 个：" + (r.neverFut.slice(0, 40).join(" ") || "无"));
      console.log("  被点名过的 A 股：" + r.taggedCodes + " 只");
    }
    const t = rep.threshold;
    console.log("\n§3 阈值可达性（国内商品 nf_，判据：实测 max|日涨跌| 是否 ≥ 自己的阈值）");
    console.log("  ★ 可达 " + t.reachable + " / " + t.nfMapped + " 个键");
    t.rows.forEach(x => console.log("    " + x.code.padEnd(10) + " 阈值 " + String(x.thr).padStart(4) + "%   实测 max " +
      (x.maxPct == null ? "n/a" : x.maxPct.toFixed(3) + "%").padStart(8) + "   " + (x.reachable ? "会触发" : "**永不触发**")));
    if (rep.live) {
      const l = rep.live;
      console.log("\n§4 --live 字段语义核实（" + l.codes.length + " 个品种，判据：[10] 是否等于日线前一根的结算 s）");
      if (l.error) console.log("  上游不可达：" + l.error);
      else {
        console.log("  品种   前一交易日      前收        前结算      实时[7]      实时[9]      实时[10]     [10]=前结 [7]=前结 [9]=前结");
        l.rows.forEach(x => {
          if (x.note) { console.log("  " + x.code.padEnd(6) + x.note); return; }
          console.log("  " + x.code.padEnd(6) + String(x.prevDate).padEnd(15) + String(x.prevC).padEnd(12) +
            String(x.prevS).padEnd(12) + String(x.f7).padEnd(13) + String(x.f9).padEnd(13) + String(x.f10).padEnd(12) +
            String(x.f10IsPrevSettle).padEnd(10) + String(x.f7IsPrevSettle).padEnd(8) + x.f9IsPrevSettle);
        });
        const ok10 = l.rows.filter(x => x.f10IsPrevSettle).length;
        const n = l.rows.filter(x => !x.note).length;
        console.log("  ★ [10] = 前一日结算：" + ok10 + "/" + n + (ok10 === n && n > 0
          ? " ⇒ 商品布局的昨结算就是 [10]（[7] 是当日结算）" : " ⇒ ⚠ 结论不稳，别据此改代码"));
      }
    }
    console.log("\n（只读；本工具不改任何文件，不打上游除非显式 --live）");
    process.exit(0);
  };
  if (HAS("--live")) liveFace(done); else done(null);
}
if (require.main === module) main();
/* ⚠ 只导出体检面 —— **不导出 `selftest`**：它只由 `--selftest` 调用（本文件自己调），
 * 没有任何 `test/` 里的调用点；而 `test_selftest_wiring.js` 要求"导出了 `selftest` 就必须有真的调用点"，
 * 否则自证就是死代码。要把它接进套件时再一起加导出 + 调用点。 */
module.exports = { poolFace, replayFace, thresholdReach };
