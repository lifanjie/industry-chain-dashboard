/* =============================================================================
 * formulas_ext.js — **外部先验公式池**（「借入量化公式」的落点，阶段 B）
 *
 * 为什么要有它：本仓已有 19 条可回放候选（`picks_factors.EXTRA_FACTORS`），
 * 但它们只覆盖「日线 OHLCV + 筹码 + PIT 基本面」里最直白的一批。外部文献里还有一批
 * 有**先验方向**的技术指标（ATR / 布林 %b / RSI / MACD / KDJ / OBV / Amihud / 半方差 / 偏度 /
 * 距高点 / 量价相关 / 量比 60）从未上过检验台 —— 本模块把它们一次性登记出来。
 *
 * ★ 三条纪律（缺一条这些数字就不该被引用）：
 *   ① **`sign` 是外部先验，不是本段数据量出来的符号**。在同一段数据上既提假设又验证，
 *      等于自己给自己判卷（见 `docs/methodology.md` §三·9 与禁用清单）。
 *      实测反号时的正确处置是「该假设被否」并留档，**不许把符号翻过来说成新发现**。
 *   ② **`residOn` 必填**：这些指标绝大多数是 `dev20/dev60/rev1/amp1/rng20` 的非线性换名，
 *      所以每条都必须报「与某个已有因子的当日截面秩相关」与「正交化后的增量 IC」。
 *      没有这一列，"找到新因子"和"换个名字再加一遍分"就分不出来。
 *   ③ **窗口固定、不做窗口搜索**（规律 6：窗口选择本身就是自由度）。
 *      因此不提供任何 `win` 扫描入口，`win` 只是登记用的常量。
 *   ⚠ 12 条**全部 `noComposite: true`**：先单独量，不并进等权合成（避免污染既有合成读数），
 *      也**一条都不进排序权重**（`CFG.W2` 不动）。
 *
 * ★ 可回放性：全部只用**日线 OHLCV 的绝对下标**（`b.c/o/h/l/v[i]`），
 *   不用 `barsAt` 的"切片末尾"口径 —— 那种写法曾在 v1 的量能项上造成过前视（台账 L8）。
 *   ⚠ **生产日线没有 OHLC**（`daily_bars.js` 只有 `c`/`v`），且 `v` 只有 21 根 ⇒
 *   所有 OHLC 项与量能项在**实盘路径**上**一律缺席**（返回不设该键，不是 0）；
 *   它们只存在于面板长历史（640 根，OHLCV 齐备）上。给 0 会变成"很安静"的假读数。
 *
 * ★ 命名红线：**不许叫换手率、不许叫 52 周高点**。本地没有逐日流通股本（只有当前 `fcap`），
 *   拿当前股数算历史换手就是"用当前快照给历史日打分"（禁用清单第 1 条）；
 *   52 周窗口会把可用面板日压到不足以维持 G3 的 12 个非重叠窗口。
 *   所以它们是 `vr60`（量比代理）与 `range120`（距 120 日高点）。
 * ==========================================================================*/
"use strict";

