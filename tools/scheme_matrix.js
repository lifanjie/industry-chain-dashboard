#!/usr/bin/env node
/* scheme_matrix.js — 四套方案关系诊断（只读，不改生产逻辑）
 *
 * 输出：
 *   1. 四套方案两两交集 / Jaccard / 各自独有
 *   2. 每套方案相对全池的分位（分数、20日涨幅、筹码 w、成交额）
 *   3. 四套并集与 lsPool / qsUp / qMom / flowIn / volBreak 等信号的覆盖对比
 *   4. 每套方案当日表现分层（当日上涨/下跌各多少只）
 *
 * 用法：node tools/scheme_matrix.js [--json]
 * 不改任何 src/ 下的生产代码。
 */
"use strict";
const path = require("path");
const DR = require("../data_root.js");
const DATA_DIR = DR.DATA;

/* ---------- 加载数据 ---------- */
const fs = require("fs");
const picksData = require(path.join(DATA_DIR, "picks_data.js"));
const P = picksData.PICKS;

// leftside_watch.json 有完整的左侧池（529 只），picks_data 只存展示截断
const lwPath = path.join(DATA_DIR, "leftside_watch.json");
const LW = fs.existsSync(lwPath) ? JSON.parse(fs.readFileSync(lwPath, "utf8")) : null;

const jsonMode = process.argv.indexOf("--json") >= 0;

/* ---------- 提取四套方案的代码集合 ---------- */
function codesOf(arr) {
  if (!arr || !Array.isArray(arr)) return [];
  return arr.map(x => x.code).filter(Boolean);
}

// 短线：short track today.picks（top10）
const shortPicks = P.tracks.short.today.picks || [];
const shortCodes = new Set(codesOf(shortPicks));

// 中线：mid track today.picks（top10）
const midPicks = P.tracks.mid.today.picks || [];
const midCodes = new Set(codesOf(midPicks));

// 左侧：leftside.pool（低位观察池，含转折）—— 用户说的"lsPool 覆盖 529 只"
// picks_data 只存展示截断（25 只），完整数据在 leftside_watch.json
const lsPoolArr = (LW && LW.pool) || P.leftside.pool || [];
const lsTurnArr = (LW && LW.turns) || P.leftside.turns || [];
const lsPoolCodes = new Set(codesOf(lsPoolArr));
const lsTurnCodes = new Set(codesOf(lsTurnArr));

// 右侧：leftside.rightSide
const rsArr = P.leftside.rightSide || [];
const rsCodes = new Set(codesOf(rsArr));

// filterCodes.rightSide 是历史累计（62 只），不是当日清单
const rsFilterCodes = new Set(
  (P.leftside.filterCodes && P.leftside.filterCodes.rightSide) || []
);

/* ---------- 全池基数 ---------- */
// 从 coverage 里取 checked 数（扣除 skipped 后的有效池）
const cov = P.tracks.short.today.coverage || {};
let universeN = 0;
for (const k of Object.keys(cov)) {
  const v = cov[k];
  if (v && typeof v.checked === "number") universeN = Math.max(universeN, v.checked);
}
// 兜底：split.panel.universe
if (!universeN && P.split && P.split.panel) universeN = P.split.panel.universe || 0;

/* ---------- 信号覆盖（从 badges + signals_core 规则推算）---------- */
// badges 是 { code: bitmask }，但这里我们直接从 leftside + picks 数据推信号覆盖
// qsUp / qsDiv / qMom / flowIn / volBreak / lsPool / lsTurn 的当日命中
// 需要从原始快照算 —— 但 picks_data 已经包含了足够的信息

// 从 short/mid picks 的 reasons 字段可以反推部分信号，但不完整
// 更可靠的方式：直接用 leftside 的数据 + picks 的 grade/flowYi/chg 等字段

// 构建全池代码 → 属性的映射（从所有可用源合并）
const poolMap = new Map();

// 从 short picks
for (const p of shortPicks) {
  if (!poolMap.has(p.code)) poolMap.set(p.code, {});
  Object.assign(poolMap.get(p.code), {
    grade: p.grade, amountYi: p.amountYi, flowYi: p.flowYi, chg: p.chg,
    score: p.score, capYi: p.capYi, weight: p.weight, s30: p.s30
  });
}
// 从 mid picks
for (const p of midPicks) {
  if (!poolMap.has(p.code)) poolMap.set(p.code, {});
  Object.assign(poolMap.get(p.code), {
    grade: p.grade, amountYi: p.amountYi, flowYi: p.flowYi, chg: p.chg,
    score: p.score, capYi: p.capYi, weight: p.weight, s30: p.s30
  });
}
// 从 leftside pool（使用完整数据）
for (const p of lsPoolArr) {
  if (!poolMap.has(p.code)) poolMap.set(p.code, {});
  Object.assign(poolMap.get(p.code), {
    grade: p.grade, amountYi: p.amountYi, chg: p.chg, pos: p.pos, dev60: p.dev60
  });
}
// 从 leftside turns（使用完整数据）
for (const p of lsTurnArr) {
  if (!poolMap.has(p.code)) poolMap.set(p.code, {});
  Object.assign(poolMap.get(p.code), {
    grade: p.grade, amountYi: p.amountYi, chg: p.chg, pos: p.pos, dev60: p.dev60
  });
}
// 从 rightSide
for (const p of rsArr) {
  if (!poolMap.has(p.code)) poolMap.set(p.code, {});
  Object.assign(poolMap.get(p.code), {
    grade: p.grade, amountYi: p.amountYi, chg: p.chg, r20: p.r20, dev10: p.dev10
  });
}

