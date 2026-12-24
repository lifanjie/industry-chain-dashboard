#!/usr/bin/env node
/* =============================================================================
 * chain_steps.js — 收盘链的**步骤表**（顺序、依赖、产物、守卫窗口的唯一定义）
 *
 * 为什么单开（2026-11-06）：这张表原来长在 `close_chain.js` 里，而那个文件贴死**长度棘轮**
 *   （`scripts/lint_baseline.json`：291 行，容差 5；"热点文件只许拆分、不许加长"）。
 *   本轮给链加了 2 步（`chainfill` 补链 / `night` 池规模一致性）⇒ 按同一条纪律把表**原样搬出来**，
 *   逐字未改（只把 `resolveStepModule` 一并放进来 —— 它按 `__dirname` 解析，两个文件同目录，语义相同）。
 *   `close_chain.js` 继续 re-export `STEPS` / `KEYS` / `resolveStepModule` ⇒ 所有消费方（测试、环路）不受影响。
 *
 * ⚠ 改这里的顺序 = 改生产行为：每条的顺序约束写在它自己的 `why` 里，别写到别处。
 * ==========================================================================*/
"use strict";
const path = require("path"), fs = require("fs");

/* 步骤模块的解析基准：**本文件所在目录**（src/server）—— 步骤表里的 `../fetch/x.js` 是相对这里，
 *   不是相对数据目录；两者混用会让整条链静默失效（2026-09-25 实测踩到，见 close_chain.js 里 runSteps 的说明）。 */
const HERE = __dirname;
/* 步骤模块的解析：**唯一定义**（runSteps 与测试都调它 —— 两边各写一份就会出现"测试绿、生产断"）。
 * 导出它是为了让 test_dashboard 能**行为性地**断言"按这个规则拼出来的文件真的存在"。 */
