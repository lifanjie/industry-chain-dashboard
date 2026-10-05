#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */
/* =============================================================================
 * close_chain.js — **收盘链一键执行**（bank of 12 generators，按依赖顺序跑完）
 *
 * 为什么需要它：
 *   收盘链原来是 12 个 doXxx() 闭包**长在 server.js 里**，只有服务在运行、且到了收盘时段
 *   才会自动跑。要在服务器上手补一次（换机、重启、漏了一天、改了生成器想重算），
 *   只能凭记忆按顺序敲 8~12 条命令 —— 顺序错了不会报错，只会**静默产出错数据**
 *   （例：日线没先跑，选股就用昨天的 K 线；事件没先跑，减仓判据就缺一天）。
 *   本文件把**顺序、依赖、产物**写成一张表，CLI 与服务端都从这张表读。
 *
 * 用法：
 *   node close_chain.js                 # 跑完整条链
 *   node close_chain.js --list          # 只列步骤（不改任何文件）
 *   node close_chain.js --only=bars,index,cyq
 *   node close_chain.js --skip=alerts
 *   node close_chain.js --from=picks    # 从某一步开始（前面跳过）
 *   node close_chain.js --dry           # 打印将要执行的步骤，不执行
 *   node close_chain.js --help          # 与 --list 同 + 用法；⚠ 未知参数一律退出码 2，绝不静默忽略
 *                                       #   （2026-09-27 实测：一个 `--help` 曾把整条链真跑起来）
 *
 * ⚠ 内存：链里 `picks` 一步是峰值来源（实测约 2.5–2.9GB；带 `--expose-gc` 约 1.8GB）—— 读数口径与完整实测表
 *   见 `docs/工程化改造方案.md` §16；本文件启动时会自检堆上限并在不足时提示（堆上限只能启动前设）。 * ==========================================================================*/
"use strict";
const path = require("path");
const fs = require("fs");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
/* ★ 步骤模块的解析基准：**本文件所在目录**（src/server）—— 步骤表里的 `../fetch/x.js` 是相对 close_chain.js
 *   自己，不是相对数据目录；两者混用会让整条链静默失效（2026-09-25 实测踩到，见 runSteps 里的说明）。 */
const HERE = __dirname;
/* 步骤模块的解析：**唯一定义**（runSteps 与测试都调它 —— 两边各写一份就会出现"测试绿、生产断"）。
 * 导出它是为了让 test_dashboard 能**行为性地**断言"按这个规则拼出来的文件真的存在"。 */
