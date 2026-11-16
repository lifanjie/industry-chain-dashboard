#!/usr/bin/env node
/* =============================================================================
 * test_loop_chainfill.js — ★ WS3：chainfill 盘后抑制（`loop_chainfill_window.js` + 规则表接线）。
 *
 * 为什么单列一套：环路各套件都贴死长度棘轮 ⇒ 新断言放新文件，**不抬基线**。
 *   ⚠ 新增套件必须**同时**登记进 `npm run check` 与 `deploy/ci.sh`（`test_constraints.js` §5b2 盯着）。
 * 三态纪律：判据全走**注入日历 / 注入时钟**（或纯钟点分支），零生成数据依赖 ⇒ 三态项数一致。
 * 守的事：窗口外/非交易日不发 chainfill 重跑动作（第 23 轮回滚循环的修法，N296 同款纪律），
 *   且**窗口内照旧发**（负向：守卫不许把正常重取也静默关掉）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · chainfill 盘后抑制（WS3）");
const chk = H.chk, sec = H.sec;
const CFW = require(P("src", "core", "loop_chainfill_window.js"));
const DG = require(P("src", "core", "loop_diag.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chainfillwin-"));
const T = s => new Date(s);
const trading = { isTradingDay: () => true }, nonTrade = { isTradingDay: () => false }, noCal = { isTradingDay: () => null };
const OUT = "2026-11-16T17:30:00+08:00", IN = "2026-11-16T15:10:00+08:00";

/* ============================ 1. blocked 纯函数 ============================ */
sec("1. blocked：只针对 chainfill / 本地钟点 / 日历唯一真相源 / 判不了不抑制");
chk("★ WS3：其它步骤一律不抑制（bars/sectors/picks/alerts 在 17:30 都 false）",
  ["bars", "sectors", "picks", "alerts"].every(k => CFW.blocked({ now: T(OUT) }, k, trading) === false), "四步全 false");
chk("★ WS3：交易日 17:30 / 16:00 ⇒ true；15:10 / 15:59 ⇒ false（窗口上界与 snapshot_schedule.CLOSE_TAIL 同口径 = 959）",
  CFW.blocked({ now: T(OUT) }, "chainfill", trading) === true &&
  CFW.blocked({ now: T("2026-11-16T16:00:00+08:00") }, "chainfill", trading) === true &&
  CFW.blocked({ now: T(IN) }, "chainfill", trading) === false &&
  CFW.blocked({ now: T("2026-11-16T15:59:00+08:00") }, "chainfill", trading) === false && CFW.CLOSE_TAIL_MIN === 959,
  "17:30=" + CFW.blocked({ now: T(OUT) }, "chainfill", trading) + " ｜ 15:10=" + CFW.blocked({ now: T(IN) }, "chainfill", trading));
chk("★ WS3：非交易日（日历 false）上午也抑制；日历 null（判不了）⇒ 不抑制",
  CFW.blocked({ now: T("2026-11-14T10:00:00+08:00") }, "chainfill", nonTrade) === true &&
  CFW.blocked({ now: T("2026-11-14T10:00:00+08:00") }, "chainfill", noCal) === false, "非交易日=true ｜ 判不了=false");
chk("★ WS3：没时钟 / 坏时钟 ⇒ 判不了不抑制（宁可多跑一次，也不要静默关掉正常重取）",
  CFW.blocked({}, "chainfill", trading) === false && CFW.blocked({ now: "not-a-date" }, "chainfill", trading) === false, "两档都 false");

/* ============================ 2. 规则表接线 ============================ */
sec("2. 接线：窗口外不发动作 + 降档 / 窗口内照旧发（负向：不许过度抑制）");
const obsAt = (s, over) => Object.assign({ now: T(s), dir: tmp,
  thresholds: { staleWarnDays: 3, staleErrDays: 7, lagWarnDays: 1.5 },
  products: { missing: [], stale: ["chainfill"], lagging: ["chainfill"], laggingPending: [], live: [], newestKey: "bars",
    items: [{ key: "chainfill", ageDays: 4, lagDays: 2, newest: Date.now() - 4 * 86400000 }] } }, over || {});
const rule = id => DG.RULES.find(r => r.id === id);
const hasCF = acts => acts.some(a => a.action === "data.chain-step" && a.args.step === "chainfill");
chk("★ WS3：chain.product-stale —— 17:30 不发 chainfill 动作且降 info；15:10 照旧发且 warn",
  !hasCF(rule("chain.product-stale").actions(obsAt(OUT))) && rule("chain.product-stale").levelOf(obsAt(OUT)) === "info" &&
  hasCF(rule("chain.product-stale").actions(obsAt(IN))) && rule("chain.product-stale").levelOf(obsAt(IN)) === "warn",
  "外=" + rule("chain.product-stale").levelOf(obsAt(OUT)) + " ｜ 内=" + rule("chain.product-stale").levelOf(obsAt(IN)));
