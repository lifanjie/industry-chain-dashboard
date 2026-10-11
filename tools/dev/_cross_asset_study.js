#!/usr/bin/env node
/* _cross_asset_study.js — 隔夜美股联动因子 IC 研究（只读，一次性）
 * 验证"隔夜美股涨跌 → 次日A股对应标的超额"是否有预测力
 * 用法: node --max-old-space-size=4096 tools/dev/_cross_asset_study.js */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "data");

// ─── 1. 加载 A 股日线 ───
console.log("加载 A 股日线...");
const barsSrc = fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8");
const barsSb = {};
vm.createContext(barsSb);
vm.runInContext(barsSrc + ";this.DATES_LONG=DATES_LONG;this.DAILY_BARS_LONG=DAILY_BARS_LONG;", barsSb);
const DATES_LONG = barsSb.DATES_LONG;   // 640 个 YYYY-MM-DD
const BARS = barsSb.DAILY_BARS_LONG;    // { code: { c: [...], ... } }
const aCodes = Object.keys(BARS);
console.log(`  DATES_LONG: ${DATES_LONG.length} 天 (${DATES_LONG[0]} ~ ${DATES_LONG[DATES_LONG.length - 1]})`);
console.log(`  A 股数量: ${aCodes.length}`);

// ─── 2. 加载 usMap ───
console.log("加载 usMap...");
const usDataSrc = fs.readFileSync(path.join(DATA, "us_data.js"), "utf8");
const usSb = {};
vm.createContext(usSb);
vm.runInContext(usDataSrc + ";this.US_MAP=US_MAP;", usSb);
const usMap = usSb.US_MAP;

// 构建 A股 → [{ usCode, strength }] 映射
const aToUs = {};  // aCode → [{ usCode, strength }]
let pairCount = 0;
for (const [usCode, info] of Object.entries(usMap)) {
  for (const item of (info.items || [])) {
    const aCode = item[0];
    const strength = item[2];
    if (!aToUs[aCode]) aToUs[aCode] = [];
    aToUs[aCode].push({ usCode, strength });
    pairCount++;
  }
}
const mappedACodes = Object.keys(aToUs).filter(c => BARS[c]);
console.log(`  usMap: ${Object.keys(usMap).length} 只美股, ${pairCount} 条映射`);
console.log(`  映射覆盖: ${mappedACodes.length} 只 A 股有美股对应 (在日线中)`);

// ─── 3. 加载美股日K ───
console.log("加载美股日K...");
const crossDir = path.join(DATA, "cross_us");
const usFiles = fs.readdirSync(crossDir).filter(f => f.endsWith(".json")).sort();

// 日期格式转换: YYYY-MM-DD → YYYYMMDD
function dateToKey(d) { return d.replace(/-/g, ""); }

// 建立美股日期索引: { YYYYMMDD: { usCode: close } }
// 只加载需要的日期范围（DATES_LONG 前一天 ~ 最后一天）
// T-1 美股需要比 A 股早一天，所以从 DATES_LONG[0] 的前一个交易日开始
const firstAKey = dateToKey(DATES_LONG[0]);
const lastAKey = dateToKey(DATES_LONG[DATES_LONG.length - 1]);

// 收集所有涉及的美股代码
const neededUsCodes = new Set();
for (const pairs of Object.values(aToUs)) {
  for (const p of pairs) neededUsCodes.add(p.usCode);
}
// 加上指数
["usDJI", "usIXIC", "usINX", "usNDX"].forEach(c => neededUsCodes.add(c));

console.log(`  需要的美股代码: ${neededUsCodes.size}`);

// 加载所有 cross_us 文件（只保留需要的日期和代码）
const usCloseByDate = {};  // { YYYYMMDD: { usCode: close } }
let loadedFiles = 0;
for (const fname of usFiles) {
  const dateKey = fname.replace(".json", "");
  // 只需要 firstAKey 之前的几天 + DATES_LONG 范围内的
  // 为了 T-1，我们需要至少比 firstAKey 早一天的数据
  // 简单起见加载 >= 20240201 的所有文件
  if (dateKey < "20240201") continue;
  if (dateKey > lastAKey) continue;

  try {
    const raw = JSON.parse(fs.readFileSync(path.join(crossDir, fname), "utf8"));
    const stocks = raw.stocks || {};
    const entry = {};
    for (const code of neededUsCodes) {
      if (stocks[code] && stocks[code].c != null) {
        entry[code] = stocks[code].c;
      }
    }
    if (Object.keys(entry).length > 0) {
      usCloseByDate[dateKey] = entry;
      loadedFiles++;
    }
  } catch (e) { /* skip bad files */ }
}
console.log(`  加载美股文件: ${loadedFiles} 天`);

// ─── 4. 构建 A 股日期索引 ───
const aDateIdx = {};  // YYYY-MM-DD → index in DATES_LONG
DATES_LONG.forEach((d, i) => { aDateIdx[d] = i; });

