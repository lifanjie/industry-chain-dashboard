/* =============================================================================
 * lhb_analysis.js — 「打板找龙头 / 涨停趋势」的**纯函数**（2026-11-06 新增）
 *
 * 纪律（预注册见 docs/lhb_prediction_prereg.md）：
 *   · 只算数、不读文件、不联网；输入 = 今日池 + 历史统计（`data/lhb/stats.json`）
 *   · 龙头 = **字典序**（连板 → 首封 → 封单/流通 → 代码），不调权重、不训练模型
 *   · 所有概率必须带 n 与 Wilson 90% CI；n<20 返回 null（页面写“样本不足”）
 *   · 条件分布/基准率只用 D 日及以前的数据；`evalHit/marketEval` 的切分固定 120 天留出
 * ==========================================================================*/
"use strict";

const WILSON_Z = 1.645;              /* 90% 双侧 */
const MIN_CELL_N = 20;               /* 低于此样本量 → 不给百分数 */
const MIN_LEAD_N = 60;               /* H1：留出段龙头观测下限 */
const MIN_WINDOWS = 12;              /* H1：非重叠窗口下限 */
const MIN_T = 2;                     /* H1：非重叠 |t| 下限 */
const MIN_UPLIFT = 0.05;             /* H1：留出段平均提升下限（pp 的小数形式） */
const HOLDOUT_DAYS = 120;            /* 与 exec_eval 的既有规则一致 */
const MIN_COVER = 0.95;              /* 历史覆盖率下限 */

const isSt = name => /ST|退/i.test(String(name || ""));
const isBse = code => /^(4|8|920)/.test(String(code || ""));
const oneWord = row => /一字/.test(String(row && row.type || ""));

function hhmmMin(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ""));
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}
function sealBucket(s) {
  const m = hhmmMin(s);
  if (m == null) return "unknown";
  if (m <= 9 * 60 + 35) return "<=09:35";
  if (m <= 10 * 60 + 30) return "09:35-10:30";
  if (m <= 13 * 60 + 30) return "10:30-13:30";
  return ">13:30";
}
const openBucket = n => (n == null ? "unknown" : (n <= 0 ? "0" : (n === 1 ? "1" : ">=2")));
function ratioBucket(r) {
  if (r == null || !isFinite(r)) return "unknown";
  if (r < 0.01) return "<1%";
  if (r < 0.03) return "1-3%";
  if (r < 0.06) return "3-6%";
  return ">=6%";
}
const streakBucket = n => (n == null ? "unknown" : (n <= 1 ? "1" : (n === 2 ? "2" : (n === 3 ? "3" : (n === 4 ? "4" : ">=5")))));

function tagsOf(reason) {
  const t = String(reason || "").split("+").map(x => x.trim()).filter(Boolean);
  return t.length ? Array.from(new Set(t)) : ["未分类"];
}
function primaryOf(reason) { return tagsOf(reason)[0]; }
function sealRatioOf(row) {
  const a = row && row.sealAmount, b = row && row.floatCap;
  return (a != null && b != null && b > 0) ? a / b : null;
}
function cellKey(row) {
  return [streakBucket(row.streak), sealBucket(row.firstSeal), openBucket(row.openNum), ratioBucket(sealRatioOf(row))].join("|");
}
function cellOf(row) {
  return { streak: row.streak == null ? null : +row.streak, sealBucket: sealBucket(row.firstSeal),
    openBucket: openBucket(row.openNum), ratioBucket: ratioBucket(sealRatioOf(row)), key: cellKey(row) };
}

/* Wilson 区间（90%）；n<=0 返回 null */
function wilson(hit, n, z) {
  if (!n || n <= 0) return null;
  const p = hit / n, zz = z == null ? WILSON_Z : z;
  const den = 1 + zz * zz / n;
  const centre = (p + zz * zz / (2 * n)) / den;
  const half = zz * Math.sqrt(p * (1 - p) / n + zz * zz / (4 * n * n)) / den;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}
function quantile(sorted, p) {
  if (!sorted || !sorted.length) return null;
  const idx = (sorted.length - 1) * p, lo = Math.floor(idx), hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}
function pctRank(all, v) {
  if (v == null || !all || !all.length) return null;
  return all.filter(x => x != null && x <= v).length / all.length;
}

