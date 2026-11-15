#!/usr/bin/env node
/* =============================================================================
 * test_picks_split.js — `picks_*.js` **按表登记**的接线自检（含阶段 A/B/C 的公式模块与预注册登记）
 * 每条守的都是**静默**故障：① 导出面改名/漏导出 ⇒ 宿主那边是 `undefined`，跑到那一行才 ReferenceError；
 *   ② **别名指向了拷贝而不是同一个函数**（有人在 picks_core 里又写了一份）⇒ 改一边另一边不生效；
 *   ③ 忘了注入 ⇒ 模块拿着 `null` 配置继续算（算出一堆 undefined 分数）。
 * 用法：node test/test_picks_split.js      （纯加载检查，不重算、不读生成数据，< 1s）
 * ==========================================================================*/
"use strict";
const path = require("path"), fs = require("fs");
const DIR = path.resolve(__dirname, "..");
const PC = require(path.join(DIR, "src", "core", "picks_core.js"));
const RS = require(path.join(DIR, "src", "core", "rowstore.js"));   /* L5：panelDays 的按日行存储 */

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) pass++; else fail++; console.log((c ? "  ✓ " : "  ✗ ") + l + (x ? " ｜ " + x : "")); };
const abs = f => path.join(DIR, "src", "core", f);

/* 表：模块文件 → 必须导出的符号（`init` 单独判）。这张表就是"拆分面"的唯一清单，
 * 拆出新模块时**加一行**即可；顺序与拆出的先后一致。 */
const SPLIT = {
  "picks_regime.js": ["breadthVerdict", "styleVerdict", "regimeAdviceOf"],
  "picks_stats.js": ["fitOLS", "volumeStates", "lerpScore", "maAt", "chgNAt", "rankIC", "avgRanks", "round", "round1", "round2"],
  "picks_ledger.js": ["MC", "LEDGER_DEF", "evidenceGrade", "defsConsistent",
    "ledgerEvidence", "divergenceCheck", "buildLedger", "topGradeOf"],
  "picks_screen.js": ["SCREEN", "chainStrengthAt", "residualize", "screenIC", "OPEN_GATE", "shortOpenGate"],
  "picks_log.js": ["mergeDays", "trimLegacy"],
  "picks_factors.js": ["charAt", "EXTRA_FACTORS", "extraFactors", "IC_FACTORS", "verdictIC", "factorIC",
    "charCheck", "compositeIC"],
  "picks_plans.js": ["costPlan", "shortHoldGate", "stickyPlan", "capPlan"],
  "picks_tools.js": ["gcPoint", "gcStats", "gateReasonText", "restampAgo", "wfStats", "verifyOut", "buildText"],
  "picks_admit.js": ["indexPrimaryFor", "flowInSet", "limitOf", "midAdmission", "segFor", "chainFamilyOf",
    "suggestWeights", "autoRoute"],
  "picks_load.js": ["loadBars", "loadStocks", "loadGrades", "loadFin", "loadChar", "loadCyq", "loadIndex",
    "loadSnap", "loadFlowHist", "buildCtx"],
  "picks_gates.js": ["hasOHLC", "lockedAt", "entryOpenAt", "gatesOf", "passes"],
  "picks_env.js": ["marketRegime", "breadthAt", "sizeBandsOf", "diffSmallBig", "INDEX_NAME", "indexContextAt"],
  "picks_track.js": ["trackOf", "listFieldOf", "listDays", "streaks", "verify", "trackMetaOf", "trackPack"],
  "picks_boards.js": ["shortPlan", "fmtPctAny", "REAL_MID_SORT", "midPlan", "boardsPlan"],
  "picks_engine.js": ["scoreAt", "varKey", "varOf", "selectTop", "pickDay", "profileOf", "exitOutcome", "panelDays"],
  "picks_promote.js": ["promotionCheck"],
  "picks_toprows.js": ["pickTopRows", "topRowsOf"],
  "picks_panel.js": ["SPLIT_H", "SPLIT_DEFS", "SPLIT_GROUPS", "winNetOf", "panelReport", "screenPortfolio"],
  "picks_run.js": ["LOG_NAME", "logPath", "loadLog", "saveLog", "pickBothTracks", "runToday", "backfill"],
  "picks_wf.js": ["WF_NAME", "wfPath", "loadWalkforward", "saveWalkforward", "wfSeries", "walkforward", "walkforwardAll"],
  "picks_memo.js": ["MEMO", "MEMO_SEP", "memoCfgDigest", "memoCtxSig", "memoWrap", "memoStats", "memoClear", "memoConfig", "_MT", "_mt"],
  "picks_cfg.js": ["CFG"],
  "picks_build.js": ["OUT_NAME", "buildPack", "exportData", "refresh"],
  "picks_cli.js": ["main"],
  "formulas_ext.js": ["EXT_FORMULAS", "KEYS", "compute", "rowOf", "selftest"],
  "picks_reverse.js": ["REVERSE_CANDIDATES", "HORIZON", "SECONDARY", "criteriaOf", "VERIFY"],
  "cost_formulas.js": ["VOL_FORMULAS", "PRE_REG", "retsOf", "volTargetBudget", "riskParityBudget", "riskMetrics", "selftest"],
  "combo_formulas.js": ["PRE_REG", "icWeights", "residWeights", "selftest"],
};