// 对每个 A 股交易日，找到前一个美股交易日（T-1）
// 美股交易日 = cross_us 里有数据的日期
const usDatesSorted = Object.keys(usCloseByDate).sort();
const usDateSet = new Set(usDatesSorted);

function findPrevUsDate(aDateKey) {
  // aDateKey = YYYYMMDD, 找 < aDateKey 的最大美股日期
  // 二分查找
  let lo = 0, hi = usDatesSorted.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (usDatesSorted[mid] < aDateKey) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? usDatesSorted[best] : null;
}

// ─── 5. 构造因子 & 计算收益 ───
console.log("构造因子与收益矩阵...");

// 对于每只有映射的 A 股，在每个交易日 t：
//   factor = 对应美股 T-1 日的涨跌幅（如有多个对应，取等权均值）
//   ret_N = A 股 t+N-1 日累计收益（close[t+N-1]/close[t-1] - 1）

const periods = [1, 3, 5, 10];

// 数据结构: { strength: { period: { factors: [], returns: [] } } }
const buckets = {
  all: {},
  s1: {},
  s2: {}
};
for (const b of [buckets.all, buckets.s1, buckets.s2]) {
  for (const p of periods) {
    b[p] = { factors: [], returns: [] };
  }
}

let sampleDays = 0;
let sampleStocks = 0;
let totalObs = 0;

