/* =============================================================================
 * turn_universe_study.js — 「低位转折」的**样本宇宙**对照研究（只读）
 *
 * 为什么要有它（★ N345）：看板/留痕/推送用的是 `leftside_core.compute()`（**全池 941**），
 *   而 `verify` / `ls_fill_audit` / 各类事件研究用的是 `picks_core.panelDays` 的面板行
 *   —— 面板行**先过 `passes()` 硬性剔除**（实测每天排除约 328 只 / 34.9%，含"质量 D"）。
 *   ⇒ 「该通道未验证优势」这句话到底盖住了多少名单？被剔除的那 1/3 会不会反而是另一回事？
 *   本工具**只回答这一个问题**，不改任何规则、不进任何生产路径。
 *
 * 做法：**同一套事件研究**（`leftside_core.verify`，注入式面板）跑四遍，只换样本：
 *   ① 真面板（baseline，应与既有读数一致）
 *   ② 全池（所有股票都参与，不看 `passes()`）—— 池内超额的基准仍是**全池等权**
 *   ③ 样本内那一半（把样本外股票的 turn 字段置空）
 *   ④ 样本外那一半（把样本内股票的 turn 字段置空）
 *   ⚠ ③④ **池均值仍是全池**：只把 `f_pos/fx_dev60/f_vol/chg1` 置空（去掉 turn 资格），
 *     `fo{h}` 原样保留 ⇒ 两半可直接比。
 *
 * 口径（别混用）：
 *   · 因子取**生产** `scoreAt()`（不另写一份）；入场价取**生产** `entryOpenAt()`（次日开盘，买不到记 null）；
 *   · 超额 = 当日 turn 集合的 `fo{h}` 均值 − 当日**全池** `fo{h}` 均值（与 `verify` 同一口径）；
 *   · 非重叠 t = 每 h 天取一格（与 `verify` 同一口径）。
 *
 * 用法：
 *   node --max-old-space-size=8192 tools/turn_universe_study.js [--days=250] [--json]
 * ==========================================================================*/
"use strict";
/* 入参闸门（唯一实现 `src/shared/cli_flags.js`）：`--help` 退 0、未知标志退 2，都在**任何事之前**。 */
const KNOWN = ["--days", "--json", "--help", "-h"];
const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node tools/turn_universe_study.js [--days=250] [--json]");
if (_g.exit !== null) process.exit(_g.exit);

const path = require("path");
const ROOT = path.join(__dirname, "..");
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const LC = require(path.join(ROOT, "src", "core", "leftside_core.js"));
const DATES = require(path.join(ROOT, "data", "daily_bars_long.js")).DATES_LONG;
const HS = [3, 5, 10];
const args = process.argv.slice(2);
const AS_JSON = args.indexOf("--json") >= 0;
const valOf = k => { const eq = args.filter(a => a.slice(0, k.length + 1) === k + "=")[0];
  if (eq != null) return eq.slice(k.length + 1); const i = args.indexOf(k);
  return (i >= 0 && args[i + 1] != null && args[i + 1][0] !== "-") ? args[i + 1] : null; };
const DAYS = Number(valOf("--days") || 250);
if (!(DAYS >= 20 && DAYS <= 570)) { console.error("--days 只接受 20..570（收到 " + DAYS + "）"); process.exit(2); }

const ctx = PC.buildCtx(require(path.join(ROOT, "data_root.js")).DATA, {});
if (ctx.error) { console.error("[turn_universe_study] " + ctx.error); process.exit(1); }
const B = ctx.bars, N = ctx.n;
const real = PC.panelDays(ctx, { horizons: HS });
const inPanel = {};
real.days.forEach(d => { inPanel[DATES[d.i]] = new Set((d.rows || []).map(r => r.code)); });
const keepFrom = Math.max(60, N - 1 - Math.max.apply(null, HS) - DAYS);

