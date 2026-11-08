#!/usr/bin/env node
/* =============================================================================
 * lhb_audit.js — 涨停板页的「口径 / 校准 / 接线」体检（2026-11-08 新增，只读）
 *
 * 一次回答四个问题（每个都能被机器判、不靠人看）：
 *   ① **训练 vs 推理口径**：把历史行伪装成线上行（lbc / qFirstSeal / qSealAmount…），
 *      用 `EV.eventOf` 与 `P.liveEventOf` 各算一遍特征，逐字段比 —— 任何不一致都是"同一只票、两套输入"。
 *   ② **徽章 vs 概率**：每个徽章组的「模型均值 p」与「实际次日晋级率」差多少（|bias|）。
 *   ③ **分组校准**：一字/非一字 × 封单档 的预测 vs 实际。
 *   ④ **接线守卫**（静态）：enrich 必须在 attach 之前；展示层不许再回退到 2023–24 冻表；两列可排序。
 *
 * 用法：node tools/lhb_audit.js [--json] [--days=246]
 * 退出码：0 全绿 · 1 有违例（每条都打印实测值）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "..");
const H = require(path.join(DIR, "src/server/lhb_history.js"));
const EV = require(path.join(DIR, "src/server/lhb_events.js"));
const P = require(path.join(DIR, "src/server/lhb_prob_model.js"));
const A = require(path.join(DIR, "src/server/lhb_analysis.js"));
const CF = require("../src/shared/cli_flags.js");

const USAGE = "用法：node tools/lhb_audit.js [--json] [--days=246] [--strict]";
const pct = v => v == null ? "—" : (v * 100).toFixed(2) + "%";
const pp = v => v == null ? "—" : (v >= 0 ? "+" : "") + (v * 100).toFixed(2) + "pp";

/** 历史行 → 线上行（字段名按 /api/lhb 的形状；值不变） */
function asLiveRow(r, ft) {
  return {
    code: r.code, name: r.name, lbc: r.streak,
    qFirstSeal: r.firstSeal, qSealAmount: r.orderAmount, qFloatCap: r.floatCap,
    qTurnover: r.turnover, qOpenNum: r.openNum,
    ftBreakCount: ft ? ft.breakCount : null,
    limitUpType: r.type, reason: r.reason
  };
}

function auditTwin(days, bad) {
  const keys = ["streak", "oneWord", "firstSeal", "openNum", "ratio", "floatCap", "turnover", "type"];
  const diff = {}; let n = 0;
  days.forEach(d => {
    let ft = null;
    try { ft = EV.sealCacheOf(d.day); } catch (e) { ft = null; }
    const breadth = EV.breadthOf(d.rows);
    (d.rows || []).slice(0, 40).forEach(r => {
      if (r.isSt || r.isBse) return;
      const a = EV.eventOf(r, d.day, ft ? ft[r.code] : null, breadth);
      const b = P.liveEventOf(asLiveRow(r, ft ? ft[r.code] : null), breadth);
      if (!b) return;
      n++;
      keys.forEach(k => {
        const x = a[k], y = b[k];
        const same = (x == null && y == null) || (typeof x === "number" && typeof y === "number" && Math.abs(x - y) < 1e-9) || x === y;
        if (!same) { if (!diff[k]) diff[k] = { n: 0, ex: [] }; diff[k].n++; if (diff[k].ex.length < 3) diff[k].ex.push(r.code + " hist=" + x + " live=" + y); }
      });
    });
  });
  const badKeys = Object.keys(diff);
  if (badKeys.length) bad.push("[口径] 训练/推理特征不一致：" + badKeys.map(k => k + "×" + diff[k].n + "（" + diff[k].ex[0] + "）").join(" · "));
  return { rows: n, diff: diff };
}

