/* =============================================================================
 * picks_promote.js — **候选因子的晋级检验**（2026-10-03 从 `picks_panel.js` 拆出，原样搬运）
 *
 * 为什么单列：`picks_panel.js` 贴死长度棘轮（基线 717 + 容差 5），而"面板 + 组合筛查"这一族
 *   要给 `screenPortfolio` 补**逐日序列**（判据③「非重叠 |t|」的抽稀源），加不进去。
 *   晋级检验是**独立的一层**（"过四关 ≠ 能用"那一步），与 `screenPortfolio` 的合成口径不同 ——
 *   它用 `screenIC` 的四关 + 组合层 + 留出段，天然是一个模块边界。
 *
 * 内容（原样搬运，逻辑一行未改）：`promotionCheck(ctx, opts)` 与它上方的口径注释。
 *
 * 依赖注入（`init(deps)`）：`CFG` · `factorIC` · `panelDays` · `screenIC` · `IC_FACTORS` ·
 *   `statsOf`/`round`/`round1` —— 全是兄弟模块的符号，由宿主 `picks_core.js` 注入。
 *   ⚠ 与 `picks_panel` 同一条纪律：`factorIC` 在宿主 EOF 处被 `memoWrap` 换成包装版，
 *     `promotionCheck` 内部**必须**走包装版 ⇒ 宿主在 memo 接线后要**补注一次**。
 * ==========================================================================*/
"use strict";

/* 注入项（名字与原地一致 ⇒ 搬过来的代码一行都不用改）。 */
let CFG = null, factorIC = null, panelDays = null, screenIC = null, IC_FACTORS = null;
let statsOf = null, round = null, round1 = null;
/* ★ N392：「按分取当日 top-N」的**唯一实现**。本模块**直接 require** 它（不进注入表）：
 *   `picks_toprows.js` 是**零依赖叶子**（不 require 任何同层模块）⇒ 没有循环 require 的风险，
 *   也不该给宿主再加一个必须注入的名字（那会让 `test_picks_split` 的 init 守卫多一格）。 */
const TopRows = require("./picks_toprows.js");
const REQUIRED = ["CFG", "factorIC", "panelDays", "screenIC", "IC_FACTORS", "statsOf", "round", "round1"];
const depValue = {
  CFG: () => CFG, factorIC: () => factorIC, panelDays: () => panelDays, screenIC: () => screenIC,
  IC_FACTORS: () => IC_FACTORS, statsOf: () => statsOf, round: () => round, round1: () => round1
};
function init(deps) {
  deps = deps || {};
  if (deps.CFG) CFG = deps.CFG;
  if (deps.factorIC) factorIC = deps.factorIC;
  if (deps.panelDays) panelDays = deps.panelDays;
  if (deps.screenIC) screenIC = deps.screenIC;
  if (deps.IC_FACTORS) IC_FACTORS = deps.IC_FACTORS;
  if (deps.statsOf) statsOf = deps.statsOf;
  if (deps.round) round = deps.round;
  if (deps.round1) round1 = deps.round1;
  const missing = REQUIRED.filter(k => depValue[k]() == null);
  if (missing.length) throw new Error("picks_promote.init 缺少依赖：" + missing.join(", ") +
    "（宿主应在 require 后立刻 init；memo 接线后还要补注 factorIC）");
  return module.exports;
}

/* ============================================================================
 * 候选因子的晋级路径：过四关 → 组合层 → 留出检验
 *
 * 背景（本轮要补的缺口）：长历史 400 根之后有 **4 个候选过了四关**（此前是 0 个），
 * 但四关**只是 IC 层**的门槛 —— 本项目自己实测过"IC 正 ≠ 组合能赚"。
 * 所以它们一直停在 E2。本函数补上后面两道，并给出**由数字算出**的晋级结论。
 *
 * ⚠ 两条口径必须写清楚，否则读数会被误用：
 *   ① 组合层用**朴素 top-N**（不加环节上限），与 `screenPortfolio` 的合成口径保持一致、
 *      两者可比；真进生产排序时才会经过 `selectTop` 的环节上限。
 *   ② 留出段长度由 **G3 的窗口数**反推（`max(120, 12×h)`），不是随手切 20%/30%。
 * ==========================================================================*/