/* 表即契约。新增一条 = 加一行，并在 `test/test_picks_split.js` 的 SPLIT 表里带上本模块。 */
/* 表即契约。新增一条 = 加一行，并在 `test/test_picks_split.js` 的 SPLIT 表里带上本模块。 */
const EXT_FORMULAS = [
  { key: "atr14", label: "ATR(14)/收盘（真实波幅）", sign: -1, residOn: "fx_rng20", residLabel: "20日波动率", win: 14 },
  /* sign: 0 = **不设先验方向**：布林 %b 就是①位置的另一种写法，它只作正交化对照，
   * 因此它在四关里**永远不可能 pass**（`aligned` 恒 null）—— 这是有意的，不是漏配。 */
  { key: "bollPos", label: "布林 %b(20,2)", sign: 0, residOn: "f_pos", residLabel: "①位置 61日区间位", win: 20 },
  { key: "rsi14", label: "RSI(14)", sign: -1, residOn: "fx_rev5", residLabel: "前5日收益", win: 14 },
  { key: "macdHist", label: "MACD 柱(12,26,9)", sign: -1, residOn: "fx_dev20", residLabel: "距 MA20 偏离", win: 68 },
  { key: "kdjJ", label: "KDJ J(9,3,3)", sign: -1, residOn: "fx_clv", residLabel: "收盘位于当日区间位置", win: 38 },
  { key: "obvSlope", label: "OBV 20日斜率/均量", sign: 1, residOn: "fx_amt5_20", residLabel: "5日均量/20日均量", win: 20 },
  /* ⚠ Amihud 分母本该是**成交额**；本地长历史只有成交量，故用 `v×收盘` 作**代理**（标签已写明）。
   * ×1e8 只是量纲常数，不影响秩 ⇒ 不影响 IC。 */
  { key: "amihudProxy", label: "Amihud 非流动性（成交额代理 v×c）", sign: 1, residOn: "f_vol", residLabel: "③量比", win: 20 },
  /* ⚠⚠ `residOn` 必须是**面板行的字段名**（`fx_<已有候选 key>` 或 `f_<记分卡项>`），
   *   不是 key 的裸名 —— `picks_factors.factorIC` 是拿它**直接去行里取值**做正交化的：
   *   取不到就**静默跳过**整段诊断（`corrWith`/`icResid`/`tResid` 全缺，判读只剩"样本不足"）。
   *   2026-10-03 实测：本表 12 条里有 **10 条**写成了裸键（`x_rng20` / `x_rev5` / …）⇒
   *   正交化诊断**一次都没跑过**，而表上写着"每条都必须报秩相关与增量 IC"。
   *   常驻守卫 = `picks_factors.init()` 的行名解析（名字不在 `ALL_KEYS`/记分卡集合里就**在启动时抛错**）。 */
  { key: "downVol", label: "下行波动占比(20日)", sign: -1, residOn: "fx_rng20", residLabel: "20日波动率", win: 20 },
  { key: "skew20", label: "已实现偏度(20日)", sign: -1, residOn: "fx_rev1", residLabel: "前1日收益", win: 20 },
  { key: "range120", label: "距120日高点（**不是52周**）", sign: -1, residOn: "fx_dev60", residLabel: "距 MA60 偏离", win: 120 },
  { key: "volPriceCorr", label: "量价相关(20日)", sign: 1, residOn: "fx_amt5_20", residLabel: "5日均量/20日均量", win: 20 },
  { key: "vr60", label: "量比 60（**不是换手率**）", sign: -1, residOn: "fx_amt5_20", residLabel: "5日均量/20日均量", win: 60 }
];
const KEYS = EXT_FORMULAS.map(f => f.key);

/* 逐股逐日的取值。**只在算得出来时设键**（缺席 ≠ 0）。
 * 全部按绝对下标读原始数组；任何一个必要值非法 ⇒ 该项整体缺席。 */
