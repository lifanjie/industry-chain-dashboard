/* =============================================================================
 * lhb_prob_model.js — 「次日概率 v2」的模型层（2026-11-08 新增）
 *
 * 预注册：docs/lhb_prob_v2_prereg.md（**先写后跑**；特征是冻结的，不许按结果换）。
 *
 * 三种候选都在这里，同一个 evaluate 口径：
 *   · table2  —— 2 维表（streak×oneWord，Laplace α=1）           = 预注册的 B1
 *   · ebCells —— 4 维格 + 层次 EB 收缩（k=20）                    = B2b
 *   · logit   —— L2 逻辑回归（14 列，标准化，牛顿法/IRLS）        = B3
 *
 * 纯函数、无 IO、无随机：同一批事件跑两次必须逐字节一致（test_lhb_prob_v2 有守卫）。
 * `buildProbV2(days)` 是**生产入口**（lhb_history.buildStats 调用），`annotate(payload, stats)`
 * 把结果挂到 `/api/lhb` 的每一行（zt 行 + 龙头候选行）。
 * ==========================================================================*/
"use strict";
const A = require("./lhb_analysis.js");
const EV = require("./lhb_events.js");
const CAL = require("./lhb_prob_calib.js");   /* ★ v7：输出层全局 Platt 校准（唯一实现） */
const EVAL = require("./lhb_prob_eval.js");   /* ★ v8：指标口径 + 逐日基准率先验修正（唯一实现） */

/* 生产口径：研究（docs/lhb_prob_v2_prereg.md §四）判出来的赢家。
 * 2026-11-08 实测结论：B3（L2 逻辑回归）以 hold Brier 0.1434 胜出（B0 冻表 0.1502 / B1 0.1477 /
 * B2b EB 0.1451），ECE 1.60%，两半 10.66%/10.40%，`>=5` 桶 p10~p90 = 26.5%~80.1%，walk 3 折 lseal 折折为正。
 * ★ 2026-12-01（v8，docs/lhb_prob_v8_prereg.md）：输出层加**逐日基准率先验修正**（`recal`，K=10 由训练段内层 ECE 选出）——
 *   滑动窗口到今天时原始模型 ECE 6.34% > 5%；修正后 4.57%、Brier 0.16658（+7.07%）、两半 +9.82%/+4.58% ⇒ passed。
 * ★ 2026-12-01（v9，docs/lhb_prob_v9_prereg.md）：基准率修正加 **|b|≤1.2 上限**；再把「一字×薄封」的**组偏移**
 *   （`gShift`，只作用于该组）加上 —— Y|thin 偏差 **+19.1 → +8.7pp**、ECE 4.57→**4.20%**、改善 7.07→**7.46%**。
 * ⚠ 改这里等于改生产展示口径，必须同时改 docs/roadmap.md 的实测数字。 */
const DEFAULT_KIND = "logit";
const K_EB = 20;
const HOLDOUT_DAYS = 60;
/* ★ v8 预注册：基准率修正的回看天数 K —— 由**训练段内层**按 ECE 选出（K=5/10/20/40 里 10 最小：1.44%），不是拿留出段调的 */
const BASE_RATE_K = 10;
/* ★ v9（docs/lhb_prob_v9_prereg.md）：基准率修正的**上限护栏**（logit，≈赔率 ×3.3；今日 b=+0.639 用不到）+ **「一字×薄封」组偏移**（v6/v8 实测该组高估 +15~19pp；只改该组）。 */
const SHIFT_CAP = 1.2, GROUP_KEY = "Y|thin", GROUP_K = 50, GROUP_MIN_N = 50;

/* 特征表：v2 = 12 列（已落地）；v3 = v2 + `lflow`（主力净流入/成交额，预注册 docs/lhb_prob_v3_prereg.md）。
 * ★ 2026-11-08 执行记录（v2 预注册 §四-5 的"只许删列"分支）：`open1/open2p` 两列在 3 折 walk-forward 里
 *   **折折为正**（+0.21/+0.28/+0.26，与预注册写的"开板多 ⇒ 更低"方向相反），且它们的值在 47.5% 行来自
 *   同花顺、52.5% 行来自 FTShare `breakCount`（两套口径混用）⇒ 按预注册剔除。剔除后 hold Brier
 *   0.1432（含这两列时 0.1436）—— **删列让指标更好，不是"为了过线而删"**。记录见 docs/roadmap.md。 */
const FEATS_V2 = ["s2", "s3", "s4", "s5p", "oneWord", "lseal", "tmin", "lcap", "lturn", "lamt", "lbreadth", "tT"];
const FEATS_V3 = FEATS_V2.concat(["lflow"]);
/* 生产口径 = v2 的 12 列。v3（+lflow）2026-11-08 预注册检验 **failed**（Brier 0.1436 vs 0.1441，仅 -0.35%，
 * 需 ≥2%）⇒ 按判据**不落地**；数据与工具保留，详见 docs/lhb_prob_v3_prereg.md §执行记录。 */
