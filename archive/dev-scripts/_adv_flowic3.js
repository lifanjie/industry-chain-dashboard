const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* 第三关复核：资金流因子的**组合层**与**可成交入场**。
 *
 * 为什么必须做这两步（项目自己的教训，roadmap 二十八·C）：
 *   ① "IC 正 ≠ 选出的票能赚"：正 IC 可以由分布中段贡献，极端头部（前 1.7%）另有动力学
 *      → 必须落到"每日 top10"这一层再看一次。
 *   ② "以收盘价成交"是**不可实现**的：资金流当晚才公布。真正拿得到的是**次日开盘**
 *      → 项目已有 r["fo"+h]（次日开盘入场），本脚本直接用它做平行读数。
 *
 * 日期映射沿用 _adv_flowic2.js 已验证的交易日历（lag=0，涨跌幅吻合率 95.5%）。
 */
"use strict";
const Picks = require("../../src/core/picks_core.js");
const BT = require("../../src/core/backtest_core.js");
const { FLOWS_LONG } = require("../../data/flows_long.js");
const statsOf = BT.statsOf;
const HS = [1, 3, 5, 10];
const key = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);
const r2 = v => (v == null || !isFinite(v)) ? null : Math.round(v * 100) / 100;
const pct = v => v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%";

(async () => {
  const ctx = Picks.buildCtx(DATA, {});
  if (ctx.error) { console.error("[p3] " + ctx.error); process.exit(1); }
  const n = ctx.n;
  const cnt = {};
  Object.keys(FLOWS_LONG).forEach(c => FLOWS_LONG[c].forEach(r => { const d = key(r[0]); cnt[d] = (cnt[d] || 0) + 1; }));
  const cal = Object.keys(cnt).filter(d => cnt[d] >= Object.keys(FLOWS_LONG).length * 0.5).sort();
  const map = cal.slice(cal.length - n);
  if (map[n - 1] !== key(ctx.meta.last)) { console.error("[p3] 日历末根与 bars 不一致 → 终止"); process.exit(1); }
  console.log("[p3] 交易日历 " + map.length + " 个，末根 " + map[n - 1] + "（与 bars 一致；lag=0 已由 _adv_flowic2 用涨跌幅验证 95.5%）");

  const idx = {};
  Object.keys(FLOWS_LONG).forEach(c => {
    const pos = {}, main = []; FLOWS_LONG[c].forEach((r, i) => { pos[key(r[0])] = i; main.push(r[1]); });
    idx[c] = { pos, main };
  });
  /* 只保留四关里真正过关的两个因子 */
  function f1z(code, dstr) {   /* 当日主力净额 / 20日均|净额| */
    const s = idx[code]; if (!s) return null;
    const i = s.pos[dstr]; if (i == null || i < 20) return null;
    const m = s.main; let a = 0, k = 0;
    for (let j = i - 20; j < i; j++) { if (m[j] != null) { a += Math.abs(m[j]); k++; } }
    if (k < 15 || a <= 0 || m[i] == null) return null;
    return m[i] / (a / k);
  }
  function fpos5(code, dstr) { /* 5 日内净流入天数 0–5 */
    const s = idx[code]; if (!s) return null;
    const i = s.pos[dstr]; if (i == null || i < 5) return null;
    const m = s.main; let c = 0, k = 0;
    for (let j = i - 4; j <= i; j++) { if (m[j] != null) { k++; if (m[j] > 0) c++; } }
    return k === 5 ? c : null;
  }
  const FACTORS = [["f1z 当日主力净额/20日均|净额|", f1z], ["fpos5 5日净流入天数", fpos5]];

  const built = Picks.panelDays(ctx, { horizons: [1, 3, 5, 10, 20] });
  const days = built.days;
  const COST = Picks.CFG.roundTripCostPct, TOPN = Picks.CFG.top;

  console.log("\n===== 组合层：每日按因子取 top" + TOPN + "（与实盘同一档位）=====");
  console.log("口径：exc = 当日入选项的**池内超额**（减当日全池均值）；net = exc − 往返成本 " +
    COST + "%；");
  console.log("      cls = 当日收盘入场（**不可实现**，资金流当晚才公布）；opn = **次日开盘入场**（可实现）；");
  console.log("      t 按日算；独立窗口 = 天数 ÷ 期限\n");
  FACTORS.forEach(([label, fn]) => {
    console.log("── " + label);
    console.log("   期限   收盘exc   开盘exc   开盘net   胜率   日级t  独立窗口   前半(开盘)  后半(开盘)  重叠对照");
    [1, 3, 5, 10].forEach(h => {
      const perDayC = [], perDayO = [], perDayN = [], perDayCtrl = [], wins = [];
      let indepN = 0;
      days.forEach(d => {
        const ds = map[d.i];
        /* 池内超额基准：全池当日前瞻收益均值 */
        const all = d.rows.map(r => r["fo" + h]).filter(v => v != null && isFinite(v));
        if (all.length < 30) return;
        const base = statsOf(all).mean;
        const arr = d.rows.map(r => ({ v: fn(r.code, ds), o: r["fo" + h], c: r["f" + h] }))
          .filter(x => x.v != null && x.o != null && isFinite(x.o));
        if (arr.length < 30) return;
        arr.sort((a, b) => (b.v - a.v) || 0);
        const top = arr.slice(0, TOPN);
        const mo = statsOf(top.map(x => x.o)).mean;
        const mc = statsOf(top.map(x => x.c).filter(v => v != null)).mean;
        if (mo == null) return;
        indepN++;
        perDayO.push(mo - base); perDayN.push(mo - base - COST); perDayC.push((mc == null ? null : mc - base));
        /* 对照：随机/池内中位（当日全池均值即基准，故对照=0）；另记 top10 中位超额作稳健性 */
        wins.push(top.filter(x => x.o > base).length / top.length);
      });
      if (!perDayO.length) { console.log("   " + h + "日   样本不足"); return; }
      const so = statsOf(perDayO), sn = statsOf(perDayN), sc = statsOf(perDayC.filter(v => v != null));
      const to = so.std > 0 ? so.mean / (so.std / Math.sqrt(so.n)) : null;
      const mid = Math.floor(perDayO.length / 2);
      const h1 = statsOf(perDayO.slice(0, mid)).mean, h2 = statsOf(perDayO.slice(mid)).mean;
      const w = statsOf(wins).mean;
      console.log("   " + String(h + "日").padStart(4) +
        pct(sc.mean).padStart(10) + pct(so.mean).padStart(10) + pct(sn.mean).padStart(10) +
        (" " + (w == null ? "—" : (w * 100).toFixed(0) + "%")).padStart(7) +
        (to == null ? "—" : to.toFixed(2)).padStart(8) +
        String(indepN).padStart(9) + pct(h1).padStart(12) + pct(h2).padStart(12) +
        ("   " + (h1 != null && h2 != null && h1 > 0 && h2 > 0 ? "两半段同为正 ★" : "两半段未同正")).padStart(0));
    });
    console.log("");
  });

  console.log("★ 关键读法：'开盘exc' 为正且 '开盘net' > 0 才算**可实现**的改进；");
  console.log("  'cls' 与 'opn' 的差就是'信号在隔夜跳空里已经走掉的部分'。");
})();
