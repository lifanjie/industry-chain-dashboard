#!/usr/bin/env node
/* _cross_asset_neutral.js — 隔夜美股联动因子**中性化**IC 研究（★ 2026-10-11）
 *
 * 在 _cross_asset_study.js 基础上，扣除行业效应后的增量 IC。
 * 方法：对每个交易日，将因子值和收益值分别做行业内去均值（行业中性化），
 *       然后用中性化后的因子和收益计算 Rank IC。
 *
 * 如果中性化后 IC 仍显著 → 因子有独立于行业的预测力
 * 如果中性化后 IC 消失 → 因子只是行业动量的代理
 *
 * 用法: node --max-old-space-size=4096 tools/dev/_cross_asset_neutral.js
 */
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");

var ROOT = path.resolve(__dirname, "../..");
var DATA = path.join(ROOT, "data");

// ─── 1. 加载 A 股日线 ───
console.log("加载 A 股日线...");
var barsSrc = fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8");
var barsSb = {};
vm.createContext(barsSb);
vm.runInContext(barsSrc + ";this.DATES_LONG=DATES_LONG;this.DAILY_BARS_LONG=DAILY_BARS_LONG;", barsSb);
var DATES_LONG = barsSb.DATES_LONG;
var BARS = barsSb.DAILY_BARS_LONG;
console.log("  " + DATES_LONG.length + " 天, " + Object.keys(BARS).length + " 只");

// ─── 2. 加载 usMap + 构建映射 ───
console.log("加载 usMap...");
var usDataSrc = fs.readFileSync(path.join(DATA, "us_data.js"), "utf8");
var usSb = {};
vm.createContext(usSb);
vm.runInContext(usDataSrc + ";this.US_MAP=US_MAP;", usSb);
var usMap = usSb.US_MAP;

var aToUs = {};
for (var usCode in usMap) {
  var info = usMap[usCode];
  (info.items || []).forEach(function (item) {
    var aCode = item[0], strength = item[2];
    if (!aToUs[aCode]) aToUs[aCode] = [];
    aToUs[aCode].push({ usCode: usCode, strength: strength });
  });
}
var mappedACodes = Object.keys(aToUs).filter(function (c) { return BARS[c]; });
console.log("  " + mappedACodes.length + " 只 A 股有美股对应");

// ─── 3. 加载行业归属 ───
// 从 presets.js 获取每条链的 stocks，再从 chainMatch 获取链→板块映射
console.log("加载行业归属...");
var presetsSrc = fs.readFileSync(path.join(DATA, "presets.js"), "utf8");
var presetsSb = {};
vm.createContext(presetsSb);
vm.runInContext(presetsSrc + ";this.PRESETS=PRESETS;", presetsSb);
var PRESETS = presetsSb.PRESETS;

var sectorsSrc = fs.readFileSync(path.join(DATA, "sectors_data.js"), "utf8");
var secSb = {};
vm.createContext(secSb);
vm.runInContext(sectorsSrc + ";this.SECTORS=SECTORS;", secSb);
var chainMatch = secSb.SECTORS.chainMatch || {};

// 构建 code → industryName 映射
// PRESETS = { chainKey: { label, stocks: [{code, name, ...}] } }
// chainMatch = { chainKey: { board: "板块名", ... } }
var codeToIndustry = {};
Object.keys(PRESETS).forEach(function (chainKey) {
  var preset = PRESETS[chainKey];
  var matchInfo = chainMatch[chainKey];
  var indName = matchInfo ? matchInfo.board : null;
  if (!indName) return;
  var stocks = preset.stocks || [];
  stocks.forEach(function (s) {
    var code = typeof s === "string" ? s : (s.code || s.c || "");
    if (code && !codeToIndustry[code]) codeToIndustry[code] = indName;
  });
});
var industryCoverage = mappedACodes.filter(function (c) { return codeToIndustry[c]; }).length;
console.log("  行业覆盖: " + industryCoverage + " / " + mappedACodes.length + " 只有映射的 A 股有行业归属");

// ─── 4. 加载美股日K ───
console.log("加载美股日K...");
var crossDir = path.join(DATA, "cross_us");
var usFiles = fs.readdirSync(crossDir).filter(function (f) { return f.endsWith(".json"); }).sort();
var usCloseByDate = {};
var neededUsCodes = new Set();
Object.values(aToUs).forEach(function (pairs) { pairs.forEach(function (p) { neededUsCodes.add(p.usCode); }); });
var lastAKey = DATES_LONG[DATES_LONG.length - 1].replace(/-/g, "");

