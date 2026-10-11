#!/usr/bin/env node
/* _cross_asset_holdout.js — 隔夜美股联动因子**留出检验**（★ 2026-10-11）
 *
 * 将 640 天分为：
 *   训练段：前 580 天（2024-02-19 ~ 2026-07-17 左右）
 *   留出段：后 60 天（~2026-07-18 ~ 2026-10-09）← 模拟 frozenAt 后的"纯新样本"
 *
 * 判据（与 gate_candidates 的 CRITERIA 对齐）：
 *   ① 留出段 Rank IC > 0
 *   ② 非重叠窗口 ≥ 12（60天/1日=60窗口, /5日=12窗口）
 *   ③ 两半段同号
 *   ④ |t| ≥ 2
 *
 * 用法: node --max-old-space-size=4096 tools/dev/_cross_asset_holdout.js
 */
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");

var ROOT = path.resolve(__dirname, "../..");
var DATA = path.join(ROOT, "data");
var HOLDOUT_DAYS = 60;

// ─── 加载数据 ───
console.log("加载数据...");
var barsSrc = fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8");
var barsSb = {}; vm.createContext(barsSb);
vm.runInContext(barsSrc + ";this.DATES_LONG=DATES_LONG;this.DAILY_BARS_LONG=DAILY_BARS_LONG;", barsSb);
var DATES_LONG = barsSb.DATES_LONG, BARS = barsSb.DAILY_BARS_LONG;

var usDataSrc = fs.readFileSync(path.join(DATA, "us_data.js"), "utf8");
var usSb = {}; vm.createContext(usSb);
vm.runInContext(usDataSrc + ";this.US_MAP=US_MAP;", usSb);
var usMap = usSb.US_MAP;

// 映射
var aToUs = {};
for (var uc in usMap) {
  (usMap[uc].items || []).forEach(function (item) {
    var ac = item[0], st = item[2];
    if (!aToUs[ac]) aToUs[ac] = [];
    aToUs[ac].push({ usCode: uc, strength: st });
  });
}
var mappedACodes = Object.keys(aToUs).filter(function (c) { return BARS[c]; });

