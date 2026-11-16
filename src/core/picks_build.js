/* =============================================================================
 * picks_build.js — **总装层**：把「日志 + ctx」装配成数据包，并负责写盘与收盘后自动跑
 *                  （P2 第 18 步从 picks_core.js 拆出，418 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `buildPack(log, ctx, opts)`  唯一的「数据包装配」函数（372 行）：逐日证据 → tracks/boards/ic/leftside…
 *   `exportData(dir, opts)`      把 buildPack 的结果经 `buildText` 写成 `picks_data.js`
 *   `doneDay` + `refresh(dir, opts)`  收盘后自动跑（server.js 调用；守卫与 history_export.refresh 同款）
 *
 * 为什么合成一族：这三件事是**一条流水线**的三个位置 —— 装配 → 写盘 → 定时触发；
 *   `refresh` 内部就调 `exportData`，`exportData` 内部就调 `buildPack`。
 * `--group=…` 的 ③b 报了 **79** 个符号，但那是**注释里提到也算**（buildPack 的注释里写着
 *   backfill()/pickDay/runToday…）。本模块的 require 表由 `archive/dev-scripts/_p2_18_deps.js`
 *   用**词法判据**（剥注释 + 剥字符串 + 只认「值位置」）重算 ⇒ **36 个符号 / 17 个模块**。
 *
 * ★★ 依赖注入（5 项，**两阶段注入的第 4 个应用点**）：`CFG` + 四个**被 `memoWrap` 重新赋值**的函数
 *   （`panelReport` / `factorIC` / `screenPortfolio` / `shortPlan`）。它们是本模块最重的输入：
 *   `buildPack` 一次要调 panelReport×3 + shortPlan + midPlan + … —— 拿到**未包装**的那份就等于
 *   把结果级缓存整块绕开（数字仍对，但 `test_picks` 会从 ~11 分钟涨回 ~19 分钟，
 *   且 `memoStats().hits` 不再增长）。宿主在 memo 接线**之后**再 init 一次（见 picks_core 的接线处）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
/* `DIR` = 数据/台账目录（不是仓库根）；`OUT_NAME` 随本模块一起搬来（原文只被 exportData 用），
 * 宿主仍按同名别名转发 ⇒ 导出名不变。 */
const DIR = require("../../data_root.js").DATA;
const TZ = require("../shared/tz.js");
const OUT_NAME = "picks_data.js";

/* ── 兄弟模块（③b 的全部符号，词法判据后只剩这些；**绝不 require 回 picks_core**）── */
const Boards = require("./picks_boards.js");
const boardsPlan = Boards.boardsPlan, midPlan = Boards.midPlan;
const Engine = require("./picks_engine.js");
const panelDays = Engine.panelDays;
const Env = require("./picks_env.js");
const marketRegime = Env.marketRegime;
const Factors = require("./picks_factors.js");
const charCheck = Factors.charCheck;
const Ledger = require("./picks_ledger.js");
const MC = Ledger.MC, buildLedger = Ledger.buildLedger, evidenceGrade = Ledger.evidenceGrade,
  topGradeOf = Ledger.topGradeOf;
const Load = require("./picks_load.js");
const buildCtx = Load.buildCtx;
const Memo = require("./picks_memo.js");
const _MT = Memo._MT, _mt = Memo._mt;
const Panel = require("./picks_panel.js");
const promotionCheck = Panel.promotionCheck;
const PicksLog = require("./picks_log.js");
const mergeDays = PicksLog.mergeDays, trimLegacy = PicksLog.trimLegacy;
const Plans = require("./picks_plans.js");
const capPlan = Plans.capPlan, costPlan = Plans.costPlan, shortHoldGate = Plans.shortHoldGate,
  stickyPlan = Plans.stickyPlan;
const Run = require("./picks_run.js");
const loadLog = Run.loadLog, runToday = Run.runToday, saveLog = Run.saveLog;
const Screen = require("./picks_screen.js");
const screenIC = Screen.screenIC, shortOpenGate = Screen.shortOpenGate;
const Stats = require("./picks_stats.js");
const round1 = Stats.round1;
const Tools = require("./picks_tools.js");
const buildText = Tools.buildText, gcPoint = Tools.gcPoint;
const Track = require("./picks_track.js");
const streaks = Track.streaks, trackMetaOf = Track.trackMetaOf, trackPack = Track.trackPack;
const Wf = require("./picks_wf.js");
const walkforwardAll = Wf.walkforwardAll;
const RowStore = require("./rowstore.js");   /* L5-B2：列存落盘/内存的清理入口 */