/* ---------- 集合运算工具 ---------- */
function intersect(a, b) {
  const res = new Set();
  for (const x of a) if (b.has(x)) res.add(x);
  return res;
}
function union(a, b) {
  const res = new Set(a);
  for (const x of b) res.add(x);
  return res;
}
function diff(a, b) {
  const res = new Set();
  for (const x of a) if (!b.has(x)) res.add(x);
  return res;
}
function jaccard(a, b) {
  const inter = intersect(a, b).size;
  const uni = union(a, b).size;
  return uni > 0 ? inter / uni : 0;
}

/* ---------- 1. 两两交集矩阵 ---------- */
// 用户说的"四套方案"中"左侧"指低位转折（turns，~80只），不是完整观察池（529只）
// 完整观察池是信号徽章层，不是选股方案层
const useTurnsForLeft = process.argv.indexOf("--pool") < 0;  // 默认用 turns；--pool 用全池
const leftCodes = useTurnsForLeft ? lsTurnCodes : lsPoolCodes;
const leftLabel = useTurnsForLeft ? "左侧(低位转折)" : "左侧(观察池)";

const schemes = [
  { key: "short", label: "短线", codes: shortCodes },
  { key: "mid",   label: "中线", codes: midCodes },
  { key: "left",  label: leftLabel, codes: leftCodes },
  { key: "right", label: "右侧(强势回踩)", codes: rsCodes }
];

const matrix = [];
for (let i = 0; i < schemes.length; i++) {
  for (let j = i + 1; j < schemes.length; j++) {
    const a = schemes[i], b = schemes[j];
    const inter = intersect(a.codes, b.codes);
    const onlyA = diff(a.codes, b.codes);
    const onlyB = diff(b.codes, a.codes);
    matrix.push({
      pair: a.label + " ∩ " + b.label,
      aKey: a.key, bKey: b.key,
      aSize: a.codes.size, bSize: b.codes.size,
      interSize: inter.size,
      jaccard: +jaccard(a.codes, b.codes).toFixed(4),
      interCodes: [...inter],
      onlyACount: onlyA.size,
      onlyBCount: onlyB.size
    });
  }
}

/* ---------- 2. 四套并集 vs 信号覆盖 ---------- */
const fourUnion = schemes.reduce((acc, s) => union(acc, s.codes), new Set());

// 信号覆盖估算（基于当前快照中可判的属性）
// qsUp: chg>0 ∧ 质量A/B ∧ chg20>0 ∧ mainFlow>0（需要 chg20，picks_data 不直接给）
// qsDiv: chg20>5 ∧ mainFlow<0 ∧ chg<0
// 这里我们用 rightSide 里的 r20 作为 chg20 的近似（仅对右侧有）
// 对全池信号覆盖，我们需要从 ai_signals 或重新计算

// 由于 picks_data 不包含全池逐只的信号标记，我们只能给出**已知集合**的覆盖对比
// lsPool 本身就是信号之一
const signalCoverage = {
  lsPool: { size: P.leftside.poolTotal || lsPoolCodes.size, note: "低位观察池（全量）" },
  lsTurn: { size: P.leftside.turnsTotal || lsTurnCodes.size, note: "低位转折（全量）" },
  rightSide: { size: P.leftside.rightTotal || rsCodes.size, note: "强势回踩（当日）" },
  rightSideHist: { size: rsFilterCodes.size, note: "强势回踩（历史累计 filterCodes）" },
  fourUnion: { size: fourUnion.size, note: "四套并集" },
  shortTop10: { size: shortCodes.size, note: "短线 top10" },
  midTop10: { size: midCodes.size, note: "中线 top10" }
};

