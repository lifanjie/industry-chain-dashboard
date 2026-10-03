/* =============================================================================
 * combo_formulas.js — **组合与权重公式**（阶段 C）
 *
 * 要解决的问题：现行合成是**等权**（`picks_panel.screenPortfolio` / `picks_factors.compositeIC`，
 * 注释写明"加权需要依据，这段数据上没有"），而等权合成 11 分量**已实测两半段反号**
 * （`PICKS.icScreen.portfolio`：1/3/5 日 −0.01/−0.04/+0.05%，`bothPositive` 全 false）。
 * 本模块把"依据"补上：**权重只从训练段的 IC 来**，再到留出段上评 —— 这样权重里不含未来信息。
 *
 * ★ 四条红线：
 *   ① **权重只能用训练段**算。用全样本 IC 定权再"留出检验"就是自己给自己判卷
 *      （`promotionCheck` 的第一版正是栽在这里，见其源码注释）。
 *   ② **不许翻符号**：`sign` 为负的因子（IC 与设计方向相反）**权重记 0**，不是记负数 ——
 *      给负权重等于在同一段数据上把方向反过来用，那是二次假设。
 *   ③ **不做权重网格**：没有任何"哪个因子更重要"的自由参数可调；权重 = |IC| 归一化。
 *   ④ **不另写组合层评估**：加权之后仍然走 `picks_panel.screenPortfolio`（本轮为它加了可选
 *      `weights` 入参，默认路径逐字不变 ⇒ 数据包里既有读数不会漂）。
 *
 * ⚠ `residWeights` 的措辞红线：它是**用「正交化增量 IC」给原始因子定权**，**不是**把残差相加。
 *   两者不是一回事，标签与结论文本都必须写清，免得被读成"已经做了残差合成"。
 * ==========================================================================*/
"use strict";

const PRE_REG = {
  split: "权重在**训练段**算（四关也只在训练段跑），组合层**只在留出段**评；" +
    "留出段长度 = max(CFG.PROMOTION.minHoldoutDays, minWindows × 该期限)，切分点不看结果",
  criteria: "① 留出段组合层净超额 > 0 ∧ ② 非重叠窗口 ≥ 12 ∧ ③ 非重叠 |t| ≥ 2 " +
    "∧ ④ 留出段两半段同为正 ∧ ⑤ 优于现行等权对照",
  forbidden: "不许用全样本 IC 定权；不许给方向相反的因子负权重；不许对权重做网格搜索；" +
    "不许为通过判据而改动 CFG.PROMOTION",
  note: "本模块只出权重；**加权的合成要不要进数据包/默认，需要一次人工提交**。"
};

const isNum = v => v != null && isFinite(v);

/* 训练段 IC 图 → 权重。`byKey[key].byH[h]` 的形状来自 `picks_factors.factorIC`。
 * 入选条件（合取，与四关同源）：两半段同号 ∧ 与设计方向一致 ∧ |t| ≥ minT ∧ |edge| ≥ 成本。
 * 权重 = |IC|（**非负**）；一个都不入选 ⇒ 明确报错，而不是退回等权（那会让"没依据"看起来像"有依据"）。 */
function icWeights(byKey, opt) {
  const o = opt || {};
  const h = o.h || 3, minT = o.minT == null ? 2 : o.minT, minEdge = o.minEdge == null ? 0.3 : o.minEdge;
  const picked = [], skipped = [];
  Object.keys(byKey || {}).forEach(k => {
    const f = byKey[k], b = f && f.byH ? f.byH[h] : null;
    if (!b) { skipped.push({ key: k, why: "该期限无 IC" }); return; }
    if (!isNum(b.ic)) { skipped.push({ key: k, why: "IC 非数" }); return; }
    if (b.sameSign !== true) { skipped.push({ key: k, why: "两半段反号（不稳定）" }); return; }
    if (b.aligned !== true) { skipped.push({ key: k, why: "与设计方向不一致（**不翻符号**）" }); return; }
    if (!(isNum(b.t) && Math.abs(b.t) >= minT)) { skipped.push({ key: k, why: "|t| < " + minT }); return; }
    if (!(isNum(b.edge) && Math.abs(b.edge) >= minEdge)) { skipped.push({ key: k, why: "|有效价差| < 成本 " + minEdge + "%" }); return; }
    picked.push({ key: k, label: f.label || k, ic: b.ic, t: b.t, edge: b.edge, raw: Math.abs(b.ic) });
  });
  if (!picked.length) {
    return { h: h, error: "训练段没有任何分量同时满足「两半段同号 ∧ 方向对 ∧ |t|≥" + minT +
      " ∧ |edge|≥" + minEdge + "%」⇒ **不构造加权合成**（退回等权等于把「没依据」装成「有依据」）",
      skipped: skipped, picks: [] };
  }
  const sum = picked.reduce((a, x) => a + x.raw, 0);
  const weights = {};
  picked.forEach(x => { weights[x.key] = x.raw / sum; });
  return { h: h, minT: minT, minEdge: minEdge, picks: picked.map(x => ({
    key: x.key, label: x.label, ic: x.ic, t: x.t, edge: x.edge, w: Math.round(x.raw / sum * 10000) / 10000 })),
    weights: weights, n: picked.length, skipped: skipped,
    note: "权重 = |IC| 归一化（训练段）；方向相反的因子**记 0 而不是负权重**（见文件头红线 ②）。" };
}

/* 用「正交化增量 IC」定权：入选条件换成**残差列**（`tResid` / `residAligned` / `residSameSign`），
 * 权重 = |icResid|。⚠ 这是**给原始因子按增量强度定权**，不是残差相加 —— 措辞不许混。 */