usFiles.forEach(function (fname) {
  var dk = fname.replace(".json", "");
  if (dk < "20240201" || dk > lastAKey) return;
  try {
    var raw = JSON.parse(fs.readFileSync(path.join(crossDir, fname), "utf8"));
    var entry = {};
    neededUsCodes.forEach(function (code) {
      if (raw.stocks && raw.stocks[code] && raw.stocks[code].c != null) entry[code] = raw.stocks[code].c;
    });
    if (Object.keys(entry).length > 0) usCloseByDate[dk] = entry;
  } catch (e) {}
});
var usDatesSorted = Object.keys(usCloseByDate).sort();
console.log("  " + usDatesSorted.length + " 天美股数据");

function findPrevUsDate(aDateKey) {
  var lo = 0, hi = usDatesSorted.length - 1, best = -1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1;
    if (usDatesSorted[mid] < aDateKey) { best = mid; lo = mid + 1; } else { hi = mid - 1; }
  }
  return best >= 0 ? usDatesSorted[best] : null;
}

// ─── 5. 构造逐日截面数据 ───
console.log("构造逐日截面...");
var periods = [1, 3, 5, 10];

// dailyData[dateIdx] = { factors:[], returns:[], industries:[], strengths:[] }
var dailyData = {};
periods.forEach(function (p) { dailyData[p] = { factors: [], returns: [], industries: [], strengths: [] }; });

