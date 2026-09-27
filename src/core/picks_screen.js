/* =============================================================================
 * picks_screen.js — 候选筛选与"链强度"工具（P2 从 picks_core.js 拆出）
 *
 * 内容：
 *   `SCREEN`          筛选门槛常量（`{ minT: MC.screenT, needCost: true }`）
 *   `chainStrengthAt` 个股在**某一天**的链强度（供 segFor/板块表/因子用）
 *   `residualize`     对因子做**截面正交化**（去掉已知因子后的残差 —— 判"是不是换个名字"靠它）
 *   `screenIC`        候选筛选的 IC 统计（promotionCheck / buildPack 用）
 *
 * 为什么这么切：`picks_split_plan --group=…` 量出"② 需要注入的顶层函数 = 0"，
 * 只欠 4 个常量：`MC`（→ 同层 `picks_ledger.js`）、`fitOLS`（→ 同层 `picks_stats.js`）、
 * `Signals`（→ 同层 `signals_core.js`）都能直接 require，**只有 `CFG` 要注入**
 * （本模块不 require picks_core —— 那会成环，且循环 require 在顶层取属性时会静默拿到半成品 exports）。
 *
 * ★ 依赖方向：`core → core`（同层，允许）。宿主用法：
 *   `const Screen = require("./picks_screen.js"); Screen.init(CFG);`
 * ==========================================================================*/
"use strict";
const Signals = require("./signals_core.js");
const Stats = require("./picks_stats.js");
const Ledger = require("./picks_ledger.js");

const fitOLS = Stats.fitOLS;
const MC = Ledger.MC;

/* CFG 由宿主注入（对象本身，不拷贝 —— CFG 的派生字段是运行期算出来的）。 */
let CFG = null;
function init(cfg) {
  if (!cfg || typeof cfg !== "object") throw new Error("picks_screen.init 需要 CFG 对象（不能为空/拷贝）");
  CFG = cfg;
  return module.exports;
}
const need = () => { if (!CFG) throw new Error("picks_screen 未 init：请先 require(\"./picks_screen.js\").init(CFG)"); return CFG; };

/* 候选因子筛选：把"能不能用"写成**可判定的四条**，而不是看 IC 大小拍脑袋。
 * 通过 = 两半段同号（稳定） + |t|≥2（显著） + 与方向假设一致 + |按方向的有效价差| ≥ 往返成本。
 * ★ 方向假设（sign）是**先验**，来自本会话早先测到的短线反转 —— 所以它必须在留出段复核；
 *   在同一段数据上既提假设又验证，等于自己给自己判卷。 */
const SCREEN = { minT: MC.screenT, needCost: true };

/* ---------- 环节强度（按日计算：把窗口平移到第 dayIdx 日） ----------
 * ★ leave-one-out：个股的"环节强度"用**同环节其它成员**的等权均值，不含自己。
 *   含自己会与 ②（该股自身 20 日涨幅 = chg20）**双重计分** —— 小环节里 ④ 几乎就是 ② 的复述。
 *   seg=全体均值（保留，用于展示与环节规模统计）；segLoo[code]=剔除自身后的均值。 */
