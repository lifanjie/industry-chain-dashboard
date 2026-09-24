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
const TZ = require("./tz.js");
const Signals = require("./signals_core.js");
const BT = require("./backtest_core.js");        // 只用它的统计函数，保证口径一致

const DIR = __dirname;
const LOG_NAME = "picks_log.json";
const OUT_NAME = "picks_data.js";

const CFG = {
  top: 10,                 // 每日入选只数
  keepDays: 180,           // 日志最多保留多少个日次（超出裁最旧）
  horizons: [1, 3, 5, 10, 20],
  minSample: 20,           // 低于此样本量 → 结论标"样本不足"
  winThreshold: 0.5,       // 与 backtest_core 同口径：收益 >0.5% 才算有效上涨
  rule: "picks-v2",
  /* ── v2 记分卡：**只用可回放项**，满分 50 ──────────────────────────────
   * v1 的结构性缺陷是"实盘 100 / 回放 85 / 纯净 50"三套规则并存，而唯一能验证的
   * 那套不是你在跑的那套。v2 把排序口径统一成这一套：实盘与回放逐字相同。
   * 原 ⑤股性12 ⑥质量12 ⑦盘子11 ⑧资金15 **全部退出计分**，降级为门槛/标签。 */
  W2: { pos: 14, trend: 14, vol: 12, chain: 10 },
  /* ①（位置）的区间窗口。必须**固定**：曾经用 min(61, n)，于是 dayIdx=20 的日子实际是
   * "21 日区间位"、dayIdx=60 才是 61 日 —— 同一天内部一致，但因子定义在样本内漂移，
   * "实盘与回放逐字同一套"在定义层面就不成立了。不足 POS_WIN 根的日子直接从面板剔除。 */
  POS_WIN: 61,
  /* ── 门槛层：每一项都必须声明"回放能否真的评估到" ───────────────────── */
  FILTER: {
    amountMinYi: 1.0,    // 当日成交额下限（亿）：可成交性。长历史落地后回放全覆盖
    maxPerSeg: 2,        // 单一环节最多入选只数：组合约束，回放同样生效
    /* ★ 上限的**粒度**开关（**本轮已按实测翻为默认开**）。
     * 背景（对抗式审计 D2）：`maxPerSeg` 是按**精确环节串**计的，而同一产业链在 presets 里
     * 被拆成了多个子环节名 —— `游戏-研发/发行` | `游戏-平台/运营`、`电池 | 电池/组件 | 电池/电芯` …
     * ⇒ 一条产业链可以占 2+2 = 4 个名额。实测最坏一天 top10 里 4 只（40%）属于「游戏」，
     *   全样本 3.4% 的交易日突破「每产业链 2 只」的意图。
     *
     * 打开后：上限改按**产业链族名**（环节名到第一个分隔符为止）计，**两条规则同时生效**
     * （精确环节上限永远在，合族只是再加一层，不会放松任何已存在的约束）。
     *
     * ★ 为什么默认开：`node picks_core.js --cap` 在同一面板上做的同日同池配对实测 ——
     *   短线轨：族级 ≥3 只的天数 **18 → 0**、单日最坏 4 → 2；名单重叠 **99.6%**（502/520 天逐只相同，
     *           最坏一天只换 2 只）；换手 8.35 → 8.34；全样本超额 +0.24% → +0.24%；
     *           同日配对差 **0.00%/日（t=0.22）**。
     *   中线轨：族级 ≥3 只的天数 **21 → 0**、最坏 4 → 2；名单重叠 **99.5%**；
     *           超额 +0.38% → +0.39%；配对差 **+0.01%/日（t=0.42）**。
     *   ⇒ 降集中度**没有付出可测的收益代价**，且改动是外科式的（≤2 只/天）。
     * ⚠ 回退只有一行：把这里改回 `false`。日志每天记 `capFam`，所以两套规则混在同一份日志里
     *   时是**看得见**的（`pack.capFamMix` 披露）。 */
    capByFamily: true,
    /* 科创板(688/689)排除：无科创板交易权限，短线/中线两榜都不出 688/689。
     * board 由代码前缀判定（688/689），回放与实盘同样成立（不引入前视）。 */
    excludeStar: true,
    /* 盘子**不做门槛**（大盘股最好成交，把它当门槛会静默砍掉近两成池子），只做风格标签 */
    sizeBandsYi: [300, 80]
    /* 股性下限**已降级为标签**：character_data 只有当前值 → 它只能实盘生效，
     * 也就意味着"回测里没有、实盘里有"，正是刚修掉的那类缺陷。s30 仍然展示，不再过滤。 */
  },
  /* ── 成本（单边）：往返 = 2×(滑点+佣金) + 印花税 = 0.30% ── */
  COST: { slip: 0.001, commission: 0.00025, stamp: 0.0005 },
  /* ── 明确的退出规则（从**次日**开始判定，避免前视） ── */
  HOLD: { maxDays: 20, maExit: 20, stopPct: -8, takePct: 25 },
  WEIGHT_CAP: 0.20,        // 单票建议仓位上限（不足 n×cap≥100% 时自动抬到 1/n）
  /* ── 评估 profile ─────────────────────────────────────────────────────
   * 用户做**短线**，所以默认 profile = short。两个 profile 只影响**评估**
   * （期限、退出规则、胜率口径），不影响排序（排序永远是 v2 那 50 分）。
   *
   * 短线退出规则取 5 日档是**折中，不是网格最优**：实测越短成本占比越高
   * （成本/毛：波段 39% → 5 日 102% → 3 日 175% → 1 日 341%），
   * 5 日档是"仍算短线、但成本拖累最小"的一档。挑最优档就是过拟合。
   * 这些数字都是**约定**，可用 --hold 覆盖。 */
  profile: "short",
  PROFILES: {
    swing: { horizons: [5, 20], mainH: 20, hold: { maxDays: 20, maExit: 20, stopPct: -8, takePct: 25 },
      label: "中线（5/20 日 · 20 日档退出）" },
    short: { horizons: [1, 3, 5], mainH: 3, hold: { maxDays: 5, maExit: 5, stopPct: -4, takePct: 8 },
      label: "短线（1/3/5 日 · 5 日档退出）" }
  },
  /* 用户把它叫"中线"，代码里叫 swing（波段）——同一个东西，加个别名免得两个词分叉 */
  PROFILE_ALIAS: { mid: "swing", "中线": "swing", "短线": "short" },

  /* ── 两条轨道：短线 / 中线 ────────────────────────────────────────────────
   * 需求："把选股连榜拆分成短线和中线"。
   *
   * 为什么必须拆：同一份"每日 top10 + 连榜"被同时当短线名单与中线名单用，而两者的
   * **评估口径（1/3/5 日 vs 5/20 日）、退出规则（MA5 vs MA20）、成本/天（0.11% vs 0.04%）**
   * 都不同；连榜的含义本身也是**期限相关**的（3 日口径下"连榜越长越好"已否证，
   * 20 日口径下持续组是唯一出现正净收益的地方）。混在一张表里 = 把两种尺度读成同一件事。
   *
   * 拆法：**排序不动，分野在准入**。
   *   ① 排序：两榜都是 v2 那 50 分。中线只有 6 个非重叠窗口 → 没有证据支持换排序
   *      （见 boardsPlan 的"无证据支持任何改动"）。
   *   ② 准入：中线额外要求 质量 A/B · 成交额 ≥ 2 亿 · 收盘 > MA60 · 近 5 日 ≤ +25%。
   *      这四条是**工程约束**（"能不能拿住 20 天"），不是收益主张。
   *   ③ 评估：每榜带自己的 profile（期限/退出规则），连榜与验证各算各的。
   * 实测两榜重叠 ≈ 10%（1/10）——"两块板子不同"是能被数字检验的，不是口号。
   *
   * ⚠ track 只影响**准入与评估**，不影响打分：`scoreAt` 完全不看 track，
   *   因此"实盘与回放逐字同一套打分"这条性质对两榜都成立。
   * listField 就是日志里的字段名：短线沿用 `picks`（老日志直接读得懂），中线是 `picksMid`。 */
  TRACKS: {
    short: { key: "short", label: "短线", listField: "picks", profile: "short", midFilter: false },
    mid: { key: "mid", label: "中线", listField: "picksMid", profile: "swing", midFilter: true }
  },
  TRACK_ORDER: ["short", "mid"],
  /* 中线准入过滤器（与 night_core.js 共用同一份定义，不两处各写一遍）。
   * ⚠ 这四条是**工程约束**：它们回答"能不能拿住 20 天"，不是"能不能赚钱"。 */
  MID_FILTER: {
    grades: ["A", "B"],    // 质量 A/B：20 日持有对财报风险更敏感
    amountMinYi: 2.0,      // 成交额 ≥ 2 亿：中线仓位更大，1 亿的流动性门槛太松
    aboveMa60: true,       // 收盘 > MA60：中期结构未破
    maxChg5Pct: 25,        // 近 5 日涨幅 ≤ 25%：不追高
    sameRanking: true,     // 与短线**同一套 v2 排序**：中线窗口不足，没有证据改排序
    /* 独立中线排序（实验，默认 off，见 中线独立策略设计.md）：
     *   off   = 与短线同 v2（现行）
     *   dev60 = 中线改按「距 MA60 偏离」从深到浅排序（中期均值回归），并停用"收盘>MA60"约束。
     * 依据：20 日口径 dev60 IC −0.061、t=−3.9 显著、方向一致、有效价差 −0.83% > 成本 0.30%（四关过）；
     * 而 v2 总分在 20 日 IC −0.021（反向）。⚠ 组合层+留出尚未过（需 ~1000 根长历史）→ 默认 off、只作实验。 */
    independentSort: "off" // "off" | "dev60"
  },
  /* ── 股性（可回放版）─────────────────────────────────────────────────────
   * 公式与 character_fetch.js 的 K 线版**同一套**：
   *   s = σ(日涨跌幅) × 3 + 平均振幅 × 1.5 + 平均换手 × 0.8 + 大涨(≥7%) × 2 + 涨停(≥9.5%) × 3
   * 但这里只取**能从本地日线算出来的四项**，换手率那一项明确不取 ——
   * 它需要流通股本，而我们只有"当前" fcap，用当前股数去算历史换手，
   * 正是本项目禁止的那件事（"用当前快照给历史日打分"）。实测：四项与 character_data
   * 存档 s30 的 rank 相关 **0.989**（n=792）→ 去掉换手项不改变排序。
   * 窗口固定 30 日（= s30 的定义），不做窗口搜索（那就是过拟合）。
   * ⚠ OHLC 缺失（短历史回退）时该因子**缺席**（返回 null），不给 0 —— 给 0 会变成"很安静"的假读数。 */
  CHAR: {
    win: 30, win60: 60,
    bigPct: 7, limitPct: 9.5,
    W_SIGMA: 3, W_AMP: 1.5, W_BIG: 2, W_LU: 3,
    turnoverIncluded: false,
    formula: "σ×3 + 平均振幅×1.5 + 大涨(≥7%)×2 + 涨停(≥9.5%)×3（不含换手项）"
  },
  /* ── 排序变体（默认 v2）─────────────────────────────────────────────────
   * 用户明确"只做短线"。但把 profile 设成 short **只改了评估口径，没改排序** ——
   * 排序仍是那 50 分，而 IC 矩阵实测：50 分里 38 分是 20–61 日的慢变量，
   * 且在 1–5 日尺度上 ②③ 与设计方向**相反**、④ 两半段反号。
   *
   * `s1`（短线原生）就是把这个实测结果变成规则，**每一项都能在 IC 矩阵的 1 日列上找到依据**：
   *   ①位置  ：aligned=true（越小越好）+ 两半段同号        → 保持方向（+1）
   *   ②趋势  ：1 日列两半段同号且为负、与设计方向相反      → 反向（-1）
   *   ③量比  ：1 日 t=−2.3 显著、两半段同号、与设计方向相反 → 反向（-1）
   *   ④环节  ：1 日列两半段**反号**（不稳定）               → 剔除（0），不反 —— 没有证据支持任何方向
   * **不引入任何新参数**：分值全部沿用 v2 的 W2，只改符号与是否计入。
   * 依据是 130 个交易日（1 日有 130 个独立窗口）；这是**改规则**，所以只作为选项，
   * 通过 `--ic` + `--split --variant s1` 的留出检验与名单重叠率来决定是否转正。 */
  variant: "v2",
  VARIANTS: {
    v2: { pos: 1, trend: 1, vol: 1, chain: 1, label: "v2 中期记分卡（现行）" },
    s1: { pos: 1, trend: -1, vol: -1, chain: 0, label: "s1 短线原生（②③反向、④剔除）" },
    /* auto＝**按当日大盘量能状态路由**：缩量/中性 用 s1、放量 用 v2。
     * 依据是分状态实测（top10 · 3日 · new 组超额）：
     *   中性 94 天/31 窗口： v2 −0.20%  vs  s1 **+0.20%**
     *   缩量 30 天/10 窗口： v2 −0.35%  vs  s1 **+0.43%**（净 **+0.47%**，全项目第一个正净收益）
     *   放量 21 天/ 7 窗口： v2 **+0.15%** vs s1 −1.32%   ← 唯一 v2 更好、且 s1 唯一显著更差的状态
     * 两条规则的状态画像**相反** → 问题不是"哪条更好"，而是"哪天用哪条"。
     * ⚠ 这个状态→规则的映射是**在同一段数据上选的**，所以它必须过留出检验才算数
     *   （`--variant-diff` 会同时打全样本与前后半段）。放量档只有 7 个窗口（< G3 的 12），
     *   该分支按"宁可不用"处理：放量日回退 v2；量能历史不足也回退 v2。 */
    auto: { pos: 1, trend: -1, vol: -1, chain: 0, label: "auto 短线路由（缩量/中性→s1，放量→v2）", route: true },
    /* mr1 ＝ **s1 的镜像**（均值回归方向）。登记动机（第三十五轮实测）：
     *   IC 矩阵显示 ②趋势 / ②站上MA20 / ③量比 在**全部期限**上与设计方向相反
     *   （20 日档 t=−2.2 显著），而 s1/auto 只是**消去**了它们的方向、并没有用到这个信息。
     *   既然实测符号为负是稳定的，把它反过来用就是一个**有先验、不需要挑参数**的候选。
     *   ④环节也用 −1：IC 在 10/20 日转正（+0.006/+0.017）且两半段同号，
     *   而 s1 把它剔除（0）；mr1 与 s1 的差别就在这一项上，所以两者**不是**简单镜像。
     * ⚠ 与 s1/auto 一样：**只是登记，默认仍是 v2**。要转正必须过预注册判据
     *   （四关 → 组合层 → 留出检验，见 CFG.PROMOTION 与 _rev_mr1.js 的预注册）。 */
    mr1: { pos: 1, trend: -1, vol: -1, chain: -1, label: "mr1 均值回归镜像（②③④全部反向）" },
    /* mr2 ＝ **把 ②趋势 留给 `--fade` 开关**（趋势整体保持同向），只反 ③量比 与 ④环节。
     *   为什么需要它：`--fade` 只反 chg20 那一个子项、**不反 MA20**（见 scoreAt 里 fade 分支），
     *   于是 `mr2 + fade` 与 `mr1` 的差别**只剩 MA20 一项**：
     *     mr1      = pos + MA20(−) + chg20(−) + vol(−) + chain(−)
     *     mr2+fade = pos + MA20(+) + chg20(−) + vol(−) + chain(−)
     *   这是"该不该反 MA20"这个问题的**单一变量 A/B** —— 没有它，fade 与 mr1 的对比会同时
     *   混入 vol/chain 两个改动，读不出结论。
     *   （不带 fade 时 mr2 = 反 vol/chain、趋势全保留，是另一个独立构念，同样进对照表。） */
    mr2: { pos: 1, trend: 1, vol: -1, chain: -1, label: "mr2 只反 ③④（②趋势交给 fade 开关）" }
  },
  /* 胜率的"赢"门槛。成本 0.30% 下，旧的 0.5% 门槛把"毛涨 0.6%"也算赢 ——
   * 那笔交易净收益只有 0.3%。短线必须用**净收益 > 0** 作为赢。 */
  winThresholdNet: 0,
  /* ── 分档连续化（默认开） ──────────────────────────────────────────────
   * 原分档在阈值处有跳变：位置 45%→65% 是 +4.9→−6（10.9 分）、环节 0% 处是 +5→−4（9 分），
   * 两个几乎相同的股票会被分到不同档。连续化只把档与档之间插值，**锚点值与方向全部保留**，
   * 不引入任何新参数 —— 它消除的是一个人为的不连续性，而不是加了一个信号。
   * 实测：两个半段一致改善（−0.26→−0.11、−0.39→−0.20），名单只变 27%。
   * ⚠ 它仍**不是**"有超额"（超额仍为负），只是比原来少亏一点。 */
  cont: true,
  /* ── PIT 财务口径（**唯一来源是 quality.js 的 PIT_Q1**，这里只是文档与兜底）────────
   * 年报/一季报的法定披露截止日：早于此日的历史日不得使用 FY2025 / 26Q1 字段。
   * 长历史把面板推回到 2025-01 之后，"这两项一直可得"就不再成立。 */
  PIT: { q1Deadline: "20260430" },
  /* ── 滚动前进（walk-forward）协议：把"默认规则之争"变成一个**有终点的流程** ──────
   * 问题：现行判据是一次性 50/50 切分（全样本 > 0 且 两半段都 > 0 且 与 v2 重叠 < 60%）。
   * `auto` 是迄今唯一过 G6（绝对超额 > 0）的候选：全样本 +0.17%、留出段 +0.40%、
   * 三种量能状态全为正 —— **唯一没过的是"前半段 > 0"，而它的值是 −0.01%**。
   * 这不是"被否证"，是卡在一次切分的噪声上；而这段数据"切完了就是切完了"，
   * 没有任何机制去积累**新样本**，于是 auto 会永远停在"不转正"。
   *
   * 本协议：冻结映射（不因新数据改规则）→ 每积累 cadenceDays 个交易日在**纯新样本**上
   * 评估一次 → 只评估、不自动改默认。判据全部预注册在这里，不许事后调。
   * ⚠ 设计决定：`--walkforward` **只产出建议与记录**，翻转 CFG.variant 仍是一次有人复核的
   *   代码提交 —— 把生产默认值交给脚本自动翻转，风险高于它省下的那点人力。 */
  WALKFORWARD: {
    cadenceDays: 20,     // 每积累这么多交易日评估一次
    minWindows: 12,      // 与 G3 同门槛：非重叠窗口不足就说不出口
    minTIndep: 2,        // 判定用**非重叠** t（日级 t 会被系统性高估）
    variant: "auto",     // 主候选（= candidates[0]；保留此字段是为了向后兼容既有调用与记录）
    frozenAt: "2026-09-16",  // 冻结日：此日之前的样本算"训练段"，之后才算新样本
    /* ★ 多候选登记（第三十五轮新增）：每个候选**自带 frozenAt**。
     *   为什么必须按候选分开冻结：规则"何时被想出来"是它自己的属性。
     *   共用一个日期 = 把后来才提出的规则**追认**成"早就冻结了"，那样它的
     *   训练段里就混进了本该算新样本的数据 —— 这个协议的整个意义就没了。
     *   `variant`/`frozenAt` 两个顶层字段 = candidates[0]，不许和它不一致（有测试锁住）。 */
    candidates: [
      { variant: "auto", frozenAt: "2026-09-16",
        note: "按当日大盘量能路由（缩量/中性→s1，放量→v2）。映射在 2026-09-16 冻结。" },
      { variant: "mr1", frozenAt: "2026-09-17",
        note: "均值回归镜像（②③④全部反向）。符号表在 **2026-09-17 冻结**（= 生成它的那段面板的末日），" +
          "因此此后写入的每一个交易日都算**纯新样本** —— 它的正负号来自同段数据，只能靠新样本判。" +
          "登记依据：训练段四关全过（IC +0.0317、两半段同为正），但留出段组合层未过（非重叠 t 0.2）；" +
          "留出段后半 +0.98% 说明「可能有」，但那需要一个**没参与过挑规则**的窗口来判。" }
    ]
  },
  /* ── 换手粘性（**实验用，不改默认**）───────────────────────────────────────
   * 成本侧唯一已经确定有效的方向是"降换手"（实测隐含持有 1.19 天、每日替换 8.39/10：
   * 照名单调仓 0.25%/天 vs 按退出规则持有 0.11%/天，差 2.3 倍）。
   * 但**名单换手 ≠ 交易换手** —— 按退出规则持有的人根本不跟名单换，粘性一分钱也省不到。
   * 所以这条只在"实操确实照名单调仓"时值钱，结论必须带上这个前提。
   * 参数**预注册、不许调**：调 band 就是拿同一段数据挑最优，正是本项目一贯拒绝的做法。 */
  STICKY: {
    bandMult: 1.5,   // 名次带 = 1.5 × top（top10 → top15）：仍在带内的老面孔优先留任
    minCut: 0.20,    // 每日替换只数至少要降 20% 才算"有意义地降了换手"，否则不值得讨论
    note: "名次带固定 1.5×top；判据固定为「降幅 ≥20% 且 净效应/天 > 0」——两者都预注册，不做网格搜索"
  },
  /* ── 候选因子的**晋级路径**：过四关 → 组合层 → 留出检验 ─────────────────────
   * 为什么需要它：四关（稳/显/向/本）**只是 IC 层**的门槛，而本项目已经实测过
   * "IC 正 ≠ 组合能赚"（正 IC 可以由分布中段贡献，极端头部另有动力学）。
   * 所以"过四关"只到 E2；要往 E3（有超额）走，必须再过两道：
   *   ① **组合层**：按该因子每日取 top10，看的是真正会被买到的那一档；
   *   ② **留出检验**：只在最后一段**没参与挑因子**的样本上复核。
   * 判据全部预注册在这里，不许事后调。
   * ⚠ 留出段长度不是随手定的：它必须够 G3 要求的 12 个非重叠窗口 **在该因子申报的期限上**，
   *   所以 `holdoutDays = max(minHoldoutDays, minWindows × h)` —— h=20 时留出段要 240 天。
   *   这是"样本量决定能说什么"（原则四）在留出检验上的直接推论。 */
  PROMOTION: {
    /* ★ 期限必须用**与四关同一套**（CFG.horizons = 1/3/5/10/20）。
     *   自己另写一份会让某个期限的过关结果**看不见** —— 实测漏掉 10 日时，
     *   过四关的候选从 4 个"变成"3 个（距MA60偏离@10日凭空消失），而它并没有不过关。 */
    horizons: null,            // null → 用 CFG.horizons（单一真相源）
    minWindows: 12,            // = MC.gates.indepWindows
    minTIndep: 2,
    minHoldoutDays: 120,       // 留出段下限（h 小的时候用）
    topN: 10,
    note: "判据预注册：四关通过 + 组合层全样本 > 0 + 留出段 > 0 且窗口 ≥12 且非重叠 t ≥2；" +
      "留出段 = max(120 天, 12 × 该因子申报期限)。组合层用**朴素 top-N**（不加环节上限），" +
      "以便与 screenPortfolio 的合成口径可比；真进生产排序时才会经过 selectTop 的环节上限。"
  },
  /* v1 记分卡的权重：保留只为"证据对照"（口径 A），不再用于选股 */
  W: { pos: 14, trend: 14, vol: 12, chain: 10, char: 12, grade: 12, cap: 11, flow: 15 },
  FLOW_CAP: 15,            // v1 遗留：资金项上限（v2 里资金已不计分）
  FLOW_FLOOR: -9
};
CFG.MAX2 = CFG.W2.pos + CFG.W2.trend + CFG.W2.vol + CFG.W2.chain;                 // 50
CFG.roundTripCostPct = (CFG.COST.slip + CFG.COST.commission) * 2 * 100 + CFG.COST.stamp * 100;  // 0.30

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
const FR = require("./fresh_require.js");
const freshRequire = FR.freshRequire;
const freshCacheStats = FR.freshCacheStats;
const freshCacheClear = FR.freshCacheClear;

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

function loadBars(dir) {
  /* path.resolve：传相对目录时 path.join 会产出裸模块名（如 "daily_bars.js"），
   * require 会去 node_modules 找 → 静默回退成"加载失败"。所有调用方都传绝对路径，
   * 但这里不该依赖那个约定。 */
  const d = path.resolve(dir || DIR);
  try {
    const L = freshRequire(path.join(d, "daily_bars_long.js"));
    if (L && L.DAILY_BARS_LONG && L.BARS_META_LONG) {
      /* ★ DATES_LONG = 真实交易日历（与 c 按位对齐）。旧数据文件没有它 →
       *   dates 为 null，buildCtx 会退回自然日近似并显性降级。 */
      return { bars: L.DAILY_BARS_LONG, meta: L.BARS_META_LONG, long: true, source: "daily_bars_long.js",
        dates: Array.isArray(L.DATES_LONG) ? L.DATES_LONG : null };
    }
  } catch (e) { /* 落到短历史 */ }
  try {
    const m = freshRequire(path.join(d, "daily_bars.js"));
    if (!m || !m.DAILY_BARS) throw new Error("DAILY_BARS 缺失");
    return { bars: m.DAILY_BARS, meta: m.BARS_META, long: false, source: "daily_bars.js",
      fellBack: "daily_bars_long.js 未找到 → 回退短历史：回放面板会短很多，结论强度随之下降" };
  } catch (e) { return { bars: null, meta: null, error: "日线缓存未加载：" + e.message }; }
}
function loadStocks(dir) {
  try {
    const sb = {}; require("vm").createContext(sb);
    require("vm").runInContext(fs.readFileSync(path.join(dir || DIR, "presets.js"), "utf8") + `
      ; this.__list = [];
      for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name, seg: s.seg, preset: k, note: s.note || "" }));
    `, sb);
    const seen = {}, out = [];
    (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; out.push(x); } });
    return out;
  } catch (e) { return []; }
}
function loadGrades(dir) {
  try { return BT.loadGrades(); } catch (e) { return {}; }
}
/* 财务原始记录：point-in-time 分级要用到中报公告日 nd，光有等级不够。
 * fin_data.js 是 `module.exports = FIN`（直接导出对象），不是 {FIN}，两种形状都兼容。 */
function loadFin(dir) {
  try {
    const m = freshRequire(path.join(path.resolve(dir || DIR), "fin_data.js"));
    return (m && m.FIN) ? m.FIN : (m || {});
  } catch (e) { return {}; }
}
function loadChar(dir) {
  try { return freshRequire(path.join(dir || DIR, "character_data.js")); } catch (e) { return {}; }
}
/* 筹码逐日长历史（服务端专用 cyq_bars_long.js，由 cyq_fetch.js 生成）。
 * 缺失**不报错**：筹码候选因子整体缺席（IC 表里显示"无样本"），其它链路照常。
 * ⚠ 与 daily_bars_long.js 是**两条独立的抓取**，所以必须校验"同一条日期轴"（见 buildCtx 的 cyqOk）。 */
function loadCyq(dir) {
  try {
    const m = freshRequire(path.join(path.resolve(dir || DIR), "cyq_bars_long.js"));
    if (m && m.CYQ_BARS_LONG && m.CYQ_BARS_META_LONG) {
      return { series: m.CYQ_BARS_LONG, meta: m.CYQ_BARS_META_LONG, source: "cyq_bars_long.js" };
    }
    return { series: null, meta: null, error: "cyq_bars_long.js 缺 CYQ_BARS_LONG/CYQ_BARS_META_LONG" };
  } catch (e) { return { series: null, meta: null, error: "筹码长历史未加载（先跑 node cyq_fetch.js）：" + e.message }; }
}
/* 指数日线（服务端专用 index_bars.js）。
 * 没有它 → 全项目**一个指数都没有**，所谓"超额"只能是"减当日全池等权均值"，
 * 那是**池内相对**口径：全池一起跑输大盘时，池内超额可以很漂亮。 */
function loadIndex(dir) {
  try {
    const m = freshRequire(path.join(path.resolve(dir || DIR), "index_bars.js"));
    if (m && m.INDEX_BARS && m.INDEX_META) return { idx: m.INDEX_BARS, meta: m.INDEX_META, source: "index_bars.js" };
    return { idx: null, meta: null, error: "index_bars.js 缺 INDEX_BARS/INDEX_META" };
  } catch (e) { return { idx: null, meta: null, error: "指数缓存未加载：" + e.message }; }
}
/* 主基准**不能写死**：池子是大盘股还是中小盘股决定了该跟谁比，写死等于用一个假设掩盖另一个假设。
 * 用池子流通市值中位数实测选择（数据来自同一份快照，不引入新数据源）。 */
function indexPrimaryFor(ctx) {
  const caps = [];
  (ctx.stocks || []).forEach(st => {
    const row = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks[st.code] : null;
    const f = row && row.fcap != null ? row.fcap / 1e8 : null;
    if (f > 0) caps.push(f);
  });
  const med = caps.length ? statsOf(caps).median : null;
  const pick = med == null ? "sh000300" : (med >= 500 ? "sh000300" : (med >= 200 ? "sh000905" : "sh000852"));
  return { medianCapYi: med == null ? null : round1(med), n: caps.length, primary: pick,
    byBand: { "≥500亿": "sh000300", "200~500亿": "sh000905", "<200亿": "sh000852" } };
}
function loadSnap(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || DIR, "market_latest.json"), "utf8")); } catch (e) { return null; }
}
/* 历史截面（连续资金流用）。history/ 只有几天，拿不到就不出 flowIn，不影响其它项。 */
function loadFlowHist(dir) {
  try {
    const HE = require("./history_export.js");
    const idx = HE.loadIndex(dir || DIR);
    return { index: idx, flowIn: flowInSet(idx) };
  } catch (e) { return { index: [], flowIn: {} }; }
}
function flowInSet(index) {
  const out = {};
  if (!index || !index.length) return out;
  const codes = index[index.length - 1].byCode || {};
  Object.keys(codes).forEach(c => {
    const r = Signals.flowStreak(index, c, Signals.CFG.flowYi * 1e8);
    if (r.days >= Signals.CFG.streak && r.sign > 0 && Math.abs(r.amount) / Math.max(1, r.days) >= Signals.CFG.flowYi * 1e8) out[c] = r.days;
  });
  return out;
}

/* ---------- 环节强度（按日计算：把窗口平移到第 dayIdx 日） ----------
 * ★ leave-one-out：个股的"环节强度"用**同环节其它成员**的等权均值，不含自己。
 *   含自己会与 ②（该股自身 20 日涨幅 = chg20）**双重计分** —— 小环节里 ④ 几乎就是 ② 的复述。
 *   seg=全体均值（保留，用于展示与环节规模统计）；segLoo[code]=剔除自身后的均值。 */
function chainStrengthAt(bars, stocks, dayIdx) {
  const bySeg = {}, chg = {};
  stocks.forEach(st => {
    const bb = Signals.barsAt(bars, st.code, dayIdx);
    if (!bb || !Array.isArray(bb.c) || bb.c.length < 21) return;
    const c = bb.c, n = c.length;
    const v = (c[n - 1] / c[n - 21] - 1) * 100;
    chg[st.code] = v;
    /* ★ 环节广度用的成员级读数：是否站上 MA20。
     *   为什么不复用 ④环节20日（那只是"环节的平均涨幅"）：平均涨幅会被**单一权重股**带偏，
     *   而"多少成员站上 MA20"是参与度/广度，方向先验更干净，也不与 ②（个股自身 20 日涨幅）
     *   高度重合 —— 实测 ④ 的两半段反号（不稳定），广度正是要替它。 */
    let above = null;
    if (n >= 20) {
      let s = 0, ok = true;
      for (let k = n - 20; k < n; k++) { if (!(c[k] > 0)) { ok = false; break; } s += c[k]; }
      if (ok) above = c[n - 1] > s / 20;
    }
    (bySeg[st.seg] = bySeg[st.seg] || []).push({ code: st.code, v: v, above: above });
  });
  const seg = {}, segLoo = {}, segN = {}, breadth = {};
  Object.keys(bySeg).forEach(k => {
    const a = bySeg[k];
    segN[k] = a.length;
    const tot = a.reduce((x, y) => x + y.v, 0);
    seg[k] = a.length ? tot / a.length : null;
    if (a.length >= 2) a.forEach(x => { segLoo[x.code] = (tot - x.v) / (a.length - 1); });
    else if (a.length === 1) segLoo[a[0].code] = null;   // 独苗环节：没有"其它成员"可言
    /* 广度 = 站上 MA20 的成员占比（只在**有 MA20 读数**的成员里算；没有读数的不计入分母，
     * 否则数据缺口会被当成"没站上"，静默压低广度）。成员 < 3 视为样本不足 → null。 */
    const valid = a.filter(x => x.above != null);
    breadth[k] = (valid.length >= 3) ? Math.round(valid.filter(x => x.above).length / valid.length * 1000) / 10 : null;
  });
  return { chg: chg, seg: seg, segLoo: segLoo, segN: segN, breadth: breadth };
}

/* 分段线性打分：给定锚点表按 x 线性插值（超出两端取端点值）。
 * 用途：消除**分档阈值悬崖** —— 实测位置在 45%/65% 处有 10.9 分的跳变、环节在 0% 处有 9 分跳变，
 * 两个几乎相同的股票会被分到不同档、名次互换。连续化只改变"阈值附近"的行为，
 * 锚点值与方向完全保留，因此**不涉及任何收益拟合**。 */
function lerpScore(x, pts) {
  if (x == null || !isFinite(x)) return null;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const x0 = pts[i - 1][0], y0 = pts[i - 1][1], x1 = pts[i][0], y1 = pts[i][1];
      return (x1 === x0) ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

/* ---------- 单只单日打分 ----------
 * v2（默认）：**只用可回放项**（位置/趋势/量能/环节），满分 50。
 *   股性/质量/盘子/资金**退出计分**，改由 gatesOf() 作门槛、并在标签里展示。
 *   → 实盘与回放走的是逐字同一套打分。这是"能回测的规则 = 在跑的规则"的唯一实现方式
 *     （v1 是实盘 100 / 回放 85 / 纯净 50 三套并存，而唯一能验证的那套不是你在跑的）。
 * v1（opts.legacy=true）：复现旧记分卡，**仅供证据对照**，不用于选股。
 * ctx: { bars, meta, stocks, grades, char, snap, flowIn, segByDay, lastClose } */
function scoreAt(ctx, code, dayIdx, opts) {
  const o = opts || {};
  const legacy = o.legacy === true;
  const live = o.live === true;
  const CONT = o.cont != null ? o.cont === true : CFG.cont === true;   // 分档连续化（默认开）
  const W = legacy ? CFG.W : CFG.W2;
  const bb = Signals.barsAt(ctx.bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.c) || bb.c.length < 21) return null;
  const c = bb.c, n = c.length, price = c[n - 1];
  if (!(price > 0)) return null;
  const why = [];
  let score = 0;
  /* 因子贡献分解：①位置 / ②趋势 / ③量能 / ④环节 分别累加。
   * 只在 v2 口径下有四个因子；v1 的股性/质量/盘子不经过 add()，因此
   * `score - raw` 恰好剥离四个因子、留下 v1 的其余项（不会串味）。 */
  const contrib = { pos: 0, trend: 0, vol: 0, chain: 0 };
  const add = (k, v) => { contrib[k] += v; score += v; };

  /* ① 位置：区间位越低、上方空间越大。窗口**固定** POS_WIN（不足则用现有根数并如实上报 posWinUsed） */
  const posWinLen = Math.min(n, CFG.POS_WIN);
  const win = c.slice(-posWinLen);
  const hi = Math.max.apply(null, win), lo = Math.min.apply(null, win);
  const posPct = hi > lo ? (price - lo) / (hi - lo) * 100 : null;
  if (posPct != null) {
    if (CONT) {
      /* 连续化：锚点取原分档的端点，形状与方向不变，只去掉跳变 */
      add("pos", lerpScore(posPct, [[0, W.pos], [25, W.pos], [45, W.pos * 0.7], [65, W.pos * 0.35], [100, -6]]));
    } else if (posPct < 25) { add("pos", W.pos); why.push("区间位 " + posPct.toFixed(0) + "%（低位）"); }
    else if (posPct < 45) { add("pos", W.pos * 0.7); why.push("区间位 " + posPct.toFixed(0) + "%（中低）"); }
    else if (posPct < 65) { add("pos", W.pos * 0.35); why.push("区间位 " + posPct.toFixed(0) + "%"); }
    else { add("pos", -6); why.push("区间位 " + posPct.toFixed(0) + "%（偏高）"); }
    if (CONT) why.push("区间位 " + posPct.toFixed(0) + "%（连续口径）");
  }

  /* ② 趋势：MA20 上/下 + 20 日涨幅（用日线自身算，回放与实盘同源）
   * opts.fade=true → **短线反转变体**：把 20 日涨幅那一项反过来（跌得多反而加分）。
   * 依据是实测的短线反转（个股昨日最强组次日 −0.047%、偏弱组 +0.241%）。
   * MA20 那一项**不反转** —— 反转趋势过滤是最激进的一步，没有证据支持就先不动。
   * ⚠ 与 variant=s1 的区别：s1 把 **MA20 与 20 日涨幅一起**反向，依据是 IC 矩阵的 1 日列
   *   （MA20 的 IC=−0.014、两半段同号且为负）；fade 只反 20 日涨幅。两者是不同假设。 */
  const ma20 = c.slice(-20).reduce((a, x) => a + x, 0) / 20;
  const above = price > ma20;
  const chg20 = (price / c[n - 21] - 1) * 100;
  if (above) { add("trend", W.trend * 0.6); why.push("站上 MA20"); } else { add("trend", -6); why.push("跌破 MA20"); }
  if (o.fade === true) {
    if (chg20 < 0 && chg20 > -25) { add("trend", W.trend * 0.4); why.push("20日 " + chg20.toFixed(1) + "%（反转口径：跌了加分）"); }
    else if (chg20 <= -25) { add("trend", -5); why.push("20日 " + chg20.toFixed(1) + "%（跌太多）"); }
  } else {
    if (chg20 > 0 && chg20 < 25) { add("trend", W.trend * 0.4); why.push("20日 " + chg20.toFixed(1) + "%"); }
    else if (chg20 >= 25) { add("trend", -5); why.push("20日 " + chg20.toFixed(1) + "%（已大涨）"); }
  }

  /* ③ 量能：当日量 / 前 5 日均量（v 只覆盖序列末尾的若干天，null 表示该日无量 → 该项跳过） */
  const v = bb.v;
  let volRatio = null;                      // ★ 因子原值：IC 矩阵要用（此前算完就丢了）
  if (Array.isArray(v) && v.length >= 6 && v[v.length - 1] != null) {
    const prev5 = v.slice(-6, -1).filter(x => x != null && x > 0);
    if (prev5.length >= 3) {
      const avg = prev5.reduce((a, x) => a + x, 0) / prev5.length;
      const rt = avg > 0 ? v[v.length - 1] / avg : null;
      volRatio = rt;
      if (rt != null) {
        if (rt >= 1.3 && rt <= 3.5) { add("vol", W.vol); why.push("量比 " + rt.toFixed(2) + "（温和放量）"); }
        else if (rt > 3.5 && rt <= 6) { add("vol", W.vol * 0.5); why.push("量比 " + rt.toFixed(2) + "（放量偏猛）"); }
        else if (rt > 6) { add("vol", W.vol * 0.2); why.push("量比 " + rt.toFixed(2) + "（异常放量）"); }
        else { add("vol", -3); why.push("量比 " + rt.toFixed(2) + "（缩量）"); }
      }
    }
  }

  /* ④ 环节强度：同环节**其它成员**的 20 日等权涨幅（leave-one-out，可回放） */
  const segRow = ctx.segByDay && ctx.segByDay[dayIdx] ? ctx.segByDay[dayIdx] : null;
  const seg20 = segRow && segRow.segLoo ? segRow.segLoo[code] : (segRow ? segRow.seg[ctx.segOf[code]] : null);
  const segSize = segRow && segRow.segN ? segRow.segN[ctx.segOf[code]] : null;
  if (seg20 != null) {
    const tag = segSize ? "（环节 " + segSize + " 只，已剔除自身）" : "";
    if (CONT) {
      /* 连续化：0% 处原本有 +5 → −4 的 9 分跳变，锚点保留、中间插值 */
      add("chain", lerpScore(seg20, [[-10, -4], [0, W.chain * 0.5], [5, W.chain], [20, W.chain]]));
      why.push("环节20日 " + seg20.toFixed(1) + "%（连续口径）" + tag);
    } else if (o.fade === true) {
      /* 反转口径：环节**弱**才加分（实测"板块 20 日强度 → 后 20 日 强组 +0.13% vs 弱组 +5.18%"） */
      if (seg20 < 0) { add("chain", W.chain); why.push("环节20日 " + seg20.toFixed(1) + "%（反转口径：弱加分）" + tag); }
      else if (seg20 <= 5) { add("chain", W.chain * 0.5); why.push("环节20日 +" + seg20.toFixed(1) + "%" + tag); }
      else { add("chain", -4); why.push("环节20日 +" + seg20.toFixed(1) + "%（反转口径：强减分）" + tag); }
    } else {
      if (seg20 > 5) { add("chain", W.chain); why.push("环节20日 +" + seg20.toFixed(1) + "%（强）" + tag); }
      else if (seg20 > 0) { add("chain", W.chain * 0.5); why.push("环节20日 +" + seg20.toFixed(1) + "%" + tag); }
      else { add("chain", -4); why.push("环节20日 " + seg20.toFixed(1) + "%（弱）" + tag); }
    }
  }

  /* ---- 以下四项在 v2 里**不计分**，只作门槛与标签 ---- */
  const ch = ctx.char[code] || {};
  /* 质量：回放日用 **point-in-time** 分级（只用到该日已公告的财报），实盘日用当前评级 */
  const g = live ? (ctx.grades[code] || null) : (ctx.gradeAt ? ctx.gradeAt(code, dayIdx) : (ctx.grades[code] || null));
  const snapRow = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks[code] : null;
  const capRaw = snapRow && snapRow.fcap != null ? snapRow.fcap / 1e8 : null;
  /* 回放把市值按当日价折回历史值（股数不变假设），避免用今天的市值给历史日打分 */
  const capYi = capRaw == null ? null : round1(live ? capRaw : capRaw * (price / (ctx.lastClose[code] || price)));
  const s30 = ch.s30 == null ? null : ch.s30;
  /* 成交额：**实盘**才用快照的 amount；回放只能用 量(手)×100×收盘 估算。
   * ⚠ 曾经把快照 amount 也用在回放里 —— 那是拿"最新一天"的成交额去过历史日的门槛，
   *   又是一次前视。v 只覆盖序列末尾若干天，覆盖不到就返回 null 并计入 skipped。 */
  let amountYi = null, amountSrc = null;
  if (live && snapRow && snapRow.amount > 0) { amountYi = round1(snapRow.amount / 1e8); amountSrc = "快照"; }
  else if (Array.isArray(bb.v) && bb.v[bb.v.length - 1] > 0) {
    amountYi = round1(bb.v[bb.v.length - 1] * 100 * price / 1e8); amountSrc = "量×价估算";
  }
  /* 盘子只作**风格标签**，不做门槛：大盘股不是可成交性问题（恰恰相反），
   * 把"只想做中小盘"变成静默的宇宙过滤器会砍掉近两成股票池。风格偏好必须看得见。 */
  const sizeBand = capYi == null ? null
    : (capYi >= CFG.FILTER.sizeBandsYi[0] ? "大盘" : capYi >= CFG.FILTER.sizeBandsYi[1] ? "中盘" : "小盘");
  let mainFlowYi = null;
  if (live && snapRow && snapRow.mainFlow != null) mainFlowYi = round1(snapRow.mainFlow / 1e8);

  if (legacy) {
    /* v1 的 ⑤⑥⑦⑧ —— 只为复现旧口径，选股不再使用 */
    if (ch.s30 != null) {
      if (ch.s30 >= 25) { score += W.char; why.push("30日股性 " + ch.s30 + "（活跃）"); }
      else if (ch.s30 >= 15) { score += W.char * 0.5; why.push("30日股性 " + ch.s30); }
    }
    if (g === "A") { score += W.grade; why.push("质量 A"); }
    else if (g === "B") { score += W.grade * 0.5; why.push("质量 B"); }
    else if (g === "C") { score += W.grade * 0.15; why.push("质量 C"); }
    if (capYi != null) {
      if (capYi > 0 && capYi < 80) { score += W.cap; why.push("流通 " + capYi.toFixed(0) + "亿（小盘易拉）"); }
      else if (capYi < 200) { score += W.cap * 0.5; why.push("流通 " + capYi.toFixed(0) + "亿"); }
      else if (capYi > 800) { score -= 5; why.push("流通 " + capYi.toFixed(0) + "亿（大盘难拉）"); }
    }
    let flow = 0;
    if (live && snapRow) {
      if (snapRow.mainFlow != null) {
        const yi = snapRow.mainFlow / 1e8;
        if (yi >= 1) flow += 7; else if (yi >= 0.3) flow += 4; else if (yi > 0) flow += 2;
        if (yi <= -1) flow -= 6; else if (yi < 0) flow -= 3;
        why.push("主力" + (yi >= 0 ? "+" : "") + yi.toFixed(2) + "亿");
      }
      if (snapRow.mainPct != null) {
        if (snapRow.mainPct >= 8) flow += 5; else if (snapRow.mainPct >= 4) flow += 3;
        why.push("占比 " + snapRow.mainPct.toFixed(1) + "%");
      }
      if (ctx.flowIn && ctx.flowIn[code]) { flow += 3; why.push("连续净流入 " + ctx.flowIn[code] + " 日"); }
    }
    flow = Math.max(CFG.FLOW_FLOOR, Math.min(CFG.FLOW_CAP, flow));
    score += flow;
    return { code: code, score: score, max: live ? 100 : 85, legacy: true,
      posPct: posPct, chg20: chg20, aboveMa20: above, grade: g, s30: s30,
      capYi: capYi, amountYi: amountYi, amountSrc: amountSrc, mainFlowYi: mainFlowYi,
      reasons: why, price: price };
  }

  /* v2：资金不再计分，只作「标签」展示（它是唯一无法回放的信息，不能拿它排序） */
  if (mainFlowYi != null) why.push("主力" + (mainFlowYi >= 0 ? "+" : "") + mainFlowYi.toFixed(2) + "亿（标签）");
  if (ctx.flowIn && ctx.flowIn[code]) why.push("连续净流入 " + ctx.flowIn[code] + " 日（标签）");
  if (s30 != null) why.push("股性 " + s30 + "（标签）");

  /* ── 变体应用：把四个因子的贡献按符号表重算 ────────────────────────────────
   * `score - raw` = v2 里除四个因子以外的部分（v2 恒为 0），所以默认 v2 下
   * 这条分支**逐位不变**（有测试锁住：v2 与改动前的分数完全一致）。 */
  const raw = contrib.pos + contrib.trend + contrib.vol + contrib.chain;
  /* 变体解析：auto 是**逐日**路由，必须先定出今天用哪条 */
  const variant = (function () {
    const k = varKey(o.variant);
    if (k !== "auto") return k;
    return autoRoute(ctx.volStateAt ? ctx.volStateAt(dayIdx) : null);
  })();
  const VR = CFG.VARIANTS[variant];
  score = (score - raw) + VR.pos * contrib.pos + VR.trend * contrib.trend +
    VR.vol * contrib.vol + VR.chain * contrib.chain;
  if (variant !== "v2") {
    /* 理由文本描述的是**原始事实**（站上 MA20 / 量比 1.4），权重口径必须显性说明，
     * 否则界面会显示"站上 MA20"却给负分 —— 那是自相矛盾的呈现。 */
    why.unshift("【" + CFG.VARIANTS[variant].label + "】" +
      "①位置 同向；②趋势(含MA20) 反向；③量比 反向；④环节 不计分。" +
      "依据：IC 矩阵 1 日列 —— ②③ 两半段同号且与设计方向相反，④ 两半段反号（不稳定）");
  }

  return { code: code, score: score, max: CFG.MAX2, legacy: false,
    posPct: posPct, chg20: chg20, aboveMa20: above, grade: g, s30: s30, posWinUsed: posWinLen,
    /* ★ 因子原值：因子×期限 IC 矩阵（尺度匹配原则）要用这四个 + aboveMa20 */
    seg20: seg20, volRatio: volRatio, segSize: segSize,
    /* ★ 候选因子池（可回放的日线因子，只用于筛选，**默认不计分**） */
    extra: extraFactors(ctx, code, dayIdx),
    /* ★ 因子贡献分解 + 口径：改符号这种改动必须能被逐项审计，不能只看到总分变了 */
    variant: variant, variantCfg: varKey(o.variant), contrib: contrib, scoreRaw: round2(score),
    capYi: capYi, sizeBand: sizeBand, amountYi: amountYi, amountSrc: amountSrc, mainFlowYi: mainFlowYi,
    reasons: why, price: price };
}
function varKey(v) { const k = v || CFG.variant; return CFG.VARIANTS[k] ? k : "v2"; }
function varOf(v) { return CFG.VARIANTS[varKey(v)]; }
function round2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }

/* ---------- 门槛层（硬性剔除 + 可成交性 + 组合约束） ----------
 * 每一项都记录"回放是否真的评估过"：checked = 评估了，skipped = 数据缺失跳过了。
 * 只写"有这条门槛"而不报覆盖率，就会重蹈"回测里没有、实盘里有"的覆辙。 */
function limitOf(code) { const c = String(code || ""); return (c.indexOf("30") === 0 || c.indexOf("68") === 0) ? 20 : 10; }

/* ============================================================================
 * 短线成交性（需要 OHLC —— 只有服务端长历史 daily_bars_long.js 有；短历史回退时一律记 skipped）
 *
 * 为什么短线必须做这三件事：日频选股默认"以收盘价成交"，但短线的一阶摩擦是
 *   ① 次日开盘可能已经涨停 → 根本买不到
 *   ② 持有期内跌停一字 → 卖不掉，持有天数被迫延长
 *   ③ 一字板（开=高=低）→ 当天既不可能是买点也不可能是卖点
 * 不做这三件事，回测会系统性地把"买不到的票"的收益算进去，短线口径下偏差最大。
 * ==========================================================================*/
function hasOHLC(bars, code) {
  const b = bars ? bars[code] : null;
  return !!(b && Array.isArray(b.o) && Array.isArray(b.h) && Array.isArray(b.l) &&
    b.o.length === b.c.length && b.h.length === b.c.length && b.l.length === b.c.length);
}
/* 一字板：开=高=低（全天锁死在一个价位）。dir="up"/"down" 限定方向，其余为任一方向。
 * 返回 true/false；无 OHLC 或数据不足返回 null（调用方必须区别对待，不能当成 false）。 */
function lockedAt(bars, code, dayIdx, dir) {
  const b = bars ? bars[code] : null;
  if (!hasOHLC(bars, code) || dayIdx < 1 || dayIdx >= b.c.length) return null;
  const o = b.o[dayIdx], h = b.h[dayIdx], l = b.l[dayIdx], prev = b.c[dayIdx - 1];
  if (o == null || h == null || l == null || !(prev > 0)) return null;
  if (Math.abs(h - l) > 1e-9) return false;
  const pct = (o / prev - 1) * 100, lim = limitOf(code) - 0.6;
  if (dir === "up") return pct >= lim;
  if (dir === "down") return pct <= -lim;
  return Math.abs(pct) >= lim;
}
/* 次日开盘入场：给价格与可成交性。开盘价已在涨停 → 挂单排在前面的量无法估计，
 * 保守按"买不到"处理（这会让回测**变差**，正是我们要的方向）。 */
function entryOpenAt(bars, code, dayIdx) {
  const b = bars ? bars[code] : null;
  if (!b || !hasOHLC(bars, code)) return { ok: false, price: null, why: "无 OHLC" };
  if (dayIdx + 1 >= b.c.length) return { ok: false, price: null, why: "无次日数据" };
  const o = b.o[dayIdx + 1], prev = b.c[dayIdx];
  if (o == null || !(prev > 0)) return { ok: false, price: null, why: "开盘价缺失" };
  if ((o / prev - 1) * 100 >= limitOf(code) - 0.6) return { ok: false, price: o, why: "次日开盘即涨停，买不到" };
  return { ok: true, price: o, why: null };
}

/* ---------- 轨道解析（短线 / 中线）----------
 * 缺省 short：**不传 track 的调用点与拆分前逐字一致**（有测试锁住）。
 * 未知 track 名一律回退 short，并在返回值上标出 fallback，避免静默变成第三套口径。 */
function trackOf(opts) {
  const o = opts || {};
  const k = o.track == null ? "short" : String(o.track);
  const t = CFG.TRACKS[k];
  if (t) return t;
  return Object.assign({}, CFG.TRACKS.short, { fallbackFrom: k });
}
function listFieldOf(opts) { return trackOf(opts).listField || "picks"; }

/* ---------- 均线 / N 日涨幅（**按 dayIdx 求值**）----------
 * 与 night_core 的老实现相比，这里不再用"最后一根收盘"顶替历史日 —— 回放要能真的回到那一天。
 * 数据不足返回 null（调用方必须区别对待，不能当成 0）。 */
function maAt(bars, code, dayIdx, n) {
  const bb = Signals.barsAt(bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.c) || bb.c.length < n) return null;
  const seg = bb.c.slice(-n);
  if (seg.some(x => x == null || !(x > 0))) return null;
  return seg.reduce((a, x) => a + x, 0) / n;
}
function chgNAt(bars, code, dayIdx, n) {
  const bb = Signals.barsAt(bars, code, dayIdx);
  if (!bb || !Array.isArray(bb.c) || bb.c.length < n + 1) return null;
  const c = bb.c, a = c[c.length - 1 - n], z = c[c.length - 1];
  return (a > 0 && z > 0) ? (z / a - 1) * 100 : null;
}

/* ---------- 股性（**可回放**版）----------
 * 与 character_fetch.js 的 K 线版同一套公式（见 CFG.CHAR.formula），只取能从本地日线
 * 算出来的四项：σ、平均振幅、大涨次数、涨停次数。**不含换手项**（需要流通股本，
 * 只有当前 fcap → 那会变成"用当前快照给历史日打分"）。
 *
 * 为什么要有它：`character_data.js` 只存**当前**一份，所以 v2 把股性移出了计分
 * （实盘与回放必须是同一套打分）。但"股性不可回放"其实是**实现问题，不是指标性质** ——
 * 实测四项与存档 s30 的 rank 相关 0.989。有了这个函数，股性才第一次能被 IC/四关检验。
 *
 * 返回 { s, sigma, amp, big, lu, days, win, turnoverIncluded:false }；
 * 数据不足（< win+1 根）或**无 OHLC**（缺口径就是缺振幅项）时返回 null —— 缺席，不给 0。 */
function charAt(bars, code, dayIdx, win) {
  const C = CFG.CHAR;
  const w = win || C.win;
  const b = bars ? bars[code] : null;
  if (!b || !Array.isArray(b.c) || !hasOHLC(bars, code)) return null;
  const i = dayIdx;
  if (i < w || i >= b.c.length) return null;
  const chg = [], amp = [];
  for (let k = i - w + 1; k <= i; k++) {
    const p0 = b.c[k - 1], p1 = b.c[k];
    if (!(p0 > 0) || !(p1 > 0)) return null;
    chg.push((p1 / p0 - 1) * 100);
    const h = b.h[k], l = b.l[k];
    if (!(h > 0) || !(l > 0)) return null;
    amp.push((h - l) / p0 * 100);
  }
  const n = chg.length;
  const mu = chg.reduce((a, x) => a + x, 0) / n;
  const sigma = Math.sqrt(chg.reduce((a, x) => a + (x - mu) * (x - mu), 0) / n);
  const avgAmp = amp.reduce((a, x) => a + x, 0) / amp.length;
  const big = chg.filter(x => Math.abs(x) >= C.bigPct).length;
  const lu = chg.filter(x => x >= C.limitPct).length;
  const s = sigma * C.W_SIGMA + avgAmp * C.W_AMP + big * C.W_BIG + lu * C.W_LU;
  return { s: round(s, 1), sigma: round(sigma, 2), amp: round(avgAmp, 2), big: big, lu: lu,
    days: n, win: w, turnoverIncluded: false };
}

/* ---------- 中线准入（**工程约束**层：回答"能不能拿住 20 天"，不回答"能不能赚"）----------
 * 与短线共用同一套 v2 打分与基础门槛，只在这里多出四条。
 * 返回 checked / skipped 两份清单：**每一条都要能说清回放里到底评没评到** ——
 * 只写"有这条门槛"而不报覆盖率，就会重蹈"回测里没有、实盘里有"的覆辙。
 * 质量等级：回放日走 point-in-time（ctx.gradeAt），实盘日走当前评级；
 * 成交额：实盘用快照，回放用量×价估算（与基础门槛同一套来源，见 scoreAt）。
 *
 * ★ fails 用**稳定标签**（不带数值），detail 才带数值：
 *   剔除法要用 fail 计数，若标签里带上成交额（"成交额 1.28 亿 < 2亿"）就会碎成几百个桶，
 *   "这条准入到底剔掉了多少只"反而读不出来。每只票只记**第一条**未过的准入，
 *   于是 `剔除只数 = 候选 − 放行` 这条守恒关系成立（有测试锁住）。 */
function midAdmission(ctx, m, dayIdx) {
  const F = CFG.MID_FILTER;
  const out = { pass: false, fails: [], detail: [], checked: [], skipped: [] };
  if (!m) { out.fails.push("无数据"); out.detail.push("无数据"); return out; }
  const bad = (label, detail) => { out.fails.push(label); out.detail.push(detail); };
  /* ① 质量 A/B */
  if (m.grade != null) {
    out.checked.push("中线·质量 A/B");
    if (F.grades.indexOf(m.grade) < 0) bad("质量非 A/B", "质量 " + m.grade + "（需 A/B）");
  } else out.skipped.push("中线·质量 A/B（未评级）");
  /* ② 成交额 ≥ 2 亿 */
  if (m.amountYi != null) {
    out.checked.push("中线·成交额 ≥ " + F.amountMinYi + "亿");
    if (m.amountYi < F.amountMinYi) bad("成交额 < " + F.amountMinYi + "亿", "成交额 " + m.amountYi + " 亿 < " + F.amountMinYi + "亿");
  } else out.skipped.push("中线·成交额（未知）");
  /* ③ 收盘 > MA60（中期结构）—— 独立排序 dev60 实验模式下**停用**：
   *   均值回归要买的正是 MA60 下方的超跌票，这条趋势约束与它相反。 */
  const m60 = maAt(ctx.bars, m.code, dayIdx, 60);
  if (m60 == null) out.skipped.push("中线·收盘 > MA60（K 线不足 60 根）");
  else if (F.independentSort !== "dev60") {
    out.checked.push("中线·收盘 > MA60");
    if (!(m.price > m60)) bad("收盘 ≤ MA60", "收盘 " + round(m.price, 2) + " ≤ MA60 " + round(m60, 2));
  }
  /* ④ 近 5 日涨幅 ≤ 25%（不追高） */
  const c5 = chgNAt(ctx.bars, m.code, dayIdx, 5);
  if (c5 == null) out.skipped.push("中线·近 5 日 ≤ +" + F.maxChg5Pct + "%（K 线不足）");
  else {
    out.checked.push("中线·近 5 日 ≤ +" + F.maxChg5Pct + "%");
    if (c5 > F.maxChg5Pct) bad("近5日 > +" + F.maxChg5Pct + "%", "近5日 +" + c5.toFixed(1) + "% > " + F.maxChg5Pct + "%");
  }
  /* 只把**第一条**未过的准入算作"这只被谁剔掉"，保证 fail 计数与只数守恒 */
  if (out.fails.length > 1) out.fails = [out.fails[0]];
  out.pass = out.detail.length === 0;
  return out;
}
/* 门槛失败的**时间尺度**分类（2026-09-24 外审新增）。
 * 为什么必须分：一句"进不了榜"其实混着四件完全不同的事 ——
 *   perm 永久：规则/交易权限决定，换个时点也不会变（科创板 688/689）；
 *   mid  中期：随基本面变化（质量 D，下一期财报可能就变了）；
 *   data 数据缺口：数据还没攒够（价格非法、无 OHLC、成交额估不出）；
 *   day  当日价位：今天这个价位买不到（接近涨停 / 一字板 / 成交额不足），**只约束这一天**。
 * 把四者压成一句，就会把"今天这个价格追不进"读成"这只票出局" —— 实盘代价实例：
 * 2026-09-24 早盘把 VNA 池写成"没有一只进得了榜、价值只是观察"，当天 301689 电科思仪
 * **+13.45%**、002819 东方中科 **二连板**。故 fails 之外并行维护 failCls。 */
const FAIL_CLS_LABEL = { perm: "永久约束", mid: "中期约束", data: "数据缺口", day: "当日价位约束" };
function gatesOf(m, opts) {
  const o = opts || {};
  const F = CFG.FILTER;
  const out = { pass: false, fails: [], failCls: [], checked: [], skipped: [] };
  const fail = (label, cls) => { out.fails.push(label); out.failCls.push(cls); };
  if (!m) { fail("无数据", "data"); return out; }
  /* —— 硬性剔除（v1 沿用，可回放） —— */
  if (m.price == null || !(m.price > 0)) fail("价格非法", "data");
  if (/ST|退/.test(m.name || "")) fail("ST/退市", "perm");
  if (m.grade === "D") fail("质量 D", "mid");
  if (F.excludeStar) {
    if (/^(688|689)/.test(m.code || "")) fail("科创板688/689", "perm");
    out.checked.push("科创板688/689");
  }
  const lt = limitOf(m.code);
  if (m.chg1 != null && m.chg1 >= lt - 0.6) fail("当日接近涨停", "day");
  out.checked.push("ST/退/价格/质量D/涨停");
  /* —— 盘子**不再做门槛**：大盘股是最好成交的，"只想做中小盘"是风格偏好而不是
   *    可成交性问题。把它当硬门槛会静默砍掉近两成股票池（实测 3173/16632）。
   *    风格以 sizeBand 标签呈现，选择权留给使用者。 —— */
  /* —— 一字涨停（开=高=低 且涨停）→ 当天买不到；这在**短线**里是硬约束，不能当买点推 —— */
  if (m.lockedUp === true) fail("一字涨停（当日买不到）", "day");
  else if (m.lockedUp === false) out.checked.push("一字板可买性");
  else out.skipped.push("一字板可买性（无 OHLC）");
  /* —— 成交额下限（可成交性）：回放只有 v 覆盖的那几天算得出 —— */
  if (m.amountYi != null) {
    out.checked.push("成交额下限");
    if (m.amountYi < F.amountMinYi) fail("成交额 " + m.amountYi + " 亿 < " + F.amountMinYi + "亿", "day");
  } else out.skipped.push("成交额下限");
  /* —— 股性下限**已不再是门槛**：character_data 只有当前值 → 它只能实盘生效，
   *    那正是"回测里没有、实盘里有"的缺陷。s30 继续展示，不再过滤。 —— */
  out.skipped.push("股性下限(已降级为标签)");
  out.pass = out.fails.length === 0;
  /* 派生：hardOut = 有永久/中期约束 → 这只**真出局**；否则只是"今天买不到 / 还没数据"。
   * 报告层必须用这两个字段措辞，不许再统一写成"进不了榜"。 */
  out.hardOut = out.failCls.indexOf("perm") >= 0 || out.failCls.indexOf("mid") >= 0;
  out.softOut = out.fails.length > 0 && !out.hardOut;
  return out;
}
/* 把 gatesOf 的结果讲成人话：按时间尺度分组，永久约束才说"出局"。
 * 供 ai_api / 复盘报告 / 任何"为什么它没进榜"的回答统一使用，避免各写各的措辞。 */
function gateReasonText(g) {
  if (!g) return "";
  if (g.pass) return "过门槛";
  const by = { perm: [], mid: [], data: [], day: [] };
  (g.fails || []).forEach((f, i) => { const c = (g.failCls || [])[i] || "day"; (by[c] = by[c] || []).push(f); });
  const parts = [];
  if (by.perm.length) parts.push("**出局**（永久约束）：" + by.perm.join("、"));
  if (by.mid.length) parts.push("**暂不可选**（中期约束，随财报/评级变化）：" + by.mid.join("、"));
  if (by.data.length) parts.push("**数据不足**（补齐后自动可用）：" + by.data.join("、"));
  if (by.day.length) parts.push("**仅今天买不到**（换时点/价位即可）：" + by.day.join("、"));
  return parts.join("；");
}
/* 兼容旧调用点：只回答"硬性剔除过不过"（不含实盘专属门槛） */
function passes(m) { return gatesOf(m, { live: false }).pass ? m : null; }

/* ---------- 组装上下文 ---------- */
function buildCtx(dir, opts) {
  const o = opts || {};
  const L = loadBars(dir);
  const bars = L.bars, meta = L.meta, error = L.error;
  if (error || !bars || !meta) return { error: error || "日线缓存缺失" };
  const stocks = o.stocks || loadStocks(dir);
  if (!stocks.length) return { error: "presets.js 无法解析" };
  const segOf = {}; stocks.forEach(s => { segOf[s.code] = s.seg; });
  const lastClose = {};
  Object.keys(bars).forEach(c => { const n = bars[c].c.length; if (n) lastClose[c] = bars[c].c[n - 1]; });
  const snap = o.snap !== undefined ? o.snap : loadSnap(dir);
  const fh = o.flowHist !== undefined ? o.flowHist : loadFlowHist(dir);
  const ctx = {
    bars: bars, meta: meta, stocks: stocks, segOf: segOf, lastClose: lastClose,
    grades: o.grades || loadGrades(dir), char: o.char || loadChar(dir),
    snap: snap, flowIn: fh.flowIn || {}, histIndex: fh.index || [],
    nameOf: (function () { const m = {}; stocks.forEach(s => { m[s.code] = s.name; }); return m; })(),
    presetOf: (function () { const m = {}; stocks.forEach(s => { m[s.code] = s.preset; }); return m; })(),
    segByDay: o.segByDay || null
  };
  ctx.n = Number(meta.n) || (bars[stocks[0].code] ? bars[stocks[0].code].c.length : 0);
  /* 筹码长历史（服务端专用）。**必须与日线长历史同一条日期轴**才启用：
   * 两条数据是两次独立抓取（bars_fetch vs cyq_fetch），只要天数或末日不一致，
   * 用同一个 dayIdx 就会取到**错位一天甚至错几天的筹码值** —— 而且不会报错，只会静静算错。
   * 所以这里做一次显式校验：不一致 ⇒ 筹码候选整体缺席 + 一条可读的警告（宁可不出数，也不出错数）。 */
  ctx.cyq = o.cyq !== undefined ? o.cyq : loadCyq(dir);
  ctx.cyqOk = !!(ctx.cyq && ctx.cyq.series && ctx.cyq.meta &&
    ctx.cyq.meta.days === ctx.n && ctx.cyq.meta.calendarLast === (meta.calendarLast || null));
  ctx.cyqWarn = ctx.cyqOk ? null
    : (ctx.cyq && ctx.cyq.error ? ctx.cyq.error
      : ("筹码长历史与日线日历不一致（筹码 " + (ctx.cyq && ctx.cyq.meta ? ctx.cyq.meta.days + " 天 / " + ctx.cyq.meta.calendarLast : "缺失") +
        " vs 日线 " + ctx.n + " 天 / " + (meta.calendarLast || "无") + "）→ 筹码候选因子本轮整体缺席（重跑 node cyq_fetch.js 即可对齐）"));
  if (!ctx.cyqOk) ctx.cyq = null;
  /* 数据来源与是否回退：回退到短历史会显著缩短回放面板，必须能一路传到界面 */
  ctx.barsLong = L.long === true;
  ctx.barsSource = L.source || null;
  ctx.barsWarn = L.fellBack || null;
  /* OHLC 可用性：短线成交性检验（次日开盘、一字板、跌停卖不掉）全依赖它。
   * 只有长历史文件带 OHLC；回退到短历史时这些检验一律记 skipped，不能假装做过。 */
  ctx.ohlc = (function () {
    const ks = Object.keys(bars);
    let n = 0;
    for (let i = 0; i < ks.length; i++) { if (hasOHLC(bars, ks[i])) n++; else break; }
    return { codes: n, total: ks.length, ok: ks.length > 0 && n === ks.length };
  })();
  /* ── point-in-time 质量分级 ──────────────────────────────────────────
   * 回放日用"截至该日已公告"的财务数据评级（见 quality.gradeAt），实盘日仍用当前评级
   * （否则界面上的质量列会与选股用的等级不一致，反而更难解释）。
   * 日期用 DATES_LONG（真实交易日）逐股换算；**没有日历才**回退"按自然日回推"，
   * 后者会偏晚、把中报数据提前放进历史日（一处真实前视），所以回退时会显性降级。 */
  ctx.fin = o.fin !== undefined ? o.fin : loadFin(dir);
  const QUAL = (function () { try { return require("./quality.js"); } catch (e) { return null; } })();
  const lastYmd = String((meta && meta.last) || "").slice(0, 10);
  const t0 = Date.parse(lastYmd + "T00:00:00Z");
  /* 日历可用性：长度必须 ≥ ctx.n，且只取**最后 n 个**（bars 与日历都是尾部对齐）。
   * 不足就整体不用 —— 发一份错的日历比没有日历更糟。 */
  const cal = (Array.isArray(L.dates) && L.dates.length >= ctx.n) ? L.dates.slice(-ctx.n) : null;
  ctx.calendar = cal;
  ctx.calendarExact = !!cal;
  ctx.calendarNote = cal ? null
    : "daily_bars_long.js 未带 DATES_LONG（旧数据文件或回退短历史）→ 日期按自然日回推，PIT 分级边界可能偏晚；" +
      "跑 `node bars_fetch.js --days 520 --long-c 400 --long-v 400` 可补上";
  const calIndex = {};
  if (cal) cal.forEach((d, i) => { if (calIndex[d] == null) calIndex[d] = i; });
  /* ★ 日期优先取**真实交易日历**。自然日回推会偏晚（不跳周末/假期，实测整体偏移约 40 个交易日），
   *   而它被 gradeAt 当"截至该日"的截止线用 → nd <= ymd 提前成立 → 中报数据被提前放进历史日，
   *   这是一处真实的前视。有日历后这条前视才真正消除。 */
  ctx.ymdOf = function (dayIdx) {
    if (cal && dayIdx >= 0 && dayIdx < cal.length) return cal[dayIdx];
    if (isNaN(t0)) return lastYmd || null;
    return new Date(t0 - ((ctx.n - 1) - dayIdx) * 86400000).toISOString().slice(0, 10);
  };
  /* ★ 逐股日期：日线数组是**前向补齐**的（新股补 null），且个别股票末根日期与全池不同
   *   （实测 792 只里有 4 只 ld 不一致）。所以"数组下标 ↔ 日期"必须按该股自己的 ld 与
   *   真实行数换算，不能只用一个全局数组 —— 否则停牌股会被算到别人的日期上。 */
  ctx.ymdOfCode = function (code, dayIdx) {
    if (!cal) return ctx.ymdOf(dayIdx);
    const b = ctx.bars[code];
    if (!b || !Array.isArray(b.c) || !b.ld) return ctx.ymdOf(dayIdx);
    let first = 0;
    while (first < b.c.length && b.c[first] == null) first++;
    const real = b.c.length - first;
    if (real <= 0) return ctx.ymdOf(dayIdx);
    const end = calIndex[b.ld];
    if (end == null) return ctx.ymdOf(dayIdx);
    const k = dayIdx - first;
    if (k < 0 || k >= real) return ctx.ymdOf(dayIdx);
    const j = end - (real - 1) + k;
    return (j >= 0 && j < cal.length) ? cal[j] : ctx.ymdOf(dayIdx);
  };
  ctx.gradeAt = function (code, dayIdx) {
    const fin = ctx.fin ? ctx.fin[code] : null;
    if (!fin || !QUAL || !QUAL.gradeAt) return ctx.grades[code] || null;
    const r = QUAL.gradeAt(fin, ctx.ymdOfCode(code, dayIdx));
    return r.grade === "?" ? (ctx.grades[code] || null) : r.grade;
  };
  /* PIT 公告窗口常量：以 quality.js 为准（两处各写一份必然分叉） */
  ctx.pitQ1 = (QUAL && QUAL.PIT_Q1) || CFG.PIT.q1Deadline;
  /* ★ 日期 → bar 下标（**绝对坐标**，用于日志定位）。
   * 为什么必须有它：日志里存的是 `ago`＝"**记录时**相对最新一根 bar 的偏移"。
   * 一旦之后又向后追加了新 bar，同一个 ago 就会指向更晚的一天 ——
   * 实测两条记录的 ago 都是 0（20260915 与 20260916），它们必然有一天被算错。
   * 日期是绝对坐标，不受追加影响。日期查不到（旧数据/非交易日）才回退 ago。 */
  ctx.dayIdxOfDate = function (ymd) {
    if (!cal) return null;
    const k = String(ymd == null ? "" : ymd).replace(/[^0-9]/g, "").slice(0, 8);
    if (k.length !== 8) return null;
    const iso = k.slice(0, 4) + "-" + k.slice(4, 6) + "-" + k.slice(6, 8);
    const i = calIndex[iso];
    return (i == null) ? null : i;
  };
  /* 指数：服务端专用。缺它不影响任何既有一项，只让 vsIndex / theme 变成不可用 */
  const IX = o.index !== undefined ? o.index : loadIndex(dir);
  ctx.index = IX.idx || null;
  ctx.indexMeta = IX.meta || null;
  ctx.indexError = IX.error || null;
  /* 对齐方式：**序列末尾对齐**，不是日期字符串对齐。
   * ctx.ymdOf 是按自然日回推的（不跳周末/假期），历史日期的字符串本来就不可靠；
   * 两个文件都从同一个数据源、同一批交易日抓下来，都从末根往前数才是一致的。
   * 末根日期不一致 → 判为未对齐并如实降级（宁可不算，也不能错位算）。
   *
   * ★ 偏移必须**按指数各算**：上游返回的行数不保证每个指数都一样（实测同一天里
   *   6 个指数出现 601/600 混排）。此前只取 `Object.keys(index)[0]` 的长度当全局偏移，
   *   于是"对齐"取决于哪个指数恰好排在第一 —— 那是错位算，不是对齐。
   *   现在 `indexOffOf(code)` 逐个算，并用 `indexUniform` 如实报出是否等长。 */
  ctx.indexOffOf = function (code) {
    if (!ctx.index) return null;
    const b = ctx.index[code];
    if (!b || !Array.isArray(b.c)) return null;
    return b.c.length >= ctx.n ? b.c.length - ctx.n : null;
  };
  ctx.indexUniform = (function () {
    if (!ctx.index) return null;
    const lens = Object.keys(ctx.index).map(c => ((ctx.index[c] || {}).c || []).length);
    return lens.length > 0 && lens.every(x => x === lens[0]);
  })();
  ctx.indexOff = (function () {
    if (!ctx.index) return null;
    const ks = Object.keys(ctx.index);
    if (!ks.length) return null;
    return ctx.indexUniform ? ctx.indexOffOf(ks[0]) : null;   // 不等长就不给全局偏移（避免错位算）
  })();
  ctx.indexAligned = !!(ctx.index && ctx.indexMeta && meta &&
    String(ctx.indexMeta.last || "").slice(0, 10) === String(meta.last || "").slice(0, 10) &&
    Object.keys(ctx.index).some(c => ctx.indexOffOf(c) != null));
  /* 当日大盘量能状态（缩量/中性/放量）。**界面、条件化回测、变体路由必须用同一份定义** ——
   * 三处各写一遍必然分叉。懒算 + 缓存：volumeStates 要遍历全池，不能每只股票算一次。 */
  ctx.volStateAt = function (dayIdx) {
    if (!ctx._vs) ctx._vs = volumeStates(ctx);
    return (ctx._vs && ctx._vs.byDay) ? (ctx._vs.byDay[dayIdx] || null) : null;
  };
  ctx.indexCloseAt = function (code, dayIdx) {
    if (!ctx.indexAligned) return null;
    const off = ctx.indexOffOf(code), b = ctx.index[code];
    if (off == null || !b || !Array.isArray(b.c)) return null;
    const i = dayIdx + off;
    return (i >= 0 && i < b.c.length && b.c[i] > 0) ? b.c[i] : null;
  };
  /* ★ 结果级 memo 的准入标记（见文件上方 memoWrap）。**故意不可枚举**：
   *   `Object.assign({}, ctx, …)` 造出的派生副本不会带上它，于是那些副本一律不参与缓存 ——
   *   宁可少命中，也不能让两个不同的 ctx 撞到同一个键。 */
  Object.defineProperty(ctx, "__fileBacked", { value: true, enumerable: false });
  return ctx;
}
/* 逐日预算环节强度（有缓存，避免每天都重算 792 只） */
function segFor(ctx, dayIdx) {
  if (!ctx.segCache) ctx.segCache = {};
  if (!ctx.segCache[dayIdx]) ctx.segCache[dayIdx] = chainStrengthAt(ctx.bars, ctx.stocks, dayIdx);
  return ctx.segCache[dayIdx];
}

/* 产业链**族名**：环节名到第一个分隔符为止。
 * 用途只有一个 —— 当 `CFG.FILTER.capByFamily` 打开时，把组合约束的粒度从
 * "精确子环节"提升到"同一条产业链"（见 CFG.FILTER 里 D2 的说明）。
 * 分隔符与审计脚本一致（`_audit_select.js` / `test_picks` 的族级监控锁用的是同一套），
 * 三处必须同源，否则"监控看到的"和"实际生效的"会是两件事。 */
const SEG_FAMILY_RE = /[\/·、,，\-—]/;
function chainFamilyOf(seg) {
  const s = String(seg == null ? "" : seg).trim();
  if (!s) return "-";
  const k = s.split(SEG_FAMILY_RE)[0].trim();
  return k || "-";
}

/* 选择逻辑只此一处：分数降序（rows 已排好）→ 单一环节上限 → 取前 top。
 * pickDay 与 panelReport 必须共用它，否则"面板测的规则"和"实际跑的规则"又会分叉
 * ——那正是 v1 三套记分卡问题的另一种形态。
 *
 * ★ opts.capByFamily：组合约束的粒度（不传则读 `CFG.FILTER.capByFamily`）。
 *   传 `false`/`true` 可**显式覆盖**，供 `capPlan()` 在同一面板上做 A/B。
 *   关时键 = 精确环节串（与从前逐字相同）；开时键 = 产业链族名。
 *   注意：**两条规则同时生效** —— 精确环节上限永远在，开族级只是再加一层，
 *   不会因为合族而放松任何一个已存在的约束。
 *
 * ★ opts.stickySet（**实验用**，默认不传 = 与从前逐字相同）：
 *   传入"昨日已在名单里"的代码集合与一个**名次带** band（默认 `CFG.STICKY.bandMult × top`）：
 *   第一轮先把**仍在带内的老面孔**按原顺序收进来，第二轮再用新面孔补满剩余名额。
 *   两轮共用同一个环节上限，且顺序完全确定 → 同输入两次跑出同一份名单。
 *   为什么用**名次带**而不是"分数差"：名次与 top 同尺度、跨日可比；
 *   分数差会被当日分数的整体分布带偏（今天普遍高分就全留、普遍低分就全换）。 */
function selectTop(rows, top, opts) {
  const o = opts || {};
  const byFam = o.capByFamily == null ? CFG.FILTER.capByFamily === true : o.capByFamily === true;
  const out = [], perKey = {}, cap = CFG.FILTER.maxPerSeg, taken = {};
  const keyOf = r => byFam ? chainFamilyOf(r.seg) : (r.seg || "-");
  const take = r => {
    const k = keyOf(r);
    if ((perKey[k] || 0) >= cap) return false;
    perKey[k] = (perKey[k] || 0) + 1;
    out.push(r); taken[r.code] = 1;
    return true;
  };
  const sticky = o.stickySet;
  if (sticky && typeof sticky.has === "function") {
    const band = o.stickyBand || Math.ceil(top * CFG.STICKY.bandMult);
    for (let i = 0; i < rows.length && i < band && out.length < top; i++) {
      if (sticky.has(rows[i].code)) take(rows[i]);
    }
  }
  for (let i = 0; i < rows.length && out.length < top; i++) {
    if (taken[rows[i].code]) continue;
    take(rows[i]);
  }
  return out;
}

/* ---------- 选出某一天的 top-N ----------
 * v2 流程：可回放打分排序 → 门槛过滤 → **轨道准入**（中线多四条）→ **组合约束**
 * （单一环节上限）→ 建议仓位。
 * 组合约束放在排序之后：v1 完全没有它，而第④项按环节加分会让同一环节的票一起冲进 top10，
 * 等于把集中度当成优点在奖励。
 * opts.track：short（缺省，与拆分前逐字一致）/ mid（多四条工程约束）。 */
function pickDay(ctx, dayIdx, opts) {
  const o = opts || {};
  const live = o.live === true;
  const legacy = o.legacy === true;
  const trk = trackOf(o);
  segFor(ctx, dayIdx);
  const rows = [];
  /* 门槛覆盖率：checked / skipped 逐日累计，随当日记录一起落盘 —— 不报覆盖率就等于隐瞒 */
  const cov = {};
  const bump = (kind, name) => { cov[name] = cov[name] || { checked: 0, skipped: 0 }; cov[name][kind]++; };
  ctx.stocks.forEach(st => {
    const snapRow = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks[st.code] : null;
    /* 当日涨跌幅：实盘取快照，回放从日线算（两者同源，收盘后应一致） */
    const bb = Signals.barsAt(ctx.bars, st.code, dayIdx);
    let chg1 = null;
    if (live && snapRow && snapRow.chg != null) chg1 = snapRow.chg;
    else if (bb && bb.c.length >= 2 && bb.c[bb.c.length - 2] > 0) chg1 = (bb.c[bb.c.length - 1] / bb.c[bb.c.length - 2] - 1) * 100;
    const m = scoreAt(Object.assign({}, ctx, { segByDay: ctx.segCache }), st.code, dayIdx, { live: live, legacy: legacy, fade: o.fade === true, cont: o.cont, variant: o.variant });
    /* ★ 因子算不出来（K 线不足 21 根 / 停牌 / 新股）必须**计入覆盖率**，不能静默丢。
     * 这一类是「数据缺口」而不是「被门槛剔除」—— 二者的含义完全不同（见 gatesOf 的 failCls）：
     * 数据缺口会在数据补齐后自动恢复，2026-09-24 外审里它被混进"进不了榜"一起读过。 */
    if (!m) { bump("skipped", "因子可算性（K线不足/停牌/新股）"); return; }
    m.name = st.name; m.seg = st.seg; m.preset = st.preset; m.chg1 = chg1;
    m.lockedUp = lockedAt(ctx.bars, st.code, dayIdx, "up");   // true/false/null(无 OHLC)
    const g = gatesOf(m, { live: live });
    g.checked.forEach(n => bump("checked", n));
    g.skipped.forEach(n => bump("skipped", n));
    if (!g.pass) { (m.gateFails = g.fails); m.gateFailsCls = g.failCls; m.gateHardOut = g.hardOut; return; }
    /* ── 轨道准入（中线多四条工程约束）──────────────────────────────────────
     * 放在基础门槛**之后、排序之前**：两榜的排序都是同一份 v2 分数，
     * 差别只在"谁有资格进榜"。剔除原因逐条计数（rejectOut），不报就等于隐瞒。 */
    if (trk.midFilter) {
      const adm = midAdmission(ctx, m, dayIdx);
      adm.checked.forEach(n => bump("checked", n));
      adm.skipped.forEach(n => bump("skipped", n));
      if (!adm.pass) {
        m.midFails = adm.detail;                       // 完整原因（带数值，供逐只解释）
        if (o.rejectOut) adm.fails.forEach(f => { o.rejectOut[f] = (o.rejectOut[f] || 0) + 1; });
        return;
      }
      m.midAdmission = { pass: true };
      /* 独立中线排序（实验）：dev60 模式按「距 MA60 偏离」从深到浅排，替代 v2 分数 */
      if (CFG.MID_FILTER.independentSort === "dev60") {
        const m60 = maAt(ctx.bars, m.code, dayIdx, 60);
        m.midDev60 = (m60 != null && m60 > 0 && m.price != null && m.price > 0) ? (m.price / m60 - 1) * 100 : 0;
      }
    }
    rows.push(m);
  });
  /* 稳定排序：分数降序、同分按代码升序 —— 保证同输入两次跑出完全一样的榜单。
   * dev60 实验模式下中线改按 midDev60 升序（越超跌越靠前）。 */
  const midDev = !!(trk.midFilter && CFG.MID_FILTER.independentSort === "dev60");
  rows.sort(midDev
    ? (a, b) => ((a.midDev60 - b.midDev60) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    : (a, b) => (b.score - a.score) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const top = selectTop(rows, o.top || CFG.top);
  const wts = suggestWeights(top, ctx, dayIdx);
  /* 门槛覆盖率经 coverageOut 传出，挂在**当日记录**上 —— 不逐条重复，也不污染选股行 */
  if (o.coverageOut) Object.assign(o.coverageOut, cov);
  /* 过程读数：进了多少只候选、准入放行多少只（界面要报"过滤器把它们分开了多少"） */
  if (o.statsOut) { o.statsOut.candidates = rows.length; o.statsOut.selected = top.length; }
  return top.map((m, i) => ({
    code: m.code, name: m.name, rank: i + 1,
    ago: (ctx.n - 1) - dayIdx,                 // ★ 距最新 K 线的偏移（不是日期）
    /* score 保留**全精度**：舍入只发生在显示层（前端 pkNum(p.score,1)），
     * 数据层四舍五入会让「榜单 /stock /bulk」三个端点分数不一致（实测 49.8 vs 49.8106…）。 */
    score: m.score,
    max: m.max, chg: m.chg1 == null ? null : Math.round(m.chg1 * 100) / 100,
    seg: m.seg, preset: m.preset, grade: m.grade,
    /* 非可回放项以**标签**呈现，不参与排序 */
    s30: m.s30, capYi: m.capYi, sizeBand: m.sizeBand, amountYi: m.amountYi, amountSrc: m.amountSrc,
    flowYi: m.mainFlowYi, weight: wts[i] == null ? null : wts[i],
    reasons: m.reasons.slice(0, 6)
  }));
}

/* ---------- 建议仓位：波动率缩放（逆波动率） ----------
 * 只用可回放的日线算 σ，是**公式**不是拟合参数：风险预算等权，波动大的少配。
 * ⚠ 上限必须用**水填充**实现：曾经的做法是"截断到 20% 再整体归一化" ——
 *   归一化会把被截断的值重新推过上限（实测出现 20.8%）。正确做法是把超限的钉在上限，
 *   超额部分只在**未钉死**的人里按原比例再分，迭代到收敛。
 * n 很少时 n×cap < 1 无解，此时把有效上限抬到 1/n，保证"合计 = 100% 且单人 ≤ 上限"两条同时成立。 */
function suggestWeights(rows, ctx, dayIdx) {
  const n = rows.length || 1;
  const inv = rows.map(m => {
    const bb = Signals.barsAt(ctx.bars, m.code, dayIdx);
    if (!bb || bb.c.length < 21) return null;
    const c = bb.c.slice(-21), rets = [];
    for (let k = 1; k < c.length; k++) if (c[k - 1] > 0) rets.push(c[k] / c[k - 1] - 1);
    if (rets.length < 10) return null;
    const mu = rets.reduce((a, x) => a + x, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, x) => a + (x - mu) * (x - mu), 0) / rets.length);
    return sd > 1e-6 ? 1 / sd : null;
  });
  const sum = inv.reduce((a, x) => a + (x || 0), 0);
  let w = inv.map(x => (sum > 0 && x != null) ? x / sum : 1 / n);
  const cap = Math.max(CFG.WEIGHT_CAP, 1 / n);
  for (let it = 0; it < 30; it++) {
    let over = 0, freeSum = 0;
    w.forEach(x => { if (x > cap + 1e-9) over += x - cap; else freeSum += x; });
    if (over <= 1e-9) break;
    if (freeSum <= 1e-9) break;
    w = w.map(x => x > cap - 1e-9 ? cap : x + over * (x / freeSum));
  }
  const pct = w.map(x => Math.round(x * 1000) / 10);
  /* 用**整数基点**分配，保证"合计正好 100.0% 且单人不超过上限"两条同时成立：
   * 先向下取整，余下的基点只加给当前最小的一项（最小项必然低于上限，除非全部贴顶），
   * 避免把已经被钉在上限的那一项再推上去。上限按 0.1% 精度上取整。 */
  const bp = w.map(x => Math.floor(x * 1000));
  const capBp = Math.ceil(cap * 1000);
  let rem = 1000 - bp.reduce((a, x) => a + x, 0);
  let guard = 0;
  while (rem > 0 && guard++ < 2000) {
    const kMin = bp.indexOf(Math.min.apply(null, bp));
    if (bp[kMin] >= capBp) break;
    bp[kMin] += 1; rem--;
  }
  while (rem < 0 && guard++ < 4000) {
    const kMax = bp.indexOf(Math.max.apply(null, bp));
    if (bp[kMax] <= 0) break;
    bp[kMax] -= 1; rem++;
  }
  return bp.map(x => Math.round(x) / 10);
}

/* ---------- 一日两榜（短线 / 中线）----------
 * **唯一**一处同时算两榜的地方：实盘（runToday）与回放（backfill）都走它，
 * 否则"实盘那一套"和"回放那一套"又会分叉（v1 三套记分卡的老毛病）。
 * 短线写在 `picks`（沿用旧字段名 —— 老日志、老数据包直接读得懂），中线写在 `picksMid`。
 * 中线额外输出被四条准入各剔掉多少只（midRejected）与放行数（midCandidates）：
 * 不报这个数，"两榜不同"就只是口号。 */
function pickBothTracks(ctx, dayIdx, opts) {
  const o = opts || {};
  const base = { live: o.live === true, top: o.top, variant: o.variant, fade: o.fade, cont: o.cont };
  const sc = {}; const mc = {};
  const sStats = {}, mStats = {}; const midRejected = {};
  const picks = pickDay(ctx, dayIdx, Object.assign({}, base, { track: "short", coverageOut: sc, statsOut: sStats }));
  const picksMid = pickDay(ctx, dayIdx, Object.assign({}, base, { track: "mid", coverageOut: mc, statsOut: mStats, rejectOut: midRejected }));
  const midRejN = Object.keys(midRejected).reduce((a, k) => a + midRejected[k], 0);
  return {
    picks: picks, picksMid: picksMid,
    coverage: sc, coverageMid: mc,
    midRejected: midRejected, midRejectedN: midRejN,
    /* 中线候选 = 通过全部准入的只数（取 top10 之前），短路与准入一比就能看出过滤器有多严 */
    midCandidates: mStats.candidates == null ? null : mStats.candidates,
    shortCandidates: sStats.candidates == null ? null : sStats.candidates,
    trackRule: { short: CFG.TRACKS.short.profile, mid: CFG.TRACKS.mid.profile }
  };
}

/* ---------- 当天（实盘） ---------- */
function runToday(ctx, opts) {
  const o = opts || {};
  const snap = ctx.snap;
  if (!snap || !snap.stocks) return { error: "market_latest.json 缺失（收盘后才有当日截面）" };
  const dayIdx = ctx.n - 1;
  const both = pickBothTracks(ctx, dayIdx, { live: true, top: o.top, variant: o.variant, fade: o.fade, cont: o.cont });
  const picks = both.picks;
  /* 当日是否有资金流：快照里有多数标的带 mainFlow 才算有 */
  let withFlow = 0, total = 0;
  Object.keys(snap.stocks).forEach(c => { total++; if (snap.stocks[c].mainFlow != null) withFlow++; });
  const flowOk = total > 0 && withFlow / total >= 0.5;
  const date = (function () {
    /* 选股是"以最新一根 K 线的收盘为截面" → 日期取 meta.last（那才是交易日）。
     * 快照 ts 是 UTC，用它会得到北京时间的**前一天**（如 09-15T16:51Z 实为 09-16 凌晨）。 */
    const last = String((ctx.meta && ctx.meta.last) || "").slice(0, 10).replace(/-/g, "");
    if (/^\d{8}$/.test(last)) return last;
    return String(snap.ts || "").slice(0, 10).replace(/-/g, "") || TZ.isoLocal().slice(0, 10).replace(/-/g, "");
  })();
  return { date: date, snapTs: snap.ts || "", barsLast: (ctx.meta && ctx.meta.last) || "",
    bf: false, flowOk: flowOk,
    /* ★ 组合约束的粒度也记进日志：它**会改变名单**（虽然实测只影响 ~0.5% 的只数），
     * 不记就会出现"同一份日志里混着两套准入规则却看不出来"——与 logRules 同一个道理。 */
    capFam: CFG.FILTER.capByFamily === true,
    flowCoverage: total ? Math.round(withFlow / total * 100) : 0,
    rule: CFG.rule, coverage: both.coverage, picks: picks,
    /* ★ 双榜：中线字段 + 两条准入的覆盖率/剔除直方图 */
    picksMid: both.picksMid, coverageMid: both.coverageMid,
    midRejected: both.midRejected, midRejectedN: both.midRejectedN,
    midCandidates: both.midCandidates, shortCandidates: both.shortCandidates,
    universe: ctx.stocks.length, dayIdx: dayIdx, n: ctx.n };
}

/* ---------- 回放过去若干日（标记 bf:true） ---------- */
function backfill(ctx, days, opts) {
  const o = opts || {};
  const out = [];
  /* 起始日与面板同一约束：①（位置）需要完整 POS_WIN 根，否则回放日的因子定义与实盘不同 */
  const start = Math.max(CFG.POS_WIN - 1, ctx.n - 1 - (days || 20));
  for (let i = start; i <= ctx.n - 1; i++) {
    const both = pickBothTracks(ctx, i, { live: false, top: o.top, variant: o.variant, fade: o.fade, cont: o.cont });
    if (!both.picks.length) continue;
    /* 回放日的日期：优先取真实交易日历（DATES_LONG），没有才从 meta.last 按自然日回推。
     * 日期只用于展示与"缺口"统计（连榜与前瞻收益走 ago 偏移），但自然日回推会把周末算成
     * 交易日、让跨度/缺口读数失真，所以有日历就用日历。 */
    const d = String(ctx.ymdOf(i) || "").replace(/-/g, "");
    out.push({ date: d, snapTs: "", bf: true, flowOk: false, flowCoverage: 0,
      capFam: CFG.FILTER.capByFamily === true,
      rule: CFG.rule, n: ctx.n, coverage: both.coverage, picks: both.picks,
      picksMid: both.picksMid, coverageMid: both.coverageMid,
      midRejected: both.midRejected, midRejectedN: both.midRejectedN,
      midCandidates: both.midCandidates, shortCandidates: both.shortCandidates, dayIdx: i });
  }
  return out;
}

/* ---------- 日志读写（并集合并 —— 部署带入旧日志也不会丢天） ---------- */
function logPath(dir) { return path.join(dir || DIR, LOG_NAME); }
function loadLog(dir) {
  const p = logPath(dir);
  if (!fs.existsSync(p)) return { updated: null, meta: { rule: CFG.rule, top: CFG.top }, days: [] };
  try {
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    if (!j || !Array.isArray(j.days)) throw new Error("days 不是数组");
    return { updated: j.updated || null, meta: Object.assign({ rule: CFG.rule, top: CFG.top }, j.meta || {}), days: j.days };
  } catch (e) {
    /* 损坏不静默覆盖：先留证据再新建，否则用户积累的连榜历史会无声消失 */
    try { fs.writeFileSync(path.join(dir || DIR, "picks_log.bad." + Date.now() + ".json"), fs.readFileSync(p)); } catch (e2) { }
    return { updated: null, meta: { rule: CFG.rule, top: CFG.top }, days: [], corrupt: e.message };
  }
}
/* 按 date 并集合并：同一天以新数据为准，旧日志里其它天原样保留。
 * ⚠ 但**实盘日（bf=false）不被回放日（bf=true）覆盖** —— 回放没有资金项、且
 * 股性/质量带前视偏差，用它盖掉实盘记录会静默降低数据质量。
 * 实测踩过：回放的最后一日本来就是今天，结果日志天数比预期少 1，实盘记录被换掉。
 *
 * ★ 唯一例外：实盘日的**坐标已过期**（staleLive）。历史源端延长（60 → 210 → 400 → 640 根）
 * 或 640 根滚动窗口前移，会让旧记录的 dayIdx 整体漂移，不再对应它的 date。此时那条实盘记录
 * 既不能用（下游 okDay 会按 n/rule 筛掉它）、又挡着正确的回放记录落盘，造成「面板有、日志缺」
 * 的一致性漂移。这类过期实盘记录应由回放日（按当前 K 线重算、坐标自洽）接管；非过期实盘日
 * 仍坚持不被回放覆盖（保留真实资金项）。 */
function mergeDays(oldDays, newDays, ctx) {
  const by = {};
  const staleLive = d => {
    if (!ctx || typeof ctx.dayIdxOfDate !== "function" || !d || d.dayIdx == null) return false;
    const i = ctx.dayIdxOfDate(d.date);
    return i != null && i !== d.dayIdx;
  };
  const put = d => {
    if (!d || !d.date) return;
    const cur = by[d.date];
    if (cur && cur.bf === false && d.bf === true && !staleLive(cur)) return;
    by[d.date] = d;
  };
  (oldDays || []).forEach(put);
  (newDays || []).forEach(put);
  return Object.keys(by).sort().map(k => by[k]);
}
/* ★ 保存日志前，把每条记录的 `ago` **按当前面板重算**（四十五轮补）。
 * 为什么：`ago` 是**派生量**（"距最新一根 bar 的偏移"），而日志里的 `date` 才是绝对坐标。
 * 一旦之后又追加了新 bar，旧记录里存的 ago 就整体偏一天 —— 实测日志里两条记录的 ago 都是 0
 * （20260915 与 20260916），"date ↔ ago 可反推"这条不变量直接被打破。
 * 连榜/验证本来就按 date 定位（不受影响），但**留着一个会悄悄变旧的派生字段就是埋雷**：
 * 下游（界面、AI 接口、任何按 ago 取数的脚本）都会拿到错位的一天。
 * 重算不改变任何结论，只让"写入即自洽"。 */
function restampAgo(days, ctx) {
  if (!ctx || typeof ctx.dayIdxOfDate !== "function") return 0;
  let n = 0;
  (days || []).forEach(d => {
    const i = ctx.dayIdxOfDate(d.date);
    if (i == null) return;
    const a = (ctx.n - 1) - i;
    ["picks", "picksMid"].forEach(f => {
      (d[f] || []).forEach(p => { if (p && p.ago !== a) { p.ago = a; n++; } });
    });
  });
  return n;
}
function saveLog(dir, log, ctx) {
  const days = mergeDays(log.days, [], ctx).slice(-CFG.keepDays);
  const restamped = restampAgo(days, ctx);
  const out = { updated: TZ.isoLocal(), meta: Object.assign({ rule: CFG.rule, top: CFG.top }, log.meta || {}), days: days };
  fs.writeFileSync(logPath(dir), JSON.stringify(out), "utf8");
  return { saved: true, path: logPath(dir), days: days.length, bytes: fs.statSync(logPath(dir)).size, restamped: restamped };
}

/* ---------- 连榜 ---------- */
/* 日志日的**可测量**筛选：一条轨道只有在"那一天确实记了这份名单"时才能参与连榜。
 *
 * 为什么必须这样：拆榜之前的老日志只有 `picks`（=短线榜），没有 `picksMid`。
 * 把"缺字段"当成"当天没入选"会**凭空打断中线连榜**（历史越长，假断裂越多）；
 * 当成"入选"更糟（虚构记录）。正确做法是**既不算入选也不算缺席** —— 与"服务端漏跑"
 * 同一套语义（不打断、用 gaps 如实暴露），并把漏测天数报出来（unmeasuredDays）。
 * 返回 { field, days, unmeasured, total }。 */
function listDays(days, opts) {
  const o = opts || {};
  const field = o.listField || "picks";
  const all = (days || []).slice();
  const ruleOk = o.rule ? all.filter(d => !d.rule || d.rule === o.rule) : all;
  const measured = ruleOk.filter(d => Array.isArray(d[field]));
  measured.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { field: field, days: measured, total: ruleOk.length, unmeasured: ruleOk.length - measured.length };
}

/* 连榜语义（见计划）：以最后一个**可测量**日志日结尾的连续入选段。
 * 服务端没跑的日子（以及该轨道当时还没开始记的日子）在序列里不存在 → 既不打断连榜、
 * 也不虚构，而是用 gaps 如实显示。opts.listField 决定读哪一份名单（短线 picks / 中线 picksMid）。 */
function streaks(days, opts) {
  const o = opts || {};
  const ld = listDays(days, o);
  const list = ld.days;
  const field = ld.field;
  if (!list.length) return [];
  const inDay = list.map(d => { const s = {}; (d[field] || []).forEach(p => { s[p.code] = p; }); return s; });
  const lastIdx = list.length - 1;
  const lastDate = list[lastIdx].date;
  const codes = {};
  inDay.forEach(s => Object.keys(s).forEach(c => { codes[c] = 1; }));
  const dayMs = d => { const t = Date.parse(String(d).slice(0, 4) + "-" + String(d).slice(4, 6) + "-" + String(d).slice(6, 8) + "T00:00:00Z"); return isNaN(t) ? null : t; };
  const out = [];
  Object.keys(codes).forEach(c => {
    /* 末次入选日 */
    let end = -1;
    for (let i = lastIdx; i >= 0; i--) { if (inDay[i][c]) { end = i; break; } }
    if (end < 0) return;
    /* 从 end 往前找连续段 */
    let start = end;
    while (start - 1 >= 0 && inDay[start - 1][c]) start--;
    const seg = list.slice(start, end + 1);
    const flowDays = seg.filter(d => d.flowOk && (d[field] || []).some(p => p.code === c)).length;
    const bfDays = seg.filter(d => d.bf).length;
    const d0 = dayMs(seg[0].date), d1 = dayMs(seg[seg.length - 1].date);
    const spanDays = (d0 != null && d1 != null) ? Math.round((d1 - d0) / 86400000) + 1 : seg.length;
    const lastPick = inDay[end][c];
    const missed = end === lastIdx ? 0 : (function () {
      const a = dayMs(lastDate), b = dayMs(seg[seg.length - 1].date);
      return (a != null && b != null) ? Math.round((a - b) / 86400000) : null;
    })();
    out.push({
      code: c, name: lastPick.name, seg: lastPick.seg, preset: lastPick.preset,
      streak: seg.length, spanDays: spanDays, gaps: Math.max(0, spanDays - seg.length),
      flowDays: flowDays, bfDays: bfDays, track: o.track || null, listField: field,
      lastDate: seg[seg.length - 1].date, isCurrent: end === lastIdx,
      missedDays: missed, bestRank: Math.min.apply(null, seg.map(d => inDay[list.indexOf(d)][c].rank)),
      lastScore: lastPick.score, lastRank: lastPick.rank, reasons: lastPick.reasons
    });
  });
  out.sort((a, b) => (b.isCurrent - a.isCurrent) || (b.streak - a.streak) || (a.code < b.code ? -1 : 1));
  return o.current === true ? out.filter(x => x.isCurrent) : out;
}

/* ---------- 前瞻收益验证：连榜越长是否越值得建仓（**按轨道分别验**） ---------- */
function verify(days, ctx, opts) {
  const o = opts || {};
  const hs = o.horizons || CFG.horizons;
  const field = o.listField || "picks";
  const rows = streaks(days, { listField: field });
  const byCode = {}; rows.forEach(r => { byCode[r.code] = r; });
  /* opts.rule：只统计该规则的日志日（同 streaks，避免混规则）；同样只统计**可测量**的日子 */
  const list = listDays(days, { listField: field, rule: o.rule }).days;
  /* 逐日回放：算出"那一天"该股的连榜天数，再取其前瞻收益 —— 用当天的连榜状态，
   * 而不是用今天的连榜天数去追溯历史（那是前视） */
  const streakAt = {};
  const acc = {};       // bucket → h → [ret]
  const maeAcc = {};    // bucket → h → [mae]
  const buckets = ["1", "2", "3", "4+"];
  const flowBuckets = ["有资金确认", "无资金确认"];
  buckets.concat(flowBuckets).forEach(b => { acc[b] = {}; maeAcc[b] = {}; hs.forEach(h => { acc[b][h] = []; maeAcc[b][h] = []; }); });
  /* 每个期限下"真正贡献了成熟样本的交易日"集合：样本量 ≠ 证据量，独立性要单独报 */
  const dayHit = {}; hs.forEach(h => { dayHit[h] = new Set(); });
  let pending = 0, matured = 0, dateFallback = 0;
  const n = ctx.n;
  list.forEach(d => {
    const present = {};
    (d[field] || []).forEach(p => { present[p.code] = 1; });
    /* ⚠ 必须把"这一天没入选"的代码清零 —— 否则隔了几天又出现会被错算成连续入选，
     * 而这个数正是 verify 要检验的对象（拿错的自变量去验证因变量毫无意义）。 */
    Object.keys(streakAt).forEach(c => { if (!present[c]) delete streakAt[c]; });
    (d[field] || []).forEach(p => {
      const prev = streakAt[p.code] || 0;
      const cur = prev + 1;
      streakAt[p.code] = cur;
      const b = cur >= 4 ? "4+" : String(cur);
      /* ★ 用**日期**定位 bar，而不是用 ago —— 见 ctx.dayIdxOfDate 的注释。
       *   ago 是记录时相对的：向后追加一根 bar，所有历史记录的 ago 就整体少算一天。
       *   日期是绝对坐标；查不到才回退 ago（并计入 dateFallback，供上面如实披露）。 */
      const byDate = ctx.dayIdxOfDate ? ctx.dayIdxOfDate(d.date) : null;
      if (byDate == null) dateFallback++;
      const i = byDate != null ? byDate : (n - 1) - p.ago;
      const bb = ctx.bars[p.code];
      if (!bb || !Array.isArray(bb.c) || i < 0 || !(bb.c[i] > 0)) return;
      hs.forEach(h => {
        if (i + h >= bb.c.length) { pending++; return; }
        const ret = (bb.c[i + h] / bb.c[i] - 1) * 100;
        acc[b][h].push(ret);
        maeAcc[b][h].push(maeOf(bb.c, i, h));
        acc[d.flowOk ? "有资金确认" : "无资金确认"][h].push(ret);
        dayHit[h].add(d.date);          // 该期限下真正贡献了成熟样本的**交易日**数（独立性口径）
        matured++;
      });
    });
    /* 出现缺日（日志日不连续）时不要把连榜续上 —— 用日期跨度判断 */
  });
  const pack = (keys) => {
    const out = {};
    keys.forEach(b => {
      out[b] = {};
      hs.forEach(h => {
        const st = statsOf(acc[b][h]);
        const mae = statsOf(maeAcc[b][h]);
        out[b][h] = { n: st.n, mean: st.mean, median: st.median, win: st.win, std: st.std,
          mae: mae.mean, verdict: verdict(st, CFG.minSample) };
      });
    });
    return out;
  };
  const H = hs[hs.length - 1];
  return { horizons: hs, buckets: pack(buckets), flow: pack(flowBuckets),
    sample: { matured: matured, pending: pending, days: list.length,
      maturedDays: dayHit[H] ? dayHit[H].size : 0,
      maturedDaysByH: (function () { const m = {}; hs.forEach(h => { m[h] = dayHit[h].size; }); return m; })() } };
}

/* ============================================================================
 * 全横截面面板 + 两假设拆分（回答"新进"与"持续"到底是不是同一回事）
 *
 * 为什么不再只用 picks_log 分桶：日志只有"每天 top10"，30 日 = 300 个观测，且
 * 高度重叠。同样 61 根 K 线，改成**全池每天都打分**就能得到上万股票日，才有资格
 * 谈"结论"。两者互不替代：
 *   verify() = 对**实盘规则本身**的实测（含资金项、含真实入选记录），样本小
 *   panel    = 对"入选天数"这个构念的横截面检验（无资金项），样本大
 *
 * 三种口径缺一不可：
 *   ① mean     绝对前瞻收益 —— 会被大盘beta污染
 *   ② exc      个股收益 − 当日全截面均值 —— 去掉"当天大盘涨跌"这个共同因素
 *   ③ resid    把 score 对 prev20 **正交化**后再对 [prev20, score⊥] 回归的残差。
 *              ⚠ 旧版直接对 [score, prev20] 回归，但 prev20 与 score 的 ②项是**同一个量**
 *              （chg20 ≡ prev20），两个回归量共线 —— 那一列其实无效。见 panel.corrScorePrev20。
 *   ④ netAt{h} 固定期限净收益（扣往返成本）—— 跨组可比的那一列
 *
 * ⚠ 面板的独立样本要用 **非重叠窗口数** 衡量（天数 ÷ 前瞻期限），不是相邻交易日数：
 *   20 日前瞻下 60 个相邻交易日只有 3 个独立窗口。
 * ==========================================================================*/
const SPLIT_H = [5, 20];                      // 面板只报这两个期限：建仓/加仓 ≈ 持有数周
const SPLIT_DEFS = [{ key: "top10", top: 10 }, { key: "top30", top: 30 }, { key: "top100", top: 100 }];
const SPLIT_GROUPS = ["new", "hold2", "hold3", "none"];   // hold = hold2 ∪ hold3，打包时合并

/* profile 解析：期限 + 退出规则。排序不受它影响 —— 它只决定"怎么评估"。 */
function profileOf(opts) {
  const o = opts || {};
  const key = CFG.PROFILE_ALIAS[o.profile] || o.profile || CFG.profile;
  const p = CFG.PROFILES[key] || CFG.PROFILES.short;
  return { key: CFG.PROFILES[key] ? key : "short", label: p.label, mainH: o.mainHorizon || p.mainH,
    horizons: o.horizons || p.horizons, hold: o.hold || p.hold };
}
/* 净收益序列（扣往返成本）—— 短线口径下"赢"应该是"净 > 0"，不是"毛 > 0.5%" */
function netOf(arr, rtc) { return arr.map(x => x - rtc); }
function winNetOf(arr, rtc) {
  const a = arr.filter(x => x != null && isFinite(x));
  if (!a.length) return null;
  return a.filter(x => x - rtc > CFG.winThresholdNet).length / a.length * 100;
}

/* 最小二乘（法方程 + 高斯消元）。X 为 n×k（首列常数项），y 为 n；奇异返回 null。
 * 只用 3 列、样本近千，闭式解足够；不引第三方库（本项目零 npm 依赖）。 */
function fitOLS(X, y) {
  const n = X.length, k = (X[0] || []).length;
  if (!n || !k || n < k + 2) return null;
  const A = [], b = new Array(k).fill(0);
  for (let i = 0; i < k; i++) A.push(new Array(k + 1).fill(0));
  for (let r = 0; r < n; r++) {
    for (let i = 0; i < k; i++) {
      b[i] += X[r][i] * y[r];
      for (let j = 0; j < k; j++) A[i][j] += X[r][i] * X[r][j];
    }
  }
  for (let i = 0; i < k; i++) A[i][k] = b[i];
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-9) return null;
    const t = A[col]; A[col] = A[piv]; A[piv] = t;
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const f = A[r][col] / A[col][col];
      if (!f) continue;
      for (let c2 = col; c2 <= k; c2++) A[r][c2] -= f * A[col][c2];
    }
  }
  const out = [];
  for (let i = 0; i < k; i++) out.push(A[i][k] / A[i][i]);
  return out;
}
/* 逐日残差化：**先正交化，再回归**。
 * ⚠ 曾直接对 [score, prev20] 回归 —— 但 prev20 与 score 里的 ② 项是**同一个量**：
 *   scoreAt 的 chg20 = c[dayIdx]/c[dayIdx-20] − 1，panelDays 的 prev20 也是它，恒等。
 *   两个回归量严重共线 → 残差不再是"摘掉追高后的净效应"，系数也不稳定。
 *   做法：先把 score 对 prev20 正交化得 score⊥，再对 [prev20, score⊥] 回归。
 *   同时返回该日的 corr(score, prev20)，把共线程度**显示出来**而不是藏起来。
 * 返回 { corr, ok }；样本不足返回 null。 */
function residualize(rows, keyY, outKey) {
  const use = rows.filter(r => r[keyY] != null && isFinite(r.score) && isFinite(r.prev20));
  const n = use.length;
  if (n < 12) return null;
  let mS = 0, mP = 0;
  use.forEach(r => { mS += r.score; mP += r.prev20; });
  mS /= n; mP /= n;
  let sxy = 0, sxx = 0, syy = 0;
  use.forEach(r => { const dx = r.score - mS, dy = r.prev20 - mP; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; });
  const corr = (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
  /* ① score ⊥ prev20 */
  const bSP = sxx > 0 ? sxy / sxx : 0;
  const aSP = mS - bSP * mP;
  const orth = use.map(r => r.score - (aSP + bSP * r.prev20));
  /* ② y ~ [prev20, score⊥] */
  const X = use.map((r, i) => [1, r.prev20 - mP, orth[i]]);
  const y = use.map(r => r[keyY]);
  const c = fitOLS(X, y);
  if (!c) return { corr: corr, ok: false };
  use.forEach((r, i) => { r[outKey] = y[i] - (c[0] + c[1] * (r.prev20 - mP) + c[2] * orth[i]); });
  return { corr: corr, ok: true };
}

/* 面板装载：逐日给**全池**打分并排序，附带当日基准、超额、残差。
 * 剔除口径与 pickDay 完全一致（名称/涨停/质量 D），否则面板与真实榜单会对不上。 */
/* 退出规则回放：从**次日**开始逐日判定，先触发的先离场（无前视）。
 * 规则顺序：硬止损 −8% → 止盈 +25% → 收盘跌破 MA20 → 持有满 20 日到期。
 * v1 完全没有退出定义，所以只能算"固定 N 日收益"；有了它才算得出"这笔交易怎么活下来"。 */
function exitOutcome(ctx, code, i, opts) {
  const o = opts || {};
  const bb = ctx.bars[code];
  if (!bb || !Array.isArray(bb.c)) return null;
  const c = bb.c, H = o.hold || CFG.HOLD;
  const entry = c[i];
  if (!(entry > 0)) return null;
  /* 跌停一字卖不掉 → 顺延到下一个能卖的交易日。持有天数**照实累计**（不假装没占用时间），
   * 这就是"套在里面"的真实代价；顺延上限 maxDefer 天，超出就按窗口未走完处理。 */
  const maxDefer = o.maxDefer == null ? 10 : o.maxDefer;
  const maxHold = H.maxDays + maxDefer;
  let deferred = 0, k = 0;
  while (k < maxHold) {
    k++;
    let j = i + k;
    if (j > c.length - 1) return { days: k - 1, gross: null, net: null, why: "窗口未走完", deferred: deferred };
    while (lockedAt(ctx.bars, code, j, "down") === true && k < maxHold && j + 1 <= c.length - 1) {
      deferred++; k++; j++;
    }
    if (j > c.length - 1) return { days: k - 1, gross: null, net: null, why: "窗口未走完", deferred: deferred };
    const ret = (c[j] / entry - 1) * 100;
    if (ret <= H.stopPct) return { days: k, gross: ret, net: ret - CFG.roundTripCostPct, why: "硬止损", deferred: deferred };
    if (ret >= H.takePct) return { days: k, gross: ret, net: ret - CFG.roundTripCostPct, why: "止盈", deferred: deferred };
    const a = Math.max(0, j - H.maExit + 1);
    const seg = c.slice(a, j + 1);
    if (seg.length >= 5) {
      const ma = seg.reduce((x, y) => x + y, 0) / seg.length;
      if (c[j] < ma) return { days: k, gross: ret, net: ret - CFG.roundTripCostPct, why: "跌破MA" + H.maExit, deferred: deferred };
    }
    if (k >= H.maxDays) return { days: k, gross: ret, net: ret - CFG.roundTripCostPct, why: "到期", deferred: deferred };
  }
  return null;
}

/* 面板装载：逐日给**全池**打分并排序，附带当日基准、超额、残差、退出结果。
 * opts.profile 决定期限与退出规则（默认 CFG.profile）。 */
function panelDays(ctx, opts) {
  const o = opts || {};
  const prof = profileOf(o);
  const hs = (o.horizons || prof.horizons).slice().sort((a, b) => a - b);
  const maxH = Math.max.apply(null, hs);
  const n = ctx.n;
  const start = o.start != null ? o.start : 20;      // 打分需要 21 根（含当日）
  const end = o.end != null ? o.end : n - 1 - maxH;  // 最长前瞻窗口必须走完，否则剔掉该日
  /* ★ memo：**2026-09-18 实测**单次面板 6.0–7.4s（空载）/ 10.5s（并发干扰时），共 335 天 × 日约 643 行；
   *   而一个 buildPack 要用十来份不同的面板 ⇒ 不缓存整条收盘导出确实会多几分钟。
   *   ⚠ **只在 `ctx._panelCache` 存在时启用**（由 buildPack 在一次导出内挂上、结束即清空）。
   *   为什么不做成 ctx 生命周期的默认缓存：**实测一份面板常驻 234–273MB**
   *   （此前注释写的"约 80MB/份"已过时三倍 —— 因子变多 + 面板变长），一个 ctx 挂 6 份就是 1.5GB 以上；
   *   测试进程会建十几个 ctx，实测直接 **V8 heap OOM**（4GB）。
   *   默认不缓存 → 语义与从前完全一致（可被 GC、无隐藏保留），只在真正需要它的那条路径上开。
   *   命中即返回**同一个对象**；契约：调用方不得原地修改返回值。
   * ★ 2026-09-18 补：**别打"把面板缓存搬到进程级"的主意** —— 本轮实测过（见 `AI改码效率核查.md`）：
   *   面板级缓存要 GB 级容量才可能命中（shortPlan 一次 5 份、promotionCheck 5 份），
   *   收益上限却只有 ~18%。改走**结果级** memo（文件上方的 `memoWrap`）：
   *   缓存"整次调用的返回值"（3.7–184KB，structuredClone 1ms 级），不缓存面板本身。 */
  const memo = ctx._panelCache || null;
  const memoKey = memo ? [prof.key, o.variant || CFG.variant, hs.join("-"),
    o.top == null ? CFG.top : o.top, o.fade === true ? 1 : 0, o.cont === false ? 0 : 1,
    o.legacy === true ? 1 : 0, o.start == null ? "" : o.start, o.end == null ? "" : o.end].join("|") : null;
  if (memo && memo[memoKey]) return memo[memoKey];
  const done = v => { if (memo) memo[memoKey] = v; return v; };
  if (!(end > start)) return done({ error: "K 线不足：面板需 ≥" + (22 + maxH) + " 根，现有 " + n });
  const days = [];
  const volCov = {};
  let skippedShortWin = 0;
  for (let i = start; i <= end; i++) {
    /* ①（位置）需要完整 POS_WIN 根，否则因子定义会随日期漂移 —— 不足的日子直接剔除 */
    if (i + 1 < CFG.POS_WIN) { skippedShortWin++; continue; }
    segFor(ctx, i);                                   // 先算好该日环节强度，再交给 scoreAt
    const csi = Object.assign({}, ctx, { segByDay: ctx.segCache });
    const rows = [];
    let volOk = 0;
    ctx.stocks.forEach(st => {
      const m = scoreAt(csi, st.code, i, { live: false, legacy: o.legacy === true, fade: o.fade === true, cont: o.cont, variant: o.variant });
      if (!m) return;
      const bb = ctx.bars[st.code];
      if (!bb || !Array.isArray(bb.c)) return;
      const c = bb.c;
      m.name = st.name;
      m.chg1 = (i >= 1 && c[i - 1] > 0) ? (c[i] / c[i - 1] - 1) * 100 : null;
      m.lockedUp = lockedAt(ctx.bars, st.code, i, "up");     // 一字涨停买不到（回放同样成立）
      if (!passes(m)) return;                         // 与 pickDay 同一套硬性剔除
      const bv = Signals.barsAt(ctx.bars, st.code, i);
      if (bv && Array.isArray(bv.v) && bv.v[bv.v.length - 1] != null) volOk++;
      const r = { code: st.code, name: st.name, seg: st.seg, score: m.score, grade: m.grade,
        chg1: m.chg1,   /* 当日涨跌%：左侧复盘(lsTurn)要用"当日涨≥2%"，此前只算了没存 */
        /* ★ 四个因子原值 + MA20 布尔：IC 矩阵（尺度匹配原则）要用。
         * 此前只存总分，于是"哪个因子适合哪个期限"根本无法回答。 */
        f_pos: m.posPct, f_trend: m.chg20, f_vol: m.volRatio, f_chain: m.seg20,
        f_ma20: m.aboveMa20 === true ? 1 : 0,
        /* ★ 候选因子池（可回放）：IC 矩阵逐格量它们 —— 没量过的因子不等于没用的因子 */
        fx_rev1: m.extra && m.extra.rev1, fx_rev5: m.extra && m.extra.rev5,
        fx_gap1: m.extra && m.extra.gap1, fx_amp1: m.extra && m.extra.amp1,
        fx_clv: m.extra && m.extra.clv, fx_dev5: m.extra && m.extra.dev5,
        fx_dev20: m.extra && m.extra.dev20, fx_dev60: m.extra && m.extra.dev60,
        fx_rng20: m.extra && m.extra.rng20, fx_up20: m.extra && m.extra.up20,
        fx_amt5_20: m.extra && m.extra.amt5_20,
        /* ★ 股性（可回放版）：σ/振幅/大涨/涨停四项，30 日窗口（与 s30 同一套定义，不含换手项） */
        fx_char30: m.extra && m.extra.char30,
        /* ★ PIT 基本面（本轮新增）：公告日门槛已在 extraFactors 里把住 */
        fx_fyq1: m.extra && m.extra.fyq1, fx_froeH1: m.extra && m.extra.froeH1,
        /* ★ 环节广度：读当日 segCache 的 breadth（成员站上 MA20 占比） */
        fx_chainBreadth: m.extra && m.extra.chainBreadth,
        /* ★ 筹码（CYQ）：与日线同一日期轴的长历史（cyq_bars_long.js），缺失即整列 null */
        fx_cyqW: m.extra && m.extra.cyqW, fx_cyqK: m.extra && m.extra.cyqK,
        fx_cyqTw5: m.extra && m.extra.cyqTw5, fx_cyqTk20: m.extra && m.extra.cyqTk20,
        prev20: (i >= 20 && c[i - 20] > 0) ? (c[i] / c[i - 20] - 1) * 100 : null };
      hs.forEach(h => { if (i + h <= c.length - 1 && c[i] > 0) r["f" + h] = (c[i + h] / c[i] - 1) * 100; });
      /* 次日开盘入场：这是短线真正拿得到的价格。与上面的"收盘价入场"并列输出，
       * 两者的差就是"信号在隔夜跳空里已经走掉的部分"。开盘涨停则记为不可成交。 */
      const ent = entryOpenAt(ctx.bars, st.code, i);
      if (ent.price != null) {
        r.entryOpen = ent.price;
        r.entryBlocked = !ent.ok;
        if (ent.ok) hs.forEach(h => { const j = i + h; if (j <= c.length - 1 && c[j] > 0) r["fo" + h] = (c[j] / ent.price - 1) * 100; });
      } else r.entryBlocked = null;
      const xo = exitOutcome(ctx, st.code, i, { hold: prof.hold });
      if (xo) { r.xg = xo.gross; r.xn = xo.net; r.xd = xo.days; r.xw = xo.why; r.xdef = xo.deferred || 0; }
      rows.push(r);
    });
    volCov[i] = rows.length ? Math.round(volOk / rows.length * 100) : 0;
    /* 稳定排序与 pickDay 同款：分数降序、同分代码升序。
     * 字段叫 scoreRank（纯分数序）—— pickDay 的 rank 是**选择顺序**（含环节上限后的 1..N），
     * 两者语义不同，曾经同名，容易读错。 */
    rows.sort((a, b) => (b.score - a.score) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    rows.forEach((r, k) => { r.scoreRank = k + 1; });
    const mkt = {}, corrDiag = {};
    hs.forEach(h => {
      const st = statsOf(rows.map(r => r["f" + h]));
      mkt[h] = { n: st.n, mean: st.mean, median: st.median, win: st.win };
      rows.forEach(r => { if (r["f" + h] != null && st.mean != null) r["e" + h] = r["f" + h] - st.mean; });
      const rz = residualize(rows, "f" + h, "r" + h);
      corrDiag[h] = rz ? round1(rz.corr) : null;
    });
    days.push({ i: i, rows: rows, mkt: mkt, corr: corrDiag });
  }
  return done({ days: days, horizons: hs, start: days.length ? days[0].i : start, end: end, maxH: maxH,
    volCoverageByDay: volCov, skippedShortWin: skippedShortWin });
}
function round1(v) { return round(v, 2); }

/* 两假设拆分报告（进 picks_data.js 的 split 字段） */
function panelReport(ctx, opts) {
  const o = opts || {};
  if (!ctx || !ctx.n || !ctx.bars || !ctx.stocks) return { error: "上下文不完整" };
  const built = panelDays(ctx, o);
  if (built.error) return { error: built.error };
  const days = built.days, hs = built.horizons;
  const defs = o.defs || SPLIT_DEFS;
  const prof = profileOf(o);
  const H = hs.indexOf(prof.mainH) >= 0 ? prof.mainH : hs[hs.length - 1];   // 主口径 = profile 定的那档
  const out = {
    panel: {
      start: built.start, end: built.end, days: days.length, universe: ctx.stocks.length,
      barsN: ctx.n, barsSource: ctx.barsSource || null, barsLong: ctx.barsLong === true,
      ohlc: ctx.ohlc || null,
      horizons: hs, mainHorizon: H,
      /* 独立窗口数 = floor(天数 / 主口径期限)。**不是**"相邻交易日数" ——
       * 20 日前瞻下 60 个相邻日只有 3 个独立窗口，用相邻天数当独立性指标会严重高估。 */
      indepWindows: Math.floor(days.length / H),
      skippedShortWin: built.skippedShortWin || 0,
      corrScorePrev20: (function () {
        const m = {};
        hs.forEach(h => {
          const a = days.map(d => (d.corr || {})[h]).filter(x => x != null);
          m[h] = a.length ? round1(a.reduce((x, y) => x + y, 0) / a.length) : null;
        });
        return m;
      })(),
      segSize: (function () {
        const cnt = {};
        ctx.stocks.forEach(s => { cnt[s.seg] = (cnt[s.seg] || 0) + 1; });
        const a = Object.keys(cnt).map(k => cnt[k]).sort((x, y) => x - y);
        if (!a.length) return null;
        return { segs: a.length, min: a[0], p50: a[Math.floor(a.length / 2)], max: a[a.length - 1],
          single: a.filter(x => x === 1).length, le2: a.filter(x => x <= 2).length };
      })(),
      definitions: defs.map(d => "top" + d.top),
      eligibleAvg: Math.round(days.reduce((s, d) => s + d.rows.length, 0) / Math.max(1, days.length)),
      volCoverageByDay: built.volCoverageByDay,
      scorecard: o.legacy === true ? "picks-v1（旧，含前视项）" : "picks-v2（现行，只用可回放项）",
      profile: prof.key, profileLabel: prof.label, holdRule: prof.hold,
      maxScore: o.legacy === true ? 85 : CFG.MAX2,
      warmup: "首个交易日无法判断是否'新进' → 不计入新进/持续分组",
      /* 变体：配置的是哪条、以及**实际用到**的规则混合（auto 会逐日切）。
       * 不披露混合就等于让两套排序的入选记录混在一起被当成一套来读（与 logRules 同一个道理）。 */
      variantCfg: varKey(o.variant),
      variantLabel: (CFG.VARIANTS[varKey(o.variant)] || {}).label || varKey(o.variant),
      variantMix: (function () {
        const m = {};
        days.forEach(d => d.rows.forEach(r => { if (r.variant) m[r.variant] = (m[r.variant] || 0) + 1; }));
        return m;
      })()
    },
    baseline: {}, defs: {},
    exitRule: {
      rule: prof.hold.maxDays + " 日内：先触发的先离场 —— 硬止损 " + prof.hold.stopPct + "% / 止盈 +" +
        prof.hold.takePct + "% / 收盘跌破 MA" + prof.hold.maExit + " / 持有满 " + prof.hold.maxDays + " 日到期",
      profile: prof.key, profileLabel: prof.label,
      roundTripCostPct: round1(CFG.roundTripCostPct),
      costNote: "往返成本 = 2×(滑点 " + (CFG.COST.slip * 100) + "% + 佣金 " + (CFG.COST.commission * 100) +
        "%) + 印花税 " + (CFG.COST.stamp * 100) + "% = " + round1(CFG.roundTripCostPct) + "%",
      comparability: "⚠ xnet/xd 是**各按自己规则离场**的结果，各组持有期不同 → **不能横向比收益**。" +
        "横向比较请用固定期限净收益 netAt / netAtOpen（同期限、同成本，各组可比）。",
      breakEvenNote: "★ 短线最关键的一条：毛收益/天几乎不随持有期变化（实测 −0.11%/天 vs −0.09%/天），" +
        "但**成本/天 = " + round1(CFG.roundTripCostPct) + "% ÷ 平均持有天数** —— 持有期从 7.1 天缩到 1 天，" +
        "它从 0.042% 涨到 0.300%（7 倍）。所以每一档要打平，毛超额至少要达到 requiredGrossPerDay。" +
        "换手成本才是短线的对手，不是市场。"
    },
    notes: [
      "mean＝绝对前瞻收益；exc＝减去当日全截面均值（去掉大盘beta）；netAt{h}＝mean − 往返成本（固定期限、跨组可比）",
      "resid＝把 score 对 prev20 **正交化**后再回归的残差（见 panel.corrScorePrev20：这个相关系数接近 1 说明 ②项与 prev20 本是同一个量，旧版直接回归两者是共线的）",
      "结论列取自 exc（超额），不是 mean —— 大盘涨的时候谁都是正的，绝对收益说明不了选股能力",
      "prev20＝入选前 20 日涨幅的组均值，用来直接观察'连榜久是不是因为已经涨过'",
      "xnet＝按退出规则持有到离场的净收益，**仅供看'这套规则会怎么结束'，不可跨组比收益**"
    ],
    limitations: [
      "面板覆盖 " + days.length + " 个交易日（已用长历史 daily_bars_long.js；受 20 日前瞻与 " + CFG.POS_WIN +
        " 日位置窗口限制）→ **非重叠窗口**只有约 " + Math.floor(days.length / H) + " 个（= 天数 ÷ " + H +
        "），远少于日数 —— 独立性要看窗口数，不是相邻交易日数",
      "面板用的是**现行 v2 记分卡**（位置/趋势/量能/环节，满分 " + CFG.MAX2 + "）—— 它与实盘逐字相同，所以这里的结论可直接外推",
      "量能项逐日覆盖率见 panel.volCoverageByDay；长历史落地后应接近 100%",
      "残差化控制了分数水平（正交化后）与前 20 日涨幅，未控制行业/市值/流动性暴露",
      "股票池为当下池（幸存者偏差）；净收益已扣往返成本"
    ]
  };
  hs.forEach(h => {
    const all = [];
    days.forEach(d => d.rows.forEach(r => { if (r["f" + h] != null) all.push(r["f" + h]); }));
    const st = statsOf(all);
    out.baseline[h] = { n: st.n, mean: round1(st.mean), median: round1(st.median), win: round(st.win, 1) };
  });
  /* 持有天数分布（只用 top10 定义的入选/对照两组，所以累加器放在 defs 循环外，
   * 只在 def.top === 10 时累加，避免三档重复计数）。
   * 「短线到底持多久」是操作习惯问题，均值会被一两个满仓天数拖偏，分布才看得出来。 */
  const xdSel = {}, xdCtl = {};
  const bumpXd = (o, v) => { const k = Math.round(v); o[k] = (o[k] || 0) + 1; };
  defs.forEach(def => {
    const acc = {}, prev20 = {};
    /* 分半段留出：前/后各一半的独立统计。**改排序这种改动必须看留出段**，
     * 只看全样本会把"在整段上都碰巧"当成规律（前几轮否掉连榜与 fade 靠的就是这一条）。 */
    const MID = Math.floor(days.length / 2);
    const hacc = [{}, {}];
    SPLIT_GROUPS.forEach(k => {
      prev20[k] = [];
      acc[k] = { xn: [], xg: [], xd: [], xw: {}, blocked: 0, openN: 0, defer: 0 };
      hs.forEach(h => { acc[k][h] = { f: [], e: [], r: [], fo: [] }; });
      [0, 1].forEach(hi => {
        hacc[hi][k] = { f: {}, e: {} };
        hs.forEach(h => { hacc[hi][k].f[h] = []; hacc[hi][k].e[h] = []; });
      });
    });
    const streakAt = {};
    let selected = 0, warmup = 0;
    /* 量能条件化：按当日大盘量能状态再分一层桶（只在 top10 上做，避免数据包膨胀）。
     * 状态用 volumeStates（与界面显示同一份定义）。 */
    const vsByDay = def.top === 10 ? volumeStates(ctx).byDay : {};
    const regAcc = {};
    /* 逐日分组均值：合并 n 会把"同一段行情"重复计上万次，日级配对才是重叠窗口下的诚实口径 */
    const dayAcc = days.map(() => ({}));
    days.forEach((day, di) => {
      const sel = {};
      /* 与 pickDay 用同一个 selectTop：面板必须检验**实际在跑的那条规则**（含环节上限） */
      selectTop(day.rows, def.top).forEach(r => { sel[r.code] = 1; });
      /* 缺席清零 —— 与 verify 同一个坑：不清零会把"隔几天又出现"错算成连续入选 */
      Object.keys(streakAt).forEach(c => { if (!sel[c]) delete streakAt[c]; });
      Object.keys(sel).forEach(c => { streakAt[c] = (streakAt[c] || 0) + 1; });
      const da = dayAcc[di];
      day.rows.forEach(r => {
        let k;
        if (!sel[r.code]) k = "none";
        else {
          selected++;
          if (di === 0) { warmup++; return; }         // 首日"是否新进"不可知
          const s = streakAt[r.code];
          k = s <= 1 ? "new" : (s === 2 ? "hold2" : "hold3");
        }
        if (r.prev20 != null) prev20[k].push(r.prev20);
        /* 持有天数分布：入选组 vs 对照组。`xd` 是按退出规则模拟出来的实际天数 */
        if (def.top === 10 && r.xd != null) bumpXd(k === "none" ? xdCtl : xdSel, r.xd);
        if (def.top === 10) {
          const st = vsByDay[day.i];
          if (st) {
            const byG = (regAcc[st] = regAcc[st] || {});
            const cell = (byG[k] = byG[k] || { f: {}, e: {} });
            hs.forEach(h => {
              if (r["f" + h] != null) (cell.f[h] = cell.f[h] || []).push(r["f" + h]);
              if (r["e" + h] != null) (cell.e[h] = cell.e[h] || []).push(r["e" + h]);
            });
          }
        }
        if (r.xn != null) { acc[k].xn.push(r.xn); acc[k].xg.push(r.xg); acc[k].xd.push(r.xd);
          acc[k].xw[r.xw] = (acc[k].xw[r.xw] || 0) + 1; }
        if (r.entryBlocked === true) acc[k].blocked++;
        if (r.xdef) acc[k].defer += r.xdef;
        const hi = di < MID ? 0 : 1;
        hs.forEach(h => {
          if (r["f" + h] != null) {
            acc[k][h].f.push(r["f" + h]);
            hacc[hi][k].f[h].push(r["f" + h]);
          }
          if (r["fo" + h] != null) { acc[k][h].fo.push(r["fo" + h]); acc[k].openN++; }
          if (r["e" + h] != null) {
            acc[k][h].e.push(r["e" + h]);
            hacc[hi][k].e[h].push(r["e" + h]);
          }
          if (r["r" + h] != null) acc[k][h].r.push(r["r" + h]);
          if (r["e" + h] != null) {
            const cell = ((da[k] = da[k] || {})[h] = da[k][h] || { n: 0, sum: 0 });
            cell.n++; cell.sum += r["e" + h];
          }
        });
      });
    });
    const groups = {};
    ["new", "hold", "hold2", "hold3", "none"].forEach(g => {
      const src = g === "hold" ? ["hold2", "hold3"] : [g];
      groups[g] = {};
      hs.forEach(h => {
        let f = [], e = [], r = [], fo = [];
        src.forEach(s => { f = f.concat(acc[s][h].f); e = e.concat(acc[s][h].e); r = r.concat(acc[s][h].r);
          fo = fo.concat(acc[s][h].fo); });
        const sf = statsOf(f), se = statsOf(e), sr = statsOf(r), so = statsOf(fo);
        groups[g][h] = { n: sf.n, mean: round1(sf.mean), win: round(sf.win, 1),
          /* winNet＝**净收益 > 0** 的比例。旧的 win 用"毛 > 0.5%"，在 0.30% 成本下
           * 会把"净只剩 0.3%"的交易也算成赢 —— 短线口径下那个指标没有意义。 */
          winNet: round(winNetOf(f, CFG.roundTripCostPct), 1),
          /* netAt＝固定期限的**净**收益（扣往返成本）—— 跨组可比的那一列 */
          netAt: sf.mean == null ? null : round1(sf.mean - CFG.roundTripCostPct),
          /* netAtOpen＝次日开盘入场、同样扣成本的净收益（短线真正拿得到的价格） */
          nOpen: so.n, netAtOpen: so.mean == null ? null : round1(so.mean - CFG.roundTripCostPct),
          exc: round1(se.mean), resid: round1(sr.mean), verdict: verdict(se, CFG.minSample) };
      });
      const pv = g === "hold" ? prev20.hold2.concat(prev20.hold3) : prev20[g];
      groups[g].prev20 = round1(statsOf(pv).mean);
      groups[g].entryBlocked = (g === "hold" ? ["hold2", "hold3"] : [g]).reduce((a, s) => a + acc[s].blocked, 0);
      /* 退出规则口径：净收益（已扣往返成本）+ 平均持有天数 + 离场原因分布 */
      const xsrc = g === "hold" ? ["hold2", "hold3"] : [g];
      let xn = [], xg = [], xd = [], xw = {};
      xsrc.forEach(s => { xn = xn.concat(acc[s].xn); xg = xg.concat(acc[s].xg); xd = xd.concat(acc[s].xd);
        Object.keys(acc[s].xw).forEach(w => { xw[w] = (xw[w] || 0) + acc[s].xw[w]; }); });
      const sx = statsOf(xn);
      const stDays = statsOf(xd).mean;
      groups[g].exit = { n: sx.n, gross: round1(statsOf(xg).mean), net: round1(sx.mean),
        win: round(sx.win, 1),
        winNet: round(winNetOf(xg, CFG.roundTripCostPct), 1),
        days: round1(stDays),
        /* netPerDay＝净收益 ÷ 平均持有天数；requiredGrossPerDay＝成本 ÷ 平均持有天数。
         * 这两个量才是短线的核心：持有期越短，成本被重复计费得越频繁。 */
        netPerDay: (stDays > 0 && sx.mean != null) ? round1(sx.mean / stDays) : null,
        requiredGrossPerDay: stDays > 0 ? round1(CFG.roundTripCostPct / stDays) : null,
        /* deferred＝因跌停一字卖不掉而被迫顺延的天数合计（短线里这是真实代价） */
        deferred: xsrc.reduce((a, s) => a + acc[s].defer, 0),
        verdict: verdict(sx, CFG.minSample), why: xw };
    });
    /* 日级配对："持续"当天是否跑赢"新进"。合并 n 把同一段行情重复计数上万次，
     * 这里退到"天"这一层：21 天里有几天持续占优 —— 重叠窗口下唯一诚实的显著性口径。
     * 两组当日均需 ≥3 只才计入，避免 top10 每天只有 1-2 只的噪声。 */
    const diffs = [];
    let holdBetter = 0, newBetter = 0;
    days.forEach((day, di) => {
      const da = dayAcc[di] || {};
      const raw = g => (da[g] && da[g][H]) || null;
      const cn = raw("new");
      const a = (cn && cn.n >= 3) ? cn.sum / cn.n : null;
      const h2 = raw("hold2"), h3 = raw("hold3");          // "持续" = hold2 ∪ hold3，按 n 加权合并
      const hn = (h2 ? h2.n : 0) + (h3 ? h3.n : 0);
      const hold = hn >= 3 ? ((h2 ? h2.sum : 0) + (h3 ? h3.sum : 0)) / hn : null;
      if (a == null || hold == null) return;
      diffs.push(hold - a);
      if (hold > a) holdBetter++; else if (hold < a) newBetter++;
    });
    const paired = { h: H, days: diffs.length, holdBetter: holdBetter, newBetter: newBetter,
      meanDiff: round1(statsOf(diffs).mean), note: "两组当日均需 ≥3 只才计入；天数少于此则不可判" };
    out.defs["top" + def.top] = { top: def.top, selected: selected, warmupExcluded: warmup, groups: groups, paired: paired };
    /* 分半段留出（只算 new/hold/none × 全部期限的 n/mean/exc/netAt —— 够判"方向是否一致"）。
     * 只在 o.halves 时算，免得给数据包加无谓体积。 */
    if (o.halves === true) {
      out.defs["top" + def.top].halves = [0, 1].map(hi => {
        const hg = {};
        ["new", "hold", "none"].forEach(g => {
          const src = g === "hold" ? ["hold2", "hold3"] : [g];
          hg[g] = {};
          hs.forEach(h => {
            let f = [], e = [];
            src.forEach(s => { f = f.concat(hacc[hi][s].f[h]); e = e.concat(hacc[hi][s].e[h]); });
            const sf = statsOf(f), se = statsOf(e);
            hg[g][h] = { n: sf.n, mean: round1(sf.mean), exc: round1(se.mean),
              netAt: sf.mean == null ? null : round1(sf.mean - CFG.roundTripCostPct) };
          });
        });
        return { days: hi === 0 ? MID : days.length - MID, groups: hg };
      });
    }
    /* 量能条件化：把 top10 按当日量能状态拆开，回答"缩量时这套规则是不是更差" */
    if (def.top === 10) {
      out.byRegime = {};
      Object.keys(regAcc).forEach(st => {
        out.byRegime[st] = {};
        ["new", "hold", "hold2", "hold3", "none"].forEach(g => {
          const src = g === "hold" ? ["hold2", "hold3"] : [g];
          out.byRegime[st][g] = {};
          hs.forEach(h => {
            let f = [], e = [];
            src.forEach(s2 => {
              const c2 = regAcc[st][s2];
              if (c2 && c2.f[h]) f = f.concat(c2.f[h]);
              if (c2 && c2.e[h]) e = e.concat(c2.e[h]);
            });
            const sf = statsOf(f), se = statsOf(e);
            out.byRegime[st][g][h] = { n: sf.n, mean: round1(sf.mean),
              netAt: sf.mean == null ? null : round1(sf.mean - CFG.roundTripCostPct),
              exc: round1(se.mean), winNet: round(winNetOf(f, CFG.roundTripCostPct), 1),
              verdict: verdict(se, CFG.minSample) };
          });
        });
      });
      out.byRegimeDays = days.reduce((a, d) => { const s2 = vsByDay[d.i]; if (s2) a[s2] = (a[s2] || 0) + 1; return a; }, {});
    }
  });
  /* ── 「短线持仓多久」───────────────────────────────────────────────────────
   * 这是操作习惯问题，必须回答得比"5 日内"更具体：均值会被少数满仓天数拖偏，
   * 所以均值 / 中位 / 分布一起给。必须是**实测**（由退出规则模拟），不是把上限当答案。 */
  out.panel.exitDist = (function () {
    const stat = (o) => {
      const ks = Object.keys(o).map(Number).sort((a, b) => a - b);
      const n = ks.reduce((a, k) => a + o[k], 0);
      if (!n) return null;
      const mean = ks.reduce((a, k) => a + k * o[k], 0) / n;
      let cum = 0, median = null;
      ks.forEach(k => { cum += o[k]; if (median == null && cum >= n / 2) median = k; });
      const pct = {};
      ks.forEach(k => { pct[k] = round(o[k] / n * 100, 1); });
      return { n: n, mean: round1(mean), median: median, max: ks[ks.length - 1], pct: pct };
    };
    return { selected: stat(xdSel), control: stat(xdCtl), maxDays: prof.hold.maxDays,
      note: "持有天数由**退出规则**模拟得出（" + prof.hold.maxDays + " 日内先触发的先离场），" +
        "不是评估前瞻期限；从**次日起**判定（T+1，当天买不能当天卖）" };
  })();

  /* ── 大盘基准（指数口径）────────────────────────────────────────────────
   * out.baseline 是**池内等权**，也是 exc 的基准：它回答「在池子里挑得准不准」。
   * 指数基准回答另一个问题：「这套池子 / 这套选股相对大盘有没有超额」。
   * 两者都要有 —— 只有池内相对，就是拿 beta 当 alpha（全池一起跑输时池内超额可以很漂亮）。 */
  out.panel.index = (function () {
    const IP = indexPrimaryFor(ctx);
    if (!ctx.index || !ctx.indexAligned) {
      return { ok: false, pick: IP,
        reason: ctx.indexError || "指数序列未对齐（index_bars.js 缺失，或其末根日期与日线缓存不一致）" };
    }
    const names = (ctx.indexMeta && ctx.indexMeta.names) || {};
    const bench = {};
    Object.keys(ctx.index).forEach(code => {
      const b = ctx.index[code];
      if (!b || !Array.isArray(b.c) || b.c.length < ctx.n) return;
      const off = ctx.indexOffOf(code);            // ★ 逐个指数各算偏移（上游行数不保证等长）
      if (off == null) return;
      const mk = {};
      hs.forEach(h => {
        const a = [];
        days.forEach(d => {
          const i = d.i + off, j = i + h;
          if (i < 0 || j >= b.c.length) return;
          if (b.c[i] > 0 && b.c[j] > 0) a.push((b.c[j] / b.c[i] - 1) * 100);
        });
        const st = statsOf(a);
        mk[h] = { n: st.n, mean: round1(st.mean) };
      });
      bench[code] = { name: names[code] || code, kind: ((ctx.indexMeta && ctx.indexMeta.kinds) || {})[code] || null, mk: mk };
    });
    const P = IP.primary;
    const bp = bench[P] ? bench[P].mk : null;
    const theme = {};
    hs.forEach(h => {
      theme[h] = (bp && bp[h].mean != null && out.baseline[h].mean != null)
        ? round1(out.baseline[h].mean - bp[h].mean) : null;
    });
    return { ok: true, primary: P, primaryName: (bench[P] && bench[P].name) || P, pick: IP,
      theme: theme, bench: bench, off: ctx.indexOffOf(P), uniform: ctx.indexUniform,
      barsN: ctx.index[P] ? ctx.index[P].c.length : null,
      last: (ctx.indexMeta && ctx.indexMeta.last) || null,
      note: "theme{h} = 池等权 h 日收益 − 主基准 h 日收益；vsIndex{h} = 个股 − 主基准 = exc + theme。" +
        "主基准由**池流通市值中位数**实测选定，不写死。对齐用**序列末尾**且**逐个指数各算偏移**" +
        "（上游各指数行数不保证等长，实测出现过 601/600 混排；日期字符串回推不跳周末，也不可靠）。" };
  })();
  /* 组级 vsIndex：exc 是池内相对，vsIndex 才是相对大盘。两者都要摆出来。 */
  if (out.panel.index && out.panel.index.ok) {
    const ix = out.panel.index, bm = ix.bench[ix.primary].mk;
    let rec = 0, recAt = null, recBig = 0, recBigAt = null, recNone = null;
    Object.keys(out.defs).forEach(k => {
      const d = out.defs[k];
      Object.keys(d.groups).forEach(g => {
        hs.forEach(h => {
          const m = d.groups[g][h];
          if (!m || m.mean == null || !bm[h] || bm[h].mean == null) return;
          m.vsIndex = round1(m.mean - bm[h].mean);
          /* 自检：vsIndex 与 exc + theme **并不恒等** —— exc 是"逐日等权"（每天一样重），
           * vsIndex 是混合池化（每个股票日一样重），差 = 组内日间样本数不均。
           * 实测：对照组(n≈8.5万)≈0，n≥1000 的组 ≤0.07pp，最小分组(n=39) 0.27pp。
           * 摆出来（同级残差/净胜率自检）：这个差一旦变大，说明对齐或权重出了问题。 */
          if (m.exc != null && ix.theme[h] != null) {
            const gap = Math.abs(m.vsIndex - (m.exc + ix.theme[h]));
            if (gap > rec) { rec = gap; recAt = k + "/" + g + "@" + h + "日"; }
            if (m.n >= 1000 && gap > recBig) { recBig = gap; recBigAt = k + "/" + g + "@" + h + "日"; }
            if (g === "none" && h === hs[0]) recNone = gap;
          }
        });
      });
    });
    ix.reconcile = { max: round(rec, 3), at: recAt, maxBig: round(recBig, 3), bigAt: recBigAt,
      none: recNone == null ? null : round(recNone, 3),
      why: "exc 逐日等权、vsIndex 混合池化 → 差＝组内日间样本数不均。全池对照组应≈0，n≥1000 的对应 ≤0.1pp；" +
        "差变大就是对齐或权重的信号（不是噪声，别忽略）" };
  }
  /* raw 只给测试/变体对照做"面板榜单 == 真实榜单"的一致性核对，不进数据包。
   * `sel` 用与 pickDay 同一个 selectTop（含环节上限）—— 只比 score 前 10 会把
   * "被环节上限挤掉"的差异算进"变体差异"，那是两条规则混在一起。 */
  if (o.raw === true) out.raw = days.map(d => ({ i: d.i,
    codes: d.rows.slice(0, 10).map(r => r.code),
    sel: selectTop(d.rows, SPLIT_DEFS[0].top).map(r => r.code),
    top30: d.rows.slice(0, 30).map(r => r.code) }));
  return out;
}

/* 逐日大盘量能状态（缩量/中性/放量）：按"近 5 日均量 / 前 5 日均量"，与 marketRegime 同一口径。
 * 抽出来是为了让「界面显示的状态」与「量能条件化回测用的状态」**用同一个定义** ——
 * 两处各写一遍迟早会分叉。 */
function volumeStates(ctx) {
  const bars = ctx && ctx.bars ? ctx.bars : {};
  const codes = Object.keys(bars);
  const vlen = codes.length && Array.isArray(bars[codes[0]].v) ? bars[codes[0]].v.length : 0;
  if (!vlen) return { byDay: {}, series: [], days: 0, start: 0 };
  const start = ctx.n - vlen;
  const v = [];
  for (let d = start; d <= ctx.n - 1; d++) {
    let s = 0;
    codes.forEach(cc => { const b = bars[cc]; const x = b.v ? b.v[d - start] : null; if (x > 0) s += x; });
    v.push(s);
  }
  const byDay = {};
  for (let i = 9; i < v.length; i++) {
    let m = 0, p = 0;
    for (let k = i; k > i - 5; k--) m += v[k];
    for (let k = i - 5; k > i - 10; k--) p += v[k];
    m /= 5; p /= 5;
    if (!(p > 0)) continue;
    const r = m / p;
    byDay[start + i] = r <= 0.90 ? "缩量" : (r >= 1.10 ? "放量" : "中性");
  }
  return { byDay: byDay, series: v, days: vlen, start: start };
}

/* ============================================================================
 * 大盘量能状态（"结合大盘成交量"这件事的可用部分）
 *
 * 历史：曾经这里只做"显示状态"，因为量能序列只有 21 天、与前瞻窗口只重叠 1 天。
 * 长历史落地后（210 天量能）**数据前提已满足**，条件化回测见 panelReport 的 byRegime。
 * ==========================================================================*/
function marketRegime(dir, ctx, opts) {
  const o = opts || {};
  const c = ctx || buildCtx(dir, {});
  if (c.error) return { error: c.error };
  const bars = c.bars, n = c.n, codes = Object.keys(bars);
  /* ① 成交额（元）：history/ 存档逐日累积，这是唯一能长期变长的来源 */
  const amount = [];
  try {
    const hd = path.join(dir || DIR, "history");
    fs.readdirSync(hd).filter(f => /^\d{8}\.json$/.test(f)).sort().forEach(f => {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(hd, f), "utf8"));
        const st = j.stocks || {};
        let s = 0, cnt = 0;
        Object.keys(st).forEach(k => { const a = st[k].amount; if (a > 0) { s += a; cnt++; } });
        if (cnt) amount.push({ date: f.slice(0, 8), sum: s, n: cnt });
      } catch (e) { }
    });
  } catch (e) { }
  /* ② 成交量：daily_bars.v 只有最近 vn 日 */
  const vlen = bars[codes[0]] && Array.isArray(bars[codes[0]].v) ? bars[codes[0]].v.length : 0;
  const vol = [];
  if (vlen) {
    const start = n - vlen;
    for (let d = start; d <= n - 1; d++) {
      let s = 0;
      codes.forEach(cc => { const b = bars[cc]; const x = b.v ? b.v[d - start] : null; if (x > 0) s += x; });
      vol.push({ dayIdx: d, sum: s });
    }
  }
  const v = vol.map(x => x.sum);
  const ma5 = v.length >= 5 ? v.slice(-5).reduce((a, b) => a + b, 0) / 5 : null;
  /* 「缩量行情」是**趋势**判断，不是"今天比 5 日均量低" —— 后者会把趋势性缩量显示成"中性"。
   * 所以主判据用 ma5 / 前 5 日均量（last5 vs prev5），当日比值只作细节展示。 */
  const prev5 = v.length >= 10 ? v.slice(-10, -5).reduce((a, b) => a + b, 0) / 5 : null;
  const last = v.length ? v[v.length - 1] : null;
  const ratio = (ma5 && last) ? last / ma5 : null;                                  // 当日 / 近 5 日均量
  const trendRatio = (ma5 && prev5) ? ma5 / prev5 : null;                           // 近 5 日均量 / 前 5 日均量
  const state = trendRatio == null ? "未知"
    : (trendRatio <= 0.90 ? "缩量" : (trendRatio >= 1.10 ? "放量" : "中性"));
  /* 逐日量能状态：用于**实算**面板区间跨越了几种状态（E4 的前置条件）。
   * 曾经 marketStates 写死为 1 → E4 分支永远不可能触发。 */
  const stateOf = i => {
    if (i < 9) return null;
    let m = 0, p = 0;
    for (let k = i; k > i - 5; k--) m += v[k];
    for (let k = i - 5; k > i - 10; k--) p += v[k];
    m /= 5; p /= 5;
    if (!(p > 0)) return null;
    const r = m / p;
    return r <= 0.90 ? "缩量" : (r >= 1.10 ? "放量" : "中性");
  };
  /* 面板区间（dayIdx）—— 只有落在量能覆盖内的日子才算数 */
  const lo = o.start != null ? o.start : (vol.length ? vol[0].dayIdx : 0);
  const hi = o.end != null ? o.end : (vol.length ? vol[vol.length - 1].dayIdx : -1);
  const inPanel = {};
  vol.forEach((x, i) => {
    if (x.dayIdx < lo || x.dayIdx > hi) return;
    const s = stateOf(i);
    if (s) inPanel[s] = (inPanel[s] || 0) + 1;
  });
  const panelStates = Object.keys(inPanel).length;
  const need = (o.horizon || 20) + 20;
  const overlapDays = vol.filter(x => x.dayIdx <= hi && x.dayIdx >= lo).length;
  const canBacktest = overlapDays >= ((o.horizon || 20) + 60);
  return {
    state: state, ratio: round1(ratio), trendRatio: round1(trendRatio),
    /* ★ 口径显性化（2026-09-24 外审）：state 与 ratio 测的**不是同一件事**，
     *   把它们并排展示时极易被读成"两个口径在打架"，进而编出一个并不存在的矛盾
     *   （曾据此写过"所以现在不该重仓"——那是错误推理：真正的减仓理由是隔夜 risk-off）。
     *   机器可读地写清各自的定义，报告层就不必再靠印象。 */
    stateBasis: "trend",
    stateFormula: "近5日均量 / 前5日均量（含当日）",
    ratioFormula: "当日量 / 近5日均量",
    ratioMeaning: "**单日读数**，只是 5 日均量里的 1/5 —— 它偏低不等于趋势缩量，两者不一致是结构性的、不是矛盾；" +
      "单日读数噪声大，不要用它单独下结论。",
    lastYi: last == null ? null : round(last / 1e8, 2),
    ma5Yi: ma5 == null ? null : round(ma5 / 1e8, 2),
    prev5Yi: prev5 == null ? null : round(prev5 / 1e8, 2),
    volDays: v.length, volFromDayIdx: vol.length ? vol[0].dayIdx : null,
    volSeries: vol.map(x => round(x.sum / 1e8, 2)),
    /* 面板区间内实算的量能状态数与构成 + 量能条件化回测是否已可做 */
    panelStates: Math.max(1, panelStates), panelStatesDetail: inPanel,
    panelRange: [lo, hi], overlapDays: overlapDays, canBacktest: canBacktest,
    amountDays: amount.length, amountSeries: amount.slice(-12).map(x => ({ date: x.date, yi: round(x.sum / 1e8, 0) })),
    note: "大盘量能来自 daily_bars.v（最近 " + v.length + " 日）与 history/ 存档的 amount（" + amount.length +
      " 日）。状态按「近 5 日均量 / 前 5 日均量」判定（趋势），当日/5 日均量只作细节。" +
      (canBacktest
        ? "量能序列已覆盖面板区间 " + overlapDays + " 天（跨越 " + Math.max(1, panelStates) + " 种状态）→ **量能条件化回测的数据前提已满足**。"
        : "量能条件化选股需要「序列 ≥ 前瞻期 + 60 天」，当前覆盖面板 " + overlapDays +
          " 天 → 还差 " + Math.max(0, (o.horizon || 20) + 60 - overlapDays) + " 天，此处只如实显示状态，不给结论。")
  };
}

/* ============================================================================
 * 方向层：当日 A 股宽度（涨/跌家数、中位涨跌、下跌占比）+ 一句话方向判定
 *
 * 为什么必须有这一层（2026-09-24 外审）：选股是**第二层**问题。2026-09-24 是普跌日
 * （池内 765/929 下跌、中位 −1.30%、创业板 −1.84%），当天给出的一切"超额 +0.2%"名单，
 * 对应的真实收益都是**绝对亏 1%**。把"跌得少"当"选股有效"呈现，是用相对量掩盖绝对决策。
 * 所以报告必须先出方向层（决定仓位），再出选择层（决定买谁）。
 *
 * 口径：池内「收盘 vs 前收」，与回放同源；有快照时（dayIdx = n−1 且 live）优先用快照涨跌幅。
 * **只用池子自身**，不依赖指数数据（指数在 index_bars.js 缺失时不可用）。
 * ==========================================================================*/
function breadthAt(ctx, dayIdx, opts) {
  const o = opts || {};
  const live = o.live === true;
  const snap = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks : null;
  /* ★ 快照只在**与日线末根同一天**时才用。快照是"最近一次抓取"，而日线末根可能是更早的一天
   *   （盘中、次日盘前都会这样）。不问日期就用快照，会把"今天盘中"的涨跌贴到"昨天"的记录上 ——
   *   2026-09-24 12:12 实测踩到过：日线 09-23、快照是 09-24 午盘，宽度被算成 −1.30% 却标 date=09-23。
   *   这与 scoreAt 里成交额那处提防的是同一类前视。
   *   ⚠ 比较的是 ts 的 **UTC 日期**（快照 ts 形如 `2026-09-24T16:55:03Z`）：盘后/晚间写入时
   *     它的 UTC 日期恰好等于当日交易日；若快照是次日**盘前**写的（UTC 已跨日），会判为不同日
   *     而回退日线 —— 方向是**保守**的（宁可不用，也不用错）。 */
  const ymd = v => String(v || "").slice(0, 10).replace(/-/g, "");
  const snapDay = ymd(ctx.snap && ctx.snap.ts);
  const barDay = ymd(ctx.meta && ctx.meta.last);
  const snapSameDay = !!(snapDay && barDay && snapDay === barDay);
  const useSnap = !!snap && (o.useSnap === true || (live && snapSameDay));
  let up = 0, dn = 0, flat = 0, lu = 0, ld = 0, n = 0;
  const chgs = [];
  ctx.stocks.forEach(st => {
    const code = st.code;
    let chg = null;
    if (useSnap && snap[code] && snap[code].chg != null) chg = snap[code].chg;
    else {
      const b = ctx.bars[code];
      if (!b || !Array.isArray(b.c)) return;
      const a = b.c[dayIdx - 1], z = b.c[dayIdx];
      if (!(a > 0) || !(z > 0)) return;
      chg = (z / a - 1) * 100;
    }
    if (chg == null || !isFinite(chg)) return;
    const lt = limitOf(code);
    n++;
    chgs.push(chg);
    if (chg > 0) up++; else if (chg < 0) dn++; else flat++;
    if (chg >= lt - 0.6) lu++;
    if (chg <= -(lt - 0.6)) ld++;
  });
  if (!n) return { n: 0, up: 0, dn: 0, flat: 0, medChg: null, dnShare: null, limitUp: 0, limitDn: 0,
    meanChg: null, level: "unknown", verdict: "宽度不可算（无行情）", note: "",
    src: "none", snapDay: snapDay || null, barDay: barDay || null, snapSameDay: snapSameDay };
  chgs.sort((a, b) => a - b);
  const med = chgs.length % 2 ? chgs[(chgs.length - 1) / 2] : (chgs[chgs.length / 2 - 1] + chgs[chgs.length / 2]) / 2;
  const mean = chgs.reduce((a, b) => a + b, 0) / chgs.length;
  const dnShare = dn / n;
  return Object.assign({
    n: n, up: up, dn: dn, flat: flat, medChg: round2(med), meanChg: round2(mean),
    dnShare: round2(dnShare * 100), limitUp: lu, limitDn: ld,
    /* 口径透明：用的哪一份数据、两边日期是否一致。不一致时一律回退日线。 */
    src: useSnap ? "snapshot" : "bars", snapDay: snapDay || null, barDay: barDay || null,
    snapSameDay: snapSameDay,
    /* ★ 报告纪律：这一层存在的意义就是**排在名单之前**。 */
    note: "方向层 —— 先看这行再谈选谁：名单的「超额」只说明跌得比平均少，不等于赚钱。"
  }, breadthVerdict(dnShare));
}

/* 方向判定：把"下跌占比"翻成一句可执行的话。
 * ★ 抽出来共用，是为了让**实盘核对脚本**（盘中实时行情）与 `breadthAt`（日线/快照）
 *   给出**同一套措辞** —— 否则两处各写一套阈值，又会出现"同一件事两种说法"。
 * 阈值是**约定值**不是拟合参数：>0.70 恐慌性普跌 / >0.60 普跌 / >0.50 偏弱 / ≥0.40 分化 / <0.40 偏强。 */
function breadthVerdict(dnShare) {
  /* ⚠ 必须显式判 null/NaN：`null >= 0` 在 JS 里是 **true**（null 转 0），
   *   写成 `!(dnShare >= 0)` 会让"宽度不可算"落进"偏强"这一档 —— 实测踩到过。 */
  if (dnShare == null || !isFinite(dnShare)) return { level: "unknown", verdict: "宽度不可算（无行情）" };
  const p = (dnShare * 100).toFixed(0);
  let level, verdict;
  if (dnShare > 0.70) { level = "panic"; verdict = "**普跌日**：下跌占比 " + p + "% → 先控仓位，选股的意义小于仓位"; }
  else if (dnShare > 0.60) { level = "weak"; verdict = "**普跌日**：下跌占比 " + p + "% → 先控仓位，再谈选谁"; }
  else if (dnShare > 0.50) { level = "tiltDown"; verdict = "偏弱分化（下跌 " + p + "%）：选股有意义，但仓位应低于常态"; }
  else if (dnShare >= 0.40) { level = "mixed"; verdict = "分化（下跌 " + p + "%）：选股有意义"; }
  else { level = "strong"; verdict = "偏强（下跌仅 " + p + "%）：可正常配置"; }
  return { level: level, verdict: verdict };
}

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
];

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
/* ============================================================================
 * 因子 × 期限 IC 矩阵 —— 「尺度匹配原则」的可测版本
 *
 * 为什么需要它：一套 50 分的记分卡里只有 12 分是短期量（量比），其余 38 分是 20–61 日慢变量；
 * 拿它做 1–5 日持有就是**尺度错配**。要判断"哪个因子适合哪个期限"，不能看总分，
 * 必须把每个因子单独拎出来、在每个期限上量它的预测力。
 *
 * 口径：
 *   · **rank-IC**（Spearman，含并列取平均秩）：按日把因子值与前瞻收益各转秩再相关 ——
 *     抗极值、且与打分函数的具体形状无关（我们只关心排序能力）
 *   · **逐日算完再平均**，不是把所有股票日混在一起算 —— 否则会被"某些天全市场同涨"主导
 *   · 同时给**前后半段**的 IC：只有两半同号才允许进入对应期限的策略（防单段拟合）
 *   · 因子当日全截面为常数 → 该日记 null（**不记 0**，否则会稀释均值）
 *   · 每个因子带 `sign`（设计方向）：①位置是"越低越好"故 sign=-1，
 *     于是 `aligned` 才能回答"这个因子在该期限上是否按设计方向起作用"。
 * ==========================================================================*/
/* ============================================================================
 * 候选因子池（**全部只用日线 OHLCV 算，因此都可回放**）
 *
 * 为什么要它：IC 矩阵此前只量了"已经在记分卡里的四个因子"，于是"还能不能优化"
 * 这个问题根本没被问全 —— 没被量过的因子不等于没用的因子。
 * 这里把日线能算出的、文献上对 1–5 日尺度有说法的一批因子一次性摆上来量。
 *
 * ★ 关于 sign（方向假设）：下列符号是**先验假设**，不是发现。它们来自本会话早先
 *   测到的"短线反转"（②③ 的 IC 为负、与设计方向相反）。因此这些假设**必须在
 *   留出段上复核** —— 在同一段数据上既提出假设又验证它，等于自己给自己判卷。
 *   所以判读里同时给 h1/h2 两半段与 t 值，只有"两半段同号 + |t|≥2"才算数。
 * ==========================================================================*/
const EXTRA_FACTORS = [
  { key: "rev1", label: "前1日收益（短期反转）", sign: -1 },
  { key: "rev5", label: "前5日收益", sign: -1 },
  { key: "gap1", label: "隔夜跳空（开/昨收）", sign: -1 },
  { key: "amp1", label: "当日振幅", sign: -1 },
  { key: "clv", label: "收盘位于当日区间位置", sign: -1 },
  { key: "dev5", label: "距 MA5 偏离", sign: -1 },
  { key: "dev20", label: "距 MA20 偏离", sign: -1 },
  { key: "dev60", label: "距 MA60 偏离", sign: -1 },
  { key: "rng20", label: "20日波动率", sign: -1 },
  { key: "up20", label: "20日上涨天数占比", sign: -1 },
  { key: "amt5_20", label: "5日均量/20日均量", sign: -1 },
  /* ★ 股性（可回放版）：**sign = +1 是被检验的命题本身**，不是事后选的方向 ——
   *   v1 给"高股性"加 12 分，本项就是把这个主张放上检验台。若 IC 为负，
   *   结论是"该主张被否"，**不许把符号翻过来说成"找到了低活跃因子"**（那是同一段数据上的二次假设）。
   *   residOn: 与该因子相关性最高的记分卡项是 ③量比 → 必须报正交化后的增量 IC，
   *   否则可能只是"把量比换个名字再加一遍分"。
   *   noComposite: 方向未定，先不并进等权合成，避免污染既有的合成读数。 */
  { key: "char30", label: "股性30日（可回放：σ/振幅/大涨/涨停）", sign: 1,
    residOn: "f_vol", residLabel: "③量比", noComposite: true },
  /* ★ PIT 基本面（本轮新增）：**可回放**的中线输入。
   *   为什么是它们：中线板自己写着"真正的分野是输入"，而基本面此前**只当门槛**（质量 A/B）、
   *   从未当过排序；fin_data.js 791/791 都有公告日 nd，所以这两项今天就能回放，不必等存档。
   *   ⚠ 与"候选池只用日线 OHLCV"那条不变量并存的前提是**必须先过公告日门槛** ——
   *     否则就是把未来财报放进历史日。规则与 quality.gradeAt 同源（见 CFG.PIT 注释）。 */
  { key: "fyq1", label: "26Q1 净利同比（PIT：年报/一季报截止日后）", sign: 1, noComposite: true },
  { key: "froeH1", label: "26H1 加权ROE（PIT：中报公告日前缺席）", sign: 1,
    residOn: "f_trend", residLabel: "②趋势 20日涨幅", noComposite: true },
  /* ★ 环节广度（本轮新增）：替掉 ④环节20日 那个**两半段反号**的代理。
   *   ④ 奖励的是"环节平均涨幅"，而路线图第 17 轮早已指出那等于奖励均值回归最强的一类；
   *   广度（成员站上 MA20 的占比）是参与度，不易被单一权重股带偏。
   *   residOn 指向 ④ 正是要回答"广度是不是链涨幅换了个名字"。 */
  { key: "chainBreadth", label: "环节广度（成员站上MA20占比）", sign: 1,
    residOn: "f_chain", residLabel: "④环节20日(LOO)", noComposite: true },
  /* ★ 筹码（CYQ，本轮新增）：**本项目第一次把"筹码"放上检验台**。
   *   为什么现在才敢量：筹码分布是"日K + 换手率"的**逐日因果递推**（cyq_core.js，已与外部实现
   *   逐字段比对 0 偏差；cyq_bars_long.js 留了 600 天、与 DATES_LONG 按位对齐），
   *   所以每一项在历史每一天都能 **point-in-time** 算出来，不存在"用当前快照给历史日打分"的前视。
   *   ⚠ sign 是**先验假设**，不是事后挑的方向：
   *     获利比例高 = 上方套牢盘少（+1）；90% 集中度高 = 成本分散、分歧大（−1）；
   *     获利盘 5 日变化为正 = 筹码在向获利区转移（+1）；集中度 20 日变化为负 = 收敛（−1）。
   *     若 IC 与假设相反，结论是"该假设被否"，**不许把符号翻过来说成新发现**（同一段数据的二次假设）。
   *   noComposite：先单独量，不并进等权合成，避免污染既有合成读数。
   *   residOn：**必须报正交化后的增量** —— 获利比例几乎就是"位置"的另一种说法（都在描述
   *     "现价在近期区间里的高低"），不排除这一项就可能只是把 ①位置 换个名字再加一遍。 */
  { key: "cyqW", label: "筹码·获利比例", sign: 1, residOn: "f_pos", residLabel: "①位置 61日区间位", noComposite: true },
  { key: "cyqK", label: "筹码·90%成本集中度", sign: -1, residOn: "f_pos", residLabel: "①位置 61日区间位", noComposite: true },
  { key: "cyqTw5", label: "筹码·获利盘5日变化", sign: 1, residOn: "f_trend", residLabel: "②趋势 20日涨幅", noComposite: true },
  { key: "cyqTk20", label: "筹码·集中度20日变化", sign: -1, residOn: "f_trend", residLabel: "②趋势 20日涨幅", noComposite: true }
];
/* 全部按**绝对索引**读原始数组（barsAt 只给 c/v；OHLC 要直接读，且必须用 dayIdx 而不是切片末尾） */
function extraFactors(ctx, code, dayIdx) {
  const b = ctx.bars ? ctx.bars[code] : null;
  const out = {};
  if (!b || !Array.isArray(b.c) || dayIdx < 1 || dayIdx >= b.c.length) return out;
  const c = b.c, i = dayIdx, pct = (a, z) => (a > 0 && z > 0) ? (z / a - 1) * 100 : null;
  if (i >= 1) out.rev1 = pct(c[i - 1], c[i]);
  if (i >= 5) out.rev5 = pct(c[i - 5], c[i]);
  const o = b.o, h = b.h, l = b.l;
  const hasO = Array.isArray(o) && Array.isArray(h) && Array.isArray(l) && o.length === c.length;
  if (hasO && c[i - 1] > 0 && o[i] > 0) {
    out.gap1 = (o[i] / c[i - 1] - 1) * 100;
    if (h[i] > 0 && l[i] > 0) {
      out.amp1 = (h[i] - l[i]) / c[i - 1] * 100;
      out.clv = (h[i] > l[i]) ? (c[i] - l[i]) / (h[i] - l[i]) : null;
    }
  }
  const maOf = (n) => {
    if (i + 1 < n) return null;
    let s = 0;
    for (let k = i - n + 1; k <= i; k++) { if (!(c[k] > 0)) return null; s += c[k]; }
    return s / n;
  };
  const m5 = maOf(5), m20 = maOf(20), m60 = maOf(60);
  if (m5) out.dev5 = (c[i] / m5 - 1) * 100;
  if (m20) out.dev20 = (c[i] / m20 - 1) * 100;
  if (m60) out.dev60 = (c[i] / m60 - 1) * 100;
  if (i >= 20) {
    const r = [];
    for (let k = i - 19; k <= i; k++) {
      if (c[k - 1] > 0 && c[k] > 0) r.push(c[k] / c[k - 1] - 1);
    }
    if (r.length >= 15) {
      const mu = r.reduce((a, x) => a + x, 0) / r.length;
      out.rng20 = Math.sqrt(r.reduce((a, x) => a + (x - mu) * (x - mu), 0) / r.length) * 100;
      out.up20 = r.filter(x => x > 0).length / r.length * 100;
    }
  }
  const v = b.v;
  if (Array.isArray(v) && v.length === c.length) {
    let s5 = 0, s20 = 0, n5 = 0, n20 = 0;
    for (let k = Math.max(0, i - 19); k <= i; k++) {
      const x = v[k];
      if (x == null || !(x > 0)) continue;
      n20++; s20 += x;
      if (k > i - 5) { n5++; s5 += x; }
    }
    if (n5 === 5 && n20 >= 15 && s20 > 0) out.amt5_20 = (s5 / 5) / (s20 / n20);
  }
  /* 股性（可回放）：无 OHLC / K 线不足 → 缺席（不给 0） */
  const ch = charAt(ctx.bars, code, dayIdx, CFG.CHAR.win);
  if (ch) out.char30 = ch.s;
  /* ── 筹码（CYQ）候选 ─────────────────────────────────────────────────
   * 只在 ctx.cyqOk 时计算：筹码长历史必须与日线长历史**同一条日期轴**
   * （长度与末日都一致），否则 dayIdx 会张冠李戴 —— 宁可整体缺席，也不出错位的数。
   * 单位：文件里 w/k 是"小数 ×1000"（136 = 13.6%），这里 /10 换成百分数；变化量是百分点 pp。
   * 缺失（新股/停牌/未上市）→ 该项缺席，不给 0。 */
  if (ctx.cyqOk) {
    const q = ctx.cyq.series[code];
    if (q && Array.isArray(q.w) && i < q.w.length) {
      const W = q.w[i], K = Array.isArray(q.k) ? q.k[i] : null;
      if (W != null) out.cyqW = W / 10;
      if (K != null) out.cyqK = K / 10;
      if (W != null && i >= 5 && q.w[i - 5] != null) out.cyqTw5 = (W - q.w[i - 5]) / 10;
      if (K != null && i >= 20 && q.k[i - 20] != null) out.cyqTk20 = (K - q.k[i - 20]) / 10;
    }
  }
  /* ── PIT 基本面（本轮新增）──────────────────────────────────────────────
   * 只用**截至该交易日已经公告**的财报：日期取 ctx.ymdOfCode（逐股真实交易日），
   * 规则与 quality.gradeAt 同源 —— 中报字段等 nd，年报/一季报字段等 4/30。
   * 未公告 → **缺席（null）**，不给 0（给 0 会变成"增速为零"的假读数）。 */
  const fin = ctx.fin ? ctx.fin[code] : null;
  if (fin) {
    const ymd = ctx.ymdOfCode ? ctx.ymdOfCode(code, dayIdx) : null;
    const norm = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);
    const d = norm(ymd), nd = norm(fin.nd);
    const afterQ1 = d.length === 8 && d >= (ctx.pitQ1 || CFG.PIT.q1Deadline);
    const afterNd = !(nd.length === 8 && d.length === 8 && nd > d);
    if (afterQ1 && fin.yq1 != null && isFinite(fin.yq1)) out.fyq1 = fin.yq1;
    if (afterNd && fin.roeH1 != null && isFinite(fin.roeH1)) out.froeH1 = fin.roeH1;
  }
  /* 环节广度（可回放）：本股所在环节里"站上 MA20 的成员占比"。
   * 读的是当日缓存（panelDays/pickDay 都会先 segFor 再把 segByDay 传给 scoreAt），
   * 拿不到缓存就**缺席**（不现算 792 只 —— 那是 O(n²)）。 */
  if (ctx.segByDay && ctx.segByDay[dayIdx] && ctx.segOf) {
    const b = ctx.segByDay[dayIdx].breadth;
    const s = b ? b[ctx.segOf[code]] : null;
    if (s != null && isFinite(s)) out.chainBreadth = s;
  }
  return out;
}

const IC_FACTORS = [
  { key: "score", label: "总分（记分卡合计）", field: "score", sign: 1 },
  { key: "pos", label: "①位置 61日区间位", field: "f_pos", sign: -1 },
  { key: "trend", label: "②趋势 20日涨幅", field: "f_trend", sign: 1 },
  { key: "ma20", label: "②站上MA20", field: "f_ma20", sign: 1 },
  { key: "vol", label: "③量比", field: "f_vol", sign: 1 },
  { key: "chain", label: "④环节20日(LOO)", field: "f_chain", sign: 1 }
].concat(EXTRA_FACTORS.map(f => ({
  key: "x_" + f.key, label: "候选·" + f.label, field: "fx_" + f.key, sign: f.sign, candidate: true,
  /* 正交化诊断（可选）：residOn 指向**记分卡里已有的项**，用来回答
   * "这个候选是不是只是把已有因子换个名字" */
  residOn: f.residOn || null, residLabel: f.residLabel || null, noComposite: !!f.noComposite
})));
/* 含并列的平均秩 */
function avgRanks(vals) {
  const n = vals.length, idx = vals.map((v, i) => ({ i: i, v: v })).sort((a, b) => a.v - b.v);
  const r = new Array(n);
  let k = 0;
  while (k < n) {
    let j = k;
    while (j + 1 < n && idx[j + 1].v === idx[k].v) j++;
    const avg = (k + j) / 2 + 1;
    for (let t = k; t <= j; t++) r[idx[t].i] = avg;
    k = j + 1;
  }
  return r;
}
function rankIC(pairs) {
  const n = pairs.length;
  if (n < 8) return null;
  if (new Set(pairs.map(p => p[0])).size < 2) return null;   // 常数因子
  const xr = avgRanks(pairs.map(p => p[0])), yr = avgRanks(pairs.map(p => p[1]));
  const m = (n + 1) / 2;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xr[i] - m, dy = yr[i] - m; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}
/* 判读文本。**方向必须写进文本里** —— 只写"负向较弱（显著）"对一张
 * "越大越好"的因子是自相矛盾的，读的人会以为因子有效；必须明确说"与设计方向相反"。
 * 前端与 CLI 都只靠这段文字判"可用性"（单一真相源），关键词：不稳定 / 无预测力 / 相反。 */
function verdictIC(ic, sameSign, ndays, t, aligned) {
  if (!ndays || ndays < 12) return "样本不足";
  if (ic == null) return "无样本";
  /* t = 日均IC / (日IC标准差 / √天数)。**必须报** —— 只报 IC 均值会把
   * "日均 −0.03 但每天上下 0.3" 的噪声说成结论。 */
  const tt = (t == null ? "t=—" : "t=" + t.toFixed(1) + (Math.abs(t) >= 2 ? " 显著" : " 不显著"));
  const dir = aligned === true ? "与设计方向一致" : (aligned === false ? "**与设计方向相反**" : "无设计方向");
  if (sameSign !== true) return "不稳定（两半段反号，" + tt + "）· " + dir;
  if (Math.abs(ic) < 0.02) return "无预测力（" + tt + "）· " + dir;
  return (ic > 0 ? "正向" : "负向") + (Math.abs(ic) >= 0.05 ? "较强" : "较弱") + "（" + tt + "）· " + dir;
}
function factorIC(ctx, opts) {
  const o = opts || {};
  const hs = (o.horizons || [1, 3, 5, 10, 20]).slice().sort((a, b) => a - b);
  const built = panelDays(ctx, Object.assign({}, o, { horizons: hs }));
  if (built.error) return { error: built.error };
  /* ★ 可选：只在某个**日区间**上计算（按 bar 下标）。
   * 用途是留出检验：**用训练段选因子、用留出段评估**，两段必须真的不相交。
   * 注意 `dayRange` **不参与** panelDays 的缓存键 —— 面板整份建一次、按区间筛日子，
   * 所以对每个期限做一次"只在训练段上算 IC"并不会重算面板。 */
  const allDays = built.days;
  const days = o.dayRange
    ? allDays.filter(d => d.i >= o.dayRange[0] && d.i <= o.dayRange[1])
    : allDays;
  const out = { horizons: hs, days: days.length, factors: {}, note:
    "rank-IC（Spearman，并列取平均秩），逐日算完再平均；h1/h2 为前后半段；" +
    "同号=两半段方向一致（防单段拟合）；aligned=与设计方向是否一致；" +
    "qTop/qBottom=按当日因子值分组后各组前瞻收益的逐日均值，edge=按设计方向的有效价差（好端−坏端）；" +
    "带 residOn 的因子另报 corrWith（与某一个**已有因子的当日截面秩相关**）与 icResid/tResid（正交化后的增量）" };
  IC_FACTORS.forEach(f => {
    const byH = {};
    hs.forEach(h => {
      const perIc = [], perDay = [], qT = [], qB = [], qS = [];
      /* ★ 非重叠读数：按**面板日的位置**记，而不是按"有 IC 的日子"记 ——
       *   否则中间缺几天会让"每 h 天取一个"取错相位，非重叠就名不副实。 */
      const byIdx = [];
      /* 正交化诊断用：逐日「因子 ⊥ residOn」后的日 IC 与与 residOn 的秩相关 */
      const perIcR = [], perDayR = [], perCorr = [];
      days.forEach((d, dIdx) => {
        const pairs = [];
        d.rows.forEach(r => {
          const x = r[f.field], y = r["f" + h];
          if (x == null || y == null || !isFinite(x) || !isFinite(y)) return;
          pairs.push([x, y]);
        });
        const ic = rankIC(pairs);
        if (ic != null) { perIc.push(ic); perDay.push({ i: d.i, ic: ic }); }
        byIdx[dIdx] = { ic: ic, qs: null };
        /* ── 正交化诊断：这个候选是不是"把已有因子换个名字"？─────────────────
         * 逐日截面：① 先看它与 residOn 那一项的秩相关（平均后报出）；
         * ② 用最小二乘把因子对 residOn 正交化，再量残差的 IC。
         * 之所以**逐日**做而不是整段池化：不同交易日的截面水平不可比，
         * 池化会把"日间水平差"当成信号（与 t 必须按日算同一条理由）。 */
        if (f.residOn) {
          const tri = [];
          d.rows.forEach(r => {
            const x = r[f.field], z = r[f.residOn], y = r["f" + h];
            if (x == null || z == null || y == null || !isFinite(x) || !isFinite(z) || !isFinite(y)) return;
            tri.push([x, z, y]);
          });
          if (tri.length >= 12) {
            const cz = rankIC(tri.map(t => [t[1], t[0]]));
            if (cz != null) perCorr.push(cz);
            const bb = fitOLS(tri.map(t => [1, t[1]]), tri.map(t => t[0]));
            if (bb) {
              const rp = tri.map(t => [t[0] - (bb[0] + bb[1] * t[1]), t[2]]);
              const ir = rankIC(rp);
              if (ir != null) { perIcR.push(ir); perDayR.push(ir); }
            }
          }
        }
        /* 分组价差：把当日截面按因子值排序，取**后 20% 与前 20%** 的前瞻收益均值再逐日平均。
         * 相关系数没有量纲、看不出"能不能赚"，这两个数能。 */
        if (pairs.length >= 10) {
          const s = pairs.slice().sort((a, b) => a[0] - b[0]);
          const k = Math.max(1, Math.floor(s.length * 0.2));
          const mb = statsOf(s.slice(0, k).map(p => p[1])).mean;
          const mt = statsOf(s.slice(s.length - k).map(p => p[1])).mean;
          qB.push(mb); qT.push(mt); qS.push(mt - mb);
          byIdx[dIdx].qs = mt - mb;
        }
      });
      const st = statsOf(perIc);
      const mid = Math.floor(perDay.length / 2);
      const m1 = statsOf(perDay.slice(0, mid).map(x => x.ic)).mean;
      const m2 = statsOf(perDay.slice(mid).map(x => x.ic)).mean;
      const sameSign = (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null;
      const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
      const spread = (qT.length && qB.length) ? statsOf(qT).mean - statsOf(qB).mean : null;
      /* 价差的**中位数**（逐日价差的中位）与**标准差**：只看均值价差会被少数几天的极端个股
       * 拉走。三个一起给 —— 均值/中位差很远，或 t 很小，就说明"价差"是噪声不是因子。 */
      const spreadMed = qS.length ? statsOf(qS).median : null;
      const sst = qS.length ? statsOf(qS) : null;
      const spreadT = (sst && sst.mean != null && sst.std > 0 && sst.n > 1)
        ? sst.mean / (sst.std / Math.sqrt(sst.n)) : null;
      /* ★ 非重叠 t（每 h 个交易日取一个样本，前瞻窗口互不重叠）。
       * 为什么必须单独报：h 日前瞻下相邻交易日的窗口**高度重叠**，日级 t 的样本数被当成 n，
       * 实际的独立读数只有 n/h 个 → **日级 t 会被系统性高估**。
       * 本会话实测：同一份数据上 5 日档日级 t=3.04，非重叠只有 1.34 —— 差一倍以上，
       * 足以把一个"显著"的结论打回噪声。所以判定必须看这一列。 */
      const nIc = [], nQ = [];
      for (let k = 0; k < byIdx.length; k += h) {
        const x = byIdx[k];
        if (!x) continue;
        if (x.ic != null) nIc.push(x.ic);
        if (x.qs != null) nQ.push(x.qs);
      }
      const sto = statsOf(nIc), sqo = nQ.length ? statsOf(nQ) : null;
      const tIndep = (sto.mean != null && sto.std > 0 && sto.n > 1)
        ? sto.mean / (sto.std / Math.sqrt(sto.n)) : null;
      const edgeIndepT = (sqo && sqo.mean != null && sqo.std > 0 && sqo.n > 1)
        ? sqo.mean / (sqo.std / Math.sqrt(sqo.n)) : null;
      byH[h] = {
        n: st.n, ic: round(st.mean, 4), icStd: round(st.std, 4), t: round(t, 2),
        /* 独立性：h 日前瞻窗口相邻日重叠，能算作独立的只有 n/h 个（h=1 时全部独立）。
         * t 值用的是**日IC**的样本数 n，所以 h>1 时 t 被高估 —— 两个都报，让人自己看。 */
        indep: Math.floor(perDay.length / h),
        /* 非重叠口径（见上）：nIndep 是真正独立的读数个数，tIndep/edgeIndepT 是它的 t
         * 与非重叠价差的 t。h=1 时与日级口径相同。 */
        nIndep: sto.n, tIndep: round(tIndep, 2), edgeIndepT: round(edgeIndepT, 2),
        qTop: round1(statsOf(qT).mean), qBottom: round1(statsOf(qB).mean), spread: round1(spread),
        spreadMed: round1(spreadMed), spreadStd: round1(sst ? sst.std : null), spreadT: round(spreadT, 2),
        /* edge = 按设计方向算的"好端 − 坏端"价差：①位置是越小越好（sign=-1），
         * 所以对 ① 而言好端是 bottom 而非 top。正值 = 因子按设计方向有效。 */
        edge: round1(spread == null || !f.sign ? spread : spread * f.sign),
        edgeMed: round1(spreadMed == null || !f.sign ? spreadMed : spreadMed * f.sign),
        h1: round(m1, 4), h2: round(m2, 4), sameSign: sameSign,
        posRate: perIc.length ? round(perIc.filter(x => x > 0).length / perIc.length * 100, 1) : null,
        aligned: (st.mean == null || !f.sign) ? null : (Math.sign(st.mean) === f.sign),
        verdict: verdictIC(st.mean, sameSign, perDay.length, t, (st.mean == null || !f.sign) ? null : (Math.sign(st.mean) === f.sign))
      };
      /* 正交化结果（只有带 residOn 的因子才有） */
      if (f.residOn) {
        const rst = statsOf(perIcR);
        const rmid = Math.floor(perDayR.length / 2);
        const rm1 = statsOf(perDayR.slice(0, rmid)).mean;
        const rm2 = statsOf(perDayR.slice(rmid)).mean;
        const rSame = (rm1 != null && rm2 != null) ? ((rm1 > 0) === (rm2 > 0)) : null;
        const rt = (rst.mean != null && rst.std > 0 && rst.n > 1) ? rst.mean / (rst.std / Math.sqrt(rst.n)) : null;
        byH[h].corrWith = perCorr.length ? round(statsOf(perCorr).mean, 3) : null;
        byH[h].residOn = f.residOn; byH[h].residLabel = f.residLabel || null;
        byH[h].icResid = round(rst.mean, 4); byH[h].tResid = round(rt, 2);
        byH[h].h1Resid = round(rm1, 4); byH[h].h2Resid = round(rm2, 4);
        byH[h].residSameSign = rSame;
        byH[h].residAligned = (rst.mean == null || !f.sign) ? null : (Math.sign(rst.mean) === f.sign);
        byH[h].residVerdict = verdictIC(rst.mean, rSame, perDayR.length, rt,
          (rst.mean == null || !f.sign) ? null : (Math.sign(rst.mean) === f.sign));
      }
    });
    out.factors[f.key] = { label: f.label, sign: f.sign, byH: byH, candidate: !!f.candidate,
      residOn: f.residOn || null, residLabel: f.residLabel || null, noComposite: !!f.noComposite };
  });
  /* 候选因子单独成块：数据包里只留**紧凑格**（ic/t/两半段/edge/判读 + 正交化诊断），
   * 否则 12 个候选 × 5 期限会把 ic 字段从 9KB 顶到 35KB，整个数据包爆掉。 */
  out.candidates = {};
  Object.keys(out.factors).forEach(k => {
    if (!out.factors[k].candidate) return;
    const byH = {};
    Object.keys(out.factors[k].byH).forEach(h => {
      const c = out.factors[k].byH[h];
      byH[h] = { ic: c.ic, t: c.t, h1: c.h1, h2: c.h2, sameSign: c.sameSign, aligned: c.aligned,
        edge: c.edge, n: c.n, indep: c.indep, verdict: c.verdict,
        /* 非重叠口径：h>1 时日级 t 会被高估，判定要看这一列 */
        nIndep: c.nIndep, tIndep: c.tIndep, edgeIndepT: c.edgeIndepT };
      /* 正交化诊断是**结论的一部分**（"是不是把已有因子换个名字"），必须一起进紧凑块 */
      if (c.corrWith !== undefined) {
        byH[h].corrWith = c.corrWith; byH[h].residLabel = c.residLabel;
        byH[h].icResid = c.icResid; byH[h].tResid = c.tResid;
        byH[h].h1Resid = c.h1Resid; byH[h].h2Resid = c.h2Resid;
        byH[h].residSameSign = c.residSameSign; byH[h].residAligned = c.residAligned;
        byH[h].residVerdict = c.residVerdict;
      }
    });
    out.candidates[k] = { label: String(out.factors[k].label).replace(/^候选·/, ""),
      sign: out.factors[k].sign, byH: byH,
      residOn: out.factors[k].residOn, residLabel: out.factors[k].residLabel,
      noComposite: !!out.factors[k].noComposite };
    delete out.factors[k];
  });
  return out;
}
/* 候选因子筛选：把"能不能用"写成**可判定的四条**，而不是看 IC 大小拍脑袋。
 * 通过 = 两半段同号（稳定） + |t|≥2（显著） + 与方向假设一致 + |按方向的有效价差| ≥ 往返成本。
 * ★ 方向假设（sign）是**先验**，来自本会话早先测到的短线反转 —— 所以它必须在留出段复核；
 *   在同一段数据上既提假设又验证，等于自己给自己判卷。 */
const SCREEN = { minT: MC.screenT, needCost: true };
function screenIC(m, opts) {
  const o = opts || {};
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const rows = [];
  Object.keys(m.candidates || {}).forEach(k => {
    const f = m.candidates[k];
    Object.keys(f.byH).forEach(h => {
      const c = f.byH[h];
      if (c.ic == null) return;
      const stable = c.sameSign === true;
      const sig = c.t != null && Math.abs(c.t) >= SCREEN.minT;
      const aligned = c.aligned === true;
      const beats = !SCREEN.needCost || (c.edge != null && Math.abs(c.edge) >= cost);
      rows.push({ key: k, label: f.label, h: Number(h), ic: c.ic, t: c.t, h1: c.h1, h2: c.h2,
        /* sameSign 也要带上：调用方（charCheck / 界面）需要它判"两半段是否同号"，
         * 少了它 `r.sameSign` 就是 undefined —— 任何 `? "同号" : "反号"` 都会静默印成"反号"。 */
        sameSign: c.sameSign,
        edge: c.edge, n: c.n, indep: c.indep, stable: stable, sig: sig, aligned: aligned,
        /* ★ 非重叠口径（h>1 时日级 t 被高估）。**不参与 pass 判定** —— 四关的合取与
         *   verdict 文本是既有契约，改它会牵动 --ic / 界面 / 台账三处；这里只并列报出，
         *   让人看到"按独立的读数个数算还显不显著"。 */
        nIndep: c.nIndep, tIndep: c.tIndep, edgeIndepT: c.edgeIndepT,
        sigIndep: c.tIndep != null && Math.abs(c.tIndep) >= SCREEN.minT,
        beatsCost: beats, pass: stable && sig && aligned && beats, verdict: c.verdict });
    });
  });
  const near = rows.filter(r => r.h <= 5);
  return { rows: rows, cost: cost,
    passed: rows.filter(r => r.pass), passedNear: near.filter(r => r.pass),
    /* "方向对但不够强"单列 —— 它们是下一轮最该盯的候选，不该混进"不可用"里丢掉 */
    promising: near.filter(r => r.stable && r.aligned && !r.pass)
      .sort((a, b) => Math.abs(b.ic) - Math.abs(a.ic)).slice(0, 10) };
}

/* ============================================================================
 * 股性该不该进排序？（把"直觉"变成一张可判的读数）
 *
 * 背景：股性在原 v1 记分卡里是 12/100 分；v2 把它移出计分，理由写在代码注释里 ——
 * "character_data 只有当前值 → 只能实盘生效"。但那是**实现**的限制，不是指标的性质：
 * 股性的 5 项里 4 项（σ/振幅/大涨/涨停）都能从我们自己的 210 根日线逐日重算。
 *
 * 所以这一节做三件事，全部只用**可回放**的输入：
 *   ① 可回放版与存档 s30 的一致性（rank 相关）—— 先证明"算的就是同一个东西"；
 *   ② 它在四关（稳/显/向/本）下过不过，方向假设用 **+1＝v1 的原主张**（高股性更好）；
 *   ③ 对 ③量比 正交化后的增量 IC —— 排除"只是把量比换个名字"。
 * 结论**只报实测**：pass/fail 由四关的合取算出，措辞不许替它翻案（符号不许事后反转）。
 * ==========================================================================*/
function charCheck(ctx, opts, ic, sc, extra) {
  const o = opts || {};
  const ex = extra || {};
  const C = CFG.CHAR;
  const out = {
    key: "char30", label: "股性（可回放版）", window: C.win, formula: C.formula,
    turnoverIncluded: C.turnoverIncluded, replayable: true,
    weightNow: 0,
    weightNowWhy: "现行 v2 记分卡（CFG.W2）只有 位置/趋势/量能/环节 四项，股性 0 分；" +
      "12 分只存在于 v1 遗留口径。本节回答的就是「该不该加回去」。",
    signHypothesis: 1,
    signWhy: "方向假设取 **v1 的原主张（高股性更好）** —— 这是被检验的命题本身。" +
      "若实测为负，结论是「该主张被否」，**不许把符号翻转后说成「发现低活跃因子」**（那是同一段数据上的二次假设）。",
    gates: { minT: SCREEN.minT, cost: CFG.roundTripCostPct },
    byH: {}, verdict: null, ortho: null, agree: null, list: null
  };

  /* ① 可回放版 vs 存档 s30：算的是不是同一个东西 */
  try {
    const pairs = [];
    (ctx.stocks || []).forEach(st => {
      const a = charAt(ctx.bars, st.code, ctx.n - 1, C.win);
      const stored = ((ctx.char || {})[st.code] || {}).s30;
      if (!a || stored == null || !isFinite(stored)) return;
      pairs.push([a.s, stored]);
    });
    const rc = rankIC(pairs);
    out.agree = { n: pairs.length, rankCorr: rc == null ? null : round(rc, 3),
      note: "可回放版（" + C.formula + "）与 character_data.s30 的**当日截面秩相关**。" +
        "≥0.9 才说明「去掉换手项」没有改变排序；换手率那一项之所以不取，是因为它需要流通股本，" +
        "而本地只有当前 fcap —— 拿当前股数算历史换手就是「用当前快照给历史日打分」。" };
  } catch (e) { out.agree = { error: e.message }; }

  /* ② 四关 + ③ 正交化：直接读已经算好的 IC（不重复跑面板） */
  const cand = (ic && ic.candidates && ic.candidates.x_char30) || null;
  if (!cand) {
    out.verdict = { pass: false, text: "未能算出可回放股性的 IC（面板或 OHLC 缺失）→ 本轮无法下结论。" };
    return out;
  }
  out.orthoOn = cand.residLabel || null;
  const rows = ((sc && sc.rows) || []).filter(r => r.key === "x_char30").sort((a, b) => a.h - b.h);
  const near = rows.filter(r => r.h <= 5);
  rows.forEach(r => {
    const c = (cand.byH || {})[r.h] || {};
    out.byH[r.h] = {
      ic: r.ic, t: r.t, h1: r.h1, h2: r.h2,
      /* sameSign 取自**因子本体**（cand.byH），不是取自四关行 —— 两处都有才不至于读到 undefined */
      sameSign: c.sameSign === undefined ? r.sameSign : c.sameSign,
      aligned: r.aligned, edge: r.edge,
      n: r.n, indep: r.indep, verdict: r.verdict,
      corrWith: c.corrWith, icResid: c.icResid, tResid: c.tResid,
      residSameSign: c.residSameSign, residAligned: c.residAligned, residVerdict: c.residVerdict,
      gate: { stable: r.stable, sig: r.sig, aligned: r.aligned, beatsCost: r.beatsCost },
      pass: r.pass
    };
  });
  const passed = near.filter(r => r.pass);
  const strongest = near.slice().sort((a, b) => Math.abs(b.ic || 0) - Math.abs(a.ic || 0))[0] || null;
  const mainH = o.mainH || 3;
  const m = out.byH[mainH] || out.byH[rows.length ? rows[0].h : 1] || null;
  out.ortho = m ? { h: mainH, corrWith: m.corrWith, ic: m.ic, icResid: m.icResid, tResid: m.tResid,
    residVerdict: m.residVerdict, on: out.orthoOn } : null;

  /* ④ 今天短线榜的股性分布 vs 全池 —— "隐性暴露"到底存不存在，用数字说 */
  try {
    const pool = [];
    (ctx.stocks || []).forEach(st => { const a = charAt(ctx.bars, st.code, ctx.n - 1, C.win); if (a) pool.push(a.s); });
    const picks = ex.picks || [];
    const list = [];
    picks.forEach(c => { const a = charAt(ctx.bars, c, ctx.n - 1, C.win); if (a) list.push(a.s); });
    const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? round(s[Math.floor(s.length / 2)], 1) : null; };
    out.list = { n: list.length, poolN: pool.length, poolMedian: med(pool), listMedian: med(list),
      below15: list.filter(x => x < 15).length, above25: list.filter(x => x >= 25).length,
      note: "股性**不参与打分**，但短线榜经过 ③量比/②趋势 仍会隐性偏向活跃股 —— " +
        "这个分布就是隐性暴露的读数（榜内中位 vs 全池中位）。" };
  } catch (e) { out.list = { error: e.message }; }

  /* ⑤ 结论：由四关的合取算出，不手写 */
  const LBL = { stable: "两半段反号（不稳定）", sig: "|t| < " + SCREEN.minT + "（不显著）",
    aligned: "与 v1 主张方向相反", beatsCost: "|有效价差| < 成本 " + CFG.roundTripCostPct + "%" };
  if (passed.length) {
    out.verdict = { pass: true, passList: passed.map(r => r.h), fails: [],
      text: "可回放股性在 <b>" + passed.map(r => r.h + " 日").join(" / ") + "</b> 过了四关" +
        "（两半段同号 + |t|≥" + SCREEN.minT + " + 与 v1 主张同向 + |有效价差| ≥ 成本 " +
        CFG.roundTripCostPct + "%）。下一步才是把它并进组合层与留出检验；" +
        "在此之前排序里仍保持 0 分。" };
  } else {
    const f = strongest;
    const fails = f ? ["stable", "sig", "aligned", "beatsCost"].filter(k => !f[k]) : [];
    /* 全期限里 |IC| 最大的那一格（可能 >5 日）：报出来，免得读者以为"5 日就是全部证据" */
    const allRows = rows.slice().sort((a, b) => Math.abs(b.ic || 0) - Math.abs(a.ic || 0));
    const far = allRows[0] && (!f || allRows[0].h !== f.h) ? allRows[0] : null;
    const opp = !!(f && f.aligned === false);
    out.verdict = {
      pass: false, passList: [], fails: fails.map(k => LBL[k]),
      opposite: opp, strongest: f ? { h: f.h, ic: f.ic, t: f.t, edge: f.edge } : null,
      maxIcH: far ? { h: far.h, ic: far.ic, t: far.t, sameSign: far.sameSign } : null,
      text: (f ? "短线可判期限里最强的格子是 " + f.h + " 日（IC " + f.ic + "、t " + f.t +
        "、有效价差 " + f.edge + "%）：" : "没有可判的格子：") +
        (fails.length ? "**未过 " + fails.map(k => LBL[k]).join(" ／ ") + "**。" : "") +
        (far ? "全期限里 |IC| 最大的是 " + far.h + " 日（IC " + far.ic + "、t " + far.t +
          (far.sameSign === true ? "、两半段同号" : "、两半段反号") + "）—— " +
          (far.h > 5 ? "但那个期限在短线里不可判（非重叠窗口不足）" : "") + "。" : "") +
        "按既定判据（四关全过才算可用）→ <b>不给权重，排序里保持 0 分</b>。" +
        (opp ? "⚠ 未过项里含「与 v1 主张方向相反」：这说明 **v1 的 +12 分不只是无法验证，方向也是反的**；" +
          "但**不允许**因此把符号翻过来当新因子 —— 换方向是换假设，必须用另一段样本重测。" : "")
    };
  }
  return out;
}

/* ============================================================================
 * 「只做短线」作战板 —— 把短线这个操作习惯需要的东西压成一屏
 *
 * 用户的诉求是"只做短线"。但把 profile 设成 short **只改了评估口径，没改排序** ——
 * 排序仍是那 50 分的中期记分卡。本函数回答三件事：
 *   ① 短线的成本纪律（持有期 → 成本/天 → 打平所需毛收益）
 *   ② 排序变体的实测对照（v2 / s1 / auto：全样本 + 前后半段留出 + 名单重叠）
 *   ③ 按既定判据的结论 —— **不转正就写不转正**，并给出转正需要什么
 *
 * 判据（与 --variant-diff 打印的完全一致，不在别处另立一套）：
 *   全样本 top10/new 超额 > 0  且  前后半段都 > 0  且  与 v2 名单重叠 < 60%
 * ==========================================================================*/
function shortPlan(ctx, o, A) {
  const oo = o || {};
  const base = A || panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true }));
  if (base.error) return { error: base.error };
  const H = base.panel.mainHorizon;
  const prof = profileOf(oo.profile);
  const B = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "s1" }));
  const C = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "auto" }));
  /* ★ mr1 / mr2（均值回归族）也进对照表 —— 它们是同一族的不同假设，必须同屏可比，
   *   否则"把哪个符号反过来"这个候选会被拆到几份报告里，读不出差别来自哪一项。 */
  const D = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "mr1" }));
  const E = panelReport(ctx, Object.assign({}, oo, { raw: true, halves: true, variant: "mr2" }));
  const overl = (P) => {
    let hit = 0, tot = 0;
    (base.raw || []).forEach((d, i) => {
      const b = (P.raw || [])[i]; if (!b) return;
      const sb = {}; (b.sel || []).forEach(c => { sb[c] = 1; });
      (d.sel || []).forEach(c => { tot++; if (sb[c]) hit++; });
    });
    return tot ? round1(hit / tot * 100) : null;
  };
  const cell = (P, half, g) => {
    const src = half == null ? P.defs.top10 : P.defs.top10.halves[half];
    const m = (src.groups[g] || {})[H] || {};
    return { n: m.n, mean: m.mean, exc: m.exc, net: m.netAt };
  };
  const rows = [["v2", CFG.VARIANTS.v2.label, base, null],
    ["s1", CFG.VARIANTS.s1.label, B, B.error ? null : overl(B)],
    ["auto", CFG.VARIANTS.auto.label, C, C.error ? null : overl(C)],
    ["mr1", CFG.VARIANTS.mr1.label, D, D.error ? null : overl(D)],
    ["mr2", CFG.VARIANTS.mr2.label, E, E.error ? null : overl(E)]]
    .filter(x => !x[2].error)
    .map(x => {
      const full = cell(x[2], null, "new"), h1 = cell(x[2], 0, "new"), h2 = cell(x[2], 1, "new");
      const hold = cell(x[2], null, "hold");
      const passed = full.exc > 0 && h1.exc > 0 && h2.exc > 0 && (x[3] == null || x[3] < 60);
      return { key: x[0], label: x[1], mix: x[2].panel.variantMix, overlap: x[3],
        full: full, half1: h1, half2: h2, hold: hold,
        gate: { absPositive: full.exc > 0, bothHalves: (h1.exc > 0 && h2.exc > 0),
          newRule: (x[3] == null || x[3] < 60) },
        passed: passed };
    });
  /* 各状态实测（v2 / s1 / auto，top10/new）—— 回答"这条规则是不是只在一种状态里好" */
  const states = {};
  [["v2", base], ["s1", B], ["auto", C], ["mr1", D], ["mr2", E]].forEach(x => {
    if (x[1].error) return;
    states[x[0]] = {};
    Object.keys(x[1].byRegime || {}).forEach(st => {
      const m = ((x[1].byRegime[st] || {})["new"] || {})[H];
      if (m) states[x[0]][st] = { exc: m.exc, net: m.netAt, n: m.n, days: ((x[1].byRegimeDays || {})[st] || 0) };
    });
  });
  const stNow = ctx.volStateAt ? ctx.volStateAt(ctx.n - 1) : null;
  const best = rows.slice().sort((a, b) => (b.full.exc || -99) - (a.full.exc || -99))[0];
  return {
    mainH: H, profile: prof.key, profileLabel: prof.label,
    hold: { maxDays: prof.hold.maxDays, stopPct: prof.hold.stopPct, takePct: prof.hold.takePct, maExit: prof.hold.maExit },
    /* 「短线到底持多久」——三个不同的东西必须分开说，否则会被混成一个数：
     * ① 评估前瞻期限（量收益用的）② 退出规则上限 ③ **实测**平均/中位持有天数 */
    exit: (function () {
      const d = base.panel.exitDist || {}, sel = d.selected || {}, ctl = d.control || {};
      const ex = (base.defs.top10.groups["new"] || {}).exit || {};
      return {
        horizons: base.panel.horizons, mainH: H,
        maxDays: prof.hold.maxDays, maExit: prof.hold.maExit,
        stopPct: prof.hold.stopPct, takePct: prof.hold.takePct,
        mean: sel.mean, median: sel.median, n: sel.n, dist: sel.pct,
        controlMean: ctl.mean, controlMedian: ctl.median,
        costPerDay: ex.requiredGrossPerDay, netPerDay: ex.netPerDay,
        reasons: ex.why || {}, reasonN: ex.n || 0, reasonGroup: "新进组（连榜 1 天）",
        note: d.note || "持有天数由退出规则模拟得出，从次日起判定（T+1）"
      };
    })(),
    roundTripCostPct: round1(CFG.roundTripCostPct),
    /* 成本纪律：打平所需毛超额/天 = 往返成本 ÷ 平均持有天数（实测值见 exit.days） */
    costLaw: {
      note: "短线的对手是换手成本，不是市场：成本/天 = 往返成本 ÷ 平均持有天数。持有期越短，它涨得越快。",
      perHold: [1, 2, 3, 5].map(d => ({ days: d, costPerDay: round1(CFG.roundTripCostPct / d) }))
    },
    days: base.panel.days, indepWindows: base.panel.indepWindows, universe: base.panel.universe,
    rows: rows, states: states, stateNow: stNow,
    /* 建议：状态 → 该用哪条（数据来自 states，不是偏好） */
    advice: (function () {
      if (!stNow) return { state: null, rule: "v2", why: "量能序列不足 → 回退现行 v2（宁可不用）" };
      const pick = (typeof autoRoute === "function") ? autoRoute(stNow) : "v2";
      const s = (states["auto"] || {})[stNow] || {};
      return { state: stNow, rule: pick,
        why: "按状态实测（top10/new·" + H + "日）：v2 " + fmtPctAny((states["v2"] || {})[stNow]) +
          " / s1 " + fmtPctAny((states["s1"] || {})[stNow]) +
          " → 该状态用 " + pick + "（auto 在本状态 " + fmtPctAny(s) + "）" };
    })(),
    verdict: (function () {
      const auto = rows.filter(r => r.key === "auto")[0];
      const s1 = rows.filter(r => r.key === "s1")[0];
      if (!auto) return { pass: false, text: "auto 不可用" };
      const missing = [];
      if (!auto.gate.absPositive) missing.push("全样本超额 ≤ 0");
      if (!auto.gate.bothHalves) missing.push("前半段超额 ≤ 0（" + fmtPctAny(auto.half1) + "）");
      return { pass: auto.passed, best: best ? best.key : null,
        text: auto.passed
          ? "auto 过全部三条判据 → 可转正为默认"
          : "auto **不转正**（未过：" + missing.join("；") + "）。它是本项目迄今唯一过 G6（绝对超额 > 0）的候选：" +
            "全样本 " + fmtPctAny(auto.full) + "、留出段 " + fmtPctAny(auto.half2) + "、三种量能状态全为正；" +
            "但前半段 " + fmtPctAny(auto.half1) + " 使「两半段都 > 0」未过 —— **按既定判据不改默认**。" +
            "转正需要一段**新的**（滚动前进的）样本，而不是再切一次这 145 天。",
        s1text: s1 ? ("s1（不加路由）全样本 " + fmtPctAny(s1.full) + "、前半 " + fmtPctAny(s1.half1) +
          "、后半 " + fmtPctAny(s1.half2) + " —— 两半段反号，单独用不稳。") : null };
    })()
  };
}
function fmtPctAny(m) { return m == null || m.exc == null ? "—" : (m.exc > 0 ? "+" : "") + m.exc.toFixed(2) + "%"; }
/* 状态 → 规则的路由（**唯一一处定义**：scoreAt 的 auto 与 shortPlan 的建议都读它） */
function autoRoute(state) { return state === "放量" ? "v2" : (state ? "s1" : "v2"); }

/* ============================================================================
 * 滚动前进（walk-forward）协议 —— 让"默认规则该不该换"有一个**有终点的流程**
 *
 * 为什么需要它：现行判据是一次性 50/50 切分，而 auto 卡在"前半段 > 0"上的值是 **−0.01%**。
 * 按现行判据它永远不转正，而这段数据切完了就是切完了 —— 没有机制去积累新样本。
 * 本函数把判据变成**预注册 + 滚动**：规则在 frozenAt 冻结，此后只在新样本上复核。
 *
 * ★ 两条自我约束：
 *   ① 判定用**非重叠 t**（日级 t 在 h>1 时被系统性高估，实测同数据 3.04 vs 1.34）；
 *   ② 只评估、不自动改 CFG.variant（改生产默认值必须是一次有人复核的提交）。
 * ==========================================================================*/
const WF_NAME = "walkforward.json";
function wfPath(dir) { return path.join(dir || DIR, WF_NAME); }
function loadWalkforward(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(wfPath(dir), "utf8"));
    if (!j || !Array.isArray(j.evals)) throw new Error("evals 不是数组");
    return j;
  } catch (e) { return { updated: null, protocol: null, evals: [] }; }
}
function saveWalkforward(dir, wf) {
  /* 只保留最近 200 次：一天一次的话也够五年，且不会让文件无限膨胀 */
  const out = { updated: TZ.isoLocal(), protocol: wf.protocol || CFG.WALKFORWARD, evals: (wf.evals || []).slice(-200) };
  fs.writeFileSync(wfPath(dir), JSON.stringify(out, null, 1), "utf8");
  return { saved: true, path: wfPath(dir), evals: out.evals.length, bytes: fs.statSync(wfPath(dir)).size };
}

/* 逐日「新进组」池内超额序列 —— **必须与 panelReport 的定义逐字一致**，否则滚动评估的
 * 数字与既有判据（shortPlan 的 auto 门）不可比，记录下来的"通过/不通过"就是另一回事。
 *   · 组定义：`streakAt` 连续入选计数，streak ≤ 1 = 新进（与 panelReport 的 k="new" 同源）；
 *   · **首日 warmup 剔除**：第一天的"是否新进"不可知，项目禁用清单里明令禁止把它当新进；
 *   · 连榜状态**跨冻结线连续累计**再按日期切分 —— 否则冻结后第一天会被误标成"新进"。 */
function wfSeries(built, H, ctx) {
  const out = [];
  const streakAt = {};
  built.days.forEach((day, di) => {
    const sel = {};
    selectTop(day.rows, CFG.top).forEach(r => { sel[r.code] = 1; });
    Object.keys(streakAt).forEach(c => { if (!sel[c]) delete streakAt[c]; });
    Object.keys(sel).forEach(c => { streakAt[c] = (streakAt[c] || 0) + 1; });
    if (di === 0) return;                                   // warmup：首日不算
    const v = day.rows.filter(r => sel[r.code] && streakAt[r.code] <= 1)
      .map(r => r["e" + H]).filter(x => x != null && isFinite(x));
    /* ★ 池化口径要**收全部有值的天**（哪怕当天只有 1 只），否则均值与 panelReport 的
     *   `groups["new"][h].exc` 对不上；只有"日级 t"才需要"当天 ≥3 只"的过滤。 */
    if (v.length) out.push({ di: di, date: String(ctx.ymdOf ? ctx.ymdOf(day.i) : ""), vals: v,
      exc: v.length >= 3 ? v.reduce((a, x) => a + x, 0) / v.length : null });
  });
  return out;
}
/* 在一条日序列上算判据分量。
 * ★ 均值/两半段用**池化**口径（把逐日的个股超额直接平均），与 panelReport 的
 *   `groups["new"][h].exc` **逐字一致** —— 否则滚动评估的数字与既有判据不可比，
 *   "通过/不通过"就变成了另一件事。t 则必须按**日**算（同日 10 只高度相关），
 *   且非重叠档每 H 天取一个（相邻日的 H 日窗口重叠会让日级 t 被高估）。 */
function wfStats(series, H, MID) {
  const pool = a => { const z = []; a.forEach(x => { z.push.apply(z, x.vals); }); return z; };
  const st = statsOf(pool(series));
  /* ★ 两半段的切分点必须与 panelReport 一致：它按**面板日下标** `di < MID` 切，
   *   而不是按"有效日的个数"切 —— 用后者会让边界整体挪位，报出来的前后半段对不上。 */
  const m1 = statsOf(pool(series.filter(x => MID == null || x.di < MID))).mean;
  const m2 = statsOf(pool(series.filter(x => MID == null || x.di >= MID))).mean;
  /* 日级 t 只用"当天 ≥3 只"的天（与 panelReport 的日级配对同一条门槛） */
  const perDay = series.filter(x => x.exc != null).map(x => x.exc);
  const dt = statsOf(perDay);
  const tDaily = (dt.n > 1 && dt.std > 0) ? dt.mean / (dt.std / Math.sqrt(dt.n)) : null;
  const no = [];
  for (let i = 0; i < perDay.length; i += H) no.push(perDay[i]);
  const so = statsOf(no);
  const tIndep = (so.n > 1 && so.std > 0) ? so.mean / (so.std / Math.sqrt(so.n)) : null;
  return { days: series.length, n: st.n, mean: round1(st.mean), h1: round1(m1), h2: round1(m2),
    t: round(tDaily, 2), nIndep: so.n, tIndep: round(tIndep, 2),
    windows: Math.floor(perDay.length / H) };
}

function walkforward(ctx, opts) {
  const o = opts || {};
  const W = CFG.WALKFORWARD;
  const variant = o.variant || W.variant;
  /* ★ horizons 必须走**短线 profile 的默认**（[1,3,5]，maxH=5）。
   *   传更长的期限（如 20）会把 `end = n-1-maxH` 往前挪、面板日变少，
   *   于是这里算出的数字与 shortPlan 的 auto 门**不是同一批天**，记录下来的
   *   "通过/不通过"就与既有判据不可比。 */
  const built = panelDays(ctx, { variant: variant });
  if (built.error) return { error: built.error };
  const H = profileOf({ profile: "short" }).mainH;          // 主口径 3 日（与短线板一致）
  const frozenAt = o.frozenAt || W.frozenAt;
  const series = wfSeries(built, H, ctx);                   // 连榜状态跨线累计，再按日期切分
  const MID = Math.floor(built.days.length / 2);            // 与 panelReport 同一半段边界
  const trainS = series.filter(x => !frozenAt || x.date <= frozenAt);
  const freshS = series.filter(x => frozenAt && x.date > frozenAt);
  const train = wfStats(trainS, H, MID);
  const fresh = wfStats(freshS, H, Math.floor(freshS.length / 2));
  /* 判据（全部来自 CFG.WALKFORWARD，不许在别处另写一份） */
  const miss = [];
  if (fresh.windows < W.minWindows) miss.push("新样本非重叠窗口 " + fresh.windows + " < " + W.minWindows);
  if (!(fresh.mean > 0)) miss.push("新样本超额 " + fmtPctAny({ exc: fresh.mean }) + " ≤ 0");
  if (!(fresh.h1 > 0)) miss.push("新样本前半 " + fmtPctAny({ exc: fresh.h1 }) + " ≤ 0");
  if (!(fresh.h2 > 0)) miss.push("新样本后半 " + fmtPctAny({ exc: fresh.h2 }) + " ≤ 0");
  if (!(fresh.tIndep != null && fresh.tIndep >= W.minTIndep)) {
    miss.push("新样本非重叠 t " + (fresh.tIndep == null ? "—" : fresh.tIndep) + " < " + W.minTIndep);
  }
  const passed = miss.length === 0;
  const lastDate = String((ctx.meta && ctx.meta.last) || "").slice(0, 10);
  return {
    date: lastDate, variant: variant, mainH: H,
    /* ★ 每个候选**自带的**冻结日必须随记录一起落盘：顶层 protocol.frozenAt 是主候选的日期，
     *   多候选下它不再能代表这一条记录用的是哪条线（共用会把"后来才提的规则"追认成早就冻结）。 */
    frozenAt: frozenAt, candidateNote: o.candidateNote || null,
    protocol: W,
    trainDisc: { from: null, to: frozenAt }, newDisc: { from: frozenAt, to: lastDate },
    train: train, fresh: fresh,
    passed: passed,
    reason: passed
      ? "新样本过全部预注册判据（窗口 ≥" + W.minWindows + "、超额与两半段 > 0、非重叠 t ≥ " + W.minTIndep + "）"
        + " → **建议把默认排序改为 " + variant + "**（仍需一次人工提交）"
      : (fresh.days === 0
        ? "frozenAt(" + frozenAt + ") 之后**尚无新样本** → 判据不成立，按项目原则只能继续挂起（不转正）"
        : "未过：" + miss.join("；")),
    note: "判定口径：top" + CFG.top + " **新进组**（连榜 ≤1 天，首日 warmup 已剔除）· " + H +
      " 日 · 池内超额（减当日全池均值）· 非重叠 t。规则映射已在 frozenAt=" + frozenAt + " 冻结，" +
      "本协议只评估、不改默认值。"
  };
}

/* 对**全部已登记候选**各评估一次（第三十五轮起 CFG.WALKFORWARD.candidates 是多候选）。
 * 为什么需要它：协议的判据是"在纯新样本上复核"，而**每个候选的冻结日不同** ——
 * 一次只评一个候选，就得有人记得换 o.variant 再跑一遍，记录里就会缺项。
 * 契约：返回数组，第 [0] 个 = 主候选（= 顶层 variant），与既有单候选调用逐字一致。 */
function walkforwardAll(ctx, opts) {
  const W = CFG.WALKFORWARD;
  const list = (Array.isArray(W.candidates) && W.candidates.length)
    ? W.candidates : [{ variant: W.variant, frozenAt: W.frozenAt }];
  return list.map(c => {
    const r = walkforward(ctx, Object.assign({}, opts, {
      variant: c.variant, frozenAt: c.frozenAt, candidateNote: c.note }));
    r.candidateNote = c.note || null;
    return r;
  });
}

/* ============================================================================
 * 中线作战板 —— 与短线板**结构相同、证据等级完全不同**，这一点必须写在板子上
 *
 * 关键差别（实测，不是设计选择）：
 *   · 中线口径（20 日）在这段 130 天的样本里只有 **6 个非重叠窗口**（G3 要求 ≥ 12）
 *     → 它**不可判**，不是"被否证"。板子必须说"证据不足"，不能抄短线的判据去否它。
 *   · 中线的慢变量输入（情绪/资金/事件/PIT 财务）**当前还没有历史**
 *     → 板子只能列"需要哪些输入、现在攒到第几天"，给不出中线结论。
 *   · 但中线有短线没有的东西：**成本/天只有短线的 1/3**（持有 7.5 天 vs 2.7 天）。
 *
 * 所以中线板的定位是：**成本纪律 + 离场机制 + 输入待办清单**，
 * 而不是"另一套可以马上用的排序"。
 * ==========================================================================*/
function midPlan(ctx, o, panel) {
  const oo = o || {};
  const P = panel && !panel.error ? panel : panelReport(ctx, Object.assign({}, oo, { profile: "swing", halves: true }));
  if (P.error) return { error: P.error };
  const H = P.panel.mainHorizon;
  const prof = profileOf({ profile: "swing" });
  const d = P.panel.exitDist || {}, sel = d.selected || {}, ctl = d.control || {};
  const ex = (P.defs.top10.groups["new"] || {}).exit || {};
  const g10 = (g) => (P.defs.top10.groups[g] || {})[H] || {};
  const g30 = (g) => (P.defs.top30.groups[g] || {})[H] || {};
  /* 证据门槛：窗口数是**唯一**能决定"能不能下结论"的量 */
  const G3 = (MC.gates && MC.gates.indepWindows) || 12;
  const halfWin = Math.floor((P.panel.days / 2) / H);
  const states = {};
  Object.keys(P.byRegime || {}).forEach(st => {
    const m = (P.byRegime[st] || {})["new"] || {};
    const days = (P.byRegimeDays || {})[st] || 0;
    states[st] = { days: days, windows: Math.floor(days / H),
      exc: (m[H] || {}).exc, net: (m[H] || {}).netAt, n: (m[H] || {}).n };
  });
  let SA = null;
  try { SA = require("./sentiment_archive.js").inputLedger(oo.dir || DIR); } catch (e) { SA = null; }
  return {
    mainH: H, profile: prof.key, profileLabel: prof.label, horizons: P.panel.horizons,
    days: P.panel.days, universe: P.panel.universe, indepWindows: P.panel.indepWindows,
    cost: round1(CFG.roundTripCostPct),
    hold: { maxDays: prof.hold.maxDays, maExit: prof.hold.maExit,
      stopPct: prof.hold.stopPct, takePct: prof.hold.takePct },
    exit: { horizons: P.panel.horizons, mainH: H,
      maxDays: prof.hold.maxDays, maExit: prof.hold.maExit,
      stopPct: prof.hold.stopPct, takePct: prof.hold.takePct,
      mean: sel.mean, median: sel.median, n: sel.n, dist: sel.pct,
      controlMean: ctl.mean, controlMedian: ctl.median,
      costPerDay: ex.requiredGrossPerDay, netPerDay: ex.netPerDay,
      reasons: ex.why || {}, reasonN: ex.n || 0, reasonGroup: "新进组（连榜 1 天）",
      note: d.note || "" },
    costLaw: { note: "中线拿到的唯一结构性好处：成本/天 = 往返成本 ÷ 平均持有天数。持有 7.5 天 → 0.04%/天，是短线的 1/3。",
      perHold: [3, 5, 10, 20].map(x => ({ days: x, costPerDay: round1(CFG.roundTripCostPct / x) })) },
    /* 中线口径的分组读数（**只作观察，不作结论** —— 窗口不足） */
    groups: { new: { n: g10("new").n, mean: g10("new").mean, exc: g10("new").exc, net: g10("new").netAt,
        winNet: g10("new").winNet },
      hold: { n: g10("hold").n, mean: g10("hold").mean, exc: g10("hold").exc, net: g10("hold").netAt,
        winNet: g10("hold").winNet },
      control: { n: g10("none").n, mean: g10("none").mean, exc: g10("none").exc, net: g10("none").netAt },
      top30new: { n: g30("new").n, exc: g30("new").exc, net: g30("new").netAt } },
    states: states,
    /* ★ 证据门槛：这一节决定"中线能不能用"，比任何收益数字都重要 */
    gate: {
      indepWindows: P.panel.indepWindows, need: G3,
      ok: P.panel.indepWindows >= G3,
      halfWindows: halfWin,
      halvesUsable: halfWin >= G3,
      why: P.panel.indepWindows >= G3
        ? "非重叠窗口 " + P.panel.indepWindows + " ≥ " + G3 + "，可以做留出检验"
        : "非重叠窗口 **" + P.panel.indepWindows + " < " + G3 + "**（" + P.panel.days + " 天 ÷ " + H +
          " 日期限）→ **不可判**。注意这不是「不稳定」也不是「被否证」：只有 " + P.panel.indepWindows +
          " 个观测时，前后半段各约 " + halfWin + " 个窗口，**任何两半段/分状态检验都失去功效**。" +
          "对中线只能说「证据不足」，不能说「不行」—— 用短线判据去否证中线是无效推理。"
    },
    /* 中线真正缺的东西：慢变量输入没有历史（这是中线不能用技术面替代的原因） */
    inputs: SA ? {
      archiveDays: (SA.archive || {}).days, gateDays: (SA.archive || {}).gate,
      canReplay: (SA.archive || {}).canReplay,
      missing: (SA.snapshotOnly || []).map(x => x.name),
      note: "中线与短线**真正的分野不是持有期，而是输入**：短线的技术面有 210 天日线可回放，" +
        "中线的慢变量（情绪/资金/事件/PIT 财务）目前只有 " + ((SA.archive || {}).days || 0) +
        " 天存档。在存档够之前，中线只能用技术面代理 —— 那就还是短线那套因子换个持有期。"
    } : null,
    topGrade: topGradeOf(buildLedger({ split: P, regime: {}, verify: {} }))
  };
}

/* ============================================================================
 * 两板对照 + 多尺度路由表
 * 「期限 × 状态」是路由的**两个维度**，不是只有一个：
 *   实测（3 日 vs 20 日、top10 新进组超额）两条期限的状态画像**方向相反**：
 *     短线 s1：缩量 +0.43% / 中性 +0.20% / 放量 −1.32%
 *     中线 v2：缩量 −2.29% / 中性 +0.77% / 放量 +1.65%
 *   所以"缩量做短线、放量做中线"不是偏好，是这两行数字。
 * ⚠ 中线那一行的每一格都 ≤ 4 个独立窗口 → 只能当**假设**，不能当路由依据。
 * ==========================================================================*/
function boardsPlan(ctx, o, shortP, midP) {
  const sp = shortP || shortPlan(ctx, o);
  const mp = midP || midPlan(ctx, o);
  if (sp.error) return { error: sp.error };
  const rows = [
    { key: "short", name: "短线作战板", profile: sp.profileLabel,
      holding: sp.exit.mean, holdingMedian: sp.exit.median, maxDays: sp.exit.maxDays,
      costPerDay: sp.exit.costPerDay, windows: sp.indepWindows, need: 12,
      judgeable: sp.indepWindows >= 12,
      ranking: "v2 现行（auto 候选 +" + sp.rows.filter(r => r.key === "auto").map(r => r.full.exc)[0] + "%）",
      mainExit: Object.keys(sp.exit.reasons || {}).sort((a, b) => sp.exit.reasons[b] - sp.exit.reasons[a])[0],
      verdict: sp.verdict.pass ? "可转正" : "不转正（按既定判据）",
      inputs: "技术面（210 日日线可回放）" },
    { key: "mid", name: "中线作战板", profile: mp.profileLabel,
      holding: mp.exit.mean, holdingMedian: mp.exit.median, maxDays: mp.exit.maxDays,
      costPerDay: mp.exit.costPerDay, windows: mp.indepWindows, need: 12,
      judgeable: mp.gate.ok,
      ranking: "v2 现行（**无证据支持任何改动**，窗口不足）",
      mainExit: Object.keys(mp.exit.reasons || {}).sort((a, b) => mp.exit.reasons[b] - mp.exit.reasons[a])[0],
      verdict: mp.gate.ok ? "可判" : "证据不足（不可判）",
      inputs: "技术面 + 慢变量（存档 " + ((mp.inputs || {}).archiveDays || 0) + " 天 / 需 " +
        ((mp.inputs || {}).gateDays || 60) + " 天）" }
  ];
  /* 状态 × 期限 路由表：把两条期限的实测状态画像并排。
   * ⚠ sp.states 的结构是 states[规则][状态]（短线段有三条规则），mp.states 是 states[状态] —— 
   *   两者形状不同，读错会产出"状态=v2/s1/auto"这种鬼行（已踩过）。 */
  const stKeys = [];
  Object.keys((sp.states || {}).v2 || {}).forEach(k => { if (stKeys.indexOf(k) < 0) stKeys.push(k); });
  Object.keys(mp.states || {}).forEach(k => { if (stKeys.indexOf(k) < 0) stKeys.push(k); });
  const route = stKeys.map(st => {
    const rule = autoRoute(st);
    const sv2 = ((sp.states || {}).v2 || {})[st] || {};
    const sPick = ((sp.states || {})[rule] || {})[st] || {};
    const b = (mp.states || {})[st] || {};
    const sw = Math.floor((sv2.days || 0) / sp.mainH);
    const mw = b.windows == null ? Math.floor((b.days || 0) / mp.mainH) : b.windows;
    return { state: st,
      shortRule: rule, shortDays: sv2.days || 0, shortWin: sw,
      shortV2Exc: sv2.exc == null ? null : sv2.exc, shortPickExc: sPick.exc == null ? null : sPick.exc,
      shortNet: sPick.net == null ? null : sPick.net,
      midExc: b.exc == null ? null : b.exc, midNet: b.net == null ? null : b.net,
      midDays: b.days || 0, midWin: mw,
      /* 只推荐**可判**的那一侧；两侧都不可判就写"—"，不硬给一个方向 */
      pick: (function () {
        const sOk = sw >= 12, mOk = mw >= 12;
        if (sOk && mOk) return (sPick.exc >= b.exc) ? "短线" : "中线";
        if (sOk) return "短线"; if (mOk) return "中线";
        return sPick.exc != null ? "短线（本状态窗口不足，仅参考）" : "—";
      })() };
  });
  return { rows: rows, route: route,
    routeNote: "路由的两个维度是「**期限 × 状态**」，只按一个维度路由会漏掉这一半。" +
      "⚠ 中线每格 ≤4 个独立窗口 → 中线一列只能当**假设**；短线一列缩量 10 / 中性 31 个窗口可判，" +
      "放量只有 7 个（< G3 的 12）仍不可判 —— 所以本表的「该用哪条」只在窗口够的格子里给方向。",
    explanation: (function () {
      const s = rows[0], m = rows[1];
      return [
        "两个板子不是「两套参数」，而是**两种尺度**：短线吃的是短期反转与情绪错杀，中线吃的是趋势与基本面兑现。",
        "① 持有的差别不在规则上限（5 天 vs 20 天），而在**谁在触发离场**：短线 " + s.mainExit + " 决定 " +
          "（58%），中线 " + m.mainExit + " 决定（80%）。所以实测持有是 " + s.holding + " 天 vs " + m.holding + " 天。",
        "② 成本结构差 3 倍：成本/天 = " + CFG.roundTripCostPct + "% ÷ 持有天数 → 短线 " + s.costPerDay +
          "%/天、中线 " + m.costPerDay + "%/天。这是中线唯一确定的结构性优势。",
        "③ 证据强度差 8 倍：短线 " + s.windows + " 个非重叠窗口（可判），中线只有 " + m.windows +
          " 个（" + (m.judgeable ? "可判" : "**不可判**") + "）。所以两块板子给出的东西必须不同 ——" +
          "短线给判据结论，中线给纪律 + 待办输入清单。",
        "④ 真正的分野是**输入**：短线用技术面（210 日可回放），中线的慢变量目前只有 " +
          ((mp.inputs || {}).archiveDays || 0) + " 天存档。这就是「中线策略还不存在」的代码级原因。"
      ];
    })()
  };
}

/* ============================================================================
 * 等权合成因子：把"方向对且两半段同号"的候选**等权**合成一个分数，再量一次。
 *
 * 为什么是等权：任何加权都需要一个理由，而"哪个因子更重要"在这段数据上没有依据 ——
 * 拍权重就是过拟合。等权只有一个隐含假设：它们各自带一点独立信息。
 *
 * 为什么要合成：单因子的有效价差 0.09–0.12% < 往返成本 0.30%，卡在成本线上。
 * 合成是唯一可能把价差抬过成本线而又**不引入新参数**的办法（前提是因子间相关性不高，
 * 所以同时报平均两两相关）。
 * ==========================================================================*/
function compositeIC(ctx, opts) {
  const o = opts || {};
  const keys = o.keys || ["x_amt5_20", "x_amp1", "x_rng20", "x_dev60", "x_rev1", "x_clv", "x_dev20"];
  const hs = (o.horizons || [1, 3, 5]).slice().sort((a, b) => a - b);
  const built = panelDays(ctx, Object.assign({}, o, { horizons: hs }));
  if (built.error) return { error: built.error };
  const byKey = {}; IC_FACTORS.forEach(f => { byKey[f.key] = f; });
  const comps = keys.map(k => byKey[k]).filter(Boolean);
  if (comps.length < 2) return { error: "可用分量不足 2 个" };
  const minK = o.minK || Math.max(2, Math.ceil(comps.length * 0.6));
  const isNum = v => v != null && isFinite(v);
  const out = { keys: comps.map(f => f.key), labels: comps.map(f => f.label), minK: minK, horizons: hs,
    days: built.days.length, byH: {}, note: "等权（不做加权：加权需要依据，这段数据上没有）" };
  hs.forEach(h => {
    const perIc = [], perDay = [], qT = [], qB = [], qS = [];
    built.days.forEach(d => {
      const rows = d.rows, n = rows.length;
      const sum = new Array(n).fill(0), cnt = new Array(n).fill(0);
      comps.forEach(f => {
        const vals = rows.map(r => r[f.field]);
        const idx = [];
        vals.forEach((v, i) => { if (isNum(v)) idx.push(i); });
        if (idx.length < 8) return;
        const rk = avgRanks(idx.map(i => vals[i]));
        idx.forEach((i, j) => {
          let norm = (rk[j] - 0.5) / idx.length;         // 0..1
          if (f.sign < 0) norm = 1 - norm;               // 方向调整：分高 = 更看多
          sum[i] += norm; cnt[i]++;
        });
      });
      const pairs = [];
      for (let i = 0; i < n; i++) {
        if (cnt[i] < minK) continue;
        const y = rows[i]["f" + h];
        if (!isNum(y)) continue;
        pairs.push([sum[i] / cnt[i], y]);
      }
      const ic = rankIC(pairs);
      if (ic != null) { perIc.push(ic); perDay.push({ i: d.i, ic: ic }); }
      if (pairs.length >= 10) {
        const s = pairs.slice().sort((a, b) => a[0] - b[0]);
        const k = Math.max(1, Math.floor(s.length * 0.2));
        const mb = statsOf(s.slice(0, k).map(p => p[1])).mean;
        const mt = statsOf(s.slice(s.length - k).map(p => p[1])).mean;
        qB.push(mb); qT.push(mt); qS.push(mt - mb);
      }
    });
    const st = statsOf(perIc);
    const mid = Math.floor(perDay.length / 2);
    const m1 = statsOf(perDay.slice(0, mid).map(x => x.ic)).mean;
    const m2 = statsOf(perDay.slice(mid).map(x => x.ic)).mean;
    const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    const spread = (qT.length && qB.length) ? statsOf(qT).mean - statsOf(qB).mean : null;
    out.byH[h] = { n: st.n, indep: Math.floor(perDay.length / h), ic: round(st.mean, 4),
      icStd: round(st.std, 4), t: round(t, 2), h1: round(m1, 4), h2: round(m2, 4),
      sameSign: (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null,
      edge: round1(spread), edgeMed: qS.length ? round1(statsOf(qS).median) : null,
      /** 分高 = 更看多 是**构造出来的**，所以这里的 edge 天然就是"按方向的有效价差" */
      verdict: verdictIC(st.mean, (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null,
        perDay.length, t, st.mean == null ? null : st.mean > 0) };
  });
  return out;
}

/* ============================================================================
 * 合成因子的**组合层**检验 —— 这一条是本轮最重要的方法学修正。
 *
 * 为什么 IC 不够：`compositeIC` 在 1 日上给出 IC +0.048（t=2.76、145 个独立窗口），
 * 看起来是这个项目第一个"显著为正"的信号。但**把它做成每日 top10 组合后，日级超额是负的**。
 * 原因：IC 衡量的是**整条排序**，正 IC 可以由分布中段贡献，极端头部（前 1.7%）另有动力学。
 * 所以"IC 显著"绝不能当成"选出来的票能赚"。
 *
 * 第二条修正：**t 必须按日算**。同一天里 10 只票的收益高度相关，按股票日当独立样本
 * 会把 t 高估好几倍（实测 h=5：股票日 t=2.36 → 日级 t=1.46）。
 * 这与本项目"日级配对"那条纪律是同一个理由。
 * ==========================================================================*/
function screenPortfolio(ctx, opts) {
  const o = opts || {};
  const HS = (o.horizons || [1, 3, 5]).slice().sort((a, b) => a - b);
  const topN = o.topN || 10;
  const built = o.days || panelDays(ctx, { horizons: HS });
  if (built.error) return { error: built.error };
  const byKey = {}; IC_FACTORS.forEach(f => { byKey[f.key] = f; });
  /* ⚠ 方向未定 / 明确标了 noComposite 的候选**不进合成**：合成的前提是"方向对且两半段同号"，
   * 把一条正在被检验（或已知与设计方向相反）的因子等权并进去，等于用未定的东西污染既有读数，
   * 而且会让上一轮报过的合成数字悄悄变化。 */
  const keys = o.keys || Object.keys(byKey).filter(k => k.indexOf("x_") === 0 && !byKey[k].noComposite);
  const comps = keys.map(k => byKey[k]).filter(Boolean);
  if (comps.length < 2) return { error: "可用分量不足 2 个" };
  const minK = o.minK || Math.max(2, Math.ceil(comps.length * 0.6));
  const isNum = v => v != null && isFinite(v);
  const MID = Math.floor(built.days.length / 2);
  const sc = built.days.map(d => {
    const rows = d.rows, n = rows.length;
    const sum = new Array(n).fill(0), cnt = new Array(n).fill(0);
    comps.forEach(f => {
      const vals = rows.map(r => r[f.field]);
      const idx = []; vals.forEach((v, i) => { if (isNum(v)) idx.push(i); });
      if (idx.length < 8) return;
      const rk = avgRanks(idx.map(i => vals[i]));
      idx.forEach((i, j) => {
        let nm = (rk[j] - 0.5) / idx.length;
        if (f.sign < 0) nm = 1 - nm;
        sum[i] += nm; cnt[i]++;
      });
    });
    return rows.map((r, i) => (cnt[i] >= minK ? sum[i] / cnt[i] : null));
  });
  const dailyOf = (from, to) => {
    const res = {}; HS.forEach(h => { res[h] = []; });
    for (let di = from; di < to; di++) {
      const s = sc[di]; if (!s) continue;
      const d = built.days[di];
      const cand = d.rows.map((r, i) => ({ r: r, s: s[i] }))
        .filter(x => x.s != null && isNum(x.r["f" + HS[0]]));
      cand.sort((a, b) => (b.s - a.s) || (a.r.code < b.r.code ? -1 : 1));
      const top = cand.slice(0, topN);
      HS.forEach(h => {
        const v = top.map(x => x.r["e" + h]).filter(isNum);
        if (v.length >= 3) res[h].push(v.reduce((a, x) => a + x, 0) / v.length);
      });
    }
    const out = {};
    HS.forEach(h => {
      const st = statsOf(res[h]);
      const t = (st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
      out[h] = { days: st.n, mean: round1(st.mean), t: round(t, 2), indep: Math.floor(st.n / h) };
    });
    return out;
  };
  const full = dailyOf(0, built.days.length), h1 = dailyOf(0, MID), h2 = dailyOf(MID, built.days.length);
  const rows = HS.map(h => ({ h: h, full: full[h], h1: h1[h], h2: h2[h],
    bothPositive: (h1[h].mean != null && h2[h].mean != null && h1[h].mean > 0 && h2[h].mean > 0),
    sameSign: (h1[h].mean != null && h2[h].mean != null &&
      Math.sign(h1[h].mean) === Math.sign(h2[h].mean)) }));
  return { keys: comps.map(f => f.key), labels: comps.map(f => f.label), minK: minK, topN: topN,
    days: built.days.length, rows: rows,
    /* ★ "IC 显著但组合不行"这件事本身要写进结论，否则下一个人会重犯 */
    note: "★ 合成因子的**组合层**检验：IC 正不代表选出的票能赚（IC 由分布中段贡献），" +
      "而且 t 必须按**日**算（同日 10 只高度相关，按股票日算会把 t 高估数倍）。" };
}

/* ============================================================================
 * 成本侧作战计划：换手率 + 「最优持有期」曲线
 *
 * 为什么下一步是这个（承接因子筛选的结论）：11 个候选因子全部卡在成本这一关 ——
 * 信号强度 0.04–0.13% vs 往返成本 0.30%。既然找不到更强的信号，能动的就只有**成本**：
 *   成本/次是固定的（0.30%），但**成本/天 = 0.30% ÷ 持有天数**。
 * 所以问题变成：**毛超额/天 随持有期怎么变？净超额/天 在哪个持有期最大？**
 *
 * ★ 口径说明（这一条决定了这张表能不能信）：
 *   · 同一批"入选股票日"上取不同前瞻期限的**超额**（减当日全池均值），再减一次往返成本，
 *     得到"每笔的净收益"；除以持有天数就是**净/天** —— 只有它能跨持有期比较。
 *   · 毛/天 = 超额 ÷ 天数。如果毛/天随持有期**衰减**，说明信号集中在前几天；
 *     如果**递增**，说明前几天本来就是负的（本项目实测 3 日 −0.18% → 20 日 +0.23%，
 *     属于后者）。
 *   · t 按**日**算（每日组合均值构成序列），并给前后半段 —— 与前几轮同一套判据。
 * ==========================================================================*/
function costPlan(ctx, opts) {
  const o = opts || {};
  const HS = (o.horizons || [1, 2, 3, 5, 10, 20]).slice().sort((a, b) => a - b);
  const topN = o.topN || 10;
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const days = o.days || panelDays(ctx, { horizons: HS, top: topN });
  if (days.error) return { error: days.error };
  const D = days.days, MID = Math.floor(D.length / 2);
  const isNum = v => v != null && isFinite(v);

  /* ① 换手率：相邻两日的入选集合重叠多少（含环节上限，与实盘同一套 selectTop） */
  let sumChanged = 0, nPairs = 0, noChange = 0, fullChange = 0;
  const dist = {};
  for (let i = 1; i < D.length; i++) {
    const a = selectTop(D[i - 1].rows, topN).map(r => r.code);
    const b = selectTop(D[i].rows, topN).map(r => r.code);
    const sb = {}; b.forEach(c => { sb[c] = 1; });
    const keep = a.filter(c => sb[c]).length;
    const changed = a.length - keep;
    sumChanged += changed; nPairs++;
    dist[changed] = (dist[changed] || 0) + 1;
    if (changed === 0) noChange++;
    if (changed === a.length) fullChange++;
  }
  const avgChanged = nPairs ? sumChanged / nPairs : null;
  /* 隐含持有期 = topN ÷ 每日替换只数（与退出规则模拟出的 2.70 天是两个不同的量，
   * 一个问"名单多久换一次"，一个问"一笔交易能活多久"；两个都要报，避免互相冒充） */
  const impliedHold = (avgChanged && avgChanged > 0) ? topN / avgChanged : null;

  /* ② 逐期限的毛/净与日级 t */
  const rows = HS.map(h => {
    const key = "e" + h;
    const dailyAll = [], daily1 = [], daily2 = [];
    D.forEach((d, di) => {
      const sel = selectTop(d.rows, topN);
      const v = sel.map(r => r[key]).filter(isNum);
      if (v.length < 3) return;
      const m = v.reduce((a, x) => a + x, 0) / v.length;
      dailyAll.push(m);
      (di < MID ? daily1 : daily2).push(m);
    });
    const st = statsOf(dailyAll), s1 = statsOf(daily1), s2 = statsOf(daily2);
    const t = (st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    const gross = st.mean, net = st.mean == null ? null : st.mean - cost;
    return { h: h, days: st.n, indep: Math.floor(st.n / h),
      gross: round1(gross), grossPerDay: gross == null ? null : round1(gross / h),
      net: round1(net), netPerDay: net == null ? null : round1(net / h),
      t: round(t, 2), h1: round1(s1.mean), h2: round1(s2.mean),
      indepHalf: Math.floor((st.n / 2) / h),
      bothPositive: (s1.mean != null && s2.mean != null && s1.mean > 0 && s2.mean > 0) };
  });
  const best = rows.filter(r => r.netPerDay != null).slice()
    .sort((a, b) => b.netPerDay - a.netPerDay)[0] || null;
  /* 两种口径的成本/天 —— **它们不是同一件事，实测差 2.3 倍**，必须并排报：
   *   ① 照名单调仓：每日替换 avgChanged 只 → 成本/天 = avgChanged/topN × 往返成本
   *   ② 按退出规则持有：成本/天 = 往返成本 ÷ 实测持有天数（来自退出规则模拟）
   * 差在哪：名单换手问"排序变了多少"，交易存活问"一笔能拿多久"。只有按退出规则持有，
   * 才真的把成本压到 ②；照着名单每天调仓会付出 ①。 */
  const costList = (avgChanged == null) ? null : round1(avgChanged / topN * cost);
  const ex = (o.exitDays != null) ? { days: o.exitDays } : (function () {
    try { return panelReport(ctx, Object.assign({}, o)).defs.top10.groups["new"].exit; }
    catch (e) { return null; }
  })();
  const costHold = (ex && ex.days > 0) ? round1(cost / ex.days) : null;
  return {
    topN: topN, cost: round1(cost), days: D.length, horizons: HS,
    turnover: { avgChanged: round1(avgChanged), noChangeDays: noChange, fullChangeDays: fullChange,
      pairs: nPairs, dist: dist, impliedHold: impliedHold == null ? null : round1(impliedHold),
      costPerDayList: costList, costPerDayHold: costHold, exitDays: ex ? ex.days : null,
      note: "两个持有期口径**不是同一件事**：隐含持有期 " + (impliedHold == null ? "—" : round1(impliedHold)) +
        " 天问的是「排行榜多久换一次」，退出规则实测 " + (ex ? ex.days : "—") +
        " 天问的是「一笔交易能活多久」。" + (costList != null && costHold != null
          ? "照名单每天调仓的成本/天 = " + costList + "%，按退出规则持有则是 " + costHold + "% —— **差 " +
            (costHold > 0 ? round1(costList / costHold) : "—") + " 倍**。这本身就是一条操作纪律：" +
            "拿住直到退出条件触发，不要跟着名单每天换。"
          : "") },
    rows: rows, best: best,
    /* 结论**由数字生成**，而且**必须过窗口门槛** —— 20 日档净/天看着最好，但只有 6 个独立窗口，
     * 按本项目原则四（判据的功效也取决于样本量）它只能报点估计，不能当结论。 */
    verdict: (function () {
      if (!best) return { pass: false, text: "样本不足" };
      const judgeable = rows.filter(r => r.indep >= 12 && r.netPerDay != null);
      const ok = judgeable.filter(r => r.netPerDay > 0 && r.bothPositive);
      if (ok.length) {
        const b2 = ok.slice().sort((a, b) => b.netPerDay - a.netPerDay)[0];
        return { pass: true, best: b2.h, text: "持有 " + b2.h + " 日档：净/天 " + b2.netPerDay +
          "%（毛/天 " + b2.grossPerDay + "%），前后半段都为正，且独立窗口 " + b2.indep + " ≥ 12 —— 可判" };
      }
      const weak = rows.filter(r => r.netPerDay != null && r.netPerDay >= 0 && r.indep < 12);
      const jd = judgeable.slice().sort((a, b) => a.h - b.h);
      return { pass: false, best: best.h,
        text: "**成本侧方向对、但幅度不够**：窗口足够的档位（" +
          jd.map(r => r.h + "日").join(" / ") + "，独立窗口 " +
          jd.map(r => r.indep).join(" / ") + "）净/天 从 " + jd[0].netPerDay + "% 一路改善到 " +
          jd[jd.length - 1].netPerDay + "%（**成本摊薄确实在起作用**），但**从未转正**" +
          (weak.length ? "；唯一非负的是 " + weak.map(r => r.h + "日（净/天 " + r.netPerDay +
            "%，但只有 " + r.indep + " 个独立窗口 → **不可判**）").join("、") : "") +
          "。⇒ 还差多少是**可算的**：最好的可判档位是 " + jd[jd.length - 1].h + " 日，净/天 " +
          jd[jd.length - 1].netPerDay + "%，" +
          "即**毛/天 需要再提高 " + Math.abs(jd[jd.length - 1].netPerDay) + " 个百分点**才能打平。" +
          "在当前因子集下这做不到（因子筛选那一轮已把日线可得的方向筛完）。" };
    })(),
    note: "口径：同一批入选股票日上取不同前瞻期限的**池内超额**（减当日全池均值），再减一次往返成本 " +
      cost + "% 得每笔净收益，除以天数得净/天。t 按日算，并给前后半段。" +
      "★ 窗口不够的档位只能报点估计（原则四），不许当结论。"
  };
}

/* ============================================================================
 * 换手粘性实验（意见书 P1-2）—— **只测量，不改默认**
 *
 * 要回答的问题：把"仍在名次带内的老面孔"优先留任，能不能在不明显损失选股质量的前提下
 * 把**每日替换只数**降下来？
 *
 * ★ 必须先说清一件事，否则这个实验会被误读：
 *   **名单换手 ≠ 交易换手。** 按退出规则持有的人根本不跟着名单换仓 ——
 *   上一轮已实测：照名单调仓 0.25%/天 vs 按退出规则持有 0.11%/天（差 2.3 倍）。
 *   所以"降名单换手"省下的钱，**只对"照名单调仓"这种实操有效**。
 *   这也是本实验的结论必须带上前提的原因。
 *
 * 判据两项都**预注册**在 CFG.STICKY 里（名次带 1.5×top、降幅 ≥20% 且 净效应/天 > 0），
 * 不做 band 的网格搜索 —— 在同一段数据上挑最优 band 就是过拟合。
 * ==========================================================================*/
function stickyPlan(ctx, opts) {
  const o = opts || {};
  const topN = o.topN || CFG.top;
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const H = o.mainH || profileOf(o).mainH;                 // 主口径（短线 3 日）
  const built = o.days || panelDays(ctx, { horizons: [1, 3, 5], top: topN });
  if (built.error) return { error: built.error };
  const D = built.days;
  const band = o.stickyBand || Math.ceil(topN * CFG.STICKY.bandMult);
  const isNum = v => v != null && isFinite(v);

  /* 逐日**顺序**模拟：sticky 的选中集合依赖前一日 → 路径依赖，不能按天独立算。
   * bnd = 名次带（null 表示不用粘性，即现行口径）。 */
  const run = (useSticky, bnd) => {
    let prev = null;
    const picked = [];
    D.forEach(d => {
      const sel = selectTop(d.rows, topN,
        (useSticky && prev) ? { stickySet: prev, stickyBand: bnd } : null);
      picked.push(sel);
      prev = new Set(sel.map(r => r.code));
    });
    let sumChanged = 0, nPairs = 0, noChange = 0, fullChange = 0;
    for (let i = 1; i < picked.length; i++) {
      const a = picked[i - 1].map(r => r.code), b = picked[i].map(r => r.code);
      const sb = {}; b.forEach(c => { sb[c] = 1; });
      const changed = a.length - a.filter(c => sb[c]).length;
      sumChanged += changed; nPairs++;
      if (changed === 0) noChange++;
      if (changed === a.length) fullChange++;
    }
    const avgChanged = nPairs ? sumChanged / nPairs : null;
    const daily = [];
    picked.forEach(sel => {
      const v = sel.map(r => r["e" + H]).filter(isNum);
      if (v.length >= 3) daily.push(v.reduce((a, x) => a + x, 0) / v.length);
    });
    const st = statsOf(daily), mid = Math.floor(daily.length / 2);
    const m1 = statsOf(daily.slice(0, mid)).mean, m2 = statsOf(daily.slice(mid)).mean;
    const t = (st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    return {
      avgChanged: round1(avgChanged), noChangeDays: noChange, fullChangeDays: fullChange, pairs: nPairs,
      impliedHold: (avgChanged && avgChanged > 0) ? round1(topN / avgChanged) : null,
      costPerDayList: avgChanged == null ? null : round1(avgChanged / topN * cost),
      days: st.n, exc: round1(st.mean), excPerDay: st.mean == null ? null : round1(st.mean / H),
      netPerDay: st.mean == null ? null : round1((st.mean - cost) / H),
      t: round(t, 2), h1: round1(m1), h2: round1(m2)
    };
  };
  const base = run(false), stk = run(true, band);

  /* ★ 敏感性扫描：**只作诊断，不许据此挑参数**。
   *   预注册的 band 只有 1.5×top 一个；这里把多个 band 的换手/超额一并打出来，
   *   是为了回答"这条路到底有没有量级"，而不是为了在曲线上挑最优点 ——
   *   在同一段数据上挑 band 就是过拟合，本项目一贯拒绝。
   *   判据 `pass` **只由预注册的那个 band 决定**，与扫描无关。 */
  const sweepBands = (o.sweepBands || [10, 15, 20, 30, 50]).filter(b => b > 0);
  const sweep = sweepBands.map(b => {
    const r = (b === band) ? stk : run(true, b);
    return { band: b, preregistered: b === band, avgChanged: r.avgChanged,
      impliedHold: r.impliedHold, costPerDayList: r.costPerDayList, exc: r.exc,
      netPerDay: r.netPerDay,
      cutPct: (base.avgChanged && base.avgChanged > 0 && r.avgChanged != null)
        ? Math.round((1 - r.avgChanged / base.avgChanged) * 1000) / 10 : null };
  });

  /* 三个分量（都报，别只报一个"结论"）：
   *   ① 换手降幅 —— 省成本   ② 选股质量差（每笔 H 日超额）—— 可能亏掉收益
   *   ③ 净效应/天 = ②÷H + ①省下的成本/天   ← 只有它同时含两边 */
  const cut = (base.avgChanged && base.avgChanged > 0)
    ? Math.round((1 - stk.avgChanged / base.avgChanged) * 1000) / 1000 : null;
  const excDelta = (base.exc != null && stk.exc != null) ? round1(stk.exc - base.exc) : null;
  const costSaved = (base.costPerDayList != null && stk.costPerDayList != null)
    ? round1(base.costPerDayList - stk.costPerDayList) : null;
  const netEffectPerDay = (excDelta == null || costSaved == null) ? null
    : round1(excDelta / H + costSaved);
  const pass = cut != null && cut >= CFG.STICKY.minCut && netEffectPerDay != null && netEffectPerDay > 0;
  /* 扫描里"降幅首次够格"的最窄 band —— 只用于**说明这条路在哪才开始有量级**，
   * 不作为参数建议（它是同一段数据上挑出来的） */
  const bite = sweep.filter(s => s.cutPct != null && s.cutPct >= CFG.STICKY.minCut * 100)
    .sort((a, b) => a.band - b.band)[0] || null;

  return {
    topN: topN, mainH: H, band: band, cost: round1(cost), panelDays: D.length,
    params: CFG.STICKY, base: base, sticky: stk,
    effect: { cutPct: cut == null ? null : Math.round(cut * 1000) / 10,
      excDelta: excDelta, costSavedPerDay: costSaved, netPerDay: netEffectPerDay },
    pass: pass,
    biteBand: bite ? bite.band : null,
    verdict: pass
      ? "粘性版**降低了换手且净效应为正**（替换 " + base.avgChanged + " → " + stk.avgChanged +
        " 只/日、成本/天 −" + costSaved + "pp；每笔超额差 " + excDelta + "pp）→ " +
        "**建议作为「照名单调仓」场景的选项**，但不改默认排序。"
      : "粘性版**不采纳**：" + (cut == null ? "换手无法比较" :
        cut < CFG.STICKY.minCut ? "换手只降了 " + (Math.round(cut * 1000) / 10) + "%（门槛 " +
          (CFG.STICKY.minCut * 100) + "%）" :
        "净效应/天 " + netEffectPerDay + " ≤ 0（省下的成本被选股质量的下滑吃掉了）") +
        (bite ? "。★ 但扫描说明这条路**有量级**：要到 band≈" + bite.band + "（= " +
          Math.round(bite.band / topN * 10) / 10 + " × top）才降 " + bite.cutPct + "% —— " +
          "那已不是「边际留任」，而接近一条「跌出前 N 才换」的**退出规则**（与现有的 MA5/止损退出是两套东西）。" +
          "该 band 是在**同一段数据**上扫出来的，按本项目原则**不能据此采用**；" +
          "下一轮若要试，必须先在另一段样本上把 band 预注册。" : ""),
    /* 这一条必须和结论同时出现，否则会被当成"免费降成本" */
    caveat: "**名单换手 ≠ 交易换手**：按退出规则持有的人（实测 0.11%/天）本来就不跟名单换仓，" +
      "本实验省下的成本对他为零。只有实操是「照名单每天调仓」（0.25%/天）时，这个降幅才值钱。",
    note: "口径：面板 " + D.length + " 天 · 逐日顺序模拟（粘性有路径依赖）· 收益用池内超额 e" + H +
      "，t 按日算。名次带 " + band + "（= " + CFG.STICKY.bandMult + " × top" + topN + "），" +
      "参数预注册、未做网格搜索。",
    /* ★ 敏感性扫描 —— 摆放位置与措辞都是为了让它**不被当成选参数的依据** */
    sweep: sweep,
    sweepNote: "★ 上表**只作诊断**：预注册的 band 只有 " + band + " 一个（已标 preregistered）。" +
      "把扫描里换手最低的那一行挑出来当参数，就是在同一段数据上做网格寻优 —— 本项目一贯拒绝。" +
      "这张表的用途只有一个：判断「降名单换手」这条路**有没有量级**。"
  };
}

/* ============================================================================
 * 候选因子的晋级路径：过四关 → 组合层 → 留出检验
 *
 * 背景（本轮要补的缺口）：长历史 400 根之后有 **4 个候选过了四关**（此前是 0 个），
 * 但四关**只是 IC 层**的门槛 —— 本项目自己实测过"IC 正 ≠ 组合能赚"。
 * 所以它们一直停在 E2。本函数补上后面两道，并给出**由数字算出**的晋级结论。
 *
 * ⚠ 两条口径必须写清楚，否则读数会被误用：
 *   ① 组合层用**朴素 top-N**（不加环节上限），与 `screenPortfolio` 的合成口径保持一致、
 *      两者可比；真进生产排序时才会经过 `selectTop` 的环节上限。
 *   ② 留出段长度由 **G3 的窗口数**反推（`max(120, 12×h)`），不是随手切 20%/30%。
 * ==========================================================================*/
function promotionCheck(ctx, opts) {
  const o = opts || {};
  const PR = CFG.PROMOTION;
  const topN = o.topN || PR.topN;
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const HS = o.horizons || PR.horizons || CFG.horizons;
  const built = o.days || panelDays(ctx, { horizons: HS, top: topN });
  if (built.error) return { error: built.error };
  const D = built.days;
  const isNum = v => v != null && isFinite(v);
  const byKey = {}; IC_FACTORS.forEach(f => { byKey[f.key] = f; });

  /* ★★ 关键：**四关必须在训练段上跑**，否则"留出段"是被选中的那段、根本不是留出。
   *   第一版把四关放在全面板上、再去"留出段"上评估 —— 那等于**用留出段挑了因子再拿它自证**，
   *   是典型的 selection bias。现在按期限各自定切分点：
   *     · 切分点：留出段 = max(下限, G3 窗口门槛 × 该期限)
   *     · 训练段不足 G3 窗口 → 该期限**做不了真正的留出检验**，如实报"不可判"而不是硬算 */
  const perH = [];
  HS.forEach(h => {
    const holdoutDays = Math.max(PR.minHoldoutDays, PR.minWindows * h);
    const cut = D.length - holdoutDays;
    if (cut <= 0) {
      perH.push({ h: h, holdoutDays: holdoutDays, cut: cut, infeasible: "留出段比面板还长（面板 " + D.length + " 天）" });
      return;
    }
    const trainD = D.slice(0, cut), holdD = D.slice(cut);
    const trainWin = Math.floor(trainD.length / h);
    if (trainWin < PR.minWindows) {
      perH.push({ h: h, holdoutDays: holdoutDays, cut: cut, trainDays: trainD.length, trainWin: trainWin,
        infeasible: "训练段只有 " + trainWin + " 个非重叠窗口（< " + PR.minWindows + "）→ " +
          "在这个期限上**无法既选因子又留出检验**，需要更长的历史" });
      return;
    }
    /* ① 只用训练段做四关 → 得到"该在留出段上检验谁" */
    const icTrain = factorIC(ctx, { horizons: [h], cost: cost,
      dayRange: [trainD[0].i, trainD[trainD.length - 1].i] });
    if (icTrain.error) { perH.push({ h: h, infeasible: "训练段 IC 计算失败：" + icTrain.error }); return; }
    const scTrain = screenIC(icTrain, { cost: cost });
    /* ② 只用留出段评估组合层（这段没参与过任何选择） */
    const rows = scTrain.passed.map(r => {
      const f = byKey[r.key];
      if (!f) return null;
      const field = f.field, eKey = "e" + h, sign = f.sign;
      const series = [];
      holdD.forEach(d => {
        const cand = d.rows.map(x => ({ v: x[field], o: x[eKey] })).filter(x => isNum(x.v) && isNum(x.o));
        if (cand.length < 30) return;
        cand.sort((a, b) => (sign > 0 ? (b.v - a.v) : (a.v - b.v)));
        const top = cand.slice(0, topN);
        series.push({ di: d.i, exc: top.reduce((a, x) => a + x.o, 0) / top.length });
      });
      const stat = arr => {
        const sd = statsOf(arr), n = sd.n;
        const t = (n > 1 && sd.std > 0) ? sd.mean / (sd.std / Math.sqrt(n)) : null;
        const no = []; for (let i = 0; i < n; i += h) no.push(arr[i]);
        const so = statsOf(no);
        const ti = (so.n > 1 && so.std > 0) ? so.mean / (so.std / Math.sqrt(so.n)) : null;
        return { days: n, mean: round1(sd.mean), t: round(t, 2), net: sd.mean == null ? null : round1(sd.mean - cost),
          windows: Math.floor(n / h), nIndep: so.n, meanIndep: round1(so.mean), sdIndep: round1(so.std),
          tIndep: round(ti, 2) };
      };
      const ex = series.map(x => x.exc);
      const hold = stat(ex);
      const mid = Math.floor(ex.length / 2);
      const h1 = stat(ex.slice(0, mid)), h2 = stat(ex.slice(mid));
      /* 「还差多少」用**非重叠**的矩算：t = meanIndep ÷ (sdIndep/√n) → n ≥ (门槛·sdIndep/meanIndep)² */
      const needWindows = (hold.meanIndep > 0 && hold.sdIndep > 0)
        ? Math.ceil(Math.pow(PR.minTIndep * hold.sdIndep / hold.meanIndep, 2)) : null;
      const unreachable = needWindows != null && needWindows > 2000;
      const needDays = (needWindows == null || unreachable) ? null : needWindows * h;
      const needBars = needDays == null ? null : needDays + holdoutDays + trainD.length;
      const miss = [];
      if (hold.windows < PR.minWindows) miss.push("留出段窗口 " + hold.windows + " < " + PR.minWindows);
      if (!(hold.mean > 0)) miss.push("留出段 " + hold.mean + "% ≤ 0");
      if (!(hold.tIndep != null && hold.tIndep >= PR.minTIndep)) {
        miss.push("留出段非重叠 t " + (hold.tIndep == null ? "—" : hold.tIndep) + " < " + PR.minTIndep);
      }
      if (!(h1.mean > 0 && h2.mean > 0)) miss.push("留出段两半段未同为正");
      return { key: r.key, label: r.label, h: h, sign: sign,
        trainIC: { ic: r.ic, t: r.t, edge: r.edge }, hold: hold, hold1: h1, hold2: h2,
        needWindows: unreachable ? null : needWindows, needWindowsRaw: needWindows,
        needUnreachable: unreachable, needDays: needDays, needBars: needBars,
        pass: miss.length === 0, miss: miss };
    }).filter(Boolean);
    perH.push({ h: h, holdoutDays: holdoutDays, cut: cut, trainDays: trainD.length, trainWin: trainWin,
      trainPassed: scTrain.passed.length, rows: rows });
  });

  const rows = perH.reduce((a, x) => a.concat(x.rows || []), []);
  const promoted = rows.filter(r => r.pass);
  const reasons = {};
  const infeasible = perH.filter(x => x.infeasible).map(x => ({ h: x.h, why: x.infeasible }));
  rows.forEach(r => r.miss.forEach(m => {
    const k = /窗口/.test(m) ? "留出段窗口不足" : (/非重叠 t/.test(m) ? "留出段不显著" : (/两半段/.test(m) ? "留出段两半段不同为正" : "留出段不为正"));
    reasons[k] = (reasons[k] || 0) + 1;
  }));
  /* 全部期限都做不了 → 这不是"没找到"，而是"样本还不够做这件事"，必须说清楚 */
  const allInfeasible = rows.length === 0 && infeasible.length > 0;
  return {
    rows: rows, byHorizon: perH, tested: rows.length, promoted: promoted.length,
    promotedList: promoted.map(r => r.label + " @" + r.h + "日"),
    infeasible: infeasible, allInfeasible: allInfeasible,
    reasons: reasons, cost: round1(cost), topN: topN, params: PR,
    panel: { days: D.length, from: D.length ? D[0].i : null, to: D.length ? D[D.length - 1].i : null },
    verdict: (function () {
      if (allInfeasible) {
        return "**面板还不够长，做不了真正的留出检验**：" +
          infeasible.map(x => x.h + " 日（" + x.why + "）").join("；") +
          " → 这不是「没找到因子」，是「样本不足以回答」。";
      }
      if (promoted.length) {
        return "★ **" + promoted.length + " 个候选走通三层**（四关在训练段 → 组合层在留出段）：" +
          promoted.map(r => r.label + "@" + r.h + "日（留出段 " + r.hold.mean + "%、非重叠 t " +
            r.hold.tIndep + "）").join("；") + " → 可立为 **E3** 候选。";
      }
      if (!rows.length) return "训练段上**没有候选过四关** → 留出段没有可检验的对象（先把四关做出来）。";
      return "**" + rows.length + " 个（训练段过四关的）候选没有一个走通留出检验**：" +
        Object.keys(reasons).map(k => k + " × " + reasons[k]).join("、") +
        (infeasible.length ? "；另有 " + infeasible.map(x => x.h + " 日无法检验").join("、") : "") +
        " → 按项目原则它们**继续停在 E2**，不许当收益依据。";
    })(),
    note: "口径：**先切分后选因子** —— 每个期限各自定切分点（留出段 = max(" + PR.minHoldoutDays +
      " 天, " + PR.minWindows + " × 该期限)），四关**只在训练段**上算，组合层**只在留出段**上评。"
  };
}

/* ============================================================================
 * 组合约束粒度开关的 A/B 实测（审计 D2 的处置）
 *
 * 问题：`maxPerSeg=2` 按**精确环节串**计，而同一产业链被拆成多个子环节名
 * （`游戏-研发/发行` | `游戏-平台/运营` …）→ 一条产业链可占 2+2=4 个名额。
 *
 * ★ 关键设计：两侧都从**同一份面板**取 rows，只是 `selectTop` 的 cap 键不同
 *   （`capByFamily=false/true`）。因为选择发生在 `selectTop` 里、而 `panelDays`
 *   只负责"按分数排好全部候选"，所以这是**真正的同日同池配对比较**，
 *   不是两次独立回放 —— 差异只可能来自这个开关本身。
 *
 * ★ 判据预注册（不许事后挑）：
 *   ① 集中度必须真的下降（族级 ≥3 只的天数减少，且最坏值不升）
 *   ② 且收益不能显著变差（同日配对差的日级 t 若为显著负 → 有代价）
 *   收益差在噪声内（|t|<2）时判"可开"，但把代价如实写出来让人自己权衡。
 * ==========================================================================*/
function capPlan(ctx, opts) {
  const o = opts || {};
  const topN = o.topN || CFG.top;
  const track = o.track === "mid" ? "mid" : "short";
  /* 主口径跟着轨道走：短线 3 日、中线 20 日（与两榜各自的 profile 一致） */
  const H = o.mainH != null ? o.mainH : (track === "mid" ? 20 : 3);
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const built = o.days || panelDays(ctx, { horizons: [1, 3, 5, 20], top: topN });
  if (built.error) return { error: built.error };
  const D = built.days;
  const isNum = v => v != null && isFinite(v);
  const CONC = 3;                                          // "族级 ≥3 只"算突破意图（上限 2）

  /* mid 轨道：先在面板上算出每天的「中线准入放行」集合（**只算一次**，两侧共用）。
   * 面板 rows 不携带 price/amountYi，所以这里必须重走一遍 scoreAt + 门槛 + 中线准入 ——
   * 这正是测试里踩过的坑（漏复刻准备步骤会得到假的"不一致"）。 */
  let midSet = null;
  if (track === "mid") {
    const csi = Object.assign({}, ctx, { segByDay: ctx.segCache });
    midSet = D.map(d => {
      const ok = {};
      ctx.stocks.forEach(st => {
        const m = scoreAt(csi, st.code, d.i, { live: false });
        if (!m) return;
        const bb = ctx.bars[st.code];
        m.chg1 = (bb && Array.isArray(bb.c) && d.i >= 1 && bb.c[d.i - 1] > 0)
          ? (bb.c[d.i] / bb.c[d.i - 1] - 1) * 100 : null;
        m.lockedUp = lockedAt(ctx.bars, st.code, d.i, "up");
        if (!gatesOf(m, { live: false }).pass) return;
        if (!midAdmission(ctx, m, d.i).pass) return;
        ok[m.code] = 1;
      });
      return ok;
    });
  }

  const side = byFam => {
    const picks = [], famMax = [], daily = [];
    D.forEach((d, di) => {
      const rows = midSet ? d.rows.filter(r => midSet[di][r.code]) : d.rows;
      const sel = selectTop(rows, topN, { capByFamily: byFam });
      picks.push(sel.map(r => r.code));
      const fam = {};
      sel.forEach(r => { const k = chainFamilyOf(r.seg); fam[k] = (fam[k] || 0) + 1; });
      famMax.push(Object.keys(fam).length ? Math.max.apply(null, Object.keys(fam).map(k => fam[k])) : 0);
      const v = sel.map(r => r["e" + H]).filter(isNum);
      daily.push(v.length >= 3 ? v.reduce((a, x) => a + x, 0) / v.length : null);
    });
    /* 每日替换只数（相邻日） */
    let sumChanged = 0, nPairs = 0, noChange = 0;
    for (let i = 1; i < picks.length; i++) {
      const sb = {}; picks[i].forEach(c => { sb[c] = 1; });
      const changed = picks[i - 1].length - picks[i - 1].filter(c => sb[c]).length;
      sumChanged += changed; nPairs++;
      if (changed === 0) noChange++;
    }
    const avgChanged = nPairs ? sumChanged / nPairs : null;
    const dd = daily.filter(isNum);
    const st = statsOf(dd), mid = Math.floor(dd.length / 2);
    const t = (st.n > 1 && st.std > 0) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    const no = []; for (let i = 0; i < dd.length; i += H) no.push(dd[i]);
    const so = statsOf(no);
    const ti = (so.n > 1 && so.std > 0) ? so.mean / (so.std / Math.sqrt(so.n)) : null;
    const famHist = {};
    famMax.forEach(m => { famHist[m] = (famHist[m] || 0) + 1; });
    return {
      picks: picks, daily: daily, famMax: famMax,
      avgChanged: round1(avgChanged), noChangeDays: noChange,
      impliedHold: (avgChanged && avgChanged > 0) ? round1(topN / avgChanged) : null,
      costPerDayList: avgChanged == null ? null : round1(avgChanged / topN * cost),
      concHist: famHist, concDays: famMax.filter(m => m >= CONC).length,
      concMax: famMax.length ? Math.max.apply(null, famMax) : null,
      days: st.n, exc: round1(st.mean), t: round(t, 2),
      h1: round1(statsOf(dd.slice(0, mid)).mean), h2: round1(statsOf(dd.slice(mid)).mean),
      nIndep: so.n, tIndep: round(ti, 2), net: st.mean == null ? null : round1(st.mean - cost)
    };
  };
  const A = side(false), B = side(true);                   // false = 现行（精确环节）

  /* 名单差异：同日重叠率 + 逐日换手差 */
  let sameDay = 0, overlapSum = 0, overlapDays = 0, worstDiff = null, worstN = -1;
  D.forEach((d, i) => {
    const sa = new Set(A.picks[i]);
    const keep = B.picks[i].filter(c => sa.has(c)).length;
    if (A.picks[i].length && B.picks[i].length) {
      overlapDays++;
      overlapSum += keep / A.picks[i].length;
      if (keep === A.picks[i].length && A.picks[i].length === B.picks[i].length) sameDay++;
    }
    const diff = A.picks[i].length - keep;
    if (diff > worstN) { worstN = diff; worstDiff = d.i; }
  });
  /* ★ 同日配对差（B − A）：这是"同一段行情里换掉几个名字"的收益代价，最干净的读法 */
  const pair = [];
  D.forEach((d, i) => { if (isNum(A.daily[i]) && isNum(B.daily[i])) pair.push(B.daily[i] - A.daily[i]); });
  const ps = statsOf(pair);
  const pairT = (ps.n > 1 && ps.std > 0) ? ps.mean / (ps.std / Math.sqrt(ps.n)) : null;

  const concDrop = A.concDays - B.concDays;
  const worse = (ps.mean != null && ps.mean < 0);          // 收益是否变差
  const sigWorse = worse && pairT != null && pairT <= -2;
  const pass = concDrop > 0 && B.concMax <= A.concMax && !sigWorse;

  return {
    topN: topN, mainH: H, track: track, cost: round1(cost), panelDays: D.length,
    cfgNow: CFG.FILTER.capByFamily === true, cap: CFG.FILTER.maxPerSeg, concThreshold: CONC,
    base: A, family: B,
    list: { overlapPct: overlapDays ? Math.round(overlapSum / overlapDays * 1000) / 10 : null,
      identicalDays: sameDay, overlapDays: overlapDays,
      changedDelta: (A.avgChanged != null && B.avgChanged != null) ? round1(B.avgChanged - A.avgChanged) : null,
      worstDay: worstDiff, worstChanged: worstN < 0 ? null : worstN },
    pair: { mean: round1(ps.mean), t: round(pairT, 2), days: ps.n,
      h1: round1(statsOf(pair.slice(0, Math.floor(pair.length / 2))).mean),
      h2: round1(statsOf(pair.slice(Math.floor(pair.length / 2))).mean) },
    conc: { beforeDays: A.concDays, afterDays: B.concDays, drop: concDrop,
      beforeMax: A.concMax, afterMax: B.concMax },
    pass: pass,
    verdict: (function () {
      if (concDrop <= 0 && B.concMax <= A.concMax) {
        return "**按族收紧没有改变集中度** —— 族级 ≥" + CONC + " 只的天数 " + A.concDays +
          " → " + B.concDays + "，最坏 " + A.concMax + " → " + B.concMax +
          " ⇒ 这个开关在这个池子上**没有作用**，不该开（开了只是多一层复杂度）。";
      }
      const concTxt = "族级 ≥" + CONC + " 只的天数 " + A.concDays + " → **" + B.concDays +
        "**，最坏 " + A.concMax + " → **" + B.concMax + "**";
      const listTxt = "每日替换 " + A.avgChanged + " → " + B.avgChanged + " 只/日（名单重叠 " +
        (overlapDays ? Math.round(overlapSum / overlapDays * 1000) / 10 : "—") + "%）";
      const retTxt = "同日配对超额差 " + fmtPctAny({ exc: ps.mean }) + "/日（t=" +
        (pairT == null ? "—" : pairT.toFixed(2)) + "）· 两侧全样本超额 " + fmtPctAny({ exc: A.exc }) +
        " vs " + fmtPctAny({ exc: B.exc });
      if (sigWorse) {
        return "**有明确代价，不建议默认开**：" + concTxt + "（集中度确实降了），但 " + retTxt +
          " —— 配对差**显著为负**，即收紧集中度是拿收益换的。要不要换由你定（默认保持关）。";
      }
      return "**" + (pass ? "建议默认开" : "可开但不强制") + "**：" + concTxt + "；" + listTxt + "；" + retTxt +
        (worse ? " —— 配对差为负但**在噪声内**（|t|<2），属于「降集中度、代价不显著」。"
               : " —— 配对差不为负，即**降集中度没有付出可测的收益代价**。");
    })(),
    note: "口径：两侧取自**同一份面板**、同日同池，只是 selectTop 的 cap 键不同（精确环节 vs 产业链族）" +
      "⇒ 差异只来自这个开关。收益 = 每日 top" + topN + " 的池内超额 e" + H + "；t 按日算；" +
      "配对差 = 同一天 (族级 − 精确)。集中度阈值取 ≥" + CONC + "（上限是 " + CFG.FILTER.maxPerSeg + "）。"
  };
}

/* 旧口径面板瘦身：只保留"换个口径/换个期限，结论是否一样"真正要用的字段。
 * 整份面板会让 picks_data.js 成倍增长，而没有一处会用到其余字段。 */
function trimLegacy(B) {
  const H = B.panel.mainHorizon, defs = {};
  Object.keys(B.defs).forEach(k => {
    const d = B.defs[k], gs = {};
    ["new", "hold", "hold2", "hold3", "none"].forEach(g => {
      const x = d.groups[g]; if (!x) return;
      const m = x[H] || {};
      gs[g] = { n: m.n, mean: m.mean, exc: m.exc, resid: m.resid, win: m.win, winNet: m.winNet,
        netAt: m.netAt, netAtOpen: m.netAtOpen, verdict: m.verdict, prev20: x.prev20 };
    });
    defs[k] = { top: d.top, selected: d.selected, warmupExcluded: d.warmupExcluded, groups: gs, paired: d.paired };
  });
  return {
    panel: { mainHorizon: H, days: B.panel.days, horizons: B.panel.horizons, scorecard: B.panel.scorecard,
      profile: B.panel.profile, profileLabel: B.panel.profileLabel, indepWindows: B.panel.indepWindows,
      holdRule: B.panel.holdRule },
    defs: defs, baseline: B.baseline,
    exitRule: B.exitRule ? { rule: B.exitRule.rule, roundTripCostPct: B.exitRule.roundTripCostPct,
      profileLabel: B.exitRule.profileLabel } : null
  };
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

/* ---------- 看板数据包 ---------- */
function round(v, d) {
  if (v == null || !isFinite(v)) return null;
  const p = Math.pow(10, d == null ? 2 : d);
  return Math.round(v * p) / p;
}
/* ---------- 轨道元信息（前端表头照它写，不许前端自己拼一套口径）---------- */
function trackMetaOf(key) {
  const trk = CFG.TRACKS[key];
  const prof = profileOf({ profile: trk.profile });
  const h = prof.hold;
  return {
    key: key, label: trk.label, listField: trk.listField,
    profile: prof.key, profileLabel: prof.label,
    horizons: prof.horizons, mainH: prof.mainH,
    hold: { maxDays: h.maxDays, maExit: h.maExit, stopPct: h.stopPct, takePct: h.takePct },
    exitRule: h.maxDays + " 日内：硬止损 " + h.stopPct + "% / 止盈 +" + h.takePct +
      "% / 收盘跌破 MA" + h.maExit + " / 到期平仓",
    midFilter: trk.midFilter ? { grades: CFG.MID_FILTER.grades.slice(), amountMinYi: CFG.MID_FILTER.amountMinYi,
      aboveMa60: CFG.MID_FILTER.aboveMa60, maxChg5Pct: CFG.MID_FILTER.maxChg5Pct,
      sameRanking: CFG.MID_FILTER.sameRanking } : null
  };
}
/* verify() 的原始输出 → 界面用的舍入版（两榜共用，口径不会一处圆一处不圆） */
function verifyOut(ver) {
  const out = { sample: ver.sample, buckets: {}, flow: {} };
  Object.keys(ver.buckets).forEach(b => {
    out.buckets[b] = {};
    Object.keys(ver.buckets[b]).forEach(h => {
      const x = ver.buckets[b][h];
      out.buckets[b][h] = { n: x.n, mean: round(x.mean), median: round(x.median),
        win: round(x.win, 1), mae: round(x.mae), verdict: x.verdict };
    });
  });
  Object.keys(ver.flow).forEach(b => {
    out.flow[b] = {};
    Object.keys(ver.flow[b]).forEach(h => {
      const x = ver.flow[b][h];
      out.flow[b][h] = { n: x.n, mean: round(x.mean), win: round(x.win, 1), verdict: x.verdict };
    });
  });
  return out;
}
/* ---------- 单条轨道的完整读数 ----------
 * 连榜、前瞻验证、今日清单、组合、可测量天数**全部按轨道各算各的** ——
 * 两榜共用一份"连榜表"就等于没拆（那正是拆分前的问题）。 */
function trackPack(curDays, ctx, key, opts) {
  const o = opts || {};
  const meta = trackMetaOf(key);
  const field = meta.listField;
  const ld = listDays(curDays, { listField: field });
  const rows = streaks(curDays, { listField: field, track: key });
  const badge = {}; rows.forEach(r => { if (r.isCurrent) badge[r.code] = r.streak; });
  const ver = verifyOut(verify(curDays, ctx, { horizons: o.horizons, listField: field }));
  const lastDay = curDays.length ? curDays[curDays.length - 1] : null;
  const todayRaw = (lastDay && Array.isArray(lastDay[field])) ? lastDay : null;
  const picks = todayRaw ? todayRaw[field] : [];
  const bySeg = {};
  picks.forEach(p => { bySeg[p.seg || "-"] = (bySeg[p.seg || "-"] || 0) + 1; });
  const wsum = picks.reduce((a, p) => a + (typeof p.weight === "number" ? p.weight : 0), 0);
  return {
    key: key, label: meta.label, listField: field, meta: meta,
    badges: badge,
    /* 只发**当前在榜**的行：前端只渲染 isCurrent 的那些，全量连榜跑 `--streak` */
    streak: rows.filter(r => r.isCurrent).map(r => ({ code: r.code, name: r.name, seg: r.seg,
      streak: r.streak, spanDays: r.spanDays, gaps: r.gaps, flowDays: r.flowDays, bfDays: r.bfDays,
      lastDate: r.lastDate, isCurrent: r.isCurrent, missedDays: r.missedDays,
      lastScore: round(r.lastScore, 1), lastRank: r.lastRank })),
    streakTotal: rows.length,
    /* 可测量天数 vs 日志天数：老日志没有 picksMid → 「缺字段」既不算入选也不算缺席，
     * 单独报出来（不然"中线连榜只有 1 天"会被误读成"中线票天天换"）。 */
    statDays: ld.days.length, totalDays: ld.total, unmeasuredDays: ld.unmeasured,
    today: todayRaw ? { date: todayRaw.date, bf: !!todayRaw.bf, flowOk: !!todayRaw.flowOk,
      flowCoverage: todayRaw.flowCoverage, snapTs: todayRaw.snapTs, rule: todayRaw.rule || null,
      coverage: todayRaw.coverage || null, coverageMid: todayRaw.coverageMid || null,
      midRejected: todayRaw.midRejected || null,
      midRejectedN: todayRaw.midRejectedN == null ? null : todayRaw.midRejectedN,
      midCandidates: todayRaw.midCandidates == null ? null : todayRaw.midCandidates,
      shortCandidates: todayRaw.shortCandidates == null ? null : todayRaw.shortCandidates,
      picks: picks } : null,
    /* 最新日志日没记这份名单（老日志格式）→ 显性告知，不静默当成"今天没有入选" */
    todayMissing: !!lastDay && !Array.isArray(lastDay[field]),
    latestDate: lastDay ? lastDay.date : null,
    verify: ver,
    portfolio: {
      n: picks.length, bySeg: bySeg, maxPerSeg: CFG.FILTER.maxPerSeg,
      distinctSegs: Object.keys(bySeg).length, weightSum: round(wsum, 1),
      weightNote: "逆波动率（1/日收益σ，用 20 日日线）× 单票上限 20% 后归一化；**建议值，不是下单指令**，且未经收益验证"
    }
  };
}
function buildPack(log, ctx, opts) {
  const o = opts || {};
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
       *   实测每份 6–7s（空载）⇒ 不缓存要多花 1 分钟以上。缓存挂在 ctx 上、下面 finally 里清掉，
       *   因此**不会被长期保留**（面板一份常驻 234–273MB，进程级缓存不可行，实测见报告）。 */
      ctx._panelCache = {};
      /* raw + halves 都要：raw 用于与变体做**名单重叠率**（重叠高=微调，接近 0=换了规则），
       * halves 用于留出检验。两者算完就从包里删掉 —— 它们只是诊断的中间量。 */
      const A = panelReport(ctx, Object.assign({}, o, { raw: true, halves: true }));
      pack.split = A;
      if (!A.error) {
        /* 旧 v1 口径（含前视项）只作**对照** —— 它是"已否证"与"前视项伪造优势"两条结论的复现依据。
         * 只保留对照表与分歧检查真正要用的字段：整份面板会让数据包翻倍，没必要。 */
        const B = panelReport(ctx, Object.assign({}, o, { legacy: true }));
        if (!B.error) pack.split.legacy = trimLegacy(B);
        /* 另一个 profile 只留头条：用来对照"换个期限，结论是否一样"。
         * ★ 顺便复用同一份完整面板给中线作战板 —— 中线板需要的 exitDist/byRegime 会被
         *   trimLegacy 剥掉，所以必须留下未瘦身的 S 自己用（省掉一次 4 秒的面板重算）。 */
        const otherKey = CFG.profile === "short" ? "swing" : "short";
        const S = panelReport(ctx, Object.assign({}, o, { profile: otherKey, halves: true }));
        if (!S.error) pack.split.otherProfile = trimLegacy(S);
        /* ★ 「只做短线」作战板：把短线这个操作习惯需要的东西压成一屏（含排序变体的实测判据） */
        try { pack.shortPlan = shortPlan(ctx, o, A); }
        catch (e2) { pack.shortPlan = { error: "短线作战板失败：" + e2.message }; }
        /* ★ 中线作战板：结构相同、**证据等级完全不同**（6 个窗口 → 不可判） */
        try { pack.midPlan = midPlan(ctx, o, (otherKey === "swing" ? S : A)); }
        catch (e3) { pack.midPlan = { error: "中线作战板失败：" + e3.message }; }
        /* ★ 两板对照 + 「期限 × 状态」路由表 + 解释 */
        try { pack.boards = boardsPlan(ctx, o, pack.shortPlan, pack.midPlan); }
        catch (e4) { pack.boards = { error: "两板对照失败：" + e4.message }; }
        /* ★ 滚动前进评估（预注册协议）：与 shortPlan 共用同一份 auto 面板（panelDays memo 命中），
         *   所以这一步几乎不增加耗时。只评估，不改默认值。 */
        try {
          const all = walkforwardAll(ctx, o);
          /* 包内保留两份：主候选（= auto，L23 的判级依赖它，形状不变）
           * + 全部候选（界面要把两条候选并排，否则"哪些规则正在被复核"看不见）。 */
          pack.walkforward = all[0];
          pack.walkforwardAll = all.map(x => ({ date: x.date, variant: x.variant, frozenAt: x.frozenAt,
            mainH: x.mainH, train: x.train, fresh: x.fresh, passed: x.passed, reason: x.reason,
            note: x.note, candidateNote: x.candidateNote, protocol: x.protocol }));
        }
        catch (e5) { pack.walkforward = { error: "滚动前进评估失败：" + e5.message }; }
        /* ★ 左侧「预挂单」清单进包（第三十六轮）：右侧记分卡结构上买不到低位（②③ 奖励"转折已发生"），
         *   所以左侧另给一份**观察池 + 预告 + 预挂限价**。算法住在 leftside_core.js
         *   （与 CLI、收盘链同一份实现，不在这里重写规则）。
         *   ⚠ 它**不参与排序**，也不改任何默认值：这一块的全部价值是"入场价"（实测转折日开盘
         *   仅高于前收盘 0.37%），实测无已验证超额（净 +0.07%/3日、t≈1.9、三段反号）。
         *   失败不影响主包 —— 与 promotion/charCheck 同一套兜底写法。 */
        try {
          const LS = require("./leftside_core.js");
          pack.leftside = LS.trim(LS.compute(ctx), 20);
          /* 左侧历史复盘（前瞻收益验证）进包：三策略对照页要用（与短线/中线 verify 并排）。
           * 传 panelDays 避免 leftside_core 反向 require picks_core（此时仍在加载 → 拿到空导出）。 */
          pack.leftside.verify = LS.verify(ctx, { horizons: [3, 5, 10] }, panelDays);
        } catch (e6) { pack.leftside = { error: "左侧清单生成失败：" + e6.message }; }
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
  finally { if (ctx) ctx._panelCache = null; }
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

  /* 候选因子筛选（"还能不能优化"的直接答案）：单因子四关 + **组合层**。
   * 组合层必须单独跑一次面板（只要 1/3/5 日）—— 它是唯一能回答"选出来的票能不能赚"的一步。 */
  try {
    if (pack.ic && !pack.ic.error) {
      /* ★ 顺序很重要：**先筛选（要用全部期限与全部候选）**，再瘦身。反了会筛出残缺结果。 */
      const sc = screenIC(pack.ic, {});
      const candN = Object.keys(pack.ic.candidates || {}).length;
      const pf = screenPortfolio(ctx, { horizons: [1, 3, 5] });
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
  } catch (e) { pack.costPlan = { error: "成本侧计算失败：" + e.message }; }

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

  /* 输入可用性台账：回答"哪些输入现在可回放、哪些根本不可回放"。
   * 这是**证据前提**不是信号 —— 前端只显示，选股与预警都不消费它。
   * 少了它，读者会默认"面板里没出现的因子就是没用的"，而真相是"它们还没被存档，无从验证"。 */
  try {
    const SA = require("./sentiment_archive.js");
    pack.inputLedger = SA.inputLedger(o.dir || DIR);
  } catch (e) { pack.inputLedger = { error: "sentiment_archive.js 未找到：" + e.message }; }

  /* 方法论：证据台账 + 等级。**必须放在 split / regime 之后** —— 等级由它们的实测数字推出，
   * 手写等级会随时间变成假话（这正是本会话两次翻案的根因）。 */
  pack.ledger = buildLedger(pack);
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
  const tg = pack.meta.topGrade;
  pack.meta.limitations.push("本页所有可评级结论当前最高只到 " + tg.grade + " 级（" +
    (MC.levelLabel[tg.grade] || "—") + "）；要到「有超额」需过 G3：独立交易日 ≥ " + MC.gates.indepDays +
    " 且日级配对占优 → 不构成买卖依据");
  return pack;
}
function buildText(pack) {
  const ov = pack.trackOverlap || {};
  return "/* picks_data.js — 每日选股 + 连榜 · **短线 / 中线两榜**（由 picks_core.js --export 于 " + pack.meta.gen + " 生成）\n" +
    " * 规则：" + pack.meta.rule + " | 每日 top" + pack.meta.top + " | 日志 " + pack.meta.logDays + " 日 | 日线截至 " + pack.meta.barsLast + "\n" +
    " * 两榜：" + (pack.meta.tracks || []).map(t => t.label + "（" + t.profileLabel + " · 退出 " + t.exitRule + "）").join(" / ") +
    " | 今日重叠 " + (ov.pct == null ? "—" : ov.pct + "%") + "\n" +
    " * 局限：① 股性/质量为当前快照（前视偏差）② 池子含幸存者偏差 ③ 未计交易成本 ④ 连榜不是收益预测\n" +
    " *       ⑤ 两榜**排序相同**（中线窗口不足），差别只在准入与评估口径 ⑥ 中线准入四条是工程约束，不是收益主张\n" +
    " * 字段：tracks.short / tracks.mid —— 每榜各自带 today 今日入选 / streak 连榜表（**只含当前在榜**，全量见 --streak）\n" +
    " *       / badges 代码→连榜天数 / verify 连榜档位×前瞻收益 / verifyLevel 证据等级 / portfolio 组合\n" +
    " *       顶层只保留 badges（=短线徽章索引）与 verifyLevel（=短线等级）：两榜内容**不在顶层复制**，避免两个真相源\n" +
    " *       charCheck 股性专项（可回放版 vs 存档 s30 的一致性 / 四关 / 对③量比正交化后的增量 / 今日隐性暴露）\n" +
    " *       split 两假设拆分（新进 vs 持续，全池面板口径：mean/exc/resid 三种统计）\n" +
    " *       ledger 证据台账（每条结论的证据等级由实测数字算出）/ regime 大盘量能\n" +
    " * 不要放进 sw.js 壳缓存：它每天变，走 network-first 的 DATA_FILES 名单 */\n" +
    "const PICKS = " + JSON.stringify(pack) + ";\n" +
    "if (typeof window !== \"undefined\") window.PICKS = PICKS;\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = { PICKS: PICKS };\n";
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
  const now = new Date();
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
    const already = (log.days || []).some(d => d.date === r.date);
    if (already && !o.force) return { saved: false, reason: "当天已写入（" + r.date + "）" };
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

module.exports = { CFG, runToday, pickDay, pickBothTracks, scoreAt, backfill, buildCtx, segFor, chainStrengthAt,
  loadBars, loadCyq, freshRequire, freshCacheStats, freshCacheClear, selectTop, stickyPlan, promotionCheck, capPlan, chainFamilyOf,
  loadLog, saveLog, mergeDays, logPath, streaks, listDays, verify, buildPack, buildText, exportData, refresh,
  loadStocks, loadGrades, flowInSet, LOG_NAME, OUT_NAME, trackOf, listFieldOf, trackMetaOf, trackPack, midAdmission,
  maAt, chgNAt,
  panelReport, panelDays, fitOLS, SPLIT_H, SPLIT_DEFS, marketRegime,
  MC, evidenceGrade, buildLedger, LEDGER_DEF, defsConsistent, topGradeOf,
  gatesOf, gateReasonText, breadthAt, breadthVerdict, exitOutcome, suggestWeights, hasOHLC, lockedAt, entryOpenAt,
  volumeStates, lerpScore, profileOf, factorIC, rankIC, IC_FACTORS, loadIndex, indexPrimaryFor,
  shortPlan, autoRoute, varKey, midPlan, boardsPlan, screenIC, SCREEN, extraFactors, EXTRA_FACTORS, compositeIC, screenPortfolio, costPlan, charAt, charCheck,
  walkforward, walkforwardAll, loadWalkforward, saveWalkforward, wfPath, WF_NAME, wfSeries, wfStats,
  memoStats, memoClear, memoConfig };

/* ---------- CLI ---------- */
if (require.main === module) {
  const args = process.argv.slice(2);
  const HAS = n => args.indexOf(n) >= 0;
  const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
  const fmtPct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
  /* 排序变体：--variant s1 / --s1 简写。缺省 = CFG.variant（v2） */
  const VAR = (function () {
    const i = args.indexOf("--variant");
    if (i >= 0 && args[i + 1]) return args[i + 1];
    return HAS("--s1") ? "s1" : undefined;
  })();
  const top = gi("--top", CFG.top);
  /* 变体开关：--fade 用短线反转变体；--no-cont 关掉分档连续化（默认开） */
  const VOPT = { top: top, fade: HAS("--fade"), cont: HAS("--no-cont") ? false : undefined, variant: VAR };
  const t0 = Date.now();
  try {
    const ctx = buildCtx(DIR, {});
    if (ctx.error) { console.error("[picks] " + ctx.error); process.exit(1); }

    if (HAS("--backfill")) {
      const n = gi("--backfill", 30);
      const days = backfill(ctx, n, { top: top, variant: VAR });
      const log = loadLog(DIR);
      log.days = mergeDays(log.days, days, ctx);
      const s = saveLog(DIR, log, ctx);
      const last = days.length ? days[days.length - 1] : null;
      console.log("[picks] 回放 " + days.length + " 日 → 日志现 " + s.days + " 日（回放日标记 bf:true）");
      if (last) console.log("[picks] 最后一日两榜：短线 " + (last.picks || []).length + " 只 / 中线 " +
        (last.picksMid || []).length + " 只（中线准入剔除 " + (last.midRejectedN == null ? "—" : last.midRejectedN) + " 只）");
      if (HAS("--export")) {
        const e = exportData(DIR, Object.assign({ ctx: ctx }, VOPT));
        if (e.saved) console.log("[picks] → " + e.path + "（" + Math.round(e.bytes / 1024) + " KB）");
        else console.log("[picks] 导出失败：" + e.error);
      }
      process.exit(0);
    }

    if (HAS("--streak")) {
      const log = loadLog(DIR);
      /* 两条轨道各打印一份 —— 拆榜的意义就在这里：两榜的连榜与档位结论是**两个**读数 */
      const printStreak = (rowKey) => {
        const trk = CFG.TRACKS[rowKey], metaT = trackMetaOf(rowKey);
        /* ★ 必须按**当前规则**过滤：日志里还留着改版前的记录（如那一天的 v1 实盘日），
         * 不按规则过滤就会把两套规则的入选记录当成一套来数连榜 —— 这正是 streaks() 的
         * opts.rule 存在的理由，而此前 CLI 一直没传（数据包那边由 curDays 兜住了）。 */
        const ld = listDays(log.days, { listField: trk.listField, rule: CFG.rule });
        const rows = streaks(log.days, { listField: trk.listField, track: rowKey, rule: CFG.rule });
        const cur = rows.filter(x => x.isCurrent);
        console.log("\n===== " + trk.label + "连榜（" + metaT.profileLabel + " · 退出 " + metaT.exitRule + "）=====");
        console.log("可测量日志 " + ld.days.length + " / " + ld.total + " 日" +
          (ld.unmeasured ? "（" + ld.unmeasured + " 日没有这份名单 → 既不算入选也不算缺席）" : "") +
          "；当前在榜 " + cur.length + " 只；连榜≥3 天 " + cur.filter(x => x.streak >= 3).length + " 只");
        cur.slice(0, 15).forEach(r => console.log("  " + String(r.streak).padStart(2) + " 天  " +
          (r.name || r.code).padEnd(8) + r.code + "  跨度 " + r.spanDays + " 天 / 缺口 " + r.gaps +
          " / 资金确认 " + r.flowDays + " 天  最近 " + r.lastDate + "  分 " + r.lastScore));
        const v = verify(log.days, ctx, { listField: trk.listField, rule: CFG.rule });
        console.log("\n  连榜档位 × 前瞻收益（问：连榜越长是否越值得建仓）");
        console.log("  " + "档位".padEnd(8) + v.horizons.map(h => (h + "日 均值/胜率/n").padEnd(22)).join("") + "结论");
        Object.keys(v.buckets).forEach(b => {
          let line = "  " + (b + "天").padEnd(8);
          v.horizons.forEach(h => { const x = v.buckets[b][h];
            line += ((x.mean == null ? "—" : x.mean.toFixed(2) + "%") + " / " + (x.win == null ? "—" : x.win.toFixed(0) + "%") + " / " + x.n).padEnd(22); });
          const f = v.buckets[b][v.horizons[0]];
          console.log(line + (f ? f.verdict : ""));
        });
        console.log("  样本：成熟 " + v.sample.matured + " 笔 / 未成熟 " + v.sample.pending +
          " 笔 · 独立交易日 " + v.sample.maturedDays + "（样本量 ≠ 证据量）");
      };
      console.log("\n===== 选股连榜：**短线 / 中线两榜**（日志 " + log.days.length + " 日）=====");
      CFG.TRACK_ORDER.forEach(printStreak);
      const lastDay = log.days.length ? log.days[log.days.length - 1] : null;
      if (lastDay && Array.isArray(lastDay.picksMid)) {
        const s = {}; (lastDay.picks || []).forEach(p => { s[p.code] = 1; });
        const both = lastDay.picksMid.filter(p => s[p.code]).length;
        console.log("\n今日两榜重叠 " + both + "/" + lastDay.picksMid.length + " = " +
          (lastDay.picksMid.length ? Math.round(both / lastDay.picksMid.length * 100) : "—") + "%" +
          "（排序相同 → 这个数就是中线准入把它们分开了多少）");
      }
      console.log("\n局限：① 股性/质量为当前快照（前视偏差）② 池子含幸存者偏差 ③ 未计交易成本 ④ 连榜不是收益预测" +
        " ⑤ 两榜**排序相同**，差别只在准入与评估口径 ⑥ 中线准入四条是工程约束，不是收益主张");
      process.exit(0);
    }

    if (HAS("--reexport")) {
      /* 只按现有日志重算数据包，**不重跑当日选股、不写日志**。
       * 用途：改了规则/面板/渲染后刷新 picks_data.js —— 若走 --export 会用"当前快照"
       * 重算今天并覆盖日志里的实盘记录，盘后快照资金流不全时会静默降低数据质量。 */
      const log = loadLog(DIR);
      const e = exportData(DIR, Object.assign({ ctx: ctx }, VOPT));
      if (e.saved) console.log("[picks] 只重算数据包（日志未改动：仍 " + log.days.length + " 日）→ " + e.path + "（" + Math.round(e.bytes / 1024) + " KB）");
      else console.error("[picks] 导出失败：" + e.error);
      process.exit(e.saved ? 0 : 1);
    }

    if (HAS("--split")) {
      const sp = panelReport(ctx, VOPT);
      if (sp.error) { console.error("[picks] " + sp.error); process.exit(1); }
      const hs = sp.panel.horizons, H = sp.panel.mainHorizon;
      const LBL = { new: "新进(1天)", hold: "持续(≥2天)", hold2: "连榜 2 天", hold3: "连榜 ≥3天", none: "未入选(对照)" };
      console.log("\n===== 两假设拆分：全池面板（" + sp.panel.days + " 个交易日 × " + sp.panel.universe + " 只 × 定义 " +
        sp.panel.definitions.join("/") + "）=====");
      console.log("数据：日线 " + sp.panel.barsN + " 根，来源 " + (sp.panel.barsSource || "—") +
        (sp.panel.barsLong ? "（长历史）" : "⚠ 短历史回退") +
        " | 位置窗口 " + CFG.POS_WIN + " 日（不足的日子剔除 " + (sp.panel.skippedShortWin || 0) + " 天）" +
        " | **独立窗口 " + sp.panel.indepWindows + " 个**（= 天数 ÷ " + H + "，不是相邻交易日数）");
      console.log("口径：mean 绝对收益 | exc 池内超额（减当日全截面均值） | vsIndex 相对**大盘指数**超额 | " +
        "netAt 固定期限净收益（扣往返成本） | resid 残差（score 对 prev20 **正交化**后再回归）");
      console.log("结论列取自 exc / vsIndex —— 大盘涨的时候谁都是正的，绝对收益说明不了选股能力\n");
      Object.keys(sp.defs).forEach(k => {
        const d = sp.defs[k];
        console.log("── " + k + "（每日入选 " + d.top + " 只，共 " + d.selected + " 个入选股票日，首日 " + d.warmupExcluded + " 个不计入分组）");
        console.log("   " + "分组".padEnd(14) + "n".padStart(7) + hs.map(h => (h + "日均值").padStart(10)).join("") +
          (H + "日超额").padStart(11) + (H + "日vs大盘").padStart(12) + (H + "日净收益").padStart(12) + (H + "日残差").padStart(11) +
          "前20日涨幅".padStart(11) + "  结论");
        ["new", "hold", "hold2", "hold3", "none"].forEach(g => {
          const x = d.groups[g], m = x[H];
          console.log("   " + LBL[g].padEnd(14) + String(m.n).padStart(7) +
            hs.map(h => (x[h].mean == null ? "—" : (x[h].mean > 0 ? "+" : "") + x[h].mean.toFixed(2) + "%").padStart(10)).join("") +
            (m.exc == null ? "—" : (m.exc > 0 ? "+" : "") + m.exc.toFixed(2) + "%").padStart(11) +
            (m.vsIndex == null ? "—" : (m.vsIndex > 0 ? "+" : "") + m.vsIndex.toFixed(2) + "%").padStart(12) +
            (m.netAt == null ? "—" : (m.netAt > 0 ? "+" : "") + m.netAt.toFixed(2) + "%").padStart(12) +
            (m.resid == null ? "—" : (m.resid > 0 ? "+" : "") + m.resid.toFixed(2) + "%").padStart(11) +
            (x.prev20 == null ? "—" : (x.prev20 > 0 ? "+" : "") + x.prev20.toFixed(1) + "%").padStart(11) +
            "  " + (m.verdict || "—"));
        });
        console.log("");
      });
      console.log("日级配对（重叠窗口下的诚实口径）：");
      Object.keys(sp.defs).forEach(k => { const p = sp.defs[k].paired;
        console.log("  " + k.padEnd(7) + "可比 " + String(p.days).padStart(3) + "/" + sp.panel.days + " 天   持续占优 " +
          String(p.holdBetter).padStart(3) + " 天 / 新进占优 " + String(p.newBetter).padStart(3) + " 天   平均差 " +
          (p.meanDiff == null ? "—" : (p.meanDiff > 0 ? "+" : "") + p.meanDiff.toFixed(2) + "%") +
          (p.newBetter > p.holdBetter ? "   → 新进占优" : (p.holdBetter > p.newBetter ? "   → 持续占优" : "   → 平手"))); });
      console.log("  三档是否一致：" + (defsConsistent(sp) ? "一致" : "**不一致**（同一结论在 top10/30/100 下方向不同 → 不能当稳健结论）"));
      console.log("  score 与 prev20 的相关系数（近 1 说明 ②项与 prev20 本是同一个量、旧版残差是共线的）：" +
        hs.map(h => h + "日 " + (sp.panel.corrScorePrev20[h] == null ? "—" : sp.panel.corrScorePrev20[h])).join(" · "));
      console.log("  环节规模：共 " + (sp.panel.segSize ? sp.panel.segSize.segs : "—") + " 个环节，" +
        (sp.panel.segSize ? ("单成员 " + sp.panel.segSize.single + " 个 / ≤2 成员 " + sp.panel.segSize.le2 +
          " 个 / 中位 " + sp.panel.segSize.p50 + " / 最大 " + sp.panel.segSize.max) : "—") +
        "（单成员环节的 ④ 项已置 null，不再与 ② 重复计分）");
      console.log("全池基准（所有可打分股票日）：");
      hs.forEach(h => { const b = sp.baseline[h];
        console.log("  " + h + "日  n=" + b.n + "  均值 " + (b.mean == null ? "—" : b.mean.toFixed(2) + "%") +
          "  中位 " + (b.median == null ? "—" : b.median.toFixed(2) + "%") + "  胜率 " + (b.win == null ? "—" : b.win.toFixed(0) + "%")); });
      /* ── 两层基准：上面那行是「池内等权」，下面这行才是「大盘」。
       *    只有池内相对 = 拿 beta 当 alpha（全池一起跑输时池内超额可以很漂亮）。 */
      const IX = sp.panel.index;
      if (IX && IX.ok) {
        const names = (IX.bench && IX.bench[IX.primary]) ? IX.bench[IX.primary].name : IX.primary;
        console.log("大盘基准（主基准 " + names + " " + IX.primary + "，由池流通市值中位数 " +
          (IX.pick && IX.pick.medianCapYi != null ? IX.pick.medianCapYi + " 亿" : "—") + " 实测选定）：");
        hs.forEach(h => {
          const b = (IX.bench[IX.primary] || { mk: {} }).mk[h] || {};
          console.log("  " + h + "日  指数均值 " + (b.mean == null ? "—" : b.mean.toFixed(2) + "%") +
            "  池等权 − 指数（theme）= " + (IX.theme[h] == null ? "—" : (IX.theme[h] > 0 ? "+" : "") + IX.theme[h].toFixed(2) + "%") +
            "  → vsIndex = exc + theme");
        });
        console.log("  其它基准（同期均值，" + hs.map(h => h + "日").join("/") + "）：" +
          Object.keys(IX.bench).map(c => {
            const m = IX.bench[c].mk, last = m[hs[hs.length - 1]];
            return IX.bench[c].name + " " + (last && last.mean != null ? last.mean.toFixed(2) + "%" : "—");
          }).join(" · "));
      } else {
        console.log("大盘基准：**不可用** —— " + ((IX && (IX.reason || (IX.pick && "指数缺失"))) || "index_bars.js 未生成") +
          "（跑 node index_fetch.js 生成；在此之前只有「池内相对」超额）");
      }
      console.log("量能状态：面板区间 [" + (sp.regime && sp.regime.panelRange ? sp.regime.panelRange.join(",") : "—") +
        "] 跨越 " + (sp.regime ? sp.regime.panelStates : "—") + " 种状态 " +
        JSON.stringify(sp.regime ? sp.regime.panelStatesDetail : {}) +
        " → 量能条件化回测" + (sp.regime && sp.regime.canBacktest ? "**已可做**" : "仍不可做"));
      console.log("\n读法：" + sp.notes[1]);
      console.log("        " + sp.notes[2]);
      console.log("\n局限：");
      sp.limitations.forEach(x => console.log("  ⓘ " + x));
      process.exit(0);
    }

    /* ── 排序变体对照：只做短线时，唯一值得试的是"把实测符号错的因子改过来" ──────────
     * 判据全部按本项目既定纪律：全样本 + **前后半段留出** + 名单重叠率 + 独立窗口数。
     * 少任何一个都不许转正（前几轮就是这么否掉连榜与 fade 的）。 */
    if (HAS("--char")) {
      /* 股性专项：把"股性该不该进排序"打印成一张可判的表（与界面同一份 charCheck） */
      const ic = factorIC(ctx, Object.assign({}, VOPT, { horizons: [1, 3, 5, 10, 20] }));
      if (ic.error) { console.error("[picks] " + ic.error); process.exit(1); }
      const sc = screenIC(ic, {});
      const cc = charCheck(ctx, { mainH: 3 }, ic, sc,
        { picks: pickDay(ctx, ctx.n - 1, { live: true, top: top, variant: VAR }).map(p => p.code) });
      if (cc.error) { console.error("[picks] " + cc.error); process.exit(1); }
      console.log("\n===== 股性该不该进排序（可回放版）=====");
      console.log("公式：" + cc.formula + "　窗口 " + cc.window + " 日　含换手项：" + cc.turnoverIncluded);
      console.log("与存档 s30 的一致性：秩相关 " + cc.agree.rankCorr + "（n=" + cc.agree.n + "）");
      console.log("现行权重：" + cc.weightNow + " 分 —— " + cc.weightNowWhy);
      console.log("方向假设：+1（" + cc.signWhy + "）\n");
      console.log("期限".padEnd(6) + "IC".padStart(9) + "t".padStart(8) + "两半段".padStart(8) +
        "方向".padStart(8) + "有效价差".padStart(10) + "与③量比".padStart(10) + "正交化IC".padStart(11) + "  判读");
      Object.keys(cc.byH).forEach(h => {
        const x = cc.byH[h];
        console.log((h + "日").padEnd(6) + String(x.ic).padStart(9) + String(x.t).padStart(8) +
          (x.sameSign ? "同号" : "反号").padStart(8) +
          (x.aligned ? "一致" : "相反").padStart(8) + (x.edge + "%").padStart(10) +
          String(x.corrWith).padStart(10) + String(x.icResid).padStart(11) + "  " + x.verdict);
      });
      console.log("\n今日短线榜的股性分布：榜内中位 " + cc.list.listMedian + " vs 全池中位 " + cc.list.poolMedian +
        "（<15 的 " + cc.list.below15 + " 只 / ≥25 的 " + cc.list.above25 + " 只，n=" + cc.list.n + "）");
      console.log("   → " + cc.list.note);
      console.log("\n结论（四关全过才算可用）：");
      console.log("  " + cc.verdict.text.replace(/<\/?b>/g, ""));
      console.log("\n复现：node picks_core.js --char");
      process.exit(0);
    }

    if (HAS("--mid")) {
      const mp = midPlan(ctx, VOPT);
      if (mp.error) { console.error("[picks] " + mp.error); process.exit(1); }
      console.log("\n===== 中线作战板（profile " + mp.profileLabel + "）=====");
      console.log("面板 " + mp.days + " 天 × " + mp.universe + " 只 · 主口径 " + mp.mainH +
        " 日 · 往返成本 " + mp.cost + "%");
      console.log("退出规则：" + mp.hold.maxDays + " 日内先触发的先离场 —— 止损 " + mp.hold.stopPct +
        "% / 止盈 +" + mp.hold.takePct + "% / 收盘跌破 MA" + mp.hold.maExit);
      console.log("\n【★ 证据门槛】非重叠窗口 " + mp.gate.indepWindows + " 个（G3 要求 ≥ " + mp.gate.need + "）→ " +
        (mp.gate.ok ? "可判" : "**不可判**"));
      console.log("  " + mp.gate.why);
      console.log("\n【持仓时间】");
      console.log("  ① 评估前瞻期限：" + mp.exit.horizons.join("/") + " 日（主口径 " + mp.exit.mainH + " 日）");
      console.log("  ② 退出规则上限：" + mp.exit.maxDays + " 个交易日（**从次日起判定，T+1**）");
      console.log("  ③ **实测**持有：均值 " + mp.exit.mean + " 天，中位 " + mp.exit.median + " 天（n=" + mp.exit.n +
        "；未入选对照 " + mp.exit.controlMean + " 天）");
      console.log("     分布：" + Object.keys(mp.exit.dist || {}).map(k => k + "天 " + mp.exit.dist[k] + "%").join(" · "));
      console.log("     离场原因（" + mp.exit.reasonGroup + "，n=" + mp.exit.reasonN + "）：" +
        Object.keys(mp.exit.reasons || {}).map(k => k + " " + mp.exit.reasons[k] +
          " 次（" + Math.round(mp.exit.reasons[k] / Math.max(1, mp.exit.reasonN) * 100) + "%）").join(" · "));
      console.log("     → 成本/天 = " + mp.cost + "% ÷ " + mp.exit.mean + " 天 = **" + mp.exit.costPerDay +
        "%/天**；净/天 " + fmtPct(mp.exit.netPerDay));
      console.log("\n【分组读数】**只作观察，不作结论**（窗口不足）：");
      [["新进", mp.groups["new"]], ["持续", mp.groups["hold"]], ["未入选对照", mp.groups.control]].forEach(x => {
        console.log("  " + x[0].padEnd(10) + "n=" + String(x[1].n).padStart(6) + " 均值 " + fmtPct(x[1].mean) +
          " 超额 " + fmtPct(x[1].exc) + " 净 " + fmtPct(x[1].net) +
          (x[1].winNet == null ? "" : " 净胜率 " + x[1].winNet + "%"));
      });
      console.log("\n【按量能状态】每一格都 ≤4 个独立窗口 → 只能当**假设**：");
      Object.keys(mp.states || {}).forEach(st => {
        const m = mp.states[st];
        console.log("  " + st.padEnd(6) + String(m.days).padStart(4) + " 天 /" + String(m.windows).padStart(3) +
          " 窗口   超额 " + fmtPct(m.exc) + "  净 " + fmtPct(m.net) + "  n=" + m.n);
      });
      console.log("\n【中线真正缺的东西：输入】");
      console.log("  " + ((mp.inputs || {}).note || "—"));
      if (mp.inputs) {
        console.log("  情绪/资金面存档：" + mp.inputs.archiveDays + " 天 / 需 " + mp.inputs.gateDays + " 天 → " +
          (mp.inputs.canReplay ? "可回放" : "**不可回放**"));
        console.log("  尚不可回放的输入：" + (mp.inputs.missing || []).join(" · "));
      }
      console.log("\n【最高证据等级】" + (mp.topGrade || {}).grade + " —— " + (mp.topGrade || {}).why);
      console.log("\n启用方式：node picks_core.js --split --profile mid（或 --profile swing）");
      process.exit(0);
    }

    if (HAS("--boards")) {
      const bp = boardsPlan(ctx, VOPT);
      if (bp.error) { console.error("[picks] " + bp.error); process.exit(1); }
      console.log("\n===== 短线 / 中线 两套作战板对照 =====");
      console.log("  " + "板子".padEnd(12) + "口径".padEnd(26) + "持有均值".padStart(9) + "中位".padStart(6) +
        "上限".padStart(6) + "成本/天".padStart(9) + "窗口".padStart(12) + "  判据");
      bp.rows.forEach(r => console.log("  " + r.name.padEnd(12) + String(r.profile).padEnd(26) +
        String(r.holding).padStart(9) + String(r.holdingMedian).padStart(6) + String(r.maxDays).padStart(6) +
        String(r.costPerDay + "%").padStart(9) + String(r.windows + "/" + r.need).padStart(12) +
        "  " + r.verdict));
      console.log("\n  " + "板子".padEnd(12) + "主导离场机制".padStart(16) + "  排序口径");
      bp.rows.forEach(r => console.log("  " + r.name.padEnd(12) + String(r.mainExit).padStart(16) + "  " + r.ranking));
      console.log("\n【期限 × 状态 路由表】（路由的两个维度，只按一个会漏掉一半）");
      console.log("  " + "状态".padEnd(8) + "短线天数/窗口".padStart(14) + "短线路由".padStart(10) +
        "短线超额".padStart(10) + "短线净".padStart(9) + "中线超额".padStart(10) + "中线净".padStart(9) +
        "中线窗口".padStart(9) + "  该用");
      bp.route.forEach(r => console.log("  " + r.state.padEnd(8) +
        String(r.shortDays + "/" + r.shortWin).padStart(14) + String(r.shortRule).padStart(10) +
        fmtPct(r.shortPickExc).padStart(10) + fmtPct(r.shortNet).padStart(9) +
        fmtPct(r.midExc).padStart(10) + fmtPct(r.midNet).padStart(9) +
        String(r.midWin).padStart(9) + "  " + r.pick));
      console.log("  " + bp.routeNote);
      console.log("\n【为什么是两套板子而不是两套参数】");
      (bp.explanation || []).forEach((x, i) => console.log("  " + (i + 1) + ") " + x));
      process.exit(0);
    }

    if (HAS("--short")) {
      /* 「只做短线」命令行作战板 —— 与界面上那一块同源（都来自 shortPlan） */
      const sp = shortPlan(ctx, VOPT);
      if (sp.error) { console.error("[picks] " + sp.error); process.exit(1); }
      console.log("\n===== 只做短线：作战板（profile " + sp.profileLabel + "）=====");
      console.log("面板 " + sp.days + " 天 × " + sp.universe + " 只 · 主口径 " + sp.mainH +
        " 日 · 非重叠窗口 " + sp.indepWindows + " 个 · 往返成本 " + sp.roundTripCostPct + "%");
      console.log("退出规则：" + sp.hold.maxDays + " 日内先触发的先离场 —— 止损 " + sp.hold.stopPct +
        "% / 止盈 +" + sp.hold.takePct + "% / 收盘跌破 MA" + sp.hold.maExit);
      console.log("\n【持仓时间】三个不同的量，别混成一个数：");
      console.log("  ① 评估前瞻期限：" + sp.exit.horizons.join("/") + " 日（主口径 " + sp.exit.mainH + " 日）—— 用来量收益的");
      console.log("  ② 退出规则上限：" + sp.exit.maxDays + " 个交易日（" + sp.exit.stopPct + "% / +" +
        sp.exit.takePct + "% / 破 MA" + sp.exit.maExit + " / 到期），**从次日起判定（T+1）**");
      console.log("  ③ **实测**持有：均值 " + sp.exit.mean + " 天，中位 " + sp.exit.median + " 天（n=" + sp.exit.n +
        "；未入选对照 " + sp.exit.controlMean + " 天）");
      console.log("     分布：" + Object.keys(sp.exit.dist || {}).map(k => k + "天 " + sp.exit.dist[k] + "%").join(" · "));
      console.log("     离场原因（" + sp.exit.reasonGroup + "，n=" + sp.exit.reasonN + "）：" +
        Object.keys(sp.exit.reasons || {}).map(k => k + " " + sp.exit.reasons[k] +
          " 次（" + Math.round(sp.exit.reasons[k] / Math.max(1, sp.exit.reasonN) * 100) + "%）").join(" · "));
      console.log("     → 成本/天 = " + sp.roundTripCostPct + "% ÷ " + sp.exit.mean + " 天 = **" + sp.exit.costPerDay +
        "%/天**（打平至少要有这么多毛超额/天）；净/天 " + fmtPct(sp.exit.netPerDay));
      console.log("\n【成本纪律】" + sp.costLaw.note);
      sp.costLaw.perHold.forEach(x => console.log("  持有 " + x.days + " 天 → 成本/天 " + fmtPct(x.costPerDay) +
        "  ← 打平至少要有这么多毛超额/天"));
      console.log("\n【排序变体实测】（top10 · new 组 · " + sp.mainH + " 日超额；净＝扣 " + sp.roundTripCostPct + "% 成本）");
      console.log("  " + "口径".padEnd(28) + "全样本n".padStart(9) + "全样本超额".padStart(12) +
        "全样本净".padStart(11) + "前半超额".padStart(11) + "后半·留出".padStart(11) +
        "后半净".padStart(10) + "与v2重叠".padStart(11) + "  判据");
      sp.rows.forEach(r => console.log("  " + r.label.padEnd(28) + String(r.full.n).padStart(9) +
        fmtPct(r.full.exc).padStart(12) + fmtPct(r.full.net).padStart(11) +
        fmtPct(r.half1.exc).padStart(11) + fmtPct(r.half2.exc).padStart(11) +
        fmtPct(r.half2.net).padStart(10) +
        String(r.overlap == null ? "基准" : r.overlap + "%").padStart(11) +
        "  " + (r.passed ? "**过**" : "未过")));
      console.log("\n【按量能状态】（top10 · new 组超额 / 净）：");
      const sts = Object.keys(sp.states.v2 || {});
      sts.forEach(st => {
        const line = ["v2", "s1", "auto"].map(k => {
          const m = (sp.states[k] || {})[st];
          return (m ? (fmtPct(m.exc) + " / " + fmtPct(m.net)) : "—").padStart(20);
        }).join("");
        const days = ((sp.states.v2 || {})[st] || {}).days || 0;
        console.log("  " + st.padEnd(6) + String(days).padStart(4) + " 天 /" +
          String(Math.floor(days / sp.mainH)).padStart(3) + " 窗口" + line);
      });
      console.log("  " + "状态".padEnd(6) + " ".repeat(11) + ["v2", "s1", "auto"].map(k => k.padStart(20)).join(""));
      console.log("\n【今日状态】" + (sp.stateNow || "未知") + " → 建议规则 **" + sp.advice.rule + "**");
      console.log("  " + sp.advice.why);
      console.log("\n【判据结论】" + (sp.verdict.pass ? "**可转正**" : "**不转正**"));
      console.log("  " + sp.verdict.text);
      if (sp.verdict.s1text) console.log("  " + sp.verdict.s1text);
      console.log("\n启用方式：node picks_core.js --export --variant auto   （或 --s1 用不带路由的 s1）");
      process.exit(0);
    }

    /* ── 候选因子筛选：「还能不能优化」这个问题必须用**筛过一遍**来回答 ──────────────
     * 三步：① 单因子四关筛选 ② 等权合成的 IC ③ **合成的组合层**（IC 正不代表选出的票能赚）。 */
    /* ── 成本侧作战计划：换手率 + 「最优持有期」曲线 ─────────────────────────────
     * 承接因子筛选的结论（信号强度 0.04–0.13% vs 成本 0.30%）：既然找不到更强的信号，
     * 能动的只有成本 —— 而成本/天 = 往返成本 ÷ 持有天数。 */
    if (HAS("--cost")) {
      const cp = costPlan(ctx, VOPT);
      if (cp.error) { console.error("[picks] " + cp.error); process.exit(1); }
      const tn = cp.turnover;
      console.log("\n===== 成本侧作战计划：换手率 + 最优持有期 =====");
      console.log("面板 " + cp.days + " 天 · 每日 top" + cp.topN + " · 往返成本 " + cp.cost + "%");
      console.log("\n① 换手率（含环节上限，与实盘同一套 selectTop）");
      console.log("  每日平均替换 " + tn.avgChanged + " / " + cp.topN + " 只（" + tn.pairs + " 对相邻日）" +
        " · 完全没换 " + tn.noChangeDays + " 天 · 全换 " + tn.fullChangeDays + " 天");
      console.log("  替换只数分布：" + Object.keys(tn.dist).sort((a, b) => a - b)
        .map(k => k + "只 " + tn.dist[k] + "天").join(" · "));
      console.log("  隐含持有期（top÷替换）=" + tn.impliedHold + " 天　退出规则实测持有 = " + tn.exitDays + " 天");
      console.log("  ★ 两个口径不是同一件事。照名单每天调仓的成本/天 = " + tn.costPerDayList +
        "%，按退出规则持有 = " + tn.costPerDayHold + "%（差 " +
        Math.round(tn.costPerDayList / tn.costPerDayHold * 10) / 10 + " 倍）");
      console.log("\n② 毛超额 / 净收益 随持有期的变化（净 = 超额 − " + cp.cost + "%）");
      console.log("  期限  天数  独立窗口   毛      毛/天     净      净/天     t     前半     后半");
      cp.rows.forEach(r => console.log("  " + String(r.h).padStart(3) + "日" + String(r.days).padStart(6) +
        String(r.indep).padStart(8) + fmtPct(r.gross).padStart(9) + fmtPct(r.grossPerDay).padStart(9) +
        fmtPct(r.net).padStart(9) + fmtPct(r.netPerDay).padStart(9) + String(r.t).padStart(7) +
        fmtPct(r.h1).padStart(9) + fmtPct(r.h2).padStart(9) +
        (r.indep < 12 ? "   ⚠窗口不足" : "")));
      console.log("\n③ 结论：" + cp.verdict.text);
      console.log("\n" + cp.note);
      process.exit(0);
    }

    if (HAS("--screen")) {
      const HS = [1, 3, 5, 10, 20];
      const m = factorIC(ctx, Object.assign({}, VOPT, { horizons: HS }));
      if (m.error) { console.error("[picks] " + m.error); process.exit(1); }
      const sc = screenIC(m, { horizons: HS });
      console.log("\n===== 候选因子筛选：日线可回放因子 " + Object.keys(m.candidates).length + " 个 =====");
      console.log("过关判据（四条全过才算）：两半段同号 + |t|≥" + SCREEN.minT + " + 与方向假设一致 + |有效价差| ≥ 往返成本 " +
        sc.cost + "%");
      console.log("★ 方向假设（sign）是**先验**（来自本会话早先测到的短线反转），不是发现 —— 所以要看两半段。\n");
      console.log("  " + "因子".padEnd(22) + "期限".padStart(4) + "IC".padStart(9) + "t".padStart(7) +
        "前半".padStart(9) + "后半".padStart(9) + "有效价差".padStart(10) + "独立窗口".padStart(9) + "  四关");
      const cands = Object.keys(m.candidates);
      cands.forEach(k => {
        HS.forEach(h => {
          const c = m.candidates[k].byH[h];
          if (!c || c.ic == null) return;
          const r = sc.rows.filter(x => x.key === k && x.h === h)[0];
          const flags = [r.stable ? "稳" : "×", r.sig ? "显" : "×", r.aligned ? "向" : "×", r.beatsCost ? "本" : "×"].join("");
          console.log("  " + m.candidates[k].label.padEnd(22) + String(h).padStart(4) +
            ((c.ic > 0 ? "+" : "") + c.ic.toFixed(3)).padStart(9) + String(c.t).padStart(7) +
            String(c.h1).padStart(9) + String(c.h2).padStart(9) + fmtPct(c.edge).padStart(10) +
            String(c.indep).padStart(9) + "  " + flags + "  " + r.verdict);
        });
      });
      console.log("\n四关含义：稳=两半段同号 / 显=|t|≥2 / 向=与方向假设一致 / 本=|价差|≥成本(" + sc.cost + "%)");
      console.log("通过：" + (sc.passed.length ? sc.passed.map(r => r.label + "@" + r.h + "日").join(" · ")
        : "**0 个** —— 没有一个单因子能同时过硬门槛"));
      if (sc.promising.length) {
        console.log("\n方向对但不够强的（下一轮该盯的）：");
        sc.promising.forEach(r => console.log("  " + r.label.padEnd(22) + String(r.h).padStart(3) + "日  IC " +
          String(r.ic).padStart(8) + "  t " + String(r.t).padStart(6) + "  两半段 " +
          String(r.h1).padStart(8) + " / " + String(r.h2).padStart(8) + "  价差 " + fmtPct(r.edge) +
          "（成本 " + sc.cost + "%）"));
      }
      /* ② 等权合成（IC 层）
       * ⚠ 这里必须**剔除 noComposite 的候选**：CLI 的 `cands` 是"全部候选"，
       * 而 ②③ 两处若一个含、一个不含，就会印出两套互相矛盾的合成读数
       * （实测：本行原来把 4 个筹码候选和 股性/PIT基本面/环节广度 一起并进了合成，
       *  而 ③ 与数据包用的是"不含"的口径）。分量集合统一由 `compKeys` 决定。 */
      const compKeys = cands.filter(k => !(m.candidates[k] && m.candidates[k].noComposite));
      const ci = compositeIC(ctx, { horizons: [1, 3, 5], keys: compKeys });
      if (!ci.error) {
        console.log("\n===== ② 等权合成（" + ci.keys.length + " 个分量，最少 " + ci.minK + " 个齐全）— IC 层 =====");
        Object.keys(ci.byH).forEach(h => { const x = ci.byH[h];
          console.log("  " + h + "日  IC " + String(x.ic).padStart(8) + "  t " + String(x.t).padStart(6) +
            "  两半段 " + String(x.h1).padStart(8) + " / " + String(x.h2).padStart(8) +
            "  有效价差 " + fmtPct(x.edge) + "  独立窗口 " + x.indep + "  " + x.verdict); });
      }
      /* ③ 组合层（这才是"能不能用"）—— 与 ② 用**同一批分量**，否则两段读数不可比 */
      const pf = screenPortfolio(ctx, { horizons: [1, 3, 5], keys: compKeys });
      if (!pf.error) {
        console.log("\n===== ③ 组合层：每日 top" + pf.topN + " 的**当日均值超额**（日级 t）=====");
        console.log("  h   有效天数  全样本    t    前半     后半     独立窗口  判定");
        pf.rows.forEach(r => console.log("  " + r.h + "  " + String(r.full.days).padStart(7) +
          fmtPct(r.full.mean).padStart(9) + String(r.full.t).padStart(7) +
          fmtPct(r.h1.mean).padStart(9) + fmtPct(r.h2.mean).padStart(9) +
          String(r.full.indep).padStart(9) + "  " +
          (r.bothPositive ? "两半段都正" : (r.sameSign ? "同号但非都正" : "**两半段反号（状态赌注）**"))));
        console.log("\n" + pf.note);
      }
      console.log("\n★ 结论怎么写进文档：先看四关，再看组合层；**任何一格只在一半样本上成立，就是状态赌注，不是因子**。");
      process.exit(0);
    }

    if (HAS("--variant-diff")) {
      const ALL = [["v2", "v2 现行", panelReport(ctx, { raw: true, halves: true })],
        ["s1", "s1 短线原生", panelReport(ctx, { raw: true, halves: true, variant: "s1" })],
        ["auto", "auto 短线路由", panelReport(ctx, { raw: true, halves: true, variant: "auto" })],
        ["mr1", "mr1 均值回归镜像", panelReport(ctx, { raw: true, halves: true, variant: "mr1" })],
        ["mr2", "mr2 只反 ③④", panelReport(ctx, { raw: true, halves: true, variant: "mr2" })]];
      const bad = ALL.find(x => x[2].error);
      if (bad) { console.error("[picks] " + bad[2].error); process.exit(1); }
      const A = ALL[0][2];
      const H2 = A.panel.mainHorizon;
      console.log("\n===== 排序变体对照：只做短线时，唯一值得试的是「把实测符号错的因子改过来」=====");
      console.log("面板 " + A.panel.days + " 天 × " + A.panel.universe + " 只 · 主口径 " + H2 +
        " 日 · 独立窗口 " + A.panel.indepWindows + " 个 · 定义 " + A.panel.definitions.join("/"));
      console.log("\ns1 的因子处置（依据 IC 矩阵 **1 日列**，每个符号都能指到那一列）：");
      console.log("  ①位置  同向  —— IC 1日 −0.026，两半段同号，aligned=true");
      console.log("  ②趋势  反向  —— IC 1日 −0.029，两半段同号，与设计方向相反（MA20 项 −0.014 同）");
      console.log("  ③量比  反向  —— IC 1日 −0.022，**t=−2.3 显著**，两半段同号，与设计方向相反");
      console.log("  ④环节  剔除  —— IC 1日 两半段**反号**（不稳定）→ 不反，因为证据不支持任何方向");
      console.log("  分值全部沿用 v2，**不引入任何新参数**。");
      console.log("auto = 在 s1 之上再按当日量能路由：缩量/中性 → s1，放量 → v2（放量档仅 7 窗口，按「宁可不用」回退）");
      console.log("mr1 = s1 的**镜像**：②③④全部反向（④ 用 −1 而不是 s1 的剔除，依据是 ④ 在 10/20 日 IC 转正且两半段同号）");
      console.log("mr2 = 只反 ③量比 与 ④环节、②趋势保持同向（`mr2 + --fade` 与 mr1 的差别**只剩 MA20 一项**，是单一变量 A/B）");
      ALL.forEach(x => console.log("  " + x[1] + " 实际用到的规则混合：" + JSON.stringify(x[2].panel.variantMix)));

      const ovlOf = (P, key) => {
        let hit = 0, tot = 0;
        A.raw.forEach((d, i) => {
          const b = P.raw[i]; if (!b) return;
          const sb = {}; (b[key] || []).forEach(c => { sb[c] = 1; });
          (d[key] || []).forEach(c => { tot++; if (sb[c]) hit++; });
        });
        return { pct: tot ? round1(hit / tot * 100) : null, hit: hit, tot: tot };
      };
      console.log("\n与 v2 的名单重叠（含环节上限，与实盘同一套 selectTop / 纯分数前 30 名）：");
      ALL.slice(1).forEach(x => {
        const a1 = ovlOf(x[2], "sel"), a2 = ovlOf(x[2], "top30");
        console.log("  " + x[1].padEnd(16) + "入选 " + String(a1.pct + "%").padStart(7) + "（" + a1.hit + "/" + a1.tot + "）" +
          "   前30 " + String(a2.pct + "%").padStart(7) + "（" + a2.hit + "/" + a2.tot + "）");
      });
      console.log("  → 重叠高 = 微调；**接近 0% = 选股集合几乎不相交，那是换了条规则**，转正门槛最高\n");

      const jd = (P, hi) => P.defs.top10.halves[hi].groups["new"][H2];
      const pass = (P) => P.defs.top10.groups["new"][H2].exc > 0;
      const consistent = (P) => { const a = jd(P, 0).exc, b = jd(P, 1).exc;
        return a != null && b != null && a > 0 && b > 0; };
      console.log("top10 · new 组 · " + H2 + " 日：" + "口径".padEnd(16) + "全样本 n".padStart(10) +
        "全样本超额".padStart(11) + "全样本净".padStart(11) + "前半超额".padStart(11) +
        "后半·留出超额".padStart(15) + "后半净".padStart(9));
      ALL.forEach(x => {
        const g = x[2].defs.top10.groups["new"][H2], h0 = jd(x[2], 0), h1 = jd(x[2], 1);
        console.log("  " + x[1].padEnd(16) + String(g.n).padStart(10) + fmtPct(g.exc).padStart(11) +
          fmtPct(g.netAt).padStart(11) + fmtPct(h0.exc).padStart(11) + fmtPct(h1.exc).padStart(15) +
          fmtPct(h1.netAt).padStart(9));
      });
      console.log("\n全定义明细（全样本 / 前半 / 后半留出）：");
      const row = (tag, P, halfIdx) => {
        ["top10", "top30", "top100"].forEach(k => {
          const src = halfIdx == null ? P.defs[k] : P.defs[k].halves[halfIdx];
          ["new", "hold"].forEach(g => {
            const m = src.groups[g][H2];
            console.log("  " + tag.padEnd(18) + k.padEnd(8) + g.padEnd(6) + String(m.n).padStart(7) +
              fmtPct(m.mean).padStart(10) + fmtPct(m.exc).padStart(11) + fmtPct(m.netAt).padStart(11));
          });
        });
      };
      ALL.forEach(x => {
        console.log("── " + x[1]);
        row("全样本", x[2], null); console.log("");
        row("前半 " + x[2].defs.top10.halves[0].days + "天", x[2], 0); console.log("");
        row("后半·留出 " + x[2].defs.top10.halves[1].days + "天", x[2], 1); console.log("");
      });

      console.log("转正判据（三条全过才算）—— 表头：口径 / 全样本超额>0 / 两半段都>0 / 与 v2 重叠<60%");
      ALL.slice(1).forEach(x => {
        const o1 = ovlOf(x[2], "sel");
        console.log("  " + x[1].padEnd(16) + (pass(x[2]) ? "  过  " : " 不过 ") + "        " +
          (consistent(x[2]) ? "  过  " : " 不过 ") + "        " + (o1.pct < 60 ? "  是" : "  否") +
          "   （全样本 " + fmtPct(x[2].defs.top10.groups["new"][H2].exc) +
          " / 前半 " + fmtPct(jd(x[2], 0).exc) + " / 后半 " + fmtPct(jd(x[2], 1).exc) + "）");
      });
      console.log("  ★ 结论由这些数字决定，不由偏好决定。任一不过 → 只作选项，不改默认。");

      /* ── 决定性的一问：优势是"规则好"还是"只在某一种量能状态下好"？ ────────────────
       * 后半段（留出）恰好也是另一种市场状态 —— 不分状态就下结论，等于把 regime
       * 当成了规则的功劳。这正是 E4（跨 ≥2 种量能状态）存在的理由。 */
      const reg = (P) => P.byRegime || {};
      const states = Object.keys(reg(A)).sort();
      if (states.length) {
        console.log("\n按当日大盘量能状态拆分（top10 · " + H2 + " 日 · new 组）：");
        console.log("  " + "状态".padEnd(8) + "交易日".padStart(8) + "独立窗口".padStart(10) +
          ALL.map(x => (x[1].split(" ")[0] + " 超额").padStart(12)).join("") +
          ALL.map(x => (x[1].split(" ")[0] + " 净").padStart(11)).join(""));
        states.forEach(st => {
          const dA = ((A.byRegimeDays || {})[st] || 0);
          let line = "  " + st.padEnd(8) + String(dA).padStart(8) + String(Math.floor(dA / H2)).padStart(10);
          line += ALL.map(x => {
            const m = ((reg(x[2])[st] || {})["new"] || {})[H2];
            return (m ? fmtPct(m.exc) : "—").padStart(12);
          }).join("");
          line += ALL.map(x => {
            const m = ((reg(x[2])[st] || {})["new"] || {})[H2];
            return (m ? fmtPct(m.netAt) : "—").padStart(11);
          }).join("");
          console.log(line);
        });
        console.log("  → 若某条规则只在**一种状态**里好，那它是状态规则、不是短线规则；" +
          "跨越 ≥2 种状态且方向一致才算 E4。放量档仅 " +
          Math.floor(((A.byRegimeDays || {})["放量"] || 0) / H2) + " 个独立窗口（< G3 的 12）→ 该格不可判。");
      }
      process.exit(0);
    }

    if (HAS("--ic")) {
      const m = factorIC(ctx, Object.assign({}, VOPT, { horizons: [1, 3, 5, 10, 20] }));
      if (m.error) { console.error("[picks] " + m.error); process.exit(1); }
      console.log("\n===== 因子 × 期限 IC 矩阵（rank-IC / Spearman，逐日算完再平均）=====");
      console.log("样本 " + m.days + " 个交易日 × 全池；|IC|≥0.05 算较强，≥0.02 算较弱，" +
        "两半段反号=不稳定（不可用于该期限）");
      console.log("\n" + "因子".padEnd(20) + "设计".padEnd(6) +
        m.horizons.map(h => (h + "日").padStart(9)).join("") + "   最近期限判读");
      IC_FACTORS.forEach(f => {
        const b = m.factors[f.key];
        if (!b) return;
        let line = b.label.padEnd(20) + (b.sign > 0 ? "越大越好" : "越小越好").padEnd(6);
        m.horizons.forEach(h => {
          const x = b.byH[h];
          line += (x && x.ic != null ? (x.ic > 0 ? "+" : "") + x.ic.toFixed(3) : "—").padStart(9);
        });
        const near = m.horizons.filter(h => h <= 5);
        /* 可用性只由后端 verdict 文本决定（单一真相源）：
         * 文本里出现 不稳定 / 无预测力 / 相反 任一 → 该期限不可用。 */
        const ok = near.filter(h => { const x = b.byH[h]; return x && !/不稳定|无预测力|相反/.test(x.verdict); });
        line += "   " + (ok.length ? "1–5 日可用（" + ok.join("/") + " 日）" : "1–5 日不可用");
        console.log(line);
      });
      /* ★ 非重叠 t 单独成表：h>1 时相邻交易日的 h 日前瞻窗口高度重叠，
       *   日级 t 的样本数被当成 n，真正的独立读数只有 n/h 个 → **日级 t 被高估**。
       *   判定必须看这张表。（本轮实测锚点：资金流 5 日档 日级 t=3.04 / 非重叠 t=1.34） */
      console.log("\n★ 非重叠 t（每 h 天取一个样本，前瞻窗口互不重叠；h=1 时与日级相同）");
      console.log("   " + "因子".padEnd(20) + m.horizons.map(h => (h + "日").padStart(16)).join(""));
      const anyFac = IC_FACTORS;
      anyFac.forEach(f => {
        const b = m.factors[f.key] || (m.candidates || {})[f.key];
        if (!b) return;
        let line = "   " + f.label.padEnd(20);
        m.horizons.forEach(h => {
          const x = b.byH[h];
          line += (x && x.tIndep != null
            ? ("t=" + x.tIndep.toFixed(2) + " (n=" + x.nIndep + ")")
            : "—").padStart(16);
        });
        console.log(line);
      });
      console.log("\n分期限明细（ic / 前半 / 后半 / 同日占比 / 与设计方向 / 判读）：");
      m.horizons.forEach(h => {
        console.log("── " + h + " 日");
        IC_FACTORS.forEach(f => {
          /* ★ 候选因子在 factorIC() 里被**搬到了 out.candidates**（factors 里已 delete），
           * 所以这里必须两处都查 —— 只查 m.factors 会在注册了任何候选因子时
           * 抛 "Cannot read properties of undefined (reading 'byH')"，
           * 让整条 --ic 证据命令从候选因子上线那天起就是坏的。
           * 标签一律取 IC_FACTORS 自带的那份（候选带"候选·"前缀，不会被悄悄去掉）。 */
          const fac = m.factors[f.key] || (m.candidates || {})[f.key];
          if (!fac) return;
          const x = fac.byH[h];
          if (!x) return;
          console.log("   " + f.label.padEnd(20) +
            (x.ic == null ? "—" : (x.ic > 0 ? "+" : "") + x.ic.toFixed(3)).padStart(8) +
            " / " + (x.h1 == null ? "—" : x.h1.toFixed(3)).padStart(7) +
            " / " + (x.h2 == null ? "—" : x.h2.toFixed(3)).padStart(7) +
            " / " + String(x.posRate == null ? "—" : x.posRate + "%").padStart(6) +
            " / " + (x.aligned == null ? "—" : (x.aligned ? "一致" : "相反")).padStart(4) +
            "  " + x.verdict);
          console.log("        " + " ".repeat(20) + "因子值后20% " + fmtPct(x.qBottom) + " → 前20% " + fmtPct(x.qTop) +
            "，价差 均值 " + fmtPct(x.spread) + " / 中位 " + fmtPct(x.spreadMed) +
            " / σ" + (x.spreadStd == null ? "—" : x.spreadStd.toFixed(2)) +
            " / t" + (x.spreadT == null ? "—" : x.spreadT.toFixed(1)) +
            "，**按设计方向的有效价差 " + fmtPct(x.edge) + "**" +
            "（日IC n=" + x.n + "，σ=" + (x.icStd == null ? "—" : x.icStd.toFixed(3)) +
            "，独立窗口 " + x.indep + "）");
          console.log("        " + " ".repeat(20) + "非重叠口径：t=" +
            (x.tIndep == null ? "—" : x.tIndep.toFixed(2)) + "（n=" + (x.nIndep == null ? "—" : x.nIndep) +
            "，价差 t=" + (x.edgeIndepT == null ? "—" : x.edgeIndepT.toFixed(2)) + "）" +
            (h > 1 ? " ← h>1 时相邻窗口重叠，**判定以这一行为准**" : ""));
        });
      });
      process.exit(0);
    }

    if (HAS("--walkforward")) {
      /* 显式 --variant 时只评那一个（老的单候选用法）；否则评**全部已登记候选**。 */
      const explicit = (args.indexOf("--variant") >= 0) || HAS("--s1");
      const list = explicit ? [walkforward(ctx, VOPT)] : walkforwardAll(ctx, VOPT);
      const cur = loadWalkforward(DIR);
      const sv0 = { protocol: (list[0] || {}).protocol || CFG.WALKFORWARD, evals: cur.evals };
      console.log("\n===== 滚动前进评估（walk-forward）· " + list.length + " 个候选 =====");
      console.log("协议：每积累 " + sv0.protocol.cadenceDays + " 个交易日在**纯新样本**上复核一次；" +
        "判据：非重叠窗口 ≥ " + sv0.protocol.minWindows + " · 超额与两半段 > 0 · 非重叠 t ≥ " + sv0.protocol.minTIndep);
      let added = 0, dupN = 0;
      list.forEach(wf => {
        if (wf.error) { console.error("[picks] " + wf.variant + "：" + wf.error); return; }
        /* ★ 去重按 (date, variant)：多候选下"只看最后一条"会把同一天的另一个候选当成新记录，
         *   于是每跑一次就往台账里塞两条重复行。 */
        const dup = cur.evals.some(e => e.date === wf.date && e.variant === wf.variant);
        if (!dup) { cur.evals.push(wf); added++; } else dupN++;
        console.log("\n--- 候选 " + wf.variant + "（" + (wf.candidateNote ? "已登记" : "本轮显式指定") +
          "）· 主口径 " + wf.mainH + " 日 · 规则冻结于 **" + wf.frozenAt + "**（此后不因新数据改规则）");
        console.log("  训练段（≤ " + wf.frozenAt + "）：" + String(wf.train.days).padStart(4) + " 天 / " +
          String(wf.train.windows).padStart(3) + " 窗口 · 超额 " + fmtPct(wf.train.mean) +
          "（前半 " + fmtPct(wf.train.h1) + " / 后半 " + fmtPct(wf.train.h2) + "）" +
          " · 日级 t " + wf.train.t + " / **非重叠 t " + wf.train.tIndep + "**（n=" + wf.train.nIndep + "）");
        console.log("  新样本（> " + wf.frozenAt + "）：" + String(wf.fresh.days).padStart(4) + " 天 / " +
          String(wf.fresh.windows).padStart(3) + " 窗口 · 超额 " + fmtPct(wf.fresh.mean) +
          " · **非重叠 t " + (wf.fresh.tIndep == null ? "—" : wf.fresh.tIndep) + "**");
        console.log("  结论：" + (wf.passed ? "★ **通过**" : "未通过") + " —— " + wf.reason);
        if (wf.candidateNote) console.log("  登记说明：" + wf.candidateNote);
      });
      const sv = saveWalkforward(DIR, { protocol: sv0.protocol, evals: cur.evals });
      console.log("\n记录：" + (added ? "已追加 " + added + " 条" : "无新记录") +
        (dupN ? "（同日同候选已有记录 " + dupN + " 条，未重复追加）" : "") +
        " → " + sv.path + "（共 " + sv.evals + " 条）");
      console.log("  纪律：本协议**只产出建议与记录**、不改默认值 —— 翻转 CFG.variant 仍是一次有人复核的代码提交。");
      process.exit(0);
    }

    if (HAS("--promote")) {
      const pr = promotionCheck(ctx, VOPT);
      if (pr.error) { console.error("[picks] " + pr.error); process.exit(1); }
      console.log("\n===== 候选因子晋级检验：过四关 → 组合层 → 留出检验 =====");
      console.log("面板 " + pr.panel.days + " 天 · top" + pr.topN + " · 往返成本 " + pr.cost + "%");
      console.log("★ 口径：**先切分后选因子** —— 四关只在训练段上算，组合层只在留出段上评（两段不相交）");
      console.log("  判据（预注册）：训练段过四关 + 留出段 > 0 且两半段同为正 且窗口 ≥" + pr.params.minWindows +
        " 且非重叠 t ≥" + pr.params.minTIndep);
      console.log("  切分：留出段 = max(" + pr.params.minHoldoutDays + " 天, " + pr.params.minWindows + " × 该期限)\n");
      console.log("  期限   训练段(窗口/过四关)      留出段      留出段超额(日/非重叠)   非重叠 t   窗口   判读");
      (pr.byHorizon || []).forEach(x => {
        const trainCol = x.infeasible ? "—" : (x.trainDays + "天/" + x.trainWin + "窗口，过四关 " + x.trainPassed + " 个");
        if (x.infeasible) {
          console.log("  " + String(x.h + "日").padStart(4) + "   " + String(trainCol).padEnd(22) +
            String((x.holdoutDays == null ? "—" : x.holdoutDays + "天")).padStart(8) +
            "   ⚠ " + x.infeasible);
          return;
        }
        (x.rows || []).forEach((r, i) => {
          console.log("  " + (i === 0 ? String(x.h + "日").padStart(4) : "    ") + "   " +
            (i === 0 ? String(trainCol).padEnd(22) : " ".repeat(22)) +
            String(x.holdoutDays + "天").padStart(8) + "   " +
            (fmtPct(r.hold.mean) + " / " + fmtPct(r.hold.meanIndep)).padStart(20) +
            String(r.hold.tIndep == null ? "—" : r.hold.tIndep).padStart(10) +
            String(r.hold.windows).padStart(6) + "   " +
            (r.pass ? "★ **晋级**" : r.label + "：缺 " + r.miss.join("；")));
          if (!r.pass) {
            const need = r.needUnreachable
              ? "需 " + r.needWindowsRaw + " 个窗口（均值相对噪声过小 → 按此估计**不可达**）"
              : (r.needWindows == null ? "—" : r.needWindows + " 个窗口 → 还需约 " + r.needDays +
                " 天留出段（≈ " + r.needBars + " 根 K 线）");
            console.log("  " + " ".repeat(8) + "↳ " + r.label + " 还差：" + need);
          }
        });
        if (!(x.rows || []).length) {
          console.log("  " + String(x.h + "日").padStart(4) + "   " + String(trainCol).padEnd(22) +
            String(x.holdoutDays + "天").padStart(8) + "   训练段没有候选过四关 → 留出段无对象");
        }
      });
      if ((pr.infeasible || []).length) {
        console.log("\n  无法检验的期限：" + pr.infeasible.map(x => x.h + "日（" + x.why + "）").join("；"));
      }
      console.log("\n  未过原因分布：" + (Object.keys(pr.reasons).length
        ? Object.keys(pr.reasons).map(k => k + " × " + pr.reasons[k]).join("、") : "—"));
      console.log("  结论：" + pr.verdict);
      console.log("  " + pr.note);
      process.exit(0);
    }

    if (HAS("--cap")) {
      console.log("\n===== 组合约束粒度 A/B：精确环节 vs 产业链族（只测量；开关 CFG.FILTER.capByFamily）=====");
      ["short", "mid"].forEach(trk => {
        const cp = capPlan(ctx, trk === "mid" ? { track: "mid" } : {});
        if (cp.error) { console.error("[picks] " + cp.error); return; }
        console.log("\n── " + (trk === "mid" ? "中线轨" : "短线轨") + "（主口径 " + cp.mainH + " 日 · " +
          cp.panelDays + " 天 · top" + cp.topN + " · 上限 " + cp.cap + " 只/键）");
        console.log("   集中度  族级 ≥" + cp.concThreshold + " 只的天数 " + cp.conc.beforeDays + " → **" +
          cp.conc.afterDays + "** · 单日最坏 " + cp.conc.beforeMax + " → **" + cp.conc.afterMax + "**");
        console.log("   名单    重叠 " + cp.list.overlapPct + "% · 逐只相同 " + cp.list.identicalDays + "/" +
          cp.list.overlapDays + " 天 · 最坏一天换掉 " + cp.list.worstChanged + " 只");
        console.log("   换手    " + cp.base.avgChanged + " → " + cp.family.avgChanged + " 只/日（隐含持有 " +
          cp.base.impliedHold + " → " + cp.family.impliedHold + " 天）");
        console.log("   收益    全样本超额 " + fmtPct(cp.base.exc) + " → " + fmtPct(cp.family.exc) +
          " · 日级 t " + cp.base.t + " → " + cp.family.t + " · 非重叠 t " + cp.base.tIndep + " → " + cp.family.tIndep +
          "（窗口 " + cp.base.nIndep + "）");
        console.log("   配对差  同日 (族级 − 精确) " + fmtPct(cp.pair.mean) + "/日 · t=" + cp.pair.t +
          " · 前半 " + fmtPct(cp.pair.h1) + " / 后半 " + fmtPct(cp.pair.h2) + "（" + cp.pair.days + " 天）");
        console.log("   结论    " + (cp.pass ? "★ **通过**" : "不通过") + " —— " + cp.verdict);
        console.log("   " + cp.note);
      });
      console.log("\n  当前 CFG.FILTER.capByFamily = " + (CFG.FILTER.capByFamily === true) +
        "（开关是显式的：改 `CFG.FILTER.capByFamily` 一行即可回退）");
      process.exit(0);
    }

    if (HAS("--sticky")) {
      const sk = stickyPlan(ctx, VOPT);
      if (sk.error) { console.error("[picks] " + sk.error); process.exit(1); }
      console.log("\n===== 换手粘性实验（只测量、不改默认）=====");
      console.log("面板 " + sk.panelDays + " 天 · top" + sk.topN + " · 主口径 " + sk.mainH +
        " 日 · 往返成本 " + sk.cost + "% · 名次带 " + sk.band + "（预注册 = " + sk.params.bandMult + "×top）");
      console.log("\n  口径          每日替换   没换天数   隐含持有   成本/天     池内超额   t");
      const line = (lab, s) => "  " + lab.padEnd(12) + String(s.avgChanged).padStart(8) + "/日" +
        String(s.noChangeDays).padStart(9) + String(s.impliedHold).padStart(11) + " 天" +
        (s.costPerDayList + "%").padStart(11) + fmtPct(s.exc).padStart(12) + String(s.t).padStart(8);
      console.log(line("现状", sk.base));
      console.log(line("粘性(预注册)", sk.sticky));
      console.log("\n  效应：替换降幅 " + sk.effect.cutPct + "%（门槛 " + (sk.params.minCut * 100) + "%）" +
        " · 每笔超额差 " + sk.effect.excDelta + "pp · 省成本/天 " + sk.effect.costSavedPerDay +
        "pp · **净效应/天 " + sk.effect.netPerDay + "pp**");
      console.log("  结论：" + (sk.pass ? "★ **通过**" : "不通过") + " —— " + sk.verdict);
      console.log("\n  敏感性扫描（★ 只作诊断，不许据此挑参数）：");
      console.log("    band      每日替换   降幅     隐含持有   成本/天     池内超额");
      sk.sweep.forEach(s => {
        console.log("    " + String(s.band).padStart(4) + (s.preregistered ? " ★预注册" : "        ") +
          String(s.avgChanged).padStart(10) + "/日" + (s.cutPct + "%").padStart(9) +
          String(s.impliedHold).padStart(11) + " 天" + (s.costPerDayList + "%").padStart(11) +
          fmtPct(s.exc).padStart(12));
      });
      console.log("    " + sk.sweepNote);
      console.log("\n  ⚠ " + sk.caveat);
      console.log("  " + sk.note);
      process.exit(0);
    }

    const r = runToday(ctx, VOPT);
    if (r.error) { console.error("[picks] " + r.error); process.exit(1); }
    if (HAS("--json")) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
    const printList = (title, picks, extra) => {
      console.log("\n--- " + title + "（" + picks.length + " 只）" + (extra ? "  " + extra : ""));
      picks.forEach(p => {
        console.log("  " + String(p.rank).padStart(2) + ". [" + p.score + "/" + p.max + "] " + (p.name || "").padEnd(8) + p.code +
          "  " + (p.seg || "") + "  建议仓位 " + (p.weight == null ? "—" : p.weight + "%"));
        console.log("      标签：质量 " + (p.grade || "?") + " · 股性 " + (p.s30 == null ? "—" : p.s30) +
          " · 流通 " + (p.capYi == null ? "—" : p.capYi + "亿") +
          " · 成交额 " + (p.amountYi == null ? "—" : p.amountYi + "亿(" + p.amountSrc + ")") +
          " · 主力 " + (p.flowYi == null ? "—" : p.flowYi + "亿"));
        console.log("      依据：" + p.reasons.join("；"));
      });
    };
    console.log("\n===== 今日选股 · 短线 / 中线两榜（" + r.date + " · " + CFG.rule + " · top" + top + " · 池 " + r.universe +
      " 只 · 资金覆盖 " + r.flowCoverage + "% · 满分 " + CFG.MAX2 + "）=====");
    const mShort = trackMetaOf("short"), mMid = trackMetaOf("mid");
    printList("短线榜 · " + mShort.profileLabel, r.picks, "退出：" + mShort.exitRule);
    printList("中线榜 · " + mMid.profileLabel, r.picksMid || [],
      "退出：" + mMid.exitRule + " · 准入：质量 A/B · 成交额 ≥" + CFG.MID_FILTER.amountMinYi + "亿 · 收盘>MA60 · 近5日≤+" + CFG.MID_FILTER.maxChg5Pct + "%");
    /* 两榜重叠率：拆榜后最容易骗人的一句话是"两块板子不同"，所以直接给数 */
    const ovSet = {}; (r.picks || []).forEach(p => { ovSet[p.code] = 1; });
    const ovBoth = (r.picksMid || []).filter(p => ovSet[p.code]).length;
    console.log("\n两榜重叠 " + ovBoth + "/" + (r.picksMid || []).length + " = " +
      ((r.picksMid || []).length ? Math.round(ovBoth / (r.picksMid || []).length * 100) : "—") +
      "%（排序相同 → 这就是中线准入把它们分开了多少）· 中线候选 " + (r.midCandidates == null ? "—" : r.midCandidates) +
      " 只 · 准入剔除 " + (r.midRejectedN == null ? "—" : r.midRejectedN) + " 只" +
      (r.midRejected && Object.keys(r.midRejected).length ? "：" + Object.keys(r.midRejected).map(k => k + "×" + r.midRejected[k]).join("、") : ""));
    if (r.coverage) {
      const cv = Object.keys(r.coverage).map(k => k + " 评估 " + r.coverage[k].checked + "/跳过 " + r.coverage[k].skipped).join(" · ");
      console.log("\n短线门槛覆盖率（跳过的门槛 = 回放里没有这条约束）：\n  " + cv);
    }
    if (r.coverageMid) {
      const cv = Object.keys(r.coverageMid).map(k => k + " 评估 " + r.coverageMid[k].checked + "/跳过 " + r.coverageMid[k].skipped).join(" · ");
      console.log("\n中线门槛覆盖率（含四条准入）：\n  " + cv);
    }
    if (HAS("--dry")) { console.log("\n（--dry：未写盘）"); process.exit(0); }
    if (HAS("--export")) {
      const log = loadLog(DIR);
      log.days = mergeDays(log.days, [r], ctx);
      const s = saveLog(DIR, log, ctx);
      const e = exportData(DIR, Object.assign({ ctx: ctx }, VOPT));
      console.log("\n[picks] 已写入日志（共 " + s.days + " 日，短线 " + r.picks.length + " 只 / 中线 " +
        (r.picksMid || []).length + " 只）" + (e.saved ? "，导出 " + e.path + "（" + Math.round(e.bytes / 1024) + " KB）" : "，导出失败：" + e.error));
    }
    console.log("\n耗时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
  } catch (e) { console.error("[picks] 异常:", e.message, e.stack ? "\n" + e.stack.split("\n")[1] : ""); process.exit(1); }
}