var sampleStocks = 0;
for (var ci = 0; ci < mappedACodes.length; ci++) {
  var aCode = mappedACodes[ci];
  var bar = BARS[aCode];
  if (!bar || !bar.c || bar.c.length !== DATES_LONG.length) continue;
  var closes = bar.c;
  var industry = codeToIndustry[aCode] || "__NONE__";
  var pairs = aToUs[aCode];
  var stockUsed = false;

  for (var t = 1; t < closes.length; t++) {
    if (closes[t] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;
    var aDateKey = DATES_LONG[t].replace(/-/g, "");
    var usDate = findPrevUsDate(aDateKey);
    if (!usDate) continue;
    var usCloses = usCloseByDate[usDate];
    if (!usCloses) continue;
    var usDateIdx = usDatesSorted.indexOf(usDate);
    if (usDateIdx <= 0) continue;
    var usPrevDate = usDatesSorted[usDateIdx - 1];
    var usPrevCloses = usCloseByDate[usPrevDate];
    if (!usPrevCloses) continue;

    // 因子值：strength=1 的美股 T-1 涨跌幅均值
    var s1Rets = [];
    pairs.forEach(function (pair) {
      if (pair.strength !== 1) return;
      var cur = usCloses[pair.usCode], prev = usPrevCloses[pair.usCode];
      if (cur != null && prev != null && prev > 0) s1Rets.push(cur / prev - 1);
    });
    if (s1Rets.length === 0) continue;
    var factor = s1Rets.reduce(function (a, b) { return a + b; }, 0) / s1Rets.length;
    stockUsed = true;

    for (var pi = 0; pi < periods.length; pi++) {
      var p = periods[pi];
      var endIdx = t + p - 1;
      if (endIdx >= closes.length) continue;
      if (closes[endIdx] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;
      var fwdRet = closes[endIdx] / closes[t - 1] - 1;
      dailyData[p].factors.push(factor);
      dailyData[p].returns.push(fwdRet);
      dailyData[p].industries.push(industry);
      dailyData[p].strengths.push(1);
    }
  }
  if (stockUsed) sampleStocks++;
}
console.log("  " + sampleStocks + " 只股票, " + dailyData[1].factors.length + " 个1日观测");

// ─── 6. 中性化 + IC ───
function rankArray(arr) {
  var indexed = arr.map(function (v, i) { return { v: v, i: i }; });
  indexed.sort(function (a, b) { return a.v - b.v; });
  var ranks = new Array(arr.length);
  var i = 0;
  while (i < indexed.length) {
    var j = i;
    while (j < indexed.length && indexed[j].v === indexed[i].v) j++;
    var avgRank = (i + j - 1) / 2 + 1;
    for (var k = i; k < j; k++) ranks[indexed[k].i] = avgRank;
    i = j;
  }
  return ranks;
}

function spearmanCorr(x, y) {
  var n = x.length;
  if (n < 5) return { ic: NaN, t: NaN };
  var rx = rankArray(x), ry = rankArray(y);
  var sumXY = 0, sumX = 0, sumY = 0, sumX2 = 0, sumY2 = 0;
  for (var i = 0; i < n; i++) {
    sumXY += rx[i] * ry[i]; sumX += rx[i]; sumY += ry[i];
    sumX2 += rx[i] * rx[i]; sumY2 += ry[i] * ry[i];
  }
  var num = n * sumXY - sumX * sumY;
  var den = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
  if (den === 0) return { ic: 0, t: 0 };
  var rho = num / den;
  var r2 = rho * rho;
  var tVal = r2 >= 1 ? 0 : rho * Math.sqrt((n - 2) / (1 - r2));
  return { ic: rho, t: tVal };
}

function neutralize(values, groups) {
  // 组内去均值
  var groupSums = {}, groupCounts = {};
  for (var i = 0; i < values.length; i++) {
    var g = groups[i];
    if (!groupSums[g]) { groupSums[g] = 0; groupCounts[g] = 0; }
    groupSums[g] += values[i];
    groupCounts[g]++;
  }
  var groupMeans = {};
  for (var g in groupSums) groupMeans[g] = groupSums[g] / groupCounts[g];
  var out = new Array(values.length);
  for (var i = 0; i < values.length; i++) out[i] = values[i] - groupMeans[groups[i]];
  return out;
}

function computeIC(factors, returns) {
  var n = factors.length;
  if (n < 10) return { ic: NaN, t: NaN, h1ic: NaN, h2ic: NaN, halfSame: "N/A" };
  var res = spearmanCorr(factors, returns);
  var mid = Math.floor(n / 2);
  var h1 = spearmanCorr(factors.slice(0, mid), returns.slice(0, mid));
  var h2 = spearmanCorr(factors.slice(mid), returns.slice(mid));
  var halfSame = (h1.ic > 0 && h2.ic > 0) || (h1.ic < 0 && h2.ic < 0) ? "✓" : "✗";
  return { ic: res.ic, t: res.t, h1ic: h1.ic, h2ic: h2.ic, halfSame: halfSame, n: n };
}

// ─── 7. 输出 ───
console.log("\n=== 隔夜美股联动因子：原始 vs 行业中性化 IC ===");
console.log("(strength=1 子样本, " + sampleStocks + " 只A股)\n");

periods.forEach(function (p) {
  var dd = dailyData[p];
  if (dd.factors.length < 10) { console.log(p + "日: 数据不足"); return; }

  // 原始 IC
  var raw = computeIC(dd.factors, dd.returns);

  // 行业中性化
  var neutF = neutralize(dd.factors, dd.industries);
  var neutR = neutralize(dd.returns, dd.industries);
  var neut = computeIC(neutF, neutR);

  console.log(p + "日:");
  console.log("  原始   IC=" + raw.ic.toFixed(4) + " t=" + raw.t.toFixed(2) + " 半段=" + raw.halfSame +
    " (前=" + raw.h1ic.toFixed(4) + " 后=" + raw.h2ic.toFixed(4) + ")");
  console.log("  中性化 IC=" + neut.ic.toFixed(4) + " t=" + neut.t.toFixed(2) + " 半段=" + neut.halfSame +
    " (前=" + neut.h1ic.toFixed(4) + " 后=" + neut.h2ic.toFixed(4) + ")");

  var ratio = raw.ic !== 0 ? (neut.ic / raw.ic * 100).toFixed(1) : "N/A";
  console.log("  中性化保留率: " + ratio + "%");
  console.log("");
});

// ─── 8. 结论 ───
console.log("=== 结论 ===");
var d1 = dailyData[1];
if (d1.factors.length >= 10) {
  var rawF = neutralize(d1.factors, d1.industries);
  var rawR = neutralize(d1.returns, d1.industries);
  var neutResult = computeIC(rawF, rawR);
  var absT = Math.abs(neutResult.t);
  if (absT >= 2 && neutResult.halfSame === "✓") {
    console.log("✓ 中性化后 1日 IC 仍显著 (t=" + neutResult.t.toFixed(2) + ")，两半段同号");
    console.log("  → 隔夜联动因子有**独立于行业**的预测力，不是行业动量的代理");
  } else if (absT >= 2) {
    console.log("△ 中性化后 1日 IC t=" + neutResult.t.toFixed(2) + " 显著但两半段不同号");
    console.log("  → 有时序不稳定性，需进一步验证");
  } else {
    console.log("✗ 中性化后 1日 IC t=" + neutResult.t.toFixed(2) + " 不显著");
    console.log("  → 因子可能是行业动量的代理，独立预测力不足");
  }
}

console.log("\n完成。");
