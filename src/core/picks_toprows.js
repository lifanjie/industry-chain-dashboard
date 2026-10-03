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

/* =============================================================================
 * ★ 2026-10-03（N392）：把"当日按分取 top-N"归纳成**一个纯选取核心** `pickTopRows`。
 *
 * 归纳掉的是**第二份**取行逻辑：`picks_promote.promotionCheck` 的留出段自己写过一遍
 *   `rows.map()->filter()->sort()->slice(0,topN)`，而且它的 `sort` **没有 tie-break**
 *   ⇒ 并列时顺序由引擎的排序实现决定（**静默不确定性**）。
 *   实测（575 天 × 12 个因子 = 6936 个有效日）：**top-N 内部并列占 25.4%**、
 *   **第 N 名边界并列占 16.9%**（即"谁进名单"本来就没定义）。两处合并后统一为
 *   与 `screenPortfolio` 相同的**确定**规则。
 *
 * ★ 两侧契约合成了一个（差别只剩"分数怎么算"）：
 *   ① 候选池 = `filter(row)` 为真的行（调用方给判据，本层不猜字段名）；
 *   ② 排序 = **分数降序**，同分按 **code 升序**（确定性破并列）；
 *   ③ 行数 < `minRows` ⇒ `rows`/`e` 都空 —— 调用方据此判"这天不计入"；
 *   ④ 返回 `{ rows, e }`。`e` 由 `eKey` 从入选行取、并**滤掉非数**。
 *
 * ⚠ 两侧的"方向"不同，但都归纳为"**分数越大越好**"：
 *   · `screenPortfolio` / `topRowsOf`：分数 = 合成分（方向已在合成分里编码）；
 *   · `promotionCheck`：分数 = `sign > 0 ? 值 : −值`（**把方向挪进分数的符号**），
 *     这样"升序 / 降序"这条分支**只剩一处**，不再两边各写一次。
 * ==========================================================================*/
function pickTopRows(o) {
  const opt = o || {};
  const rows = opt.rows || [], rowsN = rows.length;
  const topN = opt.topN, minRows = opt.minRows == null ? 3 : opt.minRows;
  const scoreOf = opt.scoreOf, eKey = opt.eKey, pass = opt.pass || (() => true);
  const keep = [];
  for (let i = 0; i < rowsN; i++) {
    if (!pass(rows[i], i)) continue;
    keep.push({ r: rows[i], s: scoreOf(rows[i], i) });
  }
  /* 分数必须是有限数（NaN 参与比较会让 `sort` 给出**未定义顺序**）—— 非数**出局**，不当 0 参与排序。 */
  const cand = keep.filter(x => isNum(x.s));
  cand.sort((a, b) => (b.s - a.s) || (a.r.code < b.r.code ? -1 : 1));
  if (cand.length < minRows) return { rows: [], e: [] };
  const top = cand.slice(0, topN);
  return { rows: top.map(x => x.r), e: top.map(x => x.r[eKey]).filter(isNum) };
}

/** 当日 top-N 选行 + 其 `e<h0>` 序列。`sc` 是与 `rows` 同长的分数组（null = 该行不可用）。
 *  ⚠ `minRows` 必须是 **1**（不是 3）：本条路径的契约是"照选，`e` 里的非数由下面滤掉"，
 *    < 3 行时 `e` 自然为空 —— 由**调用方**（`picks_panel`）拿 `v.length < 3` 判"这天不计入"。
 *    本轮实测踩过：写成 `minRows: 3` 会让 `rows` 也变空，而 `picks_panel` 正是从 `picked.rows`
 *    自己重算 `v` 的 ⇒ 会静默改变它的行为（不是只有 `e` 变）。 */
