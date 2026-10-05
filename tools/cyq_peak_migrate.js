/* =============================================================================
 * cyq_peak_migrate.js —— P2：「筹码峰在往哪搬 + 密集得快不快」的**形态测量**（只读，零副作用）
 *
 * 为什么有它：P0 把筹码峰 `pk` 逐日留进了 `data/cyq_bars_long.js`（×100 的整数），
 *   于是"峰位迁移"第一次可算。但**峰位是绝对价格**，涨跌本身就带着它跑 ——
 *   直接拿 Δ峰位 当信号，量到的其实是收益率。所以这里把两件事分开：
 *     ① **原始迁移** raw = 峰位 20 日涨幅 − 收盘 20 日涨幅（"筹码峰相对价格往上/往下搬了多少"）
 *        —— 这是**描述量**，不是信号；
 *     ② 复权/分母效应披露：把"收盘 20 日涨幅"的分布与 raw 的分布一起印出来，
 *        让读的人自己看见 raw 里有多少是价格带出来的。
 *   另外用 `k`（90% 集中度）算**收敛速度**：20 日内集中度下降多少个百分点/日。
 *
 * 统计口径（与 `tools/chase_audit.js` / `ls_fill_audit.js` 同一套，不另立一套）：
 *   · 入场 = **信号日次日开盘**；出场 = 第 H 日收盘；超额 = 个股 − 当日**全池等权**（同一入场/出场）
 *   · 扣往返成本 0.30%；报**日级 t** 与**非重叠 t**（后者才是判据依据）
 *   · 分档按绝对阈值**预注册**（不扫网格），另给 Spearman 秩相关
 *   · ⚠ **只量不改**：本工具不写任何文件、不改任何阈值/排序。要变成动作，
 *     必须先在 `docs/` 预注册 + 留出段复核（本仓纪律）。
 *
 * 用法：
 *   node --max-old-space-size=8192 tools/cyq_peak_migrate.js [--h=5] [--json] [--days=250]
 * 退出码：0 = 正常（含"样本不足、如实说"）；1 = 输入数据缺失/形状不对。
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.dirname(__dirname);
const KNOWN = ["--h", "--json", "--days", "--from", "--help", "-h"];
const _g = require(path.join(ROOT, "src", "shared", "cli_flags.js"))
  .apply(process.argv.slice(2), KNOWN, "用法：node tools/cyq_peak_migrate.js [--h=5] [--days=250] [--from=YYYY-MM-DD] [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const args = process.argv.slice(2);
const gi = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const gs = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? String(args[i + 1]) : d; };
const JSON_OUT = args.indexOf("--json") >= 0;
const H_DEFAULT = 5;
/* `--from=YYYY-MM-DD`：**只取该日之后（不含当日）的交易日**当样本，并在这一段内重新 70/30 切分。
 * 为什么必须有它：`docs/` 的预注册走查（`gate_candidates` / `picks_chip_shape`）要求"冻结日之后的
 * **纯新样本**"，而"先看全样本再挑阈值"这件事没法靠同段内的 70/30 洗掉。 */
