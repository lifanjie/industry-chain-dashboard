/* =============================================================================
 * picks_ledger.js — 方法论：证据分级 / 上线门槛 / 证据台账（P2 从 picks_core.js 拆出）
 *
 * 为什么单独成模块：这一节是**结论强度的机器化**——"这条结论叫什么"是手写的，
 * "它有多强"必须由数据包里的实测数字算（`evidenceGrade`），"被推翻过几次"必须留档（`LEDGER_DEF`）。
 * 它住在 6600 行的 picks_core 里时，改一条门槛要在算法堆里翻；而它本身**零依赖**
 * （不读 CFG、不读盘、不 require 任何模块）—— 用 `tools/picks_split_plan.js` 量出来"② 需要注入的顶层函数 = 0"，
 * 是整份文件里最大的一块可整段搬走的叶子（318 行）。
 *
 * 内容与顺序（顺序有意义：`MC` 是门槛表，后两者在调用期读它）：
 *   ① `MC`            门槛常量（G1–G5）与等级说明
 *   ② `LEDGER_DEF`    证据台账的定义表（每条结论的名字 / 口径 / 被推翻过几次）
 *   ③ `evidenceGrade` 由实测输入算等级（E0–E4）
 *   ④ `defsConsistent` 三档定义（top10/top30/top100）的日级配对方向是否一致（G4）
 *
 * 导出面与拆分前一致；picks_core 用同名别名转发，调用点与 `module.exports` 都不用改。
 * ==========================================================================*/
"use strict";
/* `round1` 在 picks_stats（统计工具）；台账装配要用它。*/
const Stats = require("./picks_stats.js");
const round1 = Stats.round1;

/* ============================================================================
 * 方法论：证据分级 + 上线门槛 + 证据台账
 *
 * 为什么要把"结论强度"写进代码而不是写在文档里：本会话同一个问题被推翻过两次
 * （十五→十六→十七），两次都是因为**结论先于口径检查**。文档会过期，等级若手写
 * 就会变成假话。所以等级一律由**数据包里的实测数字**算出（evidenceGrade），
 * 手写的只有"这条结论叫什么"和"它被推翻过几次"。
 *
 * E0 直觉 / E1 可算出 / E2 可回放 / E3 有超额 / E4 稳健
 * 门槛：G1 可回放 · G2 纯净对照 · G3 独立交易日 ≥60 且日级配对占优 · G4 三档一致 · G5 反例留档
 * ⚠ 按此门槛，当前所有条目都在 E1–E2：没有任何一条达到"可作买卖依据"。
 * ==========================================================================*/
const MC = {
  grades: ["E0", "E1", "E2", "E3", "E4"],
  /* 阈值是**约定**不是定律。G3 用**非重叠窗口数**而不是相邻交易日数：
   * 20 日前瞻下 60 个相邻交易日只有 3 个独立窗口，用天数当独立性指标会严重高估
   * （旧口径"≥60 天"在 20 日期限下实际只要 3 个独立窗口就能通过，这个门槛从来没诚实过）。 */
  gates: { indepWindows: 12, marketStates: 2, minDefs: 3, indepDays: 60 },
  /* 候选因子四关里的"显著"门槛（|t| ≥ 此值）。常量放这里，SCREEN 与台账共用同一份，
   * 免得"筛选说它显著、台账说它不显著"这种两处口径分叉。 */
  screenT: 2,
  levelLabel: {
    E0: "直觉（无数据）", E1: "可算出（不可回放/缺纯净口径）",
    E2: "可回放（未过门槛）", E3: "有超额（样本未跨状态）", E4: "稳健"
  },
  banned: [
    "禁止用当前快照给历史日打分后宣称优势",
    "禁止用合并 n 代替日级配对（重叠窗口会把同一段行情重复计数上万次）",
    "禁止只用 top10 名单做样本（30 日 = 300 个高度重叠的观测）",
    "禁止回填首日不做 warmup（首日会被误标成「新进」）",
    "禁止在未减自相关时使用「越长越好 / 连续越多越好」",
    "禁止在量能序列不足时做量能条件化结论",
    "禁止改窗口而不重报旧窗口结果"
  ]
};

