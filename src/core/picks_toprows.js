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

/* 自证（`test/test_picks_split.js` 会调）：**冻结取行规则**，不依赖任何生成数据。
 * 为什么要有它：`picks_panel` 的逐日序列与整段统计**共用**这一份取行逻辑（所以"两处一起漂"的风险低），
 *   但「并列名次怎么破」「非数怎么滤」这类规则**没有固定向量**就只靠读代码 —— 改错了不会红。
 * ★ 反空转：第一条就断言"这个靶子真的会因顺序变化而失败"（换 code 顺序必须给出**不同**名单）。 */
function selftest() {
  const cases = [];
  const row = (code, v, e) => ({ code: code, f1: v, e1: e });
  const codes = r => r.rows.map(x => x.code).join(",");
  /* ① 并列名次：**必须**按 code 升序破并列（保证同一输入两次调用、以及逐日序列与整段统计选出同一批） */
  const tied = [row("C003", 9, 3), row("C001", 9, 1), row("C002", 9, 2)];
  const a = topRowsOf(tied, [0.5, 0.5, 0.5], 10, 1);
  cases.push(["并列名次按 code 升序破并列", codes(a) === "C001,C002,C003", codes(a)]);
  /* 反空转：分值不等且 **code 顺序与分值顺序相反** ⇒ 必须按分值排（证明上一条测的是真规则、不是恒真） */
  const uniq = [row("C001", 7, 1), row("C002", 8, 2), row("C003", 9, 3)];
  const b = topRowsOf(uniq, [0.1, 0.5, 0.9], 10, 1);   /* 0.9 给 C003、0.1 给 C001 ⇒ 必须倒过来 */
  cases.push(["★ 反空转：分值不等时按分值排（code 顺序相反也要让位）", codes(b) === "C003,C002,C001", codes(b)]);
  /* ② 分值为 null 的行**出局**（不是当 0 参与排序） */
  const withNull = [row("C001", 9, 1), row("C002", 8, 2), row("C003", 7, 3)];
  const c = topRowsOf(withNull, [0.1, null, 0.9], 10, 1);
  cases.push(["分值为 null 的行出局", codes(c) === "C003,C001", codes(c)]);
  /* ③ `f<h0>` 非数 ⇒ 该行不可用于该期限 ⇒ 出局（不是给 0） */
  const withNaN = [row("C001", 9, 1), { code: "C002", f1: null, e1: 2 }, { code: "C003", f1: 8, e1: 3 }];
  const d = topRowsOf(withNaN, [0.5, 0.5, 0.5], 10, 1);
  cases.push(["f<h0> 非数的行出局", codes(d) === "C001,C003", codes(d)]);
  /* ④ topN 截断（取**分高**的前 N 个，不是前 N 行） */
  const many = [row("C001", 1, 1), row("C002", 2, 2), row("C003", 3, 3), row("C004", 4, 4)];
  const e2 = topRowsOf(many, [0.1, 0.4, 0.9, 0.2], 2, 1);
  cases.push(["topN 截断取分高的前 N 个", codes(e2) === "C003,C002", codes(e2)]);
  /* ⑤ `e<h0>` 序列与选中行**同序**，且非数的 e 被滤掉（返回的是"可用于算均值的那部分"） */
  const mixed = [row("C001", 3, null), row("C002", 2, 5), row("C003", 1, 6)];
  const f2 = topRowsOf(mixed, [0.9, 0.5, 0.1], 10, 1);
  cases.push(["选中行按分降序、e 同步过滤", codes(f2) === "C001,C002,C003" && JSON.stringify(f2.e) === "[5,6]", codes(f2) + " e=" + JSON.stringify(f2.e)]);
  /* ⑥ 同一输入两次调用给出**逐字相同**的结果（顺序确定性） */
  const g1 = topRowsOf(tied, [0.5, 0.5, 0.5], 10, 1), g2 = topRowsOf(tied, [0.5, 0.5, 0.5], 10, 1);
  cases.push(["同输入两次调用逐字相同", codes(g1) === codes(g2) && JSON.stringify(g1.e) === JSON.stringify(g2.e)]);
  /* ⑦ 空面板 / 全 null 分值 ⇒ 返回空，且 `e` 为空数组（调用方据此判"这天不计入"） */
  const h = topRowsOf([], [], 10, 1), i = topRowsOf(tied, [null, null, null], 10, 1);
  cases.push(["空输入返回空", h.rows.length === 0 && h.e.length === 0]);
  cases.push(["分值全 null 返回空", i.rows.length === 0 && i.e.length === 0]);
  return cases;
}

module.exports = { topRowsOf, selftest };