const FEATS = FEATS_V2;
/* v4 候选臂（docs/lhb_prob_v4_prereg.md）：A=一字×封单斜率、B=封板质量、C=两者 */
const FEATS_V4A = FEATS_V2.concat(["owlseal"]);
const FEATS_V4B = FEATS_V2.concat(["quality"]);
const FEATS_V4C = FEATS_V2.concat(["owlseal", "quality"]);
/* v5 候选（docs/lhb_prob_v5_prereg.md）：把**线性 log(封单比)**换成**分桶 + 一字交互** ——
 *   起因是体检发现两个相邻桶方向相反（一字|1-3% 高估 18pp、非一字|3-6% 低估 9pp），
 *   线性斜率表达不了这条曲线。 */
const FEATS_V5 = ["s2", "s3", "s4", "s5p", "oneWord", "r1", "r2", "r3", "owr1", "owr2", "owr3",
  "tmin", "lcap", "lturn", "lamt", "lbreadth", "tT"];
const LABELS = { s2: "2板", s3: "3板", s4: "4板", s5p: "≥5板", oneWord: "一字板", lseal: "封单/流通", tmin: "首封时间",
  lcap: "流通市值", lturn: "换手率", lamt: "成交额", lbreadth: "题材宽度", tT: "T字板", lflow: "主力净流入",
  owlseal: "一字×封单斜率", quality: "封板质量",
  r1: "封单<1%", r2: "封单1-3%", r3: "封单3-6%", owr1: "一字×<1%", owr2: "一字×1-3%", owr3: "一字×3-6%" };

function num(v) { return v != null && isFinite(v) ? +v : null; }
function sig(x) { return 1 / (1 + Math.exp(-x)); }

/** 单列特征值（缺失 = null，由 fitLogit 的均值插补） */
function featureValue(k, e) {
  const s = e && e.streak ? +e.streak : 1;
  switch (k) {
    case "s2": return s === 2 ? 1 : 0;
    case "s3": return s === 3 ? 1 : 0;
    case "s4": return s === 4 ? 1 : 0;
    case "s5p": return s >= 5 ? 1 : 0;
    case "oneWord": return e && e.oneWord ? 1 : 0;
    case "lseal": { const r = num(e && e.ratio); return r != null && r > 0 ? Math.log(r * 100) : null; }
    case "tmin": return e && e.firstSeal ? EV.minuteOf(e.firstSeal) : null;
    case "lcap": return num(e && e.floatCap) != null && e.floatCap > 0 ? Math.log10(e.floatCap) : null;
    case "lturn": return num(e && e.turnover) != null && e.turnover > 0 ? Math.log(e.turnover) : null;
    case "lamt": return num(e && e.amount) != null && e.amount > 0 ? Math.log10(e.amount) : null;
    case "lbreadth": return e && e.breadth > 0 ? Math.log1p(e.breadth) : 0;
    case "tT": return e && e.type === "T字板" ? 1 : 0;
    case "lflow": { const f = num(e && e.flow), a = num(e && e.amount);
      return (f != null && a != null && a > 0) ? (f / a) * 100 : null; }
    /* 一字板的封单斜率单独估计（非一字恒 0）—— 修"一字×薄封被系统性高估" */
    case "owlseal": { if (!e || !e.oneWord) return 0; const l = featureValue("lseal", e); return l == null ? null : l; }
    case "quality": return num(e && e.quality);
    /* v5：封单比分桶（基准 = ≥6%），并让一字板的每个桶单独偏移 */
    case "r1": return e && e.ratio != null ? (e.ratio < 0.01 ? 1 : 0) : null;
    case "r2": return e && e.ratio != null ? (e.ratio >= 0.01 && e.ratio < 0.03 ? 1 : 0) : null;
    case "r3": return e && e.ratio != null ? (e.ratio >= 0.03 && e.ratio < 0.06 ? 1 : 0) : null;
    case "owr1": return e && e.oneWord && e.ratio != null && e.ratio < 0.01 ? 1 : 0;
    case "owr2": return e && e.oneWord && e.ratio != null && e.ratio >= 0.01 && e.ratio < 0.03 ? 1 : 0;
    case "owr3": return e && e.oneWord && e.ratio != null && e.ratio >= 0.03 && e.ratio < 0.06 ? 1 : 0;
    default: return null;
  }
}
/** 事件 → 特征向量（顺序由 feats 决定） */
function vectorOf(e, feats) {
  const F = feats || FEATS;
  return F.map(k => featureValue(k, e));
}