/* 证据台账：每条结论"叫什么"是手写的，"多强"由实测数字算，"被推翻过几次"必须留档（G5）。 */
const LEDGER_DEF = [
  { id: "L1", name: "连榜越长越值得建仓", kind: "factor", refuted: true,
    source: "divergence", pick: { def: "top10", group: "hold" },
    note: "旧 v1（含股性/质量/盘子前视项）hold 超额为正，现行 v2（只用可回放项）转为负；v2 下日级配对是新进占优",
    history: [
      { round: "十五", verdict: "反向", detail: "日志口径 11 天窗口：连榜 2 天 −2.71%、3 天 −3.13% → 判「连榜越长越差」" },
      { round: "十六", verdict: "成立", detail: "扩到 21 天全池面板：连榜≥3 天超额 +3.07/+3.28/+3.32% → 改为「越久越好」" },
      { round: "十七", verdict: "已否证", detail: "加纯净口径对照：hold 由 +2.14% 变 −6.22%，优势来自前视项" }
    ] },
  { id: "L2", name: "首日上榜优于连榜（v2 现行规则）", kind: "factor", replayable: true,
    source: "current", pick: { def: "top10", group: "new" },
    note: "v2 口径下三档定义的日级配对方向是否一致见 `defsConsistent`；不一致就说明结论随截止线变化，不能算稳健",
    history: [{ round: "十七", verdict: "待验证", detail: "21 天窗口下新进占优，但 top100 平手" },
              { round: "二十", verdict: "进一步：窗口一扩就消失", detail: "扩到 130 天后 top10 变成 18:18 平手、top30 偏向新进、top100 偏向持续 —— **三档互相矛盾**，这个「优势」本身是窗口产物" }] },
  { id: "L3", name: "板块 20 日强度反转（后 20 日 强 +0.13% / 弱 +5.18%）", kind: "factor",
    source: "static",
    evidence: { replayable: true, hasPure: true, indepDays: 20, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 1 },
    note: "只用收盘价即可回放；但未做日级配对、独立交易日仅 20 天",
    history: [{ round: "十七", verdict: "待验证", detail: "强−全 后20日 −1.64%、后5日 −1.12%（板块口径）" }] },
  { id: "L4", name: "当前处于缩量状态", kind: "fact", source: "regime",
    note: "按「近 5 日均量 / 前 5 日均量」判定（趋势），当日/5 日均量只作细节",
    history: [{ round: "十七", verdict: "事实", detail: "量能峰值 / 最近 5 日均值 = 1.46 倍" }] },
  { id: "L5", name: "量能条件化选股", kind: "factor",
    source: "volume",
    note: "「缩量时该怎样选股」目前尚未实现；这里只看数据前提是否满足（由 regime 实算，不写死）",
    history: [{ round: "十七", verdict: "数据不足", detail: "需等 history/ 与 daily_bars 量能逐日积累到 ≥60 日" }] },
  { id: "L6", name: "picks-v2 整体（现行规则，只用可回放项）", kind: "factor", replayable: true,
    source: "current", pick: { def: "top10", group: "new" },
    note: "v2 现行口径下的整体表现；含超额 exc 与按退出规则持有到离场的净收益 exit.net",
    history: [{ round: "十七", verdict: "待验证", detail: "v1 的「有效」部分来自前视字段；v2 把前视项移出计分后重测" }] },
  { id: "L7", name: "用当前快照给历史日打分会伪造优势", kind: "method", replayable: true,
    source: "divergence", pick: { def: "top10", group: "hold" },
    note: "同一面板、同一天，含/不含前视项给出方向相反的结论",
    history: [{ round: "十七", verdict: "方法学结论", detail: "v1 hold +2.14% vs v2 hold 显著不同" }] },

  /* ── 十八轮：结构性修复（用户要求"直接修"的六项缺陷 + 五个缺失层） ── */
  { id: "L8", name: "v1 的量能项用了未来成交量（对齐 bug）", kind: "method", replayable: true,
    source: "static",
    evidence: { replayable: true, hasPure: true, indepDays: 21, defsConsistent: true, pairedWin: 1, pairedLose: 0, marketStates: 1 },
    note: "barsAt 把只存「序列末尾」的 v 贴在 dayIdx 结尾 → 任何 dayIdx<n−1 都返回最后一天的成交量。已修，行为仅对 dayIdx=n−1 保持不变",
    history: [{ round: "十八", verdict: "已修", detail: "实测：面板 21 天里每天的「当日量」都等于第 60 天的量（未来 20~40 天）" }] },
  { id: "L9", name: "单一记分卡（实盘 = 回放）", kind: "method", replayable: true,
    source: "current", pick: { def: "top10" },
    note: "v2 把股性/质量/盘子/资金移出计分，排序口径实盘与回放逐字相同 ⇒ 回测结论可外推",
    history: [{ round: "十八", verdict: "结构修复", detail: "v1 是三套规则并存（实盘100/回放85/纯净50），唯一能验证的不是在跑的那套" }] },
  { id: "L10", name: "成交额下限（可成交性门槛）", kind: "guard", replayable: true,
    source: "current", pick: { def: "top10", group: "new" },
    note: "可成交性约束，不是收益因子 —— 门槛的作用是「能不能买到」，不应该用收益去验证它",
    history: [{ round: "十八", verdict: "新增", detail: "v1 无任何流动性门槛，且第⑦项奖励小盘（<80亿加满）——主动把最难成交的票排到最前" }] },
  { id: "L11", name: "单一环节入选上限（组合约束）", kind: "guard", replayable: true,
    source: "current", pick: { def: "top10", group: "new" },
    note: "组合约束，不是收益因子：v1 第④项按环节加分，同一环节的票一起冲进 top10 ⇒ 集中度被当成优点在奖励；v2 在排序后加硬上限",
    history: [{ round: "十八", verdict: "新增", detail: "上限 = CFG.FILTER.maxPerSeg（约定值，非拟合参数）" }] },
  { id: "L12", name: "退出规则 + 持有期", kind: "factor", replayable: true,
    source: "current", pick: { def: "top10", group: "new" },
    note: "从次日起判定：硬止损/止盈/跌破MA20/到期；exit.net 为扣往返成本后的净收益，exit.days 为平均持有交易日",
    history: [{ round: "十八", verdict: "新增", detail: "v1 完全没有退出定义，只能算固定 N 日收益，回答不了「这笔交易怎么活下来」" }] },
  { id: "L13", name: "波动率缩放建议仓位", kind: "method", replayable: true,
    source: "static",
    evidence: { replayable: true, hasPure: false, indepDays: 0, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 1 },
    note: "逆波动率权重、单票上限 20% —— 这是**公式**不是拟合参数；未经收益验证，只作风险预算参考",
    history: [{ round: "十八", verdict: "新增", detail: "v1 无仓位概念" }] },
  { id: "L14", name: "大盘量能状态门（只标注，不硬拦）", kind: "factor", replayable: false,
    source: "static",
    evidence: { replayable: false, hasPure: true, indepDays: 0, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 1 },
    note: "缩量时在面板顶部标注「当前为缩量状态」；enforce=false —— 阈值未经验证，不据此拦单",
    history: [{ round: "十八", verdict: "新增", detail: "量能序列仅 21 天，与前瞻窗口重叠 1 天 ⇒ 无法验证，故只做标注" }] },

  /* ── 二十轮：审计发现的逻辑漏洞（都是代码事实，与样本无关） ── */
  { id: "L15", name: "残差化的两个回归量概念上冗余（chg20 ≡ prev20）", kind: "method", replayable: true,
    source: "static",
    note: "②项的 chg20 = c[dayIdx]/c[dayIdx-20]−1 与面板控制变量 prev20 **恒等**，所以「控制分数水平」已部分包含「控制已涨幅度」。",
    history: [
      { round: "二十", verdict: "已修（但我的初判过重）", detail: "我先判它是「严重共线 → 残差列无效」，实测 corr(score,prev20) 只有约 0.18 —— 因为 ② 是**分档**函数、又被 ①③④ 稀释，" +
        "线性相关并不高，旧残差并非无效。已改为先把 score 对 prev20 正交化再回归（语义更干净），并把 corr 作为诊断量输出，专门防止再次凭直觉夸大。" }
    ] },
  { id: "L16", name: "抓 240 行只留 61 行：面板长度是自设的限制", kind: "method", replayable: true,
    source: "static",
    evidence: { replayable: true, hasPure: true, indepDays: 130, indepWindows: 6, defsConsistent: true, pairedWin: 1, pairedLose: 0, marketStates: 2 },
    note: "bars_fetch.js 一直抓 210~240 行，但 pack() 只留 61 收盘 + 21 量 → 回放面板被硬限制在 21 个交易日。" +
      "methodology.md 里反复出现的「独立样本不足」「量能无法回测」全部源于这一处切片，不是数据限制。" +
      "已新增服务端专用 daily_bars_long.js（210/210），面板 21 → 130 天。",
    history: [{ round: "二十", verdict: "已修", detail: "面板 21 → 130 个交易日、对照 1.3 万 → 7.4 万股票日；量能条件化回测的数据前提随之满足" }] },

  /* ── 二十二轮：短线三件（量能条件化 / 反转变体 / 分档连续化） ── */
  { id: "L17", name: "短线反转变体 fade（②的 20 日涨幅项与 ④ 反向）", kind: "factor", replayable: true,
    source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 24, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 2, exc: 0 },
    note: "名单与 v2 只重叠 14%（等于换了条规则）。**两个半段都改善、留出段翻正**：" +
      "全样本 −0.34% → 0.00%、前半 −0.26% → −0.11%、后半（留出）−0.39% → **+0.14%**。" +
      "⚠ 但它仍不过 G6（全样本超额 0.00% 不 > 0），且反转假设本身是在**同一段行情**里发现的 —— " +
      "故只做成选项（--fade），**不默认开启**。",
    history: [{ round: "二十二", verdict: "待验证（选项）", detail: "留出段 24 个非重叠窗口、超额转正；但只有一段行情，且绝对净收益仍为负（市场下跌）" }] },
  { id: "L18", name: "分档连续化（消除阈值悬崖，默认开）", kind: "factor", replayable: true,
    source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 24, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 2, exc: -0.17 },
    note: "原分档在阈值处有跳变（位置 45→65 是 10.9 分、环节 0% 处 9 分）。连续化只插值，" +
      "**锚点值与方向全部保留、不引入新参数** —— 它消除的是人为不连续，不是加了信号。" +
      "两个半段一致改善（−0.26%→−0.11%、−0.39%→−0.20%），名单只变 27%，故**默认开启**。" +
      "⚠ 但它仍不是「有超额」（超额仍为负），只是少亏一点。",
    history: [{ round: "二十二", verdict: "已采纳（默认）", detail: "低风险：不改方向、不加参数、名单变动最小、两个半段方向一致" }] },
  { id: "L19", name: "量能条件化：缩量时规则有害、放量时微正", kind: "factor", replayable: true,
    source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 10, defsConsistent: false, pairedWin: 0, pairedLose: 0, marketStates: 3, exc: -0.63 },
    note: "按当日大盘量能状态拆开（top10 · 3 日 · 扣成本）：**缩量 30 天 超额 −0.63%**、" +
      "中性 94 天 −0.35%、**放量 21 天 +0.12%**。方向与「要结合大盘成交量」的直觉一致（差 0.75pp）。" +
      "⚠ 但缩量/放量分别只有 30/21 天 → **10/7 个非重叠窗口，低于 G3 的 12** → 尚未够格定论。",
    history: [{ round: "二十二", verdict: "待验证（方向一致）", detail: "数据前提在上轮满足，本轮首次真正做出来；样本按状态切分后仍然偏短" }] },

  /* ── 三十一轮：把选股连榜拆成短线 / 中线两条轨道 ── */
  { id: "L20", name: "选股连榜拆成短线榜 / 中线榜（排序相同、准入不同）", kind: "method", replayable: true,
    source: "static",
    note: "拆的是**记录与评估口径**，不是选股规则：两榜排序都是 v2 那 50 分（中线只有 6 个非重叠窗口，" +
      "没有证据支持换排序），差别在中线多四条**工程约束**准入（质量 A/B · 成交额 ≥2 亿 · 收盘 > MA60 · " +
      "近 5 日 ≤+25%）以及各自的期限/退出规则（1/3/5 日 · MA5 vs 5/20 日 · MA20）。" +
      "两榜今日重叠率进包（trackOverlap）——「两块板子不同」必须能被数字检验。",
    history: [
      { round: "三十一", verdict: "结构性拆分", detail: "拆之前同一份 top10 与同一张连榜表同时承担两种尺度：连榜天数在 3 日口径下已被否证、在 20 日口径下却是唯一出现正净收益的地方 —— 结论是期限相关的，混在一张表里必然被误读" }
    ] },
  { id: "L21", name: "中线准入门槛（质量/成交额/MA60/不追高）", kind: "guard", replayable: false,
    source: "current",
    note: "工程约束（「能不能拿住 20 天」），不是收益主张。质量等级与成交额来自**当前快照**（回放日走 " +
      "point-in-time 近似 / 量×价估算），所以这条门槛**在纯净口径下不可完全回放** —— 它给的是纪律，不是优势。",
    history: [
      { round: "三十一", verdict: "新增（工程约束）", detail: "与 night_core 的明日作战单共用同一份定义（CFG.MID_FILTER），不两处各写一遍" }
    ] },

  /* ── 三十二轮：股性该不该进排序（把直觉做成读数） ── */
  { id: "L22", name: "股性作为短线排序权重（v1 主张：高股性更好）", kind: "factor", replayable: true,
    source: "char",
    note: "v1 给股性 12/100 分；v2 把它移出计分，理由是 character_data 只有当前值。" +
      "本轮把股性**做成可回放的**（σ/振幅/大涨/涨停四项从本地 210 根日线逐日算，不含需要流通股本的换手项），" +
      "与存档 s30 的当日截面秩相关见 charCheck.agree.rankCorr；然后按四关检验 v1 的主张，" +
      "并报出对 ③量比 正交化后的增量 IC（防「把量比换个名字」）。方向假设固定 +1，**不许事后翻符号**。",
    history: [
      { round: "三十二", verdict: "首次可判", detail: "此前股性从未被量过：v1 用它计分但不可回放，v2 干脆不用 —— 两种做法都没有证据；本轮先解决可回放，再交给四关" }
    ] },
  /* ── 本轮（三十三）：把"默认规则该不该换"从一次性切分改成**滚动前进协议** ── */
  { id: "L23", name: "auto 短线路由优于 v2（默认排序应改成 auto）", kind: "factor", replayable: true,
    source: "walkforward",
    note: "auto 曾是本项目唯一过 G6（绝对超额 > 0）的候选：145 天面板上全样本 +0.17%、留出段 +0.40%、" +
      "三种量能状态全为正，唯一没过的是「前半段 > 0」，而它的值是 **−0.01%**。这不是被否证，是卡在" +
      "一次 50/50 切分的噪声上。本条目由**预注册的滚动协议**（CFG.WALKFORWARD）判级：规则在 frozenAt " +
      "冻结，此后只在新样本上复核，且判定用**非重叠 t**（日级 t 在 h>1 时被系统性高估）。",
    history: [
      { round: "二十五", verdict: "候选", detail: "首次测出 auto 全样本为正；因状态→规则映射取自同段数据，要求留出检验" },
      { round: "三十三", verdict: "窗口一扩就消失", detail: "长历史 210 → 400 根后，(重新对齐口径的) auto 训练段超额降到 −0.02%、非重叠 t −0.36 —— 原先的 +0.17% 是**窗口产物**，不是稳定优势" }
    ] },
  /* ── 本轮（三十三）：资金流长历史这条新信息源，实测的结论 ── */
  { id: "L24", name: "个股资金流长历史可提供新的超额信息源", kind: "method",
    /* 判级口径 = **预注册晋级判据**（与 L25 同台）：四关 + 组合层朴素 top10 + 70/30 留出段。
     * 正交化那一步属因子筛选台，但"不接入生产链"这个结论是留出段那一支给的。 */
    source: "promotion",
    note: "实测结论：**不成立（≈短期反转的代理）**。新浪 zjlrqs 其实返回全历史（实测 3789 行、回溯到 2011），" +
      "792 只 × 300 日当天即可落到 flows_long.js，日期已用涨跌幅校验（lag=0、吻合率 95.5%）。" +
      "该族因子确实过四关（在当时的 12 个候选里是第一个）且与 ③量比 独立（秩相关 0.23），" +
      "**但它与前 1 日收益的秩相关是 0.682，正交化后 3 日 IC 从 0.032 掉到 0.008** → 大部分是短期反转换了件衣服。" +
      "故不接入生产链；复现：_adv_flowic2/3/4.js。",
    history: [
      { round: "三十三", verdict: "已核实", detail: "先误得 IC 0.36（ctx.ymdOf 是自然日近似、查到未来 40 个交易日），改用真实交易日历并校验后回落到 0.032，再做正交化才发现与 rev1 重复" },
      { round: "四十一/四十二", verdict: "补充（不改结论）", detail: "把该族因子按**每日 top10、次日开盘入场**放到组合层重测：3 日净 **+0.35%**（t 3.41、两半段同号、top10/30/100 三档方向一致）、10 日净 +0.27%；但 5/10 日 t 仅 1.69/1.66、**top100 档扣成本为负**、且反方向（「提前埋伏」）净为 −0.35~−0.55% ⇒ 与 L24「IC 层是短期反转代理」并存：**排除的是「把它当因子加权」，不是「把它当持有期纪律」**；仍不接入生产链。" },
      { round: "四十三", verdict: "留出段未过 + 口径更正", detail: "①**口径更正**：flows_long 的 532 个交易日是**并集**，其中只有 **300 天**覆盖 ≥700 只（2025-06-27~2026-09-16，另 232 天来自一只末日停更的票）⇒ 本族结论的有效样本是 **300 天**，不是 532；②70/30 时间留出段：3 日档训练 +0.34%（66 窗口）/留出 +0.38%（**29 窗口**、tIndep 0.80），10 日档留出 +0.32%（8 窗口、tIndep 0.19）⇒ 按预注册判据（留出净>0 且非重叠 t≥2 且 ≥2 状态同号）**未过**。③30 个检验做 BH(q=0.10)：19 格校正后仍显著（Bonferroni 18 格）—— 多重比较**不是**这些结论的来源。结论：**不接入生产链**（预注册分支的另一支）。复现：_lead_timing.js" }
    ] },
  /* ── 本轮（三十四）：过四关的候选能不能直接当"有超额"───────────── */
  { id: "L25", name: "过了四关的候选即可进入排序（升 E3）", kind: "factor", replayable: true,
    source: "promotion",
    note: "四关（稳/显/向/本）**只是 IC 层**的门槛。本项目自己实测过「IC 正 ≠ 组合能赚」" +
      "（正 IC 可由分布中段贡献，极端头部另有动力学），所以过四关只到 E2。" +
      "本条目由**预注册的晋级判据**判级：四关通过 + 组合层（每日朴素 top10）全样本 > 0 + " +
      "留出段 > 0 且窗口 ≥12 且非重叠 t ≥2；留出段长度由 G3 的窗口数反推。",
    history: [
      { round: "三十四", verdict: "未能晋级", detail: "长历史 400 根后首次有 4 个候选过四关；补做组合层 + 留出检验后**没有一个通过** —— 其中「当日振幅@5日」的组合层显著**为负**（−0.67%、t=−4.09），正是 IC 层的边缘兑现不到头部那一档的直接证据" },
      { round: "四十四", verdict: "筹码候选的留出段已补做：未过", detail: "**筹码候选因子自身的留出段检验**（此前只有 IC 层四关、没切训练/留出）：520 天面板上 4 个筹码候选 × 各期限里，**只有「筹码·获利盘5日变化@20日」过了训练段四关**（trainIC +0.0229、t 2.75），它在留出段（240 天、12 个非重叠窗口）净 **−0.72%**、非重叠 t **−1.05**、两半段不同为正（+0.41% / −1.85%）⇒ **未过**；另外 3 个（获利比例 / 集中度 / 集中度20日变化）连**训练段**四关都没过。同轮重跑全表：训练段过四关 27 个、晋级 0 个（short 与 swing 两个 profile 一致）" }
    ] },
  /* ── 本轮（四十二）：减仓/加仓的**风控**结论（不是收益主张）───────────── */
  { id: "L26", name: "筹码「获利盘>90%」标记风险放大；均线类减仓判据不标记风险", kind: "risk",
    source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 501, marketStates: 1,
      maeSignal: -5.42, maePool: -4.56, mfeSignal: 8.21, mfePool: 6.29, exc10: 0.11, exc10t: 0.74,
      /* ★ 四十三轮：**事件簇去重 + 按股票 block bootstrap**（这是"区间可信"的前提） */
      clusterN: 10857, clusterUpN: 21320, clusterPoint: 21.14, clusterCI: [20.3, 21.6], fdrPass: true,
      threshold: 90, thresholdBest: 85, thresholdMargin: 2 },
    note: "信号后 10 日（**次日开盘**起算）：获利盘>90% 的平均 MAE **−5.42%**（全池 −4.56%）、" +
      "平均 MFE **+8.21%**（全池 +6.29%）、池内超额 +0.11%（t=0.74 ≈ 0）⇒ **双向波动同时放大，不是「看跌信号」**" +
      " ⇒ 该用的地方是**收紧仓位/止损**，不是清仓。" +
      "**顶部判别力（事件簇锚式去重后）**：顶部簇 10857 个里命中 47.9%、上涨簇 21320 个里误报 26.7%" +
      " ⇒ 判别力 **+21.1pp**，按股票 block bootstrap 2000 次的 95% 区间 **[+20.3, +21.6]pp（不含 0）**；" +
      "去重的口径是**以簇代表点为锚**（连续 570 个点：链式合并只剩 1 簇、锚式给 28 簇）——" +
      "链式会把逐日连续的上涨点串成一个簇，把误报率算成 0/792（这个坑已修，并在脚本里留了自检）。" +
      "阈值 85/90/95 三档都过校正（+21.9/+21.1/+19.7pp）、最优 85% 只高 0.8pp ⇒ 按预注册的「提升 <2pp 不改口径」维持 **90%**。" +
      "对照：收盘破 MA5 后 MAE −4.19%、破 MA20 后 −4.02%，**都比全池更浅** ⇒ 现行减仓主力" +
      "（短线 58% 靠破 MA5、中线 80% 靠破 MA20）**不标记风险**；" +
      "而「集中度发散>3pp」之后 10 日超额 +0.75%（t=8.28）⇒ 它属**持有/买入侧**信号，不该当减仓理由。" +
      "复现：_lead_timing.js（研究脚本，未接入生产链）。",
    history: [
      { round: "四十一", verdict: "待验证", detail: "顶部判别力：顶部前 44.1% vs 上涨途中 25.9%（+18.2pp、平均提前 4.2 日），是五个信号里唯一为正的；但 ±10 日窗口重叠、同票反复计入 ⇒ **有效独立样本远小于名义样本**，尚未做事件簇去重" },
      { round: "四十三", verdict: "去重后仍成立（量级略降）", detail: "事件簇锚式去重（K=20 日）：顶部簇 10857、上涨簇 21320；簇级命中 47.9% vs 误报 26.7% ⇒ 判别力 **+21.1pp**、bootstrap 95% 区间 **[20.3, 21.6]pp 不含 0**；BH(q=0.10) 也支持。**修正一条第一版的口径错误**：链式合并（与上一个点比间隔）会把逐日连续的上涨点串成 1 簇（连续 570 点 → 1 簇、代表点在第 0 天），上涨簇因此只剩每股 1 个且挤在资金流覆盖之前，误报率被算成 0 ⇒ 第一版的 +27.7pp / 456.7× 是**假象**，已作废" }
    ] },
  /* ── 本轮（四十二）：加仓时机 ───────────────────────────────────────── */
  { id: "L27", name: "首仓后看资金是否持续决定加仓；筹码收敛/缩量/浮盈都不加分", kind: "factor",
    source: "static",
    evidence: { replayable: true, hasPure: true, indepWindows: 14, defsConsistent: false,
      pairedWin: 85, pairedLose: 60, exc: 0.57, marketStates: 3,
      /* ★ 四十三轮：70/30 时间留出段（切点 2026-05-13） */
      holdoutTrain: 1.15, holdoutTest: 2.21, holdoutTestTIndep: 1.60, holdoutTestWindows: 4, holdoutPass: false },
    note: "首仓 = 资金进场起点（z≥2 且此前 10 日静默）的次日开盘；决策点 = 首仓后第 3 个交易日。" +
      "2156 个事件（756 只）：从决策点次日开盘起 10 日池内超额（**净，已扣成本 0.30%**）——「资金持续」**+0.57%** vs" +
      "「资金转弱」**−0.96%**；日级配对 145 天里「持续更好」85 天 vs 60 天（58.6%，平均差 +1.73pp）。" +
      "「筹码发散」+0.58% vs「筹码收敛」−0.56%；而**缩量整理(+0.18%)、仍站上MA20(−0.06%)、首仓后浮盈(−0.63%)** 都不加分" +
      " ⇒ 加仓的判据是「**资金还在不在**」，不是「形态好不好」。" +
      "**留出段（70/30）**：训练 +1.15%、留出 **+2.21%**，三种量能状态（缩量 +1.10 / 中性 +1.02 / 放量 +2.68）**全部为正**；" +
      "但留出段只有 **4 个非重叠 10 日窗口**（tIndep 1.60 < 2）⇒ 按预注册判据**未过**。" +
      "⚠ 等级只到 E2：**G4（三档一致）对两组对照不适用、未做**（所以 defsConsistent=false 是「未测」而不是「测出不一致」）；" +
      "留出段的 4 个窗口说明这里**是功效不足（不可判），不是被否证**（项目原则：n 不够只能说证据不足）。" +
      "复现：_lead_timing.js",
    history: [
      { round: "四十二", verdict: "待验证", detail: "「延续」（10 日内 MFE ≥+5% 且 MAE >−6%）基准率 35.3%；各状态 lift 最好 1.14×（获利盘过热）、最差 0.94×，区分度远弱于收益侧的 1.5pp 差" },
      { round: "四十三", verdict: "留出段未过（功效不足）", detail: "70/30 时间留出：训练 +1.15%（11 窗口）/ 留出 +2.21%（**4 窗口**、tIndep 1.60）；三状态同号为正但 tIndep < 2 ⇒ 停 E2、不上线。判据是预注册的（留出净>0 且非重叠 t≥2 且 ≥2 状态同号）" }
    ] },
  /* ── 本轮（三十五）：把"实测符号为负"这条稳定信息**反过来用** —— 唯一还没被量过的方向 ── */
  { id: "L34", name: "短线排序方向反了：把 ②③④ 的符号翻过来（mr1）能否转正", kind: "factor", replayable: true,
    source: "current", pick: { def: "top10", group: "new" },
    note: "动机：IC 矩阵显示 ②趋势 / ②站上MA20 / ③量比 在**全部期限**上与设计方向相反" +
      "（3 日档总分 IC −0.018、20 日档 t=−2.2 显著），④环节 在 10/20 日 IC 转正。" +
      "s1/auto 只是把这些因子的方向**消掉**，从未把「符号为负」这条稳定信息用起来；" +
      "mr1 = {①+1, ②−1, ③−1, ④−1} 就是把它反过来用（与 s1 的差别在 ④：s1 剔除、mr1 反向）。" +
      "预注册判据（_rev_mr1.js 头部写死，合取）：四关在训练段 + 留出段组合层超额 > 0 且非重叠 t ≥ 2，" +
      "切分用 CFG.PROMOTION 的 max(120, 12×h)。",
    history: [
      { round: "三十五", verdict: "**未转正**（四关过、组合层未过）", detail: "训练段 200 天（66 窗口）：IC **+0.0317**（前半 +0.0292 / 后半 +0.0341）、日级 t 3.46、|IC|≥0.02 → **四关全过**；且 IC 在 1/3/5/10/20 日**全为正**（+0.0352/+0.0284/+0.0294/+0.0238/+0.0155），与原方向的**全期限为负**正好互为镜像。留出段 120 天（**新进组口径** top10·连榜≤1，与 walkforward 同一对函数）超额 **+0.28%**、日级 t 1.15、**非重叠 t 1.09（n=34）**、两半段 −0.21%/+0.86% ⇒ G5 未过（门槛 2）→ **不转正**。技术原因：非重叠 t 远低于日级 t —— h>1 时重叠窗口把显著性高估了（与 L24 同一现象）。状态拆分：中性 +0.12% / 缩量 +0.19% / **放量 −0.49%** ⇒ 它仍是**状态规则**，不是短线规则。⚠ **口径更正**：初版用「全部 top10」（含连榜老面孔）算，得 +0.26%、非重叠 t 0.2 —— 那不是项目头条口径，数字已按新进组重算（结论不变：两者都不过 G5）。复现：node _rev_mr1.js / _rev_variants.js" },
      { round: "三十五（E）", verdict: "已挂进滚动协议（开始计时）", detail: "登记进 `CFG.WALKFORWARD.candidates`，**自带 frozenAt = 2026-09-17**（= 生成它那段面板的末日）⇒ 此后写入的每一个交易日都算**纯新样本**。首次评估：训练段 334 天 / 102 窗口、超额 −0.03%、非重叠 t −0.16；新样本 0 天 → 按协议**继续挂起**。为什么不能用留出段那 +0.28% 直接转正：那段数据在挑符号时**已被看过**，只有新样本能判。" }
    ] },
  /* ── 本轮（三十五·D）：把"翻哪个符号值多少"拆开 —— --fade 口径修不好方向 ────── */
  { id: "L35", name: "「只反 20 日涨幅」（--fade 口径）能修好方向", kind: "factor", replayable: true,
    source: "current", pick: { def: "top10", group: "new" },
    note: "假设：反 chg20 但**保留 MA20 同向**即可修好方向（MA20 是「质量过滤」、不该一起反）。" +
      "做法：四个候选**同天同池**配对（只有符号表/子项口径不同）：v2 / mr1（全反）/ fade（只反 chg20）/" +
      " fade+mr2（只保 MA20、其余全反，与 mr1 的差别**只剩 MA20 一项**）。",
    history: [
      { round: "三十五·D", verdict: "**假设被否**", detail: "单项归因（每步只加一个符号翻转，训练段 200 天 IC）：v2 −0.0228 → 只翻 chg20 **−0.0222（Δ +0.0006，几乎不动）** → 再翻 ③量比+④环节 **+0.0126（Δ +0.0347）** → 再翻 ②MA20 **+0.0317（Δ +0.0191）**。⇒ **「只反 20 日涨幅」这一步基本是空转**；真正带方向的是 ③④ 与 ②。留出段（120 天，新进组）：mr1 +0.28% vs fade+mr2 **−0.09%**，同日配对差 **−0.59%/日（t −1.74、赢 42/输 57）**；fade 单独用 +0.09%（非重叠 t 0.76）—— 即「不反 MA20」**既没保住 IC（保留 40%、且跌破 0.02 门槛）也没改善头部**，反而更差。复现：node _rev_variants.js" }
    ] },
  /* ── 本轮（一百九十六）：短线榜的**追高**暴露（用户点名"排除短线追高的隐患"）────────── */
  { id: "L36", name: "短线追高（信号日涨幅 / 隔夜跳空 / 距 MA5 偏离）不解释短线榜的负超额", kind: "guard", source: "static",
    note: "短线榜是四条轨道里**唯一没有「不追高」工程约束**的一条（中线有 CFG.MID_FILTER 四条）。口径与三组读数的实测（680 条 / 68 日）：隔夜跳空 **−0.30%、60% 低开** ⇒「晚一天买 = 追高」**不成立**；距 MA5 偏离**方向相反**；仅「信号日涨幅 ≥ +2%」一组全程同向（组合层非重叠 t **−0.77**、三档期限 −1.07/+0.39/+0.93 **符号翻转**）⇒ 证据不足，**禁止据此加门槛**（详见 docs/roadmap.md §一百九十六）。★ 真隐患是短线榜**全样本池内超额 −0.57%**（t −2.39）、最近一年六个变体全为负 ⇒ 问题是**没有正期望**。★ 已落地两件（§一百九十七）：入场**计划价不可成交**的标记（`picks_gates.entryRiskOf`，680 条里 11 条）与把该读数变成候选的 `pmom`（进走查协议，2026-09-26 冻结）。复现：node tools/chase_audit.js [--indep]",
    history: [{ round: "一百九十六", verdict: "**追高假设多数不成立；短线负超额被量出来**", detail: "680 条 / 68 日 · 隔夜跳空 −0.30%（60% 低开）· 不可成交 11 条（1.6%）· 延伸度方向相反 · 仅 chg1 ≥+2% 同向但非重叠 t −0.77 且符号翻转 ⇒ 不改任何规则。复现：node tools/chase_audit.js --indep" }] },
].concat(require("./picks_ledger_signals.js"));

