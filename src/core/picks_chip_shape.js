/* =============================================================================
 * picks_chip_shape.js — 「筹码形态」（峰位迁移 / 集中度收敛）的**预注册待裁决项**
 *
 * ⚠ 本模块**没有任何生产路径读它**（与 `gate_candidates.js` / `picks_reverse.js` 同一处置）：
 *   它只作**登记与复核靶子**。改动作（改排序/门槛/信号）必须走一次人工提交。
 *
 * 为什么必须有这一层：筹码形态是"看着很有道理"的那类指标（P1 的形态判读、P2 的峰位迁移），
 *   而本项目的实测记录是**训练段亮、留出段灭**（训练段过四关 27 个 → 留出段晋级 0 个）。
 *   所以形态量**不许**直接进排序；要进，先在这里把判据与冻结日写死，此后只认**冻结日之后的新样本**。
 *
 * 由来（2026-10-04，用户点名「按顺序做 P0 至 P3」）：
 *   P0 给 `cyq_bars_long.js` 补了逐日峰位 `pk`；P2 的 `tools/cyq_peak_migrate.js` 第一次量出
 *   「峰位相对价格的迁移」与「90% 集中度的收敛速度」。**本文件把那次量出来的假设冻住**，
 *   避免"看完读数再改判据"。
 *
 * 冻结时的读数（全部可复算，命令见 VERIFY；口径 = 次日开盘入场、H 日收盘出场、扣 0.30%、
 *   池内超额**再去掉"有筹码长历史的票"当天的等权漂移** —— 不减这一项会被覆盖面偏移染色）：
 *   面板 640 天 × 974 只 / 614 个交易日（训练 429 · 留出 185）/ 样本 595,768 条。
 *   | 形态量 | 训练段（H=5） | 留出段 | 判定 |
 *   |---|---|---|---|
 *   | 快速发散（k 升 ≥0.10pp/日） | 去均值 **+0.44%**，日级 t 8.31，**非重叠 t 3.57**（n 153,509） | 去均值 **+0.50%**，非重叠 t **1.89**（185 天 / 37 窗） | **方向同号、量级不退，但 |t| < 2 ⇒ 未过** |
 *   | 峰位大幅上移（raw ≥ +5%） | 去均值 +0.31%，非重叠 t **1.38** | +0.03%，t 0.03 | 训练段都没到 2 ⇒ **不够格** |
 *   | 快速收敛（k 降 ≥0.10pp/日） | 去均值 −0.02%，非重叠 t −0.38 | −0.06%，t 0.06 | 不成立 |
 *   秩相关（去均值）：raw @H=5 训练 +0.045 / 留出 +0.002；收敛速度 −0.023 / −0.026。
 *   ⇒ **没有任何一条同时满足"训练段与非重叠 |t| ≥ 2 + 留出段同号且 ≥12 窗"**，
 *     所以这里的 `status` 一律是"待新样本"，**不是**"可以进排序了"。
 *
 * ⚠ 诚实声明（与 `picks_reverse.js` 同一条口径）：候选与阈值**是在同一段面板上发现的**
 *   （"哪几档分得开"这个观察来自这 640 天）⇒ 留出段只能算"同段内的后 30%"，
 *   真正干净的检验只能靠**冻结日之后的新样本**（每日收盘链会追加，攒够窗口自动可判）。
 * ==========================================================================*/
"use strict";

const FROZEN_AT = "2026-10-04";
const HORIZON = 5;                 /* 主口径：5 日（P2 的默认档；实测 1/3/10 日同号但不更强） */
const SECONDARY = [1, 3, 10];

/* 判据：与 `CFG.WALKFORWARD` / `gate_candidates.CRITERIA` 同一套（"冻结日之后的纯新样本"）。 */
const MIN_WINDOWS = 12, MIN_TINDEP = 2;
const CRITERIA = "冻结日之后的**纯新样本**（不含 " + FROZEN_AT + " 及更早）：去均值超额 > 0 ∧ " +
  "非重叠窗口 ≥ " + MIN_WINDOWS + " ∧ 两半段同号 ∧ 非重叠 |t| ≥ " + MIN_TINDEP;

