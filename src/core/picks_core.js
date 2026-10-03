const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * picks_core.js — 每日选股 + 连榜（把"连续被选中"变成可量化、可验证的信号）
 *                  ★ 短线 / 中线**两条轨道**：排序相同、准入与评估口径不同
 *
 * 解决什么问题：看板有信号、有预警、有板块纵深，但**没有"每天选出一批股票并记住"**。
 * 于是"这只票最近老是被选出来"只能靠记忆。这里把选股变成每天落盘的一件事，
 * 连榜天数就成了可排序、可回测的量。
 *
 * 与 screen_upside.js 的关系（重要，别合并）：
 *   screen_upside.js = 当下快照的研究型 CLI，输出给人读，不落盘；
 *   picks_core.js    = 日频、**可回放**、按日落盘的选股规则，供连榜与验证使用。
 * 两者用途不同。picks_core 的规则必须能对"历史某一天"求值（连榜要往回数），
 * 而 screen_upside 的打分依赖当日 mainFlow，历史日复现不出来。
 *
 * 复用而非重写：按日求值用 Signals.evalForDay/barsAt；统计口径直接复用
 * backtest_core 的 statsOf/maeOf/verdict（同一套口径，避免两处结论打架）。
 *
 * ⚠️ 这是研究工具，不是收益预测。原生局限（面板与文档必须同时标注）：
 *   ① 股性/质量用**当前**快照 → 历史日有前视偏差
 *   ② 股票池是当下池 → 幸存者偏差
 *   ③ 前瞻收益未计交易成本、未处理停牌/涨跌停无法成交
 *   ④ 连榜是"入选记录"，不是"会涨"的证明；verify() 才是对它的实测
 *   ⑤ 两榜**排序相同**（中线窗口不足），差别只在准入与评估口径 —— 不是两条被验证过的策略
 *
 * 用法：
 *   node picks_core.js --dry                 只算今天并打印（短线 / 中线两榜），不写盘
 *   node picks_core.js --export              算今天 → 追加 picks_log.json（一天两榜）→ 导出 picks_data.js
 *   node picks_core.js --backfill 30         回放最近 30 日（标记 bf:true；两榜一起补）
 *   node picks_core.js --streak              打印**两榜**的连榜表 + 前瞻收益验证
 *   node picks_core.js --json                输出原始结果（含 picksMid / coverageMid / midRejected）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const TZ = require("../shared/tz.js");
const Signals = require("./signals_core.js");
const BT = require("./backtest_core.js");        // 只用它的统计函数，保证口径一致

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
/* `OUT_NAME`（`picks_data.js`）随第 18 步搬到 `picks_build.js` 了 —— 宿主按同名别名转发（见下面 Build 块）。 */

/* ★ P2 拆分（第 17 步）：**配置表 `CFG`**（344 行）移到 `picks_cfg.js`。
 * `--group=CFG` 量出「② = 0 / ③ = 0 / ③b = 0」—— 它是**纯数据**、一个外部符号都不引用，
 *   却占了本文件 18%（读代码要滚过 350 行才见到第一个函数）。
 * 下游 19 个拆分模块拿到的都是这里（宿主）**注入的对象本身**，所以搬走只改了"字面量住哪"。
 * 留同名 `const` 别名 ⇒ 本文件所有 `CFG.x` 调用点与 `module.exports.CFG` 一个都不用改。 */
const CFG = require("./picks_cfg.js").CFG;

/* ★ P2 拆分（第 1 步）：市场状态/风格口径/量能档位建议移到 `picks_regime.js`。
 * 为什么用"注入 + 同名别名"而不是直接搬走：
 *   ① 本模块与 `picks_regime.js` 都会用到 `CFG` —— 若新模块 `require("./picks_core.js")` 取 CFG，
 *      就会形成 picks_core ↔ picks_regime 的**循环 require**；所以配置由这里注入（对象本身，不拷贝）；
 *   ② 保留同名 const 别名 ⇒ picks_core 内部的调用点与 `module.exports` 的导出名**一个都不用改**，
 *      拆分后的 diff 只有"删掉那三段 + 这四行"，出问题时一眼能回退。 */
const Regime = require("./picks_regime.js");
const breadthVerdict = Regime.breadthVerdict, styleVerdict = Regime.styleVerdict, regimeAdviceOf = Regime.regimeAdviceOf;
Regime.init(CFG);

/* ★ P2 拆分（第 2 步）：统计与均线叶子（`fitOLS`/`rankIC`/`avgRanks`/`volumeStates`/
 * `lerpScore`/`maAt`/`chgNAt`，共 149 行）移到 `picks_stats.js`。
 * 它们是纯计算叶子（不读 CFG、不读盘），只依赖同层的 `signals_core` —— 那边自己 require，
 * 这里只转发同名别名，十几处调用点与 `module.exports` 的导出名一个都没动。 */