/* ---------------- 龙头排序（字典序） ---------------- */
function cmpLeader(a, b) {
  if ((b.streak || 0) !== (a.streak || 0)) return (b.streak || 0) - (a.streak || 0);
  const fa = a.firstSeal || "99:99", fb = b.firstSeal || "99:99";
  if (fa !== fb) return fa < fb ? -1 : 1;
  const ra = sealRatioOf(a), rb = sealRatioOf(b);
  if ((rb == null ? -1 : rb) !== (ra == null ? -1 : ra)) return (rb == null ? -1 : rb) - (ra == null ? -1 : ra);
  return String(a.code).localeCompare(String(b.code));
}
/* H4 市场龙头口径：连板 → 成交额（代理）→ 代码；与题材龙的“首封/封单”分开 */
function cmpMarket(a, b) {
  if ((b.streak || 0) !== (a.streak || 0)) return (b.streak || 0) - (a.streak || 0);
  const aa = a.amount != null ? a.amount : (a.amountEst != null ? a.amountEst : 0);
  const bb = b.amount != null ? b.amount : (b.amountEst != null ? b.amountEst : 0);
  if (bb !== aa) return bb - aa;
  return String(a.code).localeCompare(String(b.code));
}
/**
 * 输入一批已归一行；输出 {market, buyable, concepts:[{tag,n,maxStreak,leader,second}]}。
 * 默认 = **检验口径**（streak≥2、同题材≥3 只 2+ 板）；页面展示可传 `{minStreak:1,minGroup:3}`
 * （含首板、同题材≥3 只涨停）—— 后者只作展示，不参与 H1 的预注册检验。
 */
function rankLeaders(rows, opts) {
  const o = opts || {}, minStreak = o.minStreak == null ? 2 : o.minStreak, minGroup = o.minGroup == null ? 3 : o.minGroup;
  const base = (rows || []).filter(r => r && r.code && !isSt(r.name) && !isBse(r.code) && (r.streak || 0) >= minStreak);
  const groups = {};
  base.forEach(r => {
    const tag = r.primaryTag || primaryOf(r.reason);
    (groups[tag] = groups[tag] || []).push(r);
  });
  const concepts = Object.keys(groups).filter(t => t !== "未分类" && groups[t].length >= minGroup).map(t => {
    const g = groups[t].slice().sort(cmpLeader);
    return { tag: t, n: g.length, maxStreak: g[0].streak, leader: g[0], second: g[1] || null };
  }).sort((a, b) => (b.maxStreak - a.maxStreak) || (b.n - a.n) || a.tag.localeCompare(b.tag, "zh-CN"));
  const buyable = base.filter(r => !oneWord(r)).sort(cmpMarket);
  return { market: base.slice().sort(cmpMarket)[0] || null, buyable: buyable[0] || null, concepts: concepts };
}

/* ---------------- 基准率 ---------------- */
function baseRateFor(row, cells) {
  const k = cellKey(row);
  const c = (cells || []).find(x => x.key === k);
  if (!c || c.n < MIN_CELL_N) return null;
  return { n: c.n, hit: c.hit, rate: c.hit / c.n, ci: wilson(c.hit, c.n), key: k, bucket: cellOf(row) };
}