/* 注入项（由宿主 picks_core.js 提供；名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null, panelReport = null, factorIC = null, screenPortfolio = null, shortPlan = null;
const REQUIRED = ["CFG", "panelReport", "factorIC", "screenPortfolio", "shortPlan"];
const depValue = { CFG: () => CFG, panelReport: () => panelReport, factorIC: () => factorIC,
  screenPortfolio: () => screenPortfolio, shortPlan: () => shortPlan };
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  if (deps.panelReport) panelReport = deps.panelReport;
  if (deps.factorIC) factorIC = deps.factorIC;
  if (deps.screenPortfolio) screenPortfolio = deps.screenPortfolio;
  if (deps.shortPlan) shortPlan = deps.shortPlan;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_build.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init；memo 接线后还要补注四个被包装的函数）");
  return module.exports;
}

/* 只读探针（给烟测/守卫用）：证明**两阶段注入真的生效** —— 里面的四个函数必须是宿主在 memo
 * 接线**之后**交回来的**包装版**（`!== picks_panel/picks_factors/picks_boards` 里那个原件）。
 * 与 picks_panel 的 `injected()` 同一套做法：这种「绑定对不对」的问题只能靠探针，不能靠感觉。 */
function injected() {
  return { CFG: CFG, panelReport: panelReport, factorIC: factorIC,
    screenPortfolio: screenPortfolio, shortPlan: shortPlan };
}
function buildPack(log, ctx, opts) {
  const o = opts || {};
  _mt("buildPack 开始", ctx);
  const days = (log.days || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  /* ★ 只统计**当前规则**下、且索引仍可解析的日志日。
   *   ① 规则改版后旧回放日不会自动重算（rule 字段）→ 排除。
   *   ② K 线长度：**向后延长历史不改动尾部**，而 verify 用 `i = (n-1) - ago` 反推索引，
   *      所以 n 更小的旧记录在新数据上仍指向同一个交易日 —— 只要 ago 没越界。
   *      旧规则要求 `d.n === ctx.n`，那是为「21 → 130 根」那次写的，把"因子定义变过"
   *      误表达成了"n 必须相等"；本轮长历史 210 → 400 会让**全部既有日志日**被误弃，
   *      所以必须放宽。真正失效的天仍由下面三条挡住（n 反而更长 / 末根日期超前 / ago 越界）。
   *      真正的定义约束是 dayIdx ≥ POS_WIN-1，由 backfill() 与 panelDays() 各自保证。
   *   被排除的天数写进 pack.excludedDays，由界面明确告知，不静默丢弃。 */
  const wfLastYmd = String((ctx.meta && ctx.meta.last) || "").slice(0, 10);
  const dayWhy = d => {
    if (d.rule && d.rule !== CFG.rule) return "规则已退休";
    if (d.n && d.n > ctx.n) return "K 线长度已变（" + d.n + " → " + ctx.n + "，旧记录用的是更长的历史，索引不可信）";
    if (d.barsLast && wfLastYmd && String(d.barsLast).slice(0, 10) > wfLastYmd) {
      return "K 线末根日期晚于当前缓存（" + String(d.barsLast).slice(0, 10) + " → " + wfLastYmd + "）";
    }
    const all = [].concat(d.picks || [], d.picksMid || []);
    if (all.some(p => p && p.ago != null && p.ago > ctx.n - 1)) return "索引越界（ago > n−1）";
    return null;
  };
  const dayOk = d => dayWhy(d) == null;
  const curDays = days.filter(dayOk);
  const excludedDays = days.filter(d => !dayOk(d))
    .map(d => ({ date: d.date, rule: d.rule || null, n: d.n || null, bf: !!d.bf, flowOk: !!d.flowOk,
      why: dayWhy(d) }));
  const today = days.length ? days[days.length - 1] : null;
  const pack = {
    meta: {
      gen: TZ.isoLocal(), rule: CFG.rule, top: CFG.top, logDays: days.length,
      barsLast: ctx && ctx.meta ? ctx.meta.last : null, barsN: ctx ? ctx.n : null,
      barsSource: (ctx && ctx.barsSource) || null, barsLong: !!(ctx && ctx.barsLong),
      horizons: o.horizons || CFG.horizons, minSample: CFG.minSample,
      scorecard: "picks-v2（只用可回放项，满分 " + CFG.MAX2 + "）",
      /* 两榜的**操作口径**由 meta.tracks 携带（每条都是实测/约定值，不是描述） */
      tracks: CFG.TRACK_ORDER.map(k => trackMetaOf(k)),
      /* 兼容字段：基础退出规则（= CFG.HOLD）。两榜各自的规则见 meta.tracks[*].exitRule */
      exitRule: CFG.HOLD.maxDays + " 日内：硬止损 " + CFG.HOLD.stopPct + "% / 止盈 +" + CFG.HOLD.takePct +
        "% / 收盘跌破 MA" + CFG.HOLD.maExit + " / 到期平仓",
      roundTripCostPct: round1(CFG.roundTripCostPct),
      limitations: [
        "质量门槛（剔除 D）与股性下限用**当前快照**评估历史日 → 门槛层仍有前视偏差；计分层已无前视项",
        "股票池为当下池 → 存在幸存者偏差",
        "成交额下限在回放里只有成交量数据覆盖的交易日能评估 → 覆盖率见 coverage，覆盖不到的交易日该门槛整体跳过",
        "连榜是入选记录，不构成收益预测",
        /* ★ 本轮新增：拆榜本身带来的一条新局限，必须和两榜一起读 */
        "短线榜与中线榜的**排序是同一套 v2**（中线窗口不足，没有证据换排序）→ 两榜的差别只在准入与评估口径，" +
        "不是「两条都被验证过的策略」",
        "中线榜的准入四条（质量 A/B · 成交额 ≥2 亿 · 收盘 > MA60 · 近 5 日 ≤+25%）是**工程约束**（" +
        "回答「能不能拿住 20 天」），不是收益主张；回放日的质量走 point-in-time 近似、成交额由量×价估算"
      ].concat(ctx && ctx.calendarExact === false
        /* 没有真实交易日历时必须显性降级：此时 PIT 分级的截止线是自然日近似，会偏晚 */
        ? ["日期映射走**自然日回退**（" + (ctx.calendarNote || "缺 DATES_LONG") + "）"]
        : [])
    },
    days: days.map(d => ({ date: d.date, n: (d.picks || []).length, nMid: Array.isArray(d.picksMid) ? d.picksMid.length : null,
      bf: !!d.bf, flowOk: !!d.flowOk, rule: d.rule || null, capFam: d.capFam === true })),
    /* 日志里可能混着旧规则的记录（规则改版后，历史回放日不会自动重算）——
     * 不披露就等于让两套规则的入选记录混在一起被当成一套来读。 */
    logRules: days.reduce((a, d) => { const k = d.rule || "未标记"; a[k] = (a[k] || 0) + 1; return a; }, {}),
    /* ★ 组合约束粒度的混合情况：开关一翻，日志里就会同时存在两套准入的记录。
     * 实测两者名单重叠 99.5%+，所以**不因此丢弃历史**（那会把连榜/验证全清零），
     * 但必须让读的人知道混了 —— 与 bf/flowOk 的披露口径一致。 */
    capFamMix: days.reduce((a, d) => { const k = (d.capFam === true) ? "按族(新)" : "按精确环节(旧)"; a[k] = (a[k] || 0) + 1; return a; }, {}),
    excludedDays: excludedDays
  };
  /* ── 两条轨道各打一份包（连榜 / 验证 / 今日清单 / 组合 / 证据等级都各算各的）──
   * 顶层字段保留为**短线**那一份：老字段名（today/badges/streak/verify/portfolio）语义不变，
   * 老数据包读者与老测试不会因为拆榜而读到不一样的东西。 */
  const tShort = trackPack(curDays, ctx, "short", o);
  const tMid = trackPack(curDays, ctx, "mid", o);
  _mt("trackPack ×2", ctx);
  pack.tracks = { short: tShort, mid: tMid };
  pack.trackOrder = CFG.TRACK_ORDER.slice();
  /* 两榜实测重叠率：「两块板子不同」必须能被数字检验（与 night_data 同一口径） */
  pack.trackOverlap = (function () {
    const a = (tShort.today && tShort.today.picks) || [];
    const b = (tMid.today && tMid.today.picks) || [];
    const set = {}; a.forEach(p => { set[p.code] = 1; });
    const both = b.filter(p => set[p.code]).length;
    return { shortN: a.length, midN: b.length, both: both,
      pct: b.length ? Math.round(both / b.length * 100) : null,
      note: "两榜排序相同 → 重叠率就是「中线准入把它们分开了多少」的直接读数；" +
        "0% 或 100% 都要能解释（100% = 准入没起作用，0% = 过滤器把候选全换了）" };
  })();
  /* ★ 顶层**不再复制**两榜的内容：同一份名单在包里出现两次 = 两个真相源（改一处忘一处
   * 就会分叉），而且 today/streak/verify 各占 8KB 上下。只保留 badges 作为
   * 「代码 → 短线连榜天数」的便捷索引（0.1KB，主表徽章用它）。 */
  pack.badges = tShort.badges;
  /* 两假设拆分：面板口径（样本远大于上面的日志口径）。失败不影响主包 —— 面板只是附加证据。
   * ★ 必须同时给两个口径：A 现行规则（含股性/质量/盘子这些**当前快照**项）、B 纯净口径（只留可回放项）。
   *   实测两者结论相反 —— A 里"连榜越长越好"来自前视项污染，B 里新进反而更好。
   *   只给 A 会重犯"拿前视数据自我表扬"的错误；只给 B 又隐瞒了线上规则的真实构成。 */
  try {
    if (ctx && !ctx.error) {
      /* ★ 只在这条路径上开启面板缓存（见 panelDays 里的说明）：一次导出要算十来份不同面板，
       *   实测每份 6–7s（空载）⇒ 不缓存要多花 1 分钟以上。缓存挂在 ctx 上、下面 finally 里清掉。
       *   ⚠ 2026-09-25 起缓存是 **Map + LRU 上限**（CFG.PANEL_CACHE_MAX，默认 2 份）：
       *   面板一份 234–273MB，无上限时十来份同时驻留 ~2.5GB —— 那是默认堆 OOM 的主因。 */
      ctx._panelCache = new Map();
      _mt("面板缓存已开", ctx);
      /* raw + halves 都要：raw 用于与变体做**名单重叠率**（重叠高=微调，接近 0=换了规则），
       * halves 用于留出检验。两者算完就从包里删掉 —— 它们只是诊断的中间量。 */
      const A = panelReport(ctx, Object.assign({}, o, { raw: true, halves: true }));
      pack.split = A;
      /* ★ 面板/报告这类重对象在**一次调用结束、结果已聚合成小对象**之后就该回收：
       *   没带 `--expose-gc` 时是空操作；带了呢，压力线以下也不收（见 gcPoint 注释）。 */
      gcPoint("panelReport:auto");
      _mt("panelReport auto/short", ctx);
      if (!A.error) {
        /* 旧 v1 口径（含前视项）只作**对照** —— 它是"已否证"与"前视项伪造优势"两条结论的复现依据。
         * 只保留对照表与分歧检查真正要用的字段：整份面板会让数据包翻倍，没必要。 */
        const B = panelReport(ctx, Object.assign({}, o, { legacy: true }));
        if (!B.error) pack.split.legacy = trimLegacy(B);
        gcPoint("panelReport:legacy");
        _mt("panelReport legacy", ctx);
        /* 另一个 profile 只留头条：用来对照"换个期限，结论是否一样"。
         * ★ 顺便复用同一份完整面板给中线作战板 —— 中线板需要的 exitDist/byRegime 会被
         *   trimLegacy 剥掉，所以必须留下未瘦身的 S 自己用（省掉一次 4 秒的面板重算）。 */
        const otherKey = CFG.profile === "short" ? "swing" : "short";
        const S = panelReport(ctx, Object.assign({}, o, { profile: otherKey, halves: true }));
        if (!S.error) pack.split.otherProfile = trimLegacy(S);
        gcPoint("panelReport:" + otherKey);
        _mt("panelReport " + otherKey, ctx);
        /* ★ 「只做短线」作战板：把短线这个操作习惯需要的东西压成一屏（含排序变体的实测判据） */
        try { pack.shortPlan = shortPlan(ctx, o, A); }
        catch (e2) { pack.shortPlan = { error: "短线作战板失败：" + e2.message }; }
        gcPoint("shortPlan");
        _mt("shortPlan", ctx);
        /* ★ 中线作战板：结构相同、**证据等级完全不同**（6 个窗口 → 不可判） */
        try { pack.midPlan = midPlan(ctx, o, (otherKey === "swing" ? S : A)); }
        catch (e3) { pack.midPlan = { error: "中线作战板失败：" + e3.message }; }
        gcPoint("midPlan");
        _mt("midPlan", ctx);
        /* ★ 两板对照 + 「期限 × 状态」路由表 + 解释 */
        try { pack.boards = boardsPlan(ctx, o, pack.shortPlan, pack.midPlan); }
        catch (e4) { pack.boards = { error: "两板对照失败：" + e4.message }; }
        _mt("boards", ctx);
        /* ★ 滚动前进评估（预注册协议）：与 shortPlan 共用同一份 auto 面板（panelDays memo 命中），
         *   所以这一步几乎不增加耗时。只评估，不改默认值。 */
        try {
          const all = walkforwardAll(ctx, o);
          /* 包内两份：主候选（= auto）+ 全部候选（界面并排）。★ 每条不带 `protocol`（与顶层那份
           * 逐字节相同的 5.9KB × 每条）：理由与判据见 `test_presets_integrity` 的「包不变量」节。 */
          pack.walkforward = all[0];
          pack.walkforwardAll = all.map(x => ({ date: x.date, variant: x.variant, frozenAt: x.frozenAt,
            mainH: x.mainH, train: x.train, fresh: x.fresh, passed: x.passed, reason: x.reason,
            note: x.note, candidateNote: x.candidateNote }));
        }
        catch (e5) { pack.walkforward = { error: "滚动前进评估失败：" + e5.message }; }
        gcPoint("walkforward");
        _mt("walkforward", ctx);
        /* ★ 左侧「预挂单」清单进包（第三十六轮）：右侧记分卡结构上买不到低位（②③ 奖励"转折已发生"），
         *   所以左侧另给一份**观察池 + 预告 + 预挂限价**。算法住在 leftside_core.js
         *   （与 CLI、收盘链同一份实现，不在这里重写规则）。
         *   ⚠ 它**不参与排序**，也不改任何默认值：这一块的全部价值是"入场价"（实测转折日开盘
         *   仅高于前收盘 0.37%），实测无已验证超额（净 +0.07%/3日、t≈1.9、三段反号）。
         *   失败不影响主包 —— 与 promotion/charCheck 同一套兜底写法。 */
        try {
          const LS = require("./leftside_core.js");
          const LSout = LS.compute(ctx);
          pack.leftside = LS.trim(LSout, 20);
          /* ★ N342：顺手记一笔「近 N 日留痕」（`side_recent`）—— 传**未裁剪**的 LSout：
           *   `trim` 只留 top 30，普涨日会把真实规模截掉，而留痕要的是真实名单。
           *   留痕是附加物，写失败不影响主包；★ N348 起**不再静默** —— 它是侧别推送的唯一输入，吞掉就等于「这一天没生成信号」而无人知晓。 */
          try { require("./side_recent.js").update(o.dir || DIR, LSout); } catch (e6s) { console.log("[side] 侧别留痕写入失败（这一天的建仓信号推送会没有输入）：" + e6s.message); }
          /* 左侧历史复盘（前瞻收益验证）进包：三策略对照页要用（与短线/中线 verify 并排）。
           * 传 panelDays 避免 leftside_core 反向 require picks_core（此时仍在加载 → 拿到空导出）。 */
          pack.leftside.verify = LS.verify(ctx, { horizons: [3, 5, 10] }, panelDays);
        } catch (e6) { pack.leftside = { error: "左侧清单生成失败：" + e6.message }; }
        gcPoint("leftside");
        _mt("leftside", ctx);
        /* ★ 短线「新开仓」量能状态纪律（2026-09-25 用户确认转为纪律）：
         *   纯计算、不依赖面板，所以放在最外层的 try 里也不会拖慢；失败只影响这一小块。
         *   它**不改分数、不改名单、不改门槛** —— 只回答"今天该不该照这份短线名单新开仓"。 */
        try { pack.shortGate = shortOpenGate(ctx); }
        catch (e7) { pack.shortGate = { error: "短线开仓闸门计算失败：" + e7.message }; }
        /* 诊断中间量不进包：raw（逐日名单，几十 KB）与 halves（前后半段原始分组）。
         * 两块作战板已经把要用的部分抽成标量了，留着只是白占体积。 */
        Object.keys(A.defs || {}).forEach(k => { delete A.defs[k].halves; });
      }
      delete A.raw;                 // 诊断中间量，不进数据包
    } else pack.split = { error: "无日线上下文" };
  }
  catch (e) { pack.split = { error: "面板计算失败：" + e.message }; }
  /* ★ 面板缓存必须在离开这段后立刻释放：400 根下一份面板约 80MB，
   *   留在 ctx 上会让每个 ctx 都拖着几百 MB（实测测试进程因此 OOM）。 */
  finally { if (ctx) ctx._panelCache = null; RowStore.cleanup(); }
  /* 面板缓存刚被丢掉 —— 这是本函数里最大的一块垃圾，正好卡在安全点上收一次 */
  gcPoint("panelCache:released");
  _mt("面板缓存已释放", ctx);
  /* 量能区间跟着面板走：marketStates 要**实算**面板跨越了几种量能状态，不能写死 */
  try {
    pack.regime = marketRegime(o.dir, ctx, {
      start: pack.split && pack.split.panel ? pack.split.panel.start : null,
      end: pack.split && pack.split.panel ? pack.split.panel.end : null
    });
  }
  catch (e) { pack.regime = { error: "量能计算失败：" + e.message }; }

  /* 因子 × 期限 IC 矩阵：回答"哪个因子配哪个期限"（尺度匹配原则）。
   * 单独跑一次面板（期限集合 [1,3,5,10,20] 比 profile 的 [1,3,5] 宽，复用不了）。
   * 这是附加证据，失败不影响主包。 */
  try {
    pack.ic = (ctx && !ctx.error) ? factorIC(ctx, Object.assign({}, o, { horizons: [1, 3, 5, 10, 20] }))
      : { error: "无日线上下文" };
  }
  catch (e) { pack.ic = { error: "IC 计算失败：" + e.message }; }
  gcPoint("factorIC");
  _mt("factorIC", ctx);

  /* 候选因子筛选（"还能不能优化"的直接答案）：单因子四关 + **组合层**。
   * 组合层必须单独跑一次面板（只要 1/3/5 日）—— 它是唯一能回答"选出来的票能不能赚"的一步。 */
  try {
    if (pack.ic && !pack.ic.error) {
      /* ★ 顺序很重要：**先筛选（要用全部期限与全部候选）**，再瘦身。反了会筛出残缺结果。 */
      const sc = screenIC(pack.ic, {});
      const candN = Object.keys(pack.ic.candidates || {}).length;
      const pf = screenPortfolio(ctx, { horizons: [1, 3, 5] });
      gcPoint("screenPortfolio");
      _mt("screenPortfolio", ctx);
      /* ★ 股性专项：在**剥掉 candidates 之前**算，否则还得再跑一次面板。
       * 输入只有可回放的东西 + 今日短线榜的代码（用于量隐性暴露）。 */
      try {
        pack.charCheck = charCheck(ctx, Object.assign({}, o, { mainH: 3 }), pack.ic, sc,
          { picks: (tShort.today && tShort.today.picks ? tShort.today.picks.map(p => p.code) : []) });
      } catch (e) { pack.charCheck = { error: "股性专项失败：" + e.message }; }
      /* ★ 晋级检验：**先切分后选因子** —— 四关只在训练段上算、组合层只在留出段上评。
       *   所以它自己会重算训练段的 IC（用 dayRange 在**同一份面板**上筛日子，不重算面板），
       *   不能复用 pack.ic（那是全面板的，拿它选因子就等于用留出段挑因子）。 */
      try {
        const pr = promotionCheck(ctx, Object.assign({}, o, { days: null, ic: null }));
        pack.promotion = pr.error ? { error: pr.error } : {
          tested: pr.tested, promoted: pr.promoted, promotedList: pr.promotedList,
          reasons: pr.reasons, cost: pr.cost, topN: pr.topN, params: pr.params,
          panel: pr.panel, verdict: pr.verdict, note: pr.note,
          infeasible: pr.infeasible, allInfeasible: pr.allInfeasible,
          byHorizon: (pr.byHorizon || []).map(x => ({ h: x.h, holdoutDays: x.holdoutDays,
            trainDays: x.trainDays, trainWin: x.trainWin, trainPassed: x.trainPassed,
            infeasible: x.infeasible || null })),
          rows: pr.rows.map(r => ({ key: r.key, label: r.label, h: r.h, sign: r.sign,
            trainIC: r.trainIC, hold: r.hold, hold1: r.hold1, hold2: r.hold2,
            needWindows: r.needWindows, needWindowsRaw: r.needWindowsRaw,
            needUnreachable: r.needUnreachable, needDays: r.needDays, needBars: r.needBars,
            pass: r.pass, miss: r.miss }))
        };
      } catch (e) { pack.promotion = { error: "晋级检验失败：" + e.message }; }
      gcPoint("promotionCheck");
      _mt("promotionCheck", ctx);
      /* ★ 候选因子的逐格明细**不进数据包**：界面要的是"有没有过关的、最强的是谁"，
       * 那由 icScreen.promising（前 5 条）承载；完整 11×5 明细在
       * `node picks_core.js --screen`。留着它会让包超预算，而它并没有多告诉界面什么。 */
      delete pack.ic.candidates;
      /* 记分卡因子的逐格也瘦一次：只留界面真的会渲染的字段。
       * 丢掉的是 qTop/qBottom（只用于算 spread，界面不显示）、posRate、icStd、edgeMed ——
       * 它们仍在 `--ic` / `--screen` 的打印里，只是不进首屏数据包。 */
      const KEEP = ["ic", "t", "sameSign", "h1", "h2", "indep", "verdict", "aligned",
        "edge", "spread", "spreadMed", "spreadStd", "spreadT",
        /* 非重叠口径：判定该看的一列，必须随包进界面 */
        "nIndep", "tIndep", "edgeIndepT"];
      Object.keys(pack.ic.factors || {}).forEach(k => {
        const byH = pack.ic.factors[k].byH;
        Object.keys(byH).forEach(h => {
          const c = byH[h], o2 = {};
          KEEP.forEach(f => { if (c[f] !== undefined) o2[f] = c[f]; });
          byH[h] = o2;
        });
      });
      pack.icScreen = {
        cost: sc.cost, cands: candN,
        passed: sc.passed.length,
        passedList: sc.passed.slice(0, 6).map(r => r.label + " @" + r.h + "日"),
        promising: sc.promising.slice(0, 5).map(r => ({ label: r.label, h: r.h, ic: r.ic, t: r.t,
          h1: r.h1, h2: r.h2, edge: r.edge, stable: r.stable, sig: r.sig, aligned: r.aligned })),
        portfolio: pf.error ? { error: pf.error } : {
          topN: pf.topN, keys: pf.keys.length,
          rows: pf.rows.map(r => ({ h: r.h, full: r.full, h1: r.h1, h2: r.h2,
            bothPositive: r.bothPositive, sameSign: r.sameSign })),
          note: pf.note
        },
        note: "先看四关（两半段同号 + |t|≥2 + 方向一致 + 价差≥成本），再看**组合层**：" +
          "IC 正不代表选出的票能赚；任何一格只在一半样本上成立就是状态赌注，不是因子。"
      };
    } else pack.icScreen = { error: "IC 不可用，无法筛选" };
  } catch (e) { pack.icScreen = { error: "因子筛选失败：" + e.message }; }

  /* 成本侧作战计划（换手率 + 最优持有期曲线）：承接因子筛选"全部卡在成本"的结论。
   * `exitDays` 复用主面板的退出模拟，省掉一次 4 秒的面板重算。 */
  try {
    const exD = (pack.split && !pack.split.error && pack.split.defs && pack.split.defs.top10)
      ? pack.split.defs.top10.groups["new"].exit.days : null;
    const cp = costPlan(ctx, Object.assign({}, o, { exitDays: exD }));
    pack.costPlan = cp.error ? { error: cp.error } : {
      topN: cp.topN, cost: cp.cost, days: cp.days,
      turnover: cp.turnover, rows: cp.rows, verdict: cp.verdict, note: cp.note
    };
    /* ★ 短线「持有纪律」：依据全部来自上面这份 `cp`（同一批入选股票日），口径不另写一份。
     *   放进这个 try 里是因为 `costPlan` 才是它的输入 —— 放别处会算两次 4 秒的面板。 */
    try { pack.shortHoldGate = shortHoldGate(cp); }
    catch (e8) { pack.shortHoldGate = { error: "短线持有纪律计算失败：" + e8.message }; }
  } catch (e) { pack.costPlan = { error: "成本侧计算失败：" + e.message }; }
  gcPoint("costPlan");
  _mt("costPlan", ctx);

  /* 换手粘性实验（意见书 P1-2）：只测量、不改默认。
   * 与 costPlan 共用同一批面板日（panelDays memo 命中），所以边际耗时很低。 */
  try {
    const sk = stickyPlan(ctx, o);
    pack.stickyPlan = sk.error ? { error: sk.error } : {
      topN: sk.topN, mainH: sk.mainH, band: sk.band, cost: sk.cost, panelDays: sk.panelDays,
      params: sk.params, base: sk.base, sticky: sk.sticky, effect: sk.effect,
      pass: sk.pass, biteBand: sk.biteBand, verdict: sk.verdict, caveat: sk.caveat,
      sweep: sk.sweep, sweepNote: sk.sweepNote, note: sk.note
    };
  } catch (e) { pack.stickyPlan = { error: "粘性实验计算失败：" + e.message }; }
  gcPoint("stickyPlan");
  _mt("stickyPlan", ctx);

  /* 组合约束粒度 A/B（审计 D2 的处置）：两条轨道各量一次，供界面显示"该不该开"。
   * ⚠ 只把**标量**放进包：`base`/`family` 里带着 `picks`/`daily`/`famMax` 三个逐日数组
   *   （535 天 × 10 只），整份塞进包会把 picks_data.js 从 139KB 顶到 373KB（实测）。 */
  try {
    const sc = s => ({
      avgChanged: s.avgChanged, noChangeDays: s.noChangeDays, impliedHold: s.impliedHold,
      costPerDayList: s.costPerDayList, concHist: s.concHist, concDays: s.concDays,
      concMax: s.concMax, days: s.days, exc: s.exc, t: s.t, h1: s.h1, h2: s.h2,
      nIndep: s.nIndep, tIndep: s.tIndep, net: s.net
    });
    const pick = cp => cp.error ? { error: cp.error } : {
      track: cp.track, topN: cp.topN, mainH: cp.mainH, panelDays: cp.panelDays, cap: cp.cap,
      concThreshold: cp.concThreshold, conc: cp.conc, list: cp.list, pair: cp.pair,
      base: sc(cp.base), family: sc(cp.family), pass: cp.pass, verdict: cp.verdict, note: cp.note
    };
    pack.capPlan = { now: CFG.FILTER.capByFamily === true,
      short: pick(capPlan(ctx, Object.assign({}, o))),
      mid: pick(capPlan(ctx, Object.assign({}, o, { track: "mid" }))) };
  } catch (e) { pack.capPlan = { error: "组合约束 A/B 失败：" + e.message }; }
  gcPoint("capPlan");
  _mt("capPlan", ctx);

  /* 输入可用性台账：回答"哪些输入现在可回放、哪些根本不可回放"。
   * 这是**证据前提**不是信号 —— 前端只显示，选股与预警都不消费它。
   * 少了它，读者会默认"面板里没出现的因子就是没用的"，而真相是"它们还没被存档，无从验证"。 */
  try {
    const SA = require("./sentiment_ledger.js");     /* 工程化 P8：见上 */
    pack.inputLedger = SA.inputLedger(o.dir || DIR);
  } catch (e) { pack.inputLedger = { error: "sentiment_ledger.js 未找到：" + e.message }; }

  /* 方法论：证据台账 + 等级。**必须放在 split / regime 之后** —— 等级由它们的实测数字推出，
   * 手写等级会随时间变成假话（这正是本会话两次翻案的根因）。 */
  pack.ledger = buildLedger(pack);
  _mt("buildLedger", ctx);
  pack.meta.indepDays = (pack.split && pack.split.panel && pack.split.panel.days) || 0;
  pack.meta.pureIndepDays = (pack.split && pack.split.legacy && pack.split.legacy.panel && pack.split.legacy.panel.days) || 0;
  pack.meta.gates = MC.gates;
  pack.meta.topGrade = topGradeOf(pack.ledger);
  /* 日志口径那一节也要标等级：独立交易日 = 真正贡献了成熟前瞻样本的天数，不是日志天数。
   * ★ 两榜各标各的：中线准入把标的换掉之后，成熟样本天数与短线**不是同一个数**。 */
  const hasPure = !!(pack.split && pack.split.legacy);
  CFG.TRACK_ORDER.forEach(k => {
    const t = pack.tracks[k];
    t.verifyLevel = evidenceGrade({
      replayable: true, hasPure: hasPure,
      indepDays: (t.verify.sample && t.verify.sample.maturedDays) || 0,
      defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 1
    });
  });
  pack.verifyLevel = pack.tracks.short.verifyLevel;   // 兼容字段
  const tg = pack.meta.topGrade;  pack.meta.limitations.push("本页所有可评级结论当前最高只到 " + tg.grade + " 级（" +
    (MC.levelLabel[tg.grade] || "—") + "）；要到「有超额」需过 G3：独立交易日 ≥ " + MC.gates.indepDays +
    " 且日级配对占优 → 不构成买卖依据");
  if (_MT) { try { const v8 = require("v8"); console.log("[mt] pack 本体≈" + Math.round(v8.serialize(pack).length / 1048576) + "MB"); } catch (e) { } }
  /* 峰值 RSS：只打印、不改数值；比 PICKS_MEMTRACE 便宜（不 serialize 面板），可常驻生产 unit。 */
  if (process.env.PICKS_MEMPEAK === "1") console.log("[mt] peak RSS " + Math.round(process.resourceUsage().maxRSS / 1024) + "MB（maxRSS）");
  return pack;
}
function exportData(dir, opts) {
  const o = opts || {};
  try {
    const ctx = o.ctx || buildCtx(dir, o);
    if (ctx.error) return { saved: false, error: ctx.error };
    const log = loadLog(dir);
    fs.writeFileSync(path.join(dir || DIR, OUT_NAME), buildText(buildPack(log, ctx, Object.assign({}, o, { dir: dir || DIR }))), "utf8");
    const last = log.days.length ? log.days[log.days.length - 1] : null;
    return { saved: true, path: path.join(dir || DIR, OUT_NAME), days: log.days.length,
      picks: last ? (last.picks || []).length : 0,
      picksMid: last ? (last.picksMid || []).length : 0,
      bytes: fs.statSync(path.join(dir || DIR, OUT_NAME)).size };
  } catch (e) { return { saved: false, error: e.message }; }
}
/* ---------- 收盘后自动跑（server.js 调用；守卫与 history_export.refresh 同款） ---------- */
let doneDay = null;
function refresh(dir, opts) {
  const o = opts || {};
  const now = (o.now instanceof Date) ? o.now : new Date();   /* ★ 时钟可注入（套件在凌晨跑不许被 15:05 守卫判红；生产调用方不传 ⇒ 行为一字不变） */
  const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  if (!o.force) {
    if (now.getHours() * 60 + now.getMinutes() < 15 * 60 + 5) return { saved: false, reason: "未到收盘时间" };
    if (doneDay === day) return { saved: false, reason: "当天已生成" };
  }
  try {
    const ctx = buildCtx(dir, o);
    if (ctx.error) return { saved: false, reason: ctx.error };
    const r = runToday(ctx, o);
    if (r.error) return { saved: false, reason: r.error };
    const log = loadLog(dir);
    /* ★ 2026-10-09：**当日只有"回填行"时必须重跑**。`mergeDays` 的规则是实盘(`bf:false`)不被回填(`bf:true`)覆盖，
     *   所以"已有那行"若是回填的，光看日期就跳过 ⇒ 这一天**永远**拿不到实盘行：
     *   落盘的 picks_data 会缺 `snapTs`，`snapFreshness` 对它**判不了陈旧**（实测 77 天全是 `bf=true`、`snapTs=""`）。
     *   ⚠ 判据看 `bf` 那一行本身，不是日期；实盘行仍在时照旧跳过（幂等不变）。 */
    const prev = (log.days || []).filter(d => d.date === r.date).slice(-1)[0] || null;
    if (prev && prev.bf !== true && !o.force) return { saved: false, reason: "当天已写入（" + r.date + "）" };
    log.days = mergeDays(log.days, [r], ctx);
    const s = saveLog(dir, log, ctx);
    const e = exportData(dir, { ctx: ctx });
    doneDay = day;
    return { saved: true, date: r.date, picks: r.picks.length, picksMid: (r.picksMid || []).length,
      overlap: (function () { const s = {}; (r.picks || []).forEach(p => { s[p.code] = 1; });
        const b = (r.picksMid || []).filter(p => s[p.code]).length;
        return (r.picksMid || []).length ? Math.round(b / r.picksMid.length * 100) : null; })(),
      flowOk: r.flowOk, logDays: s.days,
      streak3: streaks(log.days, { current: true, rule: CFG.rule }).filter(x => x.streak >= 3).length,
      streak3Mid: streaks(log.days, { current: true, listField: CFG.TRACKS.mid.listField, rule: CFG.rule }).filter(x => x.streak >= 3).length,
      bytes: e.bytes || 0, path: e.path };
  } catch (e) { return { saved: false, error: e.message }; }
}

module.exports = { init, injected, OUT_NAME, buildPack, exportData, refresh };