function promotionCheck(ctx, opts) {
  const o = opts || {};
  const PR = CFG.PROMOTION;
  const topN = o.topN || PR.topN;
  const cost = o.cost == null ? CFG.roundTripCostPct : o.cost;
  const HS = o.horizons || PR.horizons || CFG.horizons;
  const built = o.days || panelDays(ctx, { horizons: HS, top: topN });
  if (built.error) return { error: built.error };
  const D = built.days;
  const isNum = v => v != null && isFinite(v);
  const byKey = {}; IC_FACTORS.forEach(f => { byKey[f.key] = f; });

  /* ★★ 关键：**四关必须在训练段上跑**，否则"留出段"是被选中的那段、根本不是留出。
   *   第一版把四关放在全面板上、再去"留出段"上评估 —— 那等于**用留出段挑了因子再拿它自证**，
   *   是典型的 selection bias。现在按期限各自定切分点：
   *     · 切分点：留出段 = max(下限, G3 窗口门槛 × 该期限)
   *     · 训练段不足 G3 窗口 → 该期限**做不了真正的留出检验**，如实报"不可判"而不是硬算 */
  const perH = [];
  HS.forEach(h => {
    const holdoutDays = Math.max(PR.minHoldoutDays, PR.minWindows * h);
    const cut = D.length - holdoutDays;
    if (cut <= 0) {
      perH.push({ h: h, holdoutDays: holdoutDays, cut: cut, infeasible: "留出段比面板还长（面板 " + D.length + " 天）" });
      return;
    }
    const trainD = D.slice(0, cut), holdD = D.slice(cut);
    const trainWin = Math.floor(trainD.length / h);
    if (trainWin < PR.minWindows) {
      perH.push({ h: h, holdoutDays: holdoutDays, cut: cut, trainDays: trainD.length, trainWin: trainWin,
        infeasible: "训练段只有 " + trainWin + " 个非重叠窗口（< " + PR.minWindows + "）→ " +
          "在这个期限上**无法既选因子又留出检验**，需要更长的历史" });
      return;
    }
    /* ① 只用训练段做四关 → 得到"该在留出段上检验谁" */
    const icTrain = factorIC(ctx, { horizons: [h], cost: cost,
      dayRange: [trainD[0].i, trainD[trainD.length - 1].i] });
    if (icTrain.error) { perH.push({ h: h, infeasible: "训练段 IC 计算失败：" + icTrain.error }); return; }
    const scTrain = screenIC(icTrain, { cost: cost });
    /* ② 只用留出段评估组合层（这段没参与过任何选择） */
    const rows = scTrain.passed.map(r => {
      const f = byKey[r.key];
      if (!f) return null;
      const field = f.field, eKey = "e" + h, sign = f.sign;
      const series = [];
      holdD.forEach(d => {
        /* ★ N392：抽到 `picks_toprows.pickTopRows`（**唯一实现**）。
         *   这里原来是**第二份**取行逻辑，且 `sort` **没有 tie-break** ⇒ 并列时顺序未定义
         *   （实测 top-N 内部并列 25.4%、第 N 名边界并列 16.9%）—— 合并后统一为"分数降序 + code 升序"。
         *   方向挪进**分数的符号**（`sign > 0 ? 值 : −值`），于是"升序/降序"这条分支不再两边各写一次。 */
        const picked = TopRows.pickTopRows({
          rows: d.rows, topN: topN, minRows: 30, eKey: eKey,
          pass: x => isNum(x[field]) && isNum(x[eKey]),
          scoreOf: x => (sign > 0 ? x[field] : -x[field])
        });
        if (!picked.rows.length) return;              /* 有效行不足 30 ⇒ 这天不计入（原行为） */
        series.push({ di: d.i, exc: picked.e.reduce((a, x) => a + x, 0) / picked.e.length });
      });
      const stat = arr => {
        const sd = statsOf(arr), n = sd.n;
        const t = (n > 1 && sd.std > 0) ? sd.mean / (sd.std / Math.sqrt(n)) : null;
        const no = []; for (let i = 0; i < n; i += h) no.push(arr[i]);
        const so = statsOf(no);
        const ti = (so.n > 1 && so.std > 0) ? so.mean / (so.std / Math.sqrt(so.n)) : null;
        return { days: n, mean: round1(sd.mean), t: round(t, 2), net: sd.mean == null ? null : round1(sd.mean - cost),
          windows: Math.floor(n / h), nIndep: so.n, meanIndep: round1(so.mean), sdIndep: round1(so.std),
          tIndep: round(ti, 2) };
      };
      const ex = series.map(x => x.exc);
      const hold = stat(ex);
      const mid = Math.floor(ex.length / 2);
      const h1 = stat(ex.slice(0, mid)), h2 = stat(ex.slice(mid));
      /* 「还差多少」用**非重叠**的矩算：t = meanIndep ÷ (sdIndep/√n) → n ≥ (门槛·sdIndep/meanIndep)² */
      const needWindows = (hold.meanIndep > 0 && hold.sdIndep > 0)
        ? Math.ceil(Math.pow(PR.minTIndep * hold.sdIndep / hold.meanIndep, 2)) : null;
      const unreachable = needWindows != null && needWindows > 2000;
      const needDays = (needWindows == null || unreachable) ? null : needWindows * h;
      const needBars = needDays == null ? null : needDays + holdoutDays + trainD.length;
      const miss = [];
      if (hold.windows < PR.minWindows) miss.push("留出段窗口 " + hold.windows + " < " + PR.minWindows);
      if (!(hold.mean > 0)) miss.push("留出段 " + hold.mean + "% ≤ 0");
      if (!(hold.tIndep != null && hold.tIndep >= PR.minTIndep)) {
        miss.push("留出段非重叠 t " + (hold.tIndep == null ? "—" : hold.tIndep) + " < " + PR.minTIndep);
      }
      if (!(h1.mean > 0 && h2.mean > 0)) miss.push("留出段两半段未同为正");
      return { key: r.key, label: r.label, h: h, sign: sign,
        trainIC: { ic: r.ic, t: r.t, edge: r.edge }, hold: hold, hold1: h1, hold2: h2,
        needWindows: unreachable ? null : needWindows, needWindowsRaw: needWindows,
        needUnreachable: unreachable, needDays: needDays, needBars: needBars,
        pass: miss.length === 0, miss: miss };
    }).filter(Boolean);
    perH.push({ h: h, holdoutDays: holdoutDays, cut: cut, trainDays: trainD.length, trainWin: trainWin,
      trainPassed: scTrain.passed.length, rows: rows });
  });

  const rows = perH.reduce((a, x) => a.concat(x.rows || []), []);
  const promoted = rows.filter(r => r.pass);
  const reasons = {};
  const infeasible = perH.filter(x => x.infeasible).map(x => ({ h: x.h, why: x.infeasible }));
  rows.forEach(r => r.miss.forEach(m => {
    const k = /窗口/.test(m) ? "留出段窗口不足" : (/非重叠 t/.test(m) ? "留出段不显著" : (/两半段/.test(m) ? "留出段两半段不同为正" : "留出段不为正"));
    reasons[k] = (reasons[k] || 0) + 1;
  }));
  /* 全部期限都做不了 → 这不是"没找到"，而是"样本还不够做这件事"，必须说清楚 */
  const allInfeasible = rows.length === 0 && infeasible.length > 0;
  return {
    rows: rows, byHorizon: perH, tested: rows.length, promoted: promoted.length,
    promotedList: promoted.map(r => r.label + " @" + r.h + "日"),
    infeasible: infeasible, allInfeasible: allInfeasible,
    reasons: reasons, cost: round1(cost), topN: topN, params: PR,
    panel: { days: D.length, from: D.length ? D[0].i : null, to: D.length ? D[D.length - 1].i : null },
    verdict: (function () {
      if (allInfeasible) {
        return "**面板还不够长，做不了真正的留出检验**：" +
          infeasible.map(x => x.h + " 日（" + x.why + "）").join("；") +
          " → 这不是「没找到因子」，是「样本不足以回答」。";
      }
      if (promoted.length) {
        return "★ **" + promoted.length + " 个候选走通三层**（四关在训练段 → 组合层在留出段）：" +
          promoted.map(r => r.label + "@" + r.h + "日（留出段 " + r.hold.mean + "%、非重叠 t " +
            r.hold.tIndep + "）").join("；") + " → 可立为 **E3** 候选。";
      }
      if (!rows.length) return "训练段上**没有候选过四关** → 留出段没有可检验的对象（先把四关做出来）。";
      return "**" + rows.length + " 个（训练段过四关的）候选没有一个走通留出检验**：" +
        Object.keys(reasons).map(k => k + " × " + reasons[k]).join("、") +
        (infeasible.length ? "；另有 " + infeasible.map(x => x.h + " 日无法检验").join("、") : "") +
        " → 按项目原则它们**继续停在 E2**，不许当收益依据。";
    })(),
    note: "口径：**先切分后选因子** —— 每个期限各自定切分点（留出段 = max(" + PR.minHoldoutDays +
      " 天, " + PR.minWindows + " × 该期限)），四关**只在训练段**上算，组合层**只在留出段**上评。"
  };
}

module.exports = { init, promotionCheck };