/* ---------- 3. 每套方案的属性分位 ---------- */
function percentileStats(codesSet, field) {
  const vals = [];
  for (const c of codesSet) {
    const m = poolMap.get(c);
    if (m && m[field] != null && isFinite(m[field])) vals.push(m[field]);
  }
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  const n = vals.length;
  return {
    n: n,
    min: +vals[0].toFixed(2),
    p25: +vals[Math.floor(n * 0.25)].toFixed(2),
    median: +vals[Math.floor(n * 0.5)].toFixed(2),
    p75: +vals[Math.floor(n * 0.75)].toFixed(2),
    max: +vals[n - 1].toFixed(2),
    mean: +(vals.reduce((a, b) => a + b, 0) / n).toFixed(2)
  };
}

const schemeStats = {};
for (const s of schemes) {
  schemeStats[s.key] = {
    label: s.label,
    count: s.codes.size,
    score: percentileStats(s.codes, "score"),
    amountYi: percentileStats(s.codes, "amountYi"),
    chg: percentileStats(s.codes, "chg"),
    flowYi: percentileStats(s.codes, "flowYi"),
    grade: percentileStats(s.codes, "grade")  // grade 是字符串，这里不适用
  };
  // grade 分布单独算
  const gradeDist = {};
  for (const c of s.codes) {
    const m = poolMap.get(c);
    const g = (m && m.grade) || "?";
    gradeDist[g] = (gradeDist[g] || 0) + 1;
  }
  schemeStats[s.key].gradeDist = gradeDist;
}

/* ---------- 4. 当日涨跌分层 ---------- */
const schemePerformance = {};
for (const s of schemes) {
  let up = 0, down = 0, flat = 0, unknown = 0;
  for (const c of s.codes) {
    const m = poolMap.get(c);
    if (!m || m.chg == null) { unknown++; continue; }
    if (m.chg > 0) up++;
    else if (m.chg < 0) down++;
    else flat++;
  }
  schemePerformance[s.key] = {
    label: s.label,
    total: s.codes.size,
    up: up, down: down, flat: flat, unknown: unknown,
    upPct: s.codes.size > 0 ? +((up / s.codes.size) * 100).toFixed(1) : 0
  };
}

/* ---------- 5. 互补性判定 ---------- */
// 核心问题：四套方案是「四种互补机会」还是「四套各选各的」？
// 判据：
//   - 如果两两 Jaccard 都很低（<0.1）且并集 ≈ 各集合之和 → 各选各的
//   - 如果某些对 Jaccard 高（>0.5）→ 冗余
//   - 如果并集远小于各集合之和但有合理重叠 → 互补
const sumSizes = schemes.reduce((a, s) => a + s.codes.size, 0);
const unionSize = fourUnion.size;
const overlapRatio = 1 - unionSize / sumSizes;  // 0 = 完全不重叠，1 = 完全重叠

// 独有占比：每套有多少比例是其他三套都没有的
const uniqueness = {};
for (const s of schemes) {
  const others = schemes.filter(o => o.key !== s.key).reduce((acc, o) => union(acc, o.codes), new Set());
  const unique = diff(s.codes, others);
  uniqueness[s.key] = {
    label: s.label,
    uniqueCount: unique.size,
    uniquePct: s.codes.size > 0 ? +((unique.size / s.codes.size) * 100).toFixed(1) : 0,
    uniqueCodes: [...unique]
  };
}

/* ---------- 组装报告 ---------- */
const report = {
  meta: {
    date: P.tracks.short.today.date,
    universe: universeN,
    generatedAt: new Date().toISOString()
  },
  schemeSizes: {
    short: shortCodes.size,
    mid: midCodes.size,
    left: leftCodes.size,
    leftMode: useTurnsForLeft ? "turns" : "pool",
    right: rsCodes.size,
    fourUnion: unionSize,
    sumOfFour: sumSizes
  },
  pairwiseMatrix: matrix,
  signalCoverage: signalCoverage,
  schemeStats: schemeStats,
  schemePerformance: schemePerformance,
  complementarity: {
    overlapRatio: +overlapRatio.toFixed(4),
    uniqueness: uniqueness,
    verdict: null  // 下面填
  }
};

// 判定互补性
const avgJaccard = matrix.reduce((a, m) => a + m.jaccard, 0) / matrix.length;
const maxJaccard = Math.max(...matrix.map(m => m.jaccard));
const minJaccard = Math.min(...matrix.map(m => m.jaccard));

let verdict = "";
if (maxJaccard > 0.5) {
  verdict = "⚠️ 存在高度冗余对（Jaccard > 0.5），建议合并";
} else if (avgJaccard < 0.05 && overlapRatio < 0.1) {
  verdict = "✅ 四套方案高度独立（平均 Jaccard " + avgJaccard.toFixed(3) +
    "，重叠率 " + (overlapRatio * 100).toFixed(1) + "%），是「四种互补机会」";
} else if (avgJaccard < 0.15) {
  verdict = "📊 四套方案以独立为主（平均 Jaccard " + avgJaccard.toFixed(3) +
    "），有部分重叠但整体互补";
} else {
  verdict = "⚠️ 四套方案重叠较多（平均 Jaccard " + avgJaccard.toFixed(3) +
    "），需审视是否真正互补";
}
report.complementarity.verdict = verdict;
report.complementarity.avgJaccard = +avgJaccard.toFixed(4);
report.complementarity.maxJaccard = +maxJaccard.toFixed(4);
report.complementarity.minJaccard = +minJaccard.toFixed(4);

