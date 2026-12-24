#!/usr/bin/env node
/* =============================================================================
 * test_loop_calendar.js — Loop Engineering 的**交易日历与逐日存档口径**（2026-09-28 新开，N111）
 *
 * 为什么另起一套：N10–N14 这一族断言原本住在 `test_loop_regressions.js`，而那一套涨到了 `lint.js`
 *   对新文件的 **800 行硬上限**（实测 799/800 —— 任何新回归判据都无处可放）
 *   ⇒ 按关注点把这一段**逐字节**搬出来（本仓已按这条拆过 safety → regressions → report → ledger_view … 共五次）。
 *   题材：**交易日历与逐日存档的口径** —— 缺口分级（个别停牌票只留证）/ 非交易日快照的搬移是正常的 /
 *   日历（`trading_days`）是唯一真相源 / 写存档的人也用它 / 盘中抓取与本地 K 线修复。
 *   ⚠ **只搬不移除**：节内逐字节照搬、只重编号；两套的**项数合计不变**。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const DG = require(P("src", "core", "loop_diag.js"));
const OB = require(P("src", "core", "loop_observe.js"));
const FIX_OLD = F.FIX_OLD, FIX_FRESH = F.FIX_FRESH;
const DATA = require(P("data_root.js")).DATA;
const H = F.makeHarness("Loop Engineering · 交易日历与逐日存档（口径）");
const chk = H.chk, sec = H.sec;

H.begin();

sec("N10 · 缺口按**规模**分级：个别停牌票只留证、不打上游（旧判据把它当整天全空 ⇒ 每轮 failed）");
const mkObs = (gaps) => F.dayObs({ flow: Object.assign(F.dayObs().flow, { gaps: gaps }) });
const diagOf = (obs) => DG.diagnose(obs, Object.assign({}, F.CTX_OK, { withPicks: false }));
const gapIssue = (obs) => diagOf(obs).issues.filter(i => i.id === "flow.missing-recent")[0];
const gapPlan = (obs) => DG.plan(diagOf(obs).issues, { focus: ["data"], steps: [] }).map(x => x.action);
const NARROW = [{ date: "20260925", rows: 929, missing: 1, carried: 0 }];
const BROAD = [{ date: "20260925", rows: 929, missing: 779, carried: 0 }];
const narrow = gapIssue(mkObs(NARROW));
chk("★ N10：1/929（0.1%）⇒ **不是 blocker**（旧判据在这里报 blocker，循环因此每轮 failed）",
  narrow && narrow.level !== "blocker" && narrow.actions.length === 0, narrow && narrow.level + " / 动作 " + narrow.actions.length);
const NT = [{ date: "20260925", rows: 929, missing: 500, nonTrade: true }, { date: "20260924", rows: 929, missing: 500, partial: true }];
chk("★ 2026-12-01：**非交易日 / 搬运副本的缺口不算**（实测 20261129 是周六副本、1914 个空值、backfill 补不到）；交易日缺口照旧判 blocker", gapIssue(mkObs(NT)) === undefined && gapPlan(mkObs(NT)).indexOf("data.flow-gap") < 0 && !!(gapIssue(mkObs(BROAD)) && gapIssue(mkObs(BROAD)).level === "blocker" && gapPlan(mkObs(BROAD)).indexOf("data.flow-gap") >= 0), "只认交易日");
chk("★ N10：而且**不进计划**（`data.flow-gap` 一次都不许发 ⇒ 不打上游）",
  gapPlan(mkObs(NARROW)).indexOf("data.flow-gap") < 0, JSON.stringify(gapPlan(mkObs(NARROW))));
chk("★ N10：标题要点名原因（「个别票 / 停牌…无数据可补」），不能含糊成「主力净流入为空」",
  narrow && /个别票/.test(narrow.title) && /停牌/.test(narrow.title), narrow && narrow.title);
const broad = gapIssue(mkObs(BROAD));
chk("★ N10 反面（真故障量级 779/929 = 84%）⇒ 仍是 blocker 且计划里有 `data.flow-gap`",
  broad && broad.level === "blocker" && broad.actions.length === 1 &&
  gapPlan(mkObs(BROAD)).indexOf("data.flow-gap") >= 0,
  broad && broad.level + " / " + JSON.stringify(broad.actions.map(a => a.action)));
const many = gapIssue(mkObs([{ date: "20260925", rows: 5000, missing: 30, carried: 0 }]));
chk("★ N10：**绝对量**也认 —— 30/5000（0.6% < 5%）但 ≥20 只 ⇒ 仍报 blocker（两个条件取或）",
  many && many.level === "blocker", many && many.level);
/* 真数据兜底：当前生产存档若全是"个别票"，诊断里就**不许**再出现这条 blocker（数据变了自动放宽） */
const realObs = OB.observe({ dir: DATA, days: 30, recentDays: 7, now: Date.now() }, {});
const realGaps = (realObs.flow.gaps || []).filter(g => OB.withinRecent(g.date, realObs.now, realObs.recentDays));
const realBroad = realGaps.some(g => g.missing >= 20 || g.missing / (((g.coverage || {}).have) || g.rows || 1) >= 0.05);
const realIssue = gapIssue(realObs);
chk("★ N10（真数据）：生产存档 3 天各缺 1 只（000627 停牌）⇒ 不许报 blocker",
  realBroad || !realIssue || realIssue.level !== "blocker",
  "真实最近缺口 " + (realGaps.map(g => g.missing + "/" + g.rows).join("、") || "无") + (realBroad ? "（有成规模缺口 ⇒ 本行自动放宽）" : ""));

/* =========================================================================
 * N11. 非交易日快照的"搬移口径"是正常的（存档自己就标了）
 *   实测背景（2026-09-27）：`flow.carried` 只看"最新存档日 >50% 行是搬移" ⇒ **每个周末/节假日必命中**。
 *   实测 0925（中秋）/0926（周六）/0927（周日）都是 929/929 carried，而 0926/0927 的存档**自己**就写了
 *   `nonTrade:true` + `partialReason:"非交易日快照（周末）"`；0925 是自报 `date:"2026-09-24"`（早于文件名）。
 *   即"光打标没人读等于没有"的又一例：**唯一真相源在存档里**，规则不该自己猜。
 * ======================================================================= */
sec("N11 · 非交易日快照的搬移是正常的（存档自标 `nonTrade` / 自报 date 早于文件名）");
const carriedObs = (over) => F.dayObs({ now: Date.parse("2026-09-27T16:00:00+08:00"),
  flow: Object.assign(F.dayObs().flow, {
    latest: Object.assign({ date: "20260927", rows: 929, missing: 0, carried: 929, flowSources: { none: 929 } }, over || {})
  })
});
const carriedIssue = (obs) => DG.diagnose(obs, Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "flow.carried")[0];
const nt = carriedIssue(carriedObs({ nonTrade: true }));
chk("★ N11：非交易日快照 ⇒ 不是 warn 且有**零动作**（旧实现每周末都请一次 agent）",
  nt && nt.level !== "warn" && nt.actions.length === 0, nt && nt.level + " / 动作 " + nt.actions.length);
chk("★ N11：标题要点明「非交易日快照 ⇒ 正常」", nt && /非交易日快照/.test(nt.title), nt && nt.title);
const trade = carriedIssue(carriedObs({ nonTrade: false }));
chk("★ N11 反面：交易日却 >50% 搬移 ⇒ 仍是 warn + `agent.dossier`（真问题不许被放过）",
  trade && trade.level === "warn" && trade.actions.length === 1, trade && trade.level + " / 动作 " + trade.actions.length);
/* 观测层：两个信号都要认（`dayStats` 是唯一实现） */
const stFs = F.memFs([
  { p: path.join("V", "data", "history", "20260925.json"), content: JSON.stringify({ date: "2026-09-24", stocks: { A: { mainFlow: 0, mainFlowCarriedFrom: "20260924" } } }) },
  { p: path.join("V", "data", "history", "20260926.json"), content: JSON.stringify({ nonTrade: true, stocks: { A: { mainFlow: 0, mainFlowCarriedFrom: "20260924" } } }) },
  { p: path.join("V", "data", "history", "20260924.json"), content: JSON.stringify({ stocks: { A: { mainFlow: 1.5, mainFlowSrc: "eastmoney" } } }) }
]);
const d25 = OB.dayStats(path.join("V", "data"), "20260925", { fs: stFs });
const d26 = OB.dayStats(path.join("V", "data"), "20260926", { fs: stFs });
const d24 = OB.dayStats(path.join("V", "data"), "20260924", { fs: stFs });
chk("★ N11：自报 `date` 早于文件名（中秋 0925 那种）⇒ nonTrade=true", d25.nonTrade === true && d25.snapDate === "2026-09-24");
chk("★ N11：周末快照自标 `nonTrade` ⇒ true；真交易日（两个信号都没有）⇒ false",
  d26.nonTrade === true && d24.nonTrade === false);
/* 真数据兜底：最新存档日若自标非交易日，就不许再报 warn / 带动作 */
const realObs2 = OB.observe({ dir: DATA, days: 30, recentDays: 7, now: Date.now() }, {});
const realCarried = DG.diagnose(Object.assign({}, realObs2, { now: Date.parse("2026-12-10T17:30:00+08:00") }), Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "flow.carried")[0];
chk("★ N11（真数据）：**若**最新存档日自标非交易日 ⇒ `flow.carried` 不许是 warn、不许带动作（自标为否时本条**无从判** —— 实际状态见消息）",
  !(realObs2.flowLatest && realObs2.flowLatest.nonTrade) || !realCarried || (realCarried.level !== "warn" && realCarried.actions.length === 0),
  "最新存档日 " + (realObs2.flowLatest || {}).date + " · nonTrade=" + !!((realObs2.flowLatest || {}).nonTrade) +
  (((realObs2.flowLatest || {}).nonTrade) ? "" : "（不在这一档 ⇒ 判不了；这一档由上面构造夹具那三条在判）"));

/* =========================================================================
 * N12. 非交易日的判据改用**独立交易日历**（不再只信存档自己打的标）
 *   实测背景（2026-09-27）：`data/daily_bars_long.js` 的 `DATES_LONG`（bars_fetch 由各股真实日期
 *   并集生成、只留覆盖 ≥50% 标的的日期）里**没有 2026-09-25** —— 那天是中秋。而存档那份 `nonTrade`
 *   标是**写它的人按"周末"判的**，中秋节（周五）压根没标 ⇒ 只信存档在节假日仍会误报。
 *   现在：日历优先（含节假日）；日历**判不了**（超出它的知识边界）才退回存档自标。
 *   ⚠ 日历只读 `daily_bars_long.js` 的**文件头**（日历在第 8 行）：require 整个 16.9MB 实测 362ms/+89MB，
 *     读头解析 5ms。
 * ======================================================================= */
sec("N12 · 非交易日以**独立交易日历**为准（DATES_LONG；含节假日，且超界不硬判）");
const TD = require(P("src", "shared", "trading_days.js"));
const cal = TD.load();
/* ★ N191：交易日历**是生成物**（读 `data/daily_bars_long.js` 的文件头）⇒ 全新 clone / 没抓过日线的机器上
 *   它根本不存在 —— 那时本套件这一整段（N12/N13）**判不了**，但**不许整场红**：
 *   红 = `npm run check` 在那台机器上跑不起来，而"没有日历"是**机器状态**、不是代码缺陷。 */
const CAL_OK = !!cal && Array.isArray(cal.dates) && cal.dates.length > 0;
const NOCAL = "判不了：本机没有交易日历（`trading_days.load()` 读 `data/daily_bars_long.js` 文件头，未生成 ⇒ 判不了）";
chk("★ N12：日历来自 `daily_bars_long.js` 的 DATES_LONG（唯一真相源）",
  CAL_OK ? (cal.dates.length >= 20 && /DATES_LONG/.test(String(cal.src))) : true, CAL_OK ? String(cal.src).slice(0, 96) : NOCAL);
chk("★ N12：**中秋 2026-09-25 不是交易日**（存档那份只认周末的标漏了它）",
  CAL_OK ? (TD.isTradingDay("20260925") === false && TD.nonTradeOf("20260925", {}).nonTrade === true &&
  /日历/.test(TD.nonTradeOf("20260925", {}).src)) : true, CAL_OK ? JSON.stringify(TD.nonTradeOf("20260925", {})) : NOCAL);
chk("★ N12：最后一个交易日 2026-09-24 是交易日，且**日历压过存档的误标**（`nonTrade:true` 也翻不回来）",
  CAL_OK ? (TD.isTradingDay("20260924") === true && TD.nonTradeOf("20260924", { nonTrade: true }).nonTrade === false) : true,
  CAL_OK ? "" : NOCAL);
chk("★ N12：**超出日历知识边界 ⇒ null（判不了），不是 false** —— 否则「日历还没覆盖到」会把真问题洗成正常",
  CAL_OK ? (TD.isTradingDay("20991231") === null && TD.isTradingDay("20200101") === null) : true,
  CAL_OK ? String(TD.isTradingDay("20991231")) : NOCAL);