const FROM = gs("--from", null);
if (FROM != null && !/^\d{4}-\d{2}-\d{2}$/.test(FROM)) { console.error("[cyq-peak] --from 需要 YYYY-MM-DD"); process.exit(1); }
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const FR = require(path.join(ROOT, "src", "shared", "fresh_require.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG;
const COST = CFG.roundTripCostPct != null ? CFG.roundTripCostPct : 0.3;

function die(msg) { console.error("[cyq-peak] " + msg); process.exit(1); }
const barsPath = path.join(DATA, "daily_bars_long.js");
const cyqPath = path.join(DATA, "cyq_bars_long.js");
let BARS, CYQ;
try { BARS = FR.freshRequire(barsPath); } catch (e) { die("daily_bars_long.js 读不出来：" + e.message); }
try { CYQ = FR.freshRequire(cyqPath); } catch (e) { die("cyq_bars_long.js 读不出来（先跑 node src/fetch/cyq_fetch.js）：" + e.message); }
const D = (BARS.DATES_LONG || []);
const B = BARS.DAILY_BARS_LONG || {};
const SER = CYQ.CYQ_BARS_LONG || {}, LM = CYQ.CYQ_BARS_META_LONG || {};
if (!D.length || !Object.keys(B).length) die("DATES_LONG / DAILY_BARS_LONG 为空");
if (!Object.keys(SER).length) die("CYQ_BARS_LONG 为空");
const anyPk = Object.keys(SER).some(c => Array.isArray(SER[c].pk));
if (!anyPk) die("长历史里没有 pk（P0 的峰位序列未生成）—— 先重跑 node src/fetch/cyq_fetch.js");

/* ---------- 形态标签（P3 联合判读用） ----------
 * 来源：`cyq_data.js` 的 `shape`/`dense`（P1 起进快照包）。**只作分组维度**，不参与任何判定 ——
 * 它是一次截面标签、按日快照，而本工具是逐日面板 ⇒ 这里量的是"当前形态 × 迁移状态"的**联合读数**，
 * 不是"形态择时"。⚠ 这也是它的最大局限：形态是**今天**的形态，历史的每一天都用了同一个标签。
 * 必须如实标出来，否则会被读成"某形态当天的表现"。 */
const SHAPE_LABEL = { single: "单峰", double: "双峰", multi: "多峰" };
function loadShapeMap() {
  try {
    const snap = FR.freshRequire(path.join(DATA, "cyq_data.js"));
    const CYQ_S = snap.CYQ || {};
    const map = {}, meta = snap.CYQ_META || {};
    let n = 0;
    Object.keys(CYQ_S).forEach(c => {
      const s = CYQ_S[c];
      if (!s || !SHAPE_LABEL[s.shape]) return;
      map[c] = { key: s.shape + (s.dense ? "_dense" : "_loose"), shape: s.shape, dense: !!s.dense,
        label: SHAPE_LABEL[s.shape] + (s.dense ? "密集" : "发散") };
      n++;
    });
    return { map: map, n: n, last: meta.last || null, gen: meta.gen || null };
  } catch (e) { return { map: {}, n: 0, err: e.message }; }
}
const SHAPE = loadShapeMap();

const CODES = Object.keys(B).filter(c => SER[c]);
const N = D.length;
const LOOKBACK = 20;

const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tstat = a => { const s = sd(a); return (s && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; };
const pct = x => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(2);
/* Spearman：秩相关（形态量是"排序"用，不是线性量） */
function spearman(xs, ys) {
  const n = xs.length; if (n < 8) return null;
  const rank = a => { const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]); const r = new Array(n); idx.forEach((x, k) => { r[x[1]] = k; }); return r; };
  const rx = rank(xs), ry = rank(ys);
  const mx = mean(rx), my = mean(ry);
  let a = 0, bx = 0, by = 0;
  for (let i = 0; i < n; i++) { const dx = rx[i] - mx, dy = ry[i] - my; a += dx * dy; bx += dx * dx; by += dy * dy; }
  return (bx > 0 && by > 0) ? a / Math.sqrt(bx * by) : null;
}

/* 全池等权基准：同一天、同一入场/出场（与 chase_audit 的 poolAt 同构） */
const POOL = {};
function poolAt(i, H) {
  const key = i + ":" + H;
  if (key in POOL) return POOL[key];
  const ent = i + 1, ext = i + 1 + H;
  if (ext >= N) return (POOL[key] = null);
  const rs = [];
  for (const c of CODES) {
    const b = B[c];
    if (!b || !isFinite(b.o[ent]) || !isFinite(b.c[ext]) || b.o[ent] <= 0) continue;
    rs.push(b.c[ext] / b.o[ent] - 1);
  }
  return (POOL[key] = rs.length >= 100 ? mean(rs) : null);
}

/* 预注册的分档（写死在这里，**不做网格搜索**；改阈值 = 改判据，要单独登记） */
const BUCKETS = [
  { key: "raw_up_strong", label: "峰位大幅上移（raw ≥ +5%）", f: r => r.raw != null && r.raw >= 5 },
  { key: "raw_up", label: "峰位上移（+1% ~ +5%）", f: r => r.raw != null && r.raw >= 1 && r.raw < 5 },
  { key: "raw_flat", label: "峰位持平（−1% ~ +1%）", f: r => r.raw != null && r.raw > -1 && r.raw < 1 },
  { key: "raw_down", label: "峰位下移（−5% ~ −1%）", f: r => r.raw != null && r.raw <= -1 && r.raw > -5 },
  { key: "raw_down_strong", label: "峰位大幅下移（raw ≤ −5%）", f: r => r.raw != null && r.raw <= -5 },
  { key: "conv_fast", label: "快速收敛（k 降 ≥0.10pp/日）", f: r => r.convRate != null && r.convRate >= 0.10 },
  { key: "div_fast", label: "快速发散（k 升 ≥0.10pp/日）", f: r => r.convRate != null && r.convRate <= -0.10 }
];

/* 收集样本：每个 (股票, 日) 一条 record，字段 = 形态量 + 各期限超额 */
const byDay = {};     /* date -> rows */
let nRaw = 0, nPkNull = 0, skipped = 0;
const maxH = gi("--h", H_DEFAULT);
const HORIZONS = Array.from(new Set([1, 3, 5, 10, maxH])).filter(h => h > 0).sort((a, b) => a - b);
const DAYS = gi("--days", 0);

for (const c of CODES) {
  const b = B[c], q = SER[c];
  if (!b || !q || !Array.isArray(q.pk) || !Array.isArray(b.c)) continue;
  const from = DAYS > 0 ? Math.max(LOOKBACK, N - DAYS) : LOOKBACK;
  for (let i = from; i < N - 1; i++) {
    const pk0 = q.pk[i], pk1 = q.pk[i - LOOKBACK];
    const c0 = b.c[i], c1 = b.c[i - LOOKBACK];
    const k0 = q.k[i], k1 = q.k[i - LOOKBACK];
    if (pk0 == null || pk1 == null || !isFinite(c0) || !isFinite(c1) || c1 <= 0 || pk1 <= 0) { nPkNull++; continue; }
    const pkR = (pk0 / 100) / (pk1 / 100) - 1;         /* 峰位 20 日涨幅 */
    const pxR = c0 / c1 - 1;                            /* 收盘 20 日涨幅 */
    const raw = (pkR - pxR) * 100;                      /* 百分点：峰位"相对价格"的迁移 */
    const convRate = (k0 != null && k1 != null) ? (k1 - k0) / 10 / LOOKBACK : null;  /* pp/日，正=收敛 */
    const ent = i + 1;
    const o = b.o[ent];
    if (!isFinite(o) || o <= 0) { skipped++; continue; }
    const row = { code: c, i: i, date: D[i], raw: raw, pkR: pkR * 100, pxR: pxR * 100, convRate: convRate, exc: {} };
    let ok = true;
    for (const h of HORIZONS) {
      const ext = i + 1 + h;
      if (ext >= N || !isFinite(b.c[ext])) { row.exc[h] = null; ok = false; continue; }
      const pr = poolAt(i, h);
      if (pr == null) { row.exc[h] = null; ok = false; continue; }
      row.exc[h] = (b.c[ext] / o - 1 - pr) * 100 - COST;
    }
    if (!ok && row.exc[maxH] == null) { skipped++; continue; }
    nRaw++;
    (byDay[D[i]] = byDay[D[i]] || []).push(row);
  }
}
const DAY_KEYS = Object.keys(byDay).sort();
const ALL = DAY_KEYS.reduce((a, d) => a.concat(byDay[d]), []);

if (!ALL.length) die("样本为 0（长历史太短或 pk 全为 null）");
const H = HORIZONS.indexOf(maxH) >= 0 ? maxH : HORIZONS[HORIZONS.length - 1];

/* 训练/留出：按**日期** 70/30 切，切点不看结果（预注册判据要求的顺序） */
const cut = Math.floor(DAY_KEYS.length * 0.7);
const TRAIN_DAYS = DAY_KEYS.slice(0, cut), HOLD_DAYS = DAY_KEYS.slice(cut);

/* ★ `--from` 的**纯新样本**层：只留冻结日之后的交易日，并在这一段内重新 70/30 切。
 *   两层的读数都在同一份统计实现里算（不另写一份统计 = 不会出现第二条口径）。 */
const NEWDAYS = FROM ? DAY_KEYS.filter(d => d > FROM) : [];
const NEW_CUT = Math.floor(NEWDAYS.length * 0.7);
const NEW_TRAIN = NEWDAYS.slice(0, NEW_CUT), NEW_HOLD = NEWDAYS.slice(NEW_CUT);
const inNew = set => r => NEWDAYS.indexOf(r.date) >= 0 && set(r);
const inNewTrain = set => r => NEW_TRAIN.indexOf(r.date) >= 0 && set(r);
const inNewHold = set => r => NEW_HOLD.indexOf(r.date) >= 0 && set(r);
/* 达到判据所需窗口还差多少（"待样本"要有个数，不能只说"再等等"） */
const MIN_WINDOWS = 12, MIN_TINDEP = 2;

/* 每日**样本内**等权超额（= "有筹码长历史的这批票"相对全池的漂移）。
 * ⚠ 这是必须减掉的那一项：基准 `poolAt` 用的是**全池**（含没有筹码历史的票），
 *   而本工具的样本只能覆盖"长历史里有 pk 的票"⇒ 不减它就会量出一个**恒定的负偏移**
 *   （实测 H=5 全样本几乎每档都是 −0.35% 上下），读起来像"筹码形态全面为负"，其实那是口径。 */
const DAY_BASE = {};
function baseOf(d) {
  if (d in DAY_BASE) return DAY_BASE[d];
  const g = (byDay[d] || []).map(r => r.exc[H]).filter(v => v != null);
  return (DAY_BASE[d] = g.length ? mean(g) : null);
}

function stats(set, h) {
  const rows = ALL.filter(r => set(r) && r.exc[h] != null);
  const per = [], perDm = [];
  DAY_KEYS.forEach(d => {
    const g = byDay[d].filter(r => set(r) && r.exc[h] != null);
    if (!g.length) return;
    const m = mean(g.map(r => r.exc[h]));
    per.push(m);
    /* 去均值口径：减掉**当天全样本**的等权超额（同一天、同一期限、同一入场/出场） */
    const b = baseOf(d);
    if (b != null) perDm.push(m - b);
  });
  const step = Math.max(1, h);
  const indep = per.filter((_, i) => i % step === 0);
  const indepDm = perDm.filter((_, i) => i % step === 0);
  return { n: rows.length, days: per.length,
    mean: rows.length ? mean(rows.map(r => r.exc[h])) : null,
    dailyT: tstat(per), indepN: indep.length, indepT: tstat(indep),
    meanDm: perDm.length ? mean(perDm) : null, dailyTDm: tstat(perDm),
    indepTDm: tstat(indepDm), indepNDm: indepDm.length };
}

const out = { data: { bars: barsPath, cyq: cyqPath, days: N, codes: CODES.length, longDays: LM.days, calendarLast: LM.calendarLast },
  sample: { rows: nRaw, pkNull: nPkNull, skipped: skipped, dayKeys: DAY_KEYS.length,
    trainDays: TRAIN_DAYS.length, holdDays: HOLD_DAYS.length, costPct: COST },
  frozen: FROM ? { from: FROM, newDays: NEWDAYS.length, newTrainDays: NEW_TRAIN.length, newHoldDays: NEW_HOLD.length,
    newRows: ALL.filter(inNew(() => true)).length,
    /* 本工具**认得的**形态档（预注册登记的 `flag` 必须在这里面 —— 否则复核脚本会对不上） */
    flags: BUCKETS.map(b => b.key),
    windowShortfall: Math.max(0, MIN_WINDOWS * Math.max(1, H) - NEW_HOLD.length),
    daysShortfall: Math.max(0, MIN_WINDOWS * Math.max(1, H) - NEW_HOLD.length) } : null,
  horizons: HORIZONS, buckets: [], newBuckets: [], spearman: {}, migration: {} };

/* ① 形态量的分布（回答"raw 里有多少是价格带出来的"） */
const raws = ALL.map(r => r.raw).filter(v => v != null).sort((a, b) => a - b);
const pxs = ALL.map(r => r.pxR).filter(v => v != null).sort((a, b) => a - b);
const pks = ALL.map(r => r.pkR).filter(v => v != null).sort((a, b) => a - b);
const qq = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))] : null;
out.migration = {
  pkR: { p10: qq(pks, .1), p50: qq(pks, .5), p90: qq(pks, .9) },
  pxR: { p10: qq(pxs, .1), p50: qq(pxs, .5), p90: qq(pxs, .9) },
  raw: { p10: qq(raws, .1), p50: qq(raws, .5), p90: qq(raws, .9), sd: sd(raws) },
  corr_pkR_pxR: spearman(ALL.map(r => r.pkR), ALL.map(r => r.pxR))
};

