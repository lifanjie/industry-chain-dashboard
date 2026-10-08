/* =============================================================================
 * lu_year.js — 「近一年涨停次数」的**唯一实现**（2026-10-08 用户点名）
 *
 * 需求（用户原话）：「选股策略需要优先选择近一年涨停次数多的股票，排序需要靠前」。
 *
 * 为什么单开一个模块（而不是塞进 picks_factors / picks_engine）：
 *   那两个文件都**贴死长度棘轮**（基线 649 / 561 行，余量 0，只留 +5 容差），而本项目对热点文件的
 *   纪律是「只许拆分、不许加长」。本模块自带 `selftest()`（固定向量 + 负向用例），任何套件都能直接调。
 *
 * ★ 计数判据（**与 `picks_gates.lockedAt` / `gatesOf` 同一口径、同一个 `limitOf`**，
 *   绝不另写一份阈值表 —— 那正是本项目反复吃过的"两条管道各判一套"的坑）：
 *     某日收盘涨停  ⇔  (close[k] / close[k−1] − 1) × 100  ≥  limitOf(code) − BAND
 *   窗口 = WIN 个交易日（244 ≈ 一年），**逐日滚动**：只读截至 dayIdx（含）的收盘
 *   ⇒ 实盘与回放逐字同一套（无前视）。
 *
 * ★ 缺席**不给 0**（与 `charAt` 同一纪律）：窗口不足（新股）或窗口内有非法收盘（停牌/零价）
 *   ⇒ 返回 null。给 0 会被下游读成"一年从没涨停过"——那是另一件事，会静默压低这类股票的排序。
 *
 * ⚠ 口径边界（声明，不是缺陷）：
 *   ① `limitOf` 只按代码前缀分「创业板 30x / 科创板 68x = 20%」与「其余 10%”；ST 的 5% 与
 *      北交所的 30% 不在内 —— 池子本身已由 `gatesOf` 剔除 ST/退，北交所不在池内。
 *   ② 计的是**收盘涨停**（收盘涨幅触及上限），不判盘中触板：日线只有收盘口径，判盘中就是猜。
 *   ③ 244 是**约定值**（"近一年"的交易日近似，实测日历 242~244），不做窗口搜索 —— 搜窗口就是过拟合。
 *
 * 依赖：只有 `picks_admit.limitOf`（涨跌停幅度的唯一实现）。同层 core → core，无环。
 * ==========================================================================*/
"use strict";
const Admit = require("./picks_admit.js");
const limitOf = Admit.limitOf;

const WIN = 244;    /* 「近一年」的交易日窗口（约定值） */
const BAND = 0.6;   /* 容差：与 picks_gates / lockedAt 同一个 0.6 约定（涨停价成交与四舍五入） */
const CAP = 10;     /* 加分封顶次数（约定值）：≥10 次即拿满该项权重。池内分布见 docs/roadmap 本轮 */

/* 计数：返回 { n, win }；窗口不足或有缺口 ⇒ null（缺席）。 */
function count(bars, code, dayIdx, win) {
  const w = win || WIN, b = bars ? bars[code] : null;
  if (!b || !Array.isArray(b.c)) return null;
  const i = dayIdx, c = b.c;
  if (!(i >= w) || i >= c.length) return null;
  const lim = limitOf(code) - BAND;
  let n = 0;
  for (let k = i - w + 1; k <= i; k++) {
    const p0 = c[k - 1], p1 = c[k];
    if (!(p0 > 0) || !(p1 > 0)) return null;          /* 缺口径 ⇒ 缺席，不按"没涨停"计 */
    if ((p1 / p0 - 1) * 100 >= lim) n++;
  }
  return { n: n, win: w };
}

/* 归一化到 [0,1]：线性、无阈值悬崖（`min(1, n/CAP)`）。缺席 ⇒ null，由调用方决定不计分。 */
function frac(bars, code, dayIdx, win) {
  const r = count(bars, code, dayIdx, win);
  return r == null ? null : Math.min(1, r.n / CAP);
}

/* 自证：**固定向量 + 负向用例**（不读任何数据文件）。
 * 反空转的关键在 B/C 两条：同一根 +10% / +15% 的日线，**换市场（20% 板）就必须不计数** ——
 * 若哪天有人把 `limitOf` 换成一个写死的 9.5，这两条立刻红。 */
function selftest() {
  const cases = [];
  /* 造一串收盘价：deltas[k] = 第 k+1 日的涨跌幅(%)，起点 100 */
  const mk = ds => { const c = [100]; ds.forEach(d => c.push(c[c.length - 1] * (1 + d / 100))); return { c: c }; };
  const flat = n => new Array(n).fill(0);
  const LU10 = flat(20); LU10[0] = 10; LU10[5] = 10; LU10[11] = 10;      /* 3 个 +10% */
  const bars10 = mk(LU10);
  const i = bars10.c.length - 1;                                          /* 末根 = 第 20 日 */

  const a = count({ "600000": bars10 }, "600000", i, 20);
  cases.push(["10% 板：窗口内 3 个 +10% ⇒ n=3", !!a && a.n === 3, JSON.stringify(a)]);
  cases.push(["★ 反空转（负向）：同一根 +10% 在 20% 板（300xxx）**一次都不算**",
    (function () { const z = count({ "300001": bars10 }, "300001", i, 20); return !!z && z.n === 0; })(),
    JSON.stringify(count({ "300001": bars10 }, "300001", i, 20))]);
  const mix = flat(20); mix[0] = 15;                                      /* 1 个 +15%：10% 板算、20% 板不算 */
  const barsMix = mk(mix), j = barsMix.c.length - 1;
  cases.push(["阈值的中间档：+15% 在 10% 板算、在 20% 板不算（证明判据真的读了 limitOf）",
    count({ "600000": barsMix }, "600000", j, 20).n === 1 && count({ "300001": barsMix }, "300001", j, 20).n === 0]);
  cases.push(["窗口不足（18 根 < 20）⇒ null（缺席，不是 0）",
    count({ "600000": mk(flat(18)) }, "600000", 18, 20) === null]);
  cases.push(["窗口内有缺口（某一根收盘为 0）⇒ null（停牌不许按'没涨停'计）",
    (function () { const b = mk(flat(20)); b.c[7] = 0; return count({ "600000": b }, "600000", i, 20) === null; })()]);
  cases.push(["归一化：n=0 → 0、n=CAP → 1、n>CAP 封顶 1（线性、无悬崖）",
    frac({ "600000": mk(flat(20)) }, "600000", i, 20) === 0 &&
    frac({ "600000": bars10 }, "600000", i, 20) === 0.3 &&
    frac({ "600000": mk(flat(20).map(() => 10)) }, "600000", i, 20) === 1]);
  cases.push(["无 bars / 空 bars ⇒ null（不抛）", count(null, "600000", 300, 20) === null && count({}, "600000", 300, 20) === null]);
  return cases;
}

module.exports = { WIN, BAND, CAP, count, frac, selftest };
