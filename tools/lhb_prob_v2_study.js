#!/usr/bin/env node
/* =============================================================================
 * lhb_prob_v2_study.js — 「次日概率 v2」的研究入口（2026-11-08 新增）
 *
 * 预注册：docs/lhb_prob_v2_prereg.md（判据在跑之前写死；本工具**只按那张表判**）。
 * 输入：data/lhb/hist/*.json（246 天）+ data/lhb/seal_cache/*_limit.json（修 openNum 的 null）
 * 输出：data/lhb/prob_v2_eval.json（不加 --apply 不写盘）
 *
 * 用法：
 *   node tools/lhb_prob_v2_study.js --eval             # 打印对比表（只读）
 *   node tools/lhb_prob_v2_study.js --eval --json      # 机器面
 *   node tools/lhb_prob_v2_study.js --eval --apply     # 落 data/lhb/prob_v2_eval.json
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const H = require("../src/server/lhb_history.js");
const P = require("../src/server/lhb_prob_model.js");
const EV = require("../src/server/lhb_events.js");
const A = require("../src/server/lhb_analysis.js");
const CF = require("../src/shared/cli_flags.js");

const OUT = path.join(DATA, "lhb", "prob_v2_eval.json");
const USAGE = "用法：node tools/lhb_prob_v2_study.js --eval [--json] [--apply]";

const pct = v => v == null ? "—" : (v * 100).toFixed(2) + "%";
const f4 = v => v == null ? "—" : (+v).toFixed(4);

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return null; } }

/** B0：现行冻表（prob_eval.json），与页面同一条查表逻辑（n<20 → 全局常数） */
function evalB0(events) {
  const pe = readJson(path.join(DATA, "lhb", "prob_eval.json"));
  if (!pe || !Array.isArray(pe.table)) return null;
  const glob = pe.global != null ? pe.global : 0.2;
  const preds = events.map(e => {
    const k = (e.streak >= 5 ? ">=5" : String(e.streak)) + "|" + (e.oneWord ? "Y" : "N");
    const c = pe.table.filter(x => x.key === k)[0];
    return c && c.n >= 20 ? c.p : glob;
  });
  const hit = events.reduce((s, e) => s + (e.hit ? 1 : 0), 0);
  const base = (hit + 1) / (events.length + 2);
  const b = preds.reduce((s, p, i) => s + (p - events[i].hit) ** 2, 0) / events.length;
  const bin = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  preds.forEach((p, i) => { const k = Math.min(9, Math.max(0, Math.floor(p * 10))); bin[k].n++; bin[k].p += p; bin[k].y += events[i].hit; });
  const ece = bin.reduce((s, x) => s + (x.n ? Math.abs(x.p / x.n - x.y / x.n) * x.n / preds.length : 0), 0);
  return { n: events.length, brier: b, baseBrier: events.reduce((s, e) => s + (base - e.hit) ** 2, 0) / events.length,
    ece: ece, from: pe.from, to: pe.to };
}

