/* =============================================================================
 * us_overnight.js — 隔夜美股联动因子的**取值器 + 预计算装载**（★ 2026-10-11）
 *
 * 因子定义（与 picks_factors.js 的 `EXTRA_FACTORS.usONR` 同源、只此一处实现）：
 *   factor[T] = 该 A 股所映射（**strength=1**）的美股中，「日期**严格 < A股T日**」的
 *               最大美股交易日的涨跌幅的等权均值（单位：小数，0.02 = 2%）
 *   严格 `<` 保证无前视：用的是 A股 T 日开盘前**已经收盘**的那根美股日K。
 *
 * ⚠ **为什么必须走 `us_map.js`（本模块最重要的一条）**
 *   `data/us_data.js` 里的 `US_MAP` 是**顶层 const、不走 module.exports**
 *   ⇒ `freshRequire("us_data.js").US_MAP` 恒为 `undefined` ⇒ usMap 空 ⇒ 预计算表恒为 `null`
 *   ⇒ **因子静默缺席**、看板上什么都不会变，而测试全绿。
 *   2026-10-11 实测踩过：`PC.buildCtx()` 的 `ctx.usONR === null`，而 `test_picks.js --fast` 通过。
 *   唯一正确实现是 `us_map.readUsMap(dir)`（用 vm 取顶层 const）。
 *   ⚠ 也**不许**改成 require `cross_core.js` —— 它有惰性 `require("./picks_core.js")`，
 *     会构成环 cross_core → picks_core → picks_factors → us_overnight → cross_core（实测被结构门禁抓到）。
 *
 * 缺失即缺席（**绝不补 0**）：无 cross_us / 无映射 / 该股无对应美股 / 当日无美股数据
 *   ⇒ `load()` 返回 null 或该 (日,股) 不设键；`factorAt()` 返回 null。
 *
 * 实测读数（2026-10-11 · 640 天 · strength=1 覆盖 72 只 · 与 A股日线同日历）：
 *   ★ 2026-11-06（用户点名：美股只留美股 + 新增光伏/电池两组）：`US_MAP` 125→**132** 只、
 *     strength=1 覆盖 A 股 73→**83** 只（新增 601012/688472/300274/605117/688348/300763/000591/
 *     002460/002466/603663/603659），港股 4 条映射已删；`cross_us` 回填最近 **243** 个交易日
 *     （含 14 只新标的）⇒ 真跑 `precompute` 在 2026-11-05 给出 **83** 只、新映射 **11/11** 有值。
 *   逐日截面 IC（**诚实口径**：每日一次 Spearman 再对天求均值，D=639、日均 69.1 只）
 *     cc(全天)    0.0827  t=10.53
 *     gap(跳空)   0.1426  t=18.13
 *     intra(开→收) 0.0228  t=3.00
 *   ⚠ 池化口径（(日×股) 铺平）的 IC/t 会虚高约 2.4~3.5 倍（伪重复）——
 *     复核一律用 `node --max-old-space-size=4096 tools/dev/_cross_asset_daily_ic.js`。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const usMapReader = require("./us_map.js");   /* ★ 叶子模块：读 US_MAP 的唯一实现（见 us_map.js 头） */

/** 预计算整张表：{ dayIdx: { aCode: factorDecimal } }；任何缺失都返回 null（缺席，不补 0）。
 *  ⚠ 方法名**故意不叫 `load`**：`test_picks.js` 11d 有一条静态断言 ——
 *    「整条选股链的源码里不许出现 `.load(`」（防有人把 `sentiment_archive` 的存档真读进选股）。
 *    `picks_load.js` 属于 `PICKS_SRC`（`src/core/picks_*.js` 合并扫描）⇒ 叫 `load` 会踩那条断言。
 *    改的是**我的名字**，不是断言 —— 断言该保持原来的强度。
 *  @param dir 数据根（DATA）
 *  @param ctx 需要用到 ctx.calendar（真实交易日历）与 ctx.n（天数） */