/** 高斯消元（部分主元）；奇异返回 null（调用方判 failed，不硬算） */
function solve(M, v) {
  const n = v.length;
  const a = M.map((row, i) => row.slice().concat([v[i]]));
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[piv][c])) piv = r;
    if (!isFinite(a[piv][c]) || Math.abs(a[piv][c]) < 1e-12) return null;
    if (piv !== c) { const t = a[piv]; a[piv] = a[c]; a[c] = t; }
    for (let r = c + 1; r < n; r++) {
      const f = a[r][c] / a[c][c];
      if (!f) continue;
      for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = a[r][n];
    for (let k = r + 1; k < n; k++) s -= a[r][k] * x[k];
    x[r] = s / a[r][r];
    if (!isFinite(x[r])) return null;
  }
  return x;
}

/** L2 逻辑回归（IRLS）。返回 {kind,w,b,mean,sd,l2,n}；不收敛/奇异返回 null */
function fitLogit(events, opts) {
  const o = opts || {};
  const lam = o.l2 == null ? 1 : o.l2;
  const ev = (events || []).filter(Boolean);
  if (ev.length < 200) return null;
  const F = o.feats || FEATS;
  const X = ev.map(e => vectorOf(e, F)), y = ev.map(e => (e.hit ? 1 : 0));
  const d = F.length;
  const mean = new Array(d).fill(0), sd = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    const col = X.map(x => x[j]).filter(v => v != null && isFinite(v));
    const m = col.length ? col.reduce((a, b) => a + b, 0) / col.length : 0;
    const varr = col.length > 1 ? col.reduce((a, b) => a + (b - m) * (b - m), 0) / (col.length - 1) : 1;
    mean[j] = m;
    sd[j] = varr > 1e-9 ? Math.sqrt(varr) : 1;
  }
  const Z = X.map(x => x.map((v, j) => (v == null || !isFinite(v)) ? 0 : (v - mean[j]) / sd[j]));
  const base = y.reduce((a, b) => a + b, 0) / y.length;
  let w = new Array(d).fill(0);
  let b = Math.log((base + 1e-6) / (1 - base + 1e-6));
  for (let it = 0; it < 30; it++) {
    const g = new Array(d).fill(0);
    let gb = 0, hb = 1e-6;
    const H = Array.from({ length: d }, () => new Array(d).fill(0));
    for (let i = 0; i < Z.length; i++) {
      const z = Z[i];
      let eta = b;
      for (let j = 0; j < d; j++) eta += w[j] * z[j];
      const p = sig(eta), r = p - y[i], wgt = Math.max(p * (1 - p), 1e-6);
      gb += r; hb += wgt;
      for (let a = 0; a < d; a++) {
        g[a] += r * z[a];
        const wa = wgt * z[a];
        for (let c = 0; c < d; c++) H[a][c] += wa * z[c];
      }
    }
    for (let a = 0; a < d; a++) { g[a] += lam * w[a]; H[a][a] += lam; }
    const dw = solve(H, g);
    if (!dw) return null;
    let step = 0;
    for (let j = 0; j < d; j++) { w[j] -= dw[j]; step = Math.max(step, Math.abs(dw[j])); }
    b -= gb / hb;
    if (!isFinite(b)) return null;
    if (step < 1e-8) break;
  }
  for (let j = 0; j < d; j++) if (!isFinite(w[j])) return null;
  return { kind: "logit", feats: F, w: w, b: b, mean: mean, sd: sd, l2: lam, n: ev.length };
}

function predictLogit(m, e) {
  const F = m.feats || FEATS, x = vectorOf(e, F);
  let eta = m.b;
  for (let j = 0; j < x.length; j++) {
    const v = (x[j] == null || !isFinite(x[j])) ? 0 : (x[j] - m.mean[j]) / m.sd[j];
    eta += m.w[j] * v;
  }
  return sig(eta);
}

/* ---------------- 分组 Platt 校准（docs/lhb_prob_v6_prereg.md） ----------------
 * 不改特征、只改输出：每组 p = sigmoid(a·logit(p_base) + b)，对 (a,b) 有 L2 先验向 (1,0) 收缩。
 * n<200 的组不拟合（保持恒等），a 夹在 [0.3,3] —— 小样本组不许把曲线拉歪。 */
