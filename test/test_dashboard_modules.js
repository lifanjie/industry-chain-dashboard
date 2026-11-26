#!/usr/bin/env node
/* =============================================================================
 * test_dashboard_modules.js — 从 `test_dashboard.js` 拆出的**模块级离线断言**（★ N204）
 *
 * 为什么拆：`test_dashboard.js` 贴死长度棘轮（3150 = 基线 3145 + 容差 5），而它后面还要做
 *   「数据缺一份也判得了」的分档 ⇒ 先按本仓纪律（热点文件只许拆分）把**与重型装配无关**的两节搬出来：
 *   §8o 补盲区（history_export / history_backfill / fetch_fin …）＋ §8p 拆出的 core 模块
 *   （picks_regime / sentiment_ledger）。
 * 搬的是**整节、逐字**：判据一个字没改，只把外层作用域要的东西（`fs`/`path`/`DIR`/`chk`/`section`）
 *   在本文件里显式立起来 —— 那两块本来就是一个自包含的 IIFE，只用到这些。
 * 判据：`node test/test_dashboard_modules.js`（离线、<1s）；`test_dashboard.js` 仍跑它自己那一部分。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const failures = [];
function chk(label, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
function section(t) { console.log("\n=== " + t + " ==="); }

/* ================= 8o. 补盲区：四个"测试没提到"的模块（P2） =================
 * 为什么加这一节：`structure_audit` 的"测试覆盖"一栏里，有 4 个模块**在任何测试里都没出现过**：
 *   `src/server/history_export.js`、`src/server/history_backfill.js`、`src/fetch/fetch_fin.js`、`src/fetch/futures_fetch.js`。
 * 它们要么是 CLI（没有导出面，`fetch_fin`）、要么只被收盘链间接调用，于是"改坏了也没人知道"。
 * 这里只补**最小离线断言**（不联网、不写真实数据、<1s）：
 *   - 纯函数按合成输入断言（`buildText` / `buildRow` / `countFlow*` / `isWeekend` / `normalizeCodes`）；
 *   - 有副作用的路径用**临时目录**（`os.tmpdir`）验证保护逻辑（空索引不覆盖已有包、旧包判定不新鲜）；
 *   - 无法在不联网前提下执行的 CLI（`fetch_fin`）只做**静态断言**（数据根/落盘闸门/限流退避），
 *     并在标签里写明是"静态"，不假装跑过它。
 * futures_fetch 的运行时断言在 `test_futures.js`（那套更贴近期货链）；这里只钉"它被登记过"。 */