chk("★ WS3：chain.product-stale 的 evidence 在窗口外**点名理由**（快照补抓窗口/第 23 轮），窗口内不追加这句",
  /快照补抓窗口今天已关/.test(rule("chain.product-stale").evidence(obsAt(OUT))) && /第 23 轮/.test(rule("chain.product-stale").evidence(obsAt(OUT))) &&
  !/快照补抓窗口今天已关/.test(rule("chain.product-stale").evidence(obsAt(IN))), "外有点名 / 内无");
chk("★ WS3：chain.step-lag —— 17:30 不发动作且降 info；15:10 照旧发且 warn（lagPending 口径不被改坏）",
  !hasCF(rule("chain.step-lag").actions(obsAt(OUT))) && rule("chain.step-lag").levelOf(obsAt(OUT)) === "info" &&
  hasCF(rule("chain.step-lag").actions(obsAt(IN))) && rule("chain.step-lag").levelOf(obsAt(IN)) === "warn",
  "外=" + rule("chain.step-lag").levelOf(obsAt(OUT)) + " ｜ 内=" + rule("chain.step-lag").levelOf(obsAt(IN)));
chk("★ WS3：chain.product-ancient —— 窗口外抑制动作但**等级仍是 blocker**（链真死了要人看，不许降档洗白）",
  (() => {
    const old = { products: { missing: [], stale: [], lagging: [], laggingPending: [], live: [], newestKey: "bars",
      items: [{ key: "chainfill", ageDays: 8, tradingAgeDays: 8, newest: Date.now() - 8 * 86400000 }] } };
    const r = rule("chain.product-ancient");
    return !hasCF(r.actions(obsAt(OUT, old))) && hasCF(r.actions(obsAt(IN, old))) && r.level === "blocker";
  })(), "外抑制 / 内照发 / level=blocker");
chk("★ WS3：chain.product-missing —— 窗口外抑制动作但等级仍是 blocker；窗口内照旧发",
  (() => {
    const miss = { products: { missing: ["chainfill"], stale: [], lagging: [], laggingPending: [], live: [], newestKey: "bars", items: [] } };
    const r = rule("chain.product-missing");
    return !hasCF(r.actions(obsAt(OUT, miss))) && hasCF(r.actions(obsAt(IN, miss))) && r.levelOf(obsAt(OUT, miss)) === "blocker";
  })(), "外抑制 / 内照发 / blocker 不变");
chk("★ WS3（负向・过度抑制守卫）：stale 里**混着别的步骤**时，窗口外仍 warn 且别的步骤照旧发动作（只抑 chainfill 一个）",
  (() => {
    const mix = obsAt(OUT, { products: { missing: [], stale: ["chainfill", "bars"], lagging: [], laggingPending: [], live: [], newestKey: "bars",
      items: [{ key: "chainfill", ageDays: 4, newest: Date.now() - 4 * 86400000 }, { key: "bars", ageDays: 4, newest: Date.now() - 4 * 86400000 }] } });
    const acts = rule("chain.product-stale").actions(mix);
    return rule("chain.product-stale").levelOf(mix) === "warn" && !hasCF(acts) && acts.some(a => a.args.step === "bars");
  })(), "warn 保留 ｜ bars 照发 ｜ chainfill 被抑");

/* ============================ 3. 静态接线守卫 ============================ */
sec("3. 静态：四条链规则的动作面都接了 CFW.blocked（防将来改规则时把抑制悄悄丢掉）");
const STRIP = require(P("test", "_frontend_source.js")).stripComments;
const rulesSrc = STRIP(fs.readFileSync(P("src", "core", "loop_diag_rules.js"), "utf8"));
const wired = s => /require\("\.\/loop_chainfill_window\.js"\)/.test(s) && (s.match(/CFW\.blocked\(obs/g) || []).length >= 4;
chk("★ WS3：规则表 require 了唯一实现且 ≥4 处动作/降档判据接了 CFW.blocked", wired(rulesSrc), "接线处=" + (rulesSrc.match(/CFW\.blocked\(obs/g) || []).length);
chk("★ WS3（负向）：把接线删掉的合成源码喂同一判据必须判失败（守卫不许空转）",
  !wired(rulesSrc.replace(/CFW\.blocked\(obs/g, "false && (")), "删接线后判红");

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
H.done();