/* x = { replayable, hasPure, indepDays, pairedWin, pairedLose, defsConsistent, marketStates }
 * 返回 { grade, why }。why 把**所有**未过的门槛都列出来，而不是只报第一个。 */
function evidenceGrade(x) {
  const G = MC.gates;
  if (!x) return { grade: "E0", why: "没有可用数据" };
  if (x.replayable == null) return { grade: "E0", why: "可回放性未知" };
  if (x.replayable === false) return { grade: "E1", why: "无法 point-in-time 重建（含当前快照项，G1 未过）" };
  if (!x.hasPure) return { grade: "E1", why: "缺纯净口径对照（G2 未过）" };
  const why = [];
  const days = Number(x.indepDays) || 0;
  /* G3 以**非重叠窗口数**为准；只给了天数就按 20 日期限折算，并在 why 里写清算的是什么 */
  const win = x.indepWindows != null ? Number(x.indepWindows) : Math.floor(days / 20);
  if (win < G.indepWindows) {
    why.push("非重叠窗口 " + win + " < " + G.indepWindows + "（G3；" + days + " 个交易日、按 20 日期限折算）");
  }
  if (x.defsConsistent !== true) why.push("结论对截止线不一致（G4）");
  const w = Number(x.pairedWin) || 0, l = Number(x.pairedLose) || 0;
  if (!(w > l)) why.push("日级配对未占优（G3）");
  /* ★ 相对占优 ≠ 有超额。如果被评的那一组**本身跑输当日全截面均值**，
   *   那么"它比另一组更好"说明不了任何可交易的东西 —— 曾因此把两条
   *   "新进比持续好"的结论判成 E4「稳健」，而两者的绝对超额都是负的。 */
  if (x.exc != null && !(Number(x.exc) > 0)) {
    why.push("绝对超额 " + x.exc + "% ≤ 0（比全池还差，只是「两个输家里较好的那个」）");
  }
  if (why.length) return { grade: "E2", why: "可回放，但 " + why.join("；") };
  if ((Number(x.marketStates) || 0) < G.marketStates) {
    return { grade: "E3", why: "有超额，但未跨越 " + G.marketStates + " 种量能状态（E4 未达）" };
  }
  return { grade: "E4", why: "跨窗口、跨量能状态均稳健" };
}

