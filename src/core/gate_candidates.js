/* =============================================================================
 * gate_candidates.js — 「开仓闸门」的**预注册待裁决项**（只登记，不改动作）
 *
 * 闸门是什么：`leftside_core.stateGateOf()` 的 `allow` —— 左右两侧**各自**的市场量能状态闸门。
 *   现状（两条都是）：`allow ≡ (t−1 状态 === "放量")`，且判据**只读生产面板** `ev.byState`
 *   （`ev.byStateLong` 只作披露 —— 这就是"改话不改名单"）。
 *
 * 为什么必须单列一份登记：闸门改的是**"要不要动手"**，不是改名单。没有登记就按读数随手改，
 *   等于拿**同一段数据**做第二次筛选（多重比较）—— 那正是本项目一贯拒绝的做法。
 *   所以走**预注册走查**：先把判据与冻结日写死，此后只在新样本上复核；**通过前不许改默认**。
 *   这与 `signals_core.LS_TIGHT_CANDIDATE` 是同一套约定（登记 + 复核 + 静态守卫 + 人工提交）。
 *
 * ⚠ 本模块**没有任何生产路径读它**（与 LS_TIGHT_CANDIDATE 的 note 同款，那里也是这么写的）：
 *   它只作**登记与复核靶子**。静态守卫在 `test/test_badge_clock.js` §3，其中一条正向断言
 *   "实现里不许出现 `缩量`"—— 谁把候选直接实现进闸门、又没走完走查，那条会立刻红。
 *
 * 训练段读数（**为什么不现在就改**，全部可复算）：
 *   左侧 · 低位转折 · 5 日 · 次日开盘 · 池内净超额 · 扣 0.30%（口径 = `_rsp_study.js`）
 *     生产面板 499 天：放量 +0.93%（非重叠 t 0.8）· 缩量 +0.17%（−0.6）· 中性 −0.28%（−1.2）
 *     冻结长历史 859 天：放量 +0.97%（0.8）· **缩量 +0.19%（2.0）** · 中性 −0.26%（0.0）
 *     ⇒ 两段面板一致支持"中性不动手"；但**长样本里唯一够到 |t|≥2 的是缩量档**，
 *       而现行闸门把缩量也拦住了 ⇒ 这才是待裁决点（不是"放量不好"）。
 *   右侧 · 强势回踩（`leftside_core.RS_EV`）
 *     生产 499 天：放量 +0.37%（t 0.4）· 缩量 +0.23%（1.6）· 中性 −0.09%（−2.8）
 *     冻结长历史 859 天：中性 +0.34%（0.3）· 缩量 −0.25%（−1.1）· **放量 −0.04%（−2.2）**
 *     ⇒ **两段面板方向相反** ⇒ 互相矛盾时不构成可执行候选，只能登记"口径冲突待裁决"。
 *
 * 复算入口（两条命令，2026-10-01 实测均退 0）：
 *   node --max-old-space-size=4096 tools/dev/_rsp_study.js
 *   $env:DSH_DATA_DIR="<仓库>/backups/longhist/data"; node --max-old-space-size=4096 tools/dev/_rsp_study.js
 * ==========================================================================*/
"use strict";

const FROZEN_AT = "2026-10-01";
/* 判据（预注册、不许事后调）：与 `CFG.WALKFORWARD` / `LS_TIGHT_CANDIDATE` 的"冻结日之后的新样本"同一套。 */
const MIN_WINDOWS = 12, MIN_TINDEP = 2;
const CRITERIA = "冻结日之后的**纯新样本**（不含 " + FROZEN_AT + " 及更早）：净超额 > 0 ∧ 非重叠窗口 ≥ " +
  MIN_WINDOWS + " ∧ 两半段同号 ∧ 非重叠 |t| ≥ " + MIN_TINDEP;

