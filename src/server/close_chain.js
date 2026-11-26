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
/* ★ 2026-11-27：作为**主程序**运行时加载仓库根 `.env`（定时链/手动补跑都走这条；被 boot_timers require 时不重复加载）。
 *   缺它的实测后果：`run_picks.cmd` / 生产 `dsh-picks.service` 拉起的链进程里没有 FTSHARE/ASHARE 凭据 ⇒ 板块与资金流降级。 */
if (require.main === module) { try { require("../shared/env_file.js").load(path.join(__dirname, "../../.env")); } catch (e) {} }

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
/* ★ 步骤模块的解析基准：**本文件所在目录**（src/server）—— 步骤表里的 `../fetch/x.js` 是相对 close_chain.js
 *   自己，不是相对数据目录；两者混用会让整条链静默失效（2026-09-25 实测踩到，见 runSteps 里的说明）。 */
const HERE = __dirname;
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

/* 步骤表（顺序/依赖/产物/窗口）已搬到 `./chain_steps.js`（本文件贴死长度棘轮，只许拆分不许加长；
 * 本轮给链加了 `chainfill` / `night` 两步 ⇒ 按同一条纪律把表原样搬出去，语义一字未改）。 */
const { STEPS, KEYS, resolveStepModule } = require("./chain_steps.js");
const PAR = require("./chain_parallel.js");   /* ★ 2026-11-14：只并发标了同一个 `par` 的连续步（默认上限 2，内存 <1GB 降串行） */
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
  const t0 = Date.now();
  /* ★ 2026-11-14：单步执行抽成 runOne()，由 chain_parallel 决定"串行还是并发"。
   *   没标 `par` 的步骤仍一个接一个跑；标了的（events/sectors/cyq）才并发。 */
  async function runOne(st, i) {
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
    catch (e) { log(label + "[skip] " + st.label + " —— 模块未找到：" + e.message); return { key: st.key, label: st.label, status: "error", ms: 0, detail: "模块未找到：" + e.message, changed: [] }; }
    if (!mod || typeof st.run !== "function") return { key: st.key, label: st.label, status: "error", ms: 0, detail: "无 runner", changed: [] };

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
    const rec = { key: st.key, label: st.label, status: status, ms: ms, detail: detail, changed: changed };
    log(label + "[" + (i + 1) + "/" + steps.length + "] " + st.key.padEnd(10) + " " + status.toUpperCase().padEnd(8) +
      (ms / 1000).toFixed(1).padStart(6) + "s" + (detail ? "  " + detail : "") +
      (changed.length ? "  → " + changed.join(", ") : ""));
    return rec;
  }
  const results = await PAR.run(steps, runOne, { maxParallel: o.maxParallel, log: log, label: label });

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
