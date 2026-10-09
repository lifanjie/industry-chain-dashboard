#!/usr/bin/env node
const DATA = require("../data_root.js").DATA;
/* =============================================================================
 * board_nextday.js — 「板块资金流 × 隔夜美股/期货 → **次日板块涨跌**」的**只读测量器**
 * （★ 2026-10-09 新增；不写任何文件、不进部署包、不参与名单/分数/预警/排序）
 *
 * 为什么要有它：用户的问题是"能不能根据 A 股板块资金流入 + 美股 + 期货，算**第二天**板块涨跌的概率"。
 *   本仓的纪律是**先测量、再上线**（`docs/methodology.md` §四），而"测量"必须先把口径写死、把不足如实说出来。
 *   这个工具就是那一层：**只回答"样本够不够、够的话读数是什么"**，绝不产出可下单的概率。
 *
 * 口径（逐条写死，改口径＝改结论，必须先改这里再重跑）：
 *   ① 面板：`data/sentiment/*.json` 的 `board.industry`（`--concept` 换概念板块）。
 *   ② 交易日：走 `trading_days` 的日历；`nonTrade` 记录与不在日历里的日期**一律排除**
 *      （实测：09-19/09-25/09-26/10-01~10-06 都写过存档，板块 chg 与前一日逐字相同 —— 假期重复行会把"次日"重复计数）。
 *   ③ 配对：**严格紧邻交易日**（日历索引差 = 1）；不紧邻的配对丢弃并计数（绝不跨缺口硬拼）。
 *   ④ 板块键：优选用 `code`（★ 2026-10-09 起存档才有）；旧文件退回 `name`，但**只与同 `flowSrc` 配对**
 *      （实测 15 天里出现过 41 个行业名而当前文件只有 31 个 ⇒ 名字跨源会漂移）。
 *   ⑤ 标签：次日板块 `chg`（收盘→收盘）。**含隔夜跳空、不可成交** —— 这一条每次都打印。
 *   ⑥ 去市场：每日对 `chg` 做**横截面去均值**（池内超额口径，同 `methodology` §10.4）。
 *   ⑦ 统计：独立单位 = **日**（h=1 ⇒ 非重叠窗口就是天）。日级配对 t、两半段、Wilson 95% CI 一并给。
 *   ⑧ 上游：美股/期货从 `cross[D−1]` 取（`usClose ?? us`，逐日点名用的哪一路）+ `futures_bars.js`。
 *
 * 预注册判据（**不许事后调**；与 `CFG.PROMOTION` 同一套词汇）：
 *   非重叠窗口 ≥ 12 ∧ |日级配对 t| ≥ 2 ∧ 两半段同号 ∧ 被评组的**面板内去均值超额 > 0**。
 *   ⚠ 样本不足（独立日 < 12）时**只印计数、不印任何百分比** —— 那个阶段的百分比是噪音，不是结论。
 *   ⚠ 进生产（看板/预警）另需留出段 ≥ `max(120, 12×h)` 天，本工具只报"离它还有多远"。
 *
 * 用法：
 *   node tools/board_nextday.js                 # 人看面（只读）
 *   node tools/board_nextday.js --json          # 机器面
 *   node tools/board_nextday.js --concept       # 换成概念板块
 *   node tools/board_nextday.js --days=20       # 只看最近 20 个可用配对
 *   node tools/board_nextday.js --selftest      # 固定向量自检（零网络、含负向）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const LED = require("../src/core/sentiment_ledger.js");
const CORE = require("../src/core/cross_core.js");
const CA = require("../src/fetch/cross_archive.js");
const TD = require("../src/shared/trading_days.js");
const DK = require("../src/shared/day_key.js");
const CF = require("../src/shared/cli_flags.js");

const CFG = {
  MIN_DAYS: 12,          /* 预注册：非重叠窗口（h=1 ⇒ 日）≥ 12，= CFG.PROMOTION.minWindows */
  MIN_T: 2,              /* 预注册：日级配对 |t| ≥ 2 */
  MIN_HOLDOUT_DAYS: 120, /* 上线门槛的留出段下限（CFG.PROMOTION.minHoldoutDays），只用于如实报"还差多远" */
  KIND: "industry"
};