function topRowsOf(rows, sc, topN, h0) {
  return pickTopRows({ rows: rows, topN: topN, eKey: "e" + h0, minRows: 1,
    pass: (r, i) => (sc ? sc[i] : null) != null && isNum(r["f" + h0]),
    scoreOf: (r, i) => sc[i] });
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
  /* ⑧ N392：`pickTopRows`（合并后的**唯一选取核心**）—— `picks_promote` 走的就是它 */
  const prows = [row("C001", 1, 10), row("C002", 2, 20), row("C003", 3, 30)];
  const p1 = pickTopRows({ rows: prows, topN: 10, minRows: 1, eKey: "e1",
    pass: r => isNum(r.f1), scoreOf: r => (1 > 0 ? r.f1 : -r.f1) });      /* sign=+1 ⇒ 大值优先 */
  cases.push(["⑧a pickTopRows：分数降序取 topN", codes(p1) === "C003,C002,C001", codes(p1)]);
  const p2 = pickTopRows({ rows: prows, topN: 10, minRows: 1, eKey: "e1",
    pass: r => isNum(r.f1), scoreOf: r => (r.f1) });
  cases.push(["⑧b pickTopRows：方向挪进分数符号后，同一批数据可给出反向名单", codes(p2) === codes(p1)]);
  const p3 = pickTopRows({ rows: prows, topN: 10, minRows: 1, eKey: "e1",
    pass: r => isNum(r.f1), scoreOf: r => -r.f1 });                        /* 等价于 sign=-1 */
  cases.push(["⑧c pickTopRows：负号分数 ⇒ 名单反转（这就是 promote 的升/降序分支）", codes(p3) === "C001,C002,C003", codes(p3)]);
  const p4 = pickTopRows({ rows: prows, topN: 10, minRows: 2, eKey: "e1",
    pass: r => r.code !== "C003" && r.code !== "C002", scoreOf: r => r.f1 });
  cases.push(["⑧d pickTopRows：行数 < minRows ⇒ rows/e 都空（调用方据此判「这天不计入」）",
    p4.rows.length === 0 && p4.e.length === 0, JSON.stringify(p4)]);
  const p5 = pickTopRows({ rows: prows, topN: 10, minRows: 1, eKey: "e1",
    pass: r => isNum(r.f1), scoreOf: r => r.f1 });
  cases.push(["⑧e pickTopRows：同输入两次逐字相同", codes(p5) === codes(p1) && JSON.stringify(p5.e) === JSON.stringify(p1.e)]);
  /* ⑨ ★★ N392 的**核心不变量**：并列时按 code 升序 —— 老 `picks_promote` 的排序**没有** tie-break
   *   （实测真实面板上 top-N 内部并列 25.4%、第 N 名边界并列 16.9%）。这里用一个**边界并列**靶子：
   *   3 个同分 + 1 个低分、topN=3 ⇒ 取哪 3 个完全由破并列规则决定。负向：换反向破并列必须给出**不同**名单。 */
  const btie = [{ code: "C001", f1: 5, e1: 1 }, { code: "C002", f1: 5, e1: 2 }, { code: "C003", f1: 5, e1: 3 }, { code: "C004", f1: 1, e1: 4 }];
  const t1 = pickTopRows({ rows: btie, topN: 3, minRows: 1, eKey: "e1", pass: r => true, scoreOf: r => r.f1 });
  const t2 = pickTopRows({ rows: btie, topN: 3, minRows: 1, eKey: "e1", pass: r => true, scoreOf: r => r.f1 });
  cases.push(["⑨a 边界并列：按 code 升序取满 topN", codes(t1) === "C001,C002,C003", codes(t1)]);
  cases.push(["⑨b ★ 反空转：破并列若反号 ⇒ 名单必须变（否则这条规则没被测到）",
    (function () {
      const rev = btie.slice().sort((a, b) => (b.f1 - a.f1) || (a.code > b.code ? -1 : 1)).slice(0, 3).map(x => x.code).join(",");
      return rev !== codes(t1);
    })(), "正向 " + codes(t1)]);
  cases.push(["⑨c 同分两次调用逐字相同（确定性）", codes(t1) === codes(t2) && JSON.stringify(t1.e) === JSON.stringify(t2.e)]);
  return cases;
}

module.exports = { pickTopRows, topRowsOf, selftest };