function resolveStepModule(m) { return path.join(HERE, String(m).replace(/^\.\//, "")); }
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0 || args.some(a => a.indexOf(n + "=") === 0);
/* 两种写法都收：`--only=bars,cyq` 与 `--only bars,cyq`。
 * （只认空格写法会让 `--only=a,b` 静默失效 —— 实测踩到：参数没生效，整条链照跑。） */
const VAL = n => {
  const eq = args.filter(a => a.indexOf(n + "=") === 0)[0];
  if (eq) return eq.slice(n.length + 1);
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : null;
};

/* ---------------------------------------------------------------------------
 * 步骤表：**唯一顺序来源**
 *   key       步骤名（CLI --only/--skip/--from 用它）
 *   module    被调用的生成器
 *   run(mod, dir, o)  实际动作
 *   async     是否是 Promise（决定是否 await）
 *   retry     是否套服务端同款有限重试（只在真失败时重试，守卫命中不重试）
 *   products  这一步产出的文件（跑完核对 mtime，让"跑了但没落盘"看得见）；★ N267：`window: "close"` = 这一步的守卫要求**本地 ≥15:05**（自报「未到收盘时间」）⇒ **盘中的链触发不会让它动**，别把它读成「掉队」
 *   why       为什么排在这个位置 —— 顺序约束全部写在这里，不写在别处
 * ------------------------------------------------------------------------- */
const STEPS = [
  { key: "character", label: "股性（30/60/120 日）", module: "../fetch/character.js", async: false, retry: false,
    run: (m, dir, o) => m.refresh(path.join(dir, "history"), dir, o),
    products: ["character_data.js"],
    why: "只依赖日K，放在最前：后面 bars/picks 都用它的 s30/s60 做标签" },

  { key: "bars", label: "日线缓存（浏览器 61/21 + 服务端 640 长历史）", module: "../fetch/bars_fetch.js", async: true, retry: true,
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["daily_bars.js", "daily_bars_long.js"], window: "close",
    why: "链的地基：index/events/history/picks/backtest/cyq 全都要它，且必须是**当天**的" },

  { key: "index", label: "指数基准（index_bars.js）", module: "../fetch/index_fetch.js", async: true, retry: true,
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["index_bars.js"], window: "close",
    why: "★ 必须早于 picks：picks 的 vsIndex / theme 直接读它；末根与日线不同日时面板会**如实降级为不可用**" },

  { key: "events", label: "事件与催化（解禁/龙虎榜/大宗/调研/预告/两融/披露）", module: "../fetch/events_fetch.js", async: true, retry: true,
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["events_data.js"], window: "close",
    why: "早于 picks/leftside：夜间作战单的「规避提示」与左侧预告都读它" },

  { key: "history", label: "多日对比数据包（history_recent.js）", module: "./history_export.js", async: false, retry: false,
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["history_recent.js"], window: "close",
    why: "★ 必须晚于 bars：它用当天最新存档生成，否则对比榜停在手动导出的那天；" +
      "★ 必须早于 picks：选股的资金项要判「连续净流入」" },

  { key: "picks", label: "选股连榜（picks_log.json + picks_data.js）", module: "../core/picks_core.js", async: false, retry: false,
    run: (m, dir, o) => m.refresh(dir, Object.assign({}, o)),
    products: ["picks_data.js", "picks_log.json", "side_recent.json"], window: "close",
    why: "★ 链里最重的一步（峰值约 2.5–2.9GB，见文件头内存说明），且必须晚于 bars/index/history 三步" },

  { key: "leftside", label: "左侧清单（leftside_watch.json）", module: "../core/leftside_core.js", async: false, retry: false,
    /* 工程化 P8：leftside_core 不再 require picks_core（拆环）—— ctx/panelDays 由这里注入 */
    run: (m, dir, o) => {
      const PC = require("../core/picks_core.js");
      return m.refresh(dir, Object.assign({}, o, { buildCtx: PC.buildCtx, panelDays: PC.panelDays }));
    },
    products: ["leftside_watch.json"], window: "close",
    why: "★ 必须晚于 picks：pack.leftside 由 picks 的 exportData 写进 picks_data.js，这一步只刷 json" },

  { key: "backtest", label: "信号体检（backtest_data.js）", module: "../core/backtest_core.js", async: false, retry: false,
    run: (m, dir, o) => m.exportData(dir, Object.assign({}, o)),
    products: ["backtest_data.js"],
    why: "与 history 同批；只因它跑得慢而排在 picks 之后，无依赖关系" },

  { key: "sectors", label: "板块/两融/北向/温度计（sectors_data.js）", module: "../fetch/fetch_sectors.js", async: true, retry: true,
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["sectors_data.js", "north_long.js"], window: "close",
    why: "★ 必须早于 sentiment（后者读它冻当天截面）；限流时板块列表会**逐列表沿用上一份**而不是抹掉" },

  { key: "sentiment", label: "情绪/资金面逐日存档（sentiment/YYYYMMDD.json）", module: "../fetch/sentiment_archive.js", async: false, retry: false,
    run: (m, dir, o) => m.refresh(dir, Object.assign({}, o)),
    products: ["sentiment"], window: "close",
    why: "冻结「只有当前截面」的输入；自带一天一写守卫，重复跑是幂等的" },

  { key: "cyq", label: "筹码分布（cyq_data/trend/hist + 长历史）", module: "../fetch/cyq_fetch.js", async: true, retry: true,
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["cyq_data.js", "cyq_trend.js", "cyq_hist.js", "cyq_bars_long.js"], window: "close",
    why: "自带「≥15:05 且当天未生成」守卫：盘中那根 K 线换手率没走完，当日筹码增量会偏小" },

  { key: "futuresBars", label: "期货日线归档（futures_bars.js）", module: "../fetch/futures_bars_fetch.js", async: true, retry: true,
    run: (m, dir, o) => m.run({ days: o.futDays || 250 }),
    products: ["futures_bars.js"],
    why: "★ 只归档、**不进排序**（cross_core 的既有定位：期货层不参与选股）；给「期货异动」提供日线上下文。" +
      "服务端专用：不进壳缓存/STATIC_ALLOW。放 sectors 之后、alerts 之前 —— alerts 会用到期货上下文" },

  { key: "alerts", label: "服务端告警评估 + 推送", module: "./alerts_server.js", async: true, retry: false,
    run: (m, dir, o) => m.refresh(dir, Object.assign({}, o)),
    products: ["alerts_log.json"], live: true,   /* ★ N262：**运行期状态步骤** —— `alerts_log.json` 由**长驻服务**的 10 分钟 tick（`server.js` 的 `setInterval` → `alerts_server.refresh`）随时追加，实测它的 mtime 比最后一次链跑晚 **4.5 天**（盘中一条期货异动告警）。⇒ 它不是「链跑到这一步」的证据，**不许**当 `chain.step-lag` 的参照点 */
    why: "放最后：它读快照与持仓，前面任何一步失败都不该阻断推送" }
];
const KEYS = STEPS.map(s => s.key);
const ChainSkip = require("./chain_skip.js");   /* 服务侧按 CHAIN_SKIP 跳过步骤（如把 picks 挪给独立 timer）；详见其抬头 */
function selectKeys(o) {
  const only = (o.only || "").split(",").map(s => s.trim()).filter(Boolean);
  /* ★ N232：**显式给了 `--only` 但挑不出任何步骤**（`--only=` / `--only=  ` / `--only=,` / 末尾缺值）必须拒绝 —— 旧实现当"不过滤"⇒ 静默跑**整条链**（实测退出 0 并从 `[1/13] character` 跑起，链尾 `alerts` 会真推送）。只拦 `--only`：`--skip=`/`--from=` 空值只是"少做"。 */
  if (o.onlyGiven && !only.length) throw new Error("`--only` 给了但**挑不出任何步骤** —— 那**不是**「跑全部」的意思（跑全部就别给 `--only`）：要选步骤就写 key（可用：" + KEYS.join(",") + "）");
  const skip = (o.skip || "").split(",").map(s => s.trim()).filter(Boolean).concat(ChainSkip.envSkip(KEYS));
  let ks = KEYS.slice();
  if (only.length) {
    const bad = only.filter(k => KEYS.indexOf(k) < 0);
    if (bad.length) throw new Error("未知步骤：" + bad.join(",") + "（可用：" + KEYS.join(",") + "）");
    ks = KEYS.filter(k => only.indexOf(k) >= 0);          // 仍按表内顺序，不按参数顺序
  }
  if (skip.length) {
    const bad = skip.filter(k => KEYS.indexOf(k) < 0);
    if (bad.length) throw new Error("未知步骤：" + bad.join(","));
    ks = ks.filter(k => skip.indexOf(k) < 0);
  }
  if (o.from) {
    if (KEYS.indexOf(o.from) < 0) throw new Error("--from 未知步骤：" + o.from);
    ks = ks.filter(k => KEYS.indexOf(k) >= indexOfFrom(ks, o.from));
  }
  return ks;
}
function indexOfFrom(ks, from) { const i = KEYS.indexOf(from); return i; }

function mtimeOf(dir, p) {
  try { return fs.statSync(path.join(dir, p)).mtime; } catch (e) { return null; }
}
function fmtTime(d) { return d ? d.toISOString().slice(0, 19).replace("T", " ") : "—"; }

/* 有限重试：只在**真失败**时重试，守卫命中（skipped）不重试 —— 与服务端 retryGen 同一条规矩 */
function withRetry(label, fn, attempts, delayMs, log) {
  const max = attempts || 3, wait = delayMs || 30000;
  let n = 0;
  const go = () => Promise.resolve(fn()).then(r => {
    const failed = !r || (r.error && !r.saved && !r.skipped);
    if (!failed) return r;
    if (++n < max) {
      log("[retry] " + label + " 失败，第 " + n + "/" + max + " 次重试，等 " + Math.round(wait / 1000) + "s（" + (r.error || "未知") + "）");
      return new Promise(res => setTimeout(res, wait)).then(go);
    }
    return r;
  });
  return go();
}

/* 串行锁：收盘链的两次触发（快照后 / 启动补算）会重叠 —— 每 5 分钟一次快照，
 * 而整条链要跑几分钟。原来的写法是 12 个闭包各自 fire-and-forget，靠每步自己的 busy 标记，
 * 于是**异步步骤之间会互相赛跑**（doPicks 是同步的，会和还没跑完的 doBars/doIndex 抢跑）。
 * 现在由这里统一串行 + 上锁：上一轮没跑完就跳过本次触发（并说明原因），不再并发。 */
let RUNNING = false;

async function run(dir, opts) {
  const o = opts || {};
  const d = path.resolve(dir || DIR);
  const log = o.log || console.log;
  const label = o.label ? "[" + o.label + "] " : "";
  if (RUNNING && !o.force) {
    log(label + "[chain] 上一轮收盘链仍在运行 → 跳过本次触发（避免异步步骤互相赛跑）");
    return { ok: true, locked: true, reason: "上一轮仍在运行", results: [],
      counts: { ok: 0, skipped: 0, error: 0 }, ms: 0 };
  }
  RUNNING = true;
  try { return await runSteps(d, o, log, label); }
  finally { RUNNING = false; }
}

async function runSteps(d, o, log, label) {
  const ks = selectKeys(o);
  const steps = STEPS.filter(s => ks.indexOf(s.key) >= 0);
  const results = [];

  const t0 = Date.now();
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    const before = {};
    (st.products || []).forEach(p => { before[p] = mtimeOf(d, p); });
    let mod = null;
    /* ★ 2026-09-25 修一个**致命 bug**：这里原来写的是 `require(path.join(d, st.module…))`，
     *   把**步骤模块路径**接到了**数据目录**上 ⇒ 13 个步骤全部解析到 `D:\dsh\fetch\…`、`D:\dsh\core\…` 这种**不存在的路径**，
     *   每一步都 "模块未找到" ⇒ **整条收盘链在运行时根本跑不起来**（P4 把 DIR 语义改成数据目录、P5 把模块搬进 src/ 之后引入）。
     *   更糟的是**测试看不出来**：test_dashboard 是按 `src/server` 拼的（全 OK），于是"测试绿、生产断"。
     *   步骤表里的相对路径的语义是**相对 close_chain.js 自己**（见文件头 45 行的说明）⇒ 用 __dirname。
     *   数据目录 `d` 仍然只用于产物 mtime 与传给 runner 的参数。 */
    try { mod = require(resolveStepModule(st.module)); }
    catch (e) { results.push({ key: st.key, status: "error", error: "模块未找到：" + e.message }); log(label + "[skip] " + st.label + " —— 模块未找到：" + e.message); continue; }
    if (!mod || typeof st.run !== "function") { results.push({ key: st.key, status: "error", error: "无 runner" }); continue; }

    const t = Date.now();
    let r = null, err = null;
    /* ★ 2026-10-06：`forceSteps` = **只**把 force 传给步骤（按掉它们自己的"当天已生成"守卫），
     *   与 `o.force` **不同**：后者在 run() 里还按掉串行锁（见上面 RUNNING 那段）。盘后晚补要的正是前者。 */
    const so = o.forceSteps ? Object.assign({}, o, { force: true }) : o;
    try {
      r = st.retry ? await withRetry("[" + st.key + "]", () => st.run(mod, d, so), 3, o.retryWaitMs || 30000, log)
        : await Promise.resolve(st.run(mod, d, so));
    } catch (e) { err = e; }
    const ms = Date.now() - t;

    let status = "ok", detail = "";
    if (err) { status = "error"; detail = err.message; }
    else if (r && r.error) { status = "error"; detail = r.error; }
    else if (r && r.skipped) { status = "skipped"; detail = r.reason || "守卫命中"; }
    else if (r && r.saved === false && r.reason) { status = "skipped"; detail = r.reason; }
    else if (r && r.reason) detail = r.reason;   /* ★ N353：步骤**自报"为什么什么都没动"**（不改状态）—— 否则 `alerts OK 0.0s` 与"侧别通道被跳过、一条都没推"在记录里长得一模一样 */

    /* 产物核对：跑了但没落盘 = 静默失败，必须报出来 */
    const changed = [];
    (st.products || []).forEach(p => {
      const now = mtimeOf(d, p);
      if (now && (!before[p] || now.getTime() !== before[p].getTime())) changed.push(p);
    });
    results.push({ key: st.key, label: st.label, status: status, ms: ms, detail: detail, changed: changed });
    log(label + "[" + (i + 1) + "/" + steps.length + "] " + st.key.padEnd(10) + " " + status.toUpperCase().padEnd(8) +
      (ms / 1000).toFixed(1).padStart(6) + "s" + (detail ? "  " + detail : "") +
      (changed.length ? "  → " + changed.join(", ") : ""));
  }

  const okN = results.filter(r => r.status === "ok").length, skN = results.filter(r => r.status === "skipped").length, erN = results.filter(r => r.status === "error").length;
  log(label + "收盘链完成：成功 " + okN + " / 跳过 " + skN + " / 失败 " + erN + "，共 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
  if (skN) log(label + "  跳过的步骤多因**守卫命中**（未到收盘 / 当天已生成）——这是正常幂等行为，不是错误。");
  if (erN) log(label + "  ⚠ 失败步骤：" + results.filter(r => r.status === "error").map(r => r.key + "(" + r.detail + ")").join("；"));
  try { require("../core/chain_run_log.js").write(d, { at: new Date().toISOString(), label: label, counts: { ok: okN, skipped: skN, error: erN }, ms: Date.now() - t0, results: results }); } catch (e) { log(label + "  ⚠ 链跑的记录**没写成**：" + e.message + "（不影响本次链的结果）"); }   /* ★ N269：把这一次的结果**落盘**（原子写）—— 服务每 5 分钟跑一次链，而环路是**另一个进程**：不落盘，链的三条规则就只能写「是 SKIP 还是跑了没落盘，循环看不到」；⚠ 记账失败**不许**影响链本身 */
  return { ok: erN === 0, results: results, dir: d,
    counts: { ok: okN, skipped: skN, error: erN }, ms: Date.now() - t0 };
}

/* ---------- CLI ---------- */
if (require.main === module) {
  const v8 = require("v8"), heapMB = Math.round(v8.getHeapStatistics().heap_size_limit / 1048576);
  /* ★ 参数白名单（2026-09-27）：**未知参数一律退出码 2**，绝不静默忽略（与 `scripts/loop.js` 的
   *   `rejectUnknown()` 同一纪律）。事故来历：`--help` 当时没实现、被忽略 ⇒ **整条收盘链真跑起来**，
   *   重抓了 929 只日线才被超时杀掉；别的笔误（`--only=sector`）同样会变成"照跑全链"。 */
  const KNOWN = ["--list", "--help", "-h", "--dry", "--only", "--skip", "--from", "--force", "--refetch"];
  const bad = args.filter(a => a[0] === "-" && KNOWN.indexOf(a.split("=")[0]) < 0);
  if (bad.length) {
    console.log("✗ 不认识的参数：" + bad.join("、") + "\n  用法：node close_chain.js [--list|--help|--dry|--only=a,b|--skip=a|--from=x|--refetch]" + "\n  ⚠ 拼错的参数**不会**被静默忽略（静默忽略 = 照跑整条链）");
    process.exit(2);
  }
  if (HAS("--list") || HAS("--help") || HAS("-h")) {
    console.log("收盘链步骤（顺序即依赖顺序）：");
    STEPS.forEach((s, i) => console.log("  " + String(i + 1).padStart(2) + ". " + s.key.padEnd(10) +
      s.label + "\n      产物：" + (s.products || []).join(", ") + "\n      顺序约束：" + (s.why || "—")));
    process.exit(0);
  }
  /* ★ `--refetch` = 按掉步骤自己的**当日幂等守卫**（`--force` 是旧名/别名；只对这次选的步骤生效）。 */
  const o = { only: VAL("--only"), onlyGiven: HAS("--only"), skip: VAL("--skip"), from: VAL("--from"), force: HAS("--force") || HAS("--refetch") };
  if (HAS("--dry")) {
    console.log("将按此顺序执行（--dry，不跑）：");   /* ★ N232：`--dry` 也要干净地退 2（别以未捕获异常退 1） */
    (() => { try { return selectKeys(o); } catch (e) { console.error("收盘链异常：" + e.message); process.exit(2); } })().forEach((k, i) => console.log("  " + (i + 1) + ". " + k));
    process.exit(0);
  }
  if (heapMB < 3072) {
    console.log("⚠ 当前堆上限 " + heapMB + "MB < 3072MB：链里的 picks 一步实测峰值约 2.5–2.9GB，再小的堆下会 OOM 并**杀掉整个进程**。建议：node --expose-gc --max-old-space-size=4096 close_chain.js");
  } else if (typeof global.gc !== "function") {
    console.log("提示：带 `--expose-gc` 可让 picks 在安全点主动回收（实测峰值约 2.5–2.9GB → 约 1.8GB）。");
  }
  run(DIR, o).then(r => process.exit(r.ok ? 0 : 1)).catch(e => { console.error("收盘链异常：" + e.message); process.exit(2); });
}

module.exports = { STEPS, KEYS, selectKeys, run, resolveStepModule, HERE };
