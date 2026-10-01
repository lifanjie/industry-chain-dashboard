/* =============================================================================
 * ls_fill_audit.js — 「左侧预挂限价 = 今收」这张单到底成不成交？（只读）
 *
 * 为什么需要它：`leftside_watch.js` / 看板「左侧预挂单」栏给的那一列**预挂限价 = 今收**，
 *   文案的依据是**一个例子**（002281：转折日开盘仅高于前收盘 0.37%，等确认再买贵 11%）——
 *   那说的是「买到的价格更好」，但它没回答另一半：**挂不挂得到**。
 *   而限价买单只在"次日跌回前收"时成交 ⇒ 它会**系统性漏掉高开的那批**。
 *   这个脚本把两半都量出来：成交率 + 价格效应 + 选择效应（口径见下）。
 *
 * 口径（与 `node src/server/leftside_watch.js --verify` **同一份面板样本**）：
 *   · 命中集合 = `picks_core.panelDays` 的面板行，条件与 `leftside_core.verify` 逐字同款：
 *       low  = 距MA60 < 0 且 61日区间位 ≤ 35%
 *       turn = low + 当日涨 ≥ 2% + 量比 ≥ 1.3
 *   · 开盘口径 = 面板的 `fo{h}`（= `picks_gates.entryOpenAt` 的**次日开盘价**，开盘买不到的没有值）
 *   · 限价口径 = 成交则按**当日收盘**买入（规则写的预挂价）；成交判据 = 次日 **low ≤ 当日收**
 *   · 毛收益 = 第 h 日收盘 / 买入价 − 1；扣往返成本另外单列（`CFG.roundTripCostPct`）
 *
 * ★ 实测（2026-10-01 · 570 天面板 · 8814 次有前瞻值的触发）：
 *   · 限价单成交率 **88.9%**（3/5/10 日期限同）；挂不到的 11.1% 是**高开**那批。
 *   · 5 日毛均值：全部按开盘成交 **+2.02%**（= verify 表印的那一格）· 规则写法 **+0.84%**。
 *   · 分解（5 日）：**价格效应 −0.39pp**（同一批交易，限价买到的价反而更差）+
 *     **选择效应 −0.79pp**（挂不到的那 979 笔按开盘买 = **+8.32%**，是成交组的 6.8 倍）。
 *   · 扣 0.30% 后：官方口径 +1.72% vs 规则写法 **+0.54%** ⇒ 这条买法自己吃掉约 **1.2pp**。
 *   ⚠ 这一条**不改任何规则**：它只回答"照这行字下单，会买到哪些、买不到哪些"。
 *     要改买法（例如高开也追）属**方法论证伪**，必须预注册 + 留出段，不许按这段结果直接改。
 *
 * 用法：
 *   node tools/ls_fill_audit.js                 # 3/5/10 日
 *   node tools/ls_fill_audit.js --h=5           # 只跑一个期限
 *   node tools/ls_fill_audit.js --code=300684   # 另打这只票的逐笔命中明细
 *   node tools/ls_fill_audit.js --json          # 机器面
 * ==========================================================================*/
"use strict";
/* 入参闸门（唯一实现 `src/shared/cli_flags.js`）：`--help` 退 0、未知标志退 2，都在**任何事之前**。 */
const KNOWN = ["--h", "--code", "--json", "--help", "-h"];
const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node tools/ls_fill_audit.js [--h=3|5|10] [--code=300684] [--json]");
if (_g.exit !== null) process.exit(_g.exit);