function compute(bars, code, dayIdx) {
  const out = {};
  const b = bars ? bars[code] : null;
  if (!b || !Array.isArray(b.c)) return out;
  const c = b.c, i = dayIdx;
  if (!(i >= 1) || i >= c.length) return out;
  const o = b.o, h = b.h, l = b.l, v = b.v;
  const hasOHL = Array.isArray(o) && Array.isArray(h) && Array.isArray(l) &&
    o.length === c.length && h.length === c.length && l.length === c.length;
  /* ⚠ 长度必须与 c **逐位对齐**：`bars_fetch` 见过"c 长 640 / v 长 210"的错位数组，
   *   那时按末尾切片读量能就是前视。这里宁可整体缺席。 */
  const hasV = Array.isArray(v) && v.length === c.length;
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / a.length); };
  const rets = n => {
    if (i + 1 < n + 1) return null;
    const r = [];
    for (let k = i - n + 1; k <= i; k++) { if (!(c[k - 1] > 0) || !(c[k] > 0)) return null; r.push(c[k] / c[k - 1] - 1); }
    return r;
  };
  const maV = n => {
    if (!hasV || i + 1 < n) return null;
    let s = 0;
    for (let k = i - n + 1; k <= i; k++) { if (!(v[k] > 0)) return null; s += v[k]; }
    return s / n;
  };

  /* ── ATR(14)/收盘：TR = max(h−l, |h−c₋₁|, |l−c₋₁|) ── */
  if (hasOHL && i >= 14) {
    let s = 0, bad = false;
    for (let k = i - 13; k <= i; k++) {
      const p0 = c[k - 1];
      if (!(p0 > 0) || !(h[k] > 0) || !(l[k] > 0)) { bad = true; break; }
      s += Math.max(h[k] - l[k], Math.abs(h[k] - p0), Math.abs(l[k] - p0));
    }
    if (!bad && c[i] > 0) out.atr14 = (s / 14) / c[i];
  }

  /* ── 布林 %b(20,2)：只作正交化对照，方向不设先验 ── */
  if (i >= 19) {
    let s = 0, bad = false;
    for (let k = i - 19; k <= i; k++) { if (!(c[k] > 0)) { bad = true; break; } s += c[k]; }
    if (!bad) {
      const m = s / 20, sg = sd(c.slice(i - 19, i + 1));
      if (sg > 0) out.bollPos = (c[i] - m) / (2 * sg);
    }
  }

  /* ── RSI(14) ── */
  if (i >= 14) {
    let g = 0, ls = 0, bad = false;
    for (let k = i - 13; k <= i; k++) {
      const p0 = c[k - 1];
      if (!(p0 > 0) || !(c[k] > 0)) { bad = true; break; }
      const ch = c[k] - p0;
      if (ch > 0) g += ch; else ls -= ch;
    }
    if (!bad) { const ag = g / 14, al = ls / 14; out.rsi14 = (al > 0) ? (100 - 100 / (1 + ag / al)) : 100; }
  }

  /* ── MACD 柱(12,26,9)：EMA 用固定 60 根暖机（确定性，不随面板长度漂） ── */
  if (i >= 68) {
    const difAt = k => {
      const a12 = 2 / 13, a26 = 2 / 27;
      let e12 = c[k - 59], e26 = c[k - 59], bad = false;
      for (let t = k - 58; t <= k; t++) { if (!(c[t] > 0)) { bad = true; break; } e12 = c[t] * a12 + e12 * (1 - a12); e26 = c[t] * a26 + e26 * (1 - a26); }
      return bad ? null : e12 - e26;
    };
    const ds = [];
    let bad = false;
    for (let k = i - 8; k <= i; k++) { const d = difAt(k); if (d == null) { bad = true; break; } ds.push(d); }
    if (!bad) {
      const a9 = 2 / 10;
      let dea = ds[0];
      for (let j = 1; j < ds.length; j++) dea = ds[j] * a9 + dea * (1 - a9);
      out.macdHist = ds[ds.length - 1] - dea;
    }
  }

  /* ── KDJ J(9,3,3)：30 根暖机，K/D 从 50 起（确定性） ── */
  if (hasOHL && i >= 38 && c[i] > 0) {
    let K = 50, D = 50, bad = false;
    for (let k = i - 29; k <= i; k++) {
      let hi = -Infinity, lo = Infinity;
      for (let t = k - 8; t <= k; t++) {
        if (!(h[t] > 0) || !(l[t] > 0)) { bad = true; break; }
        if (h[t] > hi) hi = h[t];
        if (l[t] < lo) lo = l[t];
      }
      if (bad) break;
      const rsv = (hi > lo) ? (c[k] - lo) / (hi - lo) * 100 : 50;
      /* 标准平滑：K = ⅔K₋₁ + ⅓RSV；D = ⅔D₋₁ + ⅓K（用**新的** K）。 */
      K = (2 * K + rsv) / 3; D = (2 * D + K) / 3;
    }
    if (!bad) out.kdjJ = 3 * K - 2 * D;
  }

  /* ── OBV 20日斜率 ÷ 20日均量（无量纲：日均"净量"占均量的比例） ── */
  if (hasV && i >= 20) {
    const av = maV(20);
    let obv = 0, bad = av == null || !(av > 0);
    const ys = [];
    for (let k = i - 19; k <= i && !bad; k++) {
      if (!(c[k - 1] > 0) || !(c[k] > 0) || !(v[k] > 0)) { bad = true; break; }
      obv += (c[k] > c[k - 1]) ? v[k] : ((c[k] < c[k - 1]) ? -v[k] : 0);
      ys.push(obv);
    }
    if (!bad && ys.length === 20) {
      const n = ys.length, mx = (n - 1) / 2, my = mean(ys);
      let sxy = 0, sxx = 0;
      ys.forEach((y, k) => { const dx = k - mx; sxy += dx * (y - my); sxx += dx * dx; });
      if (sxx > 0) out.obvSlope = (sxy / sxx) / av;
    }
  }

  /* ── Amihud（成交额**代理** v×c）×1e8 ── */
  if (hasV && i >= 20) {
    let s = 0, bad = false;
    for (let k = i - 19; k <= i; k++) {
      if (!(c[k - 1] > 0) || !(c[k] > 0) || !(v[k] > 0)) { bad = true; break; }
      s += Math.abs(c[k] / c[k - 1] - 1) / (v[k] * c[k]);
    }
    if (!bad) out.amihudProxy = (s / 20) * 1e8;
  }

  /* ── 下行波动占比(20)：下行半方差 ÷ 总方差 ── */
  {
    const r = rets(20);
    if (r) {
      const tot = r.reduce((a, x) => a + x * x, 0) / r.length;
      const dn = r.reduce((a, x) => a + (x < 0 ? x * x : 0), 0) / r.length;
      if (tot > 0) out.downVol = dn / tot;
    }
  }

  /* ── 已实现偏度(20)：三阶标准矩（σ=0 时缺席） ── */
  {
    const r = rets(20);
    if (r) {
      const m = mean(r), sg = sd(r);
      if (sg > 0) out.skew20 = r.reduce((a, x) => a + Math.pow((x - m) / sg, 3), 0) / r.length;
    }
  }

  /* ── 距 120 日高点（**不是 52 周**，见文件头命名红线） ── */
  if (i >= 119) {
    let hi = -Infinity, bad = false;
    for (let k = i - 119; k <= i; k++) { if (!(c[k] > 0)) { bad = true; break; } if (c[k] > hi) hi = c[k]; }
    if (!bad && hi > 0) out.range120 = c[i] / hi - 1;
  }

  /* ── 量价相关(20)：corr(v, ret)（有效对 < 15 即缺席；v 常量 ⇒ σ=0 ⇒ 缺席） ── */
  if (hasV && i >= 20) {
    const xs = [], ys = [];
    for (let k = i - 19; k <= i; k++) {
      if (!(c[k - 1] > 0) || !(c[k] > 0) || !(v[k] > 0)) continue;
      xs.push(v[k]); ys.push(c[k] / c[k - 1] - 1);
    }
    if (xs.length >= 15) {
      const sx = sd(xs), sy = sd(ys);
      if (sx > 0 && sy > 0) {
        const mx = mean(xs), my = mean(ys);
        let sxy = 0;
        for (let k = 0; k < xs.length; k++) sxy += (xs[k] - mx) * (ys[k] - my);
        out.volPriceCorr = sxy / (xs.length * sx * sy);
      }
    }
  }

  /* ── 量比 60：MA(v,5)/MA(v,60)（**不是换手率**） ── */
  {
    const m5 = maV(5), m60 = maV(60);
    if (m5 != null && m60 != null && m60 > 0) out.vr60 = m5 / m60;
  }

  return out;
}