/* ② 分档 → 各期限超额 + 训练/留出 */
for (const bk of BUCKETS) {
  const rec = { key: bk.key, label: bk.label, h: {} };
  for (const h of HORIZONS) {
    rec.h[h] = { all: stats(bk.f, h), train: stats(r => bk.f(r) && TRAIN_DAYS.indexOf(r.date) >= 0, h),
      hold: stats(r => bk.f(r) && HOLD_DAYS.indexOf(r.date) >= 0, h) };
    if (FROM) rec.h[h].newTrain = stats(inNewTrain(bk.f), h);
    if (FROM) rec.h[h].newHold = stats(inNewHold(bk.f), h);
  }
  out.buckets.push(rec);
  if (FROM) {
    const nrec = { key: bk.key, label: bk.label, h: {} };
    for (const h of HORIZONS) nrec.h[h] = { newAll: stats(inNew(bk.f), h), newTrain: stats(inNewTrain(bk.f), h), newHold: stats(inNewHold(bk.f), h) };
    out.newBuckets.push(nrec);
  }
}

/* ③ 秩相关（形态量 vs 未来超额），全样本 / 训练 / 留出 */
for (const h of HORIZONS) {
  const pick = set => { const rows = ALL.filter(r => set(r) && r.exc[h] != null); return rows.length >= 8 ? rows : null; };
  const calc = set => {
    const rows = pick(set); if (!rows) return null;
    /* Σ 类口径：同一天全样本的去均值（与分档表的口径一致，避免被覆盖面偏移染色） */
    const dm = r => { const b = baseOf(r.date); return b == null ? r.exc[h] : r.exc[h] - b; };
    return { raw: spearman(rows.map(r => r.raw), rows.map(r => r.exc[h])),
      rawDm: spearman(rows.map(r => r.raw), rows.map(dm)),
      conv: spearman(rows.map(r => r.convRate == null ? 0 : r.convRate), rows.map(r => r.exc[h])),
      convDm: spearman(rows.map(r => r.convRate == null ? 0 : r.convRate), rows.map(dm)), n: rows.length };
  };
  out.spearman[h] = { all: calc(() => true), train: calc(r => TRAIN_DAYS.indexOf(r.date) >= 0), hold: calc(r => HOLD_DAYS.indexOf(r.date) >= 0) };
}

