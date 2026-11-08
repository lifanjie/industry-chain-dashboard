# H10 预注册：龙虎榜 × 涨停板关联（2026-11-08，**先写后跑**）

> 本文件写在 `tools/lhb_cross_study.js` 与任何 H10 结果之前。判据冻结后不回改。
> H6/H7（`docs/lhb_lhb_prereg.md`）已经跑过：H6 **insufficient**（覆盖 74.4%、pos n=10 vs nonpos n=21、差 −21.4pp），
> H7 **failed**（Brier 改善 +12.6%，但 ECE 6.2pp > 5pp）。H10 **不是重跑**：
> 它换的是「全涨停事件 + 分层控制 + 连续强度」，并明确只做展示层，不改 12 列概率模型。

## 一、样本与切分（冻结）

- 行情：`data/lhb/market_hist.json` 的 `days[].events`（bar 重建涨停事件，字段 `code/name/streak/amount/oneWord`）。
- 龙虎榜：`data/lhb/lhb_hist/YYYYMMDD.json`（东财逐日榜单，字段 `net/orgNet/orgSeats/buy/sell/reasons`）。
- **窗口 = 两者交集，且只取机构字段可用的 220 天**：2024-04-01 ~ 2025-02-28。
  - ⚠ **数据边界（2026-11-08 实测，不是判据调整）**：`lhb_hist` 从 2025-03 起 `orgNet` **全为 0**
    （上游机构明细没抓到），不能当「机构非买」用。若把 376 天全塞进来，hold 的「机构买」n=0 ⇒ 无法判。
    因此有效样本是 220 天；§三 的判据**一个字没动**。
- 事件：当日涨停、`streak ≥ 1`、非 ST / 非北交所（沿用 `market_hist` 的 universe）。
- 目标：**下一交易日仍在涨停池**（`hit ∈ {0,1}`）。
- 切分：**train = 前 276 天，hold = 最后 100 天**（先写死；`--holdout` 仅供自检，不作裁决依据）。

## 二、H10 的分组与特征（冻结）

- `lhb` 四分组：
  - `无榜`：该日该股不在龙虎榜；
  - `机构买`：有榜且 `orgNet > 0`；
  - `机构非买`：有榜且 `orgNet ≤ 0`（含 0/负）；
  - `无机构`：有榜但 `orgNet == null`（有榜无机构数据，**不混进机构非买**）。
- 控制变量：`streakBucket`（1/2/3/4/≥5）× `oneWord`（Y/N）。
- 连续强度（只用于诊断与概率模型）：`orgRatio = orgNet / amount`（`amount` 来自 `market_hist` 事件；缺失 = null）。
- ⚠ 东财这个接口**没有逐营业部游资标签**；只能说「机构净买 / 榜内净买」，不写「游资净买」。

## 三、通过线（先写死）

### H10-A 分组率（机构买 vs 无榜）

1. 留出段 `机构买` n ≥ **50**，`无榜` n ≥ **50**（样本门槛；覆盖率只披露，不设 80% —— H6 的 80% 是「龙头有榜率」，不是全事件覆盖率）；
2. 在 `streak×oneWord` 分层上加权差 **≥ 5pp**（层权重取留出段两组合并后的层样本数）；
3. hold 两半（各 50 天）的分层差**同为正**；
4. 非重叠窗口（每 5 天取 1 天）的差 **|t| ≥ 2**。

### H10-B 概率（四分组 vs 不含龙虎榜）

- 对比：`streak×oneWord×lhb4` 的 Laplace 表 vs **`streak×oneWord`（不含龙虎榜）**；
  精确格 `n<20` 按同一顺序回退（`streak×oneWord` → `streak` → 全局）。
  （H7 的 exact 已经是 `streak×oneWord×lhb` 四分组；H10-B 把「龙虎榜有没有增量」单独问出来，基线换成不含龙虎榜。）
- 判据（全部满足）：
  1. hold **n ≥ 500**；
  2. Brier 改善（相对不含龙虎榜的基线）**≥ 2%**；
  3. ECE **≤ 5pp**；
  4. 两半 Brier 改善**同为正**。
- 任一不满足 ⇒ `failed`；hold n<500 或机构买 n<50 ⇒ `insufficient`。

## 四、落地口径（先写死）

- **通过**：只先把 `cross_eval.json` 挂到 `/api/lhb` 的 `analysis.crossEval` 并展示（分组率 + 状态 + 样本 + 窗口）；
  **不改**现有 12 列 `probV2`。要让龙虎榜进概率模型，必须另写预注册并在同一判据下重跑。
- **未通过**：页面只显示「未验证 / 样本不足」与原因；**不许**把分组率写成「次日概率」，
  **不许**为了好看调阈值/换窗口/删组重跑。
- 无论 pass/fail，页面都必须标注窗口（2024-04~2025-10），与当前 246 天 `hist` **不同源**。

## 五、禁止

- 不在 hold 上调分组边界/阈值；不因不过就换切分重跑；
- 不把 `lhb_hist` 与 `hist` 两个窗口混成一份样本；
- 不手改 `data/lhb/lhb_hist/` 或 `market_hist.json`；
- 不把 H6/H7 的结论改写成 H10 的结论。

## 六、判据命令

```bash
node tools/lhb_cross_study.js --eval --json
node tools/lhb_cross_study.js --eval --apply     # 写 data/lhb/cross_eval.json
node test/test_lhb.js
npm run check
```

## 七、结果（2026-11-08 实测；判据未回改）

- **数据**：**220 天**（2024-04-01 ~ 2025-02-28）/ **14,654 事件**；train **4,888** / hold **9,766**；
  LHB 覆盖 **34.6%**；机构买 **n=689** / 无榜 **n=6,849**。
- **H10-A 分层差（机构买 vs 无榜）**：**0.4pp**（10 层）· 两半 **+4.9pp / −1.3pp** · 非重叠 **t=0.38**（20 天）⇒ **failed**。
- **H10-B 概率（含龙虎榜 vs 不含）**：Brier **0.1875 vs 0.1865**（改善 **−0.5%**）· ECE **7.3pp** · 两半 **−0.8% / −0.2%** ⇒ **failed**。
- **结论**：H10 **failed**。不落地入模、不写成次日概率；页面只展示「未验证」与上述数字。
- **边界**：2025-03 起 `lhb_hist` 的 `orgNet` 全为 0（上游机构明细缺失），有效窗口只有 220 天；
  与当前 246 天 `hist` **不同源**，不能冒充「今日概率」。
- **复现**：`node tools/lhb_cross_study.js --eval --json`（只读）；`--apply` 写 `data/lhb/cross_eval.json`。
