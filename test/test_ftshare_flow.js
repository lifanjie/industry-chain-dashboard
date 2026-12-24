#!/usr/bin/env node
/* =============================================================================
 * test_ftshare_flow.js — FTShare 补数据源的离线契约（零网络，注入假响应）
 *
 * 钉死六件事（都是会静默错数/静默失败的地方）：
 *   ① 分页必须**到齐**（`records.length` vs `total`），且翻页期间重复记录要按唯一键去重；
 *   ② `trade_date` 必须逐条核对 —— 一条不一致就**整批拒用**（防把别的交易日当今天）；
 *   ③ **只补 `mainFlow == null`**（0 是停牌的有效值），并逐行写 `mainFlowSrc="ftshare"`；
 *   ④ 无 Key / 缺口 < 门槛 ⇒ **一个请求都不发**；
 *   ⑤ 板块降级：`board_type` 拆行业/概念；今天没数据时回退到最近工作日；
 *   ⑥ 接线：`snapshot_core` / `history_backfill` / `fetch_sectors` 真的挂了这些模块。
 * ==========================================================================*/
"use strict";
const path = require("path");
const fs = require("fs");
const DIR = path.join(__dirname, "..");
const P = (...a) => path.join(DIR, ...a);

const FTS = require(P("src", "fetch", "ftshare_source.js"));
const FTF = require(P("src", "fetch", "ftshare_flow.js"));
const FTB = require(P("src", "fetch", "ftshare_boards.js"));
const SFT = require(P("src", "server", "snapshot_ftflow.js"));

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) pass++; else fail++; console.log((c ? "  ✓ " : "  ✗ ") + l + (x ? " ｜ " + x : "")); };
const sec = t => console.log("\n=== " + t + " ===");

/** 假上游：按页返回（`pages[page] = {records,total,pages}`）；返回 `{ok,status,data}` */
function fakeGet(byPage, meta) {
  const m = meta || {};
  return (p, params) => {
    m.calls = (m.calls || 0) + 1;
    const page = +params.page || 1;
    const spec = byPage[page] || { records: [], total: 0, pages: 1 };
    return Promise.resolve({ ok: true, status: 200, data: { pageNum: page, pageSize: params.page_size, total: spec.total, pages: spec.pages, records: spec.records } });
  };
}
const flowRec = (code, d8, main) => ({ code: code, trade_date: d8.slice(0, 4) + "-" + d8.slice(4, 6) + "-" + d8.slice(6, 8), main_net: String(main), main_pct: "1.5", super_large_net: "-100" });

