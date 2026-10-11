#!/usr/bin/env node
/* _cross_asset_full_neutral.js — 隔夜美股联动因子**完整中性化**研究（★ 2026-10-11）
 *
 * 在行业中性化基础上，增加：
 *   ① 市值中性化（用成交额对数作代理）
 *   ② 全球beta中性化（扣除当日全市场均值收益）
 *
 * 方法：对每个交易日截面，将因子和收益分别对 [行业哑变量, log(成交额), 市场均值]
 *       做 OLS 回归，取残差作为中性化后的值，再算 Rank IC。
 *
 * 用法: node --max-old-space-size=4096 tools/dev/_cross_asset_full_neutral.js
 */
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");

var ROOT = path.resolve(__dirname, "../..");
var DATA = path.join(ROOT, "data");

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

var presetsSrc = fs.readFileSync(path.join(DATA, "presets.js"), "utf8");
var presetsSb = {}; vm.createContext(presetsSb);
vm.runInContext(presetsSrc + ";this.PRESETS=PRESETS;", presetsSb);
var PRESETS = presetsSb.PRESETS;

var sectorsSrc = fs.readFileSync(path.join(DATA, "sectors_data.js"), "utf8");
var secSb = {}; vm.createContext(secSb);
vm.runInContext(sectorsSrc + ";this.SECTORS=SECTORS;", secSb);
var chainMatch = secSb.SECTORS.chainMatch || {};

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

var codeToIndustry = {};
Object.keys(PRESETS).forEach(function (ck) {
  var mi = chainMatch[ck];
  if (!mi) return;
  (PRESETS[ck].stocks || []).forEach(function (s) {
    var code = typeof s === "string" ? s : (s.code || "");
    if (code && !codeToIndustry[code]) codeToIndustry[code] = mi.board;
  });
});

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
console.log("  映射:", mappedACodes.length, "只, 行业覆盖:", mappedACodes.filter(function(c){return codeToIndustry[c]}).length);
console.log("  美股:", usDatesSorted.length, "天");

// ─── 构造逐日截面 ───
console.log("构造逐日截面...");
// dailyCrossSections[dateIdx] = [{factor, ret, industry, logAmt}]
var dailyCS = [];
for (var di = 0; di < DATES_LONG.length; di++) dailyCS.push([]);

for (var ci = 0; ci < mappedACodes.length; ci++) {
  var aCode = mappedACodes[ci];
  var bar = BARS[aCode];
  if (!bar || !bar.c || bar.c.length !== DATES_LONG.length) continue;
  var closes = bar.c;
  // amount 不可用，用 volume 作市值代理
  var industry = codeToIndustry[aCode] || "__NONE__";
  var pairs = aToUs[aCode];

  for (var t = 1; t < closes.length; t++) {
    if (closes[t] == null || closes[t-1] == null || closes[t-1] === 0) continue;
    var aDateKey = DATES_LONG[t].replace(/-/g, "");
    var usDate = findPrevUsDate(aDateKey);
    if (!usDate) continue;
    var usCloses = usCloseByDate[usDate];
    if (!usCloses) continue;
    var usDI = usDatesSorted.indexOf(usDate);
    if (usDI <= 0) continue;
    var usPrevCloses = usCloseByDate[usDatesSorted[usDI - 1]];
    if (!usPrevCloses) continue;

    var s1Rets = [];
    pairs.forEach(function (p) {
      if (p.strength !== 1) return;
      var cur = usCloses[p.usCode], prev = usPrevCloses[p.usCode];
      if (cur != null && prev != null && prev > 0) s1Rets.push(cur / prev - 1);
    });
    if (s1Rets.length === 0) continue;
    var factor = s1Rets.reduce(function(a,b){return a+b},0) / s1Rets.length;

    // 1日收益
    var ret1 = closes[t] / closes[t-1] - 1;
    // 市值代理：用成交量对数（daily_bars_long 无 amount 字段，volume 与市值正相关）
    var logAmt = null;
    var vols = bar.v || null;
    if (vols && vols[t] != null && vols[t] > 0) logAmt = Math.log(vols[t]);

    dailyCS[t].push({ factor: factor, ret: ret1, industry: industry, logAmt: logAmt, code: aCode });
  }
}