/* 三档定义（top10/top30/top100）的日级配对方向是否一致（G4）。
 * 任一无配对或有平手 → 不一致：结论会随截止线变化，就不能算稳健。 */
function defsConsistent(src) {
  if (!src || !src.defs) return false;
  const dirs = Object.keys(src.defs).map(k => {
    const p = src.defs[k] && src.defs[k].paired;
    if (!p) return null;
    return p.holdBetter > p.newBetter ? 1 : (p.holdBetter < p.newBetter ? -1 : 0);
  }).filter(x => x != null);
  if (dirs.length < MC.gates.minDefs) return false;
  if (dirs.indexOf(0) >= 0) return false;
  return dirs.every(x => x === dirs[0]);
}


/* 从数据包里取一条台账条目的实测输入。
 * hasPure = "是否存在可对照的第二个口径"（= 旧 v1 面板算得出来）。
 * source:
 *   "current"   → 现行 v2（评分即纯净口径，结论可直接外推）
 *   "static"    → 离线记录的实测数字（不依赖数据包）
 *   "regime"    → 大盘量能
 *   "divergence"/refuted → 双口径分歧（v2 vs v1） */
function ledgerEvidence(pack, def) {
  const sp = pack && pack.split;
  const lg = sp && !sp.error ? sp.legacy : null;
  const ev = {
    replayable: def.replayable,
    hasPure: !!(lg && lg.defs),
    indepDays: (sp && sp.panel && sp.panel.days) || 0,
    indepWindows: (sp && sp.panel && sp.panel.indepWindows) || 0,
    pairedWin: 0, pairedLose: 0,
    defsConsistent: false,
    /* 跨量能状态数：由 marketRegime 的实算给出（见 marketStatesAcross），不再写死 1 */
    marketStates: (pack && pack.regime && pack.regime.panelStates) || 1
  };
  if (def.source === "static") return Object.assign(ev, def.evidence || {});
  const pk = def.pick || {};
  const d = sp && sp.defs ? sp.defs[pk.def] : null;
  /* ★ 配对方向必须跟着**这条结论自己的假设**走：L1 假设"持续更好"、L2 假设"新进更好"。
   *   曾经一律按"持续 > 新进"判定，于是 L2 即使它自己的假设成立也永远过不了 G3
   *   —— 那等于用 A 的假设去评判 B 的证据。 */
  const wantNew = pk.group === "new";
  if (d && d.paired) {
    ev.pairedWin = wantNew ? d.paired.newBetter : d.paired.holdBetter;
    ev.pairedLose = wantNew ? d.paired.holdBetter : d.paired.newBetter;
  }
  /* 被评那一组的**绝对超额**：用来挡住"两个输家里较好的那个"被评成优势 */
  const H = sp && sp.panel ? sp.panel.mainHorizon : null;
  const grp = d && d.groups ? d.groups[pk.group || "hold"] : null;
  if (grp && H != null && grp[H]) ev.exc = grp[H].exc;
  ev.defsConsistent = defsConsistent(sp);
  return ev;
}

