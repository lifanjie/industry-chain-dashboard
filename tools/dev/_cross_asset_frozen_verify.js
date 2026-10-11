#!/usr/bin/env node
/* _cross_asset_frozen_verify.js — usOvernightRet frozenAt=2026-08-01 真新样本复核
 *
 * 训练段: 2024-02-19 ~ 2026-07-31 (596天)
 * 新样本: 2026-08-03 ~ 2026-10-09 (44天) ← 纯新样本，frozenAt之后
 *
 * 判据（gate_candidates CRITERIA）：
 *   ① Rank IC > 0  ② 非重叠窗口 ≥ 12  ③ 两半段同号  ④ |t| ≥ 2
 *
 * 用法: node --max-old-space-size=4096 tools/dev/_cross_asset_frozen_verify.js
 */
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm");
var ROOT = path.resolve(__dirname, "../.."), DATA = path.join(ROOT, "data");
var FROZEN_AT = "2026-08-01";

console.log("=== usOvernightRet frozenAt=" + FROZEN_AT + " 真新样本复核 ===\n");

// 加载数据
var barsSrc = fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8");
var barsSb = {}; vm.createContext(barsSb);
vm.runInContext(barsSrc + ";this.D=DATES_LONG;this.B=DAILY_BARS_LONG;", barsSb);
var DATES = barsSb.D, BARS = barsSb.B;

var usSrc = fs.readFileSync(path.join(DATA, "us_data.js"), "utf8");
var usSb = {}; vm.createContext(usSb);
vm.runInContext(usSrc + ";this.M=US_MAP;", usSb);
var usMap = usSb.M;

var aToUs = {};
for (var uc in usMap) (usMap[uc].items || []).forEach(function (it) {
  if (!aToUs[it[0]]) aToUs[it[0]] = [];
  aToUs[it[0]].push({ usCode: uc, strength: it[2] });
});
var mapped = Object.keys(aToUs).filter(function (c) { return BARS[c]; });

// 美股日K
var crossDir = path.join(DATA, "cross_us");
var usClose = {};
var needed = new Set();
Object.values(aToUs).forEach(function (ps) { ps.forEach(function (p) { needed.add(p.usCode); }); });
var lastKey = DATES[DATES.length - 1].replace(/-/g, "");
fs.readdirSync(crossDir).filter(function (f) { return f.endsWith(".json"); }).forEach(function (f) {
  var dk = f.replace(".json", "");
  if (dk < "20240201" || dk > lastKey) return;
  try {
    var r = JSON.parse(fs.readFileSync(path.join(crossDir, f), "utf8"));
    var e = {};
    needed.forEach(function (c) { if (r.stocks && r.stocks[c] && r.stocks[c].c != null) e[c] = r.stocks[c].c; });
    if (Object.keys(e).length) usClose[dk] = e;
  } catch (x) {}
});
var usDates = Object.keys(usClose).sort();
function prevUs(ak) {
  var lo = 0, hi = usDates.length - 1, best = -1;
  while (lo <= hi) { var m = (lo + hi) >> 1; if (usDates[m] < ak) { best = m; lo = m + 1; } else hi = m - 1; }
  return best >= 0 ? usDates[best] : null;
}

console.log("A股:", Object.keys(BARS).length, "只,", DATES.length, "天");
console.log("映射:", mapped.length, "只, 美股:", usDates.length, "天");

// 划分
var frozenKey = FROZEN_AT.replace(/-/g, "");
var newSampleDates = DATES.filter(function (d) { return d >= FROZEN_AT; });
console.log("\n训练段:", DATES[0], "~", DATES.filter(function(d){return d<FROZEN_AT}).pop());
console.log("新样本:", newSampleDates[0], "~", newSampleDates[newSampleDates.length-1], "(" + newSampleDates.length + "天)");

// 构造因子+收益（仅新样本段）
var periods = [1, 3, 5, 10];
var data = {};
periods.forEach(function (p) { data[p] = { f: [], r: [] }; });