/* ③b **形态 × 迁移**的联合判读（P3，2026-10-05 用户点名）。
 *
 * ⚠ 第一版做法（42 格 = 6 形态 × 7 迁移档，各格减全样本均值）**被判为方法错误，已废弃**，原因写在
 *   这里免得下次再犯：形态是**一次截面标签**（今天的 974 只各一个标签、跨越整个历史面板），
 *   所以"形态 A 的格"与"形态 B 的格"是**不同股票的子集**、彼此重叠；减去全样本均值等于在比较
 *   "不同股票篮子"，那 42 个 t 值**不可读**（读数只会反映哪批股票历史上更强，与迁移状态无关）。
 *
 * 正确做法（本函数）：**按形态分区，格内比较，再看跨形态是否复现**——
 *   ① 在**每个形态内部**，看各迁移档相对**该形态自己的均值**偏离多少（`dm`：同日、去全样本、
 *      再减该形态的截面均值）⇒ 形态的固定效应被减掉，剩下的才是"迁移状态"的贡献；
 *   ② 判据是**复现**：同一个迁移档要在 ≥2 个形态里同号（大样本时才谈 t）；
 *   ③ 另给一张**描述性交叉表**（形态 × 当前迁移档的只数）——那是"当前结构性事实"，无未来函数、无需检验。
 *   局限照样如实标：形态标签是**今天的**，历史每一天都用它 ⇒ 这是"这批票的表现"，不是"形态择时"。 */
