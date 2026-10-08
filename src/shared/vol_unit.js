/* =============================================================================
 * vol_unit.js — 日线成交量**单位**的唯一判定与校正（股 → 手）
 *
 * 为什么单独立一份：2026-10-08 实测抓到 `daily_bars.js` 里 **两套单位混着** ——
 *   974 只里 **859 只**给"手"、**111 只**（全部集中在 688/689）给"股"，差整整 100 倍。
 *   上游两路（腾讯日K `f[5]`、新浪 `volume`）都按代码段给不同单位，**已实测**：
 *
 *   | 代码 | 腾讯日K | 新浪日K | 快照 vol(手) | `amount ÷ v` | 换手反推流通股 |
 *   |---|---|---|---|---|---|
 *   | 688337 普源精电 | 9,618,115 | 9,618,115 | **96,181** | 快照 4514≈价×100 · 日线 45.1≈价 | 快照 **1.86 亿股**（合理）· 日线 186 亿股（不可能） |
 *   | 600667 太极实业 | 1,060,200 | 106,019,951 | **1,060,200** | 快照 1691≈价×100 · 日线 1691≈价×100 | 两者一致 |
 *
 *   ⇒ 三路互证得到的结论：**同日快照的 `vol` 就是"手"**（与 `ulist_row`/`f5`/前端同口径），
 *     而日线的 `v` 在 111 只上是"股"。
 *
 * 判定口径（**不许用"像不像 100 倍"猜**，逐只三态）：
 *   `k = 末根K线量 / 同日快照量` —— `≈1` 已是手（不动）· `≈100` 是股（整条 ÷100）·
 *   其余**判不了**（缺快照量 / 快照日期≠末根日期 / 末根量为 0 停牌 / 比值畸形）⇒ **不猜**，
 *   原样保留并把原因交给人看。
 *
 * ⚠ 为什么必须修：`picks_engine` 的成交额估算（`v×100×price`）与任何"拿绝对量过门槛"的地方
 *   会把这 111 只**放大 100 倍**（中线准入的成交额下限读的就是它）。比值类（量比/IC）不受影响。
 * ⚠ 只在"K 线末根日期 === 快照日期"时判：快照是**当天**的观测，隔天比就是拿两天的量在比。
 *
 * 消费方：`src/fetch/bars_fetch.js`（写盘前逐只校正）。守卫见 `test/test_vol_unit.js`。
 * ==========================================================================*/
"use strict";

/** 比值落到 [1-tol, 1+tol] 就算"已是手"。 */
const SAME_TOL = 0.02;
/** 比值落到 [100-tol100, 100+tol100] 就算"是股"。 */
const HUNDRED_TOL = 2;

/**
 * 单只判 + 改（**就地**改 `bar.v`）。
 * @param {string} code 6 位代码
 * @param {object} bar `{ v:number[], last?:string, ld?:string }`
 * @param {{date:string, vol:Object<string,number>}} snap 同日快照（`market_latest.json` 的 `date` 与逐只 `vol`）
 * @param {string} [lastDate] 末根 K 线日期（`bar.last` 缺失时的兜底 —— 短文件 `daily_bars.js` 用的是 `ld`，
 *   只有长文件才带 `last`；不兜这一下，整份数据会静默判成"判不了"、一只都不修）。
 * @returns {{fixed:boolean, ratio:number|null, why:string}}
 */
function fixOne(code, bar, snap, lastDate) {
  if (!bar || !Array.isArray(bar.v) || !bar.v.length) return { fixed: false, ratio: null, why: "无 v" };
  const sd = snap ? String(snap.date || "") : "";
  const bd = String(bar.last || bar.ld || lastDate || "");
  if (sd !== bd) return { fixed: false, ratio: null, why: "快照日期(" + (sd || "-") + ")≠末根日期(" + (bd || "-") + ") ⇒ 不判" };
  const sv = Number(snap.vol ? snap.vol[code] : NaN);
  if (!(sv > 0)) return { fixed: false, ratio: null, why: "快照无该只的量 ⇒ 不判" };
  const kv = Number(bar.v[bar.v.length - 1]);
  if (!(kv > 0)) return { fixed: false, ratio: null, why: "末根量为 0（停牌）⇒ 不判" };
  const r = kv / sv;
  if (Math.abs(r - 1) <= SAME_TOL) return { fixed: false, ratio: r, why: "已是手" };
  if (Math.abs(r - 100) <= HUNDRED_TOL) {
    for (let i = 0; i < bar.v.length; i++) if (bar.v[i] != null) bar.v[i] = Math.round(bar.v[i] / 100);
    return { fixed: true, ratio: r, why: "股 → 手（整条 ÷100）" };
  }
  return { fixed: false, ratio: r, why: "存疑：比值 " + r.toFixed(2) + " 既非 1 也非 100" };
}

/**
 * 批量校正（**逐只就地改**，返回台账）。
 * @param {Object<string,object>} bars code → `{v,last|ld}`
 * @param {{date:string, vol:object}} snap
 * @param {string} [lastDate] 末根日期兜底（短文件只有 `ld` 时已经是日期，这里一般不用）
 * @returns {{fixed:string[], odd:Array<{code:string,why:string}>, skipped:number, same:number}}
 */
function fixAll(bars, snap, lastDate) {
  const fixed = [], odd = [];
  let skipped = 0, same = 0;
  Object.keys(bars || {}).forEach(c => {
    const r = fixOne(c, bars[c], snap, lastDate);
    if (r.fixed) fixed.push(c);
    else if (/存疑/.test(r.why)) odd.push({ code: c, why: r.why });
    else if (r.why === "已是手") same++;
    else skipped++;
  });
  return { fixed: fixed, odd: odd, skipped: skipped, same: same };
}

module.exports = { fixOne, fixAll, SAME_TOL, HUNDRED_TOL };