const Stats = require("./picks_stats.js");
const fitOLS = Stats.fitOLS, volumeStates = Stats.volumeStates, lerpScore = Stats.lerpScore,
  maAt = Stats.maAt, chgNAt = Stats.chgNAt, rankIC = Stats.rankIC, avgRanks = Stats.avgRanks,
  round = Stats.round, round1 = Stats.round1, round2 = Stats.round2;   /* 第 6 步并入取整工具；第 11 步把 `round2` 也并进同一族 */

/* ★ P2 拆分（第 3 步）：方法论那一整节（门槛表 `MC` / 证据台账 `LEDGER_DEF` / `evidenceGrade` /
 * `defsConsistent`，共 318 行）移到 `picks_ledger.js` —— 它是整份文件里最大的一块**零依赖叶子**
 * （`picks_split_plan --group=…` 量出"需要注入的顶层函数 = 0、引用的模块级常量 = 0"）。
 * 那边不需要任何注入，这里只转发同名别名：`SCREEN`、`buildLedger`、`topGradeOf`、`buildPack`、
 * `ledgerEvidence` 等十几处调用点与 `module.exports` 的导出名都没动。
 * 第 6 步又把**台账装配/评级**（`ledgerEvidence`/`divergenceCheck`/`buildLedger`/`topGradeOf`，213 行）
 * 并进同一个模块 —— 它们和 `evidenceGrade`/`LEDGER_DEF` 是同一件事的两半（"怎么评级"与"评级怎么装进数据包"）。 */
const Ledger = require("./picks_ledger.js");
const MC = Ledger.MC, LEDGER_DEF = Ledger.LEDGER_DEF,
  evidenceGrade = Ledger.evidenceGrade, defsConsistent = Ledger.defsConsistent,
  ledgerEvidence = Ledger.ledgerEvidence, divergenceCheck = Ledger.divergenceCheck,
  buildLedger = Ledger.buildLedger, topGradeOf = Ledger.topGradeOf;

/* ★ P2 拆分（第 4 步）：候选筛选与链强度（`SCREEN` / `chainStrengthAt` / `residualize` / `screenIC`，
 * 共 99 行）移到 `picks_screen.js`。② 需要注入的顶层函数 = 0；欠的常量里 `MC`（picks_ledger）、
 * `fitOLS`（picks_stats）、`Signals`（signals_core）都由它自己 require，**只有 `CFG` 必须注入**
 * —— 所以这里是"注入 + 同名别名"的第一处两件套都用的地方。 */
const Screen = require("./picks_screen.js");
const SCREEN = Screen.SCREEN, chainStrengthAt = Screen.chainStrengthAt,
  residualize = Screen.residualize, screenIC = Screen.screenIC,
  OPEN_GATE = Screen.OPEN_GATE, shortOpenGate = Screen.shortOpenGate;   /* 第 5 步并入（49 行，③=0） */
Screen.init(CFG);

/* ★ P2 拆分（第 5 步）：日志台账工具（`mergeDays` / `trimLegacy`，共 50 行）移到 `picks_log.js`。
 * 它们决定"回放不得覆盖实盘"与"台账不留历史字段"，是纯数据变换（② ③ 都是 0）。 */
const PicksLog = require("./picks_log.js");
const mergeDays = PicksLog.mergeDays, trimLegacy = PicksLog.trimLegacy;

/* ★ P2 拆分（第 7 步）：候选因子与 IC —— `charAt`（股性读数）/ `EXTRA_FACTORS`（19 项候选因子表）/
 * `extraFactors` / `IC_FACTORS`（6+19 因子定义）/ `verdictIC` / `factorIC` / `charCheck` / `compositeIC`，
 * 共 590 行，移到 `picks_factors.js`。
 * `--group=…` 量出「② 需要注入的顶层函数 = 2」：`panelDays` 与 `hasOHLC` 都是本模块的大函数
 * （反向 require 会成环），所以和 `CFG` 一起注入；③ 里 `fitOLS`/`statsOf`/`SCREEN` 由那边自己 require。
 * ⚠ `factorIC` 必须是 `let`：下面（memo 接线处）的 `factorIC = memoWrap("factorIC", factorIC)`
 *   仍然照旧生效，键名与"重新赋值函数声明"的语义一个都没变。组内没有互相调用（实测），
 *   所以不存在"模块内调用绕过 memo"的问题。 */
const Factors = require("./picks_factors.js");
const charAt = Factors.charAt, EXTRA_FACTORS = Factors.EXTRA_FACTORS, extraFactors = Factors.extraFactors, EXT_FORMULAS = Factors.EXT_FORMULAS,   /* ★ 阶段 B：登记表也转发（测试用它做「内置19+登记数」的结构等式；漏转发 ⇒ 一读就 TypeError，`rowOf` 此前正是漏在这类转发上） */
  IC_FACTORS = Factors.IC_FACTORS, charCheck = Factors.charCheck, compositeIC = Factors.compositeIC;