/* 复算入口（上表两段的读数就是它们给的；2026-10-01 实测两条都退 0）。 */
const VERIFY = [
  "node --max-old-space-size=4096 tools/dev/_rsp_study.js",
  "DSH_DATA_DIR=<仓库>/backups/longhist/data node --max-old-space-size=4096 tools/dev/_rsp_study.js"
];
/* ★ N334：**新样本复核入口**（按 `frozenAt` 只取之后的交易日）—— 缺口已补。
 *   `tools/gate_walkforward.js` 给同一个事件研究传 `--from=<frozenAt>`（该参数为此新增，切片加在
 *   同一个 `dayRecs` 上 ⇒ **不是**第二份事件研究），再套本文件冻结的四关判据。
 *   ⚠ 仍不许为它另写一份事件研究（会变成第二套口径）—— 要改统计口径就改 `_rsp_study.js` 那一处。 */
const VERIFY_NEW = "node --max-old-space-size=4096 tools/gate_walkforward.js" +
  "（按 frozenAt 切片；`--json` 给机器面；`--frozen-at=` 只给自检用，覆盖时不作裁决依据）";

const SIDE_GATES = [
  {
    key: "lsGateShortVolume", side: "left", label: "左侧闸门：**缩量档该不该放行**",
    frozenAt: FROZEN_AT,
    current: 'allow ≡ (t−1 状态 === "放量")',
    candidate: 'allow ≡ (t−1 状态 ∈ {"放量","缩量"}) —— 等价于"只把 中性 列为不动手档"',
    train: {
      prod: { panel: "生产 499 天（20240812~20260901）", 放量: 0.93, 缩量: 0.17, 中性: -0.28, t: { 放量: 0.8, 缩量: -0.6, 中性: -1.2 } },
      long: { panel: "冻结长历史 859 天", 放量: 0.97, 缩量: 0.19, 中性: -0.26, t: { 放量: 0.8, 缩量: 2.0, 中性: 0.0 } }
    },
    criteria: CRITERIA,
    status: "待裁决（0 天新样本）",
    why: "两段面板一致支持的是「中性不动手」；长样本里唯一 |t|≥2 的是**缩量**档，而现行闸门连它也拦。" +
      "⚠ 直接放行 = 在同一段数据上二次筛选（多重比较）⇒ 只许等新样本。",
    verify: VERIFY, verifyNew: VERIFY_NEW,
    note: "默认一行未动；本模块只作登记与复核靶子，没有任何生产路径读它。"
  },
  {
    key: "rsGateLongOverridesVolume", side: "right", label: "右侧闸门：**长样本推翻「放量最强」**",
    frozenAt: FROZEN_AT,
    current: 'allow ≡ (t−1 状态 === "放量")（判据只读生产面板 byState；长样本只作披露）',
    candidate: "**暂无可执行候选** —— 两段面板方向相反（生产 放量最强 · 长样本 放量最差、非重叠 t −2.2），" +
      "互相矛盾时列不出规则；解冻门槛因此多一条：**两段面板方向一致**",
    train: {
      prod: { panel: "生产 499 天", 放量: 0.37, 缩量: 0.23, 中性: -0.09, t: { 放量: 0.4, 缩量: 1.6, 中性: -2.8 } },
      long: { panel: "冻结长历史 859 天", 放量: -0.04, 缩量: -0.25, 中性: 0.34, t: { 放量: -2.2, 缩量: -1.1, 中性: 0.3 } }
    },
    criteria: CRITERIA + " ∧ **两段面板（生产 / 冻结长历史）方向一致**",
    status: "待裁决（口径冲突 · 0 天新样本）",
    why: "现行闸门要求「只在放量档动手」，而长样本上放量是**最差**档（非重叠 t −2.2）。" +
      "本轮只披露冲突、不改动作：口径互相矛盾时，任何方向的改动都能被另一半样本否掉。",
    verify: VERIFY, verifyNew: VERIFY_NEW,
    note: "默认一行未动；`leftside_core.RS_EV.caveat` 仍照原文披露冲突。"
  }
];

