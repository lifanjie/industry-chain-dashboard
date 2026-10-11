/* =============================================================================
 * picks_factors.js — 候选因子与 IC（P2 第 7 步从 picks_core.js 拆出，590 行）
 *
 * 内容（原样搬运，逐字节未改）：
 *   `charAt`        股性读数（σ/振幅/大涨/涨停 → s；**无 OHLC 就返回 null**，不给 0）
 *   `EXTRA_FACTORS` 候选因子表（19 项：量价/资金/股性/PIT 基本面/筹码…）
 *   `extraFactors`  逐股逐日的候选因子取值（**只用日线 OHLCV** ⇒ 全部可回放）
 *   `IC_FACTORS`    记分卡 6 项 + 候选 19 项 = 25 项因子定义（IC 与组合层共用同一份）
 *   `verdictIC`     单因子 IC 的结论措辞（样本不足/不稳定/无预测力/正负向 × 显著性 × 方向一致性）
 *   `factorIC`      逐期限 IC 统计（**结果级 memo 的四个目标之一**）
 *   `charCheck`     股性专项：一致性 / 逐期限四关 / 正交化 / 今日分布 / 结论
 *   `compositeIC`   候选等权合成的 IC（CLI ②与组合层③必须用同一批分量）
 *
 * 为什么这么切：`node tools/picks_split_plan.js --group=charAt,EXTRA_FACTORS,extraFactors,IC_FACTORS,
 * verdictIC,factorIC,charCheck,compositeIC` 量出「② 需要注入的顶层函数 = 2（`panelDays`/`hasOHLC`）、
 * ③ 引用的模块级常量 = 4」——
 *   ③ 里 `fitOLS`（→ `picks_stats.js`）、`statsOf`（→ `backtest_core.js`）、`SCREEN`（→ `picks_screen.js`）
 *      都是同层、直接 require；**只有 `CFG` 必须注入**（本模块不 require picks_core，那会成环，
 *      且循环 require 在顶层取属性时会静默拿到半成品 exports）。
 *   ② 的 `panelDays`/`hasOHLC` 是宿主的大函数，反向 require 会成环 ⇒ 同样由宿主注入。
 *
 * ★ `factorIC` 的**结果级 memo 接线留在宿主**：`factorIC = memoWrap("factorIC", factorIC)` 是"重新赋值
 *   函数声明"的写法，宿主保留一个 `let factorIC = Factors.factorIC` 别名即可，键名与行为都不变。
 *   组内没有互相调用（实测 ①：四个函数两两不调用），所以不存在"模块内调用绕过 memo"的问题。
 *
 * ★ 依赖方向：`core → core`（同层，允许）。宿主用法：
 *   `const Factors = require("./picks_factors.js"); Factors.init({ CFG, panelDays, hasOHLC });`
 * ==========================================================================*/
"use strict";
const Stats = require("./picks_stats.js");
const BTStats = require("./backtest_stats.js");   /* ★ 统计原语是零依赖叶子：不再反向 require backtest_core（那会成加载期环） */
const Screen = require("./picks_screen.js");
const ExtFormulas = require("./formulas_ext.js");   /* ★ 阶段 B：外部先验公式池（12 条，表驱动） */
const LuYear = require("./lu_year.js");            /* ★ 近一年涨停次数：判定/窗口的唯一实现（复用 limitOf） */

const fitOLS = Stats.fitOLS, round = Stats.round, round1 = Stats.round1, rankIC = Stats.rankIC, avgRanks = Stats.avgRanks;
const statsOf = BTStats.statsOf;
const SCREEN = Screen.SCREEN;

/* 宿主注入（对象本身，不拷贝；函数是引用，宿主重新赋值 memo 包装也不影响这里已经拿到的那份）。 */
let CFG = null, panelDays = null, hasOHLC = null;
function init(deps) {
  if (!deps || typeof deps !== "object" || !deps.CFG) throw new Error("picks_factors.init 需要 { CFG, panelDays, hasOHLC }");
  if (typeof deps.panelDays !== "function") throw new Error("picks_factors.init 需要 panelDays（宿主注入，避免 require 成环）");
  if (typeof deps.hasOHLC !== "function") throw new Error("picks_factors.init 需要 hasOHLC（同上）");
  CFG = deps.CFG; panelDays = deps.panelDays; hasOHLC = deps.hasOHLC;
  ExtFormulas.assertResidOnResolvable(ALL_KEYS);   /* ★ 行名解析守卫：错名在这里炸，不静默跳过正交化 */
  return module.exports;
}
const need = () => { if (!CFG) throw new Error("picks_factors 未 init：请先 require(\"./picks_factors.js\").init({ CFG, panelDays, hasOHLC })"); return CFG; };


function charAt(bars, code, dayIdx, win) {
  const C = CFG.CHAR;
  const w = win || C.win;
  const b = bars ? bars[code] : null;
  if (!b || !Array.isArray(b.c) || !hasOHLC(bars, code)) return null;
  const i = dayIdx;
  if (i < w || i >= b.c.length) return null;
  const chg = [], amp = [];
  for (let k = i - w + 1; k <= i; k++) {
    const p0 = b.c[k - 1], p1 = b.c[k];
    if (!(p0 > 0) || !(p1 > 0)) return null;
    chg.push((p1 / p0 - 1) * 100);
    const h = b.h[k], l = b.l[k];
    if (!(h > 0) || !(l > 0)) return null;
    amp.push((h - l) / p0 * 100);
  }
  const n = chg.length;
  const mu = chg.reduce((a, x) => a + x, 0) / n;
  const sigma = Math.sqrt(chg.reduce((a, x) => a + (x - mu) * (x - mu), 0) / n);
  const avgAmp = amp.reduce((a, x) => a + x, 0) / amp.length;
  const big = chg.filter(x => Math.abs(x) >= C.bigPct).length;
  const lu = chg.filter(x => x >= C.limitPct).length;
  const s = sigma * C.W_SIGMA + avgAmp * C.W_AMP + big * C.W_BIG + lu * C.W_LU;
  return { s: round(s, 1), sigma: round(sigma, 2), amp: round(avgAmp, 2), big: big, lu: lu,
    days: n, win: w, turnoverIncluded: false };
}