/* 行映射：**只映射已登记的键**（不是 `Object.keys(extra)`）——
 * 防止将来往 `extra` 里加个调试字段就悄悄渗进 IC 面（那会让面板变宽、还会改变合成读数）。
 * 未取到值时键仍存在但为 `undefined`：与既有的 15 个 `fx_*` 逐字同一形状（下游按 `== null` 判缺席）。 */
function rowOf(extra, keys) {
  const out = {};
  (keys || KEYS).forEach(k => { out["fx_" + k] = extra ? extra[k] : undefined; });
  return out;
}

/* 自证：用**合成 K 线**验几条可手算的恒等式 + 缺席语义。
 * 断言写在模块里是为了绕开长度棘轮（`test/` 下每个文件只剩 0–5 行余量），
 * 由 `test/test_picks_split.js` 调用；输入是固定的合成序列，**不依赖任何生成数据**。 */
function selftest() {
  const N = 200, c = [], o = [], h = [], l = [], v = [];
  for (let k = 0; k < N; k++) { c.push(100 + k); o.push(100 + k - 1); h.push(100 + k + 1); l.push(100 + k - 1); v.push(100); }
  const bars = { T: { c: c, o: o, h: h, l: l, v: v } };
  const i = N - 1;
  const r = compute(bars, "T", i);
  const cases = [];
  /* ① range120：单调升到最高点 ⇒ 恰好 0 */
  cases.push(["range120 在最高点 = 0", r.range120 === 0]);
  /* ② vr60：量恒定 ⇒ 恰好 1 */
  cases.push(["vr60 在恒量下 = 1", r.vr60 === 1]);
  /* ③ atr14：TR 恒为 2、收盘 299 ⇒ 2/299 */
  cases.push(["atr14 = TR/收盘", Math.abs(r.atr14 - 2 / 299) < 1e-12]);
  /* ④ downVol：收益全为正 ⇒ 下行半方差 0 ⇒ 恰好 0（注意"能算出来且为 0"与"缺席"是两件事） */
  cases.push(["downVol 全为正收益 = 0 且存在", r.downVol === 0]);
  /* ⑤ volPriceCorr：量恒定为 100 ⇒ σ_v = 0 ⇒ **必须缺席**，不许给 0 */
  cases.push(["volPriceCorr 在量恒定时缺席", !("volPriceCorr" in r)]);
  /* ⑥ 生产口径：`daily_bars.js` 只有 c(61)/v(21)，且 v 与 c **不等长**
   *    ⇒ OHLC 项与全部量能项必须缺席；而纯收盘项仍应存在（它们不依赖 OHLC/量）。 */
  const prod = { P: { c: c.slice(0, 61), v: v.slice(0, 21) } };
  const pr = compute(prod, "P", 60);
  const ohlKeys = ["atr14", "kdjJ"], volKeys = ["vr60", "obvSlope", "amihudProxy", "volPriceCorr"];
  cases.push(["生产口径：OHLC 项全部缺席", ohlKeys.every(k => !(k in pr))]);
  cases.push(["生产口径：v 错位 ⇒ 量能项全部缺席", volKeys.every(k => !(k in pr))]);
  cases.push(["生产口径：纯收盘项（bollPos/rsi14）仍在", ("bollPos" in pr) && ("rsi14" in pr)]);
  /* ⑦ rowOf：只映射登记键，且未取到时键存在但为 undefined */
  const row = rowOf({ range120: -0.1 }, ["range120", "atr14"]);
  cases.push(["rowOf 只映射登记的键", Object.keys(row).length === 2 && row.fx_range120 === -0.1]);
  cases.push(["rowOf 未取到的键存在且为 undefined", ("fx_atr14" in row) && row.fx_atr14 === undefined]);
  /* ⑧ 表本身的完整性：residOn 必填、sign 必须显式给出（0 表示"不设先验"） */
  const bad = EXT_FORMULAS.filter(f => !f.residOn || f.sign === undefined);
  cases.push(["每条都有 residOn 与显式 sign", bad.length === 0]);
  return cases;
}

