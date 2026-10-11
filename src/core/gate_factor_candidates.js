/* =============================================================================
 * gate_factor_candidates.js — 「排序因子候选」的预注册登记表（★ 2026-10-11 从 gate_candidates.js 拆出）
 *
 * 为什么单独一份：gate_candidates.js 贴着文件长度棘轮（基线 152 行），而这张表是**纯数据/文档**、
 *   只会随候选增多而变长 ⇒ 按本仓「热点文件只许拆分、不许加长」的纪律拆出。
 *   **导出面不变**：gate_candidates.js 原地 re-export ⇒ 调用方与测试都不用改。
 *
 * ⚠ 本模块**没有任何生产路径读它**（与 SIDE_GATES / EXEC_CANDIDATES 同款）：它只是登记与复核靶子。
 *   默认动作一行都不许动 —— 解冻要一次人工提交。
 * ==========================================================================*/
"use strict";

/* ══ 排序因子候选（★ 2026-10-11）：需要外部数据的排序因子 ═══════════════════════
 * 与 SIDE_GATES（闸门）/ EXEC_CANDIDATES（买法）不同，这类候选改的是**排序优先级**，
 * 且需要**非日线数据源**（cross_us / sectors_flow 等）。
 *
 * 为什么不直接放进 EXTRA_FACTORS：
 *   extraFactors() 只接收 ctx.bars（A 股日线 OHLCV），无法访问跨资产数据。
 *   要让它进生产 IC 框架，需要扩展 ctx 携带 cross_us → 改动大、影响面广。
 *   正确做法：先在研究脚本里跟踪 IC，等新样本足够后再决定是否扩展。
 *
 * 登记规范：
 *   · frozenAt + 判据写死，不许事后调
 *   · verify 指向可复算的研究脚本
 *   · status 如实标注（待样本 / 已裁决）
 *   · 本模块**没有任何生产路径读它**（与 SIDE_GATES 同款） */