function chainStrengthAt(bars, stocks, dayIdx) {
  const bySeg = {}, chg = {};
  stocks.forEach(st => {
    const bb = Signals.barsAt(bars, st.code, dayIdx);
    if (!bb || !Array.isArray(bb.c) || bb.c.length < 21) return;
    const c = bb.c, n = c.length;
    const v = (c[n - 1] / c[n - 21] - 1) * 100;
    chg[st.code] = v;
    /* ★ 环节广度用的成员级读数：是否站上 MA20。
     *   为什么不复用 ④环节20日（那只是"环节的平均涨幅"）：平均涨幅会被**单一权重股**带偏，
     *   而"多少成员站上 MA20"是参与度/广度，方向先验更干净，也不与 ②（个股自身 20 日涨幅）
     *   高度重合 —— 实测 ④ 的两半段反号（不稳定），广度正是要替它。 */
    let above = null;
    if (n >= 20) {
      let s = 0, ok = true;
      for (let k = n - 20; k < n; k++) { if (!(c[k] > 0)) { ok = false; break; } s += c[k]; }
      if (ok) above = c[n - 1] > s / 20;
    }
    (bySeg[st.seg] = bySeg[st.seg] || []).push({ code: st.code, v: v, above: above });
  });
  const seg = {}, segLoo = {}, segN = {}, breadth = {};
  Object.keys(bySeg).forEach(k => {
    const a = bySeg[k];
    segN[k] = a.length;
    const tot = a.reduce((x, y) => x + y.v, 0);
    seg[k] = a.length ? tot / a.length : null;
    if (a.length >= 2) a.forEach(x => { segLoo[x.code] = (tot - x.v) / (a.length - 1); });
    else if (a.length === 1) segLoo[a[0].code] = null;   // 独苗环节：没有"其它成员"可言
    /* 广度 = 站上 MA20 的成员占比（只在**有 MA20 读数**的成员里算；没有读数的不计入分母，
     * 否则数据缺口会被当成"没站上"，静默压低广度）。成员 < 3 视为样本不足 → null。 */
    const valid = a.filter(x => x.above != null);
    breadth[k] = (valid.length >= 3) ? Math.round(valid.filter(x => x.above).length / valid.length * 1000) / 10 : null;
  });
  return { chg: chg, seg: seg, segLoo: segLoo, segN: segN, breadth: breadth };
}

