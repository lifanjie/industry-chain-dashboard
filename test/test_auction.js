#!/usr/bin/env node
/* =============================================================================
 * test_auction.js — 竞价链接入的判据守卫（★ 2026-11-17：晚点窗口 / 竞价存档 / 候选轨迹 / keepMeta / 前端块）
 *
 * 覆盖五个新件 + 四处既有文件的新守卫：
 *   src/server/auction_archive.js · src/fetch/auction_fetch.js · src/server/auction_marks.js ·
 *   public/js/auction_view.js · snapshot_schedule 晚窗 · snapshot_core 存档钩子 · ashare_source keepMeta ·
 *   server 路由 · boot_timers 接线 · 前端四处登记。
 *
 * 三条纪律（与 test_phase_windows 一致）：
 *   · 零上游：取数一律注入假 fetcher / 假 SDK client；存档用临时数据目录。全程不碰网络、不碰真实 data/。
 *   · 判不了也 chk（N177）：没有数据态分支，项数恒定。
 *   · 每个"该是 null/拒"的反例都成对给一个"该命中"的正例。
 *
 * 用法：node test/test_auction.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? "  ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");
const at = (h, m) => new Date(2026, 10, 17, h, m, 0);      /* 2026-11-17 周二，交易日 */
const DAY = "2026-11-17";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-auction-"));
const rm = p => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { } };
const src = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");

const SCH = require(path.join(ROOT, "src", "server", "snapshot_schedule.js"));
const AA = require(path.join(ROOT, "src", "server", "auction_archive.js"));
const AF = require(path.join(ROOT, "src", "fetch", "auction_fetch.js"));
const AM = require(path.join(ROOT, "src", "server", "auction_marks.js"));
const IM = require(path.join(ROOT, "src", "server", "intraday_marks.js"));
const A = require(path.join(ROOT, "src", "fetch", "ashare_source.js"));

const inWindow = d => { const m = d.getHours() * 60 + d.getMinutes(); return (m >= 565 && m <= 690) || (m >= 780 && m <= 905); };
const OPEN = () => false, CLOSED = () => true, UNKNOWN = () => null;
const envOf = extra => Object.assign({ ASHARE_USAGE_FILE: path.join(tmp, "usage.json"), ASHARE_GAP_MS: "0" }, extra || {});