/* ---------------- H1：龙头延续（留出/两半/非重叠） ---------------- */
function mean(a) { const x = (a || []).filter(v => v != null && isFinite(v)); return x.length ? x.reduce((s, v) => s + v, 0) / x.length : null; }
function sd(a) {
  const x = (a || []).filter(v => v != null && isFinite(v));
  if (x.length < 2) return null;
  const m = mean(x);
  return Math.sqrt(x.reduce((s, v) => s + (v - m) * (v - m), 0) / (x.length - 1));
}
function tIndep(rows, key, h) {
  const s = [];
  for (let i = 0; i < rows.length; i += h) { const v = rows[i][key]; if (v != null && isFinite(v)) s.push(v); }
  const m = mean(s), d = sd(s);
  return { n: s.length, mean: m, t: (d != null && d > 0) ? m / (d / Math.sqrt(s.length)) : null };
}
function halves(rows, key) {
  const x = (rows || []).map(r => r[key]).filter(v => v != null && isFinite(v));
  if (x.length < 2) return { h1: null, h2: null, samePos: false };
  const mid = Math.floor(x.length / 2);
  const a = mean(x.slice(0, mid)), b = mean(x.slice(mid));
  return { h1: a, h2: b, samePos: a != null && b != null && a > 0 && b > 0 };
}
function seg(rows, h) {
  const mB = mean(rows.map(r => r.b)), mA = mean(rows.map(r => r.a));
  const diffs = rows.map(r => ({ d: (r.a == null || r.b == null) ? null : r.b - r.a }));
  return { days: rows.length, meanLeader: mB, meanBase: mA, uplift: (mB != null && mA != null) ? mB - mA : null,
    nLead: rows.reduce((s, r) => s + (r.nLead || 0), 0),
    tLeader: tIndep(rows.map(r => ({ b: r.b })), "b", h),
    tUplift: tIndep(diffs, "d", h),
    halvesLeader: halves(rows, "b"), halvesUplift: halves(diffs, "d") };
}
/** daily: [{date,a,b,nLead}]（a=同日非龙头命中率，b=龙头命中率；D+1 标签） */
function evalHit(daily, opts) {
  const o = opts || {}, h = o.h || 5;
  const all = (daily || []).slice();               /* ⚠ 按**日历交易日**切分，不是按“有龙头的天”切 */
  const cut = Math.max(0, all.length - (o.holdoutDays || HOLDOUT_DAYS));
  const train = seg(all.slice(0, cut), h), hold = seg(all.slice(cut), h);
  const valid = all.filter(r => r && r.a != null && r.b != null);
  const criteria = [
    { key: "留出段平均提升 ≥ " + (MIN_UPLIFT * 100).toFixed(0) + "pp", ok: hold.uplift != null && hold.uplift >= MIN_UPLIFT - 1e-9, v: hold.uplift },
    { key: "留出段龙头观测 ≥ " + MIN_LEAD_N, ok: hold.nLead >= MIN_LEAD_N, v: hold.nLead },
    { key: "留出段非重叠窗口 ≥ " + MIN_WINDOWS, ok: hold.tLeader.n >= MIN_WINDOWS, v: hold.tLeader.n },
    { key: "留出段两半段同为正", ok: hold.halvesUplift.samePos, v: hold.halvesUplift },
    { key: "留出段非重叠 |t| ≥ " + MIN_T, ok: hold.tUplift.t != null && Math.abs(hold.tUplift.t) >= MIN_T, v: hold.tUplift.t }
  ];
  const failed = criteria.filter(c => !c.ok).map(c => c.key);
  return { status: valid.length < 30 ? "insufficient" : (failed.length ? "failed" : "passed"),
    criteria: criteria, failed: failed, train: train, holdout: hold, validDays: valid.length,
    protocol: { holdoutDays: o.holdoutDays || HOLDOUT_DAYS, minLead: MIN_LEAD_N, minWindows: MIN_WINDOWS, minT: MIN_T, minUplift: MIN_UPLIFT } };
}

/* ---------------- H2：趋势条件分布 ---------------- */
function q5(sorted) {
  return [0.2, 0.4, 0.6, 0.8].map(p => quantile(sorted, p));
}
function bucketOf(v, qs) {
  if (v == null || !qs) return null;
  let i = 0;
  while (i < qs.length && v > qs[i]) i++;
  return i;
}
/** daily: [{day,zt,promRate}]；阈值只用训练段，预测下一交易日 zt 的中位数。
 *  opts.buckets=5（H2 默认）/3（H5 粗状态）；opts.state="2d"（默认）/ "zt"（只用涨停家数档）。 */