// 美股日K
var crossDir = path.join(DATA, "cross_us");
var usCloseByDate = {};
var neededUsCodes = new Set();
Object.values(aToUs).forEach(function (ps) { ps.forEach(function (p) { neededUsCodes.add(p.usCode); }); });
var lastAKey = DATES_LONG[DATES_LONG.length - 1].replace(/-/g, "");
fs.readdirSync(crossDir).filter(function (f) { return f.endsWith(".json"); }).forEach(function (fname) {
  var dk = fname.replace(".json", "");
  if (dk < "20240201" || dk > lastAKey) return;
  try {
    var raw = JSON.parse(fs.readFileSync(path.join(crossDir, fname), "utf8"));
    var entry = {};
    neededUsCodes.forEach(function (c) { if (raw.stocks && raw.stocks[c] && raw.stocks[c].c != null) entry[c] = raw.stocks[c].c; });
    if (Object.keys(entry).length > 0) usCloseByDate[dk] = entry;
  } catch (e) {}
});
var usDatesSorted = Object.keys(usCloseByDate).sort();
function findPrevUsDate(ak) {
  var lo = 0, hi = usDatesSorted.length - 1, best = -1;
  while (lo <= hi) { var mid = (lo + hi) >> 1; if (usDatesSorted[mid] < ak) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best >= 0 ? usDatesSorted[best] : null;
}

console.log("  A股:", Object.keys(BARS).length, "只,", DATES_LONG.length, "天");
console.log("  映射:", mappedACodes.length, "只");
console.log("  美股:", usDatesSorted.length, "天");

// ─── 划分训练/留出 ───
var totalDays = DATES_LONG.length;
var trainEnd = totalDays - HOLDOUT_DAYS; // 训练段最后一天 index
console.log("\n=== 数据划分 ===");
console.log("训练段: 第1~" + trainEnd + "天 (" + DATES_LONG[0] + " ~ " + DATES_LONG[trainEnd - 1] + ")");
console.log("留出段: 第" + (trainEnd + 1) + "~" + totalDays + "天 (" + DATES_LONG[trainEnd] + " ~ " + DATES_LONG[totalDays - 1] + ")");
console.log("留出天数:", HOLDOUT_DAYS);

// ─── 构造因子+收益 ───
var periods = [1, 3, 5, 10];
var segments = { train: {}, holdout: {} };
periods.forEach(function (p) {
  segments.train[p] = { factors: [], returns: [] };
  segments.holdout[p] = { factors: [], returns: [] };
});

for (var ci = 0; ci < mappedACodes.length; ci++) {
  var aCode = mappedACodes[ci];
  var bar = BARS[aCode];
  if (!bar || !bar.c || bar.c.length !== totalDays) continue;
  var closes = bar.c;
  var pairs = aToUs[aCode];

  for (var t = 1; t < totalDays; t++) {
    if (closes[t] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;
    var aDateKey = DATES_LONG[t].replace(/-/g, "");
    var usDate = findPrevUsDate(aDateKey);
    if (!usDate) continue;
    var usCloses = usCloseByDate[usDate];
    if (!usCloses) continue;
    var usDI = usDatesSorted.indexOf(usDate);
    if (usDI <= 0) continue;
    var usPrevCloses = usCloseByDate[usDatesSorted[usDI - 1]];
    if (!usPrevCloses) continue;

    // strength=1 因子
    var s1Rets = [];
    pairs.forEach(function (p) {
      if (p.strength !== 1) return;
      var cur = usCloses[p.usCode], prev = usPrevCloses[p.usCode];
      if (cur != null && prev != null && prev > 0) s1Rets.push(cur / prev - 1);
    });
    if (s1Rets.length === 0) continue;
    var factor = s1Rets.reduce(function (a, b) { return a + b; }, 0) / s1Rets.length;

    var seg = t >= trainEnd ? "holdout" : "train";

    for (var pi = 0; pi < periods.length; pi++) {
      var p = periods[pi];
      var endIdx = t + p - 1;
      if (endIdx >= totalDays) continue;
      if (closes[endIdx] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;
      var fwdRet = closes[endIdx] / closes[t - 1] - 1;
      segments[seg][p].factors.push(factor);
      segments[seg][p].returns.push(fwdRet);
    }
  }
}

// ─── Rank IC ───
function rankArray(arr) {
  var indexed = arr.map(function (v, i) { return { v: v, i: i }; });
  indexed.sort(function (a, b) { return a.v - b.v; });
  var ranks = new Array(arr.length);
  var i = 0;
  while (i < indexed.length) {
    var j = i;
    while (j < indexed.length && indexed[j].v === indexed[i].v) j++;
    var avg = (i + j - 1) / 2 + 1;
    for (var k = i; k < j; k++) ranks[indexed[k].i] = avg;
    i = j;
  }
  return ranks;
}
function spearman(x, y) {
  var n = x.length; if (n < 5) return { ic: NaN, t: NaN };
  var rx = rankArray(x), ry = rankArray(y);
  var sxy = 0, sx = 0, sy = 0, sx2 = 0, sy2 = 0;
  for (var i = 0; i < n; i++) { sxy += rx[i] * ry[i]; sx += rx[i]; sy += ry[i]; sx2 += rx[i] * rx[i]; sy2 += ry[i] * ry[i]; }
  var num = n * sxy - sx * sy, den = Math.sqrt((n * sx2 - sx * sx) * (n * sy2 - sy * sy));
  if (den === 0) return { ic: 0, t: 0 };
  var rho = num / den, r2 = rho * rho;
  return { ic: rho, t: r2 >= 1 ? 0 : rho * Math.sqrt((n - 2) / (1 - r2)) };
}

function analyze(factors, returns, period, label) {
  var n = factors.length;
  if (n < 10) return { ic: NaN, t: NaN, halfSame: "N/A", windows: 0, h1ic: NaN, h2ic: NaN };
  var res = spearman(factors, returns);
  var windows = Math.floor(n / period);
  var mid = Math.floor(n / 2);
  var h1 = spearman(factors.slice(0, mid), returns.slice(0, mid));
  var h2 = spearman(factors.slice(mid), returns.slice(mid));
  var same = (h1.ic > 0 && h2.ic > 0) || (h1.ic < 0 && h2.ic < 0) ? "✓" : "✗";
  return { ic: res.ic, t: res.t, halfSame: same, windows: windows, n: n, h1ic: h1.ic, h2ic: h2.ic };
}

// ─── 输出 ───
console.log("\n=== 留出检验结果（strength=1）===\n");

var allPass = true;
periods.forEach(function (p) {
  var tr = analyze(segments.train[p].factors, segments.train[p].returns, p, "train");
  var ho = analyze(segments.holdout[p].factors, segments.holdout[p].returns, p, "holdout");

  console.log(p + "日:");
  console.log("  训练段 IC=" + tr.ic.toFixed(4) + " t=" + tr.t.toFixed(2) + " n=" + tr.n + " 半段=" + tr.halfSame);
  console.log("  留出段 IC=" + ho.ic.toFixed(4) + " t=" + ho.t.toFixed(2) + " n=" + ho.n + " 窗口=" + ho.windows + " 半段=" + ho.halfSame);
  if (!isNaN(ho.h1ic)) console.log("       前半IC=" + ho.h1ic.toFixed(4) + " 后半IC=" + ho.h2ic.toFixed(4));

  // 判据检查
  var checks = [];
  if (ho.ic > 0) checks.push("✓ IC>0"); else { checks.push("✗ IC≤0"); allPass = false; }
  if (ho.windows >= 12) checks.push("✓ 窗口≥12"); else { checks.push("✗ 窗口<12(" + ho.windows + ")"); allPass = false; }
  if (ho.halfSame === "✓") checks.push("✓ 半段同号"); else { checks.push("✗ 半段异号"); allPass = false; }
  if (Math.abs(ho.t) >= 2) checks.push("✓ |t|≥2"); else { checks.push("✗ |t|<2"); allPass = false; }
  console.log("  判据: " + checks.join(" "));
  console.log("");
});

console.log("=== 总结 ===");
if (allPass) {
  console.log("✓ 全部期限通过留出检验 → 因子在未见数据上仍有效");
} else {
  console.log("✗ 部分期限未通过 → 需进一步分析");
}

// 衰减分析
var hoICs = periods.map(function (p) {
  var ho = analyze(segments.holdout[p].factors, segments.holdout[p].returns, p);
  return { p: p, ic: ho.ic };
});
console.log("\n留出段 IC 随期限衰减:");
hoICs.forEach(function (x) { console.log("  " + x.p + "日: IC=" + x.ic.toFixed(4)); });
var monotonic = true;
for (var i = 1; i < hoICs.length; i++) {
  if (Math.abs(hoICs[i].ic) > Math.abs(hoICs[i - 1].ic)) monotonic = false;
}
console.log(monotonic ? "  ✓ 单调衰减（短期因子特征）" : "  ✗ 非单调");

console.log("\n完成。");
