/* =============================================================================
 * _loop_fixtures.js — Loop Engineering 两套用例的**共享夹具**（唯一实现）
 *
 * 为什么有它：Loop 的守卫原先长在一个 **871 行的 test_loop.js** 里 —— 越过 lint 对新文件定的
 * 800 行硬上限，靠"长度棘轮留痕放宽"撑着。2026-09-27 的独立复核者指出：**拆成两个 <800 的文件
 * 根本不需要长度豁免**，而当时写下的"不拆的理由"是**非因**。于是按关注点拆开：
 *   · `test_loop.js`        —— 观测 / 诊断规则表 / 计划 / 动作白名单（§1–§8）
 *   · `test_loop_safety.js` —— git 事务 / 验证阶梯 / 整轮编排 / CLI（§9–§12）
 * 共享的注入件与断言脚手架放这里，**两套不许各抄一份**（本仓最忌讳"同一规则两份实现"）。
 * 先例：`test/_frontend_source.js` 也是这种"测试共享件"。
 * ==========================================================================*/
"use strict";
const path = require("path");

/* ---------------- 断言脚手架（两套各拿一个独立计数器） ---------------- */
function makeHarness(title) {
  const st = { pass: 0, fail: 0 };
  const chk = (label, cond, extra) => {
    if (cond) st.pass++; else st.fail++;
    console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? "  ｜ " + extra : ""));
  };
  const sec = t => console.log("\n" + t);
  const begin = () => console.log("=== " + title + "（离线注入）===");
  const done = () => {
    console.log("\n" + (st.fail ? "✗ 失败 " + st.fail + " 项" : "✓ 全部通过（" + st.pass + " 项）"));
    process.exit(st.fail ? 1 : 0);
  };
  return { chk: chk, sec: sec, begin: begin, done: done, state: st };
}

/* ---------------- 注入件①：内存文件系统（夹具） ---------------- */
function memFs(entries) {
  const files = {}, mtimes = {};
  (entries || []).forEach(e => { files[e.p] = e.content == null ? "" : String(e.content); mtimes[e.p] = e.mtime == null ? 1000000 : e.mtime; });
  return {
    _files: files, _mtimes: mtimes,
    readdirSync: d => Object.keys(files).filter(f => path.dirname(f) === d).map(f => path.basename(f)),
    readFileSync: p => { if (files[p] == null) { const e = new Error("ENOENT " + p); e.code = "ENOENT"; throw e; } return files[p]; },
    writeFileSync: (p, s) => { files[p] = String(s); mtimes[p] = 2000000; },
    mkdirSync: () => { }, renameSync: (a, b) => { files[b] = files[a]; delete files[a]; },
    statSync: p => { if (files[p] == null) { const e = new Error("ENOENT " + p); e.code = "ENOENT"; throw e; } return { mtimeMs: mtimes[p], size: files[p].length }; },
    existsSync: p => files[p] != null
  };
}
/* ---------------- 注入件②：内存执行器（记录 argv，绝不真跑） ---------------- */
function memRun(rules) {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd: cmd, args: args || [], opts: opts || {} });
    const key = cmd + " " + (args || []).join(" ");
    for (const r of (rules || [])) if (key.indexOf(r.has) >= 0) return Object.assign({ code: 0, out: "" }, r.res);
    return { code: 0, out: "" };
  };
  run.calls = calls;
  return run;
}
const DAY = 86400000;
const NOW = Date.parse("2026-09-27T10:00:00+08:00");
const DIR = path.join("V", "data");
const HF = (d) => path.join(DIR, "history", d + ".json");
function snap(miss, carried, rows) {
  const st = {};
  for (let i = 0; i < rows; i++) {
    st["60000" + i] = { name: "x" + i, mainFlow: i < miss ? null : 1.5, mainFlowSrc: "eastmoney", mainFlowCarriedFrom: i < carried ? "20260901" : null };
  }
  return JSON.stringify({ ts: "2026-09-27T08:00:00Z", stocks: st, flowSources: { eastmoney: rows - miss - carried, sina: 0, none: miss + carried } });
}
const STEPS = [
  { key: "bars", label: "日线", products: ["daily_bars.js", "daily_bars_long.js"] },
  { key: "index", label: "指数", products: ["index_bars.js"] },
  { key: "sectors", label: "板块", products: ["sectors_data.js"] }
];
const PROD = [
  { p: path.join(DIR, "daily_bars.js"), content: "x", mtime: NOW - 3600000 },
  { p: path.join(DIR, "daily_bars_long.js"), content: "x", mtime: NOW - 3600000 },
  { p: path.join(DIR, "index_bars.js"), content: "x", mtime: NOW - 3600000 },
  { p: path.join(DIR, "sectors_data.js"), content: "x", mtime: NOW - 3600000 }
];