function marketEval(daily, opts) {
  const o = opts || {}, rows = (daily || []).filter(r => r && r.zt != null);
  const cut = Math.max(0, rows.length - (o.holdoutDays || HOLDOUT_DAYS));
  const train = rows.slice(0, cut), hold = rows.slice(cut);
  const nb = o.buckets === 3 ? 3 : 5;
  const stateMode = o.state === "zt" ? "zt" : "2d";
  if (train.length < 30) return { status: "insufficient", n: 0, mae: null, baselineMae: null, improvement: null, q: null, buckets: nb, state: stateMode };
  const qsOf = a => nb === 3 ? [1 / 3, 2 / 3].map(p => quantile(a, p)) : q5(a);
  const ztQ = qsOf(train.map(r => r.zt).sort((a, b) => a - b));
  const prQ = qsOf(train.map(r => r.promRate).filter(v => v != null).sort((a, b) => a - b));
  const keyOf = r => stateMode === "zt" ? String(bucketOf(r.zt, ztQ))
    : bucketOf(r.zt, ztQ) + "/" + (r.promRate == null ? "-" : bucketOf(r.promRate, prQ));
  const cells = {}, fallback = {};
  for (let i = 0; i < train.length - 1; i++) {
    const nxt = train[i + 1].zt;
    (cells[keyOf(train[i])] = cells[keyOf(train[i])] || []).push(nxt);
    const zq = String(bucketOf(train[i].zt, ztQ));
    (fallback[zq] = fallback[zq] || []).push(nxt);
  }
  const med = a => quantile(a.slice().sort((x, y) => x - y), 0.5);
  const allTrainNext = train.slice(0, -1).map(r => r.zt); // 用于基线：训练段无条件中位数
  const baseline = med(allTrainNext);
  const errs = [], baseErrs = [];
  let n = 0;
  for (let i = 0; i < hold.length - 1; i++) {
    const st = keyOf(hold[i]);
    const cell = cells[st] || fallback[String(bucketOf(hold[i].zt, ztQ))];
    if (!cell || cell.length < 10) continue;
    const pred = med(cell), act = hold[i + 1].zt;
    if (pred == null) continue;
    errs.push(Math.abs(pred - act)); baseErrs.push(Math.abs(baseline - act)); n++;
  }
  const mae = mean(errs), bmae = mean(baseErrs);
  const imp = (bmae && mae != null) ? (bmae - mae) / bmae : null;
  const half = Math.floor(errs.length / 2);
  const hi = half > 0 ? mean(baseErrs.slice(0, half)) - mean(errs.slice(0, half)) : null;
  const hj = half > 0 ? mean(baseErrs.slice(half)) - mean(errs.slice(half)) : null;
  const ok = n >= 60 && imp != null && imp >= 0.10 && hi != null && hi > 0 && hj != null && hj > 0;
  return { status: n < 30 ? "insufficient" : (ok ? "passed" : "failed"),
    n: n, mae: mae, baselineMae: bmae, improvement: imp, halves: [hi, hj],
    buckets: nb, state: stateMode,
    q: { zt: ztQ, prom: prQ }, cells: Object.keys(cells).map(k => ({ state: k, n: cells[k].length,
      p25: quantile(cells[k].slice().sort((a, b) => a - b), 0.25),
      p50: med(cells[k]), p75: quantile(cells[k].slice().sort((a, b) => a - b), 0.75) })) };
}

/* ---------------- 今日 payload → 分析区 ---------------- */
function normalizeCandidate(r) {
  const reason = r.reason || null;
  return {
    code: r.code, name: r.name, streak: r.lbc != null ? r.lbc : (r.streak != null ? r.streak : null),
    firstSeal: r.qFirstSeal || r.firstSeal || null,
    sealAmount: r.qSealAmount != null ? r.qSealAmount : r.fund,
    floatCap: r.qFloatCap != null ? r.qFloatCap : r.floatCap,
    openNum: r.qOpenNum != null ? r.qOpenNum : r.breakCnt,
    turnover: r.qTurnover != null ? r.qTurnover : r.turnover,
    type: r.qType || r.limitUpType || null,
    amount: r.amount != null ? r.amount : (r.amt != null ? r.amt : (r.amountEst != null ? r.amountEst : null)),
    reason: reason, primaryTag: primaryOf(reason), tags: tagsOf(reason),
    days: r.qDays != null ? r.qDays : (r.ztStat ? r.ztStat.days : null),
    boards: r.qBoards != null ? r.qBoards : (r.ztStat ? r.ztStat.ct : null),
    promoted: !!r.promoted
  };
}
function flagsOf(r) {
  const f = [];
  if (oneWord(r)) f.push("一字(不可买)");
  if ((r.streak || 0) >= 5) f.push("高位");
  if (r.firstSeal && r.firstSeal > "14:30") f.push("尾盘封");
  if ((r.openNum || 0) >= 3) f.push("开板多");
  const sr = sealRatioOf(r);
  if (sr != null && sr < 0.01) f.push("封单弱");
  return f;
}
function leaderRow(r, role, tag, baseFn, lhbMap, probTable) {
  const base = baseFn ? baseFn(r) : baseRateFor(r, r.__cells || []);
  const l = lhbMap && lhbMap[r.code] ? lhbMap[r.code] : null;
  const pk = streakBucket(r.streak) + "|" + (oneWord(r) ? "Y" : "N");
  const pc = (probTable || []).find(x => x.key === pk) || null;
  return { code: r.code, name: r.name, role: role, concept: tag || null,
    streak: r.streak, firstSeal: r.firstSeal, sealRatio: sealRatioOf(r), openNum: r.openNum,
    turnover: r.turnover, type: r.type, days: r.days, boards: r.boards, reason: r.reason,
    base: base ? { n: base.n, hit: base.hit, rate: base.rate, ci: base.ci, bucket: base.bucket, fallback: base.fallback || null } : null,
    lhb: l ? { net: l.net == null ? null : l.net, orgNet: l.orgNet == null ? null : l.orgNet, orgSeats: l.orgSeats == null ? null : l.orgSeats } : null,
    lhbScore: l ? ((l.orgNet > 0 ? 2 : 0) + (l.net > 0 ? 1 : 0)) : null,
    prob: pc ? { p: pc.p, n: pc.n, ci: pc.ci, key: pc.key } : null,
    flags: flagsOf(r) };
}
/**
 * 把当日 payload 补上 `analysis`。`stats` = data/lhb/stats.json；缺/坏时返回 analysis:null。
 * 只读入参，不联网；页面据此渲染。
 */