function decide(res) {
  const c = res.cands, v = [];
  v.push({ id: "B1", pass: true, why: "强制：换成当前 246 天窗口（预注册 §四-1）" });
  const b1 = c.B1 && c.B1.brier;
  const b2 = c.B2b && c.B2b.brier;
  const ok2 = b2 != null && b1 != null && b2 <= 0.98 * b1 && c.B2b.ece <= 0.03 && c.B2b.halves[0] > 0 && c.B2b.halves[1] > 0;
  v.push({ id: "B2b", pass: !!ok2, why: "brier " + f4(b2) + " vs B1 " + f4(b1) + "（需 ≤0.98×）+ ECE " + pct(c.B2b && c.B2b.ece) + "（需 ≤3pp）+ 两半同为正" });
  const b3 = c.B3 && c.B3.brier;
  const spread = c.B3 && c.B3.spread ? c.B3.spread.p90 - c.B3.spread.p10 : null;
  /* ★ 2026-11-08：预注册原文是「B3 相对**已落地者**再改善 ≥2%」—— B2b 没过时，"已落地者"就是 B1。
   *   这里按字面实现（此前写成固定与 B2b 比，属实现偏差，不是判据放宽）。 */
  const landedId = ok2 ? "B2b" : "B1";
  const landedB = ok2 ? b2 : b1;
  const ok3 = b3 != null && landedB != null && b3 <= 0.98 * landedB && c.B3.ece <= 0.03 && c.B3.halves[0] > 0 && c.B3.halves[1] > 0 && spread != null && spread >= 0.15;
  v.push({ id: "B3", pass: !!ok3, why: "brier " + f4(b3) + " vs 已落地 " + landedId + " " + f4(landedB) + "（需 ≤0.98×）+ ECE " + pct(c.B3 && c.B3.ece) + " + >=5 桶 p90-p10 " + pct(spread) + "（需 ≥15pp）" });
  /* 预注册 §四-5：lseal（封单比）系数必须折折为正 */
  const ls = (res.walk || []).map(f => (f.w ? f.w.lseal : null)).filter(x => x != null);
  const okW = ls.length >= 2 && ls.every(x => x > 0);
  v.push({ id: "W", pass: okW, why: "3 折 walk-forward lseal " + ls.map(x => x.toFixed(3)).join(" / ") + "（需折折 >0）" });
  const kind = (ok3 && okW) ? "logit" : (ok2 ? "eb-cells" : "table2");
  return { kind: kind, items: v };
}

function main() {
  const argv = process.argv.slice(2);
  const g = CF.apply(argv, ["--eval", "--json", "--apply", "--help", "-h"], USAGE);
  if (g.exit !== null) process.exit(g.exit);
  if (CF.has(argv, "--help") || CF.has(argv, "-h")) { console.log(USAGE); process.exit(0); }

  const days = H.list();
  if (days.length < 100) { console.error("✗ 历史天数不足（" + days.length + "）"); process.exit(2); }
  const res = P.study(days, {});
  if (!res.ok) { console.error("✗ " + res.error); process.exit(2); }
  const dayList = Array.from(new Set(EV.buildEvents(days).map(e => e.day))).sort();
  const cut = dayList[dayList.length - P.HOLDOUT_DAYS];
  const holdEv = EV.buildEvents(days).filter(e => e.day >= cut);
  res.cands.B0 = Object.assign({ label: "现行冻表（2023-06~2024-03）" }, evalB0(holdEv) || { status: "missing" });
  res.decision = decide(res);
  res.out = { path: OUT };

  if (CF.has(argv, "--json")) console.log(JSON.stringify(res, null, 1));
  else {
    console.log("=== 次日概率 v2 留出对比（" + res.from + " ~ " + res.to + "；cut=" + res.cut + "）===");
    console.log("事件 " + (res.n.train + res.n.hold) + " 条（train " + res.n.train + " / hold " + res.n.hold + "）· 训练段基线 " + pct(res.base) +
      " · λ=" + res.lambda + " · 覆盖 " + Object.keys(res.coverage).map(k => k + " " + pct(res.coverage[k])).join(" / "));
    ["B0", "B1", "B2a", "B2b", "B3"].forEach(k => {
      const c = res.cands[k];
      if (!c) return;
      console.log("  " + k.padEnd(3) + " " + String(c.label || "").padEnd(22) +
        " Brier " + f4(c.brier) + " · 改善 " + pct(c.improvement) + " · ECE " + pct(c.ece) +
        " · 两半 " + (c.halves ? c.halves.map(pct).join(" / ") : "—") +
        (c.spread ? " · >=5 桶 p10~p90 " + pct(c.spread.p10) + "~" + pct(c.spread.p90) : ""));
    });
    console.log("\n决策（预注册 §四）：");
    res.decision.items.forEach(x => console.log("  " + (x.pass ? "✓" : "✗") + " " + x.id + " — " + x.why));
    console.log("  ⇒ 落地模型 = " + res.decision.kind);
  }

  if (CF.has(argv, "--apply")) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    const tmp = OUT + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(res, null, 1), "utf8");
    fs.renameSync(tmp, OUT);
    console.log("→ 已写 " + OUT);
  }
}

if (require.main === module) main();
module.exports = { evalB0: evalB0, decide: decide };
