#!/usr/bin/env node
/* =============================================================================
 * test_picks_frozen.js — **固定向量**：已知冻结输入 → 已知名单与已知逐日序列
 *
 * 为什么单列这一套（补的是 2026-10-03 自查出来的一条缺口）：
 *   `tools/formulas_eval.js --stage=combo` 的判据③ 有一条"`dailyHold` 必须与
 *   `rows[h].full` 同源"的**逐列对拍**。但那是**出处对拍** —— 两处读的是同一份
 *   `picks_panel.screenPortfolio` 内部状态，所以「有人把 `picks_toprows.topRowsOf` 的
 *   tie-break 与调用点**一起**改掉」这种"两处一起漂"它对不出来（改动后依然自洽）。
 *   ⇒ 要有**与实现无关**的靶子：喂一份**合成面板**（不依赖 data/、不读任何生成物），
 *     把"选了哪几行、逐日均值是多少、整段统计是多少"**逐个冻结成常数**。
 *     任一环节（取行规则的 tie-break / 秩归一化的分母 / `minK` 与 `need` 的口径 /
 *     过滤条件 `idx.length < 8`、`f<h0>` 非数、`s == null`）被改动，这里立刻红。
 *
 * ⚠ 合成面板的两条硬约束（不满足就是**空转**，本套件会自己判失败）：
 *   ① 每一列有效值 **≥ 8** 个 —— `screenPortfolio` 里 `if (idx.length < 8) return;`
 *      （本轮实测踩过：4 行的面板 ⇒ 该列整列不参与合成 ⇒ 逐日序列为空、且**不报错**）；
 *   ② `daily` 只在**当天选中 ≥ 3 行**时记一项 ⇒ 面板至少要能让 top-N 选出 ≥3 行。
 *   所以下面第一条断言就是"逐日序列**非空**"，防止向量被静默跳过。
 *
 * 判据：`node test/test_picks_frozen.js`（< 1s，零生成数据依赖）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const Panel = require(path.join(ROOT, "src", "core", "picks_panel.js"));
const Factors = require(path.join(ROOT, "src", "core", "picks_factors.js"));
const Stats = require(path.join(ROOT, "src", "core", "picks_stats.js"));
const TopRows = require(path.join(ROOT, "src", "core", "picks_toprows.js"));
const LuYear = require(path.join(ROOT, "src", "core", "lu_year.js"));   /* ★ 近一年涨停次数的固定向量（见文件末） */

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

console.log("=== 固定向量：合成面板 → 已知名单与逐日序列（不读 data/）===\n");

/* ── 冻结输入 ────────────────────────────────────────────────────────────────
 * 5 天 × 12 行 × 2 个真实候选键（`x_rev1` / `x_rev5`，**sign 都是 −1 ⇒ 值越小越好**）。
 * ★ 关键设计（前两版都被负向用例⑨ 判失败，这是第三版）：
 *   ① 两个键的列值**相同** ⇒ 每个键的秩归一化都恰好是 `归一化秩 × 2 − 1`，合成值= 2 ×(匹配个数−1)/(n−1) − 1；
 *   ② `C001~C009` 两列都匹配（合成值最高，无并列）⇒ 必然入选；
 *   ③ `C010~C012` 的合成值**完全相同** ⇒ 争**最后一个**名额，**tie-break 直接决定谁进**，
 *      而且它们 `e1` 各不相同 ⇒ 破并列的顺序会改变逐日均值（负向用例⑨ 判据）；
 *   ④ `C013~C020` 合成值最低 ⇒ 永不入选。
 *   ⚠ 教训：并列若不在"第 topN 名"这个位置上，改成反向破并列**只是换了顺序、名单不变** ⇒ 负向用例恒真。 */