function attach(payload, stats) {
  if (!payload || !payload.ok) return Object.assign({}, payload, { analysis: null, analysisError: "无当日数据" });
  if (!stats || stats.schema !== 1) return Object.assign({}, payload, { analysis: null, analysisError: "历史样本未生成" });
  const cells = (stats.baseRates && stats.baseRates.cells) || [];
  const rows = ((payload.zt && payload.zt.rows) || []).map(normalizeCandidate);
  rows.forEach(r => { r.__cells = cells; });
  const rank = rankLeaders(rows, { minStreak: 1, minGroup: 3 });   /* 展示口径（含首板）；H1 检验口径仍是 2+ */
  const lhbMap = {};
  ((payload.lhb && payload.lhb.rows) || []).forEach(x => {
    if (x && x.code) lhbMap[x.code] = { net: x.net, orgNet: x.orgNet, orgSeats: x.orgSeats };
  });
  const byStreak = (stats.baseRates && stats.baseRates.byStreak) || [];
  const probTable = (stats.probEval && stats.probEval.table) || [];
  function baseFor(r) {
    const exact = baseRateFor(r, cells);
    if (exact) return exact;
    /* 精确格 n<20 时退回「同板数档」（更粗、仍带 n/CI），并明确标 fallback，页面不冒充精确口径 */
    const b = byStreak.find(x => x.streak === streakBucket(r.streak));
    if (b && b.n >= MIN_CELL_N) return { n: b.n, hit: b.hit, rate: b.hit / b.n, ci: wilson(b.hit, b.n), fallback: "streak" };
    return null;
  }
  const out = [], byCode = {};
  const push = (r, role, tag) => {
    if (!r) return;
    const hit = byCode[r.code];
    if (hit) {
      if (hit.roles.indexOf(role) < 0) hit.roles.push(role);
      if (role === "concept" && tag) hit.concept = tag;
      return;
    }
    const row = leaderRow(r, role, tag || r.primaryTag || null, baseFor, lhbMap, probTable);
    row.roles = [role];
    byCode[r.code] = row; out.push(row);
  };
  push(rank.market, "market", rank.market && rank.market.primaryTag);
  rank.concepts.forEach(c => push(c.leader, "concept", c.tag));
  push(rank.buyable, "buyable", "可买");
  out.forEach(x => { if (rank.market && x.code === rank.market.code) x.isMarket = true; if (rank.buyable && x.code === rank.buyable.code) x.isBuyable = true; });

  const daily = (stats.daily || []).filter(d => d && d.zt != null);
  const zts = daily.map(d => d.zt), prs = daily.map(d => d.promRate).filter(v => v != null);
  const seals = daily.map(d => d.sealRate).filter(v => v != null), maxs = daily.map(d => d.maxStreak).filter(v => v != null);
  const prom = (payload.stats && payload.stats.prom) || {};
  const sentiment = {
    zt: { v: payload.zt.count, pct: pctRank(zts, payload.zt.count) },
    prom: { v: prom.rate, pct: pctRank(prs, prom.rate) },
    seal: { v: payload.stats && payload.stats.sealRate, pct: pctRank(seals, payload.stats && payload.stats.sealRate) },
    maxStreak: { v: payload.stats && payload.stats.maxLbc, pct: pctRank(maxs, payload.stats && payload.stats.maxLbc) }
  };

  let tomorrow = null;
  const mk = stats.market && stats.market.q;
  if (mk && mk.zt && mk.prom) {
    const state = bucketOf(payload.zt.count, mk.zt) + "/" + (prom.rate == null ? "-" : bucketOf(prom.rate, mk.prom));
    const cell = ((stats.market && stats.market.cells) || []).find(x => x.state === state);
    if (cell && cell.n >= 10) tomorrow = { state: state, n: cell.n,
      p25: cell.p25, p50: cell.p50, p75: cell.p75,
      verified: !!(stats.marketEval && stats.marketEval.status === "passed"),
      unconditional: stats.market.unconditional || null };
  }

  const concepts = rank.concepts.map(c => {
    const g = rows.filter(r => r.primaryTag === c.tag);
    const promoted = g.filter(r => r.promoted).length;
    return { tag: c.tag, n: c.n, maxStreak: c.maxStreak, leader: c.leader.name, code: c.leader.code,
      promoted: promoted, promRate: c.n ? promoted / c.n : null };
  });

  const analysis = {
    version: 1, asOf: stats.asOf || null, windowDays: (stats.window && stats.window.days) || daily.length,
    stale: !!(stats.asOf && payload.day && String(stats.asOf).slice(0, 10) < payload.day),
    display: "龙头榜=展示口径（同题材≥3只涨停、含首板、取最高板）；H1 检验口径=2板以上，未通过时不作预测",
    probTable: (stats.probEval && stats.probEval.table) || [],
    sentiment: sentiment, tomorrow: tomorrow, leaders: out, conceptLadder: concepts,
    yesterday: prom && prom.base != null ? { base: prom.base, promoted: prom.hit, broken: prom.broken,
      fresh: prom.fresh, byLbc: prom.byLbc || [], prev: (payload.stats && payload.stats.prev) || null } : null,
    eval: {
      leader: stats.leaderEval ? { status: stats.leaderEval.status, failed: stats.leaderEval.failed || [],
        holdout: stats.leaderEval.holdout || null, train: stats.leaderEval.train || null } : null,
      market: stats.marketEval ? { status: stats.marketEval.status, n: stats.marketEval.n,
        mae: stats.marketEval.mae, baselineMae: stats.marketEval.baselineMae,
        improvement: stats.marketEval.improvement } : null,
      marketLeader: stats.marketLeader ? (() => {
        const m = stats.marketLeader, h = m.eval && m.eval.holdout;
        return { status: m.eval && m.eval.status, from: m.from, to: m.to,
          holdoutDays: h && h.days, nLead: h && h.nLead,
          uplift: h && h.uplift, leaderRate: h && h.meanLeader, baseRate: h && h.meanBase,
          ci: h && h.days ? wilson(Math.round(h.meanLeader * h.days), h.days) : null,
          t: h && h.tUplift && h.tUplift.t,
          oneWordRate: m.desc && m.desc.leaderOneWordRate,
          buyUplift: m.desc && m.desc.buyUplift };
      })() : null,
      lhbEval: stats.lhbEval || null,
      probTable: (stats.probEval && stats.probEval.table) || [],
      probEval: stats.probEval ? { status: stats.probEval.status, from: stats.probEval.from, to: stats.probEval.to,
        n: stats.probEval.n && stats.probEval.n.hold, brier: stats.probEval.brier, baseBrier: stats.probEval.baseBrier,
        improvement: stats.probEval.improvement, ece: stats.probEval.ece, halves: stats.probEval.halves } : null
    },
    coverage: stats.coverage || null
  };
  return Object.assign({}, payload, { analysis: analysis, analysisError: null });
}

module.exports = { MIN_CELL_N: MIN_CELL_N, MIN_LEAD_N: MIN_LEAD_N, HOLDOUT_DAYS: HOLDOUT_DAYS, MIN_COVER: MIN_COVER,
  isSt: isSt, isBse: isBse, oneWord: oneWord, tagsOf: tagsOf, primaryOf: primaryOf,
  sealBucket: sealBucket, openBucket: openBucket, ratioBucket: ratioBucket, streakBucket: streakBucket,
  sealRatioOf: sealRatioOf, cellOf: cellOf, cellKey: cellKey, wilson: wilson, quantile: quantile, pctRank: pctRank,
  cmpLeader: cmpLeader, cmpMarket: cmpMarket, rankLeaders: rankLeaders, baseRateFor: baseRateFor, bucketOf: bucketOf,
  evalHit: evalHit, marketEval: marketEval, mean: mean, sd: sd, tIndep: tIndep, halves: halves,
  attach: attach, normalizeCandidate: normalizeCandidate, flagsOf: flagsOf };