function auditBadges(days, model, bad) {
  const out = {};
  for (let i = 0; i < days.length - 1; i++) {
    const d = days[i], nxt = new Set((days[i + 1].rows || []).map(r => r.code));
    let ft = null;
    try { ft = EV.sealCacheOf(d.day); } catch (e) { ft = null; }
    const breadth = EV.breadthOf(d.rows);
    (d.rows || []).forEach(r => {
      if (r.isSt || r.isBse) return;
      const fl = A.flagsOf(r).map(f => f.replace(/\(.*\)/, ""));
      if (!fl.length) return;
      const e = EV.eventOf(r, d.day, ft ? ft[r.code] : null, breadth);
      const pr = P.predictOne(model, e);
      if (!pr || pr.p == null) return;
      const yy = nxt.has(r.code) ? 1 : 0;
      fl.forEach(k => { const o = out[k] = out[k] || { n: 0, p: 0, hit: 0 }; o.n++; o.p += pr.p; o.hit += yy; });
    });
  }
  Object.keys(out).forEach(k => {
    const o = out[k];
    o.meanP = o.p / o.n; o.rate = o.hit / o.n; o.bias = o.meanP - o.rate;
    o.limit = k === "一字" ? 0.03 : 0.05;
    if (Math.abs(o.bias) > o.limit) bad.push("[徽章] " + k + " 组偏差 " + pp(o.bias) + "（预测 " + pct(o.meanP) + " / 实际 " + pct(o.rate) + "，n=" + o.n + "，容差 " + (o.limit * 100).toFixed(0) + "pp）");
  });
  return out;
}

function auditCalib(days, warn) {
  /* ★ 必须**样本外**：只用 cut 之前的样本拟合，再在 hold 上评 —— 用全量模型评 hold 会低估偏差
   *   （实测同一子组：全量模型 +14.5pp vs 样本外 +18.1pp）。 */
  const ev = EV.buildEvents(days);
  const dayList = Array.from(new Set(ev.map(e => e.day))).sort();
  const cut = dayList[dayList.length - 60];
  const tr = ev.filter(e => e.day < cut), ho = ev.filter(e => e.day >= cut);
  const lam = P.pickLambda(tr, P.FEATS);
  const model = P.fitLogit(tr, { l2: lam, feats: P.FEATS });
  const cells = {};
  if (!model) return cells;
  ho.forEach(e => {
    const pr = P.predictOne(model, e);
    if (!pr || pr.p == null) return;
    const ow = e.oneWord ? "一字" : "非一字";
    const rb = e.ratio == null ? "?" : (e.ratio < 0.01 ? "<1%" : (e.ratio < 0.03 ? "1-3%" : (e.ratio < 0.06 ? "3-6%" : "6%+")));
    const k = ow + "|" + rb;
    const o = cells[k] = cells[k] || { n: 0, p: 0, hit: 0 };
    o.n++; o.p += pr.p; o.hit += e.hit;
  });
  Object.keys(cells).forEach(k => {
    const o = cells[k]; o.meanP = o.p / o.n; o.rate = o.hit / o.n; o.bias = o.meanP - o.rate;
    if (o.n >= 30 && Math.abs(o.bias) > 0.08) warn.push("[校准] " + k + " 样本外偏差 " + pp(o.bias) + "（预测 " + pct(o.meanP) + " / 实际 " + pct(o.rate) + "，n=" + o.n + "）");
  });
  return cells;
}

function auditWiring(bad) {
  const api = fs.readFileSync(path.join(DIR, "src/server/lhb_api.js"), "utf8");
  const app = fs.readFileSync(path.join(DIR, "public/js/lhb_app.js"), "utf8");
  const iEnrich = api.indexOf("lhb_enrich.js");
  const iAttach = api.indexOf("Analysis.attach");
  if (iEnrich < 0) bad.push("[接线] lhb_api 没有调用 lhb_enrich（封板质量不会注入）");
  else if (!(iEnrich < iAttach)) bad.push("[接线] enrich 在 attach 之后 ⇒ 龙头行拿不到 ftSealQuality（顺序反了）");
  if (app.indexOf("probForRow") >= 0) bad.push("[接线] lhb_app 仍引用 probForRow（冻表回退没删干净）");
  if ((app.match(/sealQ.*ftSealQuality/g) || []).length < 1) bad.push("[接线] sortVal 没有映射 sealQ");
  if ((app.match(/"prob".*\.p/g) || []).length < 1) bad.push("[接线] sortVal 没有映射 prob");
  return { enrichBeforeAttach: iEnrich >= 0 && iEnrich < iAttach, noFrozenFallback: app.indexOf("probForRow") < 0 };
}