let factorIC = Factors.factorIC;
/* ⚠ `Factors.init(…)` **不在这一行**（第 10 步起）：它要注入 `hasOHLC`，而 `hasOHLC` 已搬到
 * `picks_gates.js`、在本模块里只剩 `const` 别名 ⇒ 放在这里会 **TDZ 报错**（不是运行期，是加载即炸）。
 * 现在它排在下面第 10 步的 Gates 块之后（`panelDays` 是函数声明、有提升，不受影响）。 */

/* ★ P2 拆分（第 9 步）：两个"**零注入面**"的叶子群，共 276 行、拆成两个模块 ——
 *   · `picks_tools.js`（174 行）：GC 回收点与自检（`GC_STAT`/`gcPoint`/`gcStats`）+ 门槛措辞
 *     （`gateReasonText`）+ 日志 `restampAgo` + `wfStats` + `verifyOut` + `buildText`；
 *   · `picks_admit.js`（186 行）：`indexPrimaryFor`（主基准）/ `flowInSet`（连续资金流集合）/
 *     `limitOf`（涨跌停）/ `midAdmission`（中线四条）/ `segFor`（环节强度）/ `chainFamilyOf` + 族名正则 /
 *     `suggestWeights`（逆波动率水填充）/ `autoRoute`（状态→规则）。
 * `--emit-cuts` 量出两组的「② 需要注入的顶层函数 = **0**」⇒ 只有 `CFG` 一个注入项；
 * ③/③b 的依赖（`statsOf` / `round` / `round1` / `Signals` / `maAt` / `chgNAt` / `chainStrengthAt`）各自 require。
 * 同名别名照旧生效：本模块内部的调用点与 `module.exports` 的导出名一个都没改。
 * ⚠ **顺序有要求**：下面第 8 步的 `Plans.init({…})` 要消费 `midAdmission`/`chainFamilyOf`，
 *   所以这两块必须在它**之前**（`const` 别名在那之前还没初始化就是 TDZ 报错）。 */
const Tools = require("./picks_tools.js");
const gcPoint = Tools.gcPoint, gcStats = Tools.gcStats, gateReasonText = Tools.gateReasonText,
  restampAgo = Tools.restampAgo, wfStats = Tools.wfStats, verifyOut = Tools.verifyOut, buildText = Tools.buildText;
Tools.init({ CFG: CFG });

const Admit = require("./picks_admit.js");
const indexPrimaryFor = Admit.indexPrimaryFor, flowInSet = Admit.flowInSet, limitOf = Admit.limitOf,
  midAdmission = Admit.midAdmission, segFor = Admit.segFor, chainFamilyOf = Admit.chainFamilyOf,
  suggestWeights = Admit.suggestWeights, autoRoute = Admit.autoRoute;
Admit.init({ CFG: CFG });

/* ★ P2 拆分（第 10 步）：**数据装载族 + 门槛层**，共 160 行、拆成两个模块 ——
 *   · `picks_load.js`（122 行）：`loadBars`/`loadStocks`/`loadGrades`/`loadFin`/`loadChar`/
 *     `loadCyq`/`loadIndex`/`loadSnap`/`loadFlowHist`（"给一个数据根，读一份生成数据；缺了就降级"）；
 *   · `picks_gates.js`（113 行）：`hasOHLC`/`lockedAt`/`entryOpenAt`/`gatesOf`/`passes`
 *     （"这只票**今天到底能不能买**"：硬性剔除 + 可成交性）。
 * 两组都是「② = 0」；③b 的两个符号都是**别的拆分模块**的：`flowInSet`（picks_admit）与 `limitOf`（picks_admit）——
 * 本模块已经持有它们的同名别名，所以按 `init` **注入**（注入项会被校验：漏了立刻抛，不会静默用 undefined）。
 * ⚠ **顺序有要求（又一次 TDZ）**：第 7 步的 `Factors.init(…)` 要注入 `hasOHLC`，而它现在来自下面的 Gates 块
 *   ⇒ `Factors.init` 被移到了 Gates 之后；本块又必须在第 8 步 `Plans.init({…})` 之前（它消费 `lockedAt`/`gatesOf`）。 */
const Load = require("./picks_load.js");
const loadBars = Load.loadBars, loadStocks = Load.loadStocks, loadGrades = Load.loadGrades,
  loadFin = Load.loadFin, loadChar = Load.loadChar, loadCyq = Load.loadCyq, loadIndex = Load.loadIndex,
  loadSnap = Load.loadSnap, loadFlowHist = Load.loadFlowHist;
/* 第 15 步把 `buildCtx` 并进了同一个模块（它调用的就是上面这 9 个 loader + 门槛层的 hasOHLC）——
 * 这正是"细碎/相邻叶子并入同族模块"的做法（同第 11 步的 `round2`→`picks_stats`）。 */
const buildCtx = Load.buildCtx;
Load.init({ CFG: CFG, flowInSet: flowInSet });

