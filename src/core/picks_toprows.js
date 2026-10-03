/* =============================================================================
 * picks_toprows.js — 「按合成分取当日 top-N」的**唯一实现**（P2 纪律的延续：不留两份取行逻辑）
 *
 * 为什么单独成模块：`picks_panel.screenPortfolio` 的**逐日序列**与**整段统计**过去各写了一遍
 *   `rows.map(...).filter(...).sort(...).slice(0, topN)` —— 两份取行逻辑，任何一处改排序规则
 *   （并列名次的 tie-break）就会让"报出来的均值"与"别处按同一序列复算的均值"分叉。
 *   2026-10-03 抽出来时顺手把 `screenPortfolio` 的两处合一（**代码净减**），并且它是
 *   `formulas_eval --stage=combo` 那条判据 ③ 口径对拍的抽稀序列所依赖的那一份。
 *
 * ★ 契约（三条，与消费方逐字对齐）：
 *   ① 候选池 = `rows` 里 **score 非 null** 且 **`f<h0>` 是有限数**的行 —— 与 `screenPortfolio`
 *      历史行为逐位一致（`f<h0>` 是"能不能评估最短前瞻"的门槛，`e<h>` 另有非空判断）。
 *   ② 排序 = **score 降序**，同分时按 `code` 升序（`b.s - a.s || (a.code < b.code ? -1 : 1)`）。
 *      ⚠ tie-break 必须是**确定的**：不稳定排序会让同一天两次调用选出不同名单。
 *   ③ 返回值是 `{ rows, e }`：`rows` = 选中的行，`e` = 这些行在 `h0` 上的池内超额
 *      （已过滤掉非数），选不满 3 行时 `e` 长度为 0 ⇒ **调用方据此判"这天不计入"**。
 *
 * 注入面：**零**（纯函数，不 require 任何同层模块）。
 * ==========================================================================*/
"use strict";

const isNum = v => v != null && isFinite(v);

/** 当日 top-N 选行 + 其 `e<h0>` 序列。`sc` 是与 `rows` 同长的分数组（null = 该行不可用）。 */
function topRowsOf(rows, sc, topN, h0) {
  const cand = [];
  for (let i = 0; i < rows.length; i++) {
    const s = sc ? sc[i] : null;
    if (s == null) continue;
    if (!isNum(rows[i]["f" + h0])) continue;
    cand.push({ r: rows[i], s: s });
  }
  cand.sort((a, b) => (b.s - a.s) || (a.r.code < b.r.code ? -1 : 1));
  const top = cand.slice(0, topN);
  return { rows: top.map(x => x.r), e: top.map(x => x.r["e" + h0]).filter(isNum) };
}

module.exports = { topRowsOf };