function precompute(dir, ctx) {
  try {
    if (!ctx || !ctx.calendar || !(ctx.n > 1)) return null;
    const crossDir = path.join(dir, "cross_us");
    if (!fs.existsSync(crossDir)) return null;
    /* ★ 美股映射的唯一实现：us_map（**不要**自己 require us_data.js，见文件头） */
    const um = usMapReader.readUsMap(dir);
    if (um.error || !um.usMap) return null;
    const usMap = um.usMap;
    /* A股 → [usCode]，只取 strength=1 */
    const aToUs1 = {};
    for (const uc in usMap) {
      const items = (usMap[uc] && usMap[uc].items) || [];
      for (let j = 0; j < items.length; j++) {
        if (items[j][2] !== 1) continue;
        const ac = items[j][0];
        if (!aToUs1[ac]) aToUs1[ac] = [];
        aToUs1[ac].push(uc);
      }
    }
    if (Object.keys(aToUs1).length === 0) return null;
    /* cross_us 逐日文件 → { YYYYMMDD: { usCode: close } }（只留需要的 usCode） */
    const files = fs.readdirSync(crossDir).filter(f => /^\d{8}\.json$/.test(f)).sort();
    if (files.length < 2) return null;
    const neededCodes = new Set();
    for (const codes of Object.values(aToUs1)) for (const c of codes) neededCodes.add(c);
    const usCloseByDate = {};
    for (const fname of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(crossDir, fname), "utf8"));
        const entry = {};
        for (const c of neededCodes) {
          if (raw.stocks && raw.stocks[c] && raw.stocks[c].c != null) entry[c] = raw.stocks[c].c;
        }
        if (Object.keys(entry).length > 0) usCloseByDate[fname.slice(0, 8)] = entry;
      } catch (e) { /* 单份坏了不影响其余 */ }
    }
    const usDates = Object.keys(usCloseByDate).sort();
    if (usDates.length < 2) return null;
    /* 逐 A股交易日：二分找「严格 < 当日」的最大美股日，算 strength=1 均值涨幅 */
    const cal = ctx.calendar, out = {};
    for (let di = 1; di < ctx.n; di++) {
      const ymd = cal[di];
      if (!ymd) continue;
      const dk = ymd.replace(/-/g, "");
      let lo = 0, hi = usDates.length - 1, best = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (usDates[m] < dk) { best = m; lo = m + 1; } else hi = m - 1; }
      if (best <= 0) continue;
      const curCloses = usCloseByDate[usDates[best]], prevCloses = usCloseByDate[usDates[best - 1]];
      if (!curCloses || !prevCloses) continue;
      const dayOut = {};
      for (const aCode in aToUs1) {
        const usList = aToUs1[aCode];
        let sum = 0, cnt = 0;
        for (let k = 0; k < usList.length; k++) {
          const cur = curCloses[usList[k]], prev = prevCloses[usList[k]];
          if (cur != null && prev != null && prev > 0) { sum += cur / prev - 1; cnt++; }
        }
        if (cnt > 0) dayOut[aCode] = sum / cnt;
      }
      if (Object.keys(dayOut).length > 0) out[di] = dayOut;
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch (e) { return null; }
}

/** 取某股某日的因子值（**百分数**，与 EXTRA_FACTORS 的其它项同单位）；缺席返回 null。 */
function factorAt(ctx, dayIdx, code) {
  const t = ctx && ctx.usONR;
  if (!t) return null;
  const day = t[dayIdx];
  if (!day) return null;
  const v = day[code];
  return (v == null) ? null : v * 100;
}

/** `EXTRA_FACTORS` 的登记项 —— 与取值器**同源同模块**，picks_factors 直接 push 它（元数据不会两处漂移）。
 *  sign=+1 是先验假设（美股涨→A股跟涨），若 IC 为负则假设被否，**不许翻符号说成新发现**。
 *  residOn 指 ④环节20日：回答"是不是产业链动量换了个名字"。noComposite：跨资产因子先单独量。 */
const FACTOR_REG = {
  key: "usONR", label: "隔夜美股联动(strength=1)", sign: 1,
  residOn: "f_chain", residLabel: "④环节20日(LOO)", noComposite: true
};

module.exports = { precompute, factorAt, FACTOR_REG };
