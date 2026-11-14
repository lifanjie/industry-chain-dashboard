/* =============================================================================
 * ashare_pe.js — 付费源**补市盈率（TTM）**的日频离线任务
 *
 * 为什么要它（2026-10-08 实测）：付费行情 `/v1/quote` 只有 9 个字段、**没有 PE**，
 *   而生产快照的 `pe` 原本是**975/975 全有**（走腾讯行情串 `f[39]`）。
 *   一旦付费成为快照主源，那 975 行的 PE 就会**整列变空** —— 那不是"少一列"，是**静默回归**。
 *
 * ★ 为什么只能取 `pe_ttm`（**本文件存在的主要理由，别改成另外两个**）：
 *   可补的 `/v1/snapshot` 同时给三个 PE。拿本机生产 `pe`（腾讯 `f[39]`）与它们逐只对拍，
 *   **13/13 全部等于 `pe_ttm`**（`pe_dynamic`/`pe_static` 一列都不等）：
 *     · `pe_dynamic` 实测最大相对偏差 **2409%**，且在 601212 上把 **−90.06 变成 +257.13**（**符号颠倒**）；
 *     · `pe_static` 在 688449 上是 170.04 而 `pe_ttm` 39.92（4 倍）。
 *   ⇒ 取错字段 = 把整列**静默换成另一个指标**。判据与反例同时留在 `src/server/snapshot_paid.js` 抬头。
 *
 * 为什么是**日频离线**而不是塞进 5 分钟快照：
 *   **单只** `/v1/snapshot` **不接受批量**（实测传逗号多只只回 1 条），逐只 0.6–1.5s ⇒
 *   2220 池要 **2220 次调用 / ≈43 分钟**（旧读数：975 池 20–40 分钟）。放进 5 分钟快照会把快照回路拖垮，也白烧额度。
 * ★ 2026-11-14（pro）：改走 **`/v1/snapshot-batch`**（≤200 只/次）⇒ **12 次调用 / 秒级**；⚠ **额度不变**（按"只数"扣），省的是调用数与墙钟。
 *   PE 本身是低频指标（一天变一次足够）⇒ 一天跑一次、缓存起来给快照读，是唯一合理的位置。
 *
 * 纪律：
 *   · **没配 Key 就不跑**（`ASHAREAPI_KEY`/`ASHARE_API_KEY`），且**明说**为什么没跑，绝不假装。
 *   · **失败不清空**：单只失败就保留上一版的值（PE 旧一天远好过没有）；整个文件只在**有收获**时写。
 *   · **原子写**（临时文件 + rename），避免读者读到半个 JSON。
 * ==========================================================================*/
"use strict";

const fs = require("fs");
const path = require("path");
/* ★ 2026-10-08（N247 收口）：`cli_flags` **提到模块顶层** —— `main()` 里原先自己 require 一次，
 *   于是 `require.main === module` 那一块与 `cli_flags` 隔了 8.6KB ⇒ `test_loop_cli` §44 的
 *   「闸门必须写在入口块里」判据（500 字符窗口）看不见它，13 个同类入口里只有这一个被判红。
 *   顶层 require 只是**模块常量**（零副作用、不读 argv），入口块与 `main()` 用的是**同一份**白名单。 */
const CF = require("../shared/cli_flags.js");
const DATA = require("../../data_root.js").DATA;
const ASH = require("./ashare_source.js");
const MO = require("../shared/market_of.js");
const PB = require("./ashare_pe_batch.js");   /* ★ 批取路径（拆出去，避免本文件超长度棘轮） */

const FILE = "pe_ttm.json";
/** 缓存文件路径（可注入，便于测试） */
const fileOf = (dir) => path.join(dir || DATA, FILE);

/** 读缓存。任何异常都当"没有"，**不抛**（补数据不该把主链弄挂）。 */
function load(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(fileOf(dir), "utf8"));
    return { at: j.at || null, date: j.date || null, values: j.values || {} };
  } catch (e) { return { at: null, date: null, values: {} }; }
}