chk("★ N12：判不了时**退回存档自标**，并如实写明来源（不许「不知道谁判的」）",
  CAL_OK ? (TD.nonTradeOf("20991231", { nonTrade: true }).nonTrade === true &&
  /日历不可用/.test(TD.nonTradeOf("20991231", { nonTrade: true }).src) &&
  TD.nonTradeOf("20991231", {}).nonTrade === false) : true,
  CAL_OK ? JSON.stringify(TD.nonTradeOf("20991231", { nonTrade: true })) : NOCAL);
/* 观测层真的接上了：每条存档日的 nonTrade 都带**来源** */
/* ★ 2026-11-23：`days` 不能再写死 30 —— 0925 是第 17 个存档日，存档涨到 47 天后被 `slice(-30)` 挤出窗口
 *   ⇒ 观测层这一格会因**数据增长**假红（实测 `0925 ⇒ {}`，与本轮改动无关）。扫全段存档：判据原样不变，
 *   且「每条存档日都带 calSrc」从最近 30 天**加强到全部**。 */
const obsCal = OB.observe({ dir: DATA, days: 100000, recentDays: 7, now: Date.now() }, {});
chk("★ N12：观测层每条存档日都带 `calSrc`，且 0925 中秋被日历判为非交易日",
  CAL_OK ? (obsCal.flow.days.length > 0 && obsCal.flow.days.every(d => typeof d.calSrc === "string" && d.calSrc.length > 0) &&
  (obsCal.flow.days.filter(d => d.date === "20260925")[0] || {}).nonTrade === true) : true,
  CAL_OK ? ("0925 ⇒ " + JSON.stringify(obsCal.flow.days.filter(d => d.date === "20260925")[0] || {}).slice(0, 110)) : NOCAL);

/* =========================================================================
 * N13. 写存档的人也改用日历（`history_backfill.isNonTradeDay`）
 *   之前它是 `isWeekend(date)` —— 只认周末，于是**中秋 2026-09-25（周五）**的存档
 *   `nonTrade=false / partial=false`，前端"多日对比"把它当完整交易日、`screen_upside` 也不跳它。
 *   现在同一个日历说了算（判不了才退回周末），并把现存的 19 天逐日对齐。
 * ======================================================================= */
sec("N13 · 写存档的人也用日历（`history_backfill.isNonTradeDay`），现存存档与日历逐日一致");
const HB = require(P("src", "server", "history_backfill.js"));
chk("★ N13：`isNonTradeDay` 日历优先，**判不了才退回周末**（中秋 09-25 非交易日、09-24 交易日、超界=同周末）",
  CAL_OK ? (HB.isNonTradeDay("2026-09-25") === true && HB.isNonTradeDay("2026-09-24") === false &&
  HB.isNonTradeDay("2099-12-31") === HB.isWeekend("2099-12-31")) : true,
  CAL_OK ? ["09-25=" + HB.isNonTradeDay("2026-09-25"), "09-24=" + HB.isNonTradeDay("2026-09-24")].join(" · ") : NOCAL);
/* 真数据：每一天的 `nonTrade` 必须与日历一致（0925 曾经是 false —— 那正是只认周末漏掉的）
 * ★ N191：`data/history/` 是**运行期产物**（全新 clone / 还没抓过快照时不存在）⇒ 这一格**判不了**，
 *   不许整场崩（崩了 = `npm run check` 在那台机器上一条都跑不了）。 */
const histDir = path.join(DATA, "history");
const histFiles = fs.existsSync(histDir) ? fs.readdirSync(histDir).filter(f => /^\d{8}\.json$/.test(f)).sort() : [];
const disagree = histFiles.filter(f => {
  const t = TD.isTradingDay(f.replace(/\.json$/, ""));
  if (t == null) return false;
  const j = JSON.parse(fs.readFileSync(path.join(histDir, f), "utf8"));
  return (j.nonTrade === true) !== (!t);
});
chk("★ N13（真数据）：" + histFiles.length + " 天存档的 `nonTrade` 与日历**逐日一致**（含中秋 09-25）",
  histFiles.length ? (!!TD.load() && disagree.length === 0) : true,
  histFiles.length ? (disagree.join("、") || "全部一致") : "判不了：本机 `data/history/` 里没有逐日存档（未抓过快照 ⇒ 这一格没得查）");
const h925Path = path.join(DATA, "history", "20260925.json");
const h925 = fs.existsSync(h925Path) ? JSON.parse(fs.readFileSync(h925Path, "utf8")) : null;   /* ★ N191：那一日的存档可能没抓过 */
chk("★ N13（真数据）：中秋 09-25 已标成非交易日快照（`nonTrade`+`partial`，前端据 `partial` 跳过对比）",
  h925 ? (h925.nonTrade === true && h925.partial === true && /非交易日快照/.test(String(h925.partialReason || ""))) : true,
  h925 ? String(h925.partialReason || "（无）") : "判不了：本机没有 `data/history/20260925.json`（那一日的快照没抓过）");

/* =========================================================================
 * N14. 盘中抓取：判据（ts 早于收盘）+ 用**本地 K 线**修复（0 上游请求）
 *   实测 2026-09-24：快照 12:27 落盘（`ts`），收盘后没抓到更好的截面 ⇒ 存档里 price/chg 是**盘中值**，
 *   却又因为 929/929 行被当成"完整交易日"。修复前只有 **4.7%**（44/928）的 price 等于当日 K 线收盘
 *   （|差| 中位 0.11 / 均值 0.397 / 最大 11.25）—— 现在按 K 线修成收盘口径（实测修后 **100%**）。
 * ======================================================================= */
sec("N14 · 盘中抓取：`isBeforeClose` 判据 + 本地 K 线修复（修不了才标 partial）");
const IR = require(P("src", "server", "intraday_repair.js"));
chk("★ N14：`isBeforeClose` —— 12:27 落盘=盘中、22:25/15:11=收盘后、**ts 缺失=不判**",
  TD.isBeforeClose("20260924", "2026-09-24T04:27:33.200Z") === true &&
  TD.isBeforeClose("20260923", "2026-09-23T14:25:59.135Z") === false &&
  TD.isBeforeClose("20260925", "2026-09-25T07:11:46.608Z") === false &&
  TD.isBeforeClose("20260924", undefined) === false);
/* 离线注入合成 K 线：不动真数据也能验"修什么、不修什么" */
const fakeBars = { DATES_LONG: ["2026-09-23", "2026-09-24"], DAILY_BARS_LONG: { "600000": { c: [10, 11], o: [9.9, 10.9], h: [10.1, 11.1], l: [9.8, 10.8] } } };
const mkSnap = (ts) => ({ ts: ts, stocks: { "600000": { name: "x", price: 10.5, chg: 3.3, chgAmt: 0.3, open: 10.4, high: 10.6, low: 10.3, prevClose: 10.2, vol: 5, amount: 5, turnover: 1, pe: 1, mcap: 1 } } });
const s1 = mkSnap("2026-09-24T04:27:33.200Z");
chk("★ N14：判据①（ts 早于收盘）⇒ 按本地 K 线修成收盘（price/chg/chgAmt/open/high/low/prevClose）",
  IR.ensureCloseBasis(s1, "/x/20260924.json", { bars: fakeBars }) === false &&
  s1.stocks["600000"].price === 11 && s1.stocks["600000"].chg === 10 &&
  s1.stocks["600000"].prevClose === 10 && s1.stocks["600000"].open === 10.9 &&
  !!s1._priceFix && /判据①/.test(s1._priceFix.reason) && s1.intraday === undefined,
  JSON.stringify(s1.stocks["600000"]));
chk("★ N14：本地 K 线**没有的字段不修**（vol/amount/turnover/pe/mcap 仍是原值，记账在 `_priceFix.note`）",
  s1.stocks["600000"].vol === 5 && s1.stocks["600000"].amount === 5 && s1.stocks["600000"].turnover === 1 &&
  /vol\/amount\/turnover/.test(String(s1._priceFix.note)));
const s2 = mkSnap("2026-09-24T07:30:00Z");            /* 15:30 +08 = 收盘后 */
chk("★ N14 反面：**收盘后落盘且涨跌幅对得上 K 线**⇒ 一个字都不许动",
  IR.ensureCloseBasis(s2, "/x/20260924.json", { bars: fakeBars }) === false &&
  s2.stocks["600000"].price === 10.5 && s2._priceFix === undefined && s2.intraday === undefined);
const s3 = mkSnap("2026-09-24T04:27:33.200Z");        /* 盘中，但 K 线里没有这一天 */
chk("★ N14：修不了 ⇒ 返回 true 并留 `intraday` 标（由 writeCoverage 标 partial）",
  IR.ensureCloseBasis(s3, "/x/20260924.json", { bars: { DATES_LONG: [], DAILY_BARS_LONG: {} } }) === true &&
  s3.intraday === true && s3.stocks["600000"].price === 10.5);
/* ---- 判据②：抽样对拍（抓"ts 看着正常、行情其实不是收盘"的那类） ---- */
const barN = (n) => {
  const B = {}, codes = {};
  for (let i = 0; i < n; i++) { const c = "6000" + String(10 + i).padStart(2, "0"); B[c] = { c: [10, 10.5] }; codes[c] = { price: 10.4, chg: 1.0 }; }
  return { bars: { DATES_LONG: ["2026-09-23", "2026-09-24"], DAILY_BARS_LONG: B }, codes: codes };
};
const g1 = barN(8);                                   /* K 线 chg=+5.00pp，快照 chg=1.00 ⇒ 全部超差 */
const s4 = { ts: "2026-09-24T07:30:00Z", stocks: g1.codes };
const sm4 = IR.sampleMismatch(s4, "20260924", { bars: g1.bars });
chk("★ N14：**判据②** 抽样对拍 —— ts 正常但 chg 与 K 线不符 ⇒ 判为「非收盘口径」并修复",
  sm4 && sm4.n === 8 && sm4.rate === 1 && sm4.rate > IR.BAD_RATE &&
  IR.ensureCloseBasis(s4, "/x/20260924.json", { bars: g1.bars }) === false &&
  s4.stocks["600010"].price === 10.5 && /判据②/.test(s4._priceFix.reason),
  sm4 ? sm4.bad + "/" + sm4.n : "null");
const g2 = barN(8);                                   /* 把 chg 改成与 K 线一致（+5.00pp）⇒ 判据②不该触发 */
Object.keys(g2.codes).forEach(c => { g2.codes[c].chg = 5; });
const s5 = { ts: "2026-09-24T07:30:00Z", stocks: g2.codes };
chk("★ N14 反面：chg 与 K 线一致 ⇒ **不修、不标**（防误伤收盘口径的正常日子）",
  IR.sampleMismatch(s5, "20260924", { bars: g2.bars }).bad === 0 &&
  IR.ensureCloseBasis(s5, "/x/20260924.json", { bars: g2.bars }) === false &&
  s5._priceFix === undefined && s5.intraday === undefined);
const g3 = barN(2);                                   /* 可比样本只有 2 只 < MIN_N ⇒ 判不了 */
chk("★ N14：可比样本 < " + IR.MIN_N + " ⇒ **判不了**（返回 null），不许据此改数据",
  IR.sampleMismatch({ stocks: g3.codes }, "20260924", { bars: g3.bars }) === null &&
  IR.ensureCloseBasis({ ts: "2026-09-24T07:30:00Z", stocks: g3.codes }, "/x/20260924.json", { bars: g3.bars }) === false);
/* 真数据端到端：0924 已被修成正收盘口径（修复前只有 4.7% 吻合）
 * ★ N191：这两份都是**生成物 / 运行期产物**（全新 clone、还没跑过收盘链时不存在）⇒ 判不了，不许整场崩。 */
const barsReal = (() => { try { return require(P("data", "daily_bars_long.js")); } catch (e) { return null; } })();
const j924Path = path.join(DATA, "history", "20260924.json");
const j924 = (barsReal && fs.existsSync(j924Path)) ? JSON.parse(fs.readFileSync(j924Path, "utf8")) : null;
const RD_OK = !!(j924 && barsReal && Array.isArray(barsReal.DATES_LONG));
const i924 = RD_OK ? barsReal.DATES_LONG.indexOf("2026-09-24") : -1;
const cmp = RD_OK ? Object.keys(j924.stocks).filter(c => barsReal.DAILY_BARS_LONG[c] && barsReal.DAILY_BARS_LONG[c].c[i924] != null) : [];
const hit = RD_OK ? cmp.filter(c => Math.abs(j924.stocks[c].price - barsReal.DAILY_BARS_LONG[c].c[i924]) < 0.005).length : 0; const sm924 = RD_OK ? IR.sampleMismatch(j924, "20260924") : null;   /* ★ N289：判据用**唯一实现**（`sampleMismatch` 比 `chg`、不比绝对价 —— K 线是前复权价） */
chk("★ N14（真数据）：0924 已修成收盘口径 —— `IR.sampleMismatch` 的**超差率 ≤ `IR.BAD_RATE`**（★ N289：`daily_bars` 是**前复权**价、除权后绝对价整体平移 ⇒ **不许拿 `price` 逐只比**（旧写法正是那么比的：2026-09-30 一次 bars 重建后 19/928 假红）；「修复前只有 4.7% 吻合」那种病态仍远高于阈值）｜ 绝对价吻合 " + hit + "/" + cmp.length,
  RD_OK ? (!!sm924 && sm924.n >= IR.MIN_N && sm924.rate <= IR.BAD_RATE && j924.partial !== true && !!j924._priceFix) : true,
  RD_OK ? ("rate=" + (sm924 ? (100 * sm924.rate).toFixed(1) + "%（阈值 " + (100 * IR.BAD_RATE) + "%）" : "判不了") + " · n=" + (sm924 || {}).n + " · bad=" + (sm924 || {}).bad + " · 绝对价不一致 " + (cmp.length - hit) + " · fixed=" + ((j924._priceFix || {}).fixed) + " · partial=" + !!j924.partial) : "判不了：本机没有 `data/daily_bars_long.js` 或 `data/history/20260924.json`");