function residualize(rows, keyY, outKey) {
  const use = rows.filter(r => r[keyY] != null && isFinite(r.score) && isFinite(r.prev20));
  const n = use.length;
  if (n < 12) return null;
  let mS = 0, mP = 0;
  use.forEach(r => { mS += r.score; mP += r.prev20; });
  mS /= n; mP /= n;
  let sxy = 0, sxx = 0, syy = 0;
  use.forEach(r => { const dx = r.score - mS, dy = r.prev20 - mP; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; });
  const corr = (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
  /* ① score ⊥ prev20 */
  const bSP = sxx > 0 ? sxy / sxx : 0;
  const aSP = mS - bSP * mP;
  const orth = use.map(r => r.score - (aSP + bSP * r.prev20));
  /* ② y ~ [prev20, score⊥] */
  const X = use.map((r, i) => [1, r.prev20 - mP, orth[i]]);
  const y = use.map(r => r[keyY]);
  const c = fitOLS(X, y);
  if (!c) return { corr: corr, ok: false };
  use.forEach((r, i) => { r[outKey] = y[i] - (c[0] + c[1] * (r.prev20 - mP) + c[2] * orth[i]); });
  return { corr: corr, ok: true };
}

function screenIC(m, opts) {
  const o = opts || {};
  const cost = o.cost == null ? need().roundTripCostPct : o.cost;
  const rows = [];
  Object.keys(m.candidates || {}).forEach(k => {
    const f = m.candidates[k];
    Object.keys(f.byH).forEach(h => {
      const c = f.byH[h];
      if (c.ic == null) return;
      const stable = c.sameSign === true;
      const sig = c.t != null && Math.abs(c.t) >= SCREEN.minT;
      const aligned = c.aligned === true;
      const beats = !SCREEN.needCost || (c.edge != null && Math.abs(c.edge) >= cost);
      rows.push({ key: k, label: f.label, h: Number(h), ic: c.ic, t: c.t, h1: c.h1, h2: c.h2,
        /* sameSign 也要带上：调用方（charCheck / 界面）需要它判"两半段是否同号"，
         * 少了它 `r.sameSign` 就是 undefined —— 任何 `? "同号" : "反号"` 都会静默印成"反号"。 */
        sameSign: c.sameSign,
        edge: c.edge, n: c.n, indep: c.indep, stable: stable, sig: sig, aligned: aligned,
        /* ★ 非重叠口径（h>1 时日级 t 被高估）。**不参与 pass 判定** —— 四关的合取与
         *   verdict 文本是既有契约，改它会牵动 --ic / 界面 / 台账三处；这里只并列报出，
         *   让人看到"按独立的读数个数算还显不显著"。 */
        nIndep: c.nIndep, tIndep: c.tIndep, edgeIndepT: c.edgeIndepT,
        sigIndep: c.tIndep != null && Math.abs(c.tIndep) >= SCREEN.minT,
        beatsCost: beats, pass: stable && sig && aligned && beats, verdict: c.verdict });
    });
  });
  const near = rows.filter(r => r.h <= 5);
  return { rows: rows, cost: cost,
    passed: rows.filter(r => r.pass), passedNear: near.filter(r => r.pass),
    /* "方向对但不够强"单列 —— 它们是下一轮最该盯的候选，不该混进"不可用"里丢掉 */
    promising: near.filter(r => r.stable && r.aligned && !r.pass)
      .sort((a, b) => Math.abs(b.ic) - Math.abs(a.ic)).slice(0, 10) };
}


/* ============================================================================
 * 短线「新开仓」的量能状态纪律（**2026-09-25 由用户确认转为纪律**）
 *
 * 背景：`CFG.REGIME_ADVICE` 记了状态→规则的映射，但**默认只出提示、不改名单**。
 * 本轮把"中性/缩量日不新开短线仓"落成一条**可执行的闸门**（用户明确要求"变成纪律"）。
 *
 * ★ 2026-09-25 按最新数据源复检、**改证据口径**（`archive/dev-scripts/_gate_recheck.js`）：
 *   旧依据是「3 日 · **面板池化** 560 天」的 放量 +0.24%（**重叠** t 2.4）。
 *   改成**真实 pickDay 路径 · 新进组 · 池内超额 · 扣 0.30%**、仍按闸门**自己的 3 日**期限重算：
 *     | 面板 | 放量 | 中性 | 缩量 | 全状态 | 放量档**非重叠** t |
 *     |---|---|---|---|---|---|
 *     | 生产 537 天 | +0.23% | −0.42% | −0.53% | −0.28% | 0.20（46 窗口） |
 *     | 冻结长历史 916 天 | **0.00%** | −0.44% | −0.61% | −0.38% | −0.56（66 窗口） |
 *   判据（① 排序 放量>中性>缩量 ② 放量档净 > 0 ③ 放量档非重叠 |t| ≥ 2）：①② 两段都过、**③ 全部不过**。
 *   ⇒ 结论：这条纪律的**动作**（中性/缩量日不新开仓）仍被支持；但「放量档是**正**超额的一档」
 *     只有生产那一段成立（长历史上正好 0）。所以下面一律写「**最不差**的一档」，
 *     并且**只报非重叠 t** —— 旧文案里的 t 2.4 是**面板池化的重叠 t**，会系统性高估功效。
 *
 * ★ 这条纪律**只回答"今天该不该新开短线仓"**，它：
 *   ① **不改任何分数、不改名单、不改门槛** —— 名单仍照常生成与记账（否则回放与历史会断），
 *      被它挡下的是"照这份名单去开新仓"这个动作；
 *   ② 用 **t−1** 的状态（`volStateAt(n-2)`）—— 当日状态收盘后才成立，开盘前拿不到，
 *      用当日状态择时是操作性前视（`CFG.REGIME_ADVICE.basisNote` 同一条纪律）；
 *   ③ 忠实报出功效不足：非重叠 t 0.20 / −0.56 ⇒ **未过留出检验**，不许说成"已验证能赚"；
 *   ④ 只作用于**短线轨**。中线轨的选择口径不同（四项更好、20 日口径），不套用这条。
 * ==========================================================================*/
const OPEN_GATE = { states: ["放量"], enforce: true, basis: "prevDay" };

/* 两段面板的实测值（口径见上；数字来自 `_gate_recheck.js` 的输出，**不要手改**）。
 * `t` = 日 t（重叠口径，仅作参考）；`tIndep` = **非重叠 t**（判据看这个）；`n` = 覆盖天数。 */
const OPEN_GATE_EV = {
  prod: { label: "生产", from: "2024-07-05", to: "2026-09-17", days: 537, allNet: -0.28,
    byState: { 放量: { net: 0.23, t: 0.86, tIndep: 0.20, n: 136 },
      中性: { net: -0.42, t: -3.01, tIndep: -2.30, n: 266 },
      缩量: { net: -0.53, t: -2.65, tIndep: -0.19, n: 134 } } },
  long: { label: "冻结长历史", from: "2022-12-09", to: "2026-09-17", days: 916, allNet: -0.38,
    byState: { 放量: { net: 0.00, t: 0.01, tIndep: -0.56, n: 198 },
      中性: { net: -0.44, t: -4.68, tIndep: -2.94, n: 525 },
      缩量: { net: -0.61, t: -3.99, tIndep: -3.42, n: 192 } } }
};

function shortOpenGate(ctx) {
  const st = (ctx && ctx.volStateAt && ctx.n >= 2) ? ctx.volStateAt(ctx.n - 2) : null;
  const dateLast = String((ctx && ctx.meta && ctx.meta.last) || "").slice(0, 10);
  const P = OPEN_GATE_EV.prod, L = OPEN_GATE_EV.long;
  const evidence = {
    /* byState = **生产面板**（当前数据）的 3 日真实路径；byStateLong = 换源长历史（判稳健性） */
    byState: P.byState, byStateLong: L.byState,
    panel: "真实 pickDay 路径 · 新进组 · 池内超额 · 扣 0.30% · **3 日**（闸门自己的期限）· 两段面板：" +
      P.label + " " + P.days + " 天（" + P.from + "~" + P.to + "）／" +
      L.label + " " + L.days + " 天（" + L.from + "~" + L.to + "）（_gate_recheck.js）",
    allStatesNet: P.allNet, allStatesNetLong: L.allNet,
    onlyVolumeNet: P.byState["放量"].net,
    coverageDays: "136/536（生产） · 198/915（长历史）",
    tIndep: P.byState["放量"].tIndep, indepWindows: 46,
    tIndepLong: L.byState["放量"].tIndep, indepWindowsLong: 66,
    caveat: "放量只是两段面板上**排序第一（最不差）**的一档：生产 537 天净 +0.23%，长历史 916 天 **正好 0.00%**。" +
      "证据强度看**非重叠 t**（0.20 / −0.56，判据要求 |t| ≥ 2 ⇒ 未过）—— 旧文案里的「t 2.4」是**面板池化的重叠 t**，会高估。"
  };
  if (!st) return { state: null, allow: false, enforce: OPEN_GATE.enforce, basis: OPEN_GATE.basis,
    asOfBars: dateLast, reason: "量能序列不足（volStateAt 取不到）→ 按「宁可不用」处理：不开新仓", evidence: evidence };
  const allow = OPEN_GATE.states.indexOf(st) >= 0;
  return { state: st, allow: allow, enforce: OPEN_GATE.enforce, basis: OPEN_GATE.basis, asOfBars: dateLast,
    rule: "t−1 状态 ∈ {" + OPEN_GATE.states.join("、") + "} 才允许新开短线仓（t−1 = 开盘前唯一可得的读数）",
    reason: allow
      ? "t−1 状态为「" + st + "」→ 它是两段面板上**最不差**的一档（生产 " + P.days + " 天净 +0.23%／长历史 " +
        L.days + " 天 0.00%；非重叠 t 0.20 / −0.56）⇒ 允许按今日短线名单新开仓（**不保证为正**）"
      : "t−1 状态为「" + st + "」→ 该状态实测净超额 " +
        (P.byState[st] ? (P.byState[st].net > 0 ? "+" : "") + P.byState[st].net + "%（生产 " + P.days +
          " 天）／" + (L.byState[st] ? (L.byState[st].net > 0 ? "+" : "") + L.byState[st].net + "%（长历史 " + L.days + " 天）" : "—") :
          "为负") +
        " ⇒ **不新开短线仓**（名单仍照常生成与记账，只是不动手）",
    evidence: evidence };
}

module.exports = { init, SCREEN, chainStrengthAt, residualize, screenIC, OPEN_GATE, shortOpenGate };