const Gates = require("./picks_gates.js");
const hasOHLC = Gates.hasOHLC, lockedAt = Gates.lockedAt, entryOpenAt = Gates.entryOpenAt,
  gatesOf = Gates.gatesOf, passes = Gates.passes;
Gates.init({ CFG: CFG, limitOf: limitOf });

/* ★ P2 拆分（第 11 步）：**环境层**（大盘量能 / 当日宽度 / 指数口径交叉核对，共 240 行）→ `picks_env.js`。
 *   `marketRegime`（量能状态 + 面板覆盖）、`breadthAt`（涨跌家数/中位/下跌占比 → 方向判定）、
 *   `sizeBandsOf`/`diffSmallBig`/`INDEX_NAME`/`indexContextAt`（市值分档与指数口径交叉核对）。
 * 它们回答的是同一个问题 —— **「今天该不该出手」**，而不是「买谁」（这一层错了，后面的"超额"会把
 *   "跌得少"讲成"选股有效"，见 roadmap §一百六十三）。
 * `round2` 本轮并进了**同族**的 `picks_stats.js`（取整工具），所以这里只需要注入 5 项：
 *   `CFG` / `buildCtx`（引擎，本模块自己建 ctx 兜底）/ `breadthVerdict`+`styleVerdict`（来自 picks_regime）/
 *   `limitOf`（来自 picks_admit）—— 后三个都是本模块已持有的**宿主别名**，注入会被 init 逐个校验。 */
const Env = require("./picks_env.js");
const marketRegime = Env.marketRegime, breadthAt = Env.breadthAt, sizeBandsOf = Env.sizeBandsOf,
  diffSmallBig = Env.diffSmallBig, INDEX_NAME = Env.INDEX_NAME, indexContextAt = Env.indexContextAt;
Env.init({ CFG: CFG, buildCtx: buildCtx, breadthVerdict: breadthVerdict, styleVerdict: styleVerdict, limitOf: limitOf });

/* ★ P2 拆分（第 14 步）：**打分与面板引擎族**（打分 / 口径 / 选择 / 面板，共 508 行）→ `picks_engine.js`。
 *   `scoreAt` 单票记分卡 · `varKey`/`varOf` 口径解析 · `selectTop` **选择逻辑只此一处** · `pickDay` 某日选股 ·
 *   `profileOf` 持有期档位表 · `exitOutcome` 离场归因 · `panelDays` 逐日面板（最重的一个）。
 * `--group=…` 量出「② = **0**」——**没有一个要注入的核心函数**：③b 的 15 个符号全都来自兄弟拆分模块
 *   （Stats/Admit/Gates/Screen/Factors/Track），本模块直接 require（不成环）；注入项只有 `CFG`。
 * ⚠ **顺序**：本块必须排在下面 Track / Boards / Factors / Plans 的 `init({…})` **之前** ——
 *   它们分别要注入 `profileOf`（Track/Boards/Plans）与 `panelDays`（Factors），而这些现在都是 `const` 别名（TDZ）。 */
const Engine = require("./picks_engine.js");
const scoreAt = Engine.scoreAt, varKey = Engine.varKey, varOf = Engine.varOf, selectTop = Engine.selectTop,
  pickDay = Engine.pickDay, profileOf = Engine.profileOf, exitOutcome = Engine.exitOutcome,
  panelDays = Engine.panelDays;
Engine.init({ CFG: CFG });

/* ★ P2 拆分（第 12 步）：**轨道读数族**（轨道解析 / 连榜 / 前瞻验证 / 单轨完整读数，共 210 行）→ `picks_track.js`。
 *   `trackOf`+`listFieldOf`（轨道解析）· `listDays`（**可测量**日志日）· `streaks`（连榜，含缺日语义）·
 *   `verify`（连榜档位 × 前瞻收益）· `trackMetaOf`（元信息）· `trackPack`（单轨完整读数）。
 * 它们必须是**一个模块**：连榜语义、可测量天数、验证分桶三者共用一套口径，拆开就会各自漂移
 *   （`listDays` 的"缺字段既不算入选也不算缺席"正是三处共用的判据）。
 * 「② = 1」：只借 `profileOf`（引擎的持有期口径表）⇒ 注入 `CFG` + `profileOf` 两项；
 *   ③ 的 `statsOf`/`maeOf`/`verdict`（backtest_core）与 ③b 的 `round`（picks_stats）/`verifyOut`（picks_tools）自取。 */
const Track = require("./picks_track.js");
const trackOf = Track.trackOf, listFieldOf = Track.listFieldOf, listDays = Track.listDays,
  streaks = Track.streaks, verify = Track.verify, trackMetaOf = Track.trackMetaOf, trackPack = Track.trackPack;
Track.init({ CFG: CFG, profileOf: profileOf });