const SHAPE_ORDER = ["single_dense", "single_loose", "double_dense", "double_loose", "multi_dense", "multi_loose"];
const shapeOf = c => (SHAPE.map[c] ? SHAPE.map[c].key : null);
const shapeLabelOf = sk => {
  const c = Object.keys(SHAPE.map).filter(x => SHAPE.map[x].key === sk)[0];
  return c ? SHAPE.map[c].label : sk;
};
const shapeBuckets = [];
if (SHAPE.n) {
  /* 每个形态当天的截面均值（减掉全样本去均值之后的量）—— 这就是"形态效应"的估计 */
  const SHAPE_DAY_MEAN = {};
  HORIZONS.forEach(h => {
    const perDay = {}, perShape = {};
    DAY_KEYS.forEach(d => {
      const byShape = {};
      byDay[d].forEach(r => {
        if (r.exc[h] == null) return;
        const sk = shapeOf(r.code); if (!sk) return;
        (byShape[sk] = byShape[sk] || []).push(r.exc[h] - (baseOf(d) == null ? 0 : baseOf(d)));
      });
      Object.keys(byShape).forEach(sk => { perShape[sk] = perShape[sk] || {}; perShape[sk][d] = mean(byShape[sk]); });
    });
    SHAPE_DAY_MEAN[h] = perShape;
  });
  /* 每个 (形态, 迁移档, 期限) 的格内统计 */
  const cellStats = (sk, bk, h, set) => {
    const f = r => bk.f(r) && shapeOf(r.code) === sk && set(r);
    const rows = ALL.filter(r => f(r) && r.exc[h] != null);
    const per = [], perDm = [];
    DAY_KEYS.forEach(d => {
      const g = byDay[d].filter(r => f(r) && r.exc[h] != null);
      if (!g.length) return;
      const b = baseOf(d), sm = SHAPE_DAY_MEAN[h][sk] ? SHAPE_DAY_MEAN[h][sk][d] : null;
      per.push(mean(g.map(r => r.exc[h])));
      if (b != null && sm != null) perDm.push(mean(g.map(r => r.exc[h])) - b - sm);
    });
    const step = Math.max(1, h);
    const indep = perDm.filter((_, i) => i % step === 0);
    return { n: rows.length, days: perDm.length, mean: rows.length ? mean(rows.map(r => r.exc[h])) : null,
      dailyT: tstat(per), meanDm: perDm.length ? mean(perDm) : null,
      indepTDm: tstat(indep), indepN: indep.length };
  };
  SHAPE_ORDER.forEach(sk => {
    BUCKETS.forEach(bk => {
      const rec = { shapeKey: sk, shapeLabel: shapeLabelOf(sk), bucket: bk.key, bucketLabel: bk.label, h: {} };
      HORIZONS.forEach(h => {
        rec.h[h] = { all: cellStats(sk, bk, h, () => true),
          train: cellStats(sk, bk, h, r => TRAIN_DAYS.indexOf(r.date) >= 0),
          hold: cellStats(sk, bk, h, r => HOLD_DAYS.indexOf(r.date) >= 0) };
      });
      rec.n = rec.h[H].all.n;
      shapeBuckets.push(rec);
    });
  });
  /* 跨形态复现：同一迁移档在几个形态里同号（只看样本 ≥100 的格） */
  BUCKETS.forEach(bk => {
    const cells = shapeBuckets.filter(x => x.bucket === bk.key && x.h[H].all.n >= 100);
    const pos = cells.filter(x => x.h[H].all.meanDm > 0).length;
    bk.repro = { cells: cells.length, pos: pos, consistent: cells.length >= 2 && (pos === cells.length || pos === 0) };
  });
  /* 描述性交叉表：形态 × 当前迁移档 的只数（无未来函数） */
  const xtab = {};
  SHAPE_ORDER.forEach(sk => { xtab[sk] = {}; BUCKETS.forEach(bk => { xtab[sk][bk.key] = 0; }); });
  const lastDay = DAY_KEYS[DAY_KEYS.length - 1];
  (byDay[lastDay] || []).forEach(r => {
    const sk = shapeOf(r.code); if (!sk) return;
    BUCKETS.forEach(bk => { if (bk.f(r)) xtab[sk][bk.key]++; });
  });
  out.shapeXtab = { date: lastDay, cells: xtab, buckets: BUCKETS.map(b => ({ key: b.key, label: b.label })) };
}
out.shapeBuckets = shapeBuckets;
out.shapeMeta = { n: SHAPE.n, last: SHAPE.last, gen: SHAPE.gen, err: SHAPE.err || null,
  note: "形态标签是**一次截面**（数据日 " + (SHAPE.last || "—") + "），历史每一天都用同一个标签；" +
    "格内值已**减掉该形态当天的截面均值**（去形态效应）⇒ 读的是「迁移状态」而不是「哪批股票」。" };