(async function main() {
  /* ==================== 1. auction_fetch.summarize：固定向量 + 负向 ==================== */
  section("1. summarize 纯函数（固定向量 selftest + 负向）");
  {
    const st = AF.selftest();
    chk("selftest 全过且 ≥11 条向量", st.ok && st.n >= 11, "n=" + st.n + (st.fails.length ? " fails=" + st.fails.join(",") : ""));
    chk("summarize(null,null) 不抛、n=0", AF.summarize(null, null).n === 0);
    chk("volume 累计取末行不求和（4 行 5/20/30/60 ⇒ 60 而非 115）", AF.summarize([{ time: "09:15", price: 1, volume: 5 }, { time: "09:24", price: 1, volume: 60 }], null).volTotal === 60);
  }

  /* ==================== 2. ashare_source keepMeta：opt-in 才带 meta ==================== */
  section("2. keepMeta（厂商信封 meta 只在 opt-in 时带出；norm 默认不泄漏）");
  {
    const env = { ok: true, data: [{ time: "09:15", price: 10, volume: 5 }], preclose_px: 9.5, open_px: 10, is_limit_up: false, up_px: 11 };
    const cli = { request: () => Promise.resolve(env) };
    const r1 = await A.call("request", ["/v1/auction", { code: "x" }], { client: cli, env: envOf(), noBudget: true, keepMeta: true });
    chk("keepMeta:true ⇒ meta 带出（preclose_px/up_px）且 rows 仍在", r1.ok && r1.meta && r1.meta.preclose_px === 9.5 && r1.meta.up_px === 11 && r1.rows.length === 1);
    const r2 = await A.call("request", ["/v1/auction", { code: "x" }], { client: cli, env: envOf(), noBudget: true });
    chk("反例：不传 keepMeta ⇒ meta 不带（默认契约不变）", r2.ok && r2.meta === undefined);
    chk("反例：norm 本身不给 meta（opt-in 只在 call 层）", A.norm({ ok: true, data: [1], is_limit_up: true }).meta === undefined);
  }

  /* ==================== 3. snapshot_schedule 晚窗：顺序 / 去重 / 休市 ==================== */
  section("3. 晚竞价窗口（09:23–09:25）：一天一次、排在早分支之前、休市不做");
  {
    const due = (h, m, o) => SCH.dueSnapshot(at(h, m), Object.assign({ inWindow: inWindow, closedDay: OPEN }, o || {}));
    chk("09:15 ⇒ 早竞价命中", (due(9, 15) || {}).kind === "auction");
    chk("09:16 早已做过 ⇒ null（晚窗还没到）", due(9, 16, { lastAuctionDay: DAY }) === null);
    chk("09:22 ⇒ null（晚窗 09:23 才开始）", due(9, 22, { lastAuctionDay: DAY }) === null);
    chk("09:23 早已做过 ⇒ 晚竞价命中", (due(9, 23, { lastAuctionDay: DAY }) || {}).kind === "auction-late");
    chk("★ 顺序守卫：09:23 早**未**做过也必须是晚竞价（晚分支在早分支之前，否则被短路）", (due(9, 23) || {}).kind === "auction-late");
    chk("09:24 晚已做过 ⇒ null", due(9, 24, { lastAuctionDay: DAY, lastAuctionLateDay: DAY }) === null);
    chk("09:25 ⇒ 盘中（in-session，晚窗不含 09:25）", (due(9, 25) || {}).kind === "in-session");
    chk("反例：休市日 09:23 ⇒ null", SCH.dueSnapshot(at(9, 23), { inWindow: inWindow, closedDay: CLOSED }) === null);
    chk("常量导出：AUCTION_LATE_FROM=563 / AUCTION_LATE_TO=565", SCH.AUCTION_LATE_FROM === 563 && SCH.AUCTION_LATE_TO === 565);
  }

  /* ==================== 4. auction_archive：零成功 / 缩减 / 幂等 / 坏档拒写 / pro 并入 ==================== */
  section("4. 竞价存档（临时根；零成功不存、坏档拒覆盖、字段缩减、幂等、pro 并入）");
  {
    const d1 = path.join(tmp, "arch1");
    chk("零成功 ⇒ 不存档", AA.append(d1, "auction", { count: 0, date: DAY, ts: "T0", stocks: {} }).saved === false);
    chk("无交易日 ⇒ 不存档", AA.append(d1, "auction", { count: 1, ts: "T0", stocks: { a: { price: 1 } } }).saved === false);
    const snap = { count: 2, pool: 2, date: DAY, ts: "T1", source: "eastmoney", stocks: { a: { name: "甲", price: 1, vol: 2, amount: 3, open: 0.9, prevClose: 1, high: 1.1, low: 0.8, mainFlow: 999, src: "eastmoney" }, b: { price: 2 } } };
    const w1 = AA.append(d1, "auction", snap);
    chk("正常存档 ⇒ saved、samples=1", w1.saved === true && w1.samples === 1);
    const day1 = AA.readDay(d1, DAY);
    chk("字段缩减：有 p/v/pc，**资金流不进竞价存档**", day1.samples[0].stocks.a.p === 1 && day1.samples[0].stocks.a.v === 2 && day1.samples[0].stocks.a.pc === 1 && JSON.stringify(day1).indexOf("mainFlow") < 0);
    chk("同 kind+ts 再来 ⇒ 幂等不重复", AA.append(d1, "auction", snap).saved === false && AA.readDay(d1, DAY).samples.length === 1);
    chk("晚点第二份 ⇒ samples=2", AA.append(d1, "auction-late", Object.assign({}, snap, { ts: "T2" })).saved === true && AA.readDay(d1, DAY).samples.length === 2);
    chk("pro 候选逐笔并入同日 pro 段", AA.appendPro(d1, DAY, [{ code: "600519", summary: { n: 1 }, rows: [] }]).saved === true && AA.readDay(d1, DAY).pro.entries.length === 1);
    const d2 = path.join(tmp, "arch2");
    fs.mkdirSync(path.join(d2, AA.DIR_NAME), { recursive: true });
    fs.writeFileSync(path.join(d2, AA.DIR_NAME, "20261117.json"), "{bad json");
    chk("坏存档 ⇒ 拒覆盖（fail-closed）", AA.append(d2, "auction", snap).saved === false);
    chk("readDay 缺失 ⇒ {missing:true}", AA.readDay(path.join(tmp, "nope"), DAY).missing === true);
  }

  /* ==================== 5. auction_marks.dueFetch：≥09:26 一天一次、判不了不做 ==================== */
  section("5. 候选轨迹窗口（≥09:26 一天一次；日历判不了 ⇒ 不做）");
  {
    chk("09:25 ⇒ null（竞价未结束）", AM.dueFetch(at(9, 25), { closedDay: OPEN }) === null);
    chk("09:26 ⇒ 命中", (AM.dueFetch(at(9, 26), { closedDay: OPEN }) || {}).day === DAY);
    chk("14:00 仍命中（当天补跑也可以）", (AM.dueFetch(at(14, 0), { closedDay: OPEN }) || {}).day === DAY);
    chk("已做过 ⇒ null", AM.dueFetch(at(9, 30), { closedDay: OPEN, lastDay: DAY }) === null);
    chk("休市 ⇒ null", AM.dueFetch(at(9, 30), { closedDay: CLOSED }) === null);
    chk("★ 日历判不了（null）⇒ null（不猜）", AM.dueFetch(at(9, 30), { closedDay: UNKNOWN }) === null);
    chk("未注入 closedDay ⇒ null", AM.dueFetch(at(9, 30), {}) === null);
  }

  /* ==================== 6. candidates：名单四块 ∪ 持仓、去重 ==================== */
  section("6. 候选集合（盘中名单四块 ∪ 持仓，去重；台账坏不阻断）");
  {
    const d3 = path.join(tmp, "cand1");
    fs.mkdirSync(d3, { recursive: true });
    IM.write(d3, { plans: { short: { rows: [{ code: "600519", name: "贵州茅台" }], codes: ["600519"], n: 1 }, mid: { codes: ["000001"], n: 1 }, left: { rows: [], codes: [], n: 0 }, right: { codes: ["600519"], n: 1 } } });
    const c = AM.candidates(d3);
    chk("四块并集去重 ⇒ 000001/600519 两只", c.codes.length === 2 && c.codes.indexOf("600519") >= 0 && c.codes.indexOf("000001") >= 0);
    chk("名称从 rows 带出", c.names["600519"] === "贵州茅台");
    const c0 = AM.candidates(path.join(tmp, "cand-empty"));
    chk("名单/持仓都没有 ⇒ 空集合（不抛）", c0.codes.length === 0);
  }

  /* ==================== 7. refresh：注入假取数 ⇒ 产物诚实、失败不冒充、存档并入 ==================== */
  section("7. refresh 编排（注入假 fetcher；失败逐只列；窗口闸门）");
  {
    const d4 = path.join(tmp, "marks1");
    fs.mkdirSync(d4, { recursive: true });
    IM.write(d4, { plans: { short: { rows: [{ code: "600519", name: "贵州茅台" }], codes: ["600519"], n: 1 }, mid: { codes: ["000001"], n: 1 }, left: { n: 0 }, right: { n: 0 } } });
    const fake = async codes => codes.map(c => {
      const ok = c !== "000001";
      const rows = [{ time: "09:15", price: 10, volume: 5 }, { time: "09:24", price: 10.5, volume: 60 }];
      const meta = { preclose_px: 10, open_px: 10.5, is_limit_up: false, is_limit_down: false };
      return { code: c, ok: ok, rows: ok ? rows : null, meta: ok ? meta : null, summary: ok ? AF.summarize(rows, meta) : null, reason: ok ? null : "上游失败", state: ok ? "ok" : "upstream_fail" };
    });
    AM.reset();
    const r = await AM.refresh(d4, { force: true, _fetch: fake, now: at(9, 30) });
    chk("force ⇒ saved、n=1/requested=2/failed=1", r.saved === true && r.n === 1 && r.requested === 2 && r.failed === 1);
    const j = AM.read(d4);
    chk("产物只含成功只，失败逐只带原因", j.candidates.length === 1 && j.candidates[0].code === "600519" && j.failed[0].code === "000001" && /上游失败/.test(j.failed[0].reason));
    chk("逐笔行并入当日存档 pro 段", AA.readDay(d4, DAY).pro.entries.length === 1);
    chk("候选 0 只 ⇒ saved:false 说清原因", (await AM.refresh(path.join(tmp, "marks-empty"), { force: true, _fetch: fake })).saved === false);
    AM.reset();
    chk("09:25 非 force ⇒ 不取（未到点）", (await AM.refresh(d4, { _fetch: fake, now: at(9, 25) })).saved === false);
    chk("09:26 非 force ⇒ 取", (await AM.refresh(d4, { _fetch: fake, now: at(9, 26) })).saved === true);
    chk("同日再来 ⇒ 不取（一天一次）", (await AM.refresh(d4, { _fetch: fake, now: at(9, 30) })).saved === false);
    chk("read 缺失 ⇒ {missing:true}（「还没有」不是错误）", AM.read(path.join(tmp, "no-marks")).missing === true);
  }

  /* ==================== 8. allGuard：全池手动入口的预算闸（超余量/坏台账 ⇒ 拒） ==================== */
  section("8. 全池预算闸守卫（调闸先问人；fail-closed）");
  {
    const uf = path.join(tmp, "guard-usage.json");
    const env = envOf({ ASHARE_USAGE_FILE: uf, ASHARE_MAX_CALLS_PER_DAY: "2000" });
    fs.writeFileSync(uf, JSON.stringify({ day: A.dayKey(), used: 1990, ts: new Date().toISOString() }));
    const g1 = AM.allGuard(2220, env);
    chk("全池 2220 > 余量 10 ⇒ 拒，且点名「先问人」", g1.ok === false && /先问人/.test(g1.reason), g1.reason);
    chk("候选 5 只 ≤ 余量 ⇒ 放行", AM.allGuard(5, env).ok === true);
    const badUf = path.join(tmp, "guard-bad.json");
    fs.writeFileSync(badUf, "{bad json");
    chk("台账内容坏 ⇒ 拒（fail-closed，与 call 层同语义）", AM.allGuard(5, envOf({ ASHARE_USAGE_FILE: badUf, ASHARE_MAX_CALLS_PER_DAY: "2000" })).ok === false);
    chk("台账文件还没建（ENOENT）⇒ 当 0 放行（readUsage 既定语义，不是「读不出」）", AM.allGuard(5, envOf({ ASHARE_USAGE_FILE: path.join(tmp, "not-yet.json"), ASHARE_MAX_CALLS_PER_DAY: "2000" })).ok === true);
    chk("闸关（max=0）⇒ 放行（与 call 层同语义）", AM.allGuard(2220, envOf({ ASHARE_MAX_CALLS_PER_DAY: "0" })).ok === true);
  }

  /* ==================== 9. CLI 入参闸门（真 spawn） ==================== */
  section("9. CLI（--help 退 0 / 未知标志退 2）");
  {
    const cli = path.join(ROOT, "src", "server", "auction_marks.js");
    let helpOk = false;
    try { execFileSync(process.execPath, [cli, "--help"], { cwd: ROOT, encoding: "utf8", timeout: 30000 }); helpOk = true; } catch (e) { helpOk = false; }
    chk("--help ⇒ exit 0", helpOk);
    let badCode = null;
    try { execFileSync(process.execPath, [cli, "--bogus"], { cwd: ROOT, encoding: "utf8", timeout: 30000 }); } catch (e) { badCode = e.status; }
    chk("未知标志 ⇒ exit 2", badCode === 2, "status=" + badCode);
  }

  /* ==================== 10. 前端块 + 四处登记 + 壳版本 ==================== */
  section("10. 前端（四处登记 / 壳版本 / 无内联 on* / 钩子接线）");
  {
    chk("① 桌面页 + 竞价页 <script src> 登记（含 2026-11-28 新增两个脚本）", src("public/storage_dashboard.html").indexOf('src="auction_view.js"') >= 0 && src("public/auction.html").indexOf('src="auction_h1h2.js"') >= 0 && src("public/auction.html").indexOf('src="market_clock.js"') >= 0);
    chk("② sw.js SHELL 登记（auction_view + market_clock + auction_h1h2）", src("public/sw.js").indexOf('"./auction_view.js"') >= 0 && src("public/sw.js").indexOf('"./market_clock.js"') >= 0 && src("public/sw.js").indexOf('"./auction_h1h2.js"') >= 0);
    chk("③ server.js STATIC_ALLOW 登记（market_clock / auction_h1h2）", src("server.js").indexOf('"auction_view.js"') >= 0 && src("server.js").indexOf('"market_clock.js"') >= 0 && src("server.js").indexOf('"auction_h1h2.js"') >= 0);
    chk("④ pack_deploy FRONTEND 登记（market_clock / auction_h1h2）", src("tools/pack_deploy.js").indexOf("public/js/auction_view.js") >= 0 && src("tools/pack_deploy.js").indexOf("public/js/market_clock.js") >= 0 && src("tools/pack_deploy.js").indexOf("public/js/auction_h1h2.js") >= 0);
    const vm = src("public/sw.js").match(/const CACHE = "dsh-shell-v(\d+)"/);
    chk("壳版本 ≥ v222（SHELL 变了必须升）", vm && +vm[1] >= 222, vm ? "v" + vm[1] : "(无 CACHE)");
    const av = src("public/js/auction_view.js");
    chk("auction_view 无内联 on*（CSP 强制）", !/\son[a-z]+\s*=\s*["']/i.test(av));
    chk("auction_view 文本全走 esc()", av.indexOf("esc(") >= 0 && av.indexOf("auctionBlockHtml") >= 0);
    const iv = src("public/js/picks_intra_view.js");
    chk("picks_intra_view 钩子：loadAuctionMarks 随盘中名单拉 + 尾部拼 auctionBlockHtml", iv.indexOf("loadAuctionMarks(cb)") >= 0 && iv.indexOf("auctionBlockHtml()") >= 0);
  }

  /* ==================== 11. 服务端接线（静态守卫） ==================== */
  section("11. 接线（boot_timers / snapshot_core 钩子 / server 路由 / keepMeta 分支）");
  {
    chk("boot_timers 挂 auction_marks.start", src("src/server/boot_timers.js").indexOf('auction_marks.js").start(DATA)') >= 0);
    const sc = src("src/server/snapshot_core.js");
    chk("snapshot_core 存档钩子（早/晚都存）+ 晚窗 reason", sc.indexOf("AA.append(dir, kind, snap)") >= 0 && sc.indexOf("auction-late") >= 0 && sc.indexOf("竞价窗口(晚)") >= 0);
    chk("server.js /api/auction-marks 路由", src("server.js").indexOf("/api/auction-marks") >= 0);
    chk("ashare_source keepMeta 分支在 call 层", src("src/fetch/ashare_source.js").indexOf("o.keepMeta") >= 0);
  }

  section("12. 竞价页字段口径 + 信号涨红跌绿 + 筛选芯片高亮/表头排序/处理器撞名（涨跌%/现价/涨停/KPI/轮询/颜色/语义/芯片正则/排序键）");
  { const aa = src("public/js/auction_app.js"), css = src("public/css/auction.css"), av = src("src/server/auction_vol_ratio.js"), as = src("public/js/auction_spark.js"), at = src("src/server/auction_trend_candidate.js"), mc = src("public/js/market_clock.js"), ah = src("public/js/auction_h1h2.js"), has = s => aa.indexOf(s) >= 0, lacks = s => aa.indexOf(s) < 0, au = src("public/auction.html"), hasH = s => au.indexOf(s) >= 0, lacksH = s => au.indexOf(s) < 0;
    chk("正：涨跌%mk.chg·现价mk.price·涨停chg·KPI chgSum·ulist·rowspan·aucCls=down·触涨停buy·触跌停sell·sig-buy红/sig-sell绿·芯片正则修复·amount排序·spark拦截", has("m.chg != null ? m.chg : (sa(c).chgPct") && has("m.price != null ? m.price : (sa(c).openPx") && ah.indexOf("r.chg >= limPct - 0.6") >= 0 && has("chgSum += m.chg") && has("/api/ulist?secids=") && has('rowspan="2"') && has('v < 0 ? "down"') && has('cls: "sig-buy", dir: "buy"') && has('cls: "sig-sell", dir: "sell"') && /\.sig-buy\s*\{[^}]*var\(--up/.test(css) && /\.sig-sell\s*\{[^}]*var\(--down/.test(css) && has('replace(/[\\[\\]"]/g') && has('amount: { label: "额(亿)"') && has('key === "spark"') && has('var aucFilterKey =') && has('window.aucFilter = aucSetFilter') && av.indexOf("function histVolMap") >= 0 && av.indexOf("function enrich") >= 0 && av.indexOf("cnt >= 2") >= 0 && has("auctionVolRatio") && has("marketSig") && has("筛选后 0 只") && as.indexOf("function trendOf") >= 0 && as.indexOf("function sparkSvg") >= 0 && has("trendOf(") && has("auc-trend") && at.indexOf("FROZEN_AT") >= 0 && at.indexOf("尾盘抢筹") >= 0 && at.indexOf("走查中") >= 0 && at.indexOf("auctionTrendRally") >= 0 && at.indexOf("auctionTrendDump") >= 0 && at.indexOf("auctionTrendFlat") >= 0 && at.indexOf("CANDIDATES") >= 0 && aa.slice(aa.indexOf("function signalOf"), aa.indexOf("function aucCls")).indexOf("trendOf") < 0 && has('aucRefreshIv') && has('setTimeout(aucTick') && mc.indexOf("getDay() === 0") >= 0 && has("auc-missing") && has("AUC_MAX") && has("aucMarksStale") && has("覆盖 ") && has("竞价产物 ") && ah.indexOf("function aucMarksStale") >= 0 && ah.indexOf("function renderH1H2") >= 0 && lacks("function renderH1H2") && has('_lastH1H2Ts') && has('"信号 " + ago') && has('"H1/H2 " + ago') && hasH('竞价窗口 15 秒') && hasH('交易时段 60 秒') && hasH('收盘后停') && hasH('16:00 盘后') && has("cancelRate") && has("distLimit") && has("aucAmt") && has("cancelRate: { label: \"撤单率\"") && has("AuctionColView.apply") && hasH("auction_colview.js") && css.indexOf("nth-child(2) th") >= 0 && src("public/js/auction_colview.js").indexOf("dsh_auc_colset") >= 0 && has("AuctionDaban.html") && hasH("auction_daban.js") && has("aucFilterKey === \"daban\"") && src("public/js/auction_colview.js").indexOf("\"daban\"") >= 0 && src("public/js/auction_daban.js").indexOf("selftest") >= 0 && src("src/server/auction_marks_sched.js").indexOf("setInterval(tick, 60000)") >= 0 && require("./../src/server/auction_marks_sched.js").dueIntraday(new Date(2026,11,3,9,16),{closedDay:()=>false}).captureAt === "09:16" && require("./../src/server/auction_marks_sched.js").dueIntraday(new Date(2026,11,3,9,25),{closedDay:()=>false}) === null && mc.indexOf("10 * 60) return 15000") >= 0 && has("上一交易日轨迹") && has("MarketClock.ttlParam") && has("document.hidden"));
    chk("反：轨迹当涨跌/撮合价当现价/limit==涨停/gapPct冒充/snapshot/buyVol/--dn/.dn/坏正则全禁", lacks("s.chgPct != null ? s.chgPct") && lacks("s.openPx != null ? s.openPx : (mk(c).price") && lacks('r.limit === "涨停"') && lacks("gapSum += s.gapPct") && lacks("s.gapPct != null ? s.gapPct : (mk(c).chg") && lacks('fetch("/api/snapshot"') && lacks("buyVol") && !/--dn/.test(css) && !/\.dn\b/.test(css) && lacks('&quot;"]/g') && lacks('var aucFilter =') && lacks('function sparkSvg') && lacks('function trendOf') && lacks('setInterval') && lacksH('每 15 秒刷新') && lacksH('22:00 盘后'));
  }
  rm(tmp);
  console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("✗ 套件自身异常：" + ((e && e.stack) || e)); process.exit(1); });