// ─── 中性化函数 ───
function neutralize(values, groups) {
  var gs = {}, gc = {};
  for (var i = 0; i < values.length; i++) {
    var g = groups[i];
    if (!gs[g]) { gs[g] = 0; gc[g] = 0; }
    gs[g] += values[i]; gc[g]++;
  }
  var gm = {};
  for (var g in gs) gm[g] = gs[g] / gc[g];
  return values.map(function (v, i) { return v - gm[groups[i]]; });
}

// OLS 残差（y ~ x1 + x2 + ... + intercept）
function olsResidual(y, xs) {
  // xs = [[x1_0,x2_0,...], [x1_1,x2_1,...], ...]
  var n = y.length, k = xs[0].length + 1; // +1 for intercept
  // 构建 X = [1, x1, x2, ...]
  var XtX = [], Xty = [];
  for (var i = 0; i < k; i++) { XtX.push(new Array(k).fill(0)); Xty.push(0); }
  for (var i = 0; i < n; i++) {
    var row = [1].concat(xs[i]);
    for (var j = 0; j < k; j++) {
      Xty[j] += row[j] * y[i];
      for (var l = 0; l < k; l++) XtX[j][l] += row[j] * row[l];
    }
  }
  // 解 XtX * beta = Xty（高斯消元）
  var aug = [];
  for (var i = 0; i < k; i++) aug.push(XtX[i].concat([Xty[i]]));
  for (var col = 0; col < k; col++) {
    var maxRow = col;
    for (var row = col + 1; row < k; row++) if (Math.abs(aug[row][col]) > Math.abs(aug[maxRow][col])) maxRow = row;
    var tmp = aug[col]; aug[col] = aug[maxRow]; aug[maxRow] = tmp;
    if (Math.abs(aug[col][col]) < 1e-12) continue;
    for (var row = col + 1; row < k; row++) {
      var f = aug[row][col] / aug[col][col];
      for (var j = col; j <= k; j++) aug[row][j] -= f * aug[col][j];
    }
  }
  var beta = new Array(k).fill(0);
  for (var i = k - 1; i >= 0; i--) {
    if (Math.abs(aug[i][i]) < 1e-12) continue;
    beta[i] = aug[i][k];
    for (var j = i + 1; j < k; j++) beta[i] -= aug[i][j] * beta[j];
    beta[i] /= aug[i][i];
  }
  // 残差
  var resid = new Array(n);
  for (var i = 0; i < n; i++) {
    var row = [1].concat(xs[i]);
    var pred = 0;
    for (var j = 0; j < k; j++) pred += row[j] * beta[j];
    resid[i] = y[i] - pred;
  }
  return resid;
}

// Rank IC
function rankArray(arr) {
  var indexed = arr.map(function(v,i){return{v:v,i:i}});
  indexed.sort(function(a,b){return a.v-b.v});
  var ranks = new Array(arr.length);
  var i = 0;
  while (i < indexed.length) {
    var j = i;
    while (j < indexed.length && indexed[j].v === indexed[i].v) j++;
    var avg = (i+j-1)/2+1;
    for (var k=i;k<j;k++) ranks[indexed[k].i]=avg;
    i=j;
  }
  return ranks;
}
function spearman(x,y) {
  var n=x.length; if(n<5) return {ic:NaN,t:NaN};
  var rx=rankArray(x),ry=rankArray(y);
  var sxy=0,sx=0,sy=0,sx2=0,sy2=0;
  for(var i=0;i<n;i++){sxy+=rx[i]*ry[i];sx+=rx[i];sy+=ry[i];sx2+=rx[i]*rx[i];sy2+=ry[i]*ry[i]}
  var num=n*sxy-sx*sy, den=Math.sqrt((n*sx2-sx*sx)*(n*sy2-sy*sy));
  if(den===0) return {ic:0,t:0};
  var rho=num/den, r2=rho*rho;
  return {ic:rho, t:r2>=1?0:rho*Math.sqrt((n-2)/(1-r2))};
}