const RECAL_MIN_N = 200, RECAL_L2 = 1;
function fitRecal(events, model) {
  const groups = {};
  (events || []).forEach(e => {
    const pr = predictOne(model, e); if (!pr || pr.p == null) return;
    const q = Math.min(1 - 1e-6, Math.max(1e-6, pr.p));
    const k = calKey(e);
    (groups[k] = groups[k] || []).push({ eta: Math.log(q / (1 - q)), y: e.hit ? 1 : 0 });
  });
  const out = { ok: true, groups: {} };
  Object.keys(groups).forEach(k => {
    const rows = groups[k];
    if (rows.length < RECAL_MIN_N) return;
    let a = 1, b = 0;
    for (let it = 0; it < 25; it++) {
      let ga = RECAL_L2 * (a - 1), gb = RECAL_L2 * b, haa = RECAL_L2, hbb = RECAL_L2, hab = 0;
      rows.forEach(r => { const p = sig(a * r.eta + b), w = Math.max(p * (1 - p), 1e-6), d = p - r.y;
        ga += d * r.eta; gb += d; haa += w * r.eta * r.eta; hbb += w; hab += w * r.eta; });
      const det = haa * hbb - hab * hab;
      if (!(Math.abs(det) > 1e-12)) { a = 1; b = 0; break; }
      const da = (hbb * ga - hab * gb) / det, db = (haa * gb - hab * ga) / det;
      a -= da; b -= db;
      if (!isFinite(a) || !isFinite(b)) { a = 1; b = 0; break; }
      if (Math.abs(da) + Math.abs(db) < 1e-8) break;
    }
    out.groups[k] = { a: Math.max(0.3, Math.min(3, a)), b: b, n: rows.length };
  });
  return out;
}
function applyRecal(recal, e, p) {
  if (!recal || !recal.groups) return p;
  const g = recal.groups[calKey(e)];
  if (!g) return p;
  const q = Math.min(1 - 1e-6, Math.max(1e-6, p));
  return sig(g.a * Math.log(q / (1 - q)) + g.b);
}

/* ---------------- 2 维表（B1） ---------------- */
function sb(s) { return s >= 5 ? ">=5" : String(s); }
/** 校准分桶键：一字/非一字 × 封单比档（与页面口径同一边界 1/3/6%） */
function calKey(e) {
  const r = e && e.ratio;
  /* 一字板把 <3% 合并成 one 档：单看 <1% 只有 n≈6，估不出偏差（分母太小）；<3% 才有 n≈107 */
  if (e && e.oneWord) return "Y|" + (r == null ? "?" : (r < 0.03 ? "thin" : (r < 0.06 ? "3-6%" : "6%+")));
  return "N|" + (r == null ? "?" : (r < 0.01 ? "<1%" : (r < 0.03 ? "1-3%" : (r < 0.06 ? "3-6%" : "6%+"))));
}
function key2(e) { return sb(e.streak) + "|" + (e.oneWord ? "Y" : "N"); }

function fitTable2(events) {
  const c = {}, all = { n: 0, hit: 0 };
  (events || []).forEach(e => {
    const k = key2(e);
    (c[k] = c[k] || { n: 0, hit: 0 });
    c[k].n++; c[k].hit += e.hit ? 1 : 0;
    all.n++; all.hit += e.hit ? 1 : 0;
  });
  const global = (all.hit + 1) / (all.n + 2);
  const table = Object.keys(c).sort().map(k => ({ key: k, n: c[k].n, hit: c[k].hit, p: (c[k].hit + 1) / (c[k].n + 2) }));
  return { kind: "table2", table: table, global: global, n: all.n };
}
function predictTable2(m, e) {
  const hit = m.table.filter(x => x.key === key2(e));
  if (hit.length && hit[0].n >= 20) return hit[0].p;
  return m.global;
}

/* ---------------- 4 维格 + 层次 EB 收缩（B2b） ---------------- */
function keys4(e) {
  const st = A.streakBucket(e.streak), se = A.sealBucket(e.firstSeal), op = A.openBucket(e.openNum), ra = A.ratioBucket(e.ratio);
  return { l4: [st, se, op, ra].join("|"), l3: [st, se, ra].join("|"), l2: [st, ra].join("|"), l1: st,
    parts: { streak: st, seal: se, open: op, ratio: ra } };
}
function addCell(map, k, hit) {
  const c = map[k] || (map[k] = { n: 0, hit: 0 });
  c.n++; c.hit += hit ? 1 : 0;
}
function fitCells(events, k) {
  const K = k == null ? K_EB : k;
  const L = { l4: {}, l3: {}, l2: {}, l1: {} };
  const g = { n: 0, hit: 0 };
  (events || []).forEach(e => {
    const kk = keys4(e);
    addCell(L.l4, kk.l4, e.hit); addCell(L.l3, kk.l3, e.hit);
    addCell(L.l2, kk.l2, e.hit); addCell(L.l1, kk.l1, e.hit);
    g.n++; g.hit += e.hit ? 1 : 0;
  });
  return { kind: "eb-cells", k: K, levels: L, global: g, n: g.n };
}
function predictCells(m, e) {
  const kk = keys4(e), K = m.k, g = m.global;
  let p = (g.hit + 1) / (g.n + 2), level = "global", n = g.n, parts = kk.parts;
  const order = ["l1", "l2", "l3", "l4"];
  for (let i = 0; i < order.length; i++) {
    const c = m.levels[order[i]][kk[order[i]]];
    if (!c || !c.n) continue;
    /* k=0 = 纯格内率（B2a 的"原始率"口径：格在就用，格不在就上退，不做收缩） */
    p = K > 0 ? (c.hit + K * p) / (c.n + K) : c.hit / c.n;
    level = order[i]; n = c.n;
  }
  return { p: p, level: level, n: n, parts: parts };
}