/* ★ P2 拆分（第 13 步）：**作战板方案族**（短线板 / 中线板 / 两板对照 + 中线排序 A/B 记录 + 超额措辞，
 * 共 340 行）→ `picks_boards.js`。
 * 「② = 2」：`panelReport`（引擎面板）与 `profileOf`（口径表）⇒ 注入；③ 的 `MC`（picks_ledger）与
 * ③b 的 `round1`/`autoRoute`/`topGradeOf`/`buildLedger` 由本模块自己 require；`DIR` = 数据根。
 * ⚠ `shortPlan` 必须是 **`let`**（与第 7 步的 `factorIC` 同理）：EOF 处的
 *   `shortPlan = memoWrap("shortPlan", shortPlan)` 仍要重新赋值，而且**之后再补注一次**给 `picks_boards`
 *   —— 让模块内部的 `boardsPlan → shortPlan` 也走包装版（详情见文件头 ★★ 与 EOF 处的补注）。
 * ⚠ 本块必须在下面 `Plans.init({… fmtPctAny …})` **之前**（`fmtPctAny` 已改为 const 别名 ⇒ 否则 TDZ）。 */
const Boards = require("./picks_boards.js");
const midPlan = Boards.midPlan, boardsPlan = Boards.boardsPlan, fmtPctAny = Boards.fmtPctAny,
  REAL_MID_SORT = Boards.REAL_MID_SORT;
let shortPlan = Boards.shortPlan;
/* ⚠ `Boards.init(…)` **不在这一行**：它要注入 `panelReport`，而 `panelReport` 在第 15 步之后是
 * `picks_panel.js` 的 `const` 别名 ⇒ 必须排到下面 Panel 块之后（TDZ）。 */

/* ★ P2 拆分（第 15 步）：**面板与检验族**（两假设拆分面板 / 组合筛查 / 晋级检验，共 662 行）→ `picks_panel.js`。
 *   `SPLIT_H`/`SPLIT_DEFS`/`SPLIT_GROUPS`（面板口径的**唯一来源**）· `winNetOf` · `panelReport` ·
 *   `screenPortfolio` · `promotionCheck`。
 * 「② = 0」（依赖全来自兄弟模块）⇒ 注入 `CFG` + **`factorIC`** 两项；
 *   ⚠ `factorIC` 在 EOF 处被 `memoWrap` 换成包装版，而 `promotionCheck` 内部会调它 ⇒
 *   **必须两阶段注入**（这是第三个应用点：§五·5.2 的 `panelReport`、§十的 `shortPlan`）。
 * ⚠ `panelReport` / `screenPortfolio` 必须是 **`let`**：EOF 处的 `memoWrap` 仍要重新赋值（与 `factorIC`/`shortPlan` 同理）。 */
const Panel = require("./picks_panel.js");
const Promote = require("./picks_promote.js");   /* ★ 晋级检验（Panel.promotionCheck 是它的转发；依赖声明较晚 ⇒ 注入见下） */
const winNetOf = Panel.winNetOf, SPLIT_H = Panel.SPLIT_H, SPLIT_DEFS = Panel.SPLIT_DEFS,
  SPLIT_GROUPS = Panel.SPLIT_GROUPS, promotionCheck = Panel.promotionCheck;
let panelReport = Panel.panelReport, screenPortfolio = Panel.screenPortfolio;
Panel.init({ CFG: CFG, factorIC: factorIC });

Boards.init({ CFG: CFG, panelReport: panelReport, profileOf: profileOf });
Factors.init({ CFG: CFG, panelDays: panelDays, hasOHLC: hasOHLC });

/* ★ P2 拆分（第 8 步）：仓位/成本/粘性**方案族** —— `costPlan` / `shortHoldGate` / `stickyPlan` / `capPlan`，
 * 共 482 行，移到 `picks_plans.js`。
 * `--group=…` 量出「② 需要注入的顶层函数 = **11**」（本仓拆到现在最多的一次）：它们全是**引擎本体与通用小工具**
 * （`panelDays`/`panelReport`/`scoreAt` 是引擎；`selectTop`/`profileOf`/`gatesOf`/`lockedAt`/`midAdmission`/
 * `chainFamilyOf`/`round2`/`fmtPctAny` 被本模块另外十几处共用）—— 搬走它们会让"方案"模块变成引擎工具箱，
 * 所以边界取"方案搬走、引擎与通用工具留在本模块"，代价就是这一串注入。
 * ③ 里 `statsOf`（backtest_core）与 ③b 的 `round`/`round1`（picks_stats）由那边自己 require。
 * ⚠ **两阶段注入**：`panelReport` 在下面 memo 接线处被重新赋值 ⇒ 那之后要**补注一次**（拿包装版），
 *   否则方案族内部的 panelReport 调用会绕过结果级缓存（方案族在 buildPack 主路径上，丢命中＝重复算面板）。 */
const Plans = require("./picks_plans.js");
const costPlan = Plans.costPlan, shortHoldGate = Plans.shortHoldGate,
  stickyPlan = Plans.stickyPlan, capPlan = Plans.capPlan;
