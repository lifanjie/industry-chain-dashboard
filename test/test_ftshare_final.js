#!/usr/bin/env node
/* =============================================================================
 * test_ftshare_final.js — 「同日继承 → 当日终稿」的离线契约（零网络，注入假响应）
 *
 * 钉死五件事（都是会静默错数 / 静默放过的地方）：
 *   ① 只改**继承来的**行（`mainFlowCarriedFrom`）：正常抓到的值一律不动；覆盖后**摘掉继承标记**（幂等）；
 *   ② 终稿里没有这只 ⇒ **跳过并计数**，绝不写 0 顶替；数组行一律不动；
 *   ③ `fillStocks({final:true})` = 补空 + 终稿覆盖；`final:false`（默认，快照那条路）**不碰**继承行；
 *   ④ FTShare「上游正常但当日 0 行」⇒ `empty:true`，快照层记 `skipped` 且**不进冷却**（≠ 故障）；
 *      真故障（HTTP 5xx）仍按原路进冷却；
 *   ⑤ `history_latest_sync` 的终稿模式只覆盖**同日**继承行（跨日继承是另一种缺陷，不在这里洗掉）；
 *      环路在收盘后把 `flow.carried` 接到 `data.flow-gap`。
 *
 * 实测依据（2026-12-10，见 `docs/roadmap.md` 本轮小节）：12-10 存档 1925/2725 行是同日继承；
 *   与 FTShare 收盘后同口径终稿对拍：中位偏差 **44.7%**、70% 向零低估、**316 行符号相反**。
 * ==========================================================================*/
"use strict";
const path = require("path");
const DIR = path.join(__dirname, "..");
const P = (...a) => path.join(DIR, ...a);

const FIN = require(P("src", "fetch", "ftshare_final.js"));
const FTF = require(P("src", "fetch", "ftshare_flow.js"));
const SFT = require(P("src", "server", "snapshot_ftflow.js"));
const HLS = require(P("src", "server", "history_latest_sync.js"));
const DG = require(P("src", "core", "loop_diag.js"));
const F = require(P("test", "_loop_fixtures.js"));

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) pass++; else fail++; console.log((c ? "  ✓ " : "  ✗ ") + l + (x ? " ｜ " + x : "")); };
const sec = t => console.log("\n=== " + t + " ===");