/* ---------- 纯统计原语 ---------- */
function round(v, d) { return (v == null || isNaN(v)) ? null : Math.round(v * Math.pow(10, d == null ? 2 : d)) / Math.pow(10, d == null ? 2 : d); }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function statOf(a) { const m = mean(a), s = sd(a); return { n: a.length, mean: m, sd: s, t: (a.length >= 2 && s) ? m / (s / Math.sqrt(a.length)) : null }; }
/** 两半段（按条数对半切；不足 2 条 ⇒ []）—— 「两半段同号」这条判据需要它 */
function halves(a) { if (a.length < 2) return []; const h = Math.floor(a.length / 2); return [mean(a.slice(0, h)), mean(a.slice(a.length - h))]; }
/** Wilson 95% 区间（%，n 小的时候比正态近似诚实得多） */
function wilson(k, n) {
  if (!n) return null;
  const z = 1.96, p = k / n, den = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / den, m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den;
  return [round((c - m) * 100, 1), round((c + m) * 100, 1)];
}

/* ---------- 存档读取（唯一实现：coverage/fileOf 走 sentiment_ledger） ---------- */
function loadSentiment(dir) {
  const cov = LED.coverage(dir);
  const recs = [], bad = [];
  cov.files.forEach(k => {
    try { recs.push(JSON.parse(fs.readFileSync(LED.fileOf(dir, k), "utf8"))); }
    catch (e) { bad.push(k); }        /* 单份损坏不影响其余，但要如实计数 */
  });
  return { cov: cov, recs: recs, bad: bad };
}

/* ---------- 面板（纯函数：注入 records + 交易日历 ⇒ 可零数据自检） ----------
 * 每条记录按 `kind` 取板块列表；严格紧邻交易日才配；剔除一律计数，不静默。 */
