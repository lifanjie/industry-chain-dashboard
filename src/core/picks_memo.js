/* =============================================================================
 * picks_memo.js — **结果级 memo + 内存探针**（P2 第 16 步从 picks_core.js 拆出，117 行）
 *
 * 内容（原样搬运，逐字节未改）：`MEMO`（缓存本体与计数）· `MEMO_SEP` · `memoCfgDigest` ·
 *   `memoCtxSig`（**只认 buildCtx 产出的 ctx**）· `memoWrap`（包装器）·
 *   `memoStats` / `memoClear` / `memoConfig`（自检与开关）· `_MT` / `_mt`（`PICKS_MEMTRACE=1` 内存探针）。
 *
 * 为什么合成一族：`memoWrap` 的键就是「数据指纹 + ctx 签名 + CFG 摘要 + 规范化 opts」，
 *   而 `_mt` 量的正是**同一个 MEMO 与同一份面板缓存**（它报「memo N 条≈M MB」）——
 *   拆开就要把 MEMO 私有状态导出给另一处读，正是「两份状态、改一边另一边不生效」的起点。
 * ⚠ 宿主 `picks_core.js` **仍然**在 memo 接线处做 `panelReport = memoWrap("panelReport", panelReport)`：
 *   键名与「重新赋值函数声明」的语义一个都没变（`memoWrap`、`_mt` 都按同名别名转发）。
 * `--group=…` 量出「② = 0」；③ 的 CFG 注入、FR 自取（`fresh_require.js`）。
 * ==========================================================================*/
"use strict";
const FR = require("../shared/fresh_require.js");   /* memoCtxSig 的数据指纹（sha1：size+mtime+ctime+头尾 64B） */

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。
 * ⚠ `CFG` 是**对象本身**：`memoCfgDigest()` 每次调用都重新 JSON.stringify 它 ——
 *   测试里翻开关（variant / capByFamily / profile）必须让旧结果失效，所以不能缓存摘要。 */
let CFG = null;
const REQUIRED = ["CFG"];
const depValue = { CFG: () => CFG };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_memo.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init）");
  return module.exports;
}
/* ══════════════════════════════════════════════════════════════════════════
 * 结果级 memo（**不是**面板级缓存）—— 先实测再决定，依据见 `AI改码效率核查.md`
 *
 * 为什么需要：AI 与测试会在**同一个进程**里反复调这几个重函数（全套 test_picks 实测 1186s）。
 *   探针实测（round 2）：`factorIC` 5 次调用只有 3 个不同签名、`panelReport` 12 次只有 8 个
 *   → 理论上可省 **~212s / 1186s（18%）**。
 *
 * 为什么缓存"整次调用结果"而不是"面板本身"（这是本轮实测否掉的那条路）：
 *   一份 panelDays 结果**常驻 234–273MB**（源码里写的 80MB 已过时三倍，实测见报告 §2.4）；
 *   shortPlan 一次要 5 份、buildPack 十来份 ⇒ 缓存面板要 GB 级，正是 panelDays 注释里记过的 OOM 路径。
 *   而**结果**很小：shortPlan 3.7KB / factorIC 38KB / panelReport(raw+halves) 184KB，
 *   structuredClone 实测 0.1–1.6ms —— 用 1ms 换 6–85s，划算得没有争议。
 *
 * 安全三件套（缺一条都不该上）：
 *   ① **键 = 数据指纹 + ctx 签名 + CFG 摘要 + 规范化 opts**
 *      数据指纹来自 `fresh_require.fingerprintDigest()`（sha1）：收盘链重写数据文件 ⇒ 指纹变 ⇒ 旧结果失效；
 *      CFG 摘要让测试里翻开关（variant / capByFamily / profile）不会拿到旧结果。
 *   ② **只认 buildCtx 产出的 ctx**（挂不可枚举标记 `__fileBacked`）：
 *      测试里的合成 ctx（`mkCtx` 或 `Object.assign({}, ctx, …)` 的副本）一律不参与 ——
 *      否则两个不同的合成 ctx 可能撞同一个键，那是**静默错数**，本项目最忌讳的一类。
 *   ③ **存/取都 structuredClone**：调用方拿到的是独立副本。这不是洁癖：
 *      `buildPack` 会 `delete A.raw` 就地改 panelReport 的返回值，不隔离就会被污染。
 *
 * 纪律：带 `error` 的结果不入缓存（失败可能是一次性的，例如数据还没就绪）；
 *      深拷失败（含函数/类实例）则**放弃缓存这一次**（fail-open），绝不返回可疑副本。
 * 开关：`PICKS_MEMO=0` 关；`PICKS_MEMO_CAP=N` 调容量（默认 24 条 —— 按条数，因为结果都小）。
 * 自检：`memoStats()` / `memoClear()` / `memoConfig()` —— 与 `freshCacheStats()` 同一套纪律
 *      （性能不能靠"感觉快了"，得能报出命中/未命中）。
 * ══════════════════════════════════════════════════════════════════════════ */