const VERIFY = "node --max-old-space-size=8192 tools/cyq_shape_eval.js" +
  "（唯一实现 = tools/cyq_peak_migrate.js --json 的同一份统计；按 frozenAt **只取之后的交易日**切片）";

const CHIP_SHAPE_CANDIDATES = [
  {
    key: "cyqDivFast", label: "筹码快速发散（90% 集中度升 ≥0.10pp/日）",
    kind: "descriptive-flag", frozenAt: FROZEN_AT, horizon: HORIZON,
    flag: "div_fast", signDesign: 1, dir: 1,
    frozenReads: {
      train: { meanDm: 0.44, dailyTDm: 8.31, indepTDm: 3.57, n: 153509, days: 429 },
      hold: { meanDm: 0.50, indepTDm: 1.89, n: null, days: 185, indepWindows: 37 },
      spearman: { train: -0.023, hold: -0.026 }
    },
    criteria: CRITERIA,
    status: "待新样本（训练段过、留出段 |t| 1.89 < 2）",
    repro: "**跨形态复现 5/6**（2026-10-05 联合判读）：单峰密集 +0.60/t 3.4、单峰发散 +0.39/t 1.8、" +
      "双峰密集 +0.17、双峰发散 +0.53/t 2.0、多峰密集 +0.40/t 1.9、多峰发散 −0.08 ⇒ " +
      "**不是某一批股票的特性**（这条比单看一档更有说服力，但它改不了留出段 1.89 的结论）。",
    why: "训练段（H=5）去均值 +0.44%、日级 t 8.31、**非重叠 t 3.57** ⇒ 过①的训练段那一半；" +
      "留出段 +0.50% 同号、37 个非重叠窗口（≥12）但非重叠 t **1.89 < 2** ⇒ 按预注册**未过**。" +
      "⚠ 距门槛只差 0.11 ⇒ 最容易犯的错就是「差一点就算过」；差一点就是没过（本仓纪律）。" +
      "⚠ 收敛/发散是**描述量**：它不是「筹码在集中所以要涨」，而是「筹码分布正在快速变宽」这个状态与" +
      "「后续 5 日相对同批票偏强」同现 —— 因果未证，只作候选。",
    verify: VERIFY,
    note: "默认一行未动；没有任何生产路径读它。"
  },
  {
    key: "cyqPeakUpStrong", label: "峰位大幅上移（峰位 20 日涨幅 − 价格 20 日涨幅 ≥ +5%）",
    kind: "descriptive-flag", frozenAt: FROZEN_AT, horizon: HORIZON,
    flag: "raw_up_strong", signDesign: 1, dir: 1,
    frozenReads: {
      train: { meanDm: 0.31, dailyTDm: 3.74, indepTDm: 1.38, n: 187872, days: 429 },
      hold: { meanDm: 0.03, indepTDm: 0.03, days: 185, indepWindows: 37 },
      spearman: { train: 0.045, hold: 0.002 }
    },
    criteria: CRITERIA,
    status: "不够格（训练段非重叠 |t| 1.38 < 2）",
    why: "训练段去均值 +0.31%、日级 t 3.74 **但非重叠 t 只有 1.38** ⇒ 连①都没过；留出段 +0.03%（t 0.03）" +
      "⇒ 方向还在但量级消失。登记它的意义是**反面教材**：日级 t 看着漂亮（3.74）会被当成显著，" +
      "而本仓的判据一直是非重叠 t（重叠窗口会把 t 抬高数倍）。",
    verify: VERIFY,
    note: "默认一行未动；没有任何生产路径读它。"
  },
  {
    key: "cyqConvFast", label: "筹码快速收敛（90% 集中度降 ≥0.10pp/日）",
    kind: "descriptive-flag", frozenAt: FROZEN_AT, horizon: HORIZON,
    flag: "conv_fast", signDesign: -1, dir: -1,
    frozenReads: {
      train: { meanDm: -0.02, dailyTDm: -0.32, indepTDm: -0.38, n: 120542, days: 429 },
      hold: { meanDm: -0.06, indepTDm: 0.06, days: 185, indepWindows: 37 },
      spearman: { train: -0.023, hold: -0.026 }
    },
    criteria: CRITERIA,
    status: "不成立（两段都不显著、留出段反号）",
    why: "训练段去均值 −0.02%（t −0.38）、留出段 −0.06%（t 0.06）⇒ **方向都不稳定**，" +
      "连「有迹象」都算不上。登记它是为了堵住一个常见误解：「筹码在收敛」在**这段数据上**既不是好也不是坏。",
    verify: VERIFY,
    note: "默认一行未动；没有任何生产路径读它。"
  }
];