function buildPanel(recs, tdays, o) {
  const opts = o || {};
  const kind = opts.kind || CFG.KIND;
  const idx = {};
  tdays.forEach((d, i) => { idx[String(d).slice(0, 10)] = i; });
  const skip = { nonTrade: 0, offCalendar: 0, gapPair: 0, noBoard: 0, crossSrc: 0, noNext: 0, nameOnly: 0 };
  const ok = [];
  (recs || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach(r => {
    if (!r || !r.date) return;
    const c = DK.compactOf(r.date);
    if (r.nonTrade) { skip.nonTrade++; return; }
    const iso = c ? c.slice(0, 4) + "-" + c.slice(4, 6) + "-" + c.slice(6, 8) : null;
    if (iso == null || idx[iso] == null) { skip.offCalendar++; return; }
    ok.push({ rec: r, iso: iso, i: idx[iso] });
  });
  const rows = [], pairs = [];
  for (let n = 0; n < ok.length - 1; n++) {
    const a = ok[n], b = ok[n + 1];
    if (b.i - a.i !== 1) { skip.gapPair++; continue; }                       /* ③ 严格紧邻 */
    const A = ((a.rec.board || {})[kind] || []), B = ((b.rec.board || {})[kind] || []);
    if (!A.length || !B.length) { skip.noBoard++; continue; }
    const byCode = {}, byName = {};
    B.forEach(x => { if (x.code) byCode[x.code] = x; if (x.name) byName[x.name] = x; });
    const pairRows = [];
    A.forEach(x => {
      if (x.mainFlow == null || x.chg == null) return;
      let m = x.code ? byCode[x.code] : null, via = "code";
      if (!m && x.name && byName[x.name]) {
        m = byName[x.name]; via = "name";
        if (x.flowSrc && m.flowSrc && x.flowSrc !== m.flowSrc) { skip.crossSrc++; return; }   /* ④ 跨源不许按名字配 */
        skip.nameOnly++;
      }
      if (!m) { skip.noNext++; return; }
      if (m.chg == null || !isFinite(m.chg)) { skip.noNext++; return; }
      pairRows.push({ day: a.iso, next: b.iso, code: x.code || null, name: x.name, via: via, src: x.flowSrc || null,
        flow: x.mainFlow, pct: x.mainPct, chg: x.chg, fwd: m.chg });
    });
    if (!pairRows.length) continue;
    const mu = mean(pairRows.map(r => r.fwd));                                /* ⑥ 横截面去均值 */
    pairRows.forEach(r => { r.exc = round(r.fwd - mu, 4); });
    pairs.push({ day: a.iso, next: b.iso, n: pairRows.length, meanFwd: round(mu, 4) });
    pairRows.forEach(r => rows.push(r));
  }
  return { rows: rows, pairs: pairs, skip: skip };
}

/** 按条件分组：n / 独立天数 / 次日上涨（含 Wilson）/ 日级去均值超额与 t / 两半段 */
function groupStats(rows, f) {
  const g = (rows || []).filter(f);
  const byDay = {};
  g.forEach(r => { (byDay[r.day] = byDay[r.day] || []).push(r.exc); });
  const keys = Object.keys(byDay).sort();
  const dm = keys.map(d => mean(byDay[d]));
  const st = statOf(dm);
  const up = g.filter(r => r.fwd > 0).length;
  return { n: g.length, days: keys.length, up: up, upRate: g.length ? round(up / g.length * 100, 1) : null,
    ci: wilson(up, g.length), dayMeanExc: round(st.mean, 4), t: round(st.t, 2), halves: halves(dm).map(x => round(x, 4)),
    meanFwd: round(mean(g.map(r => r.fwd)), 4) };
}

/** 同日配对（A 组 − B 组）的日级序列 —— 独立单位就是天，与 methodology §五-2 一致 */
function pairedStats(rows, isA) {
  const byDay = {};
  rows.forEach(r => { (byDay[r.day] = byDay[r.day] || []).push(r); });
  const diffs = [];
  Object.keys(byDay).sort().forEach(d => {
    const A = byDay[d].filter(isA), B = byDay[d].filter(r => !isA(r));
    if (A.length && B.length) diffs.push(mean(A.map(r => r.exc)) - mean(B.map(r => r.exc)));
  });
  const st = statOf(diffs);
  return { days: diffs.length, mean: round(st.mean, 4), t: round(st.t, 2), halves: halves(diffs).map(x => round(x, 4)), series: diffs.map(x => round(x, 4)) };
}

/* ---------- 上游：美股（cross[D−1] 的 usClose ?? us）与期货日线 ---------- */
function crossMap(dir) {
  const cov = CA.coverage(dir);
  const map = {};
  (CA.load(dir, 0) || []).forEach(r => { const c = DK.compactOf(r && r.date); if (c) map[c] = r; });
  return { cov: cov, map: map };
}
/** 取"严格早于 D 的最近一份"（周末/假期的键自然被跳过） */
function pickCross(map, dayIso) {
  const c = DK.compactOf(dayIso);
  const keys = Object.keys(map || {}).filter(k => k < c).sort();
  if (!keys.length) return null;
  const k = keys[keys.length - 1];
  return { key: k, rec: map[k] };
}
/** 档位：复用 cross_core.regimeOf（**唯一实现**）；优先完整收盘，退回当晚预览并如实点名 */
function regimeOfCross(rec) {
  if (!rec) return { level: "unknown", score: null, source: "none", usLabel: null, note: "没有更早的 cross 存档" };
  const cl = rec.usClose && rec.usClose.quotes ? Object.keys(rec.usClose.quotes) : [];
  const quotes = cl.length ? rec.usClose.quotes : ((rec.us || {}).quotes || {});
  const reg = CORE.regimeOf(quotes, CORE.CFG);
  return { level: reg.level, score: reg.score, n: reg.n, source: cl.length ? "close" : "preview",
    usLabel: cl.length ? (rec.usCloseLabel || null) : ((rec.session || {}).usLabel || null) };
}
/** 期货日线 → 逐日涨跌（`hf_` 外盘 / `nf_` 国内分组均值）；口径 = 信号日收盘涨跌，夜盘归属不建模 */
function futuresPanel(dir) {
  let B = null;
  try { B = require(path.join(dir, "futures_bars.js")); } catch (e) { return { error: e.message, byDay: {}, codes: 0, days: 0 }; }
  const bars = B.FUTURES_BARS || {};
  const codes = Object.keys(bars), acc = {};
  codes.forEach(c => {
    const b = bars[c];
    if (!b || !Array.isArray(b.d) || !Array.isArray(b.c)) return;
    const g = /^hf_/.test(c) ? "hf" : (/^nf_/.test(c) ? "nf" : "other");
    b.d.forEach((d, i) => {
      if (i === 0 || !isFinite(b.c[i]) || !isFinite(b.c[i - 1]) || !b.c[i - 1]) return;
      (acc[d] = acc[d] || { hf: [], nf: [] })[g].push((b.c[i] / b.c[i - 1] - 1) * 100);
    });
  });
  const byDay = {};
  Object.keys(acc).forEach(d => { byDay[d] = { hf: round(mean(acc[d].hf), 2), nf: round(mean(acc[d].nf), 2), n: acc[d].hf.length + acc[d].nf.length }; });
  return { error: null, byDay: byDay, codes: codes.length, days: Object.keys(byDay).length };
}

/* ---------- 判定（预注册判据；逐条点名，不许事后调） ---------- */
function judge(rep) {
  const days = rep.panel.pairs.length;
  if (days < CFG.MIN_DAYS) return { kind: "need-sample", shortfall: CFG.MIN_DAYS - days, days: days };
  const st = rep.paired, A = rep.groups.flowPos;
  const checks = [
    { key: "非重叠窗口（日）≥ " + CFG.MIN_DAYS, ok: days >= CFG.MIN_DAYS, v: days },
    { key: "日级配对 |t| ≥ " + CFG.MIN_T, ok: st.t != null && Math.abs(st.t) >= CFG.MIN_T, v: st.t },
    { key: "两半段同号", ok: st.halves.length === 2 && st.halves[0] * st.halves[1] > 0, v: st.halves },
    { key: "被评组（flow>0）面板内去均值超额 > 0", ok: A.dayMeanExc != null && A.dayMeanExc > 0, v: A.dayMeanExc }
  ];
  return { kind: checks.every(c => c.ok) ? "pass" : "fail", checks: checks, days: days };
}

/* ---------- 主流程 ---------- */
function run(dir, opts) {
  const o = opts || {};
  const kind = o.concept ? "concept" : CFG.KIND;
  const S = loadSentiment(dir);
  const tdays = (TD.dates() || []).map(d => String(d).slice(0, 10));
  const P = buildPanel(S.recs, tdays, { kind: kind });
  let rows = P.rows, pairs = P.pairs;
  if (o.days && o.days > 0 && pairs.length > o.days) {          /* 只看最近 N 个配对（逐日累积时有用） */
    const keep = pairs.slice(-o.days).map(p => p.day);
    rows = rows.filter(r => keep.indexOf(r.day) >= 0);
    pairs = pairs.slice(-o.days);
  }
  const CM = crossMap(dir);
  const FU = futuresPanel(dir);
  /* 逐日上游（美股档位 / 期货）—— 挂在配对的"信号日"上 */
  const up = {};
  pairs.forEach(p => {
    const cx = pickCross(CM.map, p.day);
    up[p.day] = { us: regimeOfCross(cx ? cx.rec : null), crossKey: cx ? cx.key : null,
      fut: (FU.byDay && FU.byDay[p.day]) || null };
  });
  const dayKeys = pairs.map(p => p.day);
  const byRegime = {};
  ["risk-on", "neutral", "risk-off", "unknown"].forEach(lv => {
    const g = groupStats(rows, r => (up[r.day] && up[r.day].us.level) === lv);
    if (g.n) byRegime[lv] = g;
  });
  const byFut = {};
  ["up", "down", "none"].forEach(k => {
    const g = groupStats(rows, r => {
      const f = up[r.day] && up[r.day].fut;
      const d = f && f.nf != null ? (f.nf > 0 ? "up" : (f.nf < 0 ? "down" : "none")) : "none";
      return d === k;
    });
    if (g.n) byFut[k] = g;
  });
  const rep = {
    meta: { tool: "board_nextday", measureOnly: true, kind: kind, gate: { minDays: CFG.MIN_DAYS, minT: CFG.MIN_T, minHoldoutDays: CFG.MIN_HOLDOUT_DAYS },
      archive: { sentiment: S.cov, corruptFiles: S.bad, cross: CM.cov, crossCloseDays: CA.inputLedger(dir).archive.closeDays,
        futures: { codes: FU.codes, days: FU.days, error: FU.error || null } } },
    panel: { pairs: pairs, pairDays: dayKeys, rows: rows.length, boards: Object.keys(rows.reduce((m, r) => (m[r.code || r.name] = 1, m), {})).length, skip: P.skip },
    upstreamUsed: up,
    baseline: groupStats(rows, () => true),
    groups: { flowPos: groupStats(rows, r => r.flow > 0), flowNeg: groupStats(rows, r => !(r.flow > 0)),
      flowPosBig: groupStats(rows, r => r.flow > 0 && Math.abs(r.flow) >= 2), flowNegBig: groupStats(rows, r => r.flow < 0 && Math.abs(r.flow) >= 2),
      chgPos: groupStats(rows, r => r.chg > 0), chgNeg: groupStats(rows, r => !(r.chg > 0)) },
    byRegime: byRegime, byFutures: byFut,
    paired: pairedStats(rows, r => r.flow > 0)
  };
  rep.judge = judge(rep);
  return rep;
}

/* ---------- 渲染（人看面） ---------- */
function render(rep) {
  const L = [], M = rep.meta, P = rep.panel;
  L.push("\n===== 板块次日涨跌测量（只读；不改任何生产路径） =====");
  L.push("面板：" + (M.kind === "concept" ? "概念板块" : "行业板块") + " · sentiment 存档 " + M.archive.sentiment.days + " 份（交易日配对 " + P.pairs.length + " 对）· 观测 " + P.rows + " 行 / 板块 " + P.boards + " 个");
  L.push("剔除：" + "非交易日 " + P.skip.nonTrade + " 份 · 不在日历 " + P.skip.offCalendar + " 份 · 非紧邻配对 " + P.skip.gapPair + " 对 · 跨源 " + P.skip.crossSrc + " 行 · 无对应板块 " + P.skip.noNext + " 行 · 按名字兜底 " + P.skip.nameOnly + " 行 · 损坏 " + M.archive.corruptFiles.length + " 份");
  L.push("上游：cross " + M.archive.cross.days + " 份（带完整美股收盘 " + M.archive.crossCloseDays + " 份）· 期货日线 " + M.archive.futures.codes + " 品种 / " + M.archive.futures.days + " 天");
  L.push("标签口径：次日板块收盘涨跌（**含隔夜跳空、不可成交**）；去市场=全市板块横截面去均值");

  if (rep.judge.kind === "need-sample") {
    L.push("");
    L.push("【判定】待样本：还差 " + rep.judge.shortfall + " 个交易日（现有独立配对 " + rep.judge.days + " 天 < 门槛 " + M.gate.minDays + " 天）");
    L.push("  ⇒ 样本不足时**只印计数、不印概率**：这个阶段的百分比是噪音（反例见 docs/roadmap.md 本轮小节）");
    L.push("  ⇒ 攒到门槛后同一条命令会自动开始给人看面读数；进生产另需留出段 ≥ " + M.gate.minHoldoutDays + " 个交易日");
    return L.join("\n");
  }
  const pct = g => g.up + "/" + g.n + " = " + g.upRate + "%（Wilson 95% " + (g.ci ? g.ci[0] + "~" + g.ci[1] : "—") + "）";
  L.push("");
  L.push("基准率（全部行）：" + pct(rep.baseline) + " · 日均去均值超额 " + rep.baseline.dayMeanExc + "% · 日级 t " + rep.baseline.t + " · 独立日 " + rep.baseline.days);
  L.push("按当日主力净流入分组：");
  [["flow>0", rep.groups.flowPos], ["flow<=0", rep.groups.flowNeg], ["flow>+2亿", rep.groups.flowPosBig], ["flow<-2亿", rep.groups.flowNegBig]]
    .forEach(([k, g]) => { if (g) L.push("  " + k.padEnd(10) + " " + g.n + " 行 / " + g.days + " 天 · 次日上涨 " + pct(g) + " · 日均超额 " + g.dayMeanExc + "% · t " + g.t); });
  L.push("同日配对差（flow>0 − flow<=0）：" + rep.paired.days + " 天 · 均值 " + rep.paired.mean + "pp · 日级 t " + rep.paired.t + " · 两半段 [" + rep.paired.halves.join(", ") + "]");
  L.push("按隔夜美股档位（cross[D−1] 的 usClose ?? us，逐日点名来源）：");
  Object.keys(rep.byRegime).forEach(k => { const g = rep.byRegime[k]; L.push("  " + k.padEnd(9) + " " + g.n + " 行 / " + g.days + " 天 · 次日上涨 " + pct(g) + " · 日均超额 " + g.dayMeanExc + "% · t " + g.t); });
  L.push("按期货方向（信号日 nf_ 国内商品均值）：");
  Object.keys(rep.byFutures).forEach(k => { const g = rep.byFutures[k]; L.push("  " + k.padEnd(5) + " " + g.n + " 行 / " + g.days + " 天 · 次日上涨 " + pct(g) + " · 日均超额 " + g.dayMeanExc + "% · t " + g.t); });
  L.push("");
  L.push("【判定】" + (rep.judge.kind === "pass" ? "过预注册判据（仍只是**测量层**，进生产要过留出段）" : "未过预注册判据："));
  (rep.judge.checks || []).forEach(c => L.push("  " + (c.ok ? "✓" : "✗") + " " + c.key + "（实测 " + JSON.stringify(c.v) + "）"));
  const srcCount = {}; Object.keys(rep.upstreamUsed).forEach(d => { const s = rep.upstreamUsed[d].us.source; srcCount[s] = (srcCount[s] || 0) + 1; });
  L.push("上游来源逐日点名：" + JSON.stringify(srcCount) + "（preview = 当晚盘中快照，**不是**美股整场收盘）");
  return L.join("\n");
}

/* ---------- 固定向量自检（零网络、零真实数据；含负向 ⇒ 守卫不许空转） ---------- */
function selftest() {
  const cases = [], add = (label, ok) => cases.push([label, !!ok]);
  const R = (date, flows, opts) => Object.assign({
    date: date, board: { industry: flows.map(f => ({ name: f[0], code: f[1], chg: f[2], mainFlow: f[3], mainPct: 1, flowSrc: "tencent" })) }
  }, opts || {});
  const days = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"];
  /* ① 紧邻配对正常出 1 行；② 假期重复行被排除；③ 非紧邻被计掉；④ 跨源按名字不许配 */
  const recs = [
    R("20260105", [["A", "c1", 1.0, 10], ["B", "c2", -1.0, -5]]),
    R("20260106", [["A", "c1", 2.0, 20], ["B", "c2", -2.0, -6]]),
    R("20260107", [["A", "c1", 3.0, 30], ["B", "c2", -3.0, -7]], { nonTrade: true }),
    R("20260109", [["A", "c1", 4.0, 40], ["B", "c2", -4.0, -8]])            /* 与 01-06 非紧邻（差 3 天） */
  ];
  const P = buildPanel(recs, days, {});
  add("① 紧邻交易日配对出 1 对 / 2 行", P.pairs.length === 1 && P.rows.length === 2);
  add("② 假期重复行（nonTrade:true）被排除并计数", P.skip.nonTrade === 1);
  add("③ 非紧邻配对被丢弃并计数（不许跨缺口硬拼）", P.skip.gapPair >= 1);
  add("④ 去均值超额 = fwd − 当日均值（A 组 +2 / B 组 −2）",
    Math.abs(P.rows[0].exc - 2) < 1e-9 && Math.abs(P.rows[1].exc + 2) < 1e-9);
  /* 跨源按名字**不许配**：两天都没 code、名字相同、`flowSrc` 不同 ⇒ 拒配并计数 */
  const cross = [
    { date: "20260105", board: { industry: [{ name: "A", code: null, chg: 1, mainFlow: 1, mainPct: 1, flowSrc: "tencent" }] } },
    { date: "20260106", board: { industry: [{ name: "A", code: null, chg: 2, mainFlow: 2, mainPct: 1, flowSrc: "eastmoney" }] } }
  ];
  const P2 = buildPanel(cross, days, {});
  add("④b 两日 code 都缺、名字相同但 flowSrc 不同 ⇒ 跨源，拒配并计数", P2.rows.length === 0 && P2.skip.crossSrc === 1);
  const P3 = buildPanel([R("20260105", [["A", "c1", 1, 1]]), R("20260106", [["A", null, 2, 2]])], days, {});
  add("④c 缺 code ⇒ 按名字兜底并计数（不静默）", P3.rows.length === 1 && P3.skip.nameOnly === 1);
  add("⑤ Wilson 区间把 0/1 与 1/1 都夹在 [0,100] 内且方向正确",
    wilson(0, 10)[0] === 0 && wilson(10, 10)[1] === 100 && wilson(1, 3)[0] < wilson(2, 3)[0]);
  add("⑤b 两半段：4 个值 ⇒ 两个半边均值", halves([1, 2, 3, 4]).length === 2 && halves([1, 2, 3, 4])[0] === 1.5);
  /* ⑥ 待样本分支**不许出现任何百分比**（负向：这是本轮的核心纪律）；而样本够时必须出现读数 */
  const fake = { meta: { kind: "industry", gate: { minDays: 12, minT: 2, minHoldoutDays: 120 },
      archive: { sentiment: { days: 15 }, cross: { days: 18 }, crossCloseDays: 0, corruptFiles: [], futures: { codes: 45, days: 250, error: null } } },
    panel: { pairs: [], rows: 0, boards: 0, skip: { nonTrade: 8, offCalendar: 0, gapPair: 11, crossSrc: 0, noNext: 0, nameOnly: 0 } },
    judge: { kind: "need-sample", shortfall: 10, days: 2 }, upstreamUsed: {} };
  const t1 = render(fake);
  add("⑥ 待样本：人看面**一个百分号都不许出现**", t1.indexOf("%") < 0);
  const big = { meta: fake.meta, panel: { pairs: new Array(12).fill(0).map((_, i) => ({ day: "d" + i })), rows: 24, boards: 2, skip: fake.panel.skip },
    baseline: groupStats([], () => true), groups: {}, byRegime: {}, byFutures: {}, paired: { days: 12, mean: 1, t: 3, halves: [1, 1], series: [] },
    judge: { kind: "pass", checks: [{ key: "x", ok: true, v: 1 }] }, upstreamUsed: {} };
  add("⑥b 样本够时读数照给（证明上面那条不是恒真）", render(big).indexOf("%") >= 0);
  const bad = cases.filter(c => !c[1]);
  return { ok: !bad.length, n: cases.length, fails: bad.map(c => c[0]) };
}

module.exports = { buildPanel, groupStats, pairedStats, wilson, halves, judge, render, run, selftest, CFG };

/* ---------- CLI（入参闸门走唯一实现；`--days=` 空值一律拒绝） ---------- */
if (require.main === module) {
  const USAGE = "用法：node tools/board_nextday.js [--json] [--concept] [--days=N] [--selftest]";
  const KNOWN = ["--json", "--concept", "--days", "--selftest", "--help", "-h"];
  const g = CF.apply(process.argv.slice(2), KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const empty = CF.emptyValued(process.argv.slice(2), ["--days"]);
  if (empty.length) { console.error(USAGE + "\n  ⚠ `--days=` 是空值（静默回落成默认值 = 跑一件别的事），请写 `--days=N`"); process.exit(2); }
  if (CF.has(process.argv.slice(2), "--selftest")) {
    const r = selftest();
    r.fails.forEach(f => console.log("  ✗ " + f));
    console.log((r.ok ? "✓ " : "✗ ") + "board_nextday 固定向量 " + (r.n - r.fails.length) + "/" + r.n + " 项");
    process.exit(r.ok ? 0 : 1);
  }
  const rawDays = CF.value(process.argv.slice(2), "--days", null);
  const days = rawDays == null ? null : Number(rawDays);
  if (days != null && !(days > 0)) { console.error(USAGE + "\n  ⚠ `--days` 必须是正数"); process.exit(2); }
  const rep = run(DATA, { concept: CF.has(process.argv.slice(2), "--concept"), days: days });
  console.log(CF.has(process.argv.slice(2), "--json") ? JSON.stringify(rep, null, 1) : render(rep));
}