if (JSON_OUT) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

/* ---------- 人看面 ---------- */
const L = [];
L.push("=== P2 筹码峰迁移 / 收敛速度（只读测量，不改任何东西） ===");
L.push("数据：" + N + " 个交易日 × " + CODES.length + " 只（长历史 " + LM.days + " 天，末日 " + LM.calendarLast + "）");
L.push("样本 " + nRaw + " 条（pk 缺 " + nPkNull + " 格 / 入场不可成交等跳过 " + skipped + "）｜" +
  DAY_KEYS.length + " 个交易日（训练 " + TRAIN_DAYS.length + " / 留出 " + HOLD_DAYS.length + "）｜往返成本 " + COST + "%");
L.push("");
L.push("① 迁移量分解（20 日，单位 %；raw = 峰位涨幅 − 价格涨幅）");
L.push("   峰位涨幅 pkR  p10 " + pct(out.migration.pkR.p10) + "  中位 " + pct(out.migration.pkR.p50) + "  p90 " + pct(out.migration.pkR.p90));
L.push("   价格涨幅 pxR  p10 " + pct(out.migration.pxR.p10) + "  中位 " + pct(out.migration.pxR.p50) + "  p90 " + pct(out.migration.pxR.p90));
L.push("   ★ 原始迁移 raw  p10 " + pct(out.migration.raw.p10) + "  中位 " + pct(out.migration.raw.p50) + "  p90 " + pct(out.migration.raw.p90) +
  "（sd " + (out.migration.raw.sd == null ? "—" : out.migration.raw.sd.toFixed(2)) + "）");