Plans.init({
  CFG: CFG, panelDays: panelDays, panelReport: panelReport, scoreAt: scoreAt,
  lockedAt: lockedAt, gatesOf: gatesOf, selectTop: selectTop, profileOf: profileOf,
  midAdmission: midAdmission, chainFamilyOf: chainFamilyOf, round2: round2, fmtPctAny: fmtPctAny,
});

/* ★ P2 拆分（第 16 步）：**运行入口 + 台账落盘** —— `pickBothTracks`（一日两榜的唯一入口）·
 *   `runToday` · `backfill` · `logPath`/`loadLog`/`saveLog`（台账读写）· `LOG_NAME`，共 101 行 →
 *   `picks_run.js`。它们是同一条链的四个位置：**跑一天 → 变成一条记录 → 并进台账**。
 * `--group=…` 量出「② 需要注入的顶层函数 = **0**」：③ 的 `fs`/`path`/`TZ`/`DIR` 由那边自己处理，
 *   ③b 的三项也自己 require（`mergeDays`（picks_log）· `restampAgo`（picks_tools）· `pickDay`（picks_engine））
 *   ⇒ 注入项只有 `CFG`。**绝不 require 回 picks_core**（成环 + 半成品 exports）。
 * ⚠ `LOG_NAME` 跟着搬走了（原文只被 logPath/loadLog/saveLog 用）：这里按同名别名转发，导出名不变。 */
const Run = require("./picks_run.js");
const LOG_NAME = Run.LOG_NAME, logPath = Run.logPath, loadLog = Run.loadLog, saveLog = Run.saveLog,
  pickBothTracks = Run.pickBothTracks, runToday = Run.runToday, backfill = Run.backfill;
Run.init({ CFG: CFG });

/* ★ P2 拆分（第 16 步）：**滚动前进（walk-forward）协议** —— `WF_NAME` · `wfPath` ·
 *   `loadWalkforward`/`saveWalkforward` · `wfSeries` · `walkforward` · `walkforwardAll`，共 113 行 →
 *   `picks_wf.js`（"预注册 + 滚动"那份协议就是这几个函数合起来的语义，拆开读起来就不再是它）。
 * 「② = 0」；③b 的五项自取：引擎的 `panelDays`/`profileOf`/`selectTop`、工具的 `wfStats`、
 *   作战板的 `fmtPctAny`（与 picks_panel / picks_tools 同一套做法）⇒ 注入项只有 `CFG`。
 * ⚠ **顺序**：本块必须在上面 `Boards` 块之后 —— `fmtPctAny` 现在是 `const` 别名（TDZ）。 */
const Wf = require("./picks_wf.js");
const WF_NAME = Wf.WF_NAME, wfPath = Wf.wfPath, loadWalkforward = Wf.loadWalkforward,
  saveWalkforward = Wf.saveWalkforward, wfSeries = Wf.wfSeries,
  walkforward = Wf.walkforward, walkforwardAll = Wf.walkforwardAll;
Wf.init({ CFG: CFG });

const statsOf = BT.statsOf, maeOf = BT.maeOf, verdict = BT.verdict;

/* 数据装载（缺什么就跳过什么，绝不抛）
 * ★ 优先长历史 daily_bars_long.js（服务端专用 600 收盘 + 量 + OHLC）；缺失才回退短历史，
 *   并且**必须标注** —— 短历史意味着回放面板只剩 21 个交易日，会直接改变结论强度。
 *   历史上这两点都没有：抓了 240 行只留 61 行，于是"独立样本不足"成了自设的限制。 */
/* ★ 数据文件一律**新鲜读取** —— 见 `fresh_require.js`（指纹缓存 + 为什么不能裸 require 的完整说明）。
 * 四十四轮起该实现抽成共享模块：`backtest_core` / `fetch_sectors` / `cyq_fetch` 里同样的
 * "同进程先写后读" 也都改走它（外审发现的另三处同类隐患，见 roadmap §四十四）。 */
/* ★ 装载一律走 `fresh_require.js`（指纹缓存版的新鲜读取）——
 * 实现与"为什么不能用裸 require"的完整说明都在那个文件里（单一实现，backtest/sectors/cyq 共用同一套）。
 * 这里只做转发，保持既有导出名不变（`picks_core.freshRequire/freshCacheStats/freshCacheClear`）。 */
const FR = require("../shared/fresh_require.js");
const freshRequire = FR.freshRequire;
const freshCacheStats = FR.freshCacheStats;
const freshCacheClear = FR.freshCacheClear;