const M = 20, ND = 5;
const KEYS = ["x_rev1", "x_rev5"];
const N_MATCH = [2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];   /* 每行"有几个键取到较小值" */
const mkRows = (day) => {
  const rows = [];
  for (let i = 0; i < M; i++) {
    const small = i < N_MATCH[i];               /* 前 N_MATCH 个键取小值（sign=−1 ⇒ 小值=好） */
    rows.push({ code: "C" + String(i + 1).padStart(3, "0"),
      fx_rev1: small ? 0.2 : 0.5, fx_rev5: small ? 0.2 : 0.5,
      /* ⚠ `e1` 必须**随日变化**：五天完全相同会让日级 σ=0 ⇒ `full.t` 恒为 null（本轮第一次就踩到）。 */
      e1: i + 1 + (day % 3) * 6, f1: i + 1 + (day % 3) * 6 });
  }
  return rows;
};
const DAYS = [];
for (let k = 0; k < ND; k++) DAYS.push({ i: 200 + k, rows: mkRows(k) });

const CFG = { horizons: [1], roundTripCostPct: 0.3,
  PROMOTION: { minWindows: 12, minTIndep: 2, minHoldoutDays: 120, topN: 10 } };
Panel.init({ CFG: CFG, factorIC: () => ({ error: "本套件不调 factorIC（screenPortfolio 不用它）" }) });
Factors.init({ CFG: { CHAR: { win: 30, win60: 60, bigPct: 7, limitPct: 9.5 } }, panelDays: () => null, hasOHLC: () => false });

const r = Panel.screenPortfolio({}, { horizons: [1], keys: KEYS, days: { days: DAYS } });
chk("① 合成面板可用（未报 error）", !r.error && Array.isArray(r.rows), r.error || "ok");
chk("② 分量与口径：minK / topN 与冻结值一致", r.minK === 2 && r.topN === 10, "minK=" + r.minK + " topN=" + r.topN);

/* ── 冻结的逐日序列（`daily[h]` 每项 `{i, v}`，`i` = 面板日的日序号）─────────────────
 * ★ 反空转第一道：序列必须**非空**（4 行的面板会让它静默变空 —— 见文件头约束①）。 */
const ser = (r.daily && r.daily[1]) || [];
chk("③ ★ 逐日序列非空（防止向量被静默跳过）", ser.length === ND, "长度 " + ser.length + " / 期望 " + ND);
const gotI = ser.map(x => x.i).join(","), gotV = ser.map(x => Math.round(x.v * 100) / 100).join(",");
chk("④ 日序号逐个冻结", gotI === "200,201,202,203,204", gotI);
chk("⑤ 逐日均值逐个冻结（并列名次按 code 升序破并列）", gotV === "5.5,11.5,17.5,5.5,11.5", gotV);

/* ── 冻结的整段统计 ─────────────────────────────────────────────────────────
 * 这四个数是"取行 + 秩归一化 + need 口径"三者的联合指纹；任一被改都会变。 */
const full = (r.rows[0] || {}).full || {};
chk("⑥ 整段统计冻结：天数 / 均值 / 日级 t / 独立窗口",
  full.days === 5 && full.mean === 10.3 && full.t === 5.13 && full.indep === 5,
  JSON.stringify(full));

/* ── 与实现无关的复算（**独立走一遍** 合成公式，不调用 screenPortfolio）─────────────
 * 这一条的意义：上面对拍的是"同一份实现两次读"，而这里用**同一套公开原语**
 * （`Stats.avgRanks` + `TopRows.topRowsOf`）把 `sc` 与 top-N 重算一遍。
 * 判据是"逐日均值逐值相等" ⇒ 冻结值不是从实现里抄来的，而是**从公式推出来的**。 */