/* ★ v9：`「一字×薄封」组偏移 δ` —— logit(实际晋级率) − logit(该组平均预测)，按 n/(n+50) 向 0 收缩；n<50 不动 */
function groupDeltaOf(n, sp, h) {
  if (n < GROUP_MIN_N) return 0;
  const rate = (h + 1) / (n + 2), mp = Math.min(0.999, Math.max(0.001, sp / n));
  return (CAL.logit(rate) - CAL.logit(mp)) * (n / (n + GROUP_K));
}

/* ---------------- 统一预测 / 评估 ---------------- */
function predictOne(m, e) {
  if (!m || !e) return null;
  if (m.kind === "logit") return { p: predictLogit(m, e), level: "logit", n: m.n };
  if (m.kind === "eb-cells") return predictCells(m, e);
  if (m.kind === "table2") return { p: predictTable2(m, e), level: "table2", n: m.n };
  return null;
}

/* 指标口径（Brier / ECE / 两半）的唯一实现搬到了 `lhb_prob_eval.js`（v8：那里还管逐日基准率修正） */
function evaluate(model, events, base, rec) {
  return EVAL.metricsOf(events.map(e => CAL.apply(predictOne(model, e).p, rec)), events, base);
}

/** 内层取 λ：train 段最后 30 天做验证，不许看 hold（预注册 §一） */
function pickLambda(train, feats) {
  const days = Array.from(new Set(train.map(e => e.day))).sort();
  if (days.length < 60) return 1;
  const cut = days[days.length - 30];
  const a = train.filter(e => e.day < cut), b = train.filter(e => e.day >= cut);
  if (a.length < 300 || b.length < 100) return 1;
  const grid = [0.5, 1, 5, 20];
  let best = 1, bestB = Infinity;
  grid.forEach(l => {
    const m = fitLogit(a, { l2: l, feats: feats });
    if (!m) return;
    const r = evaluate(m, b);
    if (r.brier != null && r.brier < bestB) { bestB = r.brier; best = l; }
  });
  return best;
}

/** 3 折 walk-forward：只取「到某日为止」的样本拟合，看系数方向稳不稳（预注册 §四-5） */
function walkFolds(days, opts) {
  const o = opts || {};
  const ev = EV.buildEvents(days);
  const dayList = Array.from(new Set(ev.map(e => e.day))).sort();
  const n = dayList.length, K = o.folds || 3;
  const out = [];
  for (let i = 0; i < K; i++) {
    const cut = dayList[Math.floor(n * (i + 1) / (K + 1))];
    const tr = ev.filter(e => e.day < cut);
    if (tr.length < 500) continue;
    const m = fitLogit(tr, { l2: o.l2 == null ? 20 : o.l2, feats: o.feats });
    if (!m) { out.push({ cut: cut, train: tr.length, ok: false, w: null }); continue; }
    const w = {};
    m.feats.forEach((k, j) => { w[k] = m.w[j]; });
    out.push({ cut: cut, train: tr.length, ok: true, w: w });
  }
  return out;
}

/** 研究入口：B0/B1/B2a/B2b/B3 同一 train/hold 一次比完（只读，不写盘） */
function study(days, opts) {
  const o = opts || {};
  const ev = EV.buildEvents(days);
  const dayList = Array.from(new Set(ev.map(e => e.day))).sort();
  const hold = o.holdout || HOLDOUT_DAYS;
  if (dayList.length < hold + 30) return { ok: false, error: "天数不足（" + dayList.length + "）" };
  const cut = dayList[dayList.length - hold];
  const train = ev.filter(e => e.day < cut), holdEv = ev.filter(e => e.day >= cut);
  const base = (train.reduce((s, e) => s + e.hit, 0) + 1) / (train.length + 2);
  const out = { ok: true, from: dayList[0], to: dayList[dayList.length - 1], cut: cut,
    days: dayList.length, n: { train: train.length, hold: holdEv.length },
    coverage: EV.coverageOf(ev), base: base, cands: {} };

  const t2 = fitTable2(train);
  out.cands.B1 = Object.assign({ label: "2维表（同窗重估）" }, stripEval(evaluate(t2, holdEv, base)));
  const c4raw = fitCells(train, 0);  /* k=0 ⇒ 格内原始率，格不在才上退（B2a 的定义） */
  out.cands.B2a = Object.assign({ label: "4维格原始率" }, stripEval(evaluate(c4raw, holdEv, base)));
  const c4 = fitCells(train, K_EB);
  out.cands.B2b = Object.assign({ label: "4维格+EB收缩(k=" + K_EB + ")" }, stripEval(evaluate(c4, holdEv, base)));

  const lam = pickLambda(train);
  const lg = fitLogit(train, { l2: lam });
  out.lambda = lam;
  out.walk = walkFolds(days, { l2: lam });
  if (!lg) out.cands.B3 = { label: "L2 逻辑回归", status: "failed", failed: ["不收敛/奇异"] };
  else {
    const r = evaluate(lg, holdEv, base);
    /* 区分度：hold 的 >=5 桶内 p90-p10 */
    const idx = holdEv.map((e, i) => e.streak >= 5 ? r.preds[i] : null).filter(v => v != null).sort((a, b) => a - b);
    const q = x => idx.length ? idx[Math.min(idx.length - 1, Math.max(0, Math.floor(x * (idx.length - 1))))] : null;
    out.cands.B3 = Object.assign({ label: "L2 逻辑回归", lambda: lam, w: lg.w, b: lg.b, mean: lg.mean, sd: lg.sd,
      spread: idx.length ? { n: idx.length, p10: q(0.1), p90: q(0.9) } : null }, stripEval(r));
  }
  return out;
}
function stripEval(r) {
  const o = {};
  Object.keys(r).forEach(k => { if (k !== "preds") o[k] = r[k]; });
  return o;
}