/* ============================================================================
 * 因子 × 期限 IC 矩阵 —— 「尺度匹配原则」的可测版本
 *
 * 为什么需要它：一套 50 分的记分卡里只有 12 分是短期量（量比），其余 38 分是 20–61 日慢变量；
 * 拿它做 1–5 日持有就是**尺度错配**。要判断"哪个因子适合哪个期限"，不能看总分，
 * 必须把每个因子单独拎出来、在每个期限上量它的预测力。
 *
 * 口径：
 *   · **rank-IC**（Spearman，含并列取平均秩）：按日把因子值与前瞻收益各转秩再相关 ——
 *     抗极值、且与打分函数的具体形状无关（我们只关心排序能力）
 *   · **逐日算完再平均**，不是把所有股票日混在一起算 —— 否则会被"某些天全市场同涨"主导
 *   · 同时给**前后半段**的 IC：只有两半同号才允许进入对应期限的策略（防单段拟合）
 *   · 因子当日全截面为常数 → 该日记 null（**不记 0**，否则会稀释均值）
 *   · 每个因子带 `sign`（设计方向）：①位置是"越低越好"故 sign=-1，
 *     于是 `aligned` 才能回答"这个因子在该期限上是否按设计方向起作用"。
 * ==========================================================================*/
/* ============================================================================
 * 候选因子池（**全部只用日线 OHLCV 算，因此都可回放**）
 *
 * 为什么要它：IC 矩阵此前只量了"已经在记分卡里的四个因子"，于是"还能不能优化"
 * 这个问题根本没被问全 —— 没被量过的因子不等于没用的因子。
 * 这里把日线能算出的、文献上对 1–5 日尺度有说法的一批因子一次性摆上来量。
 *
 * ★ 关于 sign（方向假设）：下列符号是**先验假设**，不是发现。它们来自本会话早先
 *   测到的"短线反转"（②③ 的 IC 为负、与设计方向相反）。因此这些假设**必须在
 *   留出段上复核** —— 在同一段数据上既提出假设又验证它，等于自己给自己判卷。
 *   所以判读里同时给 h1/h2 两半段与 t 值，只有"两半段同号 + |t|≥2"才算数。
 * ==========================================================================*/
const EXTRA_FACTORS = [
  { key: "rev1", label: "前1日收益（短期反转）", sign: -1 },
  { key: "rev5", label: "前5日收益", sign: -1 },
  { key: "gap1", label: "隔夜跳空（开/昨收）", sign: -1 },
  { key: "amp1", label: "当日振幅", sign: -1 },
  { key: "clv", label: "收盘位于当日区间位置", sign: -1 },
  { key: "dev5", label: "距 MA5 偏离", sign: -1 },
  { key: "dev20", label: "距 MA20 偏离", sign: -1 },
  { key: "dev60", label: "距 MA60 偏离", sign: -1 },
  { key: "rng20", label: "20日波动率", sign: -1 },
  { key: "up20", label: "20日上涨天数占比", sign: -1 },
  { key: "amt5_20", label: "5日均量/20日均量", sign: -1 },
  { key: "lu1y", label: "近一年涨停次数（244日）", sign: 1 },
  /* ★ 股性（可回放版）：**sign = +1 是被检验的命题本身**，不是事后选的方向 ——
   *   v1 给"高股性"加 12 分，本项就是把这个主张放上检验台。若 IC 为负，
   *   结论是"该主张被否"，**不许把符号翻过来说成"找到了低活跃因子"**（那是同一段数据上的二次假设）。
   *   residOn: 与该因子相关性最高的记分卡项是 ③量比 → 必须报正交化后的增量 IC，
   *   否则可能只是"把量比换个名字再加一遍分"。
   *   noComposite: 方向未定，先不并进等权合成，避免污染既有的合成读数。 */
  { key: "char30", label: "股性30日（可回放：σ/振幅/大涨/涨停）", sign: 1,
    residOn: "f_vol", residLabel: "③量比", noComposite: true },
  /* ★ PIT 基本面（本轮新增）：**可回放**的中线输入。
   *   为什么是它们：中线板自己写着"真正的分野是输入"，而基本面此前**只当门槛**（质量 A/B）、
   *   从未当过排序；fin_data.js 791/791 都有公告日 nd，所以这两项今天就能回放，不必等存档。
   *   ⚠ 与"候选池只用日线 OHLCV"那条不变量并存的前提是**必须先过公告日门槛** ——
   *     否则就是把未来财报放进历史日。规则与 quality.gradeAt 同源（见 CFG.PIT 注释）。 */
  { key: "fyq1", label: "26Q1 净利同比（PIT：年报/一季报截止日后）", sign: 1, noComposite: true },
  { key: "froeH1", label: "26H1 加权ROE（PIT：中报公告日前缺席）", sign: 1,
    residOn: "f_trend", residLabel: "②趋势 20日涨幅", noComposite: true },
  /* ★ 环节广度（本轮新增）：替掉 ④环节20日 那个**两半段反号**的代理。
   *   ④ 奖励的是"环节平均涨幅"，而路线图第 17 轮早已指出那等于奖励均值回归最强的一类；
   *   广度（成员站上 MA20 的占比）是参与度，不易被单一权重股带偏。
   *   residOn 指向 ④ 正是要回答"广度是不是链涨幅换了个名字"。 */
  { key: "chainBreadth", label: "环节广度（成员站上MA20占比）", sign: 1,
    residOn: "f_chain", residLabel: "④环节20日(LOO)", noComposite: true },
  /* ★ 筹码（CYQ，本轮新增）：**本项目第一次把"筹码"放上检验台**。
   *   为什么现在才敢量：筹码分布是"日K + 换手率"的**逐日因果递推**（cyq_core.js，已与外部实现
   *   逐字段比对 0 偏差；cyq_bars_long.js 留了 600 天、与 DATES_LONG 按位对齐），
   *   所以每一项在历史每一天都能 **point-in-time** 算出来，不存在"用当前快照给历史日打分"的前视。
   *   ⚠ sign 是**先验假设**，不是事后挑的方向：
   *     获利比例高 = 上方套牢盘少（+1）；90% 集中度高 = 成本分散、分歧大（−1）；
   *     获利盘 5 日变化为正 = 筹码在向获利区转移（+1）；集中度 20 日变化为负 = 收敛（−1）。
   *     若 IC 与假设相反，结论是"该假设被否"，**不许把符号翻过来说成新发现**（同一段数据的二次假设）。
   *   noComposite：先单独量，不并进等权合成，避免污染既有合成读数。
   *   residOn：**必须报正交化后的增量** —— 获利比例几乎就是"位置"的另一种说法（都在描述
   *     "现价在近期区间里的高低"），不排除这一项就可能只是把 ①位置 换个名字再加一遍。 */
  { key: "cyqW", label: "筹码·获利比例", sign: 1, residOn: "f_pos", residLabel: "①位置 61日区间位", noComposite: true },
  { key: "cyqK", label: "筹码·90%成本集中度", sign: -1, residOn: "f_pos", residLabel: "①位置 61日区间位", noComposite: true },
  { key: "cyqTw5", label: "筹码·获利盘5日变化", sign: 1, residOn: "f_trend", residLabel: "②趋势 20日涨幅", noComposite: true },
  { key: "cyqTk20", label: "筹码·集中度20日变化", sign: -1, residOn: "f_trend", residLabel: "②趋势 20日涨幅", noComposite: true },
  /* ★ 隔夜美股联动（★ 2026-10-11）：对应美股 T-1 日涨跌幅（strength=1 均值）。
   * 验证链：原始IC=0.121(t=25.5) → 行业+市值+beta中性化 IC=0.064(t=13.5,保留53%)
   *   → frozenAt=2026-08-01 真新样本44天 1日IC=0.135(t=7.62) 3/4期限通过。
   * 数据源：ctx.usONR（由 picks_load.buildCtx 预计算，缺则整体缺席）。
   * sign=+1 是先验假设（美股涨→A股跟涨）；若 IC 为负则假设被否。
   * residOn f_chain：回答"是不是产业链动量换了个名字"。
   * noComposite：跨资产因子，先单独量，不并进等权合成。 */
  { key: "usONR", label: "隔夜美股联动(strength=1)", sign: 1,
    residOn: "f_chain", residLabel: "④环节20日(LOO)", noComposite: true }
];
EXTRA_FACTORS.push.apply(EXTRA_FACTORS, ExtFormulas.EXT_FORMULAS);   /* ★ 外部先验公式并入候选表（加一条公式只改 formulas_ext.js） */
const ALL_KEYS = EXTRA_FACTORS.map(f => f.key);   /* 行映射的唯一键表（内置 19 + 外部 12；`Formulas.rowOf` 只映射登记键） */