/* ⚠ 豁免：这两个符号在宿主里被 `memoWrap(…)` **重新赋值**（结果级缓存），
 * 所以宿主的绑定**故意**与模块里那个不是同一个对象（键名与语义不变，见 picks_core 的 memo 段）。
 * 其余每一个被宿主持有的符号都必须是**同一个对象** —— 否则就是"两边各一份、改一边另一边不生效"。 */
const WRAPPED = { "picks_factors.js": ["factorIC"], "picks_boards.js": ["shortPlan"],
  "picks_panel.js": ["panelReport", "screenPortfolio"] };

console.log("=== P2 拆分模块接线自检（" + Object.keys(SPLIT).length + " 个模块）===\n");
let aliased = 0, guarded = 0;

Object.keys(SPLIT).forEach(f => {
  const file = abs(f);
  if (!fs.existsSync(file)) { chk(f + " 存在", false); return; }
  const M = require(file);
  console.log("· " + f);

  /* ① 导出面 */
  const missing = SPLIT[f].filter(k => M[k] == null);
  chk("  导出面齐全（" + SPLIT[f].length + " 个符号）", missing.length === 0, missing.join(", ") || "ok");

  /* ② 宿主里的同名别名必须**指向同一个对象**（拷贝 = 两边各一份，改一边不生效） */
  const exempt = WRAPPED[f] || [];
  const shared = SPLIT[f].filter(k => PC[k] !== undefined && exempt.indexOf(k) < 0);
  const diverged = shared.filter(k => PC[k] !== M[k]);
  aliased += shared.length;
  chk("  宿主同名别名指向同一个对象（" + shared.length + "/" + SPLIT[f].length + " 个被宿主转发"
    + (exempt.length ? "，豁免 " + exempt.join("/") + "（宿主里被 memoWrap 包装）" : "") + "）",
    diverged.length === 0, diverged.join(", ") || "ok");

  /* ③ `init` 守卫：**清缓存另取一份未初始化的实例**，`init()`（不给配置）必须抛错。
   *    不做这一步就只能靠"忘了注入 → 算出一堆 undefined"在生产里发现。
   *    注意判据是 `init()` 而不是 `init({})`：`picks_regime`/`picks_screen` 的守卫只拒绝
   *    **空/非对象**（`{}` 是合法配置），而 `picks_tools`/`picks_admit`/`picks_plans`/`picks_factors`
   *    拒绝的是"依赖没到位" —— `undefined` 对两者都不合法，所以它是**唯一通用**的探针。 */
  if (typeof M.init === "function") {
    const key = require.resolve(file);
    const saved = require.cache[key];
    delete require.cache[key];
    let threw = null;
    try { require(key).init(); } catch (e) { threw = e.message; }
    if (saved) require.cache[key] = saved;
    guarded++;
    chk("  不给配置就 init → 立刻抛错（不静默降级）", !!threw, (threw || "没有抛错").slice(0, 80));
  } else {
    chk("  无 init（纯叶子模块）", true, "只导出纯函数/常量");
  }
  if (typeof M.selftest === "function") { const cs = M.selftest(), bad = cs.filter(x => !x[1]); chk("  模块自证 selftest（" + cs.length + " 项）", bad.length === 0, bad.map(x => x[0]).join("；") || "ok"); }
});

  chk("rowstore：v8 往返保真 + rows 非枚举 + 单日缓存", (() => {
    const d = {}; RS.attach(d, [{ a: 1, b: null, c: undefined, d: NaN, e: "x", f: true }]); const r = d.rows[0];
    return r.a === 1 && r.b === null && r.c === undefined && Number.isNaN(r.d) && r.e === "x" && r.f === true && Object.keys(d).indexOf("rows") < 0 && d.rows === d.rows;
  })());
console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项："
  + Object.keys(SPLIT).length + " 个模块 / " + aliased + " 处别名同源 / " + guarded + " 个 init 守卫）"));
process.exit(fail ? 1 : 0);
