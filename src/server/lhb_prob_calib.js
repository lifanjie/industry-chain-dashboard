/* =============================================================================
 * lhb_prob_calib.js — 次日概率的**输出层校准**（全局 Platt / 温度）唯一实现
 *   ★ 2026-12-01（v7 预注册：docs/lhb_prob_v7_prereg.md，先写后跑）
 *
 * 为什么需要它：现行 12 列逻辑回归在当前滑动窗口上的分桶偏差是**系统性过扩散**
 *   （低分组低估、高分组高估：`N|3-6%` −14.1pp / `Y|thin` +15.4pp），ECE 6.34% > 门禁 5%。
 *   v6 的**分组** Platt 把 ECE 压到 1.86%，但它自己的分组偏差线未过；本模块只做**全局**二参数校准。
 *
 * 纪律：
 *   ① 纯函数、无 IO、无随机（同输入两次必须逐位一致）；
 *   ② L2 先验向 (1,0)（不校准），样本 < MIN_N 或不可识别 ⇒ **恒等**（不猜）；
 *   ③ a 夹 [0.3,3]、b 夹 [−1,1] —— 极值只在数学上可达，不许把曲线拉成阶跃；
 *   ④ 拟合只用**训练段内层**（调用方负责切分），hold 段只评一次。
 * ==========================================================================*/
"use strict";
const L2 = 1, MIN_N = 200, A_MIN = 0.3, A_MAX = 3, B_MIN = -1, B_MAX = 1;

function sig(x) { return 1 / (1 + Math.exp(-x)); }
/** 概率 → logit（夹到 1e-6，避免 ±Infinity） */
function logit(p) { const q = Math.min(1 - 1e-6, Math.max(1e-6, +p)); return Math.log(q / (1 - q)); }

/**
 * 拟合 `p' = sigmoid(a·eta + b)`。
 * @param {Array<{eta:number,y:0|1}>} rows 每个元素是一条**样本外**预测（eta）与它的标签
 * @param {{l2?:number, minN?:number}} [o]
 * @returns {{a:number,b:number,n:number}} 不可拟合时返回恒等 `{a:1,b:0,n}`
 */
function fitPlatt(rows, o) {
  const c = o || {}, l2 = c.l2 == null ? L2 : c.l2, n = (rows || []).length;
  let a = 1, b = 0;
  const list = (rows || []).filter(r => r && isFinite(r.eta) && (r.y === 0 || r.y === 1));
  if (list.length < (c.minN == null ? MIN_N : c.minN)) return { a: a, b: b, n: list.length };
  for (let it = 0; it < 25; it++) {
    let ga = l2 * (a - 1), gb = l2 * b, haa = l2, hbb = l2, hab = 0;
    list.forEach(r => { const p = sig(a * r.eta + b), w = Math.max(p * (1 - p), 1e-6), d = p - r.y;
      ga += d * r.eta; gb += d; haa += w * r.eta * r.eta; hbb += w; hab += w * r.eta; });
    const det = haa * hbb - hab * hab;
    if (!(Math.abs(det) > 1e-12)) { a = 1; b = 0; break; }
    const da = (hbb * ga - hab * gb) / det, db = (haa * gb - hab * ga) / det;
    a -= da; b -= db;
    if (!isFinite(a) || !isFinite(b)) { a = 1; b = 0; break; }
    if (Math.abs(da) + Math.abs(db) < 1e-8) break;
  }
  return { a: Math.max(A_MIN, Math.min(A_MAX, a)), b: Math.max(B_MIN, Math.min(B_MAX, b)), n: list.length };
}

/** 应用校准：`p' = sigmoid(a·logit(p) + b)`；没有校准（null/坏值）就原样返回。 */
function apply(p, t) {
  if (!t || t.a == null || p == null || !isFinite(+p)) return p;
  return sig(t.a * logit(p) + t.b);
}

module.exports = { fitPlatt, apply, sig, logit, L2, MIN_N, A_MIN, A_MAX, B_MIN, B_MAX };