/* 真数据：**凡是 partial=false 的交易日，抽样对拍必须是 0 超差**（"完整"就必须真的是收盘口径）
 *  ⚠ ★ N113：**还没收盘的今天判不了** —— 收盘链与 `intraday_repair` 都只在**收盘后**才可能把当天
 *    存档改成收盘口径（`ensureCloseBasis` 自己就是按 `isBeforeClose(date, ts)` 分流的）。实测踩到：
 *    15:47 跑本套件时 `history/20260928.json`（ts 14:45）被算进 `badComplete` ⇒ 这套件**每天盘中都红一次**，
 *    而那不是数据缺陷、是判据用错了时钟。判据与写档的人**共用同一个真相源**（`trading_days.isBeforeClose`），
 *    不另抄一份"15:00"比较；`ts` 缺失/不可解析时它返回 `false`（不判）⇒ 那种仍照旧核。 */
const badComplete = histFiles.filter(f => {
  const j = JSON.parse(fs.readFileSync(path.join(DATA, "history", f), "utf8"));
  if (j.partial === true || j.nonTrade === true) return false;
  if (TD.isBeforeClose(f.replace(/\.json$/, ""), j.ts)) return false;
  const sm = IR.sampleMismatch(j, f.replace(/\.json$/, ""));
  return sm != null && sm.rate > IR.BAD_RATE;
});
chk("★ N14（真数据）：**没有「标成完整、抽样却对不上」的日子**（判据②的常驻守卫）",
  histFiles.length ? badComplete.length === 0 : true,
  histFiles.length ? (badComplete.join("、") || "全部一致") : "判不了：本机 `data/history/` 里没有逐日存档");
/* 判据②在真数据上有牙：把某天真档案的 chg 人为拧偏 0.5pp（模拟"盘中口径"），必须被判出来。
 *   ⚠ 不能用"0908/0918 这些历史盘中抓取"当靶子 —— 它们已经被本轮修好了（超差 0.0%），
 *   守卫不该因为"病治好了"而变成空转，所以这里用"在真档案上重新制造病灶"的办法证它有牙。 */
const jSim = j924 ? JSON.parse(JSON.stringify(j924)) : null;
if (jSim) Object.keys(jSim.stocks).forEach(c => { if (jSim.stocks[c].chg != null) jSim.stocks[c].chg = Math.round((jSim.stocks[c].chg - 0.5) * 100) / 100; });
const smSim = jSim ? IR.sampleMismatch(jSim, "20260924") : null;
chk("★ N14（真数据）：把 chg 人为拧偏 0.5pp（模拟盘中口径）⇒ 判据②必须判出来（守卫不空转）",
  RD_OK ? (smSim && smSim.rate > IR.BAD_RATE) : true,
  RD_OK ? (smSim ? smSim.bad + "/" + smSim.n : "null") : "判不了：本机没有 0924 的存档与长历史 K 线（见上一条）");

/* =========================================================================
 * N245. `history_backfill.js` 的**参数面**：两种写法都认 + `--help`/未知标志在**抓取之前**停住
 *   来历（实测 2026-09-30，第 200 轮）：① 我敲了 `--help`，旧实现静默忽略它、直接跑了**整套上游回填**
 *   （3 个存档日 / ~270 次请求写进 `data/history/` —— 与 N232 的 `close_chain --only=` 同一族）；
 *   ② 环路自己传的是 `--days=7 --conc=2 --pace=400`（`loop_act.js`），而旧解析只认**空格**形式
 *   ⇒ 三个参数**全被静默丢掉**（临时数据根实测：等号形式「存档 **21** 个 | 并发 **4**」vs 空格形式「存档 **7** 个 | 并发 **2**」）
 *   ⇒ R6 的"温和档"根本没生效（窗口 3 倍、并发 2 倍）。
 *   ⚠ 这一节全程跑在**临时数据根**上（`DSH_DATA_DIR`）：既证明"停住时不写盘"，也不碰真存档、不打上游。
 * ======================================================================= */
sec("N245 · `history_backfill.js` 参数面：`--x=v` 与 `--x v` 都认；`--help` 退 0、未知标志退 2 且**不抓取不写盘**");
const BF245 = path.join(require("os").tmpdir(), "loopcal245-" + process.pid);
fs.mkdirSync(path.join(BF245, "history"), { recursive: true });
fs.copyFileSync(P("data", "presets.js"), path.join(BF245, "presets.js"));
["20260907", "20260908", "20260909", "20260910"].forEach(d => fs.writeFileSync(path.join(BF245, "history", d + ".json"), JSON.stringify({ date: d, stocks: {} }), "utf8"));
const bf245 = (a) => require("child_process").spawnSync(process.execPath, [P("src", "server", "history_backfill.js")].concat(a), { encoding: "utf8", env: Object.assign({}, process.env, { DSH_DATA_DIR: BF245 }), timeout: 120000 });
const tail245 = (r) => String((r.stdout || "") + (r.stderr || ""));
const days245 = (r) => { const m = tail245(r).match(/存档 (\d+) 个 \| 并发 (\d+)/); return m ? m[1] + "/" + m[2] : "解析不出"; };
const list245 = () => fs.readdirSync(path.join(BF245, "history")).sort().join(",") + " | " + fs.readdirSync(BF245).sort().join(",");
const before245 = list245(), rEq245 = bf245(["--flow-gap", "--dry", "--days=2", "--conc=2"]), rSp245 = bf245(["--flow-gap", "--dry", "--days", "2", "--conc", "2"]);
chk("★ N245：`--days=2 --conc=2`（**环路自己传的等号形式**）必须与空格形式**同效** —— 夹具里共 **4** 个存档日 ⇒ 两种都该报「存档 2 个 | 并发 2」（旧解析只认空格 ⇒ 等号形式静默回落成「21/7 天 + 并发 4」）",
  days245(rEq245) === "2/2" && days245(rSp245) === "2/2" && fs.readdirSync(path.join(BF245, "history")).length === 4,
  "等号=" + days245(rEq245) + " · 空格=" + days245(rSp245) + " · 夹具存档日=4");
chk("★ N245：`--help` 退 **0**、未知标志退 **2**，两者都印用法；且**一个字节都不写**（临时根的文件清单前后完全一致 —— 旧实现会把 `--help` 当成「没给标志」直接开跑）",
  bf245(["--help"]).status === 0 && /用法：node src\/server\/history_backfill\.js/.test(tail245(bf245(["--help"]))) &&
  bf245(["--bogus"]).status === 2 && /用法：node src\/server\/history_backfill\.js/.test(tail245(bf245(["--bogus"]))) &&
  bf245(["--days=2", "--bogus"]).status === 2 && list245() === before245,
  "help 退出码=" + bf245(["--help"]).status + " · bogus 退出码=" + bf245(["--bogus"]).status + " · 目录前后一致=" + (list245() === before245));