(async () => {
  console.log("=== 当日终稿覆盖（离线注入）===");

  sec("1. refresh：只动继承行、覆盖后摘标记、终稿缺则跳过");
  {
    const stocks = {
      "600001": { mainFlow: 100, mainPct: 1.0, xlFlow: 5, mainFlowCarriedFrom: "2026-12-10", mainFlowSrc: "eastmoney" },
      "600002": { mainFlow: 200, mainPct: 2.0, xlFlow: null, mainFlowCarriedFrom: "2026-12-09", mainFlowSrc: "eastmoney" },
      "600003": { mainFlow: 300, mainPct: 3.0, mainFlowSrc: "eastmoney" },
      "600004": { mainFlow: 400, mainFlowCarriedFrom: "2026-12-10" },
      "600005": [null, "x", 1, 500, 5]
    };
    const map = { "600001": { main: 999, mainPct: 9.9, xl: -1 }, "600002": { main: 888, mainPct: 8.8, xl: 2 }, "600003": { main: 777, mainPct: 7.7, xl: 3 } };
    const r = FIN.refresh(stocks, "2026-12-10", map);
    chk("同日继承（600001）⇒ 换成终稿、摘掉 carried 标记、标 ftshare", stocks["600001"].mainFlow === 999 && stocks["600001"].mainFlowCarriedFrom === undefined && stocks["600001"].mainFlowSrc === "ftshare" && stocks["600001"].fsrc === "ftshare");
    chk("★ 跨日继承（600002）同样覆盖，并单独计数", stocks["600002"].mainFlow === 888 && stocks["600002"].mainFlowCarriedFrom === undefined && r.cross === 1, "cross=" + r.cross);
    chk("★ 正常抓到的值（600003）**一字不动**（不许拿终稿重写非继承行）", stocks["600003"].mainFlow === 300 && stocks["600003"].mainFlowSrc === "eastmoney");
    chk("★ 终稿里没有这只（600004）⇒ 原值保留、计入 skipped（不写 0）", stocks["600004"].mainFlow === 400 && stocks["600004"].mainFlowCarriedFrom === "2026-12-10" && r.skipped === 1);
    chk("数组行不碰（没有 carried 标记口径）", stocks["600005"][3] === 500 && r.n === 2, "n=" + r.n);
    chk("日期判不了 ⇒ 什么都不做", FIN.refresh({ X: { mainFlow: 1, mainFlowCarriedFrom: "2026-12-10" } }, "bogus", { X: { main: 9 } }).n === 0);
  }

  sec("2. fillStocks：final:true = 补空 + 终稿覆盖；默认不碰继承行");
  {
    const mk = () => ({
      "600001": { mainFlow: null, mainPct: null, xlFlow: null },
      "600002": { mainFlow: 100, mainPct: 1, mainFlowCarriedFrom: "2026-12-10" }
    });
    const map = { "600001": { main: 11, mainPct: 1.1, xl: 1 }, "600002": { main: 22, mainPct: 2.2, xl: 2 } };
    const a = mk(), ra = await FTF.fillStocks(a, "2026-12-10", { map: map });
    chk("默认（快照那条路）只补空、不动同日继承", a["600001"].mainFlow === 11 && a["600002"].mainFlow === 100 && ra.refreshed === 0);
    const b = mk(), rb = await FTF.fillStocks(b, "2026-12-10", { map: map, legacy: true, final: true });
    chk("★ final:true ⇒ 空行补上 + 继承行换成终稿", b["600001"].mainFlow === 11 && b["600002"].mainFlow === 22 && rb.filled === 1 && rb.refreshed === 1, "filled=" + rb.filled + " refreshed=" + rb.refreshed);
  }

  sec("3. flowMap：『上游正常但当日 0 行』= empty，不是故障");
  {
    const getEmpty = () => Promise.resolve({ ok: true, status: 200, data: { total: 0, pages: 1, records: [] } });
    const e = await FTF.flowMap("2026-12-10", { get: getEmpty, gapMs: 0 });
    chk("★ 0 行且无错 ⇒ ok=false 且 empty=true（旧实现兜成『整市场资金流取数失败』）", e.ok === false && e.empty === true, JSON.stringify({ ok: e.ok, empty: e.empty, error: e.error }));
    const getErr = () => Promise.resolve({ ok: false, status: 500, data: null, error: "HTTP 500：boom" });
    const x = await FTF.flowMap("2026-12-10", { get: getErr, gapMs: 0, retry: 0 });
    chk("真故障（5xx）⇒ empty=false（仍按故障处理）", x.ok === false && x.empty === false && /HTTP 500/.test(x.error || ""), x.error);
  }

  sec("4. 快照编排：empty ⇒ skipped、且**不进冷却**（下一拍仍会试）");
  {
    SFT._reset();
    const many = {}; for (let i = 0; i < 25; i++) many[String(600000 + i)] = { mainFlow: null };
    const r1 = await SFT.fill({ stocks: many }, "2026-12-10", { ftFlow: () => ({ ok: false, empty: true, error: null }) });
    chk("★ empty ⇒ skipped 文案明确（不是 error）", r1.filled === 0 && !r1.error && /未就绪/.test(r1.skipped || ""), "skipped=" + r1.skipped);
    const r2 = await SFT.fill({ stocks: many }, "2026-12-10", { ftFlow: () => ({ ok: true, map: Object.fromEntries(Object.keys(many).map(c => [c, { main: 5, mainPct: 1, xl: null }])), rows: 25, pages: 1, complete: true }) });
    chk("★ 紧接着再补 ⇒ 真的补上了（证明 empty 没有把上游打进 10→60 分钟冷却）", r2.filled === 25 && !/冷却/.test(r2.skipped || ""), "filled=" + r2.filled + " skipped=" + r2.skipped);
    SFT._reset();
    const many3 = {}; for (let i = 0; i < 25; i++) many3[String(600000 + i)] = { mainFlow: null };   /* 新对象：r2 已经把 many 补满了 */
    const r3 = await SFT.fill({ stocks: many3 }, "2026-12-10", { ftFlow: () => ({ ok: false, error: "HTTP 500" }) });
    chk("真故障仍进冷却（对照：不是把所有失败都当『未就绪』）", /HTTP 500/.test(r3.error || "") && r3.filled === 0);
    SFT._reset();
  }

  sec("5. market_latest 终稿同步：只覆盖同日继承，跨日继承不在这里洗");
  {
    const snap = { date: "2026-12-10", stocks: {
      A: { mainFlow: 999, mainPct: 9.9, xlFlow: 1, mainFlowSrc: "ftshare" },
      B: { mainFlow: 888, mainPct: 8.8, xlFlow: 2, mainFlowSrc: "ftshare" },
      C: { mainFlow: 777, mainPct: 7.7, xlFlow: 3, mainFlowSrc: "ftshare" }
    } };
    const mk = () => ({ date: "2026-12-10", stocks: {
      A: { mainFlow: 100, mainPct: 1, mainFlowCarriedFrom: "2026-12-10" },
      B: { mainFlow: 200, mainPct: 2, mainFlowCarriedFrom: "2026-12-09" },
      C: { mainFlow: 300, mainPct: 3 }
    } });
    const d0 = mk(), m0 = HLS.mergeFlow(d0, snap);
    chk("默认模式：已有值一行都不覆盖", d0.stocks.A.mainFlow === 100 && m0.patched === 0);
    const d1 = mk(), m1 = HLS.mergeFlow(d1, snap, { overwriteCarried: true });
    chk("★ 终稿模式：同日继承（A）覆盖并摘标记", d1.stocks.A.mainFlow === 999 && d1.stocks.A.mainFlowCarriedFrom === undefined && m1.overwrote === 1);
    chk("★ 跨日继承（B）不被静默洗掉（那是另一种缺陷，交给环路报）", d1.stocks.B.mainFlow === 200 && d1.stocks.B.mainFlowCarriedFrom === "2026-12-09");
    chk("非继承行（C）不动", d1.stocks.C.mainFlow === 300);
  }

  sec("6. 接线：环路在收盘后把 flow.carried 接到 data.flow-gap");
  {
    const mkObs = (now, carried, rows) => F.dayObs({
      now: now,
      flow: Object.assign(F.dayObs().flow, { latest: { date: "2026-12-10", rows: rows, missing: 0, carried: carried, flowCarriedFrom: {}, carriedFrom: { "2026-12-10": carried }, carriedCrossDay: 0, flowSources: { none: carried } } })
    });
    const issueOf = (obs) => DG.diagnose(obs, Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "flow.carried")[0];
    const after = issueOf(mkObs(Date.parse("2026-12-10T17:30:00+08:00"), 1925, 2725));
    chk("★ 收盘后 + 同日继承 1925/2725 ⇒ warn 且给 `data.flow-gap`", after && after.level === "warn" && after.actions.length === 1 && after.actions[0].action === "data.flow-gap");
    const before = issueOf(mkObs(Date.parse("2026-12-10T10:00:00+08:00"), 1925, 2725));
    chk("盘中的同日继承 ⇒ info + 零动作（当时它确实是唯一已知值）", before && before.level === "info" && before.actions.length === 0);
    const none = issueOf(mkObs(Date.parse("2026-12-10T17:30:00+08:00"), 0, 2725));
    chk("搬移归零 ⇒ 这条 issue 消失（环路可收敛）", !none);
    const hb = require("fs").readFileSync(P("src", "server", "history_backfill.js"), "utf8");
    chk("history_backfill 的 KNOWN 里有 `--flow-final`、且同步走 overwriteCarried", /"--flow-final"/.test(hb) && /HLS\.sync\(DATA, \{ overwriteCarried: HAS\("--flow-final"\) \}\)/.test(hb));
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})();