/* 复核用的小工具（唯一实现仍在 tools/cyq_peak_migrate.js；这里只给读法，不重算） */
/* ★ 2026-10-05 追加：**形态 × 迁移**的联合判读（同一个工具，`③b` 那一节）。
 * 第一版做法（6 形态 × 7 迁移 = 42 格，每格减全样本均值）**被判为方法错误并废弃**：
 *   形态是**一次截面标签**（今天的 974 只各一个、跨越整个历史面板）⇒ 42 格是**重叠的股票子集**，
 *   减全样本均值等于在比较"不同股票篮子"，t 值不可读。正确做法是**按形态分区**：
 *   在每个形态**内部**看各迁移档相对**该形态当天截面均值**的偏离，判据是**跨 6 个形态复现**。
 * 实测（H=5，974 只 / 595,768 条记录）：
 *   · **快速发散**：6 个形态里 **5 个同号**（单峰密集 +0.60/t 3.4、单峰发散 +0.39/t 1.8、
 *     双峰密集 +0.17、双峰发散 +0.53/t 2.0、多峰密集 +0.40/t 1.9，仅多峰发散 −0.08）⇒ 复现性强；
 *   · **峰位大幅上移**：6/6 同号（+0.13 ~ +0.54，t 都 <2）⇒ 方向一致但强度不足；
 *   · 峰位持平/下移：同号 ≤2 个 ⇒ **不成立**。
 *   ⇒ "快速发散"是目前唯一**跨形态复现**的形态×迁移读数；但它在本轮预注册里
 *     留出段非重叠 t **1.89 < 2** ⇒ **仍未过**，`cyqDivFast` 的状态不变，只是多了一条稳健性证据。 */
function criteriaOf(CFG) {
  const PR = (CFG && CFG.PROMOTION) || {};
  return {
    train: "① 训练段：非重叠 |t| ≥ " + (PR.minTIndep == null ? MIN_TINDEP : PR.minTIndep) + " ∧ 两半段同号",
    holdout: "② 留出段：去均值 > 0 ∧ 非重叠窗口 ≥ " + (PR.minWindows == null ? MIN_WINDOWS : PR.minWindows) +
      " ∧ 非重叠 |t| ≥ " + (PR.minTIndep == null ? MIN_TINDEP : PR.minTIndep) + " ∧ 两半段同号",
    cost: "③ 已扣往返成本 " + (CFG && CFG.roundTripCostPct != null ? CFG.roundTripCostPct : 0.3) + "%",
    note: "主口径 " + HORIZON + " 日；其它期限只作披露。**训练段选人、留出段判定**；两段同源 ⇒ 干净检验只能靠冻结日之后的新样本。"
  };
}

module.exports = { CHIP_SHAPE_CANDIDATES, FROZEN_AT, HORIZON, SECONDARY, MIN_WINDOWS, MIN_TINDEP, CRITERIA, VERIFY, criteriaOf };