function residWeights(byKey, opt) {
  const o = opt || {};
  const h = o.h || 3, minT = o.minT == null ? 2 : o.minT;
  const picked = [], skipped = [];
  Object.keys(byKey || {}).forEach(k => {
    const f = byKey[k], b = f && f.byH ? f.byH[h] : null;
    if (!b) { skipped.push({ key: k, why: "该期限无 IC" }); return; }
    if (!isNum(b.icResid)) { skipped.push({ key: k, why: "未报正交化增量（缺 residOn）" }); return; }
    if (b.residSameSign !== true) { skipped.push({ key: k, why: "残差两半段反号" }); return; }
    if (b.residAligned !== true) { skipped.push({ key: k, why: "残差与设计方向不一致" }); return; }
    if (!(isNum(b.tResid) && Math.abs(b.tResid) >= minT)) { skipped.push({ key: k, why: "残差 |t| < " + minT }); return; }
    picked.push({ key: k, label: f.label || k, icResid: b.icResid, tResid: b.tResid, on: b.residLabel || b.residOn, raw: Math.abs(b.icResid) });
  });
  if (!picked.length) {
    return { h: h, error: "训练段没有任何分量在**正交化之后**仍满足「两半段同号 ∧ 方向对 ∧ |t|≥" + minT +
      "」⇒ 不构造增量加权合成", skipped: skipped, picks: [] };
  }
  const sum = picked.reduce((a, x) => a + x.raw, 0);
  const weights = {};
  picked.forEach(x => { weights[x.key] = x.raw / sum; });
  return { h: h, minT: minT, picks: picked.map(x => ({
    key: x.key, label: x.label, icResid: x.icResid, tResid: x.tResid, on: x.on, w: Math.round(x.raw / sum * 10000) / 10000 })),
    weights: weights, n: picked.length, skipped: skipped,
    caveat: "★ 这是「按**正交化增量** IC 给**原始因子**定权」，**不是**把残差相加做合成 ——" +
      "后者要在 `screenPortfolio` 里逐日残差化，本轮**没做**（避免第二套口径）。" };
}

/* 自证：合成 IC 图。不依赖任何生成数据。 */
function selftest() {
  const cases = [];
  const mk = (o) => ({ label: o.label || "F", sign: o.sign == null ? 1 : o.sign, byH: { 3: o.b } });
  /* ⚠ `good.edge` 必须**高于**往返成本 0.30% —— 这不是随手取的数：全库最强候选
   *   「距MA60偏离@5日」的 edge 只有 **0.24%**（`PICKS.icScreen.promising`），
   *   它会在 minEdge 那一关被挡下，这正是"IC 强但盖不住成本"的实测形态。 */
  const good = { ic: -0.05, t: -6, sameSign: true, aligned: true, edge: 0.35 };
  const weakT = { ic: -0.05, t: -1.2, sameSign: true, aligned: true, edge: 0.24 };
  const flipped = { ic: 0.05, t: 6, sameSign: true, aligned: false, edge: 0.24 };
  const unstable = { ic: 0.05, t: 6, sameSign: false, aligned: true, edge: 0.24 };
  const smallEdge = { ic: -0.05, t: -6, sameSign: true, aligned: true, edge: 0.05 };
  const byKey = {
    x_good: mk({ b: good }), x_good2: mk({ b: good }),
    x_weakT: mk({ b: weakT }), x_flipped: mk({ b: flipped }),
    x_unstable: mk({ b: unstable }), x_smallEdge: mk({ b: smallEdge })
  };
  const r = icWeights(byKey, { h: 3 });
  cases.push(["只有满足合取的分量入选", r.n === 2]);
  cases.push(["权重合计 = 1", Math.abs(r.picks.reduce((a, x) => a + x.w, 0) - 1) < 1e-6]);
  cases.push(["权重**非负**（方向相反的记 0，不是负权重）", r.picks.every(x => x.w > 0) && r.weights.x_flipped === undefined]);
  cases.push(["两半段反号 / 方向错 / t 不足 / 价差不足 全部被挡", r.skipped.length === 4]);
  cases.push(["入选权重按 |IC| 平分（两条 ICM 相同 ⇒ 各 0.5）",
    Math.abs(r.weights.x_good - 0.5) < 1e-6 && Math.abs(r.weights.x_good2 - 0.5) < 1e-6]);
  const none = icWeights({ x_flipped: mk({ b: flipped }) }, { h: 3 });
  cases.push(["一个都不入选 ⇒ 明确报错（不悄悄退回等权）", !!none.error && !none.weights]);
  const noneH = icWeights(byKey, { h: 20 });
  cases.push(["该期限没有 IC 读数 ⇒ 报错而不是空权重", !!noneH.error]);

  /* 残差加权：只有报了 residOn 的分量才有 icResid */
  const rk = {
    x_cyqW: mk({ b: Object.assign({}, good, { corrWith: 0.9, icResid: 0.02, tResid: 2.5, residSameSign: true, residAligned: true }) }),
    x_noresid: mk({ b: good })
  };
  const rr = residWeights(rk, { h: 3 });
  cases.push(["残差加权只收「报了正交化增量」的分量", rr.n === 1 && rr.picks[0].key === "x_cyqW"]);
  cases.push(["残差权重合计 = 1", Math.abs(rr.picks[0].w - 1) < 1e-6]);
  cases.push(["措辞红线：必须写明不是残差相加", /不是.*残差相加/.test(rr.caveat || "")]);
  return cases;
}

module.exports = { PRE_REG, icWeights, residWeights, selftest };
