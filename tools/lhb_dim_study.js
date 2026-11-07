#!/usr/bin/env node
/* =============================================================================
 * lhb_dim_study.js — P1.1 多维回退链验证 + P1.2 封板质量入模 Brier 评估（2026-11-08 新增）
 *
 * 预注册：docs/lhb_dim_prereg.md（先写后跑；判据不回改）。
 * 输入：data/lhb/hist/*.json（同花顺 246 天涨停池）+ data/lhb/YYYYMMDD.json（mainFlow）+ seal_cache（sealQuality）
 * 输出：data/lhb/dim_eval.json（每层 Brier / 链消融 Brier / 两半 / verdict）
 *
 * ⚠ 只读历史、不联网；key 生成全部走 src/server/lhb_analysis.js 的导出函数（与生产同源，不另写一份）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const A = require("../src/server/lhb_analysis.js");
const SM = require("../src/fetch/seal_minute.js");
const CF = require("../src/shared/cli_flags.js");

const HIST_DIR = path.join(DATA, "lhb", "hist");
const SEAL_DIR = path.join(DATA, "lhb", "seal_cache");
const LHB_DIR = path.join(DATA, "lhb");
const OUT = path.join(DATA, "lhb", "dim_eval.json");
const SCHEMA = 1;
const HOLDOUT = 120;

const readJson = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } };
const writeJson = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); const t = p + "." + process.pid + ".tmp"; fs.writeFileSync(t, JSON.stringify(o), "utf8"); fs.renameSync(t, p); };
const mean = a => (a && a.length) ? a.reduce((s, x) => s + x, 0) / a.length : null;

/* ---------------- 维度层定义（冻结，见 docs/lhb_dim_prereg.md） ---------------- */
/* 每层：id / key(row) / 命中阈值。key 全部由 A.* 生成（L5 = 7维 key 去掉 vol+flow 两段）。 */
function layerDefs() {
  return [
    { id: "L8", min: 10, key: e => A.extCellKey8(e) },
    { id: "L7", min: 10, key: e => A.extCellKey7(e) },
    { id: "L5", min: 10, key: e => A.extCellKey7(e).split("|").slice(0, 5).join("|") },
    { id: "L4", min: 20, key: e => A.cellKey(e) },
    { id: "L2", min: 20, key: e => A.streakBucket(e.streak) + "|" + (A.oneWord(e) ? "Y" : "N") },
    { id: "L1", min: 20, key: e => A.streakBucket(e.streak) }
  ];
}

/* ---------------- 事件收集（读档 + join mainFlow / sealQuality） ---------------- */
function collectEvents() {
  let files = [];
  try { files = fs.readdirSync(HIST_DIR).filter(f => /^\d{8}\.json$/.test(f)).sort(); } catch (e) { return []; }
  const days = files.map(f => readJson(path.join(HIST_DIR, f), null)).filter(j => j && j.day && Array.isArray(j.rows));
  /* mainFlow join（同 statsOf 的 flowByDayCode 口径：data/lhb/YYYYMMDD.json 的 zt+zb 行） */
  const flow = {};
  days.forEach(d => {
    const l = readJson(path.join(LHB_DIR, d.day.replace(/-/g, "") + ".json"), null);
    const rows = [...(l && l.zt && l.zt.rows || []), ...(l && l.zb && l.zb.rows || [])];
    rows.forEach(r => { if (r.code && r.mainFlow != null) flow[d.day + "|" + r.code] = r.mainFlow; });
  });
  /* sealQuality join（seal_cache/YYYYMMDD_limit.json → seal_minute.sealQuality） */
  const sq = {};
  days.forEach(d => {
    const s = readJson(path.join(SEAL_DIR, d.day.replace(/-/g, "") + "_limit.json"), null);
    if (!s || !Array.isArray(s.rows)) return;
    s.rows.forEach(r => {
      const bare = (r.symbol || "").replace(/[^0-9]/g, "");
      if (bare.length !== 6) return;
      const q = SM.sealQuality(r);
      if (q) sq[d.day + "|" + bare] = q.score;
    });
  });
  const events = [];
  for (let i = 0; i < days.length - 1; i++) {
    const d = days[i], nxt = days[i + 1];
    const nset = new Set((nxt.rows || []).map(r => r.code));
    (d.rows || []).filter(r => !r.isSt && !r.isBse && (r.streak || 0) >= 1).forEach(r => {
      const e = Object.assign({}, r, { day: d.day, hit: nset.has(r.code) ? 1 : 0 });
      if (e.mainFlow == null && flow[d.day + "|" + r.code] != null) e.mainFlow = flow[d.day + "|" + r.code];
      const q = sq[d.day + "|" + r.code];
      e.sealQualityScore = q != null ? q : null;
      events.push(e);
    });
  }
  return events;
}