/* 全部按**绝对索引**读原始数组（barsAt 只给 c/v；OHLC 要直接读，且必须用 dayIdx 而不是切片末尾） */
function extraFactors(ctx, code, dayIdx) {
  const b = ctx.bars ? ctx.bars[code] : null;
  const out = {};
  Object.assign(out, ExtFormulas.compute(ctx.bars, code, dayIdx));   /* ★ 外部公式：缺席即不设键，绝不给 0 */
  if (!b || !Array.isArray(b.c) || dayIdx < 1 || dayIdx >= b.c.length) return out;
  const c = b.c, i = dayIdx, pct = (a, z) => (a > 0 && z > 0) ? (z / a - 1) * 100 : null;
  if (i >= 1) out.rev1 = pct(c[i - 1], c[i]);
  if (i >= 5) out.rev5 = pct(c[i - 5], c[i]);
  const o = b.o, h = b.h, l = b.l;
  const hasO = Array.isArray(o) && Array.isArray(h) && Array.isArray(l) && o.length === c.length;
  if (hasO && c[i - 1] > 0 && o[i] > 0) {
    out.gap1 = (o[i] / c[i - 1] - 1) * 100;
    if (h[i] > 0 && l[i] > 0) {
      out.amp1 = (h[i] - l[i]) / c[i - 1] * 100;
      out.clv = (h[i] > l[i]) ? (c[i] - l[i]) / (h[i] - l[i]) : null;
    }
  }
  const maOf = (n) => {
    if (i + 1 < n) return null;
    let s = 0;
    for (let k = i - n + 1; k <= i; k++) { if (!(c[k] > 0)) return null; s += c[k]; }
    return s / n;
  };
  const m5 = maOf(5), m20 = maOf(20), m60 = maOf(60);
  if (m5) out.dev5 = (c[i] / m5 - 1) * 100;
  if (m20) out.dev20 = (c[i] / m20 - 1) * 100;
  if (m60) out.dev60 = (c[i] / m60 - 1) * 100;
  if (i >= 20) {
    const r = [];
    for (let k = i - 19; k <= i; k++) {
      if (c[k - 1] > 0 && c[k] > 0) r.push(c[k] / c[k - 1] - 1);
    }
    if (r.length >= 15) {
      const mu = r.reduce((a, x) => a + x, 0) / r.length;
      out.rng20 = Math.sqrt(r.reduce((a, x) => a + (x - mu) * (x - mu), 0) / r.length) * 100;
      out.up20 = r.filter(x => x > 0).length / r.length * 100;
    }
  }
  const v = b.v;
  if (Array.isArray(v) && v.length === c.length) {
    let s5 = 0, s20 = 0, n5 = 0, n20 = 0;
    for (let k = Math.max(0, i - 19); k <= i; k++) {
      const x = v[k];
      if (x == null || !(x > 0)) continue;
      n20++; s20 += x;
      if (k > i - 5) { n5++; s5 += x; }
    }
    if (n5 === 5 && n20 >= 15 && s20 > 0) out.amt5_20 = (s5 / 5) / (s20 / n20);
  }
  /* 股性（可回放）：无 OHLC / K 线不足 → 缺席（不给 0） */
  const ch = charAt(ctx.bars, code, dayIdx, CFG.CHAR.win);
  if (ch) out.char30 = ch.s;
  /* 近一年涨停次数（244 日；与 scoreAt 的第 5 项**同一个实现**，缺席即不设键 ⇒ 不给 0） */
  const luY = LuYear.count(ctx.bars, code, dayIdx);
  if (luY) out.lu1y = luY.n;
  /* ── 筹码（CYQ）候选 ─────────────────────────────────────────────────
   * 只在 ctx.cyqOk 时计算：筹码长历史必须与日线长历史**同一条日期轴**
   * （长度与末日都一致），否则 dayIdx 会张冠李戴 —— 宁可整体缺席，也不出错位的数。
   * 单位：文件里 w/k 是"小数 ×1000"（136 = 13.6%），这里 /10 换成百分数；变化量是百分点 pp。
   * 缺失（新股/停牌/未上市）→ 该项缺席，不给 0。 */
  if (ctx.cyqOk) {
    const q = ctx.cyq.series[code];
    if (q && Array.isArray(q.w) && i < q.w.length) {
      const W = q.w[i], K = Array.isArray(q.k) ? q.k[i] : null;
      if (W != null) out.cyqW = W / 10;
      if (K != null) out.cyqK = K / 10;
      if (W != null && i >= 5 && q.w[i - 5] != null) out.cyqTw5 = (W - q.w[i - 5]) / 10;
      if (K != null && i >= 20 && q.k[i - 20] != null) out.cyqTk20 = (K - q.k[i - 20]) / 10;
    }
  }
  /* ── PIT 基本面（本轮新增）──────────────────────────────────────────────
   * 只用**截至该交易日已经公告**的财报：日期取 ctx.ymdOfCode（逐股真实交易日），
   * 规则与 quality.gradeAt 同源 —— 中报字段等 nd，年报/一季报字段等 4/30。
   * 未公告 → **缺席（null）**，不给 0（给 0 会变成"增速为零"的假读数）。 */
  const fin = ctx.fin ? ctx.fin[code] : null;
  if (fin) {
    const ymd = ctx.ymdOfCode ? ctx.ymdOfCode(code, dayIdx) : null;
    const norm = s => String(s == null ? "" : s).replace(/[^0-9]/g, "").slice(0, 8);
    const d = norm(ymd), nd = norm(fin.nd);
    const afterQ1 = d.length === 8 && d >= (ctx.pitQ1 || CFG.PIT.q1Deadline);
    const afterNd = !(nd.length === 8 && d.length === 8 && nd > d);
    if (afterQ1 && fin.yq1 != null && isFinite(fin.yq1)) out.fyq1 = fin.yq1;
    if (afterNd && fin.roeH1 != null && isFinite(fin.roeH1)) out.froeH1 = fin.roeH1;
  }
  /* ── 隔夜美股联动（★ 2026-10-11）──────────────────────────────────────
   * 从 ctx.usONR[dayIdx][code] 读取预计算值（picks_load.buildCtx 负责）。
   * 值是 strength=1 对应美股 T-1 日涨跌幅均值（小数，如 0.02 = 2%）。
   * 缺失（无 cross_us 数据 / 该股无映射 / 当日无美股数据）→ 缺席，不给 0。 */
  if (ctx.usONR && ctx.usONR[i] && ctx.usONR[i][code] != null) {
    out.usONR = ctx.usONR[i][code] * 100;   /* 转为百分数，与其他因子单位一致 */
  }
  /* 环节广度（可回放）：本股所在环节里"站上 MA20 的成员占比"。
   * 读的是当日缓存（panelDays/pickDay 都会先 segFor 再把 segByDay 传给 scoreAt），
   * 拿不到缓存就**缺席**（不现算 792 只 —— 那是 O(n²)）。 */
  if (ctx.segByDay && ctx.segByDay[dayIdx] && ctx.segOf) {
    const b = ctx.segByDay[dayIdx].breadth;
    const s = b ? b[ctx.segOf[code]] : null;
    if (s != null && isFinite(s)) out.chainBreadth = s;
  }
  return out;
}