/* 双口径分歧检查：**旧规则 v1（含前视项）** 与 **现行 v2（只用可回放项）** 在同一天、
 * 同一分组上的差距。「前视项会伪造优势」与「连榜优势被否证」这两个结论都必须由当前数据
 * 复现，而不是写死 —— 数据一变，写死的"已否证"就成了假话。 */
function divergenceCheck(pack) {
  const sp = pack && pack.split;
  const lg = sp && !sp.error ? sp.legacy : null;
  if (!sp || sp.error || !sp.defs || !lg || !lg.defs) return { ok: false, why: "缺双口径（现行 v2 或旧 v1 面板不可用）" };
  const key = "top10";
  const H = sp.panel && sp.panel.mainHorizon;
  /* 兼容两种形状：主面板按期限分层（groups.hold[H].exc），瘦身对照面板直接平铺（groups.hold.exc） */
  const excOf = (src, k) => {
    const g = src && src.defs && src.defs[k] && src.defs[k].groups && src.defs[k].groups.hold;
    if (!g) return null;
    if (typeof g.exc === "number") return g.exc;
    const h = (src.panel && src.panel.mainHorizon) || H;
    return g[h] ? g[h].exc : null;
  };
  const A = excOf(sp, key), B = excOf(lg, key);
  if (A == null || B == null) return { ok: false, why: "缺 hold 分组数据" };
  const d = Math.abs(A - B);
  return { ok: d > 1, diff: round1(d),
    why: "现行 v2 hold 超额 " + A + "% vs 旧 v1 " + B + "%（差 " + round1(d) + " 个百分点）" };
}

