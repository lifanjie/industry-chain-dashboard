/* =============================================================================
 * picks_regime.js — 市场状态 / 风格口径 / 量能档位建议（P2 从 picks_core.js 拆出）
 *
 * 为什么单独成模块：这三段是**措辞口径**，与选股算法无关 —— 它们的价值在于"同一件事只有
 * 一套说法"。`breadthVerdict` 给宽度档位、`styleVerdict` 给两个口径冲突时的裁决、
 * `regimeAdviceOf` 把 `CFG.REGIME_ADVICE` 落到某一天上（★ 用 t−1 的量能状态，见函数内注释）。
 * 放在 6600 行的 picks_core 里，改措辞要在算法堆里翻；拆出来后改动面一目了然。
 *
 * ★ 依赖方向：本模块**不 require picks_core** —— 配置由宿主注入（否则会成环：
 *   picks_core → picks_regime → picks_core，Node 的循环 require 在"顶层就取属性"时会拿到
 *   半成品 exports，而且是静默的）。所以：`require("./picks_regime.js").init(CFG)`。
 *   ⚠ 注入的是**对象本身**，不是拷贝 —— CFG 的派生字段（如 `CFG.MAX2`）在运行期才算出来，
 *     拷贝会让两边各持一份、重新长出"同一件事两种说法"。
 *
 * 用法（picks_core 里）：`const Regime = require("./picks_regime.js"); Regime.init(CFG);`
 * ==========================================================================*/
"use strict";

/* 宿主注入的配置对象（原 `CFG`）。未注入就调用会立刻抛错 —— 比"读到 undefined 后静默给默认值"好。 */
let CFG = null;
function init(cfg) {
  if (!cfg || typeof cfg !== "object") throw new Error("picks_regime.init 需要 CFG 对象（不能为空/拷贝）");
  CFG = cfg;
  return module.exports;
}
const need = () => { if (!CFG) throw new Error("picks_regime 未 init：请先 require(\"./picks_regime.js\").init(CFG)"); return CFG; };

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

/* 口径冲突判定（2026-09-24 外审 E5）：两个**独立**口径方向相反时，结论只能是"未定"。
 * 为什么写成函数：上一次的错法就是"口径相反时挑对自己有利的那个说支持"（确认偏误）。
 * 把它变成一行可复用的判定，任何报告都套用同一把尺子。
 * diffA/diffB：两个口径的"小盘 − 大盘"（或任何同向差值，单位一致即可）。 */
function styleVerdict(diffA, diffB, labelA, labelB) {
  const ok = v => v != null && isFinite(v);
  if (!ok(diffA) || !ok(diffB)) return { agreed: null, verdict: "有一侧不可算 ⇒ **不下结论**", diffA: diffA, diffB: diffB };
  const ag = (diffA > 0 && diffB > 0) || (diffA < 0 && diffB < 0) || (diffA === 0 && diffB === 0);
  return {
    agreed: ag, diffA: diffA, diffB: diffB, labelA: labelA || "口径A", labelB: labelB || "口径B",
    verdict: ag
      ? "两个口径方向一致，可以采信；但仍是**单日**读数，不构成统计结论"
      : "**两个口径方向相反 ⇒ 结论「未定」**，不许挑对自己有利的那个说「支持」"
  };
}

/* 量能档位建议：把 CFG.REGIME_ADVICE 落到"某一天"上。
 * ★ 关键：**用 t−1 的量能状态** —— 当日状态含当日成交量，收盘后才知道，
 *   开盘前拿不到（用当日状态择时 = 操作性前视）。当日状态只作为参考一并返回并标注。 */
function regimeAdviceOf(ctx, dayIdx) {
  const A = need().REGIME_ADVICE || {};
  const at = i => (ctx && ctx.volStateAt && i >= 0) ? (ctx.volStateAt(i) || null) : null;
  const st = at(dayIdx - 1);
  const ev = (A.evidence && A.evidence.byLagState) ? A.evidence.byLagState[st] : null;
  return {
    enabled: A.enabled !== false,
    basis: A.basis || "prevDay",
    basisNote: A.basisNote || "",
    dayIdx: dayIdx, prevDayIdx: dayIdx - 1,
    statePrev: st,                                  // ★ 决策口径：前一交易日
    stateToday: at(dayIdx),                         // 仅参考：当日收盘后才成立
    todayKnownOnlyAfterClose: true,
    advice: (A.byState || {})[st] || (A.byState || {}).未知 || "",
    evidence: ev || null,
    gateNote: (A.evidence && A.evidence.gate) || "",
    marketDirFiveDay: (A.evidence && A.evidence.marketDirByState && A.evidence.marketDirByState[st] != null)
      ? A.evidence.marketDirByState[st] : null,
    note: A.note || ""
  };
}

module.exports = { init, breadthVerdict, styleVerdict, regimeAdviceOf };