const byField = {};
Factors.IC_FACTORS.forEach(f => { byField[f.key] = f; });
const comps = KEYS.map(k => byField[k]);
const isNum = v => v != null && isFinite(v);
const need = Math.max(2, Math.ceil(comps.length * 0.6));
const mine = DAYS.map(d => {
  const n = d.rows.length, sum = new Array(n).fill(0), cnt = new Array(n).fill(0);
  comps.forEach(f => {
    const vals = d.rows.map(x => x[f.field]); const idx = [];
    vals.forEach((v, i) => { if (isNum(v)) idx.push(i); });
    if (idx.length < 8) return;
    const rk = Stats.avgRanks(idx.map(i => vals[i]));
    idx.forEach((i, j) => { let nm = (rk[j] - 0.5) / idx.length; if (f.sign < 0) nm = 1 - nm; sum[i] += nm; cnt[i] += 1; });
  });
  const sc = d.rows.map((x, i) => (cnt[i] >= need ? sum[i] / cnt[i] : null));
  const picked = TopRows.topRowsOf(d.rows, sc, 10, 1);
  return picked.e.length >= 3 ? picked.e.reduce((a, b) => a + b, 0) / picked.e.length : null;
}).filter(v => v != null);
const mineV = mine.map(x => Math.round(x * 100) / 100).join(",");
chk("⑦ ★ 独立复算（只用公开原语）与冻结的逐日均值逐值相等", mineV === gotV, "复算 " + mineV + " / 冻结 " + gotV);

/* ── 取行规则的固定向量（与 `picks_toprows.selftest` 互补：这里从**本套件**再验一次）── */
const ts = TopRows.selftest();
const tsBad = ts.filter(x => !x[1]);
chk("⑧ 取行规则自证（" + ts.length + " 项）", tsBad.length === 0, tsBad.map(x => x[0]).join("；") || "ok");

/* ── 负向：把 tie-break 反过来 ⇒ 冻结值**必须**失败（证明向量不是恒真）────────────
 * 不真的改源码，而是用同一公式 + **反向 code 破并列**复算，断言它给出**不同**的逐日均值。 */
const revBreak = DAYS.map(d => {
  const n = d.rows.length, sum = new Array(n).fill(0), cnt = new Array(n).fill(0);
  comps.forEach(f => {
    const vals = d.rows.map(x => x[f.field]); const idx = [];
    vals.forEach((v, i) => { if (isNum(v)) idx.push(i); });
    if (idx.length < 8) return;
    const rk = Stats.avgRanks(idx.map(i => vals[i]));
    idx.forEach((i, j) => { let nm = (rk[j] - 0.5) / idx.length; if (f.sign < 0) nm = 1 - nm; sum[i] += nm; cnt[i] += 1; });
  });
  const sc = d.rows.map((x, i) => (cnt[i] >= need ? sum[i] / cnt[i] : null));
  const cand = [];
  for (let i = 0; i < d.rows.length; i++) { if (sc[i] == null) continue; if (!isNum(d.rows[i].f1)) continue; cand.push({ s: sc[i], r: d.rows[i] }); }
  cand.sort((a, b) => (b.s - a.s) || (a.r.code > b.r.code ? -1 : 1));   /* ← 故意反向 */
  const top = cand.slice(0, 10);
  const v = top.map(x => x.r.e1).filter(isNum);
  return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null;
}).filter(v => v != null).map(x => Math.round(x * 100) / 100).join(",");
chk("⑨ ★ 负向：tie-break 反过来必须给出**不同**的逐日均值", revBreak !== gotV, "反向 " + revBreak + " / 冻结 " + gotV);

/* ── ⑩ 第 5 项「近一年涨停次数」的固定向量（★ 2026-10-08；7 项含 2 条负向：换 20% 板必须不计数）── */
const luCs = LuYear.selftest();
chk("⑩ ★ 近一年涨停次数：合成输入 → 冻结输出（" + luCs.length + " 项，含 2 条负向）", luCs.filter(x => !x[1]).length === 0, luCs.filter(x => !x[1]).map(x => x[0]).join("；") || "ok");

/* ⚠ 隔夜美股联动因子（usONR）的取值器/静默缺席守卫**不在这里** —— 见 `test_us_daily_backfill.js` §5
 *   （它们与那份 `cross_us` 数据是同一链条；本文件保持"合成输入 → 冻结输出、零生成数据依赖"）。 */

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：冻结向量 " + ND + " 日 × " + M + " 行 × " + KEYS.length + " 分量）"));
process.exit(fail ? 1 : 0);