for (const aCode of mappedACodes) {
  const bar = BARS[aCode];
  if (!bar || !bar.c) continue;
  const closes = bar.c;
  const n = closes.length;
  if (n !== DATES_LONG.length) continue;  // 长度不对齐就跳过

  const pairs = aToUs[aCode];
  let stockUsed = false;

  for (let t = 1; t < n; t++) {
    const aDate = DATES_LONG[t];
    const aDateKey = dateToKey(aDate);
    const prevADate = DATES_LONG[t - 1];

    // A 股 T 日收益
    if (closes[t] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;

    // 找 T-1 的美股日期（即 A 股 T-1 日对应的美股前一交易日）
    // 实际上应该是：A 股 T 日的隔夜美股 = A 股 T-1 日当晚的美股收盘
    // 也就是美股日期 = A 股 T-1 日或之前最近的美股交易日
    const prevADateKey = dateToKey(prevADate);
    const usDate = findPrevUsDate(aDateKey);  // < aDateKey 的最大美股日期
    if (!usDate) continue;

    const usCloses = usCloseByDate[usDate];
    if (!usCloses) continue;

    // 计算因子值：对应美股 T-1 涨跌幅的等权均值
    // 需要美股 T-2 的收盘价来算涨跌幅
    const usDateIdx = usDatesSorted.indexOf(usDate);
    if (usDateIdx <= 0) continue;
    const usPrevDate = usDatesSorted[usDateIdx - 1];
    const usPrevCloses = usCloseByDate[usPrevDate];
    if (!usPrevCloses) continue;

    // 按 strength 分组计算因子
    const s1Factors = [];
    const s2Factors = [];

    for (const pair of pairs) {
      const cur = usCloses[pair.usCode];
      const prev = usPrevCloses[pair.usCode];
      if (cur == null || prev == null || prev === 0) continue;
      const ret = (cur / prev) - 1;
      if (pair.strength === 1) s1Factors.push(ret);
      else if (pair.strength === 2) s2Factors.push(ret);
    }

    // 全组因子（所有 strength）
    const allFactors = [...s1Factors, ...s2Factors];
    if (allFactors.length === 0) continue;

    const allFactor = allFactors.reduce((a, b) => a + b, 0) / allFactors.length;
    const s1Factor = s1Factors.length > 0 ? s1Factors.reduce((a, b) => a + b, 0) / s1Factors.length : null;
    const s2Factor = s2Factors.length > 0 ? s2Factors.reduce((a, b) => a + b, 0) / s2Factors.length : null;

    stockUsed = true;

    // 各期限收益
    for (const p of periods) {
      const endIdx = t + p - 1;
      if (endIdx >= n) continue;
      if (closes[endIdx] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;
      const fwdRet = (closes[endIdx] / closes[t - 1]) - 1;

      // all
      buckets.all[p].factors.push(allFactor);
      buckets.all[p].returns.push(fwdRet);

      // s1
      if (s1Factor != null) {
        buckets.s1[p].factors.push(s1Factor);
        buckets.s1[p].returns.push(fwdRet);
      }

      // s2
      if (s2Factor != null) {
        buckets.s2[p].factors.push(s2Factor);
        buckets.s2[p].returns.push(fwdRet);
      }
    }
  }
  if (stockUsed) sampleStocks++;
}

sampleDays = DATES_LONG.length;
totalObs = buckets.all[1].factors.length;

// ─── 6. Rank IC 计算 ───
function rankArray(arr) {
  const indexed = arr.map((v, i) => ({ v, i }));
  indexed.sort((a, b) => a.v - b.v);
  const ranks = new Array(arr.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j < indexed.length && indexed[j].v === indexed[i].v) j++;
    const avgRank = (i + j - 1) / 2 + 1;
    for (let k = i; k < j; k++) ranks[indexed[k].i] = avgRank;
    i = j;
  }
  return ranks;
}

function spearmanCorr(x, y) {
  const n = x.length;
  if (n < 5) return { ic: NaN, t: NaN };
  const rx = rankArray(x);
  const ry = rankArray(y);
  let sumXY = 0, sumX = 0, sumY = 0, sumX2 = 0, sumY2 = 0;
  for (let i = 0; i < n; i++) {
    sumXY += rx[i] * ry[i];
    sumX += rx[i];
    sumY += ry[i];
    sumX2 += rx[i] * rx[i];
    sumY2 += ry[i] * ry[i];
  }
  const num = n * sumXY - sumX * sumY;
  const den = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
  if (den === 0) return { ic: 0, t: 0 };
  const rho = num / den;
  // t = rho * sqrt((n-2)/(1-rho^2))
  const r2 = rho * rho;
  const tVal = r2 >= 1 ? 0 : rho * Math.sqrt((n - 2) / (1 - r2));
  return { ic: rho, t: tVal };
}

function computeICStats(factors, returns, period) {
  const n = factors.length;
  if (n < 10) return { ic: NaN, t: NaN, halfSame: "N/A", windows: 0, n: 0 };

  const { ic, t } = spearmanCorr(factors, returns);

  // 非重叠窗口数
  const windows = Math.floor(n / period);

  // 两半段 IC 是否同号
  const mid = Math.floor(n / 2);
  const h1 = spearmanCorr(factors.slice(0, mid), returns.slice(0, mid));
  const h2 = spearmanCorr(factors.slice(mid), returns.slice(mid));
  const halfSame = (h1.ic > 0 && h2.ic > 0) || (h1.ic < 0 && h2.ic < 0) ? "✓" : "✗";

  return { ic, t, halfSame, windows, n, h1ic: h1.ic, h2ic: h2.ic };
}

// ─── 7. 输出 ───
console.log("");
console.log("=== 隔夜美股联动因子 IC 研究 ===");
console.log(`样本：${sampleDays} 天 × ${sampleStocks} 只A股`);
console.log(`映射覆盖：${mappedACodes.length} 只A股有美股对应`);
console.log(`总观测数（1日）：${totalObs}`);
console.log("");

function printGroup(label, bucket) {
  console.log(`${label}：`);
  for (const p of periods) {
    const s = computeICStats(bucket[p].factors, bucket[p].returns, p);
    if (isNaN(s.ic)) {
      console.log(`  ${p}日  数据不足 (n=${s.n})`);
    } else {
      console.log(`  ${p}日 IC=${s.ic.toFixed(4)} t=${s.t.toFixed(2)} 半段=${s.halfSame} 窗口≈${s.windows} n=${s.n}`);
      console.log(`       前半IC=${s.h1ic.toFixed(4)} 后半IC=${s.h2ic.toFixed(4)}`);
    }
  }
  console.log("");
}

printGroup("全样本", buckets.all);
printGroup("strength=1（强联动）", buckets.s1);
printGroup("strength=2（弱联动）", buckets.s2);

// ─── 8. 补充统计 ───
console.log("=== 因子分布 ===");
for (const [label, bucket] of [["全样本", buckets.all], ["s1", buckets.s1], ["s2", buckets.s2]]) {
  const f = bucket[1].factors;
  if (f.length === 0) continue;
  const sorted = [...f].sort((a, b) => a - b);
  const mean = f.reduce((a, b) => a + b, 0) / f.length;
  const std = Math.sqrt(f.reduce((a, b) => a + (b - mean) ** 2, 0) / f.length);
  const p10 = sorted[Math.floor(sorted.length * 0.1)];
  const p50 = sorted[Math.floor(sorted.length * 0.5)];
  const p90 = sorted[Math.floor(sorted.length * 0.9)];
  console.log(`  ${label}: mean=${(mean * 100).toFixed(3)}% std=${(std * 100).toFixed(3)}% p10=${(p10 * 100).toFixed(2)}% p50=${(p50 * 100).toFixed(2)}% p90=${(p90 * 100).toFixed(2)}%`);
}

console.log("");
console.log("=== 结论提示 ===");
const s1_1d = computeICStats(buckets.s1[1].factors, buckets.s1[1].returns, 1);
if (!isNaN(s1_1d.ic)) {
  const absT = Math.abs(s1_1d.t);
  if (absT >= 3) {
    console.log(`strength=1 的 1日 IC t=${s1_1d.t.toFixed(2)}，|t|≥3，统计显著。`);
  } else if (absT >= 2) {
    console.log(`strength=1 的 1日 IC t=${s1_1d.t.toFixed(2)}，|t|≥2，边际显著。`);
  } else {
    console.log(`strength=1 的 1日 IC t=${s1_1d.t.toFixed(2)}，|t|<2，统计不显著。`);
  }
  if (s1_1d.halfSame === "✓") {
    console.log("  两半段同号，时序稳定性较好。");
  } else {
    console.log("  两半段异号，时序不稳定，需谨慎。");
  }
}

console.log("\n完成。");