/* ---------------- 注入件③：一条"健康"的 obs（逐条规则改它来触发） ---------------- */
function dayObs(over) {
  const obs = Object.assign({
    at: "2026-09-27T02:00:00Z", dir: DIR, now: NOW, recentDays: 7,
    history: { dates: 2, first: "20260924", last: "20260925", scanned: 2 },
    flow: {
      dates: ["20260924", "20260925"], first: "20260924", last: "20260925", scanned: 2, maxRows: 4,
      days: [], gaps: [], errors: [],
      latest: { date: "20260925", rows: 4, missing: 0, carried: 0, src: {}, flowSources: { eastmoney: 4 } }
    },
    products: {
      newest: NOW - 3600000, newestKey: "bars",
      items: [
        { key: "bars", label: "日线", products: [], missing: [], newest: NOW - 3600000, ageDays: 0, lagDays: 0 },
        { key: "sectors", label: "板块", products: [], missing: [], newest: NOW - 3600000, ageDays: 0, lagDays: 0 }
      ],
      missing: [], stale: [], lagging: []
    },
    live: { marketLatest: { mtime: NOW, ageSec: 5, size: 10 }, snapshotFail: { count: 0 } },
    health: null,
    thresholds: { staleWarnDays: 3, staleErrDays: 7, lagWarnDays: 1.5 }
  }, over || {});
  /* ⚠ 规则读的是 `flowLatest` 而不是 `flow.latest` —— 夹具必须跟着派生，
   *   否则"改了 latest 却没触发规则"会被误诊成规则坏了（这里踩过一次）。 */
  obs.flowLatest = obs.flow.latest;
  return obs;
}
const CTX_OK = { gates: { ok: true, violations: [] }, git: { ok: true, dirty: false, head: "abc", branch: "main" }, ledger: { rounds: [] } };

/* ★ N109：`lad` 是**两套共用**的注入件（`test_loop_report.js` 的 N24 与 `test_loop_ledger_view.js` 的 N57 都在用）
 *  ⇒ 按本文件的规矩放这里，**不许各抄一份**。它只是把 `V.ladder` 的默认上下文补齐，不新增任何判定。 */
const lad = (over) => require("../src/core/loop_verify.js").ladder(Object.assign({ need: "data", executed: [], diagBefore: { issues: [] }, diagAfter: { issues: [] }, obsBefore: null, obsAfter: null }, over || {}));

/* ★ 2026-10-08（二改）：**产物过期夹具的锚点**（N262 + `test_loop_cal_fresh` N0 共用）。
 *   第一版是 `max(lastClose + 5min, Date.now() − 2h)` ⇒ 18:00 之后跑时锚点落进**未来**
 *   （注入 10:00 的套件里 `lagDays` 算成 0、`chain.step-lag` 一条都不出 ⇒ 套件整场崩）。
 *   现在与"注入钟点"解耦、和**交易日**对齐：`FIX_NOW` = 今天 08:00 · `FIX_FRESH` = 昨天 08:00 · `FIX_OLD` = 最后一个已收盘交易日 − 3 天。
 *   ★ 2026-11-09 修边界：旧写法 `FIX_OLD = FIX_NOW − 3 天` 在 00:00–08:00 会落到「上周五 00:00」，
 *     而 `freshness()` 从产物**当天之后**才开始数交易日 ⇒ 周五当天 15:05 的收盘不算，周末跑 N262 会假红。
 *     锚到 `lastClose` 之后（−3 天）保证中间至少跨过一个已收盘交易日。 */
const CALF = require("../src/core/loop_cal_fresh.js"), LAST_CLOSE = CALF.lastClose(Date.now());
const _today8 = (() => { const d = new Date(); d.setHours(8, 0, 0, 0); return d.getTime(); })();
const FIX_NOW = Math.min(_today8, Date.now() - 3600000);
const FIX_FRESH = FIX_NOW - 86400000, FIX_OLD = (LAST_CLOSE == null ? FIX_NOW : LAST_CLOSE) - 3 * 86400000;
/* ★（三改）**定点帧**：N267 要「今天还没收盘、但这一步已算落后」；`freshness()` 问"跨度里有没有已收盘交易日"
 *   ⇒ 节后首个交易日的 10:00 连一个都没有（用今天锚的产物永远算新鲜）⇒ 必须把钟点钉在普通交易日。
 *   产物贴前一交易日（−4 天，不是 −3：日循环从"起点 noon"起步、−3 天在 10:00 一步就跨过 `now`）。 */
const dayFrame = (ymd, hour) => {
  const nowOn = Math.min(Date.parse(ymd + "T" + String(hour).padStart(2, "0") + ":00:00+08:00"), Date.now());
  return { nowOn: nowOn, oldOn: nowOn - 4 * 86400000, freshOn: nowOn - 2 * 3600000 };
};
module.exports = { makeHarness, memFs, memRun, DAY, NOW, DIR, HF, snap, STEPS, PROD, dayObs, CTX_OK, lad, LAST_CLOSE, FIX_NOW, FIX_OLD, FIX_FRESH, dayFrame };