/** 原子写：临时文件写在**同目录**（跨设备 rename 会失败），再 rename 覆盖。 */
function save(o, dir) {
  const f = fileOf(dir);
  const tmp = f + ".tmp";
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify({ at: new Date().toISOString(), date: o.date || null, values: o.values || {} }), "utf8");
  fs.renameSync(tmp, f);
  return f;
}

/**
 * 逐只取 `pe_ttm`。
 * @param {string[]} codes 6 位代码
 * @param {{fetchSnapshot:Function, onEach?:Function, log?:Function}} d
 *        `fetchSnapshot(code)` 应返回 `{pe_ttm, pe_dynamic, pe_static}` 或 null
 * @returns {Promise<{values:object, ok:number, fail:string[], dynDiff:number}>}
 *          `dynDiff` = 与 `pe_dynamic` 不同的只数（**恒等于成功数才对** —— 见抬头：两者不可混用）
 */
async function collect(codes, d) {
  const opts = d || {};
  const log = typeof opts.log === "function" ? opts.log : function () { };
  const fn = opts.fetchSnapshot;
  if (typeof fn !== "function") throw new Error("ashare_pe.collect 需要注入 fetchSnapshot");
  const values = {}, fail = [];
  let dynDiff = 0;
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    let row = null;
    try { row = await fn(c); } catch (e) { row = null; }
    if (row && row.pe_ttm != null && isFinite(Number(row.pe_ttm))) {
      values[c] = Number(row.pe_ttm);
      /* 守卫：若哪天上游把 pe_ttm 换成了 pe_dynamic，这里会立刻显形（两者实测几乎从不相等） */
      if (row.pe_dynamic == null || Math.abs(Number(row.pe_dynamic) - Number(row.pe_ttm)) > 1e-9) dynDiff++;
    } else {
      fail.push(c);
    }
    if (typeof opts.onEach === "function") opts.onEach(c, i + 1, codes.length, row);
  }
  return { values: values, ok: Object.keys(values).length, fail: fail, dynDiff: dynDiff };
}

/** 真取数（单只；**兜底/补齐用**）：走适配层的 `/v1/snapshot`，**只认 `pe_ttm`**。 */
async function fetchOne(code) {
  const j = await ASH.call("request", ["/v1/snapshot", { code: MO.symbolOf(code) }]);
  const d = j && j.data;
  const o = Array.isArray(d) ? d[0] : d;
  if (!o) return null;
  return { pe_ttm: o.pe_ttm, pe_dynamic: o.pe_dynamic, pe_static: o.pe_static };
}

/**
 * 读股票池（6 位代码 + 名称）。**与 `snapshot_core.loadCodes()` 读同一份 `data/presets.js`**，
 * 但本文件在 `src/fetch`（低层）⇒ 不能 require `../server/*`，故这里自己用 vm 取一次。
 * ⚠ `presets.js` 是 `const PRESETS = {...}` 的**脚本**（没有 module.exports）⇒ 必须 vm 求值。
 * @returns {{code:string, name:string}[]}
 */