const IC_FACTORS = [
  { key: "score", label: "总分（记分卡合计）", field: "score", sign: 1 },
  { key: "pos", label: "①位置 61日区间位", field: "f_pos", sign: -1 },
  { key: "trend", label: "②趋势 20日涨幅", field: "f_trend", sign: 1 },
  { key: "ma20", label: "②站上MA20", field: "f_ma20", sign: 1 },
  { key: "vol", label: "③量比", field: "f_vol", sign: 1 },
  { key: "chain", label: "④环节20日(LOO)", field: "f_chain", sign: 1 }
].concat(EXTRA_FACTORS.map(f => ({
  key: "x_" + f.key, label: "候选·" + f.label, field: "fx_" + f.key, sign: f.sign, candidate: true,
  /* 正交化诊断（可选）：residOn 指向**记分卡里已有的项**，用来回答
   * "这个候选是不是只是把已有因子换个名字" */
  residOn: f.residOn || null, residLabel: f.residLabel || null, noComposite: !!f.noComposite
})));

function verdictIC(ic, sameSign, ndays, t, aligned) {
  if (!ndays || ndays < 12) return "样本不足";
  if (ic == null) return "无样本";
  /* t = 日均IC / (日IC标准差 / √天数)。**必须报** —— 只报 IC 均值会把
   * "日均 −0.03 但每天上下 0.3" 的噪声说成结论。 */
  const tt = (t == null ? "t=—" : "t=" + t.toFixed(1) + (Math.abs(t) >= 2 ? " 显著" : " 不显著"));
  const dir = aligned === true ? "与设计方向一致" : (aligned === false ? "**与设计方向相反**" : "无设计方向");
  if (sameSign !== true) return "不稳定（两半段反号，" + tt + "）· " + dir;
  if (Math.abs(ic) < 0.02) return "无预测力（" + tt + "）· " + dir;
  return (ic > 0 ? "正向" : "负向") + (Math.abs(ic) >= 0.05 ? "较强" : "较弱") + "（" + tt + "）· " + dir;
}