/* ---------- 输出 ---------- */
if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log("=" .repeat(70));
  console.log("  四套方案关系诊断报告");
  console.log("  日期: " + report.meta.date + "  全池: " + universeN + " 只");
  console.log("=" .repeat(70));

  console.log("\n## 1. 各方案规模");
  console.log("  短线 top10:     " + shortCodes.size + " 只");
  console.log("  中线 top10:     " + midCodes.size + " 只");
  console.log("  " + leftLabel + ":  " + leftCodes.size + " 只" +
    (useTurnsForLeft ? "（全量 " + (P.leftside.turnsTotal || "?") + "；用 --pool 看完整观察池）" :
      "（全量 " + (P.leftside.poolTotal || "?") + "）"));
  console.log("  右侧强势回踩:   " + rsCodes.size + " 只（全量 " + (P.leftside.rightTotal || "?") + "）");
  console.log("  四套并集:       " + unionSize + " 只");
  console.log("  四套之和:       " + sumSizes + " 只");
  console.log("  重叠率:         " + (overlapRatio * 100).toFixed(1) + "%");

  console.log("\n## 2. 两两交集矩阵");
  console.log("  " + "配对".padEnd(28) + " A大小  B大小  交集  Jaccard  A独有  B独有");
  console.log("  " + "-".repeat(78));
  for (const m of matrix) {
    console.log("  " +
      m.pair.padEnd(28) +
      String(m.aSize).padStart(5) +
      String(m.bSize).padStart(7) +
      String(m.interSize).padStart(6) +
      (" " + m.jaccard.toFixed(4)).padStart(9) +
      String(m.onlyACount).padStart(7) +
      String(m.onlyBCount).padStart(7)
    );
    if (m.interCodes.length > 0 && m.interCodes.length <= 10) {
      console.log("    交集: " + m.interCodes.join(", "));
    }
  }

  console.log("\n## 3. 信号覆盖对比");
  for (const k of Object.keys(signalCoverage)) {
    const s = signalCoverage[k];
    console.log("  " + k.padEnd(18) + String(s.size).padStart(5) + " 只  " + s.note);
  }

  console.log("\n## 4. 各方案属性分位");
  for (const s of schemes) {
    const st = schemeStats[s.key];
    console.log("\n  ### " + s.label + " (" + s.codes.size + " 只)");
    if (st.score) console.log("    分数:   n=" + st.score.n + "  min=" + st.score.min + "  med=" + st.score.median + "  max=" + st.score.max);
    if (st.amountYi) console.log("    成交额: n=" + st.amountYi.n + "  min=" + st.amountYi.min + "  med=" + st.amountYi.median + "  max=" + st.amountYi.max + " 亿");
    if (st.chg) console.log("    涨跌幅: n=" + st.chg.n + "  min=" + st.chg.min + "%  med=" + st.chg.median + "%  max=" + st.chg.max + "%");
    if (st.flowYi) console.log("    主力流: n=" + st.flowYi.n + "  min=" + st.flowYi.min + "  med=" + st.flowYi.median + "  max=" + st.flowYi.max + " 亿");
    console.log("    质量分布:", JSON.stringify(st.gradeDist));
  }

  console.log("\n## 5. 当日涨跌分层");
  for (const s of schemes) {
    const p = schemePerformance[s.key];
    console.log("  " + s.label.padEnd(16) +
      " 涨:" + String(p.up).padStart(3) +
      " 跌:" + String(p.down).padStart(3) +
      " 平:" + String(p.flat).padStart(3) +
      "  上涨率 " + p.upPct + "%"
    );
  }

  console.log("\n## 6. 独有性分析");
  for (const s of schemes) {
    const u = uniqueness[s.key];
    console.log("  " + s.label.padEnd(16) +
      " 独有 " + String(u.uniqueCount).padStart(3) + " 只" +
      " (" + u.uniquePct + "%)"
    );
  }

  console.log("\n## 7. 互补性判定");
  console.log("  平均 Jaccard: " + avgJaccard.toFixed(4));
  console.log("  最大 Jaccard: " + maxJaccard.toFixed(4));
  console.log("  最小 Jaccard: " + minJaccard.toFixed(4));
  console.log("  " + verdict);

  console.log("\n" + "=".repeat(70));
}