const FACTOR_CANDIDATES = [
  {
    key: "usOvernightRet", label: "隔夜美股联动收益（对应美股 T-1 日涨跌幅）",
    frozenAt: "2026-10-11",
    dataSource: "data/cross_us/YYYYMMDD.json + cross_core.readConsts().usMap",
    candidate: "对每只 A 股，取 usMap 中对应美股 T-1 日收盘涨跌幅作为因子值；按 strength(1/2) 分组",
    train: {
      panel: "640 天 × 122 只 A 股（2024-02-19 ~ 2026-10-09，DATES_LONG 对齐）",
      all: { ic1d: 0.107, t1d: 29.7, ic3d: 0.084, t3d: 23.3, ic5d: 0.060, t5d: 16.7, ic10d: 0.045, t10d: 12.3 },
      s1: { ic1d: 0.121, t1d: 25.5, ic3d: 0.093, t3d: 19.6, halvesSameSign: true },
      s2: { ic1d: 0.092, t2d: 20.8, ic3d: 0.072, t3d: 16.2, halvesSameSign: true }
    },
    criteria: "冻结日之后的**纯新样本**：Rank IC > 0 ∧ 非重叠窗口 ≥ 12 ∧ 两半段同号 ∧ |t| ≥ 2 ∧ " +
      "**中性化后增量 IC 仍显著**（扣除行业/市值/既有因子后）",
    status: "已通过 frozenAt=2026-08-01 真新样本复核（3/4期限通过）→ 可扩展到 extraFactors",
    holdout: {
      simulated: { method: "前580天/后60天", ic1d: 0.150, t1d: 9.91, pass: "4/4" },
      realNewSample: {
        frozenAt: "2026-08-01", newDays: 44,
        ic1d: 0.135, t1d: 7.62, pass1d: "4/4",
        ic3d: 0.138, t3d: 7.58, pass3d: "4/4",
        ic5d: 0.006, t5d: 0.31, pass5d: "2/4(半段异号+|t|<2)",
        ic10d: 0.081, t10d: 4.04, pass10d: "4/4",
        verdict: "3/4 期限全通过，1日/3日 IC 高于全样本 → 因子近期更强"
      }
    },
    neutralization: {
      raw: { ic: 0.1205, t: 25.51 },
      industry: { ic: 0.0635, t: 13.38, retainPct: 52.7 },
      industrySizeBeta: { ic: 0.0641, t: 13.49, retainPct: 53.2 },
      allHalvesSameSign: true,
      conclusion: "行业中性化后 IC 保留 53%（t=13.4），加市值+市场beta后几乎不变 ⇒ 行业是唯一重要混杂，扣除后因子仍有强独立预测力"
    },
    /* ★ 2026-10-11 补：上面所有 IC 都是**池化口径**（(日×股) 铺平）⇒ t 虚高（伪重复）。
     *   用**逐日截面 IC**（每日一次 Spearman，再对天求均值）复核，D=639 独立日、日均 69.1 只成员：
     *   口径        池化 IC/t        逐日截面 IC/t
     *   cc(全天)     0.1205 / 25.51   0.0827 / 10.53  ← t 虚高约 2.4 倍
     *   gap(跳空)    0.2895 / 63.55   0.1426 / 18.13  ← t 虚高约 3.5 倍
     *   intra(开→收) -0.0014 / -0.30  0.0228 / 3.00   ← ★ 仍显著（|t|≥2）
     *   ⇒ 结论不变（三条判据全过），但**旧读数里的 t 不能当判据用**。 */
    dailyCS_IC: {
      method: "逐日截面 Spearman 后对天求均值；t = mean/(std/√D)；D=639、日均 69.1 只",
      cc: { ic: 0.0827, t: 10.53, halves: "同号(0.0686/0.0967)" },
      gap: { ic: 0.1426, t: 18.13, halves: "同号(0.1031/0.1819)" },
      intra: { ic: 0.0228, t: 3.00, halves: "同号(0.0211/0.0244)" },
      pooledForCompare: { cc: { ic: 0.1205, t: 25.51 }, gap: { ic: 0.2895, t: 63.55 }, intra: { ic: -0.0014, t: -0.30 } },
      verdict: "三条因变量的逐日截面 IC 全部过线（IC>0 ∧ D≥12 ∧ 两半段同号 ∧ |t|≥2）"
    },
    why: "全样本 Rank IC=0.121 (t=25.5)，行业+市值+beta 中性化后 IC=0.064 (t=13.5)，保留 53%。" +
      "两半段同号 ✓。市值和全球beta对因子无额外解释力。" +
      "frozenAt=2026-08-01 真新样本44天：1日IC=0.135(t=7.62)、3日IC=0.138(t=7.58)全通过。" +
      "5日失效(IC=0.006)但10日恢复(IC=0.081) → 因子为短期(1-3日)预测力。",
    verify: [
      "node --max-old-space-size=4096 tools/dev/_cross_asset_study.js",
      "node --max-old-space-size=4096 tools/dev/_cross_asset_neutral.js",
      "node --max-old-space-size=4096 tools/dev/_cross_asset_full_neutral.js",
      "node --max-old-space-size=4096 tools/dev/_cross_asset_holdout.js",
      "node --max-old-space-size=4096 tools/dev/_cross_asset_daily_ic.js"
    ],
    note: "默认一行未动；本模块只作登记与复核靶子，没有任何生产路径读它。" +
      "验证链：原始IC ✓ → 行业中性化 ✓ → 完整中性化 ✓ → 模拟留出 ✓ → 真新样本3/4 ✓ → 可扩展。" +
      "⚠ 前四项都是池化口径（t 虚高）；**复核请以 `_cross_asset_daily_ic.js` 的逐日截面 IC 为准**。" +
      "与商品期货那条（futMetalOilRet）的关键区别：美股联动的日内残余**仍显著**（intra t=3.0），" +
      "而金/银/油的日内残余为零（|t|<1）⇒ 前者有一点可交易残余，后者没有。"
  },
  {
    key: "sectorMomentum5d", label: "板块5日动量（所属行业板块指数近5日涨幅）",
    frozenAt: "2026-10-11",
    dataSource: "data/sector_klines/YYYYMMDD.json + presets.js + sectors_data.js chainMatch",
    candidate: "对每只 A 股，取其所属行业板块指数过去 5 日涨幅作为因子值",
    train: {
      panel: "640 天 × 1180 只 A 股（34/35 条链有板块K线，含26个概念板块）",
      coverage: "1180/1239 = 95%（概念板块K线已补充）",
      ic1d: -0.003, t1d: -0.85,
      ic5d: -0.023, t5d: -5.68, halvesSameSign: true,
      ic10d: -0.025, t10d: -6.08
    },
    criteria: "同 usOvernightRet",
    status: "已裁决：**不可用**（IC 为负，呈反转效应）",
    why: "覆盖率已修复至 95%（概念板块K线已补充），但 IC 仍为负（5日 IC=-0.023, t=-5.68）。" +
      "板块涨 → 成分股反而跌（短期反转效应），方向与动量假设相反。",
    verify: ["node --max-old-space-size=4096 tools/dev/_sector_momentum_study.js"],
    note: "概念板块K线已补充（覆盖率9.5%→95%），但IC仍为负。反转效应可能是短期均值回归。"
  },
  {
    key: "futOvernightRet", label: "期货隔夜联动收益（对应期货 T-1 日涨跌幅）",
    frozenAt: "2026-10-11",
    dataSource: "新浪 InnerFuturesNewService.getDailyKLine + cross_core.readConsts().futMap",
    candidate: "对每只 A 股，取 futMap 中对应国内期货 T-1 日收盘涨跌幅作为因子值；按 strength(1/2) 分组",
    train: {
      panel: "640 天 × 96 只 A 股（32 个国内期货品种，海外期货新浪不支持）",
      coverage: "96/1034 = 9.3%",
      all: { ic1d: -0.003, t1d: -0.72, ic10d: 0.013, t10d: 3.24 },
      s1: { ic1d: -0.007, t1d: -1.09, halvesSameSign1d: true, ic10d: 0.002, t10d: 0.35 },
      s2: { ic1d: -0.003, t1d: -0.69, ic10d: 0.017, t10d: 3.46 }
    },
    criteria: "同 usOvernightRet",
    status: "已裁决：**不可用**（1日IC不显著 + 覆盖率9.3% + 品种方向矛盾）",
    why: "① 1日 IC=-0.003 (t=-0.72)，不显著；② 覆盖率仅 9.3%（96/1034）；" +
      "③ strength=1 反而不如 s2，强联动标签无效；④ 品种间方向矛盾（化工负、农产品正、有色混合）；" +
      "⑤ 10日 IC 勉强显著(t=3.24)但更像中期趋势共振而非隔夜传导；" +
      "⑥ 海外期货(hf_)新浪接口不支持，仅国内期货(nf_)可用。",
    verify: ["node --max-old-space-size=4096 tools/dev/_futures_overnight_study.js"],
    note: "个别品种(纯碱SH/沥青BU/生猪LH/铜CU)有信号但样本量小(n≈1278~4473)，可能是噪声。"
      + "⚠ 该脚本的 IC 是**池化口径**（(日×股) 铺平）⇒ t 虚高；本条的裁决不依赖 t，"
      + "而是依赖「1日 IC 近 0」与「品种方向矛盾」这两个对口径不敏感的事实。"
  },
  {
    key: "futMetalOilRet", label: "期货隔夜联动·**只做黄金/白银/原油**（用户点名的收窄版）",
    frozenAt: "2026-10-11",
    dataSource: "GlobalFuturesService(GC/SI/CL，海外盘) + InnerFuturesNewService(AU0/AG0/SC0，国内盘) + futMap",
    candidate: "对每只 A 股，取其所映射金/银/油期货中「日期严格 < A股T日」的最大交易日涨跌幅（等权均值）；"
      + "因变量分三个：gap=次日开盘跳空 o[T]/c[T-1]-1 · cc=次日全天 c[T]/c[T-1]-1 · intra=开盘买入持有到收盘 c[T]/o[T]-1",
    design: "★ 三套口径并列（这是本条最该记住的部分）："
      + "① 池化 IC（(日×股) 铺平）—— 伪重复：同商品股票同一天共用一个因子值 ⇒ t 系统性虚高，只作参照；"
      + "② **逐日篮子时序 IC**（每商品建等权篮子、按日聚合后再算 Spearman，n=639 独立日）+ 非重叠 t —— 诚实口径；"
      + "③ 前视对照（因子换成「最大期货日 < T+1」，即允许含 T 自己的期货 bar）—— 用于自证②没前视。",
    train: {
      panel: "640 天 × 28 只 A 股（金 7 / 银 6 / 油 15）；覆盖率 28/1034 = 2.7%",
      dailyBasket_n: 639,
      gap1d: { gold: { ic: 0.5441, t: 16.37 }, silver: { ic: 0.5543, t: 16.81 }, oil: { ic: 0.4431, t: 12.47 } },
      intra1d: { gold: { ic: -0.0245, t: -0.62 }, silver: { ic: -0.0362, t: -0.91 }, oil: { ic: 0.0107, t: 0.27 } },
      cc1d: { gold: { ic: 0.3019, t: 7.99 }, silver: { ic: 0.2887, t: 7.61 }, oil: { ic: 0.1890, t: 4.86 } },
      lookaheadCtl_gap1d: { gold: 0.3339, silver: 0.2903, oil: 0.1775 }
    },
    criteria: "同 usOvernightRet（诚实口径用②的逐日序列；①的 t 不作判据）",
    status: "已裁决：**不可作为因子落地**（gap 被完全定价 · intra 无残余信息）",
    why: "① **gap（次日开盘跳空）IC=0.44~0.55、非重叠 t=12~17、两半段同号** —— 关系极强且稳健；"
      + "② 但 **intra（开盘买入→收盘卖出）IC=-0.036~+0.011、|t|<1** —— 开盘之后**没有可交易的残余信息**；"
      + "③ 恒等式 cc = gap + intra ⇒ cc 的 IC(0.19~0.30) 几乎全部来自 gap 那一段；"
      + "④ 单商品因子**日内无横截面差异**（同篮子成员同一天共用一个因子值）⇒ 它本质是**板块/商品择时**，"
      + "   不是选股因子，无法在候选池内排序；"
      + "⑤ 覆盖率仅 2.7%（28/1034）。"
      + "⇒ 结论：隔夜期货→A股开盘的传导是**真实而迅速的**（信息在开盘集合竞价里就定价完了），"
      + "   但它**不是 alpha**：你在开盘价上买不到\"还没反映消息\"的票。",
    verify: [
      "node --max-old-space-size=4096 tools/dev/_futures_metal_oil_study.js",
      "node tools/dev/_probe_sina_global_fut.js"
    ],
    note: "★ 复算要点：① 海外盘必须走 `GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=GC|SI|CL`"
      + "（`OuterFuturesNewService` 对所有 symbol 回 `__ERROR:3`，实测）；"
      + "② 三套口径必须并列看 —— 初版脚本把 (股×日) 铺平当\"逐日篮子\"（n=4473=7只×639天），"
      + "t 从 16 虚高到 28，**同一批数据换个聚合口径就换了结论**，这正是本项目一贯防的那类静默漂移。"
  }
];

module.exports = { FACTOR_CANDIDATES };
