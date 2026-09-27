/* ============================================================================
 * _gate_recheck.js —— 把「短线开仓闸门」的证据按**它自己的期限**重算一遍
 *
 * 为什么要单独一个脚本：
 *   `picks_screen.shortOpenGate` 的硬编码依据是 **3 日主口径 · 面板池化 560 天** 的
 *   「放量(净 +0.24%, t2.4) / 中性(−0.36) / 缩量(−0.45)」。
 *   而 `_logic_verify.js` 打印的状态分档是 **5 日** 的 —— 拿它跟闸门比就是**换期限比**，
 *   会比出"闸门失效"这种假结论（实测 241 天窗口上 5 日放量 −0.42 确实比中性 −0.34 差，
 *   但那不是闸门口径）。所以这里**按 1/3/5 三个期限各算一遍**，
 *   口径与闸门一致：真实 `pickDay` · 新进组（连榜 ≤1）· 池内超额 · 扣往返 0.30% · t−1 状态。
 *
 * 用法：
 *   node --max-old-space-size=4096 archive/dev-scripts/_gate_recheck.js [--days 541]
 *   DSH_DATA_DIR=D:\dsh\backups\longhist\data node ... --days 920     # 冻结长历史（另一条序列）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const OUT = process.env.GR_OUT === "" ? null : (process.env.GR_OUT || path.join(ROOT, "archive/dev-out/_gate_recheck_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const DAYS = gi("--days", 541);
const COST = 0.30;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const DATA = require(path.join(ROOT, "data_root.js")).DATA;

function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const s = sd(a); return (a.length > 1 && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; }
function tIndep(daily, h) {
  const s = []; for (let i = 0; i < daily.length; i += h) if (daily[i] != null && isFinite(daily[i])) s.push(daily[i]);
  return { n: s.length, t: s.length > 1 ? tstat(s) : null, mean: mean(s) };
}

const HS = [1, 3, 5], MAXH = 5;
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[gate] " + ctx.error); process.exit(1); }
const cal = ctx.calendar || [];
const lastI = ctx.n - 1;
const start = Math.max(70, lastI - DAYS), end = lastI - MAXH;
console.log("=== 池 " + ctx.stocks.length + " 只 · 日线 " + ctx.n + " 根 · " + String(ctx.meta.last).slice(0, 10) +
  " · 回放 " + cal[start] + " ~ " + cal[end] + "（" + (end - start + 1) + " 天）· 往返 " + COST + "%");
console.log("=== 口径 = picks_screen.shortOpenGate：真实 pickDay(track='short', variant='v2') · 新进组 · 池内超额 · t−1 状态");

const POOL = {};
for (let i = start; i <= end; i++) {
  const acc = {}; HS.forEach(h => acc[h] = []);
  ctx.stocks.forEach(st => {
    const b = ctx.bars[st.code]; if (!b || !Array.isArray(b.c) || !(b.c[i] > 0)) return;
    HS.forEach(h => { if (b.c[i + h] > 0) acc[h].push((b.c[i + h] / b.c[i] - 1) * 100); });
  });
  POOL[i] = {}; HS.forEach(h => POOL[i][h] = acc[h].length ? mean(acc[h]) : null);
}

const daily = {};   /* h → [ {net, state} ] */
HS.forEach(h => daily[h] = []);
const streak = {};
let nPicks = 0;
for (let i = start; i <= end; i++) {
  let rows;
  try { rows = PC.pickDay(ctx, i, { track: "short", variant: "v2" }); } catch (e) { rows = []; }
  const cur = {}; rows.forEach(r => cur[r.code] = 1);
  Object.keys(streak).forEach(c => { if (!cur[c]) delete streak[c]; });
  Object.keys(cur).forEach(c => { streak[c] = (streak[c] || 0) + 1; });
  if (i === start) continue;
  const state = ctx.volStateAt ? (ctx.volStateAt(i - 1) || null) : null;
  rows = rows.filter(r => (streak[r.code] || 1) <= 1);
  HS.forEach(h => {
    const ex = rows.map(r => {
      const b = ctx.bars[r.code];
      if (!b || !(b.c[i] > 0) || !(b.c[i + h] > 0)) return null;
      return (b.c[i + h] / b.c[i] - 1) * 100 - POOL[i][h];
    }).filter(v => v != null);
    if (!ex.length) return;
    nPicks += (h === 3 ? ex.length : 0);
    daily[h].push({ net: mean(ex) - COST, state: state });
  });
}
console.log("=== 新进组样本（3 日口径）" + nPicks + " 票 / " + daily[3].length + " 天\n");

console.log("── 按 t−1 量能状态（闸门口径：只允许「放量」）───────────────────────");
HS.forEach(h => {
  const all = daily[h];
  const allNet = mean(all.map(x => x.net));
  console.log("  " + h + " 日：全状态净 " + r2(allNet) + "% · " + all.length + " 天");
  ["放量", "中性", "缩量"].forEach(s => {
    const rows = all.filter(x => x.state === s);
    const v = rows.map(x => x.net);
    const ti = tIndep(v, h);
    console.log("      " + s + "：n=" + v.length + " 天 · 净 " + r2(mean(v)) + "% · 日 t " +
      (tstat(v) == null ? "—" : tstat(v).toFixed(2)) + " · 非重叠 t " + (ti.t == null ? "—" : ti.t.toFixed(2)) + " · 窗口 " + ti.n);
  });
  const vol = all.filter(x => x.state === "放量").map(x => x.net);
  const tiV = tIndep(vol, h);
  console.log("      只在放量出手：净 " + r2(mean(vol)) + "% · 覆盖 " + vol.length + "/" + all.length + " 天 · 日 t " +
    (tstat(vol) == null ? "—" : tstat(vol).toFixed(2)) + " · 非重叠 t " + (tiV.t == null ? "—" : tiV.t.toFixed(2)));
});
console.log("\n=== 对照（硬编码在 picks_screen.shortOpenGate 里的旧数）：3 日 · 面板池化 560 天 ——");
console.log("    放量 净 +0.24%（t 2.4 · 覆盖 144/559 天）· 中性 −0.36% · 缩量 −0.45% · 全状态 −0.23%");
console.log("=== 判据（先写后跑）：闸门成立 = ① 排序 放量 > 中性 > 缩量 且 ② 放量档净 > 0 且 ③ 放量档非重叠 |t| ≥ 2。");
console.log("=== 三条只要缺一条，下发给界面的「放量档实测净超额 +X%」就必须改写法。");