mapped.forEach(function (aCode) {
  var bar = BARS[aCode];
  if (!bar || !bar.c || bar.c.length !== DATES.length) return;
  var c = bar.c, pairs = aToUs[aCode];

  for (var t = 1; t < DATES.length; t++) {
    if (DATES[t] < FROZEN_AT) continue; // 只取新样本
    if (c[t] == null || c[t-1] == null || c[t-1] === 0) continue;
    var ak = DATES[t].replace(/-/g, "");
    var ud = prevUs(ak);
    if (!ud) continue;
    var uc = usClose[ud];
    if (!uc) continue;
    var udi = usDates.indexOf(ud);
    if (udi <= 0) continue;
    var upc = usClose[usDates[udi - 1]];
    if (!upc) continue;

    var s1 = [];
    pairs.forEach(function (p) {
      if (p.strength !== 1) return;
      var cur = uc[p.usCode], prev = upc[p.usCode];
      if (cur != null && prev != null && prev > 0) s1.push(cur / prev - 1);
    });
    if (!s1.length) continue;
    var factor = s1.reduce(function (a, b) { return a + b; }, 0) / s1.length;

    periods.forEach(function (p) {
      var ei = t + p - 1;
      if (ei >= c.length || c[ei] == null || c[t-1] == null || c[t-1] === 0) return;
      data[p].f.push(factor);
      data[p].r.push(c[ei] / c[t-1] - 1);
    });
  }
});

// Rank IC
function rankArr(a) {
  var idx = a.map(function (v, i) { return { v: v, i: i }; });
  idx.sort(function (a, b) { return a.v - b.v; });
  var r = new Array(a.length), i = 0;
  while (i < idx.length) {
    var j = i; while (j < idx.length && idx[j].v === idx[i].v) j++;
    var avg = (i + j - 1) / 2 + 1;
    for (var k = i; k < j; k++) r[idx[k].i] = avg;
    i = j;
  }
  return r;
}
function sp(x, y) {
  var n = x.length; if (n < 5) return { ic: NaN, t: NaN };
  var rx = rankArr(x), ry = rankArr(y);
  var sxy = 0, sx = 0, sy = 0, sx2 = 0, sy2 = 0;
  for (var i = 0; i < n; i++) { sxy += rx[i]*ry[i]; sx += rx[i]; sy += ry[i]; sx2 += rx[i]*rx[i]; sy2 += ry[i]*ry[i]; }
  var num = n*sxy - sx*sy, den = Math.sqrt((n*sx2-sx*sx)*(n*sy2-sy*sy));
  if (den === 0) return { ic: 0, t: 0 };
  var rho = num/den, r2 = rho*rho;
  return { ic: rho, t: r2 >= 1 ? 0 : rho * Math.sqrt((n-2)/(1-r2)) };
}

// 输出
console.log("\n=== 新样本复核结果（strength=1, frozenAt=" + FROZEN_AT + "）===\n");

var passCount = 0, totalTests = 0;
periods.forEach(function (p) {
  var n = data[p].f.length;
  var windows = Math.floor(n / p);
  var res = sp(data[p].f, data[p].r);
  var mid = Math.floor(n / 2);
  var h1 = sp(data[p].f.slice(0, mid), data[p].r.slice(0, mid));
  var h2 = sp(data[p].f.slice(mid), data[p].r.slice(mid));
  var same = (h1.ic > 0 && h2.ic > 0) || (h1.ic < 0 && h2.ic < 0) ? "✓" : "✗";

  console.log(p + "日: IC=" + (isNaN(res.ic) ? "N/A" : res.ic.toFixed(4)) +
    " t=" + (isNaN(res.t) ? "N/A" : res.t.toFixed(2)) +
    " n=" + n + " 窗口=" + windows + " 半段=" + same);
  if (!isNaN(h1.ic)) console.log("     前半IC=" + h1.ic.toFixed(4) + " 后半IC=" + h2.ic.toFixed(4));

  // 判据
  var checks = [], allOk = true;
  totalTests++;
  if (res.ic > 0) checks.push("✓IC>0"); else { checks.push("✗IC≤0"); allOk = false; }
  if (windows >= 12) checks.push("✓窗口≥12"); else { checks.push("⚠窗口" + windows + "<12"); allOk = false; }
  if (same === "✓") checks.push("✓半段同号"); else { checks.push("✗半段异号"); allOk = false; }
  if (Math.abs(res.t) >= 2) checks.push("✓|t|≥2"); else { checks.push("✗|t|<2"); allOk = false; }
  if (allOk) passCount++;
  console.log("  判据: " + checks.join(" "));
  console.log("");
});

console.log("=== 裁决 ===");
console.log("通过: " + passCount + "/" + totalTests + " 个期限");
if (passCount >= 2) {
  console.log("✓ 至少2个期限全通过 → 因子在新样本上有效，可扩展到 extraFactors");
} else if (passCount >= 1) {
  console.log("△ 部分通过 → 需更多新样本确认");
} else {
  console.log("✗ 未通过 → 因子在新样本上失效");
}
console.log("\n完成。");