/* ---------------- 生产入口 ---------------- */
function buildProbV2(days, opts) {
  const o = opts || {};
  const kind = o.kind || DEFAULT_KIND;
  const ev = EV.buildEvents(days);
  if (ev.length < 800) return null;
  const dayList = Array.from(new Set(ev.map(e => e.day))).sort();
  const holdDays = o.holdout || HOLDOUT_DAYS;
  if (dayList.length < holdDays + 30) return null;
  const cut = dayList[dayList.length - holdDays];
  const train = ev.filter(e => e.day < cut), holdEv = ev.filter(e => e.day >= cut);
  if (train.length < 500 || holdEv.length < 100) return null;
  const feats = o.feats || FEATS;
  const lam = kind === "logit" ? pickLambda(train, feats) : null;
  const evFit = kind === "logit" ? fitLogit(ev, { l2: lam, feats: feats }) : (kind === "table2" ? fitTable2(ev) : fitCells(ev, K_EB));
  if (!evFit) return null;

  const holdModel = kind === "logit" ? fitLogit(train, { l2: lam, feats: feats }) : (kind === "table2" ? fitTable2(train) : fitCells(train, K_EB));
  const base = (train.reduce((s, e) => s + e.hit, 0) + 1) / (train.length + 2);
  /* ★ v8（docs/lhb_prob_v8_prereg.md）：**逐日基准率先验修正** —— `shift = logit(r_recent) − logit(r_train)`，
   *   `r_recent` = 该日**之前** K 个交易日的实际晋级率；K 由训练段内层 ECE 选出（不是拿留出段调的），留出段只评一次。 */
  const K = BASE_RATE_K, byDay = EVAL.byDayOf(ev), rTrain = base;
  /* ★ v9：逐日算「一字×薄封」的组偏移 δ（**只用该日之前**的样本；n<50 不动，δ 按 n/(n+50) 收缩）——
   *   先把每条事件按「基准率修正后」的预测算一遍（一次遍历），再按天累计，避免每天重算 1.4 万次预测。 */
  let gMap = null;
  if (holdModel) {
    const calP = ev.map(e => { const pr = predictOne(holdModel, e); return (pr && pr.p != null && isFinite(pr.p)) ? { key: calKey(e), p: CAL.sig(CAL.logit(pr.p) + EVAL.shiftAt(byDay, dayList, e.day, K, rTrain)), hit: e.hit ? 1 : 0 } : null; });
    const acc = {}; ev.forEach((e, i) => { (acc[e.day] = acc[e.day] || []).push(calP[i]); });
    let gn = 0, gp = 0, gh = 0; gMap = {};
    dayList.forEach(d => {
      gMap[d] = groupDeltaOf(gn, gp, gh);
      (acc[d] || []).forEach(r => { if (!r || r.key !== GROUP_KEY) return; gn++; gp += r.p; gh += r.hit; });
    });
  }
  const wfPreds = holdModel ? EVAL.walkForward({ events: holdEv, predict: e => predictOne(holdModel, e).p, byDay: byDay, dayList: dayList, K: K, rTrain: rTrain, extra: e => (gMap && calKey(e) === GROUP_KEY) ? (gMap[e.day] || 0) : 0 }) : null;
  const evl = wfPreds ? EVAL.metricsOf(wfPreds, holdEv, base) : null;
  /* 生产用：最近 K 个交易日（含最新一天，标签已知）的实际晋级率 → 下一天的概率修正量；组偏移用最后一天的 δ */
  let rn = 0, rh = 0; dayList.slice(-K).forEach(d => { const o = byDay[d]; if (o) { rn += o.n; rh += o.h; } });
  const bRaw = rn ? CAL.logit((rh + 1) / (rn + 2)) - CAL.logit(rTrain) : 0;
  const recal = { kind: "base-rate", a: 1, b: Math.max(-EVAL.SHIFT_CAP, Math.min(EVAL.SHIFT_CAP, bRaw)), K: K, n: rn, rTrain: rTrain, rRecent: rn ? (rh + 1) / (rn + 2) : null, gShift: (gMap && gMap[dayList[dayList.length - 1]]) || 0, gKey: GROUP_KEY };

  /* ★ 2026-11-08：样本外**分桶偏差**（train 拟合 → hold 预测），随 stats 下发。
   *   页面用它给"模型在该子组历史上偏高/偏低"的提示 —— 模型改不动时，至少把不确定性写在脸上。 */
  const calib = {};
  if (holdModel) {
    holdEv.forEach(e => { const pr = predictOne(holdModel, e); if (!pr || pr.p == null) return;
      const k = calKey(e); const o = calib[k] = calib[k] || { n: 0, p: 0, hit: 0 };
      o.n++; o.p += CAL.apply(pr.p, { a: 1, b: EVAL.shiftAt(byDay, dayList, e.day, K, rTrain) + ((gMap && calKey(e) === GROUP_KEY) ? (gMap[e.day] || 0) : 0) }); o.hit += e.hit; });
    Object.keys(calib).forEach(k => { const o = calib[k]; o.meanP = o.p / o.n; o.rate = o.hit / o.n; o.bias = o.meanP - o.rate; delete o.p; });
  }
  return {
    schema: 2, asOf: new Date().toISOString(), from: dayList[0], to: dayList[dayList.length - 1],
    holdoutDays: holdDays, n: { all: ev.length, train: train.length, hold: holdEv.length },
    kind: kind, feats: feats, model: evFit, recal: recal || null,   /* ★ v8：逐日基准率先验修正（`kind:"base-rate"`；v6 分组 Platt 已作废） */
    eval: evl ? { n: evl.n, brier: evl.brier, baseBrier: evl.baseBrier, improvement: evl.improvement,
      ece: evl.ece, halves: evl.halves,
      status: (evl.improvement != null && evl.improvement > 0 && evl.ece != null && evl.ece <= 0.05 && evl.halves[0] > 0 && evl.halves[1] > 0) ? "passed" : "failed" } : null,
    coverage: EV.coverageOf(ev), calib: calib
  };
}