const t0 = Date.now();
const days = [];
for (let i = keepFrom; i <= N - 1 - Math.max.apply(null, HS); i++) {
  const set = inPanel[DATES[i]] || null;
  const rows = [];
  ctx.stocks.forEach(st => {
    const m = PC.scoreAt(ctx, st.code, i, { live: false });
    if (!m) return;
    const bb = B[st.code];
    if (!bb || !Array.isArray(bb.c)) return;
    const c = bb.c;
    const ent = PC.entryOpenAt(B, st.code, i);
    const r = { code: st.code, f_pos: m.posPct, fx_dev60: m.extra && m.extra.dev60, f_vol: m.volRatio,
      chg1: (i >= 1 && c[i - 1] > 0) ? (c[i] / c[i - 1] - 1) * 100 : null,
      member: set ? set.has(st.code) : null };
    HS.forEach(h => { r["fo" + h] = (ent && ent.ok && ent.price > 0 && c[i + h] > 0) ? (c[i + h] / ent.price - 1) * 100 : null; });
    rows.push(r);
  });
  const only = wantMember => rows.map(r => (r.member === wantMember) ? r
    : Object.assign({}, r, { f_pos: null, fx_dev60: null, f_vol: null, chg1: null }));
  days.push({ i: i, all: rows, inSet: only(true), outSet: only(false) });
}
const elapsedSec = +(((Date.now() - t0) / 1000)).toFixed(0);

const pick = { panel: d => d.all.filter(r => r.member !== false), full: d => d.all, inSet: d => d.inSet, outSet: d => d.outSet };
const run = k => LC.verify(ctx, { horizons: HS }, () => ({ days: days.map(d => ({ i: d.i, rows: pick[k](d) })) }));
const sets = [
  { key: "panel", label: "① 真面板（baseline：verify / ls_fill_audit 用的那个宇宙）" },
  { key: "full", label: "② 全池（不看 passes() 硬性剔除）" },
  { key: "inSet", label: "③ 样本内那一半（成员）" },
  { key: "outSet", label: "④ 样本外那一半（被 picks 剔除 ⇒ 从未被验证）" }
];
const result = {};
sets.forEach(s => {
  const r = run(s.key);
  result[s.key] = { label: s.label, byH: r.byH || null, error: r.error || null };
});
const poolRows = Math.round(days.reduce((a, d) => a + d.all.length, 0) / days.length);
const out = { window: [DATES[keepFrom], DATES[N - 1 - Math.max.apply(null, HS)]], days: days.length,
  poolRows: poolRows, universe: ctx.stocks.length, elapsedSec: elapsedSec, sets: result,
  caveat: "只量不改：本工具不参与任何生产路径，也不改规则/门槛/基线" };

if (AS_JSON) console.log(JSON.stringify(out, null, 1));
else {
  console.log("===== 「低位转折」样本宇宙对照（只读）=====");
  console.log("窗口 " + out.window[0] + " → " + out.window[1] + "（" + days.length + " 个交易日，构建 " + elapsedSec + "s）");
  console.log("全池 " + ctx.stocks.length + " 只 · 面板日均行数基准见 ③④ 两半之和 · 本窗口全池日均 " + poolRows + " 行");
  console.log("口径：池内超额 = turn 集合 fo{h} 均值 − 当日**全池** fo{h} 均值；非重叠 t = 每 h 天取一格（均来自 verify）");
  sets.forEach(s => {
    console.log("\n── " + s.label);
    const b = result[s.key];
    if (!b.byH) { console.log("   ERROR " + b.error); return; }
    HS.forEach(h => { const x = b.byH[h];
      console.log("  h=" + h + " 触发 " + x.turnN + " / 覆盖 " + x.dayN + " 天 | 原始 " + x.rawMean + "% | 胜率 " +
        x.winPct + "% | 池内超额 " + x.exMean + "% | 非重叠 t " + x.tIndep + " (n=" + x.nIndep + ")"); });
  });
  console.log("\n⚠ " + out.caveat);
  console.log("怎么读：若 ④ 的 |t| 也不到 2 且超额同号 ⇒ 「未验证优势」这句话**对全池同样成立**，不必为此改口径；");
  console.log("       若 ④ 明显为正且 |t| ≥ 2 ⇒ 那就不是口径问题，而是一条**新的待验证假设**（另走预注册，别直接改规则）。");
}