function main() {
  const argv = process.argv.slice(2);
  const g = CF.apply(argv, ["--json", "--days", "--strict", "--help", "-h"], USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--help") || CF.has(argv, "-h")) { console.log(USAGE); process.exit(0); }
  const nDays = parseInt(CF.value(argv, "--days", "246"), 10) || 246;
  const days = H.list().slice(-nDays);
  if (days.length < 100) { console.error("✗ 历史不足 100 天"); process.exit(2); }
  const pv = P.buildProbV2(days);
  if (!pv || !pv.model) { console.error("✗ 生产模型不可用（stats.probV2）"); process.exit(2); }
  const bad = [];
  const twin = auditTwin(days, bad);
  const badges = auditBadges(days, pv.model, bad);
  const warn = [];
  const calib = auditCalib(days, warn);
  const wiring = auditWiring(bad);
  const all = bad.concat(warn);
  const out = { ok: bad.length === 0, days: days.length, model: { kind: pv.kind, to: pv.to, feats: pv.feats },
    twin: twin, badges: badges, calib: calib, wiring: wiring, violations: bad, warnings: warn };
  if (CF.has(argv, "--json")) { console.log(JSON.stringify(out, null, 1)); process.exit(bad.length ? 1 : 0); }
  console.log("=== 涨停板体检（" + days.length + " 天 · 模型 " + pv.kind + " " + pv.feats.length + " 列 · 训练至 " + pv.to + "）===");
  console.log("① 训练/推理口径：" + (Object.keys(twin.diff).length ? "✗ " + Object.keys(twin.diff).length + " 个字段不一致" : "✓ " + twin.rows + " 行逐字段一致"));
  console.log("② 徽章 vs 概率：");
  Object.keys(badges).sort((a, b) => badges[b].n - badges[a].n).forEach(k => {
    const o = badges[k];
    console.log("   " + k.padEnd(10) + " n=" + String(o.n).padStart(5) + " 预测 " + pct(o.meanP) + " / 实际 " + pct(o.rate) + " 差 " + pp(o.bias) + (isFinite(o.bias) && Math.abs(o.bias) > o.limit ? " ✗" : " ✓"));
  });
  console.log("③ 分组校准（近 60 天）：");
  Object.keys(calib).sort().forEach(k => {
    const o = calib[k]; if (o.n < 30) return;
    console.log("   " + k.padEnd(12) + " n=" + String(o.n).padStart(4) + " 预测 " + pct(o.meanP) + " / 实际 " + pct(o.rate) + " 差 " + pp(o.bias) + (isFinite(o.bias) && Math.abs(o.bias) > 0.08 ? " ✗" : " ✓"));
  });
  console.log("④ 接线：" + (bad.filter(x => x.indexOf("[接线]") === 0).length ? "✗" : "✓") + " enrich 先于 attach=" + wiring.enrichBeforeAttach + " · 无冻表回退=" + wiring.noFrozenFallback);
  if (bad.length) { console.log("\n✗ 违例 " + bad.length + " 条（口径/接线，必须修）："); bad.forEach(x => console.log("  - " + x)); }
  if (warn.length) { console.log("\n⚠ 校准披露 " + warn.length + " 条（模型已知偏差，不拦门；--strict 才当违例）："); warn.forEach(x => console.log("  - " + x)); }
  if (!bad.length && !warn.length) console.log("\n✓ 全部通过");
  else if (!bad.length) console.log("\n✓ 口径/接线通过（校准偏差见上，已在 roadmap 记账）");
  process.exit((bad.length || (CF.has(argv, "--strict") && warn.length)) ? 1 : 0);
}

if (require.main === module) main();
module.exports = { asLiveRow: asLiveRow, auditTwin: auditTwin, auditBadges: auditBadges, auditCalib: auditCalib, auditWiring: auditWiring };