/* ★ P2 拆分（第 16 步）：**结果级 memo + 内存探针** —— `MEMO`/`MEMO_SEP` · `memoCfgDigest` ·
 *   `memoCtxSig`（只认 buildCtx 产出的 ctx）· `memoWrap` · `memoStats`/`memoClear`/`memoConfig` ·
 *   `_MT`/`_mt`（`PICKS_MEMTRACE=1` 探针，量的正是同一个 MEMO 与同一份面板缓存），共 117 行 →
 *   `picks_memo.js`。「② = 0」；`FR`（数据指纹）由那边自己 require ⇒ 注入项只有 `CFG`。
 * ⚠ **顺序**：必须在下面 memo 接线处（`panelReport = memoWrap(…)` 那四行）**之前**；
 *   `memoWrap` / `_mt` 都按同名别名转发 ⇒ 接线与全部调用点一行都不用改。 */
const Memo = require("./picks_memo.js");
const memoWrap = Memo.memoWrap, memoStats = Memo.memoStats, memoClear = Memo.memoClear,
  memoConfig = Memo.memoConfig, _MT = Memo._MT, _mt = Memo._mt;
Memo.init({ CFG: CFG });

/* ★ P2 拆分（第 18 步）：**总装层**（`buildPack` 372 · `exportData` 14 · `doneDay`+`refresh` 32，共 418 行）
 *   → `picks_build.js`。三件事是一条流水线：**装配 → 写盘 → 收盘后触发**（refresh→exportData→buildPack）。
 * `--group=…` 的 ③b 报 **79** 个符号，但那是**把注释里提到的也算**（buildPack 的注释里写着
 *   backfill()/pickDay/runToday…）；本轮改用词法判据（`_p2_18_deps.js`：剥注释 + 剥字符串 + 只认值位置）
 *   重算 ⇒ **36 个符号 / 17 个模块**，全部由新模块自己 require（不 require 回本文件）。
 * ⚠ **两阶段注入的第 4 个应用点**：本模块要调 `panelReport`/`factorIC`/`screenPortfolio`/`shortPlan`，
 *   而这四个在下面 memo 接线处被 `memoWrap` 换成**包装版** ⇒ 接线之后必须再 `Build.init({…})` 一次
 *   （否则 buildPack 会绕过结果级缓存：数字仍对，但 `memoStats().hits` 不再增长）。
 * ⚠ `OUT_NAME` 跟着搬走（原文只被 exportData 用）：这里按同名别名转发，`module.exports` 的名字不变。 */
const Build = require("./picks_build.js");
const OUT_NAME = Build.OUT_NAME, buildPack = Build.buildPack, exportData = Build.exportData, refresh = Build.refresh;
Build.init({ CFG: CFG, panelReport: panelReport, factorIC: factorIC,
  screenPortfolio: screenPortfolio, shortPlan: shortPlan });

/* ---------- 结果级 memo 接线（完整说明见文件上方 memoWrap）----------
 * 只包**实测有冗余**的四个函数：探针实测（round 2）可省 ~212s / 1186s（18%）。
 * ⚠ 重新赋值函数声明是**故意的**：内部调用方（`buildPack` → `panelReport`/`shortPlan`）也必须走包装，
 *   否则最大的一块重复（shortPlan 内部那 5 次 panelReport ≈ 75s）就漏掉了。
 * 以后要加新目标，先答三个问题：
 *   ① 结果只依赖 (数据指纹, ctx, opts, CFG)？② 有没有别处**就地改**它的返回值？③ 结果能否 structuredClone？
 *   收益用 `memoStats()` 量（命中/未命中/跳过），别凭感觉加。 */
panelReport = memoWrap("panelReport", panelReport);
factorIC = memoWrap("factorIC", factorIC);
screenPortfolio = memoWrap("screenPortfolio", screenPortfolio);
shortPlan = memoWrap("shortPlan", shortPlan);

/* ★ P2 拆分（第 8 步）补注：`panelReport` 刚刚被 `memoWrap` 换成**包装版**，
 * 而 `picks_plans.js` 在第 465 行左右那次 init 里拿到的是包装**之前**的函数 ⇒ 这里补注一次，
 * 让它内部的 panelReport 调用走结果级缓存（`init` 是合并式的，只覆盖传入的键）。 */
Plans.init({ panelReport: panelReport });

/* ★ P2 拆分（第 13 步）补注：同上，而且本步**两项都要补** ——
 *   `panelReport`（shortPlan/midPlan 内部会调）与 **`shortPlan` 本身**（`boardsPlan` 内部会调）。
 *   拆分前它们是"被重新赋值的函数声明"，内部调用方读到的就是包装版；搬进模块后必须由宿主把包装版交回去，
 *   否则 `boardsPlan → shortPlan` 会绕过结果级缓存（第 8 步踩过的同一类坑）。
 *   判据：`PC.memoStats().hits` 在 `boardsPlan` 调用后必须增加（见 `_p2_13_smoke.js`）。 */
Boards.init({ panelReport: panelReport, shortPlan: shortPlan });