(function () {
  const os = require("os");
  const HE = require(path.join(DIR, "src", "server", "history_export.js"));
  const HI = require(path.join(DIR, "src", "core", "history_index.js"));
  const HB = require(path.join(DIR, "src", "server", "history_backfill.js"));

  section("8o. 补盲区：未被测试提到的四个模块的最小离线断言");

  /* ---- 8o.1 history_export：包文本口径 + 写盘保护 ---- */
  const idx = [
    { date: "20260915", count: 2, invalid: 0, partial: false, backfilled: false, byCode: {
      "300058": { name: "蓝色光标", price: 10.5, chg: 1.23, mainFlow: 12345678, mainPct: 0.5, amount: 98765432.7, bf: 0 },
      "600110": { name: "诺德股份", price: null, chg: null, mainFlow: null, mainPct: null, amount: null, bf: 1 } } },
    { date: "20260916", count: 1, invalid: 1, partial: true, backfilled: true, byCode: {
      "300058": { name: "蓝色光标", price: 10.8, chg: 2.86, mainFlow: -100, mainPct: -0.1, amount: 1000.4, bf: 0 } } }
  ];
  const txt = HE.buildText(idx, 20);
  chk("history_export.buildText 产出可加载的包结构", /var HISTORY_RECENT = \[/.test(txt) && /module\.exports = \{ HISTORY_RECENT/.test(txt));
  chk("history_export.buildText 逐日一行、字段顺序固定（rows 用数组不是对象；★ N365 起多一个 `nonTrade` —— 浏览器那侧的流规则要它）",
    txt.indexOf('{date:"20260915",count:2,invalid:0,partial:false,nonTrade:false,backfilled:false,rows:{') >= 0 &&
    txt.indexOf('"300058":["蓝色光标",10.5,1.23,12345678,0.5,98765433,0]') >= 0);
  chk("history_export.buildText 空值写 null（不是 undefined/NaN）", /"600110":\["诺德股份",null,null,null,null,null,1\]/.test(txt));
  chk("history_export.buildText 的 days 只保留最近 N 日", (() => {
    const one = HE.buildText(idx, 1);
    return one.indexOf("20260916") >= 0 && one.indexOf("20260915") < 0;
  })());
  chk("history_export 的 loadIndex 与 core/history_index 是同一个函数（P1 下沉后 re-export 未走样）",
    HE.loadIndex === HI.loadIndex);
  const tmpHE = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-he-"));
  try {
    /* ★ 2026-11-12：先放一份**源存档**，包才会写进 `源:` 签名（否则 isFreshToday 退回只看日期）。 */
    fs.mkdirSync(path.join(tmpHE, "history"), { recursive: true });
    fs.writeFileSync(path.join(tmpHE, "history", "20260915.json"), "{}", "utf8");
    const w = HE.write(idx, 20, tmpHE);
    chk("history_export.write 落盘并回报字节与日期", w.saved === true && w.days === 2 && w.bytes > 0 && w.dates.join(",") === "20260915,20260916",
      JSON.stringify(w.dates) + " / " + w.bytes + "B");
    chk("history_export.isFreshToday 认当天的包", HE.isFreshToday(tmpHE) === true);
    fs.appendFileSync(path.join(tmpHE, "history", "20260915.json"), " ", "utf8");
    chk("★ isFreshToday 认源存档签名：存档变了 ⇒ 不新鲜（否则盘中包挡住收盘重生成）", HE.isFreshToday(tmpHE) === false);
    const empty = HE.write([], 20, tmpHE);
    chk("history_export.write 空索引不写文件（保护已有包不被冲成空）", empty.saved === false && empty.reason === "no-history", empty.reason);
    chk("history_export.write 未因空索引清空磁盘上的包", fs.readFileSync(path.join(tmpHE, HE.OUT_NAME), "utf8").indexOf("HISTORY_RECENT") >= 0);
    fs.writeFileSync(path.join(tmpHE, HE.OUT_NAME),
      "/* history_recent.js — 最近 1 日快照（由 history_export.js 于 2020-01-01 00:00:00 生成）\n */\nconst HISTORY_RECENT = [];\n", "utf8");
    chk("history_export.isFreshToday 不认旧包", HE.isFreshToday(tmpHE) === false);
    const rr = HE.refresh(tmpHE, { force: true });
    chk("history_export.refresh 读不到存档时如实报因（不抛异常）", rr.saved === false && /无可用存档/.test(rr.reason || ""), rr.reason || rr.error);
  } finally { fs.rmSync(tmpHE, { recursive: true, force: true }); }

  /* ---- 8o.2 history_backfill：回填行的构造口径（最容易被"按今天的字段填"改坏的地方） ---- */
  const rows = [
    { d: "2026-09-14", c: 10, h: 10.2, l: 9.9, o: 10.1, v: 1000, amt: 100000 },
    { d: "2026-09-15", c: 11, h: 11.2, l: 10, o: 10.2, v: 2000.4, amt: 200000.6 }
  ];
  const flow = { "2026-09-15": { main: 1e7, xl: -2e6, mainPct: 1.234 } };
  const br = HB.buildRow("300058", { name: "蓝色光标", preset: "p", seg: "s" }, rows, flow, "2026-09-15");
  chk("history_backfill.buildRow 涨跌幅/涨跌额按**前一日收盘**算", br && br.chg === 10 && br.chgAmt === 1 && br.prevClose === 10,
    br ? "chg=" + br.chg + " chgAmt=" + br.chgAmt : "null");
  chk("history_backfill.buildRow 资金流取当日并取整", br && br.mainFlow === 10000000 && br.xlFlow === -2000000 && br.mainPct === 1.23);
  chk("history_backfill.buildRow 打 bf=1 且不可得字段为 null（换手/PE/市值/两融）",
    br && br.bf === 1 && br.turnover === null && br.pe === null && br.mcap === null && br.fcap === null);
  chk("history_backfill.buildRow 成交量/成交额取整", br && br.vol === 2000 && br.amount === 200001);
  chk("history_backfill.buildRow 无K线的日期返回 null（停牌不算失败、也不许造行）",
    HB.buildRow("300058", { name: "x" }, rows, flow, "2026-09-16") === null);
  const first = HB.buildRow("300058", { name: "x" }, rows, flow, "2026-09-14");
  chk("history_backfill.buildRow 序列首日无前收 → chg/prevClose 为 null", first && first.chg === null && first.chgAmt === null && first.prevClose === null && first.price === 10);
  chk("history_backfill.countFlowMissing 兼容数组行与对象行（两种存量格式）",
    HB.countFlowMissing({ a: [1, 2, 3, 123], b: [1, 2, 3, null], c: { mainFlow: 5 }, d: { mainFlow: null } }) === 2,
    "缺资金流的只数应为 2（b 与 d）");
  chk("history_backfill.countFlowSina 只认 fsrc==='sina' 且有值",
    HB.countFlowSina({ a: { fsrc: "sina", mainFlow: 1 }, b: { fsrc: "em", mainFlow: 1 }, c: { fsrc: "sina", mainFlow: null } }) === 1);
  chk("history_backfill.isWeekend 周末/工作日判定（与 snapshot_health 同一实现）",
    HB.isWeekend("2026-09-19") === true && HB.isWeekend("2026-09-21") === false);
  const HLS = require(path.join(DIR, "src", "server", "history_latest_sync.js")), hs = { date: "2026-11-26", stocks: { "600001": { mainFlow: 9, fsrc: "eastmoney" }, "600002": { mainFlow: 0 }, "600003": { mainFlow: 7, fsrc: "eastmoney" } } }, hl = { date: "2026-11-26", stocks: { "600001": { mainFlow: null }, "600002": { mainFlow: 5, mainFlowSrc: "sina" }, "600003": { mainFlow: 7 } } };
  const hm = HLS.mergeFlow(hl, hs); HLS.retag(hs);
  chk("★ 2026-11-27：history_latest_sync 只补 null（0/已有值不覆盖），retag 把 fsrc 变 mainFlowSrc 并重算 flowSources", hm.patched === 1 && hl.stocks["600001"].mainFlow === 9 && hl.stocks["600001"].mainFlowSrc === "eastmoney" && hl.stocks["600002"].mainFlow === 5 && hl.stocks["600003"].mainFlow === 7 && hs.flowSources.eastmoney === 2 && hs.flowSources.none === 1);
  chk("★ 2026-11-27：history_backfill 的 `--file` 同时认 `--file x` 与 `--file=x`（旧写法后者被静默忽略、退化成扫全部存档）", /_val\("--file"\)/.test(fs.readFileSync(path.join(DIR, "src", "server", "history_backfill.js"), "utf8")));
  /* ★ N13：写存档的人也必须用**日历**判非交易日（只认周末会漏节假日：中秋 09-25 是周五）；无日线数据则退回周末 */
  const calOn = !!(require("../src/shared/trading_days.js").load());
  chk("★ N13：history_backfill.isNonTradeDay 日历优先（中秋 09-25 非交易日、09-24 交易日；无日历则退回周末）",
    calOn ? (HB.isNonTradeDay("2026-09-25") === true && HB.isNonTradeDay("2026-09-24") === false)
      : (HB.isNonTradeDay("2026-09-19") === true && HB.isNonTradeDay("2026-09-21") === false));

  /* ---- 8o.3 fetch_fin：只做静态断言（它一 require 就联网抓取，不能真跑） ---- */
  const finSrc = fs.readFileSync(path.join(DIR, "src", "fetch", "fetch_fin.js"), "utf8");
  chk("【静态】fetch_fin.js 的数据根是 DATA，且不往 ROOT 写数据", /const DIR = DATA;/.test(finSrc) && !/path\.join\(ROOT,/.test(finSrc));
  chk("【静态】fetch_fin.js 默认只报告、--apply 才落盘", /const APPLY = process\.argv\.indexOf\("--apply"\) >= 0/.test(finSrc) && /if \(!APPLY\)/.test(finSrc));
  chk("【静态】fetch_fin.js 有分页上限与限流退避", /MAX_PAGES/.test(finSrc) && /await sleep\(/.test(finSrc));

  /* ---- 8o.4 futures_fetch：这里只钉"登记与可注入性"，运行时断言在 test_futures.js ---- */
  const ffSrc = fs.readFileSync(path.join(DIR, "src", "fetch", "futures_fetch.js"), "utf8");
  chk("【静态】futures_fetch.js 的抓取函数可注入（离线测试缓存/解析链路的接口还在）",
    /opts\.fetchText/.test(ffSrc) && /o\.fetchText/.test(ffSrc) || /o\.fetchText/.test(ffSrc));
  /* 断言"接口在"而不是"用哪种写法导出" —— 少一个名字就红，多导出不算坏。
   * 判据：导出对象里这 6 个名字必须各自是一个键（简写或无值赋值都算）。
   * ★ 2026-10-05：原写法把整行 `module.exports = { … };` 当字面量匹配 ⇒ 一旦换行/多导出就误报。 */
  const ffExp = (ffSrc.match(/module\.exports\s*=\s*\{([\s\S]*?)\};/) || [])[1] || "";
  const ffNames = ["fetchQuotes", "normalizeCodes", "decode", "getBuf", "TTL", "MAX_CODES"];
  const ffMissing = ffNames.filter(n => !new RegExp("(^|[,{\\s])" + n + "\\s*(,|$|:)", "m").test(ffExp));
  chk("【静态】futures_fetch.js 导出 normalizeCodes/decode/getBuf/TTL/MAX_CODES（接口在即可，不钉写法）",
    ffExp.length > 0 && ffMissing.length === 0, "缺：" + (ffMissing.join(",") || "无"));
})();

/* ================= 8p. P1/P2 拆出来的两个 core 模块（措辞口径 + 情绪台账） =================
 * 它们是"为了消除反向依赖 / 缩小热点文件"才新拆出来的，所以**测试里一开始没人提到**——
 * 而恰恰是新拆的模块最容易在两个调用方之间长出两套说法。这里钉住口径本身。 */
(function () {
  const os = require("os");
  const Regime = require(path.join(DIR, "src", "core", "picks_regime.js"));
  const Ledger = require(path.join(DIR, "src", "core", "sentiment_ledger.js"));
  const SentArchive = require(path.join(DIR, "src", "fetch", "sentiment_archive.js"));

  section("8p. 拆出的 core 模块：picks_regime / sentiment_ledger");

  /* ---- 8p.1 宽度档位：阈值是约定值，且 null 必须落"不可算"而不是"偏强" ---- */
  chk("picks_regime.breadthVerdict 五档阈值（>0.70/0.60/0.50/≥0.40/其余）",
    Regime.breadthVerdict(0.75).level === "panic" && Regime.breadthVerdict(0.65).level === "weak" &&
    Regime.breadthVerdict(0.55).level === "tiltDown" && Regime.breadthVerdict(0.45).level === "mixed" &&
    Regime.breadthVerdict(0.20).level === "strong",
    [0.75, 0.65, 0.55, 0.45, 0.20].map(v => Regime.breadthVerdict(v).level).join(","));
  chk("picks_regime.breadthVerdict 的 null 陷阱（`null >= 0` 为真，必须显式判）",
    Regime.breadthVerdict(null).level === "unknown" && Regime.breadthVerdict(NaN).level === "unknown" &&
    Regime.breadthVerdict(undefined).level === "unknown");
  chk("picks_regime.breadthVerdict 文案带百分比且口径唯一",
    /下跌占比 75%/.test(Regime.breadthVerdict(0.753).verdict), Regime.breadthVerdict(0.753).verdict);

  /* ---- 8p.2 口径冲突裁决：方向相反只能是"未定"（不许挑有利的那个说支持） ---- */
  chk("picks_regime.styleVerdict 同向 → 采信但标注「单日读数」",
    Regime.styleVerdict(1, 2).agreed === true && /单日/.test(Regime.styleVerdict(1, 2).verdict));
  chk("picks_regime.styleVerdict 反向 → 结论「未定」",
    Regime.styleVerdict(1, -2).agreed === false && /未定/.test(Regime.styleVerdict(1, -2).verdict));
  chk("picks_regime.styleVerdict 有一侧不可算 → 不下结论",
    Regime.styleVerdict(null, 2).agreed === null && /不下结论/.test(Regime.styleVerdict(null, 2).verdict));

  /* ---- 8p.3 注入契约与 t−1 口径（用模块副本隔离，避免污染 picks_core 那份单例） ---- */
  const probe = path.join(os.tmpdir(), "dsh_picks_regime_probe_" + process.pid + ".js");
  fs.copyFileSync(path.join(DIR, "src", "core", "picks_regime.js"), probe);
  try {
    const R2 = require(probe);
    chk("picks_regime 未 init 就调用 regimeAdviceOf → 立刻抛错（不静默读 undefined）", (() => {
      try { R2.regimeAdviceOf({}, 0); return false; } catch (e) { return /未 init/.test(e.message); }
    })());
    chk("picks_regime.init 拒绝空值（防止「忘了注入」变成静默降级）", (() => {
      try { R2.init(null); return false; } catch (e) { return true; }
    })());
    const stub = { REGIME_ADVICE: { byState: { "放量": "放量日别追高", "缩量": "缩量日只做低吸" }, basis: "prevDay", basisNote: "t−1",
      evidence: { byLagState: { "放量": { n: 12 } }, gate: "样本 12 < 60", marketDirByState: { "放量": 0.3 } }, note: "n" } };
    chk("picks_regime.init 可链式（返回 module.exports）", R2.init(stub) === R2);
    const ctx = { volStateAt: i => (i === 1 ? "放量" : (i === 2 ? "缩量" : null)) };
    const adv = R2.regimeAdviceOf(ctx, 2);
    chk("picks_regime.regimeAdviceOf 用 t−1 的量能状态（防操作性前视）",
      adv.statePrev === "放量" && adv.stateToday === "缩量" && adv.prevDayIdx === 1 && adv.dayIdx === 2,
      "prev=" + adv.statePrev + " today=" + adv.stateToday);
    chk("picks_regime.regimeAdviceOf 的建议/证据按 t−1 档位取，且标注「收盘后才知道」",
      adv.advice === "放量日别追高" && adv.evidence && adv.evidence.n === 12 &&
      adv.todayKnownOnlyAfterClose === true && adv.gateNote === "样本 12 < 60" && adv.marketDirFiveDay === 0.3);
  } finally { try { fs.rmSync(probe, { force: true }); } catch (e) { } }

  /* ---- 8p.4 情绪台账：天数/区间统计与"可回放"闸门 ---- */
  const tmpSL = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-sl-"));
  try {
    const empty = Ledger.coverage(tmpSL);
    chk("sentiment_ledger.coverage 目录不存在 → 0 天（不抛，可回放=否）",
      empty.days === 0 && empty.from === null && empty.to === null && empty.files.length === 0);
    fs.mkdirSync(path.join(tmpSL, "sentiment"), { recursive: true });
    ["20260105", "20260102", "20260103"].forEach(d =>
      fs.writeFileSync(path.join(tmpSL, "sentiment", d + ".json"), "{}", "utf8"));
    fs.writeFileSync(path.join(tmpSL, "sentiment", "notes.txt"), "x", "utf8");
    const cov = Ledger.coverage(tmpSL);
    chk("sentiment_ledger.coverage 只认 YYYYMMDD.json 且按日期升序给出区间",
      cov.days === 3 && cov.from === "20260102" && cov.to === "20260105" && cov.files.join(",") === "20260102,20260103,20260105",
      JSON.stringify(cov));
    const led = Ledger.inputLedger(tmpSL);
    chk("sentiment_ledger.inputLedger 存档不足门槛 → canReplay=false 且写明原因",
      led.archive.gate === 60 && led.archive.canReplay === false && /不可回放/.test(led.archive.why), led.archive.why);
    chk("sentiment_ledger.inputLedger 的「当前截面项」一律不可回放、可回放项一律标 true",
      led.snapshotOnly.every(x => x.replayable === false) && led.replayableNow.every(x => x.replayable === true) &&
      led.snapshotOnly.length >= 3 && led.replayableNow.length >= 3);
    chk("sentiment_ledger.subDir/fileOf 拼在数据根下（P4 红线：不碰项目根）",
      Ledger.fileOf(tmpSL, "20260105") === path.join(tmpSL, "sentiment", "20260105.json") &&
      Ledger.subDir(tmpSL) === path.join(tmpSL, "sentiment"));
    chk("sentiment_archive 的 re-export 与 core/sentiment_ledger 是同一个函数（P1 下沉未走样）",
      SentArchive.coverage === Ledger.coverage && SentArchive.inputLedger === Ledger.inputLedger);
    const CSlots = require(path.join(DIR, "src", "core", "cross_slots.js")), CRec = require(path.join(DIR, "src", "fetch", "cross_record.js")), s1 = CSlots.selftest(), s2 = CRec.selftest();
    chk("★ 本轮新增两模块的固定向量自证（槽位/不许写旧 + 早槽合并/台账；都含负向）", s1.ok && s2.ok, [s1, s2].map(x => x.fails.join("/") || x.n + " 项").join(" · "));
    fs.writeFileSync(path.join(tmpSL, "sectors_data.js"), 'const SECTORS = {"boards":{"industry":[{"name":"电子","code":"pt01801080","chg":-1.47,"mainFlow":-149.77,"mainPct":-3.21,"flowSrc":"tencent"}]}};\n');
    const bA = SentArchive.build(tmpSL, { date: "20261001" }), bB = SentArchive.build(tmpSL, { date: "20260930" });
    chk("★ 板块存档自描述：行带 code/flowSrc + 非交易日盖 nonTrade（交易日不盖）", bA.record.board.industry[0].code === "pt01801080" && bA.record.board.industry[0].flowSrc === "tencent" && bA.record.nonTrade === true && bB.record.nonTrade === undefined, JSON.stringify({ hol: bA.record.nonTrade === true, trd: bB.record.nonTrade }));
  } finally { fs.rmSync(tmpSL, { recursive: true, force: true }); }

  /* ---- 8p.5 picks_stats：拆出去的统计/均线叶子（纯函数，全离线） ---- */
  const Stats = require(path.join(DIR, "src", "core", "picks_stats.js"));
  chk("picks_stats.lerpScore 线性插值 + 两端夹取 + 非数返回 null",
    Stats.lerpScore(5, [[0, 0], [10, 100]]) === 50 && Stats.lerpScore(-5, [[0, 0], [10, 100]]) === 0 &&
    Stats.lerpScore(99, [[0, 0], [10, 100]]) === 100 && Stats.lerpScore(null, [[0, 0], [10, 100]]) === null,
    "mid=" + Stats.lerpScore(5, [[0, 0], [10, 100]]));
  chk("picks_stats.avgRanks 平均秩（并列取均值，不是先到先得）",
    JSON.stringify(Stats.avgRanks([10, 20, 30])) === "[1,2,3]" && JSON.stringify(Stats.avgRanks([5, 5, 9])) === "[1.5,1.5,3]",
    JSON.stringify(Stats.avgRanks([5, 5, 9])));
  const inc = [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8]];
  const dec = inc.map(p => [p[0], 9 - p[1]]);
  chk("picks_stats.rankIC 完全单调 = ±1，样本 <8 给 null（不硬算）",
    Math.abs(Stats.rankIC(inc) - 1) < 1e-9 && Math.abs(Stats.rankIC(dec) + 1) < 1e-9 && Stats.rankIC([[1, 1]]) === null,
    "inc=" + Stats.rankIC(inc) + " dec=" + Stats.rankIC(dec));
  const barsStub = { "300058": { c: [1, 2, 3, 4, 5] } };
  chk("picks_stats.maAt 取最近 n 根收盘均值",
    Stats.maAt(barsStub, "300058", 4, 3) === 4 && Stats.maAt(barsStub, "300058", 4, 9) === null,
    "ma3=" + Stats.maAt(barsStub, "300058", 4, 3));
  const c2 = Stats.chgNAt(barsStub, "300058", 4, 2);
  chk("picks_stats.chgNAt 是 N 日涨幅百分数（不足样本给 null）",
    typeof c2 === "number" && Math.abs(c2 - 66.67) < 0.5 && Stats.chgNAt(barsStub, "300058", 4, 9) === null,
    "chg2=" + c2);
  const f = Stats.fitOLS([[1], [2], [3], [4]], [2, 4, 6, 8]);
  chk("picks_stats.fitOLS 最小二乘（y=2x 的斜率必须重现；样本不足给 null）",
    !!f && Object.keys(f).some(k => Math.abs(f[k] - 2) < 1e-9) && Stats.fitOLS([[1], [2]], [1, 2]) === null,
    JSON.stringify(f));

  /* ---- 8p.6 picks_ledger：方法论门槛 / 证据台账（P2 第 3 步拆出的零依赖叶子） ---- */
  const Led = require(path.join(DIR, "src", "core", "picks_ledger.js"));
  chk("picks_ledger.MC 门槛表结构完整（grades/gates/screenT/levelLabel/banned）",
    ["grades", "gates", "screenT", "levelLabel", "banned"].every(k => k in Led.MC) && Led.MC.gates.indepDays > 0,
    "gates=" + JSON.stringify(Led.MC.gates));
  chk("picks_ledger.LEDGER_DEF 每条都带 id/name/kind/note/history（" + Led.LEDGER_DEF.length + " 条）",
    Led.LEDGER_DEF.length >= 20 &&
    Led.LEDGER_DEF.every(d => d.id && d.name && d.kind && d.note && Array.isArray(d.history) && d.history.length) &&
    Led.LEDGER_DEF.every(d => ["factor", "fact", "method", "guard", "risk"].indexOf(d.kind) >= 0));
  /* `source`（数字来自哪个口径）：2026-09-26 起**30 条全有**（L24 的历史遗留已补，用户拍板；L36 起每轮新增条目都带）。
   * 判据同时从"恰好缺一条"升级为 **schema 检查**：取值只能是下面这张口径表里的 —— 打错字当场红。 */
  const SRC_OK = ["static", "current", "divergence", "regime", "volume", "char", "promotion", "walkforward"];
  chk("picks_ledger.LEDGER_DEF 的 source（口径来源）30 条全有、取值合法",
    Led.LEDGER_DEF.every(d => SRC_OK.indexOf(d.source) >= 0),
    "缺/非法：" + (Led.LEDGER_DEF.filter(d => SRC_OK.indexOf(d.source) < 0).map(d => d.id + ":" + d.source).join(",") || "无"));
  chk("picks_ledger.evidenceGrade 无输入 → E0 且说明原因（不抛）",
    (() => { const g = Led.evidenceGrade(null); return g.grade === "E0" && /没有可用数据/.test(g.why); })());
  chk("picks_ledger.evidenceGrade 证据越多等级越高，且 why 点名未过的门槛（G1–G5）", (() => {
    const rank = { E0: 0, E1: 1, E2: 2, E3: 3, E4: 4 };
    const weak = Led.evidenceGrade({ replayable: false });
    const strong = Led.evidenceGrade({ replayable: true, hasPure: true, indepDays: 200, pairedWin: 60, pairedLose: 20, defsConsistent: true, marketStates: true });
    return rank[strong.grade] > rank[weak.grade] && /G\d/.test(strong.why);
  })());
  chk("picks_ledger.defsConsistent 三档同向才算一致（样本不足 / 有平局 / 反向都算不一致）", (() => { const mk = dirs => ({ defs: Object.fromEntries(dirs.map((d, i) => ["d" + i, { paired: { holdBetter: d > 0 ? 1 : 0, newBetter: d < 0 ? 1 : 0 } }])) });
    return Led.defsConsistent(null) === false && Led.defsConsistent({ defs: { a: { paired: { holdBetter: 1, newBetter: 0 } } } }) === false && Led.defsConsistent(mk([1, 1, 1])) === true && Led.defsConsistent(mk([1, 1, -1])) === false; })());
  const LedSig = require(path.join(DIR, "src", "core", "picks_ledger_signals.js"));
  chk("picks_ledger_signals 6 条并入 LEDGER_DEF（id L37–L42 · factor/static）", LedSig.length === 6 && LedSig.map(d => d.id).join(",") === "L37,L38,L39,L40,L41,L42" && Led.LEDGER_DEF.length === 36 && LedSig.every(d => d.kind === "factor" && d.source === "static"));
  chk("6 条信号条目如实记「未过」（净/t/状态/事件天）", LedSig.every(d => /未过/.test(d.note) && /非重叠 t/.test(d.note) && /事件天/.test(d.note) && /净/.test(d.note)));

  /* ---- 8p.7 picks_screen：候选筛选与正交化（P2 第 4 步拆出，只注入 CFG） ---- */
  const ScreenMod = require(path.join(DIR, "src", "core", "picks_screen.js"));
  chk("picks_screen.SCREEN 门槛与 picks_ledger.MC 同源（minT=MC.screenT、needCost）",
    ScreenMod.SCREEN.minT === Led.MC.screenT && ScreenMod.SCREEN.needCost === true,
    JSON.stringify(ScreenMod.SCREEN));
  chk("picks_screen 导出面完整（init/SCREEN/chainStrengthAt/residualize/screenIC）",
    typeof ScreenMod.init === "function" && ["SCREEN", "chainStrengthAt", "residualize", "screenIC"].every(k => k in ScreenMod));
  chk("picks_screen.residualize 样本不足（<12 行）返回 null，而不是硬给一个相关系数",
    ScreenMod.residualize([], "prev20", "res") === null);
  chk("picks_screen.residualize 够样本时给出 {corr, ok}（正交化诊断，不是静默通过）", (() => {
    const rows = [];
    for (let i = 0; i < 14; i++) rows.push({ score: i, prev20: (i % 2 ? 1 : -1) * (i + 1) });
    const r = ScreenMod.residualize(rows, "prev20", "res");
    return !!r && typeof r.ok === "boolean" && typeof r.corr === "number" && isFinite(r.corr);
  })());

  /* ---- 8p.8 picks_log：日志台账工具（P2 第 5 步拆出） ---- */
  const PLog = require(path.join(DIR, "src", "core", "picks_log.js"));
  chk("picks_log 导出 mergeDays/trimLegacy 且都是函数",
    typeof PLog.mergeDays === "function" && typeof PLog.trimLegacy === "function");
  chk("picks_log.mergeDays 不抛且保留两天的数据（回放/实盘的合并语义由 test_picks 全量钉住）", (() => {
    const live = [{ date: "20260924", picks: ["A"], source: "live" }];
    const replay = [{ date: "20260924", picks: ["B"], source: "replay" }, { date: "20260925", picks: ["C"], source: "replay" }];
    const mm = PLog.mergeDays(live, replay);
    if (mm == null) return false;
    const arr = Array.isArray(mm) ? mm : (mm.days || mm.list || []);
    return arr.length >= 2 && JSON.stringify(arr).indexOf("20260925") >= 0;
  })(), (() => { try { return JSON.stringify(PLog.mergeDays([{ date: "20260924", source: "live" }], [{ date: "20260925", source: "replay" }])).slice(0, 160); } catch (e) { return "抛异常：" + e.message; } })());
  chk("picks_log.trimLegacy 做面板瘦身：只留结论要用的字段（丢掉整份 raw/其余键）", (() => {
    const B = {
      panel: { mainHorizon: "5", days: 240, horizons: [1, 3, 5], scorecard: { a: 1 }, profile: "swing", profileLabel: "中线", indepWindows: 12, holdRule: "x" },
      defs: { L1: { top: [1], selected: 2, warmupExcluded: 3, paired: { ok: true }, groups: { new: { "5": { n: 9, mean: 1, exc: 0.5, resid: 0.1, win: 60, winNet: 55, netAt: 0.2, netAtOpen: 0.1, verdict: "有效", junk: "drop" }, prev20: 0.3 }, absent: null } } },
      baseline: { b: 1 }, exitRule: { rule: "r", roundTripCostPct: 0.3, profileLabel: "中线", junk: 1 }, raw: { huge: true }
    };
    const out = PLog.trimLegacy(B);
    const g = out.defs.L1.groups["new"];
    return out.panel.mainHorizon === "5" && out.panel.days === 240 && out.defs.L1.top && out.defs.L1.paired &&
      g && g.n === 9 && g.verdict === "有效" && g.prev20 === 0.3 &&   /* 组字段是**扁平**拷贝（不是按 horizon 再套一层） */
      g.junk === undefined &&            /* 组内只留白名单字段 */
      !("raw" in out) &&                 /* 整份面板不进数据包 */
      out.exitRule && out.exitRule.junk === undefined;
  })());

  /* ---- 8p.9 picks_factors：候选因子与 IC（P2 第 7 步拆出，注入 CFG/panelDays/hasOHLC） ---- */
  const Facts = require(path.join(DIR, "src", "core", "picks_factors.js"));
  const PCore = require(path.join(DIR, "src", "core", "picks_core.js"));
  const FACTS_EXPORTS = ["init", "charAt", "EXTRA_FACTORS", "extraFactors", "IC_FACTORS", "verdictIC", "factorIC", "charCheck", "compositeIC"];
  chk("picks_factors 导出面完整（" + FACTS_EXPORTS.join("/") + "）",
    FACTS_EXPORTS.every(k => k in Facts), FACTS_EXPORTS.filter(k => !(k in Facts)).join(", ") || "9 个键都在");
  chk("picks_factors 与 picks_core 共用**同一批**因子定义（别名指向同一个对象，不是拷贝；★ 候选数取**结构等式**「内置 21 + `formulas_ext` 登记数」，两张表不同步即红）",
    Facts.EXTRA_FACTORS === PCore.EXTRA_FACTORS && Facts.IC_FACTORS === PCore.IC_FACTORS &&
    Facts.EXTRA_FACTORS.length === 21 + Facts.EXT_FORMULAS.length && Facts.IC_FACTORS.filter(f => f.candidate).length === Facts.EXTRA_FACTORS.length);
  /* 注入契约：要测"未 init"就必须拿到**一份全新实例**（单例已被 picks_core init 过）。
   * ⚠ 不能用"复制到 tmp 再 require"的老办法：本模块有相对 require（`./picks_stats.js` 等），
   *    换个目录就解析失败（实测：`Cannot find module`）。改用 vm + 定向 require —— 既拿到新实例，
   *    又让相对路径仍指向 src/core，且不往仓库里落临时文件。 */
  const vm = require("vm");
  const fctx = { module: { exports: {} }, exports: {}, console: console };
  fctx.require = p => require(p.charAt(0) === "." ? path.join(DIR, "src", "core", p) : p);
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "src", "core", "picks_factors.js"), "utf8"), fctx,
    { filename: "picks_factors.js" });
  {
    const F2 = fctx.module.exports;
    chk("picks_factors 未 init 就调用 → 立刻抛错（不静默算出一堆 undefined）", (() => {
      try { F2.charAt({ X: { c: [1, 2, 3], h: [1, 2, 3], l: [1, 2, 3] } }, "X", 2, 1); return false; } catch (e) { return true; }
    })());
    chk("picks_factors.init 拒绝缺 CFG/panelDays/hasOHLC（防「忘了注入」变成静默降级）", (() => {
      const bad = [];
      try { F2.init(null); bad.push("null"); } catch (e) { }
      try { F2.init({ CFG: {} }); bad.push("缺 panelDays"); } catch (e) { }
      try { F2.init({ CFG: {}, panelDays: () => ({}) }); bad.push("缺 hasOHLC"); } catch (e) { }
      return bad.length === 0;
    })());
    const stubCFG = { CHAR: { win: 30, bigPct: 5, limitPct: 9.8, W_SIGMA: 3, W_AMP: 1.5, W_BIG: 2, W_LU: 3 } };
    chk("picks_factors.init 可链式（返回 module.exports）", F2.init({ CFG: stubCFG, panelDays: () => ({ error: "stub" }), hasOHLC: () => true }) === F2);
    const flat = { X: { c: new Array(40).fill(10), h: new Array(40).fill(10), l: new Array(40).fill(10) } };
    const a0 = F2.charAt(flat, "X", 35, 30);
    chk("注入 hasOHLC 后 charAt 真的算得出（死平价 → s=0；注入路径通了，且 `round` 拿得到）",
      !!a0 && a0.s === 0 && a0.days === 30 && a0.turnoverIncluded === false, JSON.stringify(a0));
    chk("注入 panelDays 被 factorIC 真正用到（stub 返回 error 时原样透出，不自己造面板）",
      (() => { const r = F2.factorIC({}, { horizons: [3] }); return !!r && r.error === "stub"; })());
    chk("picks_factors.verdictIC 三档措辞（样本不足 / 不稳定 / 无预测力）",
      F2.verdictIC(0.03, true, 5, 3, true) === "样本不足" &&
      /不稳定/.test(F2.verdictIC(0.03, false, 40, 3, true)) &&
      /无预测力/.test(F2.verdictIC(0.005, true, 40, 1.2, true)));
  }

  /* ★ 工具盲点守卫（P2 第 7 步实际踩到 `round`）：`picks_split_plan` 的 ② 只认"**当前**在
   * picks_core 里的顶层声明"—— 早前几步已经拆出去、在 picks_core 里只剩别名（`const round = Stats.round`）
   * 的名字它看不见，于是"新模块少 require 一个依赖"不会被它拦下：静态不报、要等真数据跑到那一行才
   * ReferenceError（`charAt` 里的 `round` 就是这么漏的）。
   * 判据：picks_core 里 `NAME = <require 进来的模块名>.NAME` 形态的别名，若出现在某个拆分模块里，
   * 该模块必须自己绑定它（`const/let/var … NAME =` / `function NAME(` / `NAME = Mod.NAME`）。 */
  (function () {
    /* ⚠ 必须先剥注释与字符串，并且**只认"值位置"的使用**：`{ round: "十五", verdict: "成立" }` 这类
     * 数据表里的键名/文案不是对函数的引用（第一版没剥，直接报了 8 条假违例）。
     * ⚠ 第 16 步补洞：整行注释（行首那对斜杠）之外还要剥**行尾**注释 —— 否则新模块在注释里提一个
     *   宿主别名就被报成"自由标识符"（实测 2 条假违例：picks_wf:panelReport、picks_panel:wfSeries）；
     *   这一步必须排在字符串/模板之后：那时剩下的斜杠对一定是真注释，所以只减假违例、不掩盖真用法。 */
    const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/[^\n]*/gm, " ");
    const strip = t => stripComments(t)
      .replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''").replace(/`(?:\\.|[^`\\])*`/g, "``")
      .replace(/(^|\s)\/\/[^\n]*/g, " ");
    const usedAsValue = (text, n) => new RegExp("(^|[^\\w$.])" + n + "(?![\\w$])(?!\\s*:)", "m").test(text);
    /* ⚠ 别名清单要在**只剥注释**的源码上取：`require("./picks_stats.js")` 里的路径是字符串，
     * 连字符串一起剥掉就一个 require 都认不出来（实测：靶子数变成 0，守卫静默变成永远通过）。 */
    const coreRaw = stripComments(fs.readFileSync(path.join(DIR, "src", "core", "picks_core.js"), "utf8"));
    const modVars = new Set();
    [...coreRaw.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*require\(["']\.\/([\w.]+)["']\)/g)].forEach(m => modVars.add(m[1]));
    const aliasNames = new Set();
    [...coreRaw.matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/g)].forEach(m => {
      if (modVars.has(m[2]) && m[1] === m[3]) aliasNames.add(m[1]);
    });
    const files = fs.readdirSync(path.join(DIR, "src", "core")).filter(f => /^picks_.+\.js$/.test(f) && f !== "picks_core.js");
    const offenders = [];
    files.forEach(f => {
      const text = strip(fs.readFileSync(path.join(DIR, "src", "core", f), "utf8"));
      aliasNames.forEach(n => {
        if (!usedAsValue(text, n)) return;
        /* 绑定判据（两条都要，缺一会误报）：
         *   A 无初始化的声明：`let level, verdict;`（`[^=;\n]*` 保证不是"在等号右边被用到"）
         *   B 声明列表里的某一项：`const fitOLS = Stats.fitOLS, round = Stats.round, …` */
        const bound = new RegExp("(?:const|let|var)\\s+[^=;\\n]*\\b" + n + "\\b").test(text) ||
          new RegExp("(?:const|let|var)\\s+[^;\\n]*\\b" + n + "\\b\\s*=").test(text) ||
          new RegExp("function\\s+" + n + "\\b").test(text) ||
          new RegExp("\\b" + n + "\\s*=\\s*[A-Za-z_$][\\w$]*\\." + n + "\\b").test(text) ||
          new RegExp("\\b" + n + "\\s*=\\s*deps\\." + n + "\\b").test(text);
        if (!bound) offenders.push(f + ":" + n);
      });
    });
    /* 顺带把"守卫自己"也守住：靶子数 < 10 说明别名提取失效（如上面那个剥字符串的坑），
     * 那时 `offenders` 恒为空 —— 这条断言必须因此变红，而不是静默通过。 */
    chk("拆分模块不留**自由标识符**（picks_core 的别名必须在新模块自己 require / 由宿主注入）",
      offenders.length === 0 && aliasNames.size >= 10,
      (offenders.join(", ") || "无自由标识符") + " ｜ 靶子 " + aliasNames.size + " 个：" + [...aliasNames].sort().join(","));
  })();
})();

console.log("\n" + "=".repeat(56));
console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