L.push("   ⚠ pkR 与 pxR 的秩相关 " + (out.migration.corr_pkR_pxR == null ? "—" : out.migration.corr_pkR_pxR.toFixed(3)) +
  "（接近 1 说明峰位基本跟着价格走，raw 才是「搬没搬」的那部分）");
L.push("");
L.push("② 分档 → 次日开盘入场、H=" + H + " 日收盘出场、扣成本后的池内超额（%）");
L.push("   ⚠ **去均值列才是读数**：基准是全池，而样本只覆盖「有筹码长历史的票」 ⇒ 原始列带一个恒定偏移");
const bl = { key: "sample_base", label: "【基准】全样本（有筹码历史的票）", h: {} };
for (const h of HORIZONS) {
  bl.h[h] = { all: stats(() => true, h), train: stats(r => TRAIN_DAYS.indexOf(r.date) >= 0, h), hold: stats(r => HOLD_DAYS.indexOf(r.date) >= 0, h) };
}
out.baseline = bl;
L.push("   " + "分档".padEnd(30) + "样本".padStart(7) + "原始".padStart(8) + "去均值".padStart(9) +
  "日t".padStart(7) + "非重叠t".padStart(9) + "留出(去均值)".padStart(12) + "留出t".padStart(8));
{
  const a = bl.h[H].all;
  L.push("   " + bl.label.padEnd(28) + String(a.n).padStart(7) + pct(a.mean).padStart(8) + pct(a.meanDm).padStart(9) +
    (a.dailyTDm == null ? "—" : a.dailyTDm.toFixed(2)).padStart(7) + (a.indepTDm == null ? "—" : a.indepTDm.toFixed(2)).padStart(9) +
    pct(bl.h[H].hold.meanDm).padStart(12) + (bl.h[H].hold.indepTDm == null ? "—" : bl.h[H].hold.indepTDm.toFixed(2)).padStart(8));
}
for (const rec of out.buckets) {
  const a = rec.h[H].all, hh = rec.h[H].hold;
  L.push("   " + rec.label.padEnd(28) + String(a.n).padStart(7) + pct(a.mean).padStart(8) + pct(a.meanDm).padStart(9) +
    (a.dailyTDm == null ? "—" : a.dailyTDm.toFixed(2)).padStart(7) +
    (a.indepTDm == null ? "—" : a.indepTDm.toFixed(2)).padStart(9) +
    pct(hh.meanDm).padStart(12) + (hh.indepTDm == null ? "—" : hh.indepTDm.toFixed(2)).padStart(8));
}
L.push("");
L.push("③ 秩相关（形态量 vs 未来超额；|ρ| 大只说明「有关系」，不说明能赚钱）");
for (const h of HORIZONS) {
  const s = out.spearman[h];
  const g = (o2, k) => (o2 && o2[k] != null) ? o2[k].toFixed(3) : "—";
  L.push("   H=" + String(h).padStart(2) + "  raw 原始 " + g(s.all, "raw") + " / 去均值 " + g(s.all, "rawDm") +
    "（训练 " + g(s.train, "rawDm") + " / 留出 " + g(s.hold, "rawDm") + "）" +
    "   收敛速度 去均值 " + g(s.all, "convDm") + " / 留出 " + g(s.hold, "convDm"));
}
L.push("");
L.push("③b 形态 × 迁移 联合判读（H=" + H + "）");
if (!SHAPE.n) {
  L.push("   判不了：cyq_data.js 里没有形态字段（" + (SHAPE.err || "未生成 / 旧份") + "）—— 先重跑 node src/fetch/cyq_fetch.js");
} else {
  L.push("   形态标签 " + SHAPE.n + " 只 · 数据日 " + (SHAPE.last || "—") +
    "　⚠ 形态是**一次截面**（历史每天都用同一个标签）⇒ 读的是「这批票」而不是「形态择时」");
  L.push("   【口径】每格 = 该形态内部、该迁移档相对**该形态当天截面均值**的偏离（已去全样本与形态效应）");
  L.push("   " + "迁移档".padEnd(28) + "格数".padStart(5) + "同号".padStart(5) +
    "  各形态格内值（%，n≥100 才列）");
  BUCKETS.forEach(bk => {
    const cells = shapeBuckets.filter(x => x.bucket === bk.key && x.h[H].all.n >= 100);
    if (!cells.length) return;
    const vals = cells.map(x => x.shapeLabel.replace("密集", "密").replace("发散", "散") + " " +
      pct(x.h[H].all.meanDm) + "(t" + (x.h[H].all.indepTDm == null ? "—" : x.h[H].all.indepTDm.toFixed(1)) + ",n" + x.h[H].all.n + ")");
    const rp = bk.repro || { cells: 0, pos: 0, consistent: false };
    L.push("   " + bk.label.padEnd(26) + String(rp.cells).padStart(5) + String(rp.pos).padStart(5) +
      "  " + vals.join("　") + (rp.consistent ? "　★同号" : ""));
  });
  L.push("   ⇒ 判据是**跨形态复现**（同一迁移档在 ≥2 个形态里同号）；标 ★ 的才算「不是某批股票的特性」。");
  /* 描述性交叉表（无未来函数，纯当前结构） */
  const xt = out.shapeXtab;
  if (xt) {
    L.push("");
    L.push("   【描述性】" + xt.date + " 这天：形态 × 迁移档 的只数（纯当前结构，无未来函数）");
    L.push("   " + "形态".padEnd(10) + xt.buckets.map(b => b.label.slice(0, 6).padStart(8)).join(""));
    SHAPE_ORDER.forEach(sk => {
      const row = xt.cells[sk] || {};
      L.push("   " + shapeLabelOf(sk).padEnd(10) + xt.buckets.map(b => String(row[b.key] || 0).padStart(8)).join(""));
    });
    L.push("   读法：横着看「这个形态的票当前处在什么状态」（如『单峰密集』里有多少正在快速发散）；");
    L.push("         它**不含任何预测** —— 要谈预测必须回到上面那张跨形态复现表 + 新样本。");
  }
}
L.push("");
L.push("判据（预注册，先写后跑；不满足就**停在测量层**，不许据此改排序/门槛/信号）：");
L.push("  ① 分档在**训练段与非重叠口径**下 |t| ≥ 2 且方向一致；");
L.push("  ② 留出段同号且样本 ≥ 12 个非重叠窗口；");
L.push("  ③ 扣完 " + COST + "% 往返成本后净值仍为正。");
L.push("  ⚠ 本工具只量不改；要变成动作须另开一轮：预注册 → 留出复核 → 人工提交。");