function loadPool() {
  const vm = require("vm");
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
    ; this.__list = [];
    for (const k of Object.keys(PRESETS))
      PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name }));
  `, sb);
  const seen = {};
  (sb.__list || []).forEach(x => { if (!seen[x.code]) seen[x.code] = x; });
  return Object.values(seen);
}

module.exports = { FILE, fileOf, load, save, collect, fetchOne, loadPool, refresh, isTradingDay, dayOf, main };

/* ---------------------------------------------------------------------------
 * `refresh()` —— **程序化入口**（systemd 单元 / 定时器 / 测试都用它；CLI 只是它的一层壳）。
 *   · 幂等：缓存 `date == 今天` 就跳过（`--force` 覆盖）⇒ 一天跑多次不白烧额度；
 *   · **非交易日直接跳过**（PE 只在交易日变；省下一次 975 只的额度。判据用 `trading_days`，
 *     与全仓别处同一份日历，不自带第二份）；
 *   · 失败保留旧值；**一只都没取到 ⇒ 不写文件**（绝不把好数据覆盖成空）。
 * @returns {Promise<{ok:boolean, skipped?:string, day:string, got:number, need:number, pool:number,
 *                    fail:string[], dynDiff:number, file?:string}>}
 * ------------------------------------------------------------------------- */
async function refresh(o) {
  const c = o || {};
  const day = c.day || dayOf(c.now);
  const log = typeof c.log === "function" ? c.log : function () { };
  /* 池子**只算一次**：先判交易日，省下 975 只的额度 */
  if (!c.force && c.ignoreTradingDay !== true && !isTradingDay(c.now)) {
    log("[ashare-pe] " + day + " 不是交易日 ⇒ 跳过（PE 只在交易日变）");
    return { ok: true, skipped: "non-trading-day", day: day, got: 0, need: 0, pool: 0, fail: [], dynDiff: 0 };
  }
  const pool = (typeof c.pool === "function" ? c.pool() : loadPool()).map(x => (typeof x === "string" ? x : x.code));
  const prev = c.prev || load(c.dir);
  if (!c.force && prev.date === day) {
    log("[ashare-pe] 今天的 PE 已经补过（date=" + day + "，缓存 " + Object.keys(prev.values).length + " 只）⇒ 跳过");
    return { ok: true, skipped: "already-today", day: day, got: 0, need: 0, pool: pool.length, fail: [], dynDiff: 0 };
  }
  const stale = c.force ? pool : pool.filter(x => prev.date !== day || prev.values[x] == null);
  const need = c.limit > 0 ? stale.slice(0, c.limit) : stale;
  log("[ashare-pe] " + day + " 需要补 " + need.length + "/" + pool.length + " 只（缓存 date=" + (prev.date || "无") + "）");
  if (!need.length) return { ok: true, skipped: "no-stale", day: day, got: 0, need: 0, pool: pool.length, fail: [], dynDiff: 0 };

  /* ★ 2026-11-14：批取优先（≤200 只/次 ⇒ 12 次调用）；注入 `fetchSnapshot` 的老行为不变（见 ashare_pe_batch.js） */
  const fx = PB.makeFetcher({ need: need, batch: c.fetchBatch, single: c.fetchSnapshot || fetchOne, useBatch: typeof c.fetchBatch === "function" || c.fetchSnapshot == null, log: log });
  const r = await collect(need, { fetchSnapshot: fx.fetchSnapshot, log: log, onEach: c.onEach });
  if (!r.ok) {
    log("[ashare-pe] ✗ 一只都没取到 ⇒ **不写文件**（保留上一版）");
    return { ok: false, day: day, got: 0, need: need.length, pool: pool.length, fail: r.fail, dynDiff: 0 };
  }
  try { const st = PB.saveStatic(c.dir, day, fx.staticOf()); if (st.n) log("[ashare-pe] 静态列写入 " + st.file + "：" + st.n + " 只"); } catch (e) { log("[ashare-pe] 静态列未写：" + e.message); }
  const values = Object.assign({}, prev.values, r.values);
  const file = save({ date: day, values: values }, c.dir);
  log("[ashare-pe] ✓ 写入 " + file + "：" + r.ok + "/" + need.length + " 只（累计 " + Object.keys(values).length +
    "；失败 " + r.fail.length + " 只保留旧值）");
  return { ok: true, day: day, got: r.ok, need: need.length, pool: pool.length, fail: r.fail, dynDiff: r.dynDiff, file: file };
}

/** 「今天」（北京日，与仓库其它地方同一个 ymd 口径）。 */
function dayOf(now) {
  const TD = require("../shared/trading_days.js");
  return TD.ymd ? TD.ymd(now || new Date()) : new Date().toISOString().slice(0, 10).replace(/-/g, "");
}

/** 今天是不是交易日（`trading_days` 是唯一判据，本模块不自带第二份日历）。
 *  ⚠ **实测踩过的坑**：`dayStateOf()` 返回的是**对象** `{state:"trading"|"non-trading"|…}`，
 *    不是一个布尔。写成 `dayStateOf(d) === true` 会**恒为假** ⇒ 本任务会**每天都"跳过"**，
 *    而且**退出码 0、日志看着还挺合理**（"不是交易日"）—— 静默永不执行。故只认 `.state === "trading"`。 */
function isTradingDay(now) {
  const TD = require("../shared/trading_days.js");
  const d = now || new Date();
  const weekend = d.getDay() === 0 || d.getDay() === 6;
  try {
    if (typeof TD.dayStateOf === "function") {
      const st = TD.dayStateOf(d);
      if (st && typeof st === "object" && st.state) return st.state === "trading";
    }
    if (typeof TD.isTradingDay === "function") return TD.isTradingDay(d) === true;
  } catch (e) { /* 日历读不出来 ⇒ 退回周末判定（宁可多跑一次，也不要静默永不跑） */ }
  return !weekend;
}

/* ---------------------------------------------------------------------------
 * CLI：`node src/fetch/ashare_pe.js [--limit=N] [--dry-run] [--json]`
 *   · 默认**只补"今天还没补过"的**（缓存里 date == 今天就跳过）⇒ 一天跑多次不会白烧额度；
 *   · `--dry-run` 只报"将取多少只"，**一个请求都不发**；
 *   · 没配 Key 直接退 2 并说明原因（不假装、不静默）。
 * 退出码：0 = 已更新（或无需更新）/ 2 = 没配 Key / 1 = 出错（含"一只都没取到"）。
 * ------------------------------------------------------------------------- */
function main(argv, pool) {
  const KNOWN = ["--limit", "--dry-run", "--json", "--help", "-h", "--force"];
  const g = CF.apply(argv || [], KNOWN, "用法：node src/fetch/ashare_pe.js [--limit=N] [--force] [--dry-run] [--json]（--help 退 0、未知标志退 2）");
  if (g.exit !== null) return g.exit;
  const args = argv || [];
  const has = (k) => args.indexOf(k) >= 0;
  const val = (k) => { const a = args.filter(x => x.indexOf(k + "=") === 0)[0]; return a ? a.slice(k.length + 1) : null; };

  if (!String(ASH.apiKey() || "").length) { console.log("✗ 没配 Key（ASHAREAPI_KEY / ASHARE_API_KEY）⇒ **不跑**（补 PE 需要付费端点）。"); return 2; }

  const day = dayOf();
  const prev = load();
  console.log("缓存：" + fileOf() + "（date=" + (prev.date || "无") + "，已有 " + Object.keys(prev.values).length + " 只）");
  if (has("--dry-run")) {
    /* dry-run **不碰日历也不发请求**：只报"按缓存看还差多少只"（交易日与否由真跑时判） */
    const pool2 = (typeof pool === "function" ? pool() : loadPool()).map(x => (typeof x === "string" ? x : x.code));
    const stale = has("--force") ? pool2 : pool2.filter(c => prev.date !== day || prev.values[c] == null);
    const n = val("--limit") ? Math.min(parseInt(val("--limit"), 10), stale.length) : stale.length;
    console.log("本次需要补 = " + n + " 只；今天=" + day + (has("--force") ? "（--force 全量）" : ""));
    console.log("（dry-run）不发任何请求。");
    return 0;
  }
  return refresh({
    pool: pool, force: has("--force"), dir: undefined,
    limit: val("--limit") ? parseInt(val("--limit"), 10) : 0,
    log: console.log,
    onEach: (c, i, n, row) => { if (i % 50 === 0 || i === n) console.log("  " + i + "/" + n + " " + c + " pe_ttm=" + (row ? row.pe_ttm : "失败")); }
  }).then(r => {
    if (!r.ok) { console.log("✗ 出错：一只都没取到"); return 1; }
    if (r.skipped) return 0;
    console.log("  ⚠ 守卫：本次 " + r.dynDiff + "/" + r.got + " 只的 pe_dynamic ≠ pe_ttm（应恒等于 got —— 若某天为 0，说明上游把 pe_ttm 换成了 dynamic，必须停下来查）");
    return 0;
  }).catch(e => { console.error("✗ 出错：" + e.message); return 1; });
}

if (require.main === module) {
  Promise.resolve(main(process.argv.slice(2))).then(code => process.exit(code || 0)).catch(e => { console.error(e); process.exit(1); });
}