/** 线上行的封单/流通：**同花顺优先**（qSealAmount/qFloatCap，训练样本就是同花顺 orderAmount/floatCap），
 *  没有才退东财 `fund`。与前端 LhbDetail.sealRatio 的口径一致；不用 A.sealRatioOf 是因为它把东财 fund 排在
 *  qSealAmount 前面 —— 那会让线上特征与训练特征不是同一个来源。 */
function ratioOfLive(r) {
  if (!r) return null;
  const a = r.qSealAmount != null ? r.qSealAmount : (r.sealAmount != null ? r.sealAmount : (r.fund != null ? r.fund : r.orderAmount));
  const b = r.qFloatCap != null ? r.qFloatCap : r.floatCap;
  return (a != null && b != null && b > 0) ? +a / +b : null;
}

/** 线上行 → 事件口径（训练/预测同一份字段映射） */
function liveEventOf(r, breadth) {
  if (!r) return null;
  const streak = r.lbc != null ? +r.lbc : (r.streak != null ? +r.streak : null);
  if (!streak || streak < 1) return null;
  const t = r.sealType || r.limitUpType || r.qType || r.type || null;
  return {
    code: r.code, streak: streak, oneWord: t === "一字板",
    firstSeal: r.qFirstSeal || r.firstSeal || null,
    /* 开板：同花顺 → **FTShare breakCount** → 东财 breakCnt。训练事件的 `null` 就是用 FTShare 补的，
     *   所以线上也必须先认 ftBreakCount，否则同一只票训练/推理两个值。 */
    openNum: r.qOpenNum != null ? +r.qOpenNum : (r.ftBreakCount != null ? +r.ftBreakCount : (r.breakCnt != null ? +r.breakCnt : (r.openNum != null ? +r.openNum : null))),
    ratio: ratioOfLive(r),
    /* ★ 2026-11-08：与训练同源优先 —— 训练事件用的 floatCap/turnover 是**同花顺**口径，
     *   线上必须先取 qFloatCap/qTurnover，不能被东财字段抢先（否则同一只票训练/推理两个值）。 */
    floatCap: r.qFloatCap != null ? +r.qFloatCap : (r.floatCap != null ? +r.floatCap : null),
    turnover: r.qTurnover != null ? +r.qTurnover : (r.turnover != null ? +r.turnover : null),
    amount: r.amount != null ? +r.amount : (r.amountEst != null ? +r.amountEst : null),
    type: t, breadth: breadth && breadth[r.code] ? breadth[r.code] : 0
  };
}