/* ★ P2 拆分（第 15 步）补注：`factorIC` 也被 `memoWrap` 换了包装版，而 `picks_panel.js` 与
 *   `picks_promote.js`（2026-10-03 拆出的晋级检验）内部都会调它 ⇒ 两边各补注一次。`Promote.init` 还要
 *   `statsOf`/`screenIC`/`round`/`round1`（本文件声明较晚 ⇒ 注入只能放这里，TDZ）。 */
Panel.init({ factorIC: factorIC });
Promote.init({ CFG: CFG, factorIC: factorIC, panelDays: panelDays, screenIC: screenIC, IC_FACTORS: IC_FACTORS, statsOf: statsOf, round: round, round1: round1 });

/* ★ P2 拆分（第 18 步）补注：**两阶段注入的第 4 个应用点**。`picks_build.js`（总装层）要调上面那四个
 *   被 `memoWrap` 重新赋值的函数 ⇒ 接线之后再把它交回去一次。少了这一步，`buildPack` 内部的
 *   panelReport×3 / shortPlan / screenPortfolio / factorIC 全会绕过结果级缓存（**数字仍然逐字节相同**，
 *   所以只有"耗时 + `memoStats().hits`"能发现 —— 这类静默退化必须由补注纪律挡住）。
 *   判据：`PC.memoStats().hits` 在一次 `PC.buildPack(...)` 之后必须增长（见 `_p2_18_smoke.js`）。 */
Build.init({ panelReport: panelReport, factorIC: factorIC,
  screenPortfolio: screenPortfolio, shortPlan: shortPlan });
module.exports = { CFG, runToday, pickDay, pickBothTracks, scoreAt, backfill, buildCtx, segFor, chainStrengthAt,
  loadBars, loadCyq, freshRequire, freshCacheStats, freshCacheClear, selectTop, stickyPlan, promotionCheck, capPlan, chainFamilyOf,
  loadLog, saveLog, mergeDays, logPath, streaks, listDays, verify, buildPack, buildText, exportData, refresh,
  loadStocks, loadGrades, flowInSet, LOG_NAME, OUT_NAME, trackOf, listFieldOf, trackMetaOf, trackPack, midAdmission,
  maAt, chgNAt,
  panelReport, panelDays, fitOLS, SPLIT_H, SPLIT_DEFS, marketRegime,
  MC, evidenceGrade, buildLedger, LEDGER_DEF, defsConsistent, topGradeOf,
  gatesOf, gateReasonText, breadthAt, breadthVerdict, indexContextAt, styleVerdict, regimeAdviceOf,
  exitOutcome, suggestWeights, hasOHLC, lockedAt, entryOpenAt,
  volumeStates, lerpScore, profileOf, factorIC, rankIC, IC_FACTORS, loadIndex, indexPrimaryFor,
  shortPlan, autoRoute, varKey, midPlan, boardsPlan, screenIC, SCREEN, extraFactors, EXTRA_FACTORS, EXT_FORMULAS, compositeIC, screenPortfolio, costPlan, charAt, charCheck,
  shortOpenGate, OPEN_GATE, shortHoldGate,
  walkforward, walkforwardAll, loadWalkforward, saveWalkforward, wfPath, WF_NAME, wfSeries, wfStats,
  memoStats, memoClear, memoConfig, gcStats, gcPoint };

/* ---------- CLI ---------- */
if (require.main === module) {
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**交接给 CLI 之前**。
   *   白名单是 `picks_cli` 那 26 个 + 本文件 9 个 + 全仓调用点用到的（`--only=11j3`/`--expect=`/`--group=` 这些
   *   `test_picks.js` 会传）⇒ **宁松勿严**：漏一个真标志会挡死一条选股链工作流。 */
  const KNOWN = ["--backfill", "--boards", "--cap", "--char", "--cost", "--dry", "--export", "--fade", "--ic", "--json", "--mid", "--no-cont", "--profile", "--promote", "--reexport", "--s", "--screen", "--short", "--split", "--sticky", "--streak", "--top", "--variant", "--variant-diff", "--walkforward", "--wf", "--check", "--emit-cuts", "--group", "--only", "--expect", "--pool", "--from", "--days", "--window", "--long", "--file", "--force", "--write", "--lines", "--apply", "--indep", "--agent-cmd", "--help", "-h"];
  const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/core/picks_core.js [--dry] [--export] [--reexport] [--backfill N] [--promote] [--sticky] [--only=<小节>] …（完整档位见 `--help` / picks_cli.js 抬头）"); if (_g.exit !== null) process.exit(_g.exit);
  /* ★ P2 拆分（第 19 步）：CLI 的 812 行正文已搬到 `picks_cli.js`。这里**把宿主交出去**
   *   （`main(module.exports)`），而不是让 CLI `require("./picks_core.js")` —— 后者会在层依赖图里
   *   造一个环（lint ③ / `structure_audit --check` 判红），而且拿到的是**半成品 exports**。
   *   ⚠ 入口命令一行都没变：`node src/core/picks_core.js --dry|--export|--reexport|--backfill N|…`。 */
  require("./picks_cli.js").main(module.exports);
}