function factorIC(ctx, opts) {
  const o = opts || {};
  const hs = (o.horizons || [1, 3, 5, 10, 20]).slice().sort((a, b) => a - b);
  const built = panelDays(ctx, Object.assign({}, o, { horizons: hs }));
  if (built.error) return { error: built.error };
  /* ★ 可选：只在某个**日区间**上计算（按 bar 下标）。
   * 用途是留出检验：**用训练段选因子、用留出段评估**，两段必须真的不相交。
   * 注意 `dayRange` **不参与** panelDays 的缓存键 —— 面板整份建一次、按区间筛日子，
   * 所以对每个期限做一次"只在训练段上算 IC"并不会重算面板。 */
  const allDays = built.days;
  const days = o.dayRange
    ? allDays.filter(d => d.i >= o.dayRange[0] && d.i <= o.dayRange[1])
    : allDays;
  const out = { horizons: hs, days: days.length, factors: {}, note:
    "rank-IC（Spearman，并列取平均秩），逐日算完再平均；h1/h2 为前后半段；" +
    "同号=两半段方向一致（防单段拟合）；aligned=与设计方向是否一致；" +
    "qTop/qBottom=按当日因子值分组后各组前瞻收益的逐日均值，edge=按设计方向的有效价差（好端−坏端）；" +
    "带 residOn 的因子另报 corrWith（与某一个**已有因子的当日截面秩相关**）与 icResid/tResid（正交化后的增量）" };
  IC_FACTORS.forEach(f => {
    const byH = {};
    hs.forEach(h => {
      const perIc = [], perDay = [], qT = [], qB = [], qS = [];
      /* ★ 非重叠读数：按**面板日的位置**记，而不是按"有 IC 的日子"记 ——
       *   否则中间缺几天会让"每 h 天取一个"取错相位，非重叠就名不副实。 */
      const byIdx = [];
      /* 正交化诊断用：逐日「因子 ⊥ residOn」后的日 IC 与与 residOn 的秩相关 */
      const perIcR = [], perDayR = [], perCorr = [];
      days.forEach((d, dIdx) => {
        const pairs = [];
        d.rows.forEach(r => {
          const x = r[f.field], y = r["f" + h];
          if (x == null || y == null || !isFinite(x) || !isFinite(y)) return;
          pairs.push([x, y]);
        });
        const ic = rankIC(pairs);
        if (ic != null) { perIc.push(ic); perDay.push({ i: d.i, ic: ic }); }
        byIdx[dIdx] = { ic: ic, qs: null };
        /* ── 正交化诊断：这个候选是不是"把已有因子换个名字"？─────────────────
         * 逐日截面：① 先看它与 residOn 那一项的秩相关（平均后报出）；
         * ② 用最小二乘把因子对 residOn 正交化，再量残差的 IC。
         * 之所以**逐日**做而不是整段池化：不同交易日的截面水平不可比，
         * 池化会把"日间水平差"当成信号（与 t 必须按日算同一条理由）。 */
        if (f.residOn) {
          const tri = [];
          d.rows.forEach(r => {
            const x = r[f.field], z = r[f.residOn], y = r["f" + h];
            if (x == null || z == null || y == null || !isFinite(x) || !isFinite(z) || !isFinite(y)) return;
            tri.push([x, z, y]);
          });
          if (tri.length >= 12) {
            const cz = rankIC(tri.map(t => [t[1], t[0]]));
            if (cz != null) perCorr.push(cz);
            const bb = fitOLS(tri.map(t => [1, t[1]]), tri.map(t => t[0]));
            if (bb) {
              const rp = tri.map(t => [t[0] - (bb[0] + bb[1] * t[1]), t[2]]);
              const ir = rankIC(rp);
              if (ir != null) { perIcR.push(ir); perDayR.push(ir); }
            }
          }
        }
        /* 分组价差：把当日截面按因子值排序，取**后 20% 与前 20%** 的前瞻收益均值再逐日平均。
         * 相关系数没有量纲、看不出"能不能赚"，这两个数能。 */
        if (pairs.length >= 10) {
          const s = pairs.slice().sort((a, b) => a[0] - b[0]);
          const k = Math.max(1, Math.floor(s.length * 0.2));
          const mb = statsOf(s.slice(0, k).map(p => p[1])).mean;
          const mt = statsOf(s.slice(s.length - k).map(p => p[1])).mean;
          qB.push(mb); qT.push(mt); qS.push(mt - mb);
          byIdx[dIdx].qs = mt - mb;
        }
      });
      const st = statsOf(perIc);
      const mid = Math.floor(perDay.length / 2);
      const m1 = statsOf(perDay.slice(0, mid).map(x => x.ic)).mean;
      const m2 = statsOf(perDay.slice(mid).map(x => x.ic)).mean;
      const sameSign = (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null;
      const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
      const spread = (qT.length && qB.length) ? statsOf(qT).mean - statsOf(qB).mean : null;
      /* 价差的**中位数**（逐日价差的中位）与**标准差**：只看均值价差会被少数几天的极端个股
       * 拉走。三个一起给 —— 均值/中位差很远，或 t 很小，就说明"价差"是噪声不是因子。 */
      const spreadMed = qS.length ? statsOf(qS).median : null;
      const sst = qS.length ? statsOf(qS) : null;
      const spreadT = (sst && sst.mean != null && sst.std > 0 && sst.n > 1)
        ? sst.mean / (sst.std / Math.sqrt(sst.n)) : null;
      /* ★ 非重叠 t（每 h 个交易日取一个样本，前瞻窗口互不重叠）。
       * 为什么必须单独报：h 日前瞻下相邻交易日的窗口**高度重叠**，日级 t 的样本数被当成 n，
       * 实际的独立读数只有 n/h 个 → **日级 t 会被系统性高估**。
       * 本会话实测：同一份数据上 5 日档日级 t=3.04，非重叠只有 1.34 —— 差一倍以上，
       * 足以把一个"显著"的结论打回噪声。所以判定必须看这一列。 */
      const nIc = [], nQ = [];
      for (let k = 0; k < byIdx.length; k += h) {
        const x = byIdx[k];
        if (!x) continue;
        if (x.ic != null) nIc.push(x.ic);
        if (x.qs != null) nQ.push(x.qs);
      }
      const sto = statsOf(nIc), sqo = nQ.length ? statsOf(nQ) : null;
      const tIndep = (sto.mean != null && sto.std > 0 && sto.n > 1)
        ? sto.mean / (sto.std / Math.sqrt(sto.n)) : null;
      const edgeIndepT = (sqo && sqo.mean != null && sqo.std > 0 && sqo.n > 1)
        ? sqo.mean / (sqo.std / Math.sqrt(sqo.n)) : null;
      byH[h] = {
        n: st.n, ic: round(st.mean, 4), icStd: round(st.std, 4), t: round(t, 2),
        /* 独立性：h 日前瞻窗口相邻日重叠，能算作独立的只有 n/h 个（h=1 时全部独立）。
         * t 值用的是**日IC**的样本数 n，所以 h>1 时 t 被高估 —— 两个都报，让人自己看。 */
        indep: Math.floor(perDay.length / h),
        /* 非重叠口径（见上）：nIndep 是真正独立的读数个数，tIndep/edgeIndepT 是它的 t
         * 与非重叠价差的 t。h=1 时与日级口径相同。 */
        nIndep: sto.n, tIndep: round(tIndep, 2), edgeIndepT: round(edgeIndepT, 2),
        qTop: round1(statsOf(qT).mean), qBottom: round1(statsOf(qB).mean), spread: round1(spread),
        spreadMed: round1(spreadMed), spreadStd: round1(sst ? sst.std : null), spreadT: round(spreadT, 2),
        /* edge = 按设计方向算的"好端 − 坏端"价差：①位置是越小越好（sign=-1），
         * 所以对 ① 而言好端是 bottom 而非 top。正值 = 因子按设计方向有效。 */
        edge: round1(spread == null || !f.sign ? spread : spread * f.sign),
        edgeMed: round1(spreadMed == null || !f.sign ? spreadMed : spreadMed * f.sign),
        h1: round(m1, 4), h2: round(m2, 4), sameSign: sameSign,
        posRate: perIc.length ? round(perIc.filter(x => x > 0).length / perIc.length * 100, 1) : null,
        aligned: (st.mean == null || !f.sign) ? null : (Math.sign(st.mean) === f.sign),
        verdict: verdictIC(st.mean, sameSign, perDay.length, t, (st.mean == null || !f.sign) ? null : (Math.sign(st.mean) === f.sign))
      };
      /* 正交化结果（只有带 residOn 的因子才有） */
      if (f.residOn) {
        const rst = statsOf(perIcR);
        const rmid = Math.floor(perDayR.length / 2);
        const rm1 = statsOf(perDayR.slice(0, rmid)).mean;
        const rm2 = statsOf(perDayR.slice(rmid)).mean;
        const rSame = (rm1 != null && rm2 != null) ? ((rm1 > 0) === (rm2 > 0)) : null;
        const rt = (rst.mean != null && rst.std > 0 && rst.n > 1) ? rst.mean / (rst.std / Math.sqrt(rst.n)) : null;
        byH[h].corrWith = perCorr.length ? round(statsOf(perCorr).mean, 3) : null;
        byH[h].residOn = f.residOn; byH[h].residLabel = f.residLabel || null;
        byH[h].icResid = round(rst.mean, 4); byH[h].tResid = round(rt, 2);
        byH[h].h1Resid = round(rm1, 4); byH[h].h2Resid = round(rm2, 4);
        byH[h].residSameSign = rSame;
        byH[h].residAligned = (rst.mean == null || !f.sign) ? null : (Math.sign(rst.mean) === f.sign);
        byH[h].residVerdict = verdictIC(rst.mean, rSame, perDayR.length, rt,
          (rst.mean == null || !f.sign) ? null : (Math.sign(rst.mean) === f.sign));
      }
    });
    out.factors[f.key] = { label: f.label, sign: f.sign, byH: byH, candidate: !!f.candidate,
      residOn: f.residOn || null, residLabel: f.residLabel || null, noComposite: !!f.noComposite };
  });
  /* 候选因子单独成块：数据包里只留**紧凑格**（ic/t/两半段/edge/判读 + 正交化诊断），
   * 否则 12 个候选 × 5 期限会把 ic 字段从 9KB 顶到 35KB，整个数据包爆掉。 */
  out.candidates = {};
  Object.keys(out.factors).forEach(k => {
    if (!out.factors[k].candidate) return;
    const byH = {};
    Object.keys(out.factors[k].byH).forEach(h => {
      const c = out.factors[k].byH[h];
      byH[h] = { ic: c.ic, t: c.t, h1: c.h1, h2: c.h2, sameSign: c.sameSign, aligned: c.aligned,
        edge: c.edge, n: c.n, indep: c.indep, verdict: c.verdict,
        /* 非重叠口径：h>1 时日级 t 会被高估，判定要看这一列 */
        nIndep: c.nIndep, tIndep: c.tIndep, edgeIndepT: c.edgeIndepT };
      /* 正交化诊断是**结论的一部分**（"是不是把已有因子换个名字"），必须一起进紧凑块 */
      if (c.corrWith !== undefined) {
        byH[h].corrWith = c.corrWith; byH[h].residLabel = c.residLabel;
        byH[h].icResid = c.icResid; byH[h].tResid = c.tResid;
        byH[h].h1Resid = c.h1Resid; byH[h].h2Resid = c.h2Resid;
        byH[h].residSameSign = c.residSameSign; byH[h].residAligned = c.residAligned;
        byH[h].residVerdict = c.residVerdict;
      }
    });
    out.candidates[k] = { label: String(out.factors[k].label).replace(/^候选·/, ""),
      sign: out.factors[k].sign, byH: byH,
      residOn: out.factors[k].residOn, residLabel: out.factors[k].residLabel,
      noComposite: !!out.factors[k].noComposite };
    delete out.factors[k];
  });
  return out;
}

/* ============================================================================
 * 股性该不该进排序？（把"直觉"变成一张可判的读数）
 *
 * 背景：股性在原 v1 记分卡里是 12/100 分；v2 把它移出计分，理由写在代码注释里 ——
 * "character_data 只有当前值 → 只能实盘生效"。但那是**实现**的限制，不是指标的性质：
 * 股性的 5 项里 4 项（σ/振幅/大涨/涨停）都能从我们自己的 210 根日线逐日重算。
 *
 * 所以这一节做三件事，全部只用**可回放**的输入：
 *   ① 可回放版与存档 s30 的一致性（rank 相关）—— 先证明"算的就是同一个东西"；
 *   ② 它在四关（稳/显/向/本）下过不过，方向假设用 **+1＝v1 的原主张**（高股性更好）；
 *   ③ 对 ③量比 正交化后的增量 IC —— 排除"只是把量比换个名字"。
 * 结论**只报实测**：pass/fail 由四关的合取算出，措辞不许替它翻案（符号不许事后反转）。
 * ==========================================================================*/
function charCheck(ctx, opts, ic, sc, extra) {
  const o = opts || {};
  const ex = extra || {};
  const C = CFG.CHAR;
  const out = {
    key: "char30", label: "股性（可回放版）", window: C.win, formula: C.formula,
    turnoverIncluded: C.turnoverIncluded, replayable: true,
    weightNow: 0,
    weightNowWhy: "现行 v2 记分卡（CFG.W2）只有 位置/趋势/量能/环节 四项，股性 0 分；" +
      "12 分只存在于 v1 遗留口径。本节回答的就是「该不该加回去」。",
    signHypothesis: 1,
    signWhy: "方向假设取 **v1 的原主张（高股性更好）** —— 这是被检验的命题本身。" +
      "若实测为负，结论是「该主张被否」，**不许把符号翻转后说成「发现低活跃因子」**（那是同一段数据上的二次假设）。",
    gates: { minT: SCREEN.minT, cost: CFG.roundTripCostPct },
    byH: {}, verdict: null, ortho: null, agree: null, list: null
  };

  /* ① 可回放版 vs 存档 s30：算的是不是同一个东西 */
  try {
    const pairs = [];
    (ctx.stocks || []).forEach(st => {
      const a = charAt(ctx.bars, st.code, ctx.n - 1, C.win);
      const stored = ((ctx.char || {})[st.code] || {}).s30;
      if (!a || stored == null || !isFinite(stored)) return;
      pairs.push([a.s, stored]);
    });
    const rc = rankIC(pairs);
    out.agree = { n: pairs.length, rankCorr: rc == null ? null : round(rc, 3),
      note: "可回放版（" + C.formula + "）与 character_data.s30 的**当日截面秩相关**。" +
        "≥0.9 才说明「去掉换手项」没有改变排序；换手率那一项之所以不取，是因为它需要流通股本，" +
        "而本地只有当前 fcap —— 拿当前股数算历史换手就是「用当前快照给历史日打分」。" };
  } catch (e) { out.agree = { error: e.message }; }

  /* ② 四关 + ③ 正交化：直接读已经算好的 IC（不重复跑面板） */
  const cand = (ic && ic.candidates && ic.candidates.x_char30) || null;
  if (!cand) {
    out.verdict = { pass: false, text: "未能算出可回放股性的 IC（面板或 OHLC 缺失）→ 本轮无法下结论。" };
    return out;
  }
  out.orthoOn = cand.residLabel || null;
  const rows = ((sc && sc.rows) || []).filter(r => r.key === "x_char30").sort((a, b) => a.h - b.h);
  const near = rows.filter(r => r.h <= 5);
  rows.forEach(r => {
    const c = (cand.byH || {})[r.h] || {};
    out.byH[r.h] = {
      ic: r.ic, t: r.t, h1: r.h1, h2: r.h2,
      /* sameSign 取自**因子本体**（cand.byH），不是取自四关行 —— 两处都有才不至于读到 undefined */
      sameSign: c.sameSign === undefined ? r.sameSign : c.sameSign,
      aligned: r.aligned, edge: r.edge,
      n: r.n, indep: r.indep, verdict: r.verdict,
      corrWith: c.corrWith, icResid: c.icResid, tResid: c.tResid,
      residSameSign: c.residSameSign, residAligned: c.residAligned, residVerdict: c.residVerdict,
      gate: { stable: r.stable, sig: r.sig, aligned: r.aligned, beatsCost: r.beatsCost },
      pass: r.pass
    };
  });
  const passed = near.filter(r => r.pass);
  const strongest = near.slice().sort((a, b) => Math.abs(b.ic || 0) - Math.abs(a.ic || 0))[0] || null;
  const mainH = o.mainH || 3;
  const m = out.byH[mainH] || out.byH[rows.length ? rows[0].h : 1] || null;
  out.ortho = m ? { h: mainH, corrWith: m.corrWith, ic: m.ic, icResid: m.icResid, tResid: m.tResid,
    residVerdict: m.residVerdict, on: out.orthoOn } : null;

  /* ④ 今天短线榜的股性分布 vs 全池 —— "隐性暴露"到底存不存在，用数字说 */
  try {
    const pool = [];
    (ctx.stocks || []).forEach(st => { const a = charAt(ctx.bars, st.code, ctx.n - 1, C.win); if (a) pool.push(a.s); });
    const picks = ex.picks || [];
    const list = [];
    picks.forEach(c => { const a = charAt(ctx.bars, c, ctx.n - 1, C.win); if (a) list.push(a.s); });
    const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? round(s[Math.floor(s.length / 2)], 1) : null; };
    out.list = { n: list.length, poolN: pool.length, poolMedian: med(pool), listMedian: med(list),
      below15: list.filter(x => x < 15).length, above25: list.filter(x => x >= 25).length,
      note: "股性**不参与打分**，但短线榜经过 ③量比/②趋势 仍会隐性偏向活跃股 —— " +
        "这个分布就是隐性暴露的读数（榜内中位 vs 全池中位）。" };
  } catch (e) { out.list = { error: e.message }; }

  /* ⑤ 结论：由四关的合取算出，不手写 */
  const LBL = { stable: "两半段反号（不稳定）", sig: "|t| < " + SCREEN.minT + "（不显著）",
    aligned: "与 v1 主张方向相反", beatsCost: "|有效价差| < 成本 " + CFG.roundTripCostPct + "%" };
  if (passed.length) {
    out.verdict = { pass: true, passList: passed.map(r => r.h), fails: [],
      text: "可回放股性在 <b>" + passed.map(r => r.h + " 日").join(" / ") + "</b> 过了四关" +
        "（两半段同号 + |t|≥" + SCREEN.minT + " + 与 v1 主张同向 + |有效价差| ≥ 成本 " +
        CFG.roundTripCostPct + "%）。下一步才是把它并进组合层与留出检验；" +
        "在此之前排序里仍保持 0 分。" };
  } else {
    const f = strongest;
    const fails = f ? ["stable", "sig", "aligned", "beatsCost"].filter(k => !f[k]) : [];
    /* 全期限里 |IC| 最大的那一格（可能 >5 日）：报出来，免得读者以为"5 日就是全部证据" */
    const allRows = rows.slice().sort((a, b) => Math.abs(b.ic || 0) - Math.abs(a.ic || 0));
    const far = allRows[0] && (!f || allRows[0].h !== f.h) ? allRows[0] : null;
    const opp = !!(f && f.aligned === false);
    out.verdict = {
      pass: false, passList: [], fails: fails.map(k => LBL[k]),
      opposite: opp, strongest: f ? { h: f.h, ic: f.ic, t: f.t, edge: f.edge } : null,
      maxIcH: far ? { h: far.h, ic: far.ic, t: far.t, sameSign: far.sameSign } : null,
      text: (f ? "短线可判期限里最强的格子是 " + f.h + " 日（IC " + f.ic + "、t " + f.t +
        "、有效价差 " + f.edge + "%）：" : "没有可判的格子：") +
        (fails.length ? "**未过 " + fails.map(k => LBL[k]).join(" ／ ") + "**。" : "") +
        (far ? "全期限里 |IC| 最大的是 " + far.h + " 日（IC " + far.ic + "、t " + far.t +
          (far.sameSign === true ? "、两半段同号" : "、两半段反号") + "）—— " +
          (far.h > 5 ? "但那个期限在短线里不可判（非重叠窗口不足）" : "") + "。" : "") +
        "按既定判据（四关全过才算可用）→ <b>不给权重，排序里保持 0 分</b>。" +
        (opp ? "⚠ 未过项里含「与 v1 主张方向相反」：这说明 **v1 的 +12 分不只是无法验证，方向也是反的**；" +
          "但**不允许**因此把符号翻过来当新因子 —— 换方向是换假设，必须用另一段样本重测。" : "")
    };
  }
  return out;
}