function driversOf(m, e, p) {
  if (!m || !e || m.kind !== "logit") return [];
  const F = m.feats || FEATS, x = vectorOf(e, F);
  const out = [];
  for (let j = 0; j < x.length; j++) {
    const k = F[j];
    if (k === "s2" || k === "s3" || k === "s4" || k === "s5p") continue;  /* 板数在表里已明示，不占驱动位 */
    const z = (x[j] == null || !isFinite(x[j])) ? 0 : (x[j] - m.mean[j]) / m.sd[j];
    const c = m.w[j] * z;
    if (Math.abs(c) < 1e-9) continue;
    /* 在观测点上的边际贡献（logit → pp）：w·z·p(1−p)。不用"把该列置 0"当反事实 ——
     * 标准化后 0 是"均值"，对 0/1 变量没有意义（会把稀有类别的贡献算成几十 pp）。 */
    out.push({ k: k, label: LABELS[k] || k, pp: c * p * (1 - p) * 100 });
  }
  out.sort((a, b) => Math.abs(b.pp) - Math.abs(a.pp));
  return out.slice(0, 3);
}

/** 把 v2 概率挂到 payload 的每一行（zt 行 + 龙头候选行）；没有模型就原样返回 */
function annotate(payload, stats) {
  const m = stats && stats.probV2;
  if (!m || !m.model || !payload || !payload.zt || !Array.isArray(payload.zt.rows)) return payload;
  const breadth = EV.breadthOf(payload.zt.rows);
  const put = (r) => {
    if (r.code && r.prob && r.prob.v2) return;
    const e = liveEventOf(r, breadth);
    if (!e) return;
    const pr = predictOne(m.model, e);
    if (!pr || pr.p == null || !isFinite(pr.p)) return;
    /* ★ v9：基准率修正 + **只对「一字×薄封」**的组偏移（`gShift`）；别的组一律不动 */
    const gEx = (m.recal && m.recal.gShift && calKey(e) === (m.recal.gKey || GROUP_KEY)) ? m.recal.gShift : 0;
    const pCal = m.recal ? CAL.apply(pr.p, { a: 1, b: m.recal.b + gEx }) : pr.p;
    const cal = (m.calib && m.calib[calKey(e)]) || null;
    r.prob = { v2: true, p: pCal, pRaw: pr.p, level: pr.level, n: pr.n, ci: (m.model.kind !== "logit" && pr.n) ? A.wilson(Math.round(pr.p * pr.n), pr.n) : null,
      sampleTo: m.to, kind: m.kind, drivers: driversOf(m.model, e, pCal),   /* ★ v9：把「为什么 p 会变」带出去（悬停可解释） */
      shift: (m.recal && m.recal.b != null) ? +m.recal.b.toFixed(3) : null, rRecent: m.recal ? m.recal.rRecent : null, rTrain: m.recal ? m.recal.rTrain : null, gShift: (m.recal && calKey(e) === (m.recal.gKey || GROUP_KEY)) ? +m.recal.gShift.toFixed(3) : null,
      /* 只有"本行 p 与组均值接近"时才挂 ⚠ —— 组偏差是组均值的偏差，离均值远的个股不该继承这个提示 */
      calib: (cal && cal.n >= 30 && Math.abs(cal.bias) > 0.08 && Math.abs(pCal - cal.meanP) <= 0.10) ? { rate: cal.rate, n: cal.n, bias: cal.bias } : null };
  };
  payload.zt.rows.forEach(put);
  const byCode = {};
  payload.zt.rows.forEach(r => { if (r.prob && r.prob.v2) byCode[r.code] = r.prob; });
  ((payload.analysis && payload.analysis.leaders) || []).forEach(x => { if (byCode[x.code]) x.prob = byCode[x.code]; else put(x); });
  return payload;
}

module.exports = { calKey: calKey, fitRecal: fitRecal, applyRecal: applyRecal, DEFAULT_KIND: DEFAULT_KIND, FEATS: FEATS, FEATS_V2: FEATS_V2, FEATS_V3: FEATS_V3, FEATS_V4A: FEATS_V4A, FEATS_V4B: FEATS_V4B, FEATS_V4C: FEATS_V4C, FEATS_V5: FEATS_V5, LABELS: LABELS, K_EB: K_EB, HOLDOUT_DAYS: HOLDOUT_DAYS,
  vectorOf: vectorOf, featureValue: featureValue, fitLogit: fitLogit, predictLogit: predictLogit, fitTable2: fitTable2, predictTable2: predictTable2,
  fitCells: fitCells, predictCells: predictCells, predictOne: predictOne, evaluate: evaluate, study: study, ratioOfLive: ratioOfLive,
  pickLambda: pickLambda, buildProbV2: buildProbV2, annotate: annotate, liveEventOf: liveEventOf, driversOf: driversOf };