(async () => {
  console.log("=== FTShare 补数据源（离线注入）===");

  sec("1. 分页到齐 + 去重 + 到齐断言");
  {
    const meta = {};
    const get = fakeGet({
      1: { records: [flowRec("600001", "20261112", 10), flowRec("600002", "20261112", 20)], total: 3, pages: 2 },
      2: { records: [flowRec("600002", "20261112", 20), flowRec("600003", "20261112", 30)], total: 3, pages: 2 }
    }, meta);
    const r = await FTS.pagedAll("eastmoney-stock-flow", { trade_date: "20261112" }, { get: get, gapMs: 0, keyOf: x => x.code });
    chk("两页取全（total=3）", r.ok && r.got === 3 && r.pages === 2, "got=" + r.got);
    chk("翻页重复记录按 code 去重（600002 只算一次）", r.records.filter(x => x.code === "600002").length === 1);
    chk("complete=true（records >= total）", r.complete === true, "calls=" + meta.calls);
    /* 缺页：pages 说 2 页但第二页空 ⇒ 未到齐，如实报 */
    const get2 = fakeGet({ 1: { records: [flowRec("600001", "20261112", 1)], total: 5, pages: 2 }, 2: { records: [], total: 5, pages: 2 } });
    const r2 = await FTS.pagedAll("eastmoney-stock-flow", { trade_date: "20261112" }, { get: get2, gapMs: 0, keyOf: x => x.code });
    chk("缺页 ⇒ complete=false（不假装到齐）", r2.complete === false && r2.got === 1);
  }

  sec("2. trade_date 逐条核对：一条不一致就整批拒用");
  {
    const get = fakeGet({ 1: { records: [flowRec("600001", "20261112", 10), flowRec("600002", "20261111", 20)], total: 2, pages: 1 } });
    const r = await FTF.flowMap("20261112", { get: get, gapMs: 0 });
    chk("★ 混入 20261111 的记录 ⇒ ok=false（不拿别的日子当今天）", r.ok === false && /trade_date 不一致/.test(r.error) && r.badDate === 1);
    chk("且 map 为空（不部分采用）", Object.keys(r.map).length === 0);
    const ok = await FTF.flowMap("20261112", { get: fakeGet({ 1: { records: [flowRec("600001", "20261112", 10)], total: 1, pages: 1 } }), gapMs: 0 });
    chk("日期全对 ⇒ 归一成 {main, mainPct, xl}", ok.ok && ok.map["600001"].main === 10 && ok.map["600001"].mainPct === 1.5 && ok.map["600001"].xl === -100);
  }

  sec("3. 只补空行：0 是停牌的有效值，绝不当缺口");
  {
    const stocks = {
      "600001": { name: "空", mainFlow: null, mainPct: null, xlFlow: null },
      "600002": { name: "零", mainFlow: 0, mainPct: 0 },
      "600003": { name: "已有", mainFlow: 777, mainPct: 9 }
    };
    const map = { "600001": { main: 123, mainPct: 2.5, xl: -9 }, "600002": { main: 456, mainPct: 3.5, xl: null }, "600003": { main: 999, mainPct: 9.9, xl: 1 } };
    const r = await FTF.fillStocks(stocks, "20261112", { map: map });
    chk("只补 600001（空的那只）", r.filled === 1 && stocks["600001"].mainFlow === 123 && stocks["600001"].mainFlowSrc === "ftshare");
    chk("0 不被覆盖（停牌）", stocks["600002"].mainFlow === 0 && !stocks["600002"].mainFlowSrc);
    chk("已有值不被覆盖", stocks["600003"].mainFlow === 777 && !stocks["600003"].mainFlowSrc);
    chk("百分比/超大单一起补", stocks["600001"].mainPct === 2.5 && stocks["600001"].xlFlow === -9);
  }

  sec("4. 快照编排：无 Key / 缺口 < 门槛 ⇒ 0 请求；门槛以上才取");
  {
    const out = { stocks: { "600001": { mainFlow: null }, "600002": { mainFlow: null } } };
    const r0 = await SFT.fill(out, "2026-11-12", { env: {} });
    chk("★ 无 Key ⇒ 0ms 级返回、0 请求", r0.filled === 0 && /未配置/.test(r0.skipped || ""), JSON.stringify(r0));
    const r1 = await SFT.fill(out, "2026-11-12", { env: { FTSHARE_API_KEY: "k" }, ftFlowMin: 20 });
    chk("★ 缺口 2 < 门槛 20 ⇒ 不拉整市场", r1.filled === 0 && /门槛/.test(r1.skipped || ""), JSON.stringify(r1.skipped));
    /* 门槛以上：注入 map */
    const many = {}; for (let i = 0; i < 25; i++) many[String(600000 + i)] = { mainFlow: null };
    const r2 = await SFT.fill({ stocks: many }, "2026-11-12", { env: {}, ftFlow: () => ({ ok: true, map: Object.fromEntries(Object.keys(many).map(c => [c, { main: 5, mainPct: 1, xl: null }])), rows: 25, pages: 1, complete: true }) });
    chk("★ 缺口 ≥ 门槛 ⇒ 注入的 map 补满 25 只", r2.filled === 25 && many["600024"].mainFlowSrc === "ftshare", "filled=" + r2.filled);
    const rSkip = await SFT.fill({ stocks: many }, "2026-11-12", { env: { FTSHARE_API_KEY: "k" }, get: () => ({}) });
    chk("★ 注入 get（测试面）⇒ 不联网（开发机 .env 有 Key 也不会拿假代码打整市场）", rSkip.filled === 0 && /不联网/.test(rSkip.skipped || ""));
    SFT._reset(); const mk = () => ({ stocks: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(610000 + i), { mainFlow: null }])) });
    let c2 = 0; const ok2 = () => { c2++; return { ok: true, map: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(610000 + i), { main: 1, mainPct: null, xl: null }])), rows: 25, pages: 1, complete: true }; };
    const s1 = await SFT.fill(mk(), "2026-11-13", { ftFlow: ok2 }); const s2 = await SFT.fill(mk(), "2026-11-13", { ftFlow: ok2 });
    chk("★ 2026-11-27：同日成功补过一次 ⇒ 10 分钟内第二次**不再拉整市场**（防每 tick 11 页）", c2 === 1 && s1.filled === 25 && s2.filled === 0 && /同日已补过/.test(s2.skipped || ""), "calls=" + c2 + " skipped=" + s2.skipped);
  }

  sec("5. 板块降级：拆行业/概念、跳过地域、今天没数据回退最近工作日");
  {
    const rec = (code, name, type, d8) => ({ board_code: code, board_name: name, board_type: type, trade_date: d8.slice(0, 4) + "-" + d8.slice(4, 6) + "-" + d8.slice(6, 8), main_net: "23.5256", main_pct: "0.8", super_large_net: "6.5" });
    const get = fakeGet({ 1: { records: [rec("BK1", "半导体", "industry", "20261111"), rec("BK2", "酿酒", "concept", "20261111"), rec("BK3", "上海", "regional", "20261111")], total: 3, pages: 1 } });
    const r = await FTB.fetchBoardFlows({ day8: "20261111", get: get, gapMs: 0 });
    chk("行业/概念各一条、地域被剔除", r.ok && r.industry.length === 1 && r.concept.length === 1 && r.rows === 2);
    chk("资金流单位与东财同口径（23.5256 亿 → 23.53）、只给资金流列", r.industry[0].mainFlow === 23.53 && r.industry[0].flowSrc === "ftshare" && r.industry[0].chg === undefined && r.industry[0].upN === undefined);
    /* 今天没数据 → 回退昨天（注入的 get 对 20261112 回空、对 20261111 回数据） */
    const get2 = (p, params) => {
      const d = String(params.trade_date);
      if (d === "20261112") return Promise.resolve({ ok: true, status: 200, data: { total: 0, pages: 1, records: [] } });
      return get(p, params);
    };
    const r2 = await FTB.fetchBoardFlows({ now: new Date(2026, 10, 12), lookback: 2, get: get2, gapMs: 0 });
    chk("★ 今天取不到 ⇒ 回退到 20261111 并报数据日", r2.ok && r2.day === "20261111", "day=" + r2.day);
  }

  sec("6. 接线：三个消费方真的挂了模块");
  {
    const sc = fs.readFileSync(P("src", "server", "snapshot_core.js"), "utf8");
    const aq = fs.readFileSync(P("src", "server", "academic_quote.js"), "utf8");
    chk("snapshot_core require 了 snapshot_ftflow 并调用 fill", /require\("\.\/snapshot_ftflow\.js"\)/.test(sc) && /SFT\.fill\(out, out\.date, cfg\)/.test(sc));
    chk("flowSourceCounts 认识 ftshare（否则会被算进 none）", /ftshare: 0/.test(aq));
    const hb = fs.readFileSync(P("src", "server", "history_backfill.js"), "utf8");
    chk("history_backfill 用 FTShare 整市场补缺口（DRY / 无缺口都不发请求）+ `--flow-final` 只对最新存档日走终稿覆盖", /FTFlow\.fillStocks\(stocks, date/.test(hb) && /\(DRY \|\| \(!fin && !Object\.keys\(stocks\)\.some\(c => readFlow\(c\) == null\)\)\) \? \{ filled: 0 \}/.test(hb) && /const fin = HAS\("--flow-final"\) && f === files\[files\.length - 1\]/.test(hb) && /final: fin/.test(hb));
    const fs2 = fs.readFileSync(P("src", "fetch", "fetch_sectors.js"), "utf8");
    chk("fetch_sectors 把 FTShare 作为 mergeBoards 的第 4 参", /mergeBoards\(b, await fetchBoardsTencent\(\), await fetchBoardsAshare\(\), ftB\)/.test(fs2));
    /* ★ 2026-11-13：原先写死 `dsh-shell-v217`（那一次 bump 的值）⇒ 下一次升版本必然红，只能靠人肉跟着改。
     *   判据改成**下限**：CACHE ≥ v217（本轮换 FS 口径时的版本）。它此后对每次 bump 都成立，
     *   且仍能抓住"壳内容变了却没升版本"（版本会掉回旧值）。 */
    chk("SW 版本已升（壳内容变了）", parseInt((fs.readFileSync(P("public", "sw.js"), "utf8").match(/dsh-shell-v(\d+)/) || [0, "0"])[1], 10) >= 217);
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})();