// ─── 逐日中性化 + 汇总 IC ───
console.log("\n=== 完整中性化 IC（逐日截面 OLS）===\n");

var modes = [
  { label: "原始", fn: function(cs) { return { f: cs.map(function(c){return c.factor}), r: cs.map(function(c){return c.ret}) }; } },
  { label: "行业中性化", fn: function(cs) {
    var f = neutralize(cs.map(function(c){return c.factor}), cs.map(function(c){return c.industry}));
    var r = neutralize(cs.map(function(c){return c.ret}), cs.map(function(c){return c.industry}));
    return { f: f, r: r };
  }},
  { label: "行业+市值中性化", fn: function(cs) {
    // 过滤掉无成交额的数据
    var valid = cs.filter(function(c){return c.logAmt!=null});
    if(valid.length<10) return {f:[],r:[]};
    var fArr = valid.map(function(c){return c.factor});
    var rArr = valid.map(function(c){return c.ret});
    var indArr = valid.map(function(c){return c.industry});
    var amtArr = valid.map(function(c){return c.logAmt});
    // 先行业去均值
    var fInd = neutralize(fArr, indArr);
    var rInd = neutralize(rArr, indArr);
    // 再对 logAmt 回归取残差
    var fRes = olsResidual(fInd, fInd.map(function(_,i){return [amtArr[i]]}));
    var rRes = olsResidual(rInd, rInd.map(function(_,i){return [amtArr[i]]}));
    return { f: fRes, r: rRes };
  }},
  { label: "行业+市值+市场beta中性化", fn: function(cs) {
    var valid = cs.filter(function(c){return c.logAmt!=null});
    if(valid.length<10) return {f:[],r:[]};
    // 市场均值收益
    var mktMean = valid.reduce(function(s,c){return s+c.ret},0) / valid.length;
    var fArr = valid.map(function(c){return c.factor});
    var rArr = valid.map(function(c){return c.ret});
    var indArr = valid.map(function(c){return c.industry});
    var amtArr = valid.map(function(c){return c.logAmt});
    // 行业去均值
    var fInd = neutralize(fArr, indArr);
    var rInd = neutralize(rArr, indArr);
    // OLS: y ~ logAmt + mktBeta
    var fRes = olsResidual(fInd, fInd.map(function(_,i){return [amtArr[i], mktMean]}));
    var rRes = olsResidual(rInd, rInd.map(function(_,i){return [amtArr[i], mktMean]}));
    return { f: fRes, r: rRes };
  }}
];

// 收集所有交易日的因子/收益
modes.forEach(function(mode) {
  var allF = [], allR = [];
  var daysUsed = 0;
  for (var di = 1; di < DATES_LONG.length; di++) {
    var cs = dailyCS[di];
    if (cs.length < 5) continue;
    var result = mode.fn(cs);
    if (result.f.length < 5) continue;
    allF = allF.concat(result.f);
    allR = allR.concat(result.r);
    daysUsed++;
  }
  if (allF.length < 10) { console.log(mode.label + ": 数据不足"); return; }
  var res = spearman(allF, allR);
  var mid = Math.floor(allF.length / 2);
  var h1 = spearman(allF.slice(0,mid), allR.slice(0,mid));
  var h2 = spearman(allF.slice(mid), allR.slice(mid));
  var same = (h1.ic>0&&h2.ic>0)||(h1.ic<0&&h2.ic<0) ? "✓" : "✗";
  console.log(mode.label + ":");
  console.log("  IC=" + res.ic.toFixed(4) + " t=" + res.t.toFixed(2) + " 半段=" + same +
    " (前=" + h1.ic.toFixed(4) + " 后=" + h2.ic.toFixed(4) + ") n=" + allF.length + " days=" + daysUsed);
});

console.log("\n完成。");