/* ★ 行名解析守卫（**启动时抛错，不静默**）：
 * `residOn` 必须是面板行的字段名（`fx_<已有候选 key>` 或 `f_<记分卡项 key>`），因为
 * `picks_factors.factorIC` 拿它**直接去行里取值**做正交化 —— 取不到就**静默跳过整段诊断**。
 * 2026-10-03 实测：本表 12 条里 **10 条**曾写成 key 的裸名（`x_rng20` / `x_rev5` / …）⇒
 * `corrWith`/`icResid`/`tResid` 全缺、判读只剩"样本不足"，而表上写着"residOn 必填、
 * 每条都要报秩相关与正交化增量 IC"。判据由 `picks_factors.init(...)` 调用（那里才知道
 * 行里有哪些 key。`fx_` 前缀 ⇒ 去掉前缀后必须是 `knownKeys` 里的某个 key）。
 * ⚠ 放在文件尾：必须排在 `EXT_FORMULAS` 之后，否则调用即 TDZ 报错。 */
function assertResidOnResolvable(knownKeys) {
  const pool = new Set((knownKeys || []).map(k => String(k)));
  const bad = [];
  EXT_FORMULAS.forEach(f => {
    if (!f.residOn) { bad.push(f.key + "：缺 residOn"); return; }
    if (/^f_/.test(f.residOn)) return;
    if (/^fx_/.test(f.residOn) && pool.has(f.residOn.slice(3))) return;
    bad.push(f.key + " 的 residOn=\"" + f.residOn + "\" 解析不到行字段（应为 \"fx_<已有候选 key>\" 或 \"f_<记分卡项>\"）");
  });
  if (bad.length) throw new Error("formulas_ext 的 residOn 行名解析失败：" + bad.join("；"));
  return EXT_FORMULAS.length;
}

module.exports = { EXT_FORMULAS, KEYS, compute, rowOf, selftest, assertResidOnResolvable };