function resolveStepModule(m) { return path.join(HERE, String(m).replace(/^\.\//, "")); }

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
  { key: "chainfill", label: "补链（当日涨停板/龙虎榜里不在任何产业链的票 → 按东财行业并入）", module: "./chain_fill.js", async: true, retry: true,
    run: (m, dir, o) => m.refresh(dir, Object.assign({}, o, { apply: true })), window: "close",
    products: ["presets.js"],
    why: "★ 必须是**第一步**：当天补进来的新代码要由后续 character/bars/cyq/picks 在同一条链里覆盖" +
      "（否则 test_dashboard 的「产物覆盖全池（缺 ≤2）」与 test_presets_integrity ⑪ 会红）。" +
      "它只做两件事：把当日涨停/龙虎榜里**不在任何链**的票按 `src/core/ind_map.js` 的行业表并进链、" +
      "把 30 个交易日前自动补进来的旧条目过期移出；没有变化就 SKIP（同日只跑一次）" },

  { key: "character", label: "股性（30/60/120 日）", module: "../fetch/character.js", async: false, retry: false,
    run: (m, dir, o) => m.refresh(path.join(dir, "history"), dir, o),
    products: ["character_data.js"],
    why: "只依赖日K，放在最前：后面 bars/picks 都用它的 s30/s60 做标签" },

  { key: "bars", label: "日线缓存（浏览器 61/21 + 服务端 640 长历史）", module: "../fetch/bars_fetch.js", async: true, retry: true,
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["daily_bars.js", "daily_bars_long.js"], window: "close",
    why: "链的地基：index/events/history/picks/backtest/cyq 全都要它，且必须是**当天**的" },

  /* ★ acadlong（2026-12-20 第 56 轮用户确认的方案 a）：bars 之后、index/cyq 之前（不挂 par ⇒ 串行）；bars_fetch 仍写短/长，本步用 academic 8787 日K 以 --dates-from rows 重写 daily_bars_long.js；cyq 的 loadDailyCalendar() 随后 freshRequire 读新 DATES_LONG 并按它对齐。详见 src/fetch/academic_long_bars_fetch.js 头注。 */
  { key: "acadlong", label: "长历史底座（academic 8787 日K 重写 daily_bars_long.js；--dates-from rows）", module: "../fetch/academic_long_bars_fetch.js", async: true, retry: true, run: (m, dir, o) => m.refresh(dir, o), products: ["daily_bars_long.js"], window: "close",
    why: "★ 必须紧跟 bars、早于 index/cyq/picks：bars_fetch 仍写短 daily_bars.js 与长 daily_bars_long.js；本步随后用 academic 8787 日K（位置对齐口径，2628/2628 全量验证与旧底座逐位一致）以 --dates-from rows（当天新日历）重写 daily_bars_long.js；" +
      "cyq_fetch 的 loadDailyCalendar() 用 freshRequire 读 DATES_LONG 并按它对齐 cyq_bars_long.js，picks/backtest 共用同一 dayIdx；不挂 par ⇒ 串行；构建失败时报 error，bars_fetch 写出的 long 保留（降级为旧口径，不阻断后续步骤）" },

  { key: "index", label: "指数基准（index_bars.js）", module: "../fetch/index_fetch.js", async: true, retry: true,
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["index_bars.js"], window: "close",
    why: "★ 必须早于 picks：picks 的 vsIndex / theme 直接读它；末根与日线不同日时面板会**如实降级为不可用**" },

  { key: "events", label: "事件与催化（解禁/龙虎榜/大宗/调研/预告/两融/披露）", module: "../fetch/events_fetch.js", async: true, retry: true, par: "fetch",
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["events_data.js"], window: "close",
    why: "早于 picks/leftside：夜间作战单的「规避提示」与左侧预告都读它" },

  { key: "sectors", label: "板块/两融/北向/温度计（sectors_data.js）", module: "../fetch/fetch_sectors.js", async: true, retry: true, par: "fetch",
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["sectors_data.js", "north_long.js"], window: "close",
    why: "★ 必须早于 sentiment（后者读它冻当天截面）；限流时板块列表会**逐列表沿用上一份**而不是抹掉" },

  { key: "cyq", label: "筹码分布（cyq_data/trend/hist + 长历史）", module: "../fetch/cyq_fetch.js", async: true, retry: true, par: "fetch",
    run: (m, dir, o) => m.refresh(dir, o),
    products: ["cyq_data.js", "cyq_trend.js", "cyq_hist.js", "cyq_bars_long.js"], window: "close",
    why: "自带「≥15:05 且当天未生成」守卫：盘中那根 K 线换手率没走完，当日筹码增量会偏小" },


  /* ★ 2026-11-06：`fin_data` / `character_data` 的 **K 线股性** 都是**按池**生成的，且都不由本链产出；
   *   而 `test_dashboard` §2 对它们有「池内每只都要有（缺 ≤2）」的同一条判据。
   *   本轮起池子**每天**都可能被 `chainfill` 改动 ⇒ 这两个产物必须能自己跟上，
   *   否则补链的第二天那两条判据就红（历史上它们靠人记得跑：实测 fin 停在 2026-10-15）。 */
  { key: "poolguard", label: "池产物守卫（fin_data / 股性K线）· 覆盖不够才跑", module: "./pool_guard.js", async: true, retry: false,
    run: (m, dir, o) => m.refresh(dir, o),
    /* ⚠ 只声明 `fin_data.js`：`character_data.js` 已经是 `character` 步的产物 —— 同一步产物在两个步骤里
     *   重复登记，会让「产物名逐个点名」那条观测把同一个名字数两遍（实测 `test_loop_calendar` N259 当场红）。
     *   补齐 K 线股性这件事写在 `why` 里，不靠重复声明表达。 */
    products: ["fin_data.js"],
    why: "守卫型：覆盖够就 SKIP（不打上游）；缺 >2 只才跑 `fetch_fin --apply`（18s）/ `character_fetch --conc 8`（33s），" +
      "且**每天每件最多一次**（常驻缺口如已退市的 000627 不会因重跑消失）。放在 picks 之前：质量/财务/股性列在同一条链里读到的就是补齐后的那份" },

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

  { key: "sentiment", label: "情绪/资金面逐日存档（sentiment/YYYYMMDD.json）", module: "../fetch/sentiment_archive.js", async: false, retry: false,
    run: (m, dir, o) => m.refresh(dir, Object.assign({}, o)),
    products: ["sentiment"], window: "close",
    why: "冻结「只有当前截面」的输入；自带一天一写守卫，重复跑是幂等的" },

  { key: "futuresBars", label: "期货日线归档（futures_bars.js）", module: "../fetch/futures_bars_fetch.js", async: true, retry: true,
    run: (m, dir, o) => m.run({ days: o.futDays || 250 }),
    products: ["futures_bars.js"],
    why: "★ 只归档、**不进排序**（cross_core 的既有定位：期货层不参与选股）；给「期货异动」提供日线上下文。" +
      "服务端专用：不进壳缓存/STATIC_ALLOW。放 sectors 之后、alerts 之前 —— alerts 会用到期货上下文" },

  /* ★ 2026-11-06（随着 `chainfill` 一起加）：**池规模一致性收尾**。
   *   `night_data.js` 的 `meta.universe` 是"生成那一刻的池规模"，而 `test_presets_integrity` ⑪ 要求它
   *   = 现池（缺 ≤2）。池子当天被改过（自动补链 **或人工补池**）而作战单还停在 22:00 那一版时，
   *   这条判据会一直红到下一个夜窗 —— 实测 2026-10-04 就是这么漏的（池 967→975，night 还写 968）。
   *   ⇒ 放在**链尾**（此时日线已是当天的）：`universe` 与现池不一致就强制重算一次；一致就走它自己的
   *   22:00/06:00 窗口守卫（`night_core.refresh` 的 `doneKey` 在同一个进程里去重，不会和定时器打架）。 */
  { key: "night", label: "夜间作战单（night_data.js）· 池规模变了才强制重算", module: "../core/night_core.js", async: true, retry: false,
    run: (m, dir, o) => {
      const poolN = (() => { try { return require("./snapshot_core.js").loadCodes().length; } catch (e) { return null; } })();
      const uni = (() => {
        try { const mm = fs.readFileSync(path.join(dir, "night_data.js"), "utf8").match(/"universe":(\d+)/); return mm ? +mm[1] : null; }
        catch (e) { return null; }
      })();
      if (poolN == null) return Promise.resolve({ saved: false, reason: "读不到股票池 ⇒ 判不了（不猜；不做任何重算）" });
      if (uni == null) return m.refresh(dir, o);                 /* 产物不在：走窗口守卫（22:00 / 06:00 各一次） */
      if (uni === poolN) return m.refresh(dir, o);               /* 一致：正常窗口逻辑 */
      return Promise.resolve(m.refresh(dir, Object.assign({}, o, { force: true }))).then(r =>
        Object.assign({}, r, { reason: (r.reason ? r.reason + " · " : "") + "池 " + poolN + " ≠ 作战单 " + uni + " ⇒ 强制重算" }));
    },
    products: ["night_data.js"],
    why: "★ 池规模一致性：`night_data.meta.universe` 必须等于现池（`test_presets_integrity` ⑪）；" +
      "放在 futuresBars 之后（作战单要期货上下文）、alerts 之前（告警不依赖它）。判不了就不动，不许猜" },

  { key: "alerts", label: "服务端告警评估 + 推送", module: "./alerts_server.js", async: true, retry: false,
    run: (m, dir, o) => m.refresh(dir, Object.assign({}, o)),
    products: ["alerts_log.json"], live: true,   /* ★ N262：**运行期状态步骤** —— `alerts_log.json` 由**长驻服务**的 10 分钟 tick（`server.js` 的 `setInterval` → `alerts_server.refresh`）随时追加，实测它的 mtime 比最后一次链跑晚 **4.5 天**（盘中一条期货异动告警）。⇒ 它不是「链跑到这一步」的证据，**不许**当 `chain.step-lag` 的参照点 */
    why: "放最后：它读快照与持仓，前面任何一步失败都不该阻断推送" }
];
const KEYS = STEPS.map(s => s.key);

module.exports = { STEPS: STEPS, KEYS: KEYS, resolveStepModule: resolveStepModule, HERE: HERE };