/* ============================================================================
 * 等权合成因子：把"方向对且两半段同号"的候选**等权**合成一个分数，再量一次。
 *
 * 为什么是等权：任何加权都需要一个理由，而"哪个因子更重要"在这段数据上没有依据 ——
 * 拍权重就是过拟合。等权只有一个隐含假设：它们各自带一点独立信息。
 *
 * 为什么要合成：单因子的有效价差 0.09–0.12% < 往返成本 0.30%，卡在成本线上。
 * 合成是唯一可能把价差抬过成本线而又**不引入新参数**的办法（前提是因子间相关性不高，
 * 所以同时报平均两两相关）。
 * ==========================================================================*/
function compositeIC(ctx, opts) {
  const o = opts || {};
  const keys = o.keys || ["x_amt5_20", "x_amp1", "x_rng20", "x_dev60", "x_rev1", "x_clv", "x_dev20"];
  const hs = (o.horizons || [1, 3, 5]).slice().sort((a, b) => a - b);
  const built = panelDays(ctx, Object.assign({}, o, { horizons: hs }));
  if (built.error) return { error: built.error };
  const byKey = {}; IC_FACTORS.forEach(f => { byKey[f.key] = f; });
  const comps = keys.map(k => byKey[k]).filter(Boolean);
  if (comps.length < 2) return { error: "可用分量不足 2 个" };
  const minK = o.minK || Math.max(2, Math.ceil(comps.length * 0.6));
  const isNum = v => v != null && isFinite(v);
  const out = { keys: comps.map(f => f.key), labels: comps.map(f => f.label), minK: minK, horizons: hs,
    days: built.days.length, byH: {}, note: "等权（不做加权：加权需要依据，这段数据上没有）" };
  hs.forEach(h => {
    const perIc = [], perDay = [], qT = [], qB = [], qS = [];
    built.days.forEach(d => {
      const rows = d.rows, n = rows.length;
      const sum = new Array(n).fill(0), cnt = new Array(n).fill(0);
      comps.forEach(f => {
        const vals = rows.map(r => r[f.field]);
        const idx = [];
        vals.forEach((v, i) => { if (isNum(v)) idx.push(i); });
        if (idx.length < 8) return;
        const rk = avgRanks(idx.map(i => vals[i]));
        idx.forEach((i, j) => {
          let norm = (rk[j] - 0.5) / idx.length;         // 0..1
          if (f.sign < 0) norm = 1 - norm;               // 方向调整：分高 = 更看多
          sum[i] += norm; cnt[i]++;
        });
      });
      const pairs = [];
      for (let i = 0; i < n; i++) {
        if (cnt[i] < minK) continue;
        const y = rows[i]["f" + h];
        if (!isNum(y)) continue;
        pairs.push([sum[i] / cnt[i], y]);
      }
      const ic = rankIC(pairs);
      if (ic != null) { perIc.push(ic); perDay.push({ i: d.i, ic: ic }); }
      if (pairs.length >= 10) {
        const s = pairs.slice().sort((a, b) => a[0] - b[0]);
        const k = Math.max(1, Math.floor(s.length * 0.2));
        const mb = statsOf(s.slice(0, k).map(p => p[1])).mean;
        const mt = statsOf(s.slice(s.length - k).map(p => p[1])).mean;
        qB.push(mb); qT.push(mt); qS.push(mt - mb);
      }
    });
    const st = statsOf(perIc);
    const mid = Math.floor(perDay.length / 2);
    const m1 = statsOf(perDay.slice(0, mid).map(x => x.ic)).mean;
    const m2 = statsOf(perDay.slice(mid).map(x => x.ic)).mean;
    const t = (st.mean != null && st.std > 0 && st.n > 1) ? st.mean / (st.std / Math.sqrt(st.n)) : null;
    const spread = (qT.length && qB.length) ? statsOf(qT).mean - statsOf(qB).mean : null;
    out.byH[h] = { n: st.n, indep: Math.floor(perDay.length / h), ic: round(st.mean, 4),
      icStd: round(st.std, 4), t: round(t, 2), h1: round(m1, 4), h2: round(m2, 4),
      sameSign: (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null,
      edge: round1(spread), edgeMed: qS.length ? round1(statsOf(qS).median) : null,
      /** 分高 = 更看多 是**构造出来的**，所以这里的 edge 天然就是"按方向的有效价差" */
      verdict: verdictIC(st.mean, (m1 != null && m2 != null) ? ((m1 > 0) === (m2 > 0)) : null,
        perDay.length, t, st.mean == null ? null : st.mean > 0) };
  });
  return out;
}

module.exports = { init, charAt, EXTRA_FACTORS, EXT_FORMULAS: ExtFormulas.EXT_FORMULAS, ALL_KEYS, rowOf: ExtFormulas.rowOf, extraFactors, IC_FACTORS, verdictIC, factorIC, charCheck, compositeIC };