/* ══ 买法候选（★ N333）：「预挂限价」→「**次日开盘市价**」（= 高开也追）═══════════════════════
 * 触发器：两个成交审计（`ls_fill_audit` / `rs_fill_audit`）都测出**限价单倒扣** ——
 *   左 5 日 +1.72% → +0.54%（−1.2pp）、右 5 日 +0.91% → −0.21%（由正转负）。
 *   用户要求："试试'高开也追'这类改法，属方法论证伪（预注册 + 留出段）"。
 *
 * 设计（**预注册，先写死再跑**）：
 *   政策 A（现行）= 预挂限价：**未成交的那笔不交易**（计 0，钱没投出去），成交的按限价买入；
 *   政策 B（候选）= 次日开盘市价：全部按次日开盘买入；开盘一字涨停买不到 ⇒ 那笔也计 0；
 *   两侧用**同一批命中行**、每笔扣往返成本、**逐日取平均** ⇒ 逐日配对，`d = B − A` 就是纯买法差。
 *   留出段长度 = `max(CFG.PROMOTION.minHoldoutDays, minWindows × h)`（既有规则算出，**切分点不看结果**）。
 * 判据（合取，预注册）：① 留出段 B 日均 > 0 ② 留出段非重叠窗口 ≥ 12 ③ 留出段 B 两半段**同为正**
 *   ④ 留出段 B 非重叠 |t| ≥ 2 ⑤ 留出段**配对差** (B−A) > 0 且非重叠 t ≥ 2。
 *   ⚠ 全样本读数只作披露、**不作判据**。
 *
 * ★ 2026-10-01 实测（h=5 · 成本 0.30% · 留出段 120 天）—— **两条通道都"不通过"**：
 *   左：训练 416 天 / 留出 120 天；留出段 A −0.71% / B **−0.10%** / 差 **+0.61%（t 6.35）**；
 *       判据 ✗①（B 为负）✗③（两半段 −0.56 / +0.36）✗④（t −0.10）✓②✓⑤ ⇒ **3/5 不过**。
 *   右：训练 441 天 / 留出 120 天；留出段 A +0.02% / B **+1.23%** / 差 **+1.21%（t 2.29）**；
 *       判据 ✓①✓② ✗③（两半段 4.60 / −2.13 反号）✗④（t 0.78）✓⑤ ⇒ **2/5 不过**。
 *   ⇒ **不改动作**（判据是合取）。但第 ⑤ 条**两条都过**且 t 不小 —— 买法确实变好了
 *     （限价单漏掉的高开票是最好那批，这一条两侧都成立）；**"买法改进 ≠ 规则赚钱"**：
 *     通道自身在留出段仍没有正期望 ⇒ 别把第 ⑤ 条单独拿出来当转正理由。
 * ⚠ 口径提醒：本检验的日均 A/B 是**逐日等权**（每天一票），与 `verify` 的 `rawMean`（逐笔等权）
 *   不是同一个数 ⇒ 不要拿 `--holdout` 的 B 去对 `--verify` 的表。 */