const MEMO = {
  enabled: process.env.PICKS_MEMO !== "0",
  cap: (function () { const n = parseInt(process.env.PICKS_MEMO_CAP || "24", 10); return (n > 0 && isFinite(n)) ? n : 24; })(),
  map: new Map(), hits: 0, misses: 0, evictions: 0, skipped: 0, errors: 0
};
const MEMO_SEP = "\u0001";
function memoCfgDigest() { try { return JSON.stringify(CFG); } catch (e) { return null; } }
function memoCtxSig(ctx) {
  if (!ctx || typeof ctx !== "object" || ctx.__fileBacked !== true) return null;
  return [FR.fingerprintDigest(), ctx.n, ctx.stocks ? ctx.stocks.length : 0,
    (ctx.meta && (ctx.meta.calendarLast || ctx.meta.last)) || "", ctx.barsSource || "",
    ctx.barsLong ? 1 : 0, ctx.cyqOk ? 1 : 0].join("|");
}
/* 包一层：键算不出来（合成 ctx / opts 不可序列化）就**原样直调**，绝不猜。
 * ⚠ `shortPlan(ctx, o, A)` 的第 3 个参数**故意不进键**：A 只是"复用提示"
 *   （`const base = A || panelReport(ctx, …同样 opts…)`），实测 `shortPlan(ctx,{})` 与
 *   `shortPlan(ctx,{},A)` 的 JSON **逐字节相同**；进键反而会让 buildPack 与测试那两次调用无法互相命中。 */
function memoWrap(name, fn) {
  function wrapped() {
    if (!MEMO.enabled) return fn.apply(this, arguments);
    const sig = memoCtxSig(arguments[0]);
    if (sig === null) return fn.apply(this, arguments);
    const cfg = memoCfgDigest();
    if (cfg === null) return fn.apply(this, arguments);
    let optsKey = null;
    try { optsKey = JSON.stringify(arguments.length > 1 ? arguments[1] : null); } catch (e) { }
    if (optsKey === null) return fn.apply(this, arguments);
    const key = name + MEMO_SEP + sig + MEMO_SEP + cfg + MEMO_SEP + optsKey;
    const hit = MEMO.map.get(key);
    if (hit !== undefined) {
      MEMO.hits++;
      MEMO.map.delete(key); MEMO.map.set(key, hit);            /* LRU：命中后挪到队尾 */
      try { return structuredClone(hit); } catch (e) { MEMO.skipped++; return fn.apply(this, arguments); }
    }
    MEMO.misses++;
    const out = fn.apply(this, arguments);
    if (out && typeof out === "object" && !out.error) {
      let copy = null;
      try { copy = structuredClone(out); } catch (e) { copy = null; }
      if (copy !== null) {
        MEMO.map.set(key, copy);                              /* 存副本、返回原件：两边互不影响 */
        while (MEMO.map.size > MEMO.cap) { MEMO.map.delete(MEMO.map.keys().next().value); MEMO.evictions++; }
      } else MEMO.skipped++;
    } else if (out && out.error) MEMO.errors++;
    return out;
  }
  wrapped.__memoName = name;
  return wrapped;
}
function memoStats() {
  return { enabled: MEMO.enabled, cap: MEMO.cap, size: MEMO.map.size, hits: MEMO.hits, misses: MEMO.misses,
    evictions: MEMO.evictions, skipped: MEMO.skipped, errors: MEMO.errors, dataDigest: FR.fingerprintDigest(),
    keys: Array.from(MEMO.map.keys()).map(k => k.split(MEMO_SEP)[0]) };
}
function memoClear() {
  MEMO.map.clear(); MEMO.hits = 0; MEMO.misses = 0; MEMO.evictions = 0; MEMO.skipped = 0; MEMO.errors = 0;
}
function memoConfig(patch) {
  const p = patch || {};
  if (p.enabled !== undefined) MEMO.enabled = p.enabled === true;
  if (p.cap !== undefined && p.cap > 0) {
    MEMO.cap = p.cap;
    while (MEMO.map.size > MEMO.cap) { MEMO.map.delete(MEMO.map.keys().next().value); MEMO.evictions++; }
  }
  return memoStats();
}
/* 临时内存探针（PICKS_MEMTRACE=1）：定位峰值在哪个阶段、当时缓存里几份面板。 */
const _MT = process.env.PICKS_MEMTRACE === "1";
let _mtT0 = Date.now();
function _mt(tag, ctx) {
  if (!_MT) return;
  const v8 = require("v8");
  let panels = 0, pMB = 0;
  if (ctx && ctx._panelCache) {
    const pc = ctx._panelCache;
    const ks = pc instanceof Map ? Array.from(pc.keys()) : Object.keys(pc);
    panels = ks.length;
    ks.forEach(k => { try { pMB += v8.serialize(pc.get ? pc.get(k) : pc[k]).length; } catch (e) { } });
  }
  let memoN = 0, memoMB = 0;
  try { MEMO.map.forEach(v => { memoN++; memoMB += v8.serialize(v).length; }); } catch (e) { }
  const mu = process.memoryUsage();
  const segN = ctx && ctx.segCache ? Object.keys(ctx.segCache).length : 0;
  console.log("[mt] " + String(Math.round(mu.heapUsed / 1048576)).padStart(5) + "MB(rss " +
    String(Math.round(mu.rss / 1048576)).padStart(5) + ")  " +
    String(Date.now() - _mtT0).padStart(6) + "ms  面板 " + panels + " 份≈" + Math.round(pMB / 1048576) +
    "MB  memo " + memoN + " 条≈" + Math.round(memoMB / 1048576) + "MB  segCache " + segN + " 天  " + tag);
}

module.exports = { init, MEMO, MEMO_SEP, memoCfgDigest, memoCtxSig, memoWrap, memoStats, memoClear, memoConfig, _MT, _mt };