const path = require("path");
const ROOT = path.join(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG;
const DATES = require(path.join(ROOT, "data", "daily_bars_long.js")).DATES_LONG;   /* 只读：逐笔明细要印日期 */
const COST = CFG.roundTripCostPct != null ? CFG.roundTripCostPct : 0.3;
const LS = { posMax: 35, chgMin: 2, volX: 1.3 };        // = signals_core.CFG.ls（规则不在这里写，只作复算口径）

const args = process.argv.slice(2);
const AS_JSON = args.indexOf("--json") >= 0;
/* ⚠ 取值必须**两种写法都认**：`cli_flags` 的判据是"看 `=` 左边"，所以 `--code=300684` 能过闸门；
 *   若这里只按 `args.indexOf("--code")` 取，就会**静默忽略**它（照跑不带该参数的活）——
 *   正是 cli_flags 存在的理由。 */
const valOf = k => {
  const i = args.indexOf(k);
  if (i >= 0 && args[i + 1] != null && args[i + 1][0] !== "-") return args[i + 1];
  const eq = args.filter(a => a.slice(0, k.length + 1) === k + "=")[0];
  return eq == null ? null : eq.slice(k.length + 1);
};
const gi = (k, d) => { const v = valOf(k); return v == null ? d : Number(v); };
const gs = (k, d) => { const v = valOf(k); return v == null ? d : String(v); };
const WANT = gi("--h", null);
const CODE = gs("--code", null);
const HS = WANT ? [WANT] : [3, 5, 10];
if (WANT != null && !(WANT > 0 && WANT <= 60)) { console.error("--h 只接受 1..60（收到 " + WANT + "）"); process.exit(2); }

const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const pct = x => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(2) + "%";

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[ls_fill_audit] " + ctx.error); process.exit(1); }
/* ⚠ 面板**永远按 [3,5,10] 算**（`panelDays` 的 end 取决于 maxH ⇒ 只请求 5 日会把窗口拉长、
 *   样本数从 8814 变成 8991）。同一份口径在不同调用下给不同样本 = 静默漂移，必须避免。 */
const panel = PC.panelDays(ctx, { horizons: [3, 5, 10] });
if (panel.error) { console.error("[ls_fill_audit] " + panel.error); process.exit(1); }
const B = ctx.bars;

/* 命中判定与 leftside_core.verify 同款（字段名就是面板存的那四个） */
const isTurn = r => r.fx_dev60 != null && r.fx_dev60 < 0 && r.f_pos != null && r.f_pos <= LS.posMax &&
  r.f_vol != null && r.f_vol >= LS.volX && r.chg1 != null && r.chg1 >= LS.chgMin;

const out = { panelDays: panel.days.length, cost: COST, rule: LS, byH: {}, detail: [] };
HS.forEach(h => {
  const foKey = "fo" + h;
  const all = [];            // { open, limit, fill }
  const picks = [];
  panel.days.forEach(d => {
    d.rows.forEach(r => {
      if (!isTurn(r) || r[foKey] == null) return;
      const bb = B[r.code];
      const i = d.i;
      if (!bb || !bb.l || !(bb.l[i + 1] > 0) || !(bb.c[i + h] > 0)) return;
      const limit = (bb.c[i + h] / bb.c[i] - 1) * 100;
      const rec = { code: r.code, name: r.name, date: DATES[i], i: i,
        close: bb.c[i], nextOpen: bb.o ? bb.o[i + 1] : null, nextLow: bb.l[i + 1],
        openRet: r[foKey], limit: limit, fill: bb.l[i + 1] <= bb.c[i] + 1e-9 };
      all.push(rec);
      if (CODE && r.code === CODE) picks.push(rec);
    });
  });
  const F = all.filter(r => r.fill), N = all.filter(r => !r.fill);
  const mAllOpen = mean(all.map(r => r.openRet)), mFO = mean(F.map(r => r.openRet)), mFL = mean(F.map(r => r.limit)), mNO = mean(N.map(r => r.openRet));
  out.byH[h] = { n: all.length, filled: F.length, fillRate: +(F.length / all.length * 100).toFixed(1),
    openAll: mAllOpen, openFilled: mFO, limitFilled: mFL, openMissed: mNO,
    priceEffect: mFL - mFO, selectionEffect: mFO - mAllOpen };
  if (CODE) out.detail = out.detail.concat(picks);
});

if (AS_JSON) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

console.log("===== 左侧「预挂限价 = 今收」成交审计（只读）=====");
console.log("面板 " + panel.days.length + " 天 · 命中 = 距MA60<0 且 区间位≤" + LS.posMax + "% + 涨≥" + LS.chgMin +
  "% + 量比≥" + LS.volX + " · 往返成本 " + COST + "%");
console.log("（与 `node src/server/leftside_watch.js --verify` 同一份面板样本；开盘口径就是它的 fo{h}）\n");
HS.forEach(h => {
  const b = out.byH[h];
  console.log("── " + h + " 日 ──");
  console.log("  触发（有前瞻值）" + b.n + " · 限价单能成交 " + b.filled + " ⇒ 成交率 **" + b.fillRate + "%**（挂不到 " + (b.n - b.filled) + " 笔）");
  console.log("  官方表口径（全部按次日开盘成交）" + pct(b.openAll) + "   ← verify 的 rawMean 就是这一格");
  console.log("  规则写法（限价单，只算成交的）  " + pct(b.limitFilled));
  console.log("  分解：价格效应 " + b.priceEffect.toFixed(2) + "pp（同一批交易）· 选择效应 " + b.selectionEffect.toFixed(2) +
    "pp（成交组 − 全部）");
  console.log("  挂不到的那批若按开盘买：" + pct(b.openMissed) + "（成交组 " + pct(b.openFilled) + "）");
  console.log("  扣 " + COST + "% 后：官方口径 " + pct(b.openAll - COST) + " · 规则写法 " + pct(b.limitFilled - COST) + "\n");
});
if (CODE) {
  console.log("── " + CODE + " 的逐笔命中 ──");
  console.log(["日        ", "收盘", "次日开", "次日低", "成交?", "开盘口径", "限价口径"].join("\t"));
  out.detail.forEach(r => console.log([r.date, r.close.toFixed(2), r.nextOpen == null ? "—" : r.nextOpen.toFixed(2),
    r.nextLow.toFixed(2), r.fill ? "✓" : "✗ 挂不到", pct(r.openRet), pct(r.limit)].join("\t")));
}
console.log("⚠ 这不是选股规则，也不改任何默认值：它只量「照这行字下单，会买到哪些、买不到哪些」。");