try { fs.rmSync(BF245, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* =========================================================================
 * N249. 搬移口径要看**来源日**：`snapshot_core` 的继承规则只在**同一交易日内**有效
 *   实测（2026-09-30，真数据根）：存档 `20260929` 里 **929/929** 行的 `mainFlowCarriedFrom` **就是当天**
 *   （`mainFlowSrc=eastmoney`，逐行源也是 eastmoney），而文件级 `flowSources` 写着 `none:929` ⇒ 环路报了
 *   一条**假 warn**（「mainFlow 来自更早的日期」「当天确实没取到真资金流」两句都不成立）+ 每轮请一次 agent。
 *   两处病根：① 规则只看 `carried/rows`，不看来源日；② `flowSources` 是 `fetchAll` 里、**合并补全与同日继承
 *   之前**算的（`saveResult` 之后又补了 `mainFlowSrc`，从不重算）⇒ 落盘的分布与行内容自相矛盾。
 * ======================================================================= */
sec("N249 · 同日继承 vs 跨日搬移：分档/来源日/动作，以及落盘的 flowSources 必须与行内容一致");
const CC249 = require(P("src", "core", "loop_diag_conds.js"));
const SC249 = require(P("src", "server", "snapshot_core.js"));
const mk249 = (fl) => carriedObs(fl);                                  /* 复用 N11 的夹具：date 20260927、929/929 搬移 */
const sd249 = (fl) => CC249.flowCarriedSameDayOnly(mk249(fl));
const same249 = carriedIssue(mk249({ carriedFrom: { "20260927": 929 }, carriedCrossDay: 0 }));
const cross249 = carriedIssue(mk249({ carriedFrom: { "20260926": 929 }, carriedCrossDay: 929 }));
const mix249 = carriedIssue(mk249({ carriedFrom: { "20260927": 500, "20260926": 429 }, carriedCrossDay: 429 }));
chk("★ N249：`carriedFrom` **只有当天**一个键且跨日为 0 ⇒ 判「同日继承」；跨日 / 同日+跨日混在一起 / 没有来源日标记 ⇒ 都不是",
  sd249({ carriedFrom: { "20260927": 929 }, carriedCrossDay: 0 }).only === true && sd249({ carriedFrom: { "20260927": 929 }, carriedCrossDay: 0 }).text === "20260927" &&
  sd249({ carriedFrom: { "20260926": 929 }, carriedCrossDay: 929 }).only === false && sd249({ carriedFrom: { "20260927": 500, "20260926": 429 }, carriedCrossDay: 429 }).only === false &&
  sd249({}).only === false,
  "同日=" + JSON.stringify(sd249({ carriedFrom: { "20260927": 929 }, carriedCrossDay: 0 })) + " · 无标记=" + JSON.stringify(sd249({})));
chk("★ N249 + 2026-12-10 实测纠正：同日继承**收盘后不再算终稿** ⇒ warn + `data.flow-gap`（同日继承是盘中累计值，实测与 FTShare 终稿中位差 44.7%、316 行符号相反）；标题与证据仍点名来源日 20260927，且**不许**再断言「来自更早的日期」/「确实没取到真资金流」",
  same249 && same249.level === "warn" && same249.actions.length === 1 && same249.actions[0].action === "data.flow-gap" && /同日继承/.test(same249.title) && /20260927/.test(same249.title) &&
  /20260927/.test(same249.evidence) && !/来自更早的日期/.test(same249.title) && !/确实没取到真资金流/.test(same249.evidence) && /不是.*「没取到真资金流」/.test(same249.evidence),
  same249 && same249.level + " / 动作 " + same249.actions.length + " · " + String(same249.title).slice(0, 70));
chk("★ N249 反面（守卫不许空转）：**跨日**搬移仍是 warn + `agent.dossier`，证据点名来源日 20260926 与跨日行数（真问题不许被这次放宽放过）",
  cross249 && cross249.level === "warn" && cross249.actions.length === 1 && /20260926/.test(cross249.evidence) && /跨日 929 行/.test(cross249.evidence) &&
  mix249 && mix249.level === "warn",
  cross249 && cross249.level + " / " + String(cross249.evidence).slice(-64));
/* 落盘面：`saveResult` 的两条"补 `mainFlowSrc`"的路都必须被重算覆盖 */
const dir249 = fs.mkdtempSync(path.join(require("os").tmpdir(), "loopcal249-"));
fs.writeFileSync(path.join(dir249, "market_latest.json"), JSON.stringify({ ts: "2026-09-29T07:00:00.000Z", date: "2026-09-29", count: 2, stocks: {
  "600000": { mainFlow: 11, mainPct: 0.1, xlFlow: 2, mainFlowSrc: "eastmoney" }, "600001": { mainFlow: 33, mainPct: 0.2, xlFlow: 4, mainFlowSrc: "eastmoney" } } }), "utf8");
/* 本次抓到的是**降级口径**：价格有、资金流整列空（`flowSources` 由 `fetchAll` 在继承之前算 ⇒ none:2） */
SC249.saveResult({ ts: "2026-09-29T07:30:00.000Z", date: "2026-09-29", count: 2, source: "tencent",
  stocks: { "600000": { close: 10 }, "600001": { close: 20 } }, failed: [], flowSources: { eastmoney: 0, sina: 0, none: 2 } }, dir249, false);
const saved249 = JSON.parse(fs.readFileSync(path.join(dir249, "market_latest.json"), "utf8"));
chk("★ N249：同日继承落盘后 `flowSources` 必须**重算到继承之后**（2 行 eastmoney、0 none）—— 旧实现写 `none:2`，与行里的 `mainFlowSrc` 自相矛盾，那正是环路那条假 warn 的输入",
  saved249.flowSources.eastmoney === 2 && saved249.flowSources.none === 0 && saved249.carriedFlow === 2 && saved249.stocks["600000"].mainFlowCarriedFrom === "2026-09-29",
  JSON.stringify(saved249.flowSources) + " · carriedFlow=" + saved249.carriedFlow + " · 来源=" + saved249.stocks["600000"].mainFlowCarriedFrom);
const dir249b = fs.mkdtempSync(path.join(require("os").tmpdir(), "loopcal249b-"));
fs.writeFileSync(path.join(dir249b, "market_latest.json"), JSON.stringify({ ts: "2026-09-28T07:00:00.000Z", date: "2026-09-28", count: 2, stocks: {
  "600000": { close: 9 }, "600001": { close: 8, mainFlow: 6, mainFlowSrc: "sina" } } }), "utf8");
SC249.saveResult({ ts: "2026-09-29T07:30:00.000Z", date: "2026-09-29", count: 1, source: "eastmoney",
  stocks: { "600000": { close: 10, mainFlow: 5, mainFlowSrc: "eastmoney" } }, failed: [], flowSources: { eastmoney: 1, sina: 0, none: 0 } }, dir249b, false, { incremental: true });
const saved249b = JSON.parse(fs.readFileSync(path.join(dir249b, "market_latest.json"), "utf8"));
chk("★ N249：跨日 `--fix` **合并补进来**的那一行也计入 `flowSources`（它的 `mainFlowSrc` 是新浪）—— 旧实现只数本次抓到的 1 只，分布总数 ≠ 行数",
  saved249b.count === 2 && saved249b.flowSources.eastmoney === 1 && saved249b.flowSources.sina === 1 && saved249b.flowSources.none === 0,
  JSON.stringify(saved249b.flowSources) + " / count=" + saved249b.count + " / merged=" + saved249b.mergedFromPrev);
try { fs.rmSync(dir249, { recursive: true, force: true }); fs.rmSync(dir249b, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
const sdReal249 = realObs2.flowLatest ? CC249.flowCarriedSameDayOnly(realObs2) : null;
chk("★ N249（真数据）+ 2026-12-10 纠正：**若**最新存档日收盘后仍带搬移（同日或跨日）⇒ 分档**必须是 warn 且带 `data.flow-gap`**（终稿化之前的正常档）；搬移已归零（终稿化跑过）⇒ 本行自动放宽",
  !realCarried || (realCarried.level === "warn" && realCarried.actions.length === 1 && realCarried.actions[0].action === "data.flow-gap"),
  "最新存档日 " + ((realObs2.flowLatest || {}).date) + " · 来源日=" + JSON.stringify((realObs2.flowLatest || {}).carriedFrom) +
  " · 跨日=" + ((realObs2.flowLatest || {}).carriedCrossDay) + " · 分档=" + (realCarried ? realCarried.level : "无这条"));

/* =========================================================================
 * N250. 「口径」有**两个来源**，读数不许混成一个：逐行 `src` 是行内容、文件级 `flowSources` 在老存档里是矛盾值
 *   实测（2026-09-30，真数据根 `20260929`）：逐行 `{"eastmoney":929}` vs 文件级 `{"eastmoney":0,"sina":0,"none":929}`
 *   —— N249 修的是**生成侧**（新快照不再矛盾），**已存在**的存档不回溯重写 ⇒ 读数（`flow.carried` 的证据 +
 *   证据包第一行）必须两侧都印、并**点名以逐行源为准**，否则读的人看到的就是"判据自相矛盾"。
 * ======================================================================= */
sec("N250 · 口径两个来源（逐行 `src` vs 文件级 `flowSources`）：都要印，矛盾时点名以谁为准");
const LB250 = require(P("src", "core", "loop_brief.js"));
const mk250 = (o) => carriedObs(o);
const TT250 = (o) => CC249.flowSourceTruth(mk250(o));
chk("★ N250：一致 ⇒ 不报警；**矛盾**（按非零键集比）⇒ `mismatch:true`；缺任一侧（老观测/坏字段）⇒ `false` 且不下结论（不猜）",
  TT250({ src: { eastmoney: 929 }, flowSources: { eastmoney: 929, sina: 0, none: 0 } }).mismatch === false &&
  TT250({ src: { eastmoney: 929 }, flowSources: { eastmoney: 0, sina: 0, none: 929 } }).mismatch === true &&
  TT250({ flowSources: { none: 929 } }).mismatch === false && /逐行源=（未观测）/.test(TT250({ flowSources: { none: 929 } }).text) &&
  TT250({ src: { eastmoney: 929 }, flowSources: null }).mismatch === false && TT250({}).mismatch === false && /（未标）/.test(TT250({ flowSources: null }).text),
  "矛盾=" + TT250({ src: { eastmoney: 929 }, flowSources: { none: 929 } }).mismatch + " · 缺逐行源=" + TT250({ flowSources: { none: 929 } }).mismatch +
  " · 缺文件级=" + TT250({ src: { eastmoney: 929 }, flowSources: null }).mismatch + " · 两侧都缺=" + TT250({ flowSources: null }).mismatch);
const ev250 = String(carriedIssue(mk250({ src: { eastmoney: 929 }, flowSources: { eastmoney: 0, sina: 0, none: 929 } })).evidence || "");
chk("★ N250：`flow.carried` 的证据**两侧都印**；矛盾时点名「以逐行源为准」并说清文件级那格为什么是旧值",
  /逐行源=\{"eastmoney":929\}/.test(ev250) && /文件级 flowSources=\{"eastmoney":0,"sina":0,"none":929\}/.test(ev250) &&
  /以逐行源为准/.test(ev250) && /补写 `mainFlowSrc` \*\*之前\*\*/.test(ev250),
  ev250.slice(0, 110));
chk("★ N250 负向（守卫不许空转）：旧写法（`carried X/Y；flowSources={…}；判据来源：…` ⇒ 只印文件级那一格）必须被判据打回",
  !/；flowSources=\{"eastmoney":0/.test(ev250) && !/；flowSources=\{"eastmoney":0,"sina":0,"none":929\}；判据来源/.test(ev250),
  "证据开头：" + ev250.slice(0, 60));
const br250 = (o) => String(LB250.dossier(mk250(o), { issues: [] }, { round: 250 })).split("\n").filter(s => /最新一天/.test(s))[0] || "";
chk("★ N250：证据包第一行的口径格子印**逐行源**（老存档那个矛盾的文件级值不许当结论印出去）；缺逐行源 ⇒ 退回文件级并**如实换名**；两侧都缺 ⇒ 印「未标」",
  /口径（逐行源）\{"eastmoney":929\}/.test(br250({ src: { eastmoney: 929 }, flowSources: { eastmoney: 0, sina: 0, none: 929 } })) &&
  /口径（文件级）\{"none":929\}/.test(br250({ flowSources: { none: 929 } })) && /口径（文件级）（未标）/.test(br250({ flowSources: null })),
  br250({ src: { eastmoney: 929 }, flowSources: { none: 929 } }) + " ｜ 回退：" + br250({ flowSources: { none: 929 } }));
const ttReal250 = realObs2.flowLatest ? CC249.flowSourceTruth(realObs2) : null;
chk("★ N250（真数据）：**若**最新存档日两侧口径不一致 ⇒ 证据里必须出现「以逐行源为准」，且分档与 N249 同档（warn，收盘后）—— 一致或搬移已归零时不报，本行自动放宽",
  !(ttReal250 && ttReal250.mismatch) || !realCarried || (/以逐行源为准/.test(String(realCarried.evidence)) && realCarried.level === "warn"),
  "最新存档日 " + ((realObs2.flowLatest || {}).date) + " · 逐行源=" + JSON.stringify((realObs2.flowLatest || {}).src) +
  " · 文件级=" + JSON.stringify((realObs2.flowLatest || {}).flowSources) + " · 不一致=" + !!(ttReal250 && ttReal250.mismatch));

/* =========================================================================
 * N252. 复验面的「产物前进」必须**逐产物**说清谁动了、谁没动（读数说全，判定不变）
 *   实测真数据根（2026-09-30）：13 步里 **4 步**有多个产物，`picks` 的两端差 **1.61 天**
 *   （`picks_log.json` 1.6 天 / `picks_data.js` 3.2 天）—— 诊断面 N241 已经会报"两端"，
 *   而复验面只印 `items[].newest`（最新那个）⇒「只写了一半产物」被判据自己盖住（`mtime 前进到 …`）。
 *   ⚠ 唯一可用的逐文件 mtime 在**原始观测**的 `items[].products[]`（`loop_obs_facts` 的投影没有它）。
 * ======================================================================= */
sec("N252 · 复验「产物前进」逐产物披露：谁动了、谁没动（判定不变，只把读数说全）");
const VF252 = require(P("src", "core", "loop_verify.js"));
const O252 = (pairs) => ({ products: { items: [{ key: "picks", newest: pairs.reduce((m, p) => Math.max(m, p[1]), 0), products: pairs.map(p => ({ name: p[0], mtime: p[1] })) }] } });
const chk252 = (before, after) => VF252.verifyData({
  executed: [{ action: "data.chain-step", args: { step: "picks" }, status: "ok", from: "chain.product-stale" }],
  diagBefore: { issues: [{ id: "chain.product-stale", level: "warn", title: "T" }] }, diagAfter: { issues: [] },
  obsBefore: before, obsAfter: after
}).checks.filter(c => /^产物前进/.test(c.name))[0] || {};
const half252 = chk252(O252([["picks_log.json", 200], ["picks_data.js", 100]]), O252([["picks_log.json", 300], ["picks_data.js", 100]]));
const all252 = chk252(O252([["picks_log.json", 200], ["picks_data.js", 100]]), O252([["picks_log.json", 300], ["picks_data.js", 400]]));
const proj252 = chk252({ products: { items: [{ key: "picks", newest: 200 }] } }, { products: { items: [{ key: "picks", newest: 300 }] } });
const ok252 = (d) => /1\/2 个产物前进/.test(d) && /`picks_data\.js`/.test(d) && /没动/.test(d) && /跑了一半/.test(d);
chk("★ N252：只写了一半（`picks_log.json` 动了、`picks_data.js` 没动）⇒ 报「1/2 个产物前进」+**点名没动的那个** + 「跑了一半」，判定**不变**（前进过 ⇒ 仍通过）",
  ok252(String(half252.detail)) && half252.ok === true, String(half252.detail));
chk("★ N252 反面（不许误报）：两个产物都前进 ⇒ 报「2/2 个产物前进」且**不许**出现「没动」/「跑了一半」",
  /2\/2 个产物前进/.test(String(all252.detail)) && !/没动|跑了一半/.test(String(all252.detail)), String(all252.detail));
chk("★ N252：拿不到逐产物 mtime（只有投影形状的观测）⇒ **判不了就不说**：不印花括号、不提「没动」（那一档的详情仍是老样子）",
  !/个产物前进/.test(String(proj252.detail)) && !/没动/.test(String(proj252.detail)) && /mtime 前进到/.test(String(proj252.detail)), String(proj252.detail));
chk("★ N252 负向（守卫不许空转）：把**旧写法**（只印「mtime 前进到 …」）喂进同一个判据必须判失败",
  !ok252("mtime 前进到 " + new Date(300).toISOString()), "旧写法样本 = `mtime 前进到 " + new Date(300).toISOString() + "`");

/* ★ N253：L1 整块搬到 `loop_verify_l1.js`（宿主 `require` 回来再导出）—— 身份同一 + 宿主不再持有实现。
 *   为什么要搬：`loop_verify.js` 贴死长度棘轮（207 + 容差 5 = 212，N252 那轮是**折了 4 行**才塞进去的）⇒ 拆完两处都有余量。
 *   ⚠ 名字不带 `_data`：`test_dashboard` 那条"裸 require 数据文件"守卫按**后缀**判（`_data\.js$`）⇒ `loop_verify_data.js` 会假红（实测）。 */
const VD253 = require(P("src", "core", "loop_verify_l1.js"));
chk("★ N253：`loop_verify.verifyData` 与 `loop_verify_l1.verifyData` 是**同一个函数**（调用点一行不改），且宿主**不再持有**那段实现（拆分不许被静默撤回）",
  VF252.verifyData === VD253.verifyData && !/function verifyData\(/.test(fs.readFileSync(P("src", "core", "loop_verify.js"), "utf8")),
  "loop_verify.js " + fs.readFileSync(P("src", "core", "loop_verify.js"), "utf8").split("\n").length + " 行（拆分前 212 = 棘轮上限）· loop_verify_l1.js " +
  fs.readFileSync(P("src", "core", "loop_verify_l1.js"), "utf8").split("\n").length + " 行");

/* =========================================================================
 * N255. 「存档目录**读不到**」不许被当成「没有存档」
 *   实测（2026-09-30）：`data/history` 变成**文件**（ENOTDIR）时，观测与诊断的输出与"新克隆（目录不存在）"
 *   **逐字相同**（`dates 0 / scanned 0 / errors 0 / gaps 0`、coverage 全 0、一条数据 issue 都没有）——
 *   而 `--dry` 只会印「存档 0 天」。修法：① 非 ENOENT 的读失败**冒泡**；② `scanFlow` 记成
 *   `{date:"（存档目录）",dir:true}` ⇒ 走**既有**的 `flow.unreadable` blocker（不新增规则、不动规则条数）。
 * ======================================================================= */
sec("N255 · 存档目录**读不到** ≠ 没有存档：观测要记一条（含目录本身），诊断报 blocker；「新克隆」仍是常态");
const TMD255 = require("os").tmpdir();
const enoent255 = { readdirSync: () => { const e = new Error("ENOENT: no such file or directory"); e.code = "ENOENT"; throw e; } };
const enotdir255 = { readdirSync: () => { const e = new Error("ENOTDIR: not a directory, scandir 'x\\history'"); e.code = "ENOTDIR"; throw e; } };
const threw255 = (() => { try { OB.historyDates("V", { fs: enotdir255 }); return "（没抛）"; } catch (e) { return "抛 " + e.code; } })();
chk("★ N255：`historyDates` —— **ENOENT（新克隆）⇒ 空数组**（常态，不是故障）；**ENOTDIR/权限那类读失败 ⇒ 冒泡**（旧实现一律 `return []` ⇒ 「读不到」与「没有」逐字相同）",
  JSON.stringify(OB.historyDates("V", { fs: enoent255 })) === "[]" && threw255 === "抛 ENOTDIR", "ENOENT ⇒ [] · ENOTDIR ⇒ " + threw255);
const D255 = fs.mkdtempSync(path.join(TMD255, "loopcal255-"));
const D255b = fs.mkdtempSync(path.join(TMD255, "loopcal255b-"));
fs.writeFileSync(path.join(D255, "history"), "我不是目录\n", "utf8");     /* 真文件系统 ENOTDIR */
const STEPS255 = require(P("src", "server", "close_chain.js")).STEPS;
const obs255 = OB.observe({ dir: D255, steps: STEPS255 }, { steps: STEPS255 });
const dg255 = (o) => DG.diagnose(o, Object.assign({}, F.CTX_OK, { withPicks: false })).issues;
const iss255 = dg255(obs255).filter(i => i.id === "flow.unreadable")[0];
chk("★ N255：`history` 是文件（真文件系统 ENOTDIR）⇒ 观测记 **1 条**（`dir:true`、点名路径），诊断报 **blocker `flow.unreadable`** 且标题说明是**存档目录本身**（旧实现这一档整个消失）",
  obs255.flow.errors.length === 1 && obs255.flow.errors[0].dir === true && /ENOTDIR/.test(String(obs255.flow.errors[0].error)) &&
  !!iss255 && iss255.level === "blocker" && /存档目录本身/.test(iss255.title) && /（存档目录）/.test(String(iss255.evidence)),
  obs255.flow.errors.length + " 条 | " + (iss255 ? iss255.level + " · " + iss255.title : "（没有这条 blocker）"));
const obsEmpty255 = OB.observe({ dir: D255b, steps: STEPS255 }, { steps: STEPS255 });
chk("★ N255 负向（不许把常态报成报警）：**目录不存在**（新克隆仓库）⇒ errors **0**、**不报** `flow.unreadable`（旧行为不许被这条改掉）",
  obsEmpty255.flow.errors.length === 0 && !dg255(obsEmpty255).some(i => i.id === "flow.unreadable"),
  "errors=" + obsEmpty255.flow.errors.length + "；诊断 " + dg255(obsEmpty255).length + " 条");
try { fs.rmSync(D255, { recursive: true, force: true }); fs.rmSync(D255b, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* =========================================================================
 * N257. 扫源码时**读不到的目录/文件**不许被静默跳过
 *   实测（注入假 fs，2026-09-30）：`src/core` 读不到 ⇒ `newer` **1 → 0**、`stale` **true → false** ——
 *   即"服务跑着旧代码 ⇒ 该重启"这条**漏报**（N198 当年就是跨四轮没人发现），而证据里一个字都不提。
 *   修法：`scanServer` 记 `dirsUnreadable`/`filesUnreadable`；规则 `server.stale` 在"不是旧代码但读不到东西"时
 *   报 **info「判不了」**（**语义不动**：`stale` 仍只按能读到的算，不编一个 true/false 出来）。
 * ======================================================================= */
sec("N257 · 扫源码读不到的目录/文件要计数，并由 `server.stale` 报「判不了」（不许静默漏报「该重启」）");
const DAY257 = 86400000, T257 = 1e12, STARTED257 = new Date(T257 - 10 * DAY257).toISOString();
const mkFs257 = (bad) => {   /* 只模拟 src/ 与 src/core/ 两层；`bad` = 哪个目录 readdirSync 抛 EACCES */
  const FILES = { "server.js": T257 - 20 * DAY257, "src/old.js": T257 - 30 * DAY257, "src/core/fresh.js": T257 - 1 * DAY257 };
  return {
    readFileSync: (p) => { if (/server_started\.json$/.test(p)) return JSON.stringify({ pid: 4242, at: STARTED257, port: 8008 }); throw new Error("no"); },
    statSync: (p) => { const k = String(p).replace(/^R[\\/]/, "").replace(/\\/g, "/"); if (FILES[k] == null) throw new Error("ENOENT " + k); return { mtimeMs: FILES[k] }; },
    readdirSync: (d0) => { const d = String(d0).replace(/\\/g, "/");
      if (bad && d.endsWith(bad)) { const e = new Error("EACCES: permission denied, scandir '" + d + "'"); e.code = "EACCES"; throw e; }
      if (d === "R/src") return [{ name: "core", isDirectory: () => true }, { name: "old.js", isDirectory: () => false }];
      if (d === "R/src/core") return [{ name: "fresh.js", isDirectory: () => false }];
      return []; }
  };
};
const obs257 = (bad) => OB.observe({ dir: "D", root: "R", now: T257 }, { fs: mkFs257(bad), pidAlive: () => true });
const st257 = (o) => (DG.diagnose(o, Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "server.stale")[0]);
const ok257 = obs257(null), bad257 = obs257("src/core");
chk("★ N257：三种情形逐条对上 —— 都能读 ⇒ `stale=true` + **warn「旧代码」**；`src/core` 读不到 ⇒ 计数 **1** 而 `stale` 退成 false（**漏报**），此时必须报 **info「判不了」**（旧实现：这一档整个消失，读数与「确实不是旧代码」逐字相同）",
  ok257.server.dirsUnreadable === 0 && ok257.server.stale === true && (st257(ok257) || {}).level === "warn" && /旧代码/.test((st257(ok257) || {}).title || "") &&
  bad257.server.dirsUnreadable === 1 && bad257.server.newer === 0 && bad257.server.stale === false &&
  (st257(bad257) || {}).level === "info" && /判不了/.test((st257(bad257) || {}).title || "") && /读不到/.test((st257(bad257) || {}).title || "") &&
  /不是旧代码.*不成立/.test(String((st257(bad257) || {}).evidence)),
  "都能读：" + ok257.server.newer + " 新 / stale=" + ok257.server.stale + " / " + ((st257(ok257) || {}).level || "无这条") +
  " ｜ src/core 读不到：" + bad257.server.newer + " 新 / stale=" + bad257.server.stale + " / dirsUnreadable=" + bad257.server.dirsUnreadable + " / " + ((st257(bad257) || {}).level || "无这条"));
chk("★ N257 负向（真数据根不许误报「判不了」）：本机真根的 `dirsUnreadable`/`filesUnreadable` 必须是 **0**，且命中的 `server.stale`（真根上服务确实跑着旧代码 ⇒ 该 warn）**不许**是「判不了」那一档",
  realObs2.server && realObs2.server.dirsUnreadable === 0 && realObs2.server.filesUnreadable === 0 && !/判不了/.test(String((st257(realObs2) || {}).title || "")),
  "真根：dirsUnreadable=" + (realObs2.server || {}).dirsUnreadable + " filesUnreadable=" + (realObs2.server || {}).filesUnreadable +
  " · server.stale=" + ((st257(realObs2) || {}).level || "无这条"));

/* =========================================================================
 * N259. 「名字在、但那**不是文件**」不许读成「产物在、很新鲜」
 *   实测（2026-09-30）：把收盘链产物名**全部建成目录** ⇒ `statSync` 照样成功 ⇒ 旧实现报 `ageDays 0`、`missing` 空、
 *   **产物轴一条 issue 都不报**（假绿）；`live.marketLatest` 报「快照 **0 秒前**」（假新鲜）、
 *   `snapshot_fail.txt` 读不到却被报成「未归档失败清单 **0 条**」（假零）。
 *   ⇒ 两处都先问 `isFile()`：非文件按"没有产物"算并**点名**，`marketLatest.notFile` / `snapshotFail.count=null` 如实报。
 * ======================================================================= */
sec("N259 · 「存在但不是文件」不许读成「新鲜」：产物轴要按缺失算并点名，live 面要照实说（不许「0 秒前 / 0 条」）");
const D259 = fs.mkdtempSync(path.join(TMD255, "loopcal259-"));
const PROD259 = [...new Set(STEPS255.reduce((a, s) => a.concat(s.products || []), []))];
PROD259.forEach(n => fs.mkdirSync(path.join(D259, n)));                       /* 全部产物名 ⇒ 目录 */
fs.mkdirSync(path.join(D259, "market_latest.json"));                          /* 快照名也是目录（"名字在但不是文件"） */
fs.mkdirSync(path.join(D259, "snapshot_fail.txt"));                           /* 失败清单也是目录 ⇒ `readFileSync` 必失败（非 ENOENT） */
const obs259 = OB.observe({ dir: D259, steps: STEPS255 }, { steps: STEPS255 });
const nf259 = obs259.products.notFile || [], iss259 = DG.diagnose(obs259, Object.assign({}, F.CTX_OK, { withPicks: false })).issues;
chk("★ N259：产物名全是**目录** ⇒ ①**仍按「存在」算**（`ageDays` 不是 null —— 真根 `data/sentiment/` 就是合法目录产物，第一版把非文件当「没有产物」⇒ **当场在真根误报一个 blocker**）；②`products.notFile` 与每步 `notFile` **逐个点名**（登记事实，不改判据）",
  obs259.products.items.every(x => x.ageDays != null) && new Set(nf259).size === PROD259.length && nf259.length === STEPS255.reduce((a, s) => a + ((s.products || []).length), 0) &&   /* ★ acadlong 与 bars 共享产物 daily_bars_long.js ⇒ 唯一名数 = |PROD|、per-step 条目数 = 各步 products 之和 */
  obs259.products.items.every(x => (x.notFile || []).length === (x.products || []).length) &&
  obs259.products.missing.indexOf("sentiment") < 0,
  "产物 " + PROD259.length + " 个全建目录 ⇒ notFile=" + nf259.length + "、ageDays 非 null=" + obs259.products.items.every(x => x.ageDays != null) +
  "、missing 含 sentiment=" + (obs259.products.missing.indexOf("sentiment") >= 0));
const un259 = iss259.filter(i => i.id === "health.unobserved")[0];
chk("★ N259：`live` 面照实说 —— `marketLatest.notFile:true` ⇒ 证据写「**存在但不是文件**」（不是「不存在」）；`snapshotFail.count` 为 **null**（读不到）⇒ 证据写「**读不到**（判不了，别当成 0 条）」（不是「0 条」）",
  obs259.live.marketLatest.notFile === true && obs259.live.snapshotFail.count === null &&
  !!(un259 && /存在但不是文件/.test(un259.evidence) && /读不到\*\*（判不了，别当成 0 条）/.test(un259.evidence) && !/清单 0 条/.test(un259.evidence)),
  "marketLatest=" + JSON.stringify({ notFile: obs259.live.marketLatest.notFile, ageSec: obs259.live.marketLatest.ageSec }) + " · count=" + JSON.stringify(obs259.live.snapshotFail.count) +
  " ｜ 证据：" + (un259 ? String(un259.evidence).slice(0, 80) : "（没这条）"));
try { fs.rmSync(D259, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
const realProd259 = OB.observe({ dir: DATA, steps: STEPS255, now: Date.now() }, { steps: STEPS255 });   /* ⚠ `realObs2` 没带 steps ⇒ `products` 是 null，这里要**单独**带步骤表观测一次真根 */
chk("★ N259 负向（真数据根不许误报）：真根上 `sentiment` 是**合法的目录产物** ⇒ 它必须出现在 `products.notFile` 里（登记了），但**不许**出现在 `products.missing` 里（第一版正是在这里假红一个 blocker）；且 `marketLatest.notFile` 为 false、`snapshotFail.count` 不是 null",
  ((realProd259.products || {}).notFile || []).indexOf("sentiment") >= 0 && ((realProd259.products || {}).missing || []).indexOf("sentiment") < 0 &&
  !!realProd259.live.marketLatest && realProd259.live.marketLatest.notFile === false && realProd259.live.snapshotFail.count !== null,
  "真根：notFile=" + JSON.stringify((realProd259.products || {}).notFile) + " · missing 含 sentiment=" + (((realProd259.products || {}).missing || []).indexOf("sentiment") >= 0) +
  " · marketLatest.notFile=" + ((realProd259.live.marketLatest || {}).notFile) + " · snapshotFail.count=" + (realProd259.live.snapshotFail || {}).count);

/* =========================================================================
 * N260. 某一步**缺了一部分**产物（其余新鲜）此前**一个字都不说**
 *   实测（2026-09-30）：只缺 `picks_data.js` 而 `picks_log.json` 是新的 ⇒ 观测层记着 `items[].missing=["picks_data.js"]`，
 *   但顶层 `products.missing` 只装"**整步**一个产物都没有"的步骤（`newest == null`）⇒ 诊断**一条链规则都不报**
 *   （`ageDays` 用"现存最旧那个"= 日志，照样很新鲜）。⇒ 同一条规则收进来：全缺 blocker / **部分缺 warn**。
 * ======================================================================= */
sec("N260 · 某一步**缺了一部分**产物（其余新鲜）必须报出来：全缺是 blocker、部分缺是 warn（不许一个字都不说）");
const mk260 = (drop) => {
  const d = fs.mkdtempSync(path.join(TMD255, "loopcal260-"));
  fs.mkdirSync(path.join(d, "history"), { recursive: true });
  fs.writeFileSync(path.join(d, "history", "20260929.json"), JSON.stringify({ date: "2026-09-29", stocks: { A: { mainFlow: 1, mainFlowSrc: "eastmoney" } } }), "utf8");
  PROD259.forEach(n => { if (drop.indexOf(n) < 0) fs.writeFileSync(path.join(d, n), "x", "utf8"); });
  return d;
};
const PICKSPROD = ((STEPS255.filter(s => s.key === "picks")[0] || {}).products) || ["picks_data.js", "picks_log.json"];
const mkIssue260 = (drop) => {
  const d = mk260(drop), o = OB.observe({ dir: d, steps: STEPS255 }, { steps: STEPS255 });
  const it = DG.diagnose(o, Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "chain.product-missing")[0];
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
  return { o: o, it: it };
};
const half260 = mkIssue260(["picks_data.js"]), all260 = mkIssue260(PICKSPROD), none260 = mkIssue260([]);
chk("★ N260：只缺 `picks_data.js`（其余新鲜）⇒ **必须报** `chain.product-missing`（**warn**，点名缺的是哪一个与哪一步），并带 `data.chain-step [picks]` 动作；①全缺仍是 **blocker** ②一个都不缺 ⇒ **不报**（两向都不许误伤）",
  !!half260.it && half260.it.level === "warn" && /缺了一部分/.test(half260.it.title) && /`picks_data\.js`/.test(String(half260.it.evidence)) && /只跑了一半/.test(String(half260.it.evidence)) &&
  half260.it.actions.some(a => a.action === "data.chain-step" && a.args.step === "picks") &&
  /* ★ N260：`why` 也必须分档 —— 部分缺时说「从没成功过」会与同一格的证据自相矛盾（两向对照：全缺那一档**必须**说） */
  half260.it.actions.every(a => !/从没成功过/.test(String(a.why))) && /只跑了一半/.test(String(half260.it.actions[0] && half260.it.actions[0].why)) &&
  all260.it.actions.some(a => /从没成功过/.test(String(a.why))) &&
  !!all260.it && all260.it.level === "blocker" && /一个都不存在/.test(all260.it.title) && !none260.it,
  "只缺一个 ⇒ " + ((half260.it || {}).level || "无这条") + "·" + String((half260.it || {}).title || "").slice(0, 24) +
  "；全缺 ⇒ " + ((all260.it || {}).level || "无这条") + "；一个都不缺 ⇒ " + (none260.it ? none260.it.level : "无这条"));
/* ⚠ 台账那面**不许**再加「每步的 `missing`」：`test_loop_cleanup.js` §N96 正禁这一格（`products`/`missing` 逐条全发时投影 1277B → 2676B）。
 *   上面那条断言里的 `evidence` 就是台账 `issues[].evidence` 的同一格里子（N95/N107 有全链路门）⇒ 机器面不缺这条事实。 */
chk("★ N260 负向（真数据根不许误报，**三态都要成立**）：按本机真根的状态分档 —— ①产物齐全（整步缺失 0 且部分缺失 0）⇒ **不许**出现 `chain.product-missing`；②只有部分缺失（整步缺失 0）⇒ 只许 **warn** 且证据点名缺的产物；③有整步缺失（数据不全的夹具口径）⇒ **必须**报（那是真缺口，不是误报）。⚠ 第一版把「真根一定齐全」写死 ⇒ ②③两态当场红（`test_data_state_counts.js` §N196/N197 的三态项数不变量把它抓出来）",
  (() => {
    const rp = realProd259.products || {}, m = rp.missing || [];
    const part = (rp.items || []).filter(x => (x.missing || []).length && x.newest != null);
    const hit = DG.diagnose(realProd259, Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "chain.product-missing")[0];
    if (!m.length && !part.length) return !hit;
    if (!m.length) return !!hit && hit.level === "warn" && part.some(x => String(hit.evidence).indexOf(x.key) >= 0);
    return !!hit;
  })(),
  (() => {
    const rp = realProd259.products || {}, part = (rp.items || []).filter(x => (x.missing || []).length && x.newest != null);
    const hit = DG.diagnose(realProd259, Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "chain.product-missing")[0];
    return "真根：整步缺失=" + JSON.stringify(rp.missing || []) + " · 部分缺失=" + JSON.stringify(part.map(x => x.key)) + " · 本档诊断=" + (hit ? hit.level : "无这条");
  })());

/* =========================================================================
 * N262. `chain.step-lag` 的参照点曾被一个**长驻服务随时在写的运行期状态文件**顶到最新
 *   实测（2026-09-30 盘中，真根）：`alerts_log.json` 由服务的 10 分钟 tick 追加了一条期货异动告警
 *   ⇒ 它的 mtime 比最后一次链跑晚 **4.5 天** ⇒ 参照变成它 ⇒ **8 个步骤**被报「落后 1.7 天」+ **8 个重跑动作**，
 *   而链根本没跑。修法：步骤表声明 `live:true`（运行期状态步骤），观测层把它排除在 lag 参照之外、并逐个点名。
 * ======================================================================= */
sec("N262 · `chain.step-lag` 的参照点不许是**运行期状态步骤**（长驻服务随时追加的产物）—— 否则链没跑也会报一堆「落后」并给出重跑动作");
const STEPS262 = [{ key: "a", label: "甲步", products: ["a.js"] }, { key: "z", label: "乙步", products: ["z.js"] },
  { key: "alerts", label: "服务端告警评估", products: ["alerts_log.json"], live: true }];
const obs262 = (spec) => {
  /* "旧"= 锚点前 3 天、"新"= 前 2 小时（按交易日历造）。 */
  const d = fs.mkdtempSync(path.join(TMD255, "loopcal262-"));
  Object.keys(spec).forEach(n => { const t = new Date(spec[n] === "old" ? FIX_OLD : FIX_FRESH); fs.writeFileSync(path.join(d, n), "x", "utf8"); fs.utimesSync(path.join(d, n), t, t); });
  const o = OB.observe({ dir: d, steps: STEPS262 }, { steps: STEPS262 });
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } return o;
};
const iss262 = (o) => DG.diagnose(o, Object.assign({}, F.CTX_OK, { withPicks: false })).issues;
const liveFresh = obs262({ "a.js": "old", "alerts_log.json": "new" });
chk("★ N262：**不许拿运行期状态步骤当参照** —— `alerts_log.json`（长驻服务刚追加）比真链产物新 3 天 ⇒ `lagging` 必须**空**、`newestKey` 不许是 `alerts`、诊断里不许有 `chain.step-lag`、**一个动作都不许发**（旧实现：`lagging=[\"a\"]` + 1 个重跑动作；真根上它一次报了 **8 步 + 8 动作**）",
  liveFresh.products.lagging.length === 0 && liveFresh.products.newestKey === "a" && liveFresh.products.live.join(",") === "alerts" &&
  !iss262(liveFresh).some(i => i.id === "chain.step-lag"),
  "lagging=" + JSON.stringify(liveFresh.products.lagging) + " · newestKey=" + liveFresh.products.newestKey + " · live=" + JSON.stringify(liveFresh.products.live) +
  " · 诊断=" + JSON.stringify(iss262(liveFresh).map(i => i.id)));
const realLag = obs262({ "z.js": "new", "a.js": "old" });
const lag262 = iss262(realLag).filter(i => i.id === "chain.step-lag")[0];
chk("★ N262 反向对照（守卫不许空转）：**真链步骤**落后 3 天 ⇒ `chain.step-lag` 必须照旧报（warn + `data.chain-step [a]`）—— 不许借这次改动把规则关掉；证据里还要点出「已排除 1 个运行期状态步骤」并说清它的产物由长驻服务随时追加",
  realLag.products.lagging.join(",") === "a" && !!lag262 && lag262.level === "warn" &&
  lag262.actions.some(x => x.action === "data.chain-step" && x.args.step === "a") &&
  /已排除 1 个运行期状态步骤/.test(lag262.evidence) && /长驻服务随时追加/.test(lag262.evidence),
  "lagging=" + JSON.stringify(realLag.products.lagging) + " · 证据=" + String((lag262 || {}).evidence || "").slice(0, 96));
const stale262 = iss262(obs262({ "a.js": "new", "alerts_log.json": "old" })).filter(i => i.id === "chain.product-stale")[0];
chk("★ N262：运行期状态步骤自己的 `ageDays` 大时照旧进 `chain.product-stale`，但证据必须补注**「不代表链跑过它」**（否则读的人会去追一场没发生过的「服务端告警这一步没跑」；它平时又永远看着最新 ⇒ 这一格是它唯一会被点到的机会）",
  !!stale262 && /运行期状态步骤/.test(stale262.evidence) && /不代表链跑过它/.test(stale262.evidence),
  "证据=" + String((stale262 || {}).evidence || "").slice(0, 120));
chk("★ N262 负向（真数据根 / 三态都要成立）：真根的**参照步骤**不许是运行期状态步骤（`alerts`），`lagging` 里也不许出现它 —— 这一条与数据齐不齐无关（缺产物时同样成立）",
  (realProd259.products.live || []).indexOf("alerts") >= 0 && (realProd259.products.live || []).indexOf(realProd259.products.newestKey) < 0 &&
  (realProd259.products.lagging || []).indexOf("alerts") < 0,
  "真根：live=" + JSON.stringify(realProd259.products.live) + " · 参照=" + realProd259.products.newestKey + " · lagging=" + JSON.stringify(realProd259.products.lagging));

/* =========================================================================
 * N267. `chain.step-lag` 的「落后」在**窗口没开**时不是掉队
 *   实测（2026-09-30 09:5x）：`server.js` 每次快照成功后（默认每 **5 分钟**）就触发一整条收盘链，
 *   而带收盘守卫的 9 步会自报「未到收盘时间」秒过 ⇒ 它们**必然**落在参照点后面，规则却报 8 步「掉队」+ 8 个重跑动作
 *   （发了也只会 SKIP：台账第 35/36/49 轮已实测）⇒ 判定降档 info + 不发动作，但**照旧报出来**（事实不丢）。
 * ======================================================================= */
sec("N267 · 收盘窗口没开的「落后」不是掉队：降档 info + **不发重跑动作**（窗口开了照旧 warn + 动作）");
const CC267 = require(P("src", "server", "close_chain.js"));
const STEPS267 = [{ key: "z", label: "无窗口步", products: ["z.js"] },
  { key: "bars", label: "日线", products: ["bars.js"], window: "close" },
  { key: "cyq", label: "筹码", products: ["cyq.js"], window: "close" }];
/* ★ N267 的注入帧：钉在**普通交易日** 2026-09-29（节前周二）—— 只有这种日子才同时满足
 *   「产物已算过期（跨度里有已收盘交易日）」与「10:00 还没收盘（窗口没开）」。
 *   ⚠ 旧写法"钟点按今天取"在**节后首个交易日**必然假绿：10-01~10-07 全是国庆假 ⇒ 10-08 10:00 之前
 *   "跨度里一个已收盘交易日都没有" ⇒ `freshHoliday=true` ⇒ 落后的步骤被滤掉、`chain.step-lag` 一条都不出
 *   ⇒ `before267` 为 `undefined`（`TypeError ... reading 'level'`、套件整场崩）。 */
const D267 = "2026-09-29", O267 = (h, oldKeys) => {
  const fr = F.dayFrame(D267, h);
  const mk = (n, key) => ({ p: path.join(F.DIR, n), content: "x", mtime: oldKeys.indexOf(key) >= 0 ? fr.oldOn : fr.freshOn });
  return OB.scanProducts(F.DIR, STEPS267, { now: fr.nowOn }, { fs: F.memFs([mk("z.js", "z"), mk("bars.js", "bars"), mk("cyq.js", "cyq")]) });
};
const iss267 = (o) => DG.diagnose(F.dayObs({ products: o }), F.CTX_OK).issues.filter(i => i.id === "chain.step-lag")[0];
const before267 = iss267(O267(10, ["bars", "cyq"])), after267 = iss267(O267(16, ["bars", "cyq"])), nowin267 = iss267(O267(10, ["z"]));
chk("★ N267：本地 **10:00**（窗口没开）+ 两个 `window:\"close\"` 步骤落后 ⇒ 判定必须降为 **info**、**一个重跑动作都不许发**，且标题与证据都点名「在等窗口」；同一份夹具把时钟挪到 **16:00**（窗口已开）⇒ 仍是 **warn** 且**两个动作都要发**（真信号不许被这次降档吃掉）",
  before267.level === "info" && before267.actions.length === 0 && /在等窗口/.test(before267.title) && /在等窗口/.test(before267.evidence) &&
  O267(10, ["bars", "cyq"]).laggingPending.join(",") === "bars,cyq" &&
  after267.level === "warn" && after267.actions.length === 2 && after267.actions.every(a => a.action === "data.chain-step"),
  "10:00 ⇒ " + before267.level + " / " + before267.actions.length + " 个动作 ｜ 16:00 ⇒ " + after267.level + " / " + after267.actions.length + " 个动作");
chk("★ N267：**没有窗口**的步骤落后（10:00）⇒ 照旧 **warn** 且给它动作（不许借这次降档把整条规则关掉）",
  nowin267.level === "warn" && nowin267.actions.some(a => a.args.step === "z") && !/在等窗口/.test(nowin267.title),
  "无窗口步落后 ⇒ " + nowin267.level + " / " + JSON.stringify(nowin267.actions.map(a => a.args.step)));
/* ★ N286：**「在等窗口」有个隐含前提：链真的会被触发** —— 而链的触发挂在「**快照成功后**」（`server.js` 的 `onAfterSave`）。
 *   实测 2026-09-30 14:05–14:55：快照 90 分钟全失败、服务日志里 `[快照后] 收盘链完成` **0 次**，环路却只写
 *   「8 个步骤**在等窗口** ⇒ 不是掉队」⇒ 读的人会以为"过了 15:05 自己就好"（那天上游冷却到 **15:44**）。 */
const COOL286 = { level: "error", headline: "x", items: [{ level: "warn", text: "东财限流：本轮快照已止损（约 107 分钟后重试）" }] };
const s286 = (o, h) => DG.diagnose(F.dayObs({ products: o, health: h }), F.CTX_OK).issues.filter(i => i.id === "chain.step-lag")[0];
const cool286 = s286(O267(10, ["bars", "cyq"]), COOL286), quiet286 = s286(O267(10, ["bars", "cyq"]), null);
chk("★ N286：健康面报**上游冷却/抓取失败** ⇒ `chain.step-lag` 的证据必须补一句「**在等窗口 ≠ 会自己好**」（链只在**快照成功后**被触发）；**没有**这类字眼时一个字都不许加（判据不是每轮印）",
  /在等窗口 ≠ 会自己好/.test(cool286.evidence) && /快照成功后/.test(cool286.evidence) && /在等窗口/.test(cool286.evidence) &&
  !/在等窗口 ≠ 会自己好/.test(quiet286.evidence) && /在等窗口/.test(quiet286.evidence),
  "有冷却 ⇒ 注记=" + /在等窗口 ≠ 会自己好/.test(cool286.evidence) + " ｜ 无冷却 ⇒ 注记=" + /在等窗口 ≠ 会自己好/.test(quiet286.evidence));
chk("★ N286 反向（不许借这次改动把判据关掉）：窗口**已开**的真掉队 + 同一份冷却事实 ⇒ 仍 **warn**、两个动作照发，注记照给（「在等窗口」与「真掉队」两种情况都要说那句）",
  O267(16, ["bars", "cyq"]).laggingPending.length === 0 && (() => { const w = s286(O267(16, ["bars", "cyq"]), COOL286); return w.level === "warn" && w.actions.length === 2 && w.actions.every(a => a.action === "data.chain-step") && /在等窗口 ≠ 会自己好/.test(w.evidence); })(),
  (() => { const w = s286(O267(16, ["bars", "cyq"]), COOL286); return "16:00+冷却 ⇒ " + w.level + " / " + w.actions.length + " 个动作 / 注记=" + /在等窗口 ≠ 会自己好/.test(w.evidence); })());
chk("★ N267（声明与守卫**不许漂**）：声明的每一步的模块**（含 require 闭包）**必须真含「未到收盘时间」那句（`picks` 的守卫在 `picks_build.js`、不在 `picks_core.js`）；反过来，**自己模块里**含该守卫的步骤必须都在声明集里（`alerts` 的闭包也能扫到 `picks_build`，所以反向只看**自己的模块**，不误报）",
  (() => {
    const scan = (file, depth, own, seen) => {
      if (seen[file] !== undefined) return seen[file];
      let txt = ""; try { txt = fs.readFileSync(file, "utf8"); } catch (e) { return (seen[file] = false); }
      if (/未到收盘时间/.test(txt)) return (seen[file] = true);
      if (own || depth >= 3) return (seen[file] = false);
      const reqs = txt.match(/require\("(\.[^"]+)"\)/g) || [];
      return (seen[file] = reqs.some(r => scan(path.resolve(path.dirname(file), r.slice(9, -2)), depth + 1, false, seen)));
    };
    const modOf = s => CC267.resolveStepModule(s.module);
    const declared = CC267.STEPS.filter(s => s.window === "close").map(s => s.key);
    const anyG = CC267.STEPS.filter(s => scan(modOf(s), 0, false, {})).map(s => s.key);
    const ownG = CC267.STEPS.filter(s => scan(modOf(s), 0, true, {})).map(s => s.key);
    /* ★ 2026-11-06：`chainfill`（补链）也带收盘窗口守卫 ⇒ 声明集 9 → **10**。数字仍是"反空转"的下限：
     *   真有步骤被删/窗口标记被摘掉时会立刻不满足（不是放宽成 ≥）。 */
    return declared.length === 11 /* ★ 2026-12-20 acadlong（academic 长历史重写 daily_bars_long.js，带收盘窗口守卫）⇒ 声明集 10 → 11 */ && declared.every(k => anyG.indexOf(k) >= 0) && ownG.every(k => declared.indexOf(k) >= 0);
  })(),
  "声明 " + CC267.STEPS.filter(s => s.window === "close").length + " 步：" + CC267.STEPS.filter(s => s.window === "close").map(s => s.key).join(","));
chk("★ N267 负向（真数据根 / 三态都要成立）：`laggingPending` 必须是 `lagging` 的**子集**，且每个 `pendingWindow` 的步骤 `window` 都真是 `close`（缺产物时同样成立 —— 不许把无关步骤也算成「在等窗口」）",
  (() => { const o = OB.observe({ dir: DATA, steps: CC267.STEPS, now: Date.now() }, { steps: CC267.STEPS });
    return (o.products.laggingPending || []).every(k => (o.products.lagging || []).indexOf(k) >= 0) &&
      (o.products.items || []).filter(x => x.pendingWindow).every(x => x.window === "close");
  })(),
  "真根：laggingPending=" + JSON.stringify(OB.observe({ dir: DATA, steps: CC267.STEPS, now: Date.now() }, { steps: CC267.STEPS }).products.laggingPending));

/* =========================================================================
 * N269. 链的「这一次跑了什么」此前**只打到服务端 stdout**，环路（另一个进程）看不到
 *   ⇒ 三条链规则只能写「是 SKIP 还是跑了没落盘，循环看不到」。现在 `close_chain.run()` 把它原子落盘，
 *   规则读它：读得到就说结果，**读不到（没记录 / 判不了）也照实说**。
 * ======================================================================= */
sec("N269 · 收盘链的「这一次跑了什么」必须落盘给环路读（读得到说结果；没记录 ≠ 没跑过；判不了说判不了）");
const CL269 = require(P("src", "core", "chain_run_log.js"));
const tmp269 = fs.mkdtempSync(path.join(TMD255, "loopcal269-"));
const realRec269 = CL269.filePath(DATA);
const realBefore269 = (() => { try { return fs.statSync(realRec269).mtimeMs; } catch (e) { return null; } })();
const rec269 = { at: "2026-09-30T01:29:43.582Z", label: "[svc] ", counts: { ok: 3, skipped: 8, error: 0 }, ms: 1234,
  results: [{ key: "picks", label: "选股连榜", status: "skipped", ms: 5, detail: "未到收盘时间", changed: [] }, { key: "bars", status: "ok", ms: 9, detail: "", changed: ["daily_bars.js"] }] };
CL269.write(tmp269, rec269);
const rt269 = CL269.read(tmp269);
chk("★ N269：模块自带**原子写**（写完不留 `.tmp*` 残渣）+ 读回来逐项对得上（`at`/`label`/`counts`/`results`），`stepOf` 能点名某一步的 `status` 与 `detail`",
  rt269.exists === true && rt269.error === null && rt269.at === rec269.at && rt269.counts.skipped === 8 &&
  fs.readdirSync(tmp269).every(f => !/\.tmp/.test(f)) &&
  (CL269.stepOf(rt269, "picks") || {}).status === "skipped" && (CL269.stepOf(rt269, "picks") || {}).detail === "未到收盘时间" && CL269.stepOf(rt269, "cyq") === null,
  "目录=" + JSON.stringify(fs.readdirSync(tmp269)) + " · picks=" + JSON.stringify(CL269.stepOf(rt269, "picks")));
const noRec269 = fs.mkdtempSync(path.join(TMD255, "loopcal269b-"));
const rNo269 = CL269.read(noRec269);
fs.writeFileSync(CL269.filePath(noRec269), "{坏 JSON", "utf8");
const rBad269 = CL269.read(noRec269);
chk("★ N269（判不了 ≠ 没有）：**没有那份记录** ⇒ `{exists:false, error:null}`；**记录损坏** ⇒ `{exists:true, error:\"解析失败…\"}` —— 两种必须分得开（旧写法没有这一格，只能猜）",
  rNo269.exists === false && rNo269.error === null && rBad269.exists === true && /解析失败/.test(String(rBad269.error)) && rBad269.results.length === 0,
  "没有 ⇒ " + JSON.stringify({ exists: rNo269.exists, error: rNo269.error }) + " · 损坏 ⇒ " + JSON.stringify({ exists: rBad269.exists, error: String(rBad269.error).slice(0, 24) }));
/* 真跑一次链（**临时目录** + 只跑 `history`：盘中会被它自己的守卫秒过 ⇒ 零上游请求）——验证"写"这一半真的接在链上 */
const child269 = "const CC=require(" + JSON.stringify(P("src", "server", "close_chain.js")) + ");" +
  "CC.run(process.env.DSH269_DIR,{only:'history',log:function(){}}).then(function(r){process.exit(r.counts.error?1:0);},function(){process.exit(2);});";
const run269 = require("child_process").spawnSync(process.execPath, ["-e", child269], { encoding: "utf8", timeout: 120000, env: Object.assign({}, process.env, { DSH269_DIR: tmp269 }) });
const rl269 = CL269.read(tmp269), hist269 = CL269.stepOf(rl269, "history");
/* ⚠ ★ N286：**判据不许把"某个时刻的 SKIP 原因"写死** —— 旧断言要求 `detail` 里必有「未到收盘时间」（盘中成立），
 *   而过 15:05 后这一步在临时根里换了原因（`history/ 无可用存档`）⇒ 15:05 之后必红（实测 2026-09-30 15:08：本套件红 1 项 ⇒ 三态同红 ⇒ 整门红）。 */
const ok269 = (h) => !!h && h.status === "skipped" && /未到收盘时间|无可用存档/.test(String(h.detail));
chk("★ N269（端到端，真跑一次链）：`close_chain.run()` 跑完必须把结果落盘（含它自报的 `status` 与 `detail`）—— `history` 在临时根里必然 SKIP，**原因随时钟变**（窗口没开 ⇒ `未到收盘时间`；窗口开了 ⇒ `history/ 无可用存档`）⇒ 只认「skipped + 原因在已知集合里」（写死某一时刻的写法 15:05 之后必红）；且**真数据根**那份记录一个字节都没被这次临时跑动过",
  run269.status === 0 && ok269(hist269) && !!rl269.counts && !ok269({ status: "skipped", detail: "走了" }) && !ok269({ status: "skipped", detail: "" }) && !ok269({ status: "ok", detail: "未到收盘时间" }) &&
  (() => { try { return fs.statSync(realRec269).mtimeMs; } catch (e) { return null; } })() === realBefore269,
  "history=" + JSON.stringify(hist269) + " · counts=" + JSON.stringify(rl269.counts) + " · 真根记录 mtime 不变=" + (realBefore269 === null ? "（真根本来没有那份记录，现在也没有）" : "是"));
const obs269 = (dir) => F.dayObs({ dir: dir, products: Object.assign({}, F.dayObs().products, { stale: ["picks"], items: [{ key: "picks", label: "选股连榜", products: ["picks_data.js"], missing: [], newest: F.NOW - 3 * F.DAY, oldestKey: "picks_data.js", ageDays: 3.4, lagDays: 0 }] }) });
const ev269 = (dir) => String((DG.diagnose(obs269(dir), F.CTX_OK).issues.filter(i => i.id === "chain.product-stale")[0] || {}).evidence || "");
const dRec269 = fs.mkdtempSync(path.join(TMD255, "loopcal269c-"));
CL269.write(dRec269, rec269);
const evHas269 = ev269(dRec269), evNone269 = ev269(fs.mkdtempSync(path.join(TMD255, "loopcal269d-")));
fs.writeFileSync(CL269.filePath(dRec269), "{坏 JSON", "utf8");
const evBad269 = ev269(dRec269);
chk("★ N269（规则读数，三态都要说对）：有记录 ⇒ 证据里点名「最近一次链跑 … picks=skipped（未到收盘时间）」；**没有记录** ⇒ 明说「不是『没跑过』的判据，是没有记录」并给命令；**判不了**（损坏）⇒ 说「仍然判不了」—— 旧写法只有一句「循环看不到」",
  /最近一次链跑 2026-09-30T01:29:43\.582Z：picks=skipped（未到收盘时间）/.test(evHas269) &&
  /不是\*\*「没跑过」的判据/.test(evNone269) && /仍然判不了/.test(evBad269),
  "有 ⇒ …" + evHas269.slice(-58) + " ｜ 无 ⇒ …" + evNone269.slice(-42) + " ｜ 坏 ⇒ …" + evBad269.slice(-30));
try { fs.rmSync(tmp269, { recursive: true, force: true }); fs.rmSync(noRec269, { recursive: true, force: true }); fs.rmSync(dRec269, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* =========================================================================
 * N270. 记录里存了 `changed`（这一次哪些产物真的动了），而上一版**没读它** ⇒
 *   `ok` 且产物一个都没动（**跑了没落盘**）与 `ok` 且产物动了（那次真成功）印成同一句话。
 *   这四种事必须分得开：ok+动了 / **ok+没动** / error / skipped。
 * ======================================================================= */
sec("N270 · 链规则的证据要把「最近一次链跑」**分类说清**（ok+产物动了 / ok+产物没动=跑了没落盘 / error / skipped），不许都印成一句 status");
const mk270 = (rec) => { const d = fs.mkdtempSync(path.join(TMD255, "loopcal270-")); CL269.write(d, { at: "2026-09-30T07:10:00.000Z", label: "svc", counts: { ok: 1, skipped: 0, error: 0 }, ms: 9, results: [rec] }); return d; };
const ev270 = (rec) => { const d = mk270(rec); const o = F.dayObs({ dir: d, products: Object.assign({}, F.dayObs().products, { stale: ["picks"], items: [{ key: "picks", label: "选股连榜", products: ["picks_data.js"], missing: [], newest: F.NOW - 4 * F.DAY, oldestKey: "picks_data.js", ageDays: 4, lagDays: 2 }] }) });
  const s = String((DG.diagnose(o, F.CTX_OK).issues.filter(i => i.id === "chain.product-stale")[0] || {}).evidence || ""); fs.rmSync(d, { recursive: true, force: true }); return s; };
const okMoved270 = ev270({ key: "picks", status: "ok", detail: "", changed: ["picks_data.js", "picks_log.json"] });
const okStuck270 = ev270({ key: "picks", status: "ok", detail: "", changed: [] });
const err270 = ev270({ key: "picks", status: "error", detail: "抓取全部失败(0只)", changed: [] });
const skip270 = ev270({ key: "picks", status: "skipped", detail: "未到收盘时间", changed: [] });
const pred270 = (s) => /最近一次链跑/.test(s);
chk("★ N270：`ok` **且产物动了** ⇒ 点名动了哪些产物（那次真成功了）；`ok` **而产物一个都没动** ⇒ 必须点破「**跑了没落盘**」（旧写法两句一模一样 ⇒ 分不出「没轮到它」和「跑了没写」）；`error` ⇒ 印 **error** 与它的原因；`skipped` ⇒ 印 skipped 与守卫原因",
  /picks=ok（产物动了：picks_data\.js、picks_log\.json）/.test(okMoved270) &&
  /picks=ok 但\*\*产物一个都没动\*\* ⇒ 这一次是\*\*跑了没落盘\*\*/.test(okStuck270) &&
  /picks=\*\*error\*\*（抓取全部失败\(0只\)）/.test(err270) && /picks=skipped（未到收盘时间）/.test(skip270) && !/跑了没落盘/.test(okMoved270) && !/跑了没落盘/.test(skip270),
  "ok+动=" + okMoved270.slice(-46) + " ｜ ok+没动=" + okStuck270.slice(-40));
chk("★ N270 负向（守卫不许空转）：**旧写法**（只印 `status（detail）`、不看 `changed`）喂进同一判据必须判失败；记录里的 `changed` 必须**原样**存下来（模块契约，别在读侧丢）",
  !/跑了没落盘/.test("（最近一次链跑 2026-09-30T07:10:00.000Z：picks=ok）") &&
  (() => { const d = fs.mkdtempSync(path.join(TMD255, "loopcal270b-")); CL269.write(d, { at: "x", results: [{ key: "k", status: "ok", changed: ["a.js", "b.js"] }] });
    const ch = (CL269.stepOf(CL269.read(d), "k") || {}).changed; fs.rmSync(d, { recursive: true, force: true }); return JSON.stringify(ch) === '["a.js","b.js"]'; })(),
  "旧写法 pred=" + pred270("（最近一次链跑 x：picks=ok）"));

/* ★ 2026-10-07（第八轮）：最近一次链跑里 `skipped`（**够到了、按自己的守卫没做**）⇒ **不发重跑动作**（同一守卫会再跳一次：白跑一轮 + 数据侧复验必红，第 65 轮就是这样 failed 的）；⚠ 等级**仍是 warn**（事实不许被降档掩盖）；`ok`/`error` 照旧发 */
const act271 = (rec) => { const d = mk270(rec); const o = F.dayObs({ dir: d, products: Object.assign({}, F.dayObs().products, { stale: ["picks"], items: [{ key: "picks", label: "选股连榜", products: ["picks_data.js"], missing: [], newest: F.NOW - 4 * F.DAY, oldestKey: "picks_data.js", ageDays: 4, lagDays: 2 }] }) }); const it = DG.diagnose(o, F.CTX_OK).issues.filter(i => i.id === "chain.product-stale")[0] || {}; fs.rmSync(d, { recursive: true, force: true }); return it.level + "/" + (it.actions || []).length; };
chk("★ 最近一次链跑 `skipped` ⇒ 不发重跑动作、等级不降档（warn/0）；`ok`/`error` ⇒ 照旧发（warn/1）",
  act271({ key: "picks", status: "skipped", detail: "当天已生成（2026-09-30）" }) === "warn/0" && act271({ key: "picks", status: "ok", detail: "", changed: ["picks_data.js"] }) === "warn/1" && act271({ key: "picks", status: "error", detail: "x", changed: [] }) === "warn/1");

/* =========================================================================
 * N272. 动作面判「这一步 SKIP 了没有」原本全靠 stdout 的**中文散文**（「成功 0 / 跳过 N」「未到收盘时间」）——
 *   措辞一改，SKIP 就会被记成"执行成功"（A11/N104 那条纪律从后门回来）。现在先问链自己的**结构化记录**（N269 落盘），
 *   stdout 只当兜底；⚠ 且只认**这一次跑写出来的**那份（拿旧记录给这一次下结论同样是错）。
 * ======================================================================= */
sec("N272 · 「链步骤 SKIP 了」先看链自己的记录（结构化），stdout 只兜底；**旧记录不许给这一次下结论**");
const AC272 = require(P("src", "core", "loop_act.js"));
const mk272 = () => fs.mkdtempSync(path.join(TMD255, "loopcal272-"));
const act272 = (dir, run) => AC272.executeOne({ action: "data.chain-step", args: { step: "index" } }, { root: ".", dir: dir, run: run, log: () => { } });
const dRec272 = mk272();
const rRec272 = act272(dRec272, () => { CL269.write(dRec272, { at: new Date().toISOString(), results: [{ key: "index", status: "skipped", detail: "未到收盘时间", changed: [] }] }); return { code: 0, out: "[1/1] index SKIPPED 0.0s\n" }; });
const dOld272 = mk272();
CL269.write(dOld272, { at: "2026-09-29T00:00:00.000Z", results: [{ key: "index", status: "skipped", detail: "未到收盘时间", changed: [] }] });
const rOld272 = act272(dOld272, () => ({ code: 0, out: "[1/1] index OK 0.1s\n" }));
const dNo272 = mk272();
const rNo272 = act272(dNo272, () => ({ code: 0, out: "收盘链完成：成功 0 / 跳过 1 / 失败 0\n未到收盘时间\n" }));
chk("★ N272：记录说 `skipped（未到收盘时间）` 而 stdout **一个中文字都没有**（措辞被换掉的那种）⇒ 仍必须判 `pending` + `wait:\"clock\"`（**不许记成执行成功**），且 detail 里点名记录；**没有记录**时退回 stdout 那套判据（不许因为这次改动把老路关掉）",
  rRec272.status === "pending" && rRec272.wait === "clock" && /链跑记录：index=skipped（未到收盘时间）/.test(String(rRec272.detail)) &&
  rNo272.status === "pending" && rNo272.wait === "clock" && /链跑记录\*\*不存在\*\*/.test(String(rNo272.detail)),
  "有记录=" + rRec272.status + "/" + rRec272.wait + " ｜ 无记录（兜底）=" + rNo272.status + "/" + rNo272.wait);
chk("★ N272 负向（守卫不许空转）：那条记录**不是这一次写的**（`at` 在启动之前）⇒ **不许**拿它给这一次下结论（否则一次真失败的跑会被上一轮的 SKIP 洗成 pending）；旧记录 + stdout 说 OK ⇒ 照旧 `ok`，且 detail 说清「**是旧的**」",
  rOld272.status === "ok" && rOld272.wait === null && /链跑记录\*\*是旧的\*\*/.test(String(rOld272.detail)),
  "旧记录 ⇒ " + rOld272.status + " · detail=" + String(rOld272.detail).slice(0, 74));
try { fs.rmSync(dRec272, { recursive: true, force: true }); fs.rmSync(dOld272, { recursive: true, force: true }); fs.rmSync(dNo272, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

/* =========================================================================
 * N275. 投影里「哪几步落后」此前**不带参照** —— 实测真台账第 31–36 轮：`products.lagging` 有 6–7 步，
 *   而 `newestKey` 不在投影里 ⇒ 只读 JSON 的人不知道"落后"是**相对于谁**。丢参照的读数等于没读数。
 * ======================================================================= */
sec("N275 · 投影里「哪几步落后」必须带上**参照**（`newestKey`）与「窗口还没开」那一半（`laggingPending`）");
const OF275 = require(P("src", "core", "loop_obs_facts.js"));
const obsR275 = OB.observe({ dir: DATA, steps: CC267.STEPS, now: Date.now() }, { steps: CC267.STEPS });
const pr275 = OF275.obsFacts(obsR275, CC267.STEPS).products, raw275 = obsR275.products;
chk("★ N275：投影的 `newestKey`/`laggingPending` 与观测**同源**（逐字相等），且**只要 `lagging` 非空，参照就必须点得出来**（实测真台账第 31–36 轮正是「有 6–7 步落后、却没有参照」那种不可解读的读数）",
  pr275.newestKey === (raw275.newestKey || null) && JSON.stringify(pr275.laggingPending || []) === JSON.stringify(raw275.laggingPending || []) &&
  (pr275.laggingPending || []).every(k => (pr275.lagging || []).indexOf(k) >= 0) &&
  ((pr275.lagging || []).length ? pr275.newestKey != null : true),
  "真根：lagging=" + JSON.stringify(pr275.lagging) + " · 参照=" + pr275.newestKey + " · 等窗口=" + JSON.stringify(pr275.laggingPending));
chk("★ N275 负向（守卫不许空转）：**老形状**的 obs（没有这两格）⇒ 投影必须给 `null`/`[]`（**判不了**，不许编一个参照出来），且那种形状**不满足**上面那条判据",
  (() => { const p = OF275.obsFacts({ products: { steps: 1, items: [], missing: [], notFile: [], stale: [], lagging: ["bars"] } }, [{ key: "bars", products: [] }]).products;
    return p.newestKey === null && JSON.stringify(p.laggingPending) === "[]" && !((p.lagging || []).length ? p.newestKey != null : true); })(),
  "老形状 ⇒ newestKey=null / laggingPending=[]（判不了 ≠ 有参照）");

/* ── ★ C4（2026-11-17）：上一交易日走日历（两融 prevDate 原为周末启发式，长假里落在休市日）── */
{
  const TDc = require(path.join(__dirname, "..", "src", "shared", "trading_days.js"));
  const FSc = require(path.join(__dirname, "..", "src", "fetch", "fetch_sectors.js"));
  chk("★ C4 prevOf 跳国庆长假（2026-10-08 的上一交易日 = 09-30）", TDc.prevOf("2026-10-08") === "2026-09-30", String(TDc.prevOf("2026-10-08")));
  chk("★ C4 prevOf 跳中秋（2026-09-28 → 09-24）", TDc.prevOf("2026-09-28") === "2026-09-24", String(TDc.prevOf("2026-09-28")));
  chk("★ C4 prevOf 跳周末（2026-11-16 周一 → 11-13 周五）", TDc.prevOf("2026-11-16") === "2026-11-13", String(TDc.prevOf("2026-11-16")));
  chk("★ C4 日历判不了返回 null（不瞎猜：早于日历起点且年份没公告）", TDc.prevOf("2015-01-05") === null, String(TDc.prevOf("2015-01-05")));
  chk("★ C4 两融 prevTradeDayOf 走日历（国庆向量）", FSc.prevTradeDayOf("2026-10-08") === "2026-09-30", String(FSc.prevTradeDayOf("2026-10-08")));
  chk("★ C4 日历判不了时回退周末启发式（2015-01-05 周一 → 01-02 周五）", FSc.prevTradeDayOf("2015-01-05") === "2015-01-02", String(FSc.prevTradeDayOf("2015-01-05")));
}

/* ⚠ `H.done()` 会 `process.exit` ⇒ **它必须在本文件最后一句**。本轮实测踩过：N260 那一节被写在它后面 ⇒
 *   三条新守卫**一条都没跑**（套件照样印「✓ 全部通过（58 项）」、exit 0）—— 判它的是 `test_loop_docs.js` §11。 */
H.done();