/* ---------------- 纯评估：每层 Brier + 链消融 + P1.1/P1.2 verdict ---------------- */
function evalDim(events, opts) {
  const holdout = (opts && opts.holdout) || HOLDOUT;
  const evs = events.slice().sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const days = Array.from(new Set(evs.map(e => e.day)));
  const cut = Math.max(0, days.length - holdout);
  const trainSet = new Set(days.slice(0, cut));
  const train = [], hold = [];
  evs.forEach(e => (trainSet.has(e.day) ? train : hold).push(e));

  const lap = o => (o.hit + 1) / (o.n + 2);
  const DEF = layerDefs();
  const byId = id => DEF.find(d => d.id === id);
  const cellsOf = {};
  DEF.forEach(def => { cellsOf[def.id] = {}; });
  let allN = 0, allHit = 0;
  train.forEach(e => { allN++; allHit += e.hit; });
  const global = lap({ n: allN, hit: allHit });
  DEF.forEach(def => {
    const cells = cellsOf[def.id];
    train.forEach(e => { const k = def.key(e); const c = cells[k] = cells[k] || { n: 0, hit: 0 }; c.n++; c.hit += e.hit; });
  });

  const predSingle = def => e => { const c = cellsOf[def.id][def.key(e)]; return (c && c.n >= def.min) ? lap(c) : global; };
  const chain = order => e => { for (const def of order) { const c = cellsOf[def.id][def.key(e)]; if (c && c.n >= def.min) return lap(c); } return global; };
  const brier = (pred, arr) => mean(arr.map(e => (pred(e) - e.hit) ** 2));

  /* 每层：覆盖集 Brier（格内 n≥阈值，无回退） + 全 hold Brier（带层内回退到 global） */
  const layers = DEF.map(def => {
    const covered = hold.filter(e => { const c = cellsOf[def.id][def.key(e)]; return c && c.n >= def.min; });
    const bCov = covered.length ? mean(covered.map(e => { const c = cellsOf[def.id][def.key(e)]; return (lap(c) - e.hit) ** 2; })) : null;
    const bAll = brier(predSingle(def), hold);
    return { layer: def.id, min: def.min, nCovered: covered.length, brierCovered: bCov, brierAll: bAll };
  });

  /* 链消融：完整链 7→5→4→2→1 → 去7维 → 去7+5维 → 含8维 */
  const fullBrier = brier(chain([byId("L7"), byId("L5"), byId("L4"), byId("L2"), byId("L1")]), hold);
  const no7Brier = brier(chain([byId("L5"), byId("L4"), byId("L2"), byId("L1")]), hold);
  const no7no5Brier = brier(chain([byId("L4"), byId("L2"), byId("L1")]), hold);
  const l8Brier = brier(chain([byId("L8"), byId("L7"), byId("L5"), byId("L4"), byId("L2"), byId("L1")]), hold);

  /* P1.1 逐层覆盖对比：7维覆盖集上，7维格 Brier vs 4维预测 Brier */
  const l7cov = hold.filter(e => { const c = cellsOf["L7"][byId("L7").key(e)]; return c && c.n >= byId("L7").min; });
  const b7on = l7cov.length ? mean(l7cov.map(e => (lap(cellsOf["L7"][byId("L7").key(e)]) - e.hit) ** 2)) : null;
  const b4on = l7cov.length ? mean(l7cov.map(e => { const c = cellsOf["L4"][byId("L4").key(e)]; const p = (c && c.n >= byId("L4").min) ? lap(c) : global; return (p - e.hit) ** 2; })) : null;
  const l7LeL4 = b7on != null && b4on != null && b7on <= b4on + 1e-9;
  const chainOk = fullBrier != null && no7Brier != null && no7no5Brier != null &&
    fullBrier <= no7Brier + 1e-9 && fullBrier <= no7no5Brier + 1e-9;
  const p11 = {
    chain: { full: fullBrier, no7: no7Brier, no7no5: no7no5Brier },
    perLayer: { l7CoveredN: l7cov.length, l7Brier: b7on, l4BrierOnL7Covered: b4on, l7LeL4: l7LeL4 },
    criteria: { chainOk: chainOk, l7LeL4: l7LeL4, l7CoveredEnough: l7cov.length >= 200 },
    status: hold.length < 100 ? "insufficient" : (chainOk && l7LeL4 !== false ? "passed" : "failed")
  };

  /* P1.2 封板质量：含 quality 链 vs 不含 quality 完整链，改善 ≥1% + 两半同正 */
  const imp = fullBrier ? (fullBrier - l8Brier) / fullBrier : null;
  const hm = Math.floor(hold.length / 2);
  const halfImp = arr => { if (!arr.length) return null; const bf = brier(chain([byId("L7"), byId("L5"), byId("L4"), byId("L2"), byId("L1")]), arr); const bl = brier(chain([byId("L8"), byId("L7"), byId("L5"), byId("L4"), byId("L2"), byId("L1")]), arr); return bf ? (bf - bl) / bf : null; };
  const h1 = halfImp(hold.slice(0, hm)), h2 = halfImp(hold.slice(hm));
  const p12 = {
    l8Brier: l8Brier, fullBrier: fullBrier, improvement: imp, halves: [h1, h2],
    criteria: { ge1pct: imp != null && imp >= 0.01, bothPositive: h1 != null && h1 > 0 && h2 != null && h2 > 0 },
    status: hold.length < 100 ? "insufficient" : ((imp != null && imp >= 0.01 && h1 != null && h1 > 0 && h2 != null && h2 > 0) ? "passed" : "failed")
  };

  return {
    schema: SCHEMA, asOf: new Date().toISOString(),
    window: { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, holdout: holdout },
    n: { train: train.length, hold: hold.length },
    global: global, layers: layers, chains: { full: fullBrier, no7: no7Brier, no7no5: no7no5Brier, l8: l8Brier },
    p11: p11, p12: p12
  };
}

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--eval", "--apply", "--json", "--holdout", "--help", "-h"];
  const USAGE = "用法：node tools/lhb_dim_study.js --eval [--apply] [--json] [--holdout=120]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const holdout = parseInt(CF.value(argv, "--holdout", String(HOLDOUT)), 10) || HOLDOUT;
  const events = collectEvents();
  if (!events.length) { console.error("✗ 读不到 hist 事件"); process.exit(2); }
  const r = evalDim(events, { holdout: holdout });
  if (CF.has(argv, "--apply")) writeJson(OUT, r);
  if (CF.has(argv, "--json")) console.log(JSON.stringify(r, null, 1));
  else {
    console.log("=== 多维回退链验证（" + r.window.from + " ~ " + r.window.to + " · " + r.window.days + " 天）===");
    console.log("train " + r.n.train + " / hold " + r.n.hold + " · 全局基线 p=" + (r.global * 100).toFixed(1) + "%");
    console.log("每层 Brier（覆盖集 / 全 hold）：");
    r.layers.forEach(x => console.log("  " + x.layer + " (n≥" + x.min + ") 覆盖 " + x.nCovered + " · Brier " + (x.brierCovered == null ? "—" : x.brierCovered.toFixed(4)) + " / " + (x.brierAll == null ? "—" : x.brierAll.toFixed(4))));
    console.log("链消融 Brier：full(7→…) " + r.chains.full.toFixed(4) + " · no7 " + r.chains.no7.toFixed(4) + " · no7no5 " + r.chains.no7no5.toFixed(4) + " · l8 " + r.chains.l8.toFixed(4));
    console.log("P1.1 回退验证：" + r.p11.status + "（链 " + (r.p11.criteria.chainOk ? "成立" : "不成立") + " · 7维≤4维 " + (r.p11.perLayer.l7CoveredN >= 200 ? (r.p11.criteria.l7LeL4 ? "成立" : "不成立") : "样本不足(" + r.p11.perLayer.l7CoveredN + ")") + "）");
    console.log("P1.2 封板质量：" + r.p12.status + "（改善 " + (r.p12.improvement == null ? "—" : (r.p12.improvement * 100).toFixed(2) + "%") + " · 两半 " + r.p12.halves.map(x => x == null ? "—" : (x * 100).toFixed(2) + "%").join("/") + "）");
  }
}

module.exports = { evalDim: evalDim, collectEvents: collectEvents, layerDefs: layerDefs, HOLDOUT: HOLDOUT };