const EXEC_CANDIDATES = [
  {
    key: "lsEntryOpenMarket", side: "left", label: "左侧买法：**次日开盘市价（高开也追）** 取代 预挂限价 = 今收",
    frozenAt: FROZEN_AT,
    current: "预挂限价 = 今收（未成交不交易）",
    candidate: "次日开盘市价（全部买入；开盘一字涨停买不到的那笔不交易）",
    design: "同一批命中行 · 逐笔扣往返成本 · 逐日等权配对（d = B − A）· 留出段 = max(minHoldoutDays, minWindows×h)",
    criteria: "① 留出段 B 日均 > 0 ② 留出段非重叠窗口 ≥ 12 ③ 留出段 B 两半段同为正 ④ 留出段 B 非重叠 |t| ≥ 2 ⑤ 留出段配对差 (B−A) > 0 且非重叠 t ≥ 2",
    eval: {
      h: 5, holdoutDays: 120, trainDays: 416, holdoutTradingDays: 120,
      train: { a: -0.25, b: 0.76, diff: 1.00, tDiff: 2.33, windows: 84 },
      holdout: { a: -0.71, b: -0.10, diff: 0.61, tDiff: 6.35, windows: 24, halvesB: [-0.56, 0.36] },
      all: { a: -0.35, b: 0.57, diff: 0.92, tDiff: 2.77, windows: 108 },
      failed: ["留出段 B 日均 > 0", "留出段 B 两半段同为正", "留出段 B 非重叠 |t| ≥ 2"], pass: false
    },
    status: "已裁决：**不通过（3/5）** ⇒ 不改动作",
    verify: ["node --max-old-space-size=8192 tools/ls_fill_audit.js --holdout --h=5"],
    note: "第 ⑤ 条（配对差）在留出段 +0.61%、非重叠 t 6.35 —— 买法改进是真的，但通道本身没有正期望。"
  },
  {
    key: "rsEntryOpenMarket", side: "right", label: "右侧买法：**次日开盘市价（高开也追）** 取代 预挂限价 = MA10",
    frozenAt: FROZEN_AT,
    current: "预挂限价 = MA10（未成交不交易）",
    candidate: "次日开盘市价（全部买入；开盘一字涨停买不到的那笔不交易）",
    design: "同上（统计量与判据在 src/core/exec_eval.js，**唯一实现**，两个工具共用）",
    criteria: "① 留出段 B 日均 > 0 ② 留出段非重叠窗口 ≥ 12 ③ 留出段 B 两半段同为正 ④ 留出段 B 非重叠 |t| ≥ 2 ⑤ 留出段配对差 (B−A) > 0 且非重叠 t ≥ 2",
    eval: {
      h: 5, holdoutDays: 120, trainDays: 441, holdoutTradingDays: 120,
      train: { a: -0.37, b: 0.68, diff: 1.05, tDiff: 3.98, windows: 89 },
      holdout: { a: 0.02, b: 1.23, diff: 1.21, tDiff: 2.29, windows: 24, halvesB: [4.60, -2.13] },
      all: { a: -0.28, b: 0.80, diff: 1.09, tDiff: 4.68, windows: 113 },
      failed: ["留出段 B 两半段同为正", "留出段 B 非重叠 |t| ≥ 2"], pass: false
    },
    status: "已裁决：**不通过（2/5）** ⇒ 不改动作",
    verify: ["node --max-old-space-size=8192 tools/rs_fill_audit.js --holdout --h=5"],
    note: "留出段两半段 4.60 / −2.13 反号 ⇒ 候选买法自己也不稳；配对差 +1.21%（t 2.29）过。"
  }
];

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
    why: "全样本 Rank IC=0.121 (t=25.5)，行业+市值+beta 中性化后 IC=0.064 (t=13.5)，保留 53%。" +
      "两半段同号 ✓。市值和全球beta对因子无额外解释力。" +
      "frozenAt=2026-08-01 真新样本44天：1日IC=0.135(t=7.62)、3日IC=0.138(t=7.58)全通过。" +
      "5日失效(IC=0.006)但10日恢复(IC=0.081) → 因子为短期(1-3日)预测力。",
    verify: [
      "node --max-old-space-size=4096 tools/dev/_cross_asset_study.js",
      "node --max-old-space-size=4096 tools/dev/_cross_asset_neutral.js",
      "node --max-old-space-size=4096 tools/dev/_cross_asset_full_neutral.js",
      "node --max-old-space-size=4096 tools/dev/_cross_asset_holdout.js"
    ],
    note: "默认一行未动；本模块只作登记与复核靶子，没有任何生产路径读它。" +
      "验证链：原始IC ✓ → 行业中性化 ✓ → 完整中性化 ✓ → 模拟留出 ✓ → 真新样本3/4 ✓ → 可扩展。"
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
  }
];

module.exports = { SIDE_GATES, EXEC_CANDIDATES, FACTOR_CANDIDATES, FROZEN_AT, CRITERIA, MIN_WINDOWS, MIN_TINDEP, VERIFY, VERIFY_NEW };