/* 台账：[{ id, name, kind, grade, why, note, history }]，grade 全部由实测数字算出 */
function buildLedger(pack) {
  return LEDGER_DEF.map(def => {
    let grade, why;
    const dv = (def.refuted || def.source === "divergence") ? divergenceCheck(pack) : null;
    if (def.refuted) {
      if (!dv.ok) {
        /* 否证依据本身也可能不成立 —— 实测：v1 的前视优势在 20 日口径下差 6.11pp（远大于阈值），
         * 但在 3 日口径下只差 0.92pp。**结论是 horizon 相关的**，不能换口径后照旧宣称"已否证"。 */
        const r = evidenceGrade(ledgerEvidence(pack, def));
        grade = "否证依据失效";
        why = "原先的否证依据在当前口径下不可复现（" + dv.why + "）→ 该结论既未被支持也未被否证，" +
          "需在当前 profile 下重测；" + r.why;
      } else {
        grade = "已否证";
        why = "优势在纯净口径下反转 —— " + dv.why +
          "（独立交易日 " + ((pack && pack.split && pack.split.panel && pack.split.panel.days) || 0) +
          " < " + MC.gates.indepDays + "，市场层面仍未定论，但产生该结论的证据不成立）";
      }
    } else if (def.kind === "guard") {
      /* 工程约束（可成交性下限、组合上限）：它们的主张是"能不能成交/会不会过度集中"，
       * 不是"能不能赚钱" —— 套 E0–E4 与配对检验都不合适，如实标成工程约束。 */
      grade = "工程约束";
      why = def.note || "可成交性 / 组合约束，不做收益主张";
    } else if (def.kind === "risk") {
      /* 风控结论：可回放、也有全池对照，但**主张是"风险/回撤怎么变"而不是"收益更高"**。
       * 套 E0–E4 会把"双向波动同时放大"误读成"有超额"（筹码获利盘>90% 就是这种：
       * 10 日超额 +0.11%、t=0.74 ≈ 0，但 MAE/MFE 都明显大于全池）——
       * 与"工程约束"同理，单独成一类；等级照样由**实测数字**决定。
       * ★ 四十三轮起再加一条硬要求：**判别力的区间必须不含 0**（clusterCI[0] > 0）。
       * 原因是"股票日"样本会把重叠窗口重复计入（实测：上涨点 361671 → 锚式去重后 21320 簇，17.0×），
       * 只用窗口数 ≥12 就发"风控结论"，等于把名义样本当独立样本 —— 那正是本项目反复踩的坑。
       * 注：去重必须是**锚式**（与簇代表点比间隔）。链式合并会把逐日连续的点串成一个簇，
       * 上涨簇会退化成"每股 1 个、且落在资金流覆盖之前"，误报率被算成 0 —— 第一版就是这么错的。 */
      const ev = Object.assign(ledgerEvidence(pack, def), def.evidence || {});
      const ci = Array.isArray(ev.clusterCI) ? ev.clusterCI : null;
      const okBase = ev.replayable === true && ev.hasPure === true &&
        Number(ev.indepWindows) >= MC.gates.indepWindows;
      const okCI = !!ci && Number(ci[0]) > 0 && Number(ev.clusterN) >= 200;
      const ok = okBase && okCI;
      grade = ok ? "风控结论" : "风控（证据不足）";
      why = (ok ? "可回放 + 有全池对照 + 非重叠窗口 ≥" + MC.gates.indepWindows +
        " + **事件簇去重后判别力区间不含 0**（簇数 " + ev.clusterN + "、区间 [" + ci[0] + ", " + ci[1] + "]pp）；"
        : "证据不足（" + (!okBase ? "缺可回放/对照/窗口数" : "判别力区间含 0 或簇数 <200") + "）；") +
        (def.note || "");
    } else if (def.kind === "method") {
      /* 方法学条目不是收益主张，套 E0–E4 没有意义：
       * 有双口径分歧可复现的 → 方法学结论；否则就是**已核实的代码事实**。 */
      if (dv) {
        grade = dv.ok ? "方法学结论" : "分歧不可复现";
        why = dv.why;
      } else { grade = "已核实"; why = def.note || "已核实的代码事实"; }
    } else if (def.source === "char") {
      /* 股性条目：等级由 **charCheck 的实测**算出（四关的合取 + 正交化后的增量），不手写。
       * 四关是"可用"的下限，不是"有超额"；所以这里最高只给到 E2 ——
       * 要往上是组合层与留出检验的事，不是把因子重新命名一遍就能拿到的。 */
      const cc = pack && pack.charCheck;
      if (!cc || cc.error) { grade = "数据不可用"; why = (cc && cc.error) || "charCheck 未生成（面板或 OHLC 缺失）"; }
      else {
        const V = cc.verdict || {};
        const m = (cc.byH || {})[3] || (cc.byH || {})[1] || null;
        const agree = (cc.agree || {}).rankCorr;
        const orth = cc.ortho ? "；对 " + (cc.ortho.on || "③量比") + " 正交化后 ic=" + cc.ortho.icResid +
          "（t=" + cc.ortho.tResid + "），当日截面秩相关仅 " + cc.ortho.corrWith + "（**不是重复计分**）" : "";
        if (V.pass) {
          grade = "E2";
          why = "可回放版股性在 " + (V.passList || []).join("/") + " 日过了四关（稳/显/向/本），" +
            "但**尚未做组合层与留出检验** → 仍不能被当成收益依据；排序里保持 0 分。" + orth;
        } else if (V.opposite && m && m.sameSign === true && Math.abs(m.t == null ? 0 : m.t) >= MC.screenT) {
          grade = "已否证";
          why = "可回放版股性的方向与 **v1 主张（高股性更好）相反**，且两半段同号、|t| ≥ " + MC.screenT +
            " → 该主张不只是在旧口径下无法验证，**方向就是反的**" + orth +
            "。⚠ 不允许把符号翻过来当新因子（换方向＝换假设，要用另一段样本重测）。";
        } else {
          grade = "E2";
          why = "可回放（G1/G2 过：可回放版与存档 s30 的秩相关 " + agree + "），但四关未过：" +
            (V.fails || []).join("／") + orth + " → 排序里保持 0 分。" +
            (V.opposite ? "方向与 v1 主张相反且不显著、两半段反号 → 既不能给正权重，也不能翻符号当新因子。" : "");
        }
      }
    } else if (def.source === "promotion") {
      /* 晋级条目：等级由**组合层 + 留出检验的实测**算出，不手写。
       * 「有候选过四关」不等于「有候选能用」—— 必须两层都过才给 E3。 */
      const pm = pack && pack.promotion;
      if (!pm || pm.error) { grade = "数据不可用"; why = (pm && pm.error) || "promotion 未生成"; }
      else if (pm.tested === 0) {
        grade = "E2";
        why = "当前**没有候选过四关** → 晋级层没有检验对象（先把四关做出来，再谈组合层）。";
      } else if (pm.promoted > 0) {
        grade = "E3";
        why = "**" + pm.promoted + " 个候选走通三层**（四关 → 组合层 → 留出检验）：" +
          (pm.promotedList || []).join("；") + " → 可立为 E3 候选；仍须在新样本上滚动复核后才谈得上进排序。";
      } else {
        grade = "E2";
        why = pm.tested + " 个候选过了四关，但**" + pm.promoted + " 个走通组合层 + 留出检验**；" +
          "未过原因：" + Object.keys(pm.reasons || {}).map(k => k + " × " + pm.reasons[k]).join("、") +
          " → 继续停在 E2，不许当收益依据。";
      }
    } else if (def.source === "walkforward") {
      /* 滚动前进条目：等级由**预注册判据的实测**算出，不手写。
       * 「冻结后尚无新样本」必须如实停在 E2 —— 那不是"被否证"，也不是"通过"。 */
      const wf = pack && pack.walkforward;
      if (!wf || wf.error) { grade = "数据不可用"; why = (wf && wf.error) || "walkforward 未生成"; }
      else if (!wf.fresh || wf.fresh.days === 0) {
        grade = "E2";
        why = "判据已预注册并冻结（" + ((wf.protocol || {}).frozenAt || "?") + "），但冻结后**尚无新样本** → " +
          "按项目原则挂起（**不转正**）。训练段（新进口径）：超额 " + wf.train.mean + "%、非重叠 t " +
          wf.train.tIndep + "（n=" + wf.train.nIndep + "）→ 可回放，但 " +
          (wf.train.mean > 0 ? "仍不足以推翻现行默认" : "**未能转正**") + "。";
      } else if (wf.passed) {
        grade = "E3";
        why = "新样本过全部预注册判据（窗口 " + wf.fresh.windows + " ≥ " + (wf.protocol || {}).minWindows +
          "、超额 " + wf.fresh.mean + "%、非重叠 t " + wf.fresh.tIndep + " ≥ " + (wf.protocol || {}).minTIndep +
          "）→ **建议**把默认排序改为 " + wf.variant + "（仍需一次人工提交）";
      } else {
        grade = "E2";
        why = "可回放、已有新样本但未过判据：" + wf.reason;
      }
    } else if (def.source === "regime") {
      const rg = pack && pack.regime;
      if (!rg || rg.error || !rg.state || rg.state === "未知") { grade = "数据不可用"; why = (rg && rg.error) || "量能状态未知"; }
      else { grade = "事实"; why = "量能状态「" + rg.state + "」（近 5 日/前 5 日 = " + rg.trendRatio + "），序列覆盖 " + rg.volDays + " 日"; }
    } else if (def.source === "volume") {
      const rg = pack && pack.regime;
      if (!rg || rg.error) { grade = "数据不可用"; why = (rg && rg.error) || "量能数据不可用"; }
      else if (!rg.canBacktest) {
        grade = "E1";
        why = "量能覆盖面板仅 " + (rg.overlapDays || 0) + " 天 → 条件化回测的数据前提未满足";
      } else {
        grade = "E2";
        why = "数据前提**已满足**（覆盖面板 " + rg.overlapDays + " 天、跨越 " + rg.panelStates +
          " 种量能状态），但**尚未实现条件化回测** → 只能算算得出，不能当结论";
      }
    } else {
      const ev = ledgerEvidence(pack, def);
      if (!ev.hasPure && def.source !== "static") { grade = "数据不可用"; why = "面板或纯净口径不可用"; }
      else { const r = evidenceGrade(ev); grade = r.grade; why = r.why; }
    }
    return { id: def.id, name: def.name, kind: def.kind, grade: grade, why: why,
      note: def.note, history: def.history || [] };
  });
}

/* 全页最高等级：只统计 E0–E4，跳过「已否证 / 事实 / 数据不可用」 */
function topGradeOf(ledger) {
  let best = null;
  (ledger || []).forEach(e => {
    const i = MC.grades.indexOf(e.grade);
    if (i < 0) return;
    if (!best || i > MC.grades.indexOf(best.grade)) best = { grade: e.grade, why: e.why, name: e.name };
  });
  return best || { grade: "—", why: "没有可评级条目" };
}

module.exports = { MC, LEDGER_DEF, evidenceGrade, defsConsistent, ledgerEvidence, divergenceCheck, buildLedger, topGradeOf };