/* ④ 纯新样本层（--from=<冻结日>）：预注册走查要求的那一段，**单独报** */
if (FROM) {
  L.push("");
  L.push("④ 冻结日之后的**纯新样本**（--from=" + FROM + "，不含当日）");
  L.push("   新样本 " + NEWDAYS.length + " 个交易日（" + (NEWDAYS[0] || "—") + " ~ " + (NEWDAYS[NEWDAYS.length - 1] || "—") + "）· " +
    out.frozen.newRows + " 条记录 · 判据要求留出段 ≥ " + (MIN_WINDOWS * Math.max(1, H)) + " 个交易日");
  if (NEWDAYS.length < MIN_WINDOWS * Math.max(1, H)) {
    L.push("   ⇒ **待样本**：还差约 " + out.frozen.windowShortfall + " 个交易日（按 H=" + H + " 的非重叠窗口要求反推）——");
    L.push("     这一段**判不了**，不许拿全样本的读数当它的结论（那是「同一段数据上再看一眼」）。");
  } else {
    L.push("   " + "分档".padEnd(30) + "新样本".padStart(7) + "去均值".padStart(9) + "日t".padStart(7) +
      "非重叠t".padStart(9) + "前 70%".padStart(9) + "后 30%".padStart(9) + "后 30% t".padStart(10));
    out.newBuckets.forEach(rec => {
      const a = rec.h[H].newAll, t = rec.h[H].newTrain, hh = rec.h[H].newHold;
      L.push("   " + rec.label.padEnd(28) + String(a.n).padStart(7) + pct(a.meanDm).padStart(9) +
        (a.dailyTDm == null ? "—" : a.dailyTDm.toFixed(2)).padStart(7) +
        (a.indepTDm == null ? "—" : a.indepTDm.toFixed(2)).padStart(9) +
        pct(t.meanDm).padStart(9) + pct(hh.meanDm).padStart(9) +
        (hh.indepTDm == null ? "—" : hh.indepTDm.toFixed(2)).padStart(10));
    });
  }
}
console.log(L.join("\n"));
