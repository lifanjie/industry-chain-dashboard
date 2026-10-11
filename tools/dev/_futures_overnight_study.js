#!/usr/bin/env node
/* _futures_overnight_study.js — 期货隔夜 → 次日A股开盘 因子IC研究（只读，一次性）
 * 验证"国内期货T-1日涨跌幅 → 次日对应A股收益"是否有预测力
 * 用法: node --max-old-space-size=4096 tools/dev/_futures_overnight_study.js */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const https = require("https");
const http = require("http");

const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "data");

// ─── 1. 加载 A 股日线 ───
console.log("=== 加载 A 股日线 ===");
const barsSrc = fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8");
const barsSb = {};
vm.createContext(barsSb);
vm.runInContext(barsSrc + ";this.DATES_LONG=DATES_LONG;this.DAILY_BARS_LONG=DAILY_BARS_LONG;", barsSb);
const DATES_LONG = barsSb.DATES_LONG;
const BARS = barsSb.DAILY_BARS_LONG;
const aCodes = Object.keys(BARS);
console.log(`  DATES_LONG: ${DATES_LONG.length} 天 (${DATES_LONG[0]} ~ ${DATES_LONG[DATES_LONG.length - 1]})`);
console.log(`  A 股数量: ${aCodes.length}`);

// ─── 2. 加载 futMap ───
console.log("\n=== 加载 futMap ===");
const futSrc = fs.readFileSync(path.join(DATA, "futures_data.js"), "utf8");
const futSb = {};
vm.createContext(futSb);
vm.runInContext(futSrc + ";this.FUT_MAP=FUT_MAP;", futSb);
const futMap = futSb.FUT_MAP;

// 分离国内(nf_)与海外(hf_)品种
const nfCodes = [];  // 国内期货代码
const hfCodes = [];  // 海外期货代码
for (const code of Object.keys(futMap)) {
  if (code.startsWith("nf_")) nfCodes.push(code);
  else if (code.startsWith("hf_")) hfCodes.push(code);
}
console.log(`  futMap 总品种: ${Object.keys(futMap).length}`);
console.log(`  国内期货(nf_): ${nfCodes.length} 个`);
console.log(`  海外期货(hf_): ${hfCodes.length} 个 (新浪可能不支持，将尝试后跳过)`);

// 构建 A股 → [{ futCode, strength }] 映射（仅国内期货）
const aToFut = {};  // aCode → [{ futCode, strength }]
let pairCount = 0;
for (const futCode of nfCodes) {
  const info = futMap[futCode];
  for (const item of (info.items || [])) {
    const aCode = item[0];
    const strength = item[2];
    if (!aToFut[aCode]) aToFut[aCode] = [];
    aToFut[aCode].push({ futCode, strength });
    pairCount++;
  }
}
const mappedACodes = Object.keys(aToFut).filter(c => BARS[c]);
console.log(`  国内期货映射: ${pairCount} 条, 覆盖 ${mappedACodes.length} 只A股(在日线中)`);

// ─── 3. 拉取期货日K ───
console.log("\n=== 拉取国内期货日K (新浪) ===");

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, {
      headers: {
        "Referer": "https://finance.sina.com.cn/",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      },
      timeout: 15000
    }, (res) => {
      let body = "";
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => resolve(body));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// JSONP 解析: 响应格式为 /*...*/ var t=([{...},...]);
// 字段: d=日期, o=open, h=high, l=low, c=close, v=volume
function parseJsonp(text) {
  // 去掉前导注释
  const cleaned = text.replace(/^\/\*.*?\*\//s, "").trim();
  const m = cleaned.match(/var\s+t=\((\[[\s\S]*\])\)\s*;?\s*$/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}

// 并发控制拉取
async function fetchAllFutures(codes) {
  const results = {};  // futSymbol → [{ day, open, high, low, close, volume }]
  const failed = [];
  const concurrency = 2;
  let idx = 0;

  async function worker() {
    while (idx < codes.length) {
      const i = idx++;
      const nfCode = codes[i];
      const symbol = nfCode.replace("nf_", "");
      const url = `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/InnerFuturesNewService.getDailyKLine?symbol=${symbol}&num=9999`;

      try {
        const text = await fetchUrl(url);
        const data = parseJsonp(text);
        if (!data || !Array.isArray(data) || data.length === 0) {
          failed.push({ code: nfCode, symbol, reason: "no data or parse fail" });
          continue;
        }
        // 新浪返回对象数组: [{ d, o, h, l, c, v }, ...]
        const parsed = data.map(row => ({
          day: row.d || row[0],
          open: parseFloat(row.o || row[1]),
          high: parseFloat(row.h || row[2]),
          low: parseFloat(row.l || row[3]),
          close: parseFloat(row.c || row[4]),
          volume: parseFloat(row.v || row[5]) || 0
        })).filter(r => r.day && !isNaN(r.close) && r.close > 0);

        if (parsed.length < 10) {
          failed.push({ code: nfCode, symbol, reason: `only ${parsed.length} bars` });
          continue;
        }
        results[nfCode] = parsed;
        process.stdout.write(`  ✓ ${symbol}: ${parsed.length} bars (${parsed[0].day}~${parsed[parsed.length - 1].day})\n`);
      } catch (e) {
        failed.push({ code: nfCode, symbol, reason: e.message });
      }
      await sleep(500);
    }
  }

  const workers = [];
  for (let w = 0; w < Math.min(concurrency, codes.length); w++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return { results, failed };
}

// 也尝试海外期货（预期大部分失败）
async function tryHfFutures(codes) {
  const results = {};
  const failed = [];
  for (const hfCode of codes) {
    const symbol = hfCode.replace("hf_", "");
    // 海外期货用 OuterFuturesNewService
    const url = `https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/OuterFuturesNewService.getDailyKLine?symbol=${symbol}&num=9999`;
    try {
      const text = await fetchUrl(url);
      const data = parseJsonp(text);
      if (!data || !Array.isArray(data) || data.length === 0) {
        failed.push({ code: hfCode, symbol, reason: "no match or empty" });
        continue;
      }
      const parsed = data.map(row => ({
        day: row.d || row[0],
        close: parseFloat(row.c || row[4])
      })).filter(r => r.day && !isNaN(r.close) && r.close > 0);
      if (parsed.length < 10) {
        failed.push({ code: hfCode, symbol, reason: `only ${parsed.length} bars` });
        continue;
      }
      results[hfCode] = parsed;
      process.stdout.write(`  ✓ [海外] ${symbol}: ${parsed.length} bars\n`);
    } catch (e) {
      failed.push({ code: hfCode, symbol, reason: e.message });
    }
    await sleep(500);
  }
  return { results, failed };
}

(async () => {
  // 拉国内期货
  const { results: nfData, failed: nfFailed } = await fetchAllFutures(nfCodes);
  console.log(`\n  国内期货拉取完成: 成功 ${Object.keys(nfData).length}, 失败 ${nfFailed.length}`);
  if (nfFailed.length > 0) {
    console.log("  失败明细:");
    for (const f of nfFailed) console.log(`    ${f.symbol} (${f.code}): ${f.reason}`);
  }

  // 尝试海外期货
  console.log("\n  尝试海外期货...");
  const { results: hfData, failed: hfFailed } = await tryHfFutures(hfCodes);
  console.log(`  海外期货: 成功 ${Object.keys(hfData).length}, 失败/跳过 ${hfFailed.length}`);
  if (hfFailed.length > 0 && hfFailed.length <= 10) {
    for (const f of hfFailed) console.log(`    ${f.symbol} (${f.code}): ${f.reason}`);
  } else if (hfFailed.length > 10) {
    console.log(`    (仅列前10条) ${hfFailed.slice(0, 10).map(f => f.symbol).join(", ")}...`);
  }

  // 合并所有可用期货数据
  const allFutData = { ...nfData, ...hfData };
  const usableFutCodes = Object.keys(allFutData);

  // 重建映射（只保留有数据的期货品种）
  const aToFutFiltered = {};
  for (const aCode of mappedACodes) {
    const pairs = aToFut[aCode].filter(p => allFutData[p.futCode]);
    // 也加入海外映射（如果海外有数据且该A股有hf映射）
    const origPairs = futMapEntriesForA(aCode, futMap);
    for (const p of origPairs) {
      if (p.futCode.startsWith("hf_") && allFutData[p.futCode]) {
        if (!pairs.find(pp => pp.futCode === p.futCode)) pairs.push(p);
      }
    }
    if (pairs.length > 0) aToFutFiltered[aCode] = pairs;
  }
  const finalMappedCodes = Object.keys(aToFutFiltered);
  console.log(`\n  最终可用映射: ${finalMappedCodes.length} 只A股有期货数据对应`);

  // ─── 4. 构建期货日期索引 ───
  // 对每个期货品种，建立 { YYYY-MM-DD → close } 的查找表
  const futCloseByDay = {};  // futCode → { "YYYY-MM-DD": close }
  for (const [futCode, bars] of Object.entries(allFutData)) {
    const map = {};
    for (const b of bars) map[b.day] = b.close;
    futCloseByDay[futCode] = map;
  }

  // 收集所有期货交易日并排序
  const futDateSet = new Set();
  for (const bars of Object.values(allFutData)) {
    for (const b of bars) futDateSet.add(b.day);
  }
  const futDatesSorted = [...futDateSet].sort();

  // ─── 5. 构造因子 & 计算收益 ───
  console.log("\n=== 构造因子与收益矩阵 ===");

  const periods = [1, 3, 5, 10];
  const buckets = { all: {}, s1: {}, s2: {} };
  for (const b of [buckets.all, buckets.s1, buckets.s2]) {
    for (const p of periods) b[p] = { factors: [], returns: [] };
  }

  // A 股日期索引
  const aDateIdx = {};
  DATES_LONG.forEach((d, i) => { aDateIdx[d] = i; });

  // 对每个A股交易日t，找前一个期货交易日作为T-1
  function findPrevFutDate(aDate) {
    // 二分查找 < aDate 的最大期货日期
    let lo = 0, hi = futDatesSorted.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (futDatesSorted[mid] < aDate) { best = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return best >= 0 ? futDatesSorted[best] : null;
  }

  // 找到期货日期的前一个期货日（用于算涨跌幅）
  function findPrevFutDateOf(futDate) {
    const idx = futDatesSorted.indexOf(futDate);
    return idx > 0 ? futDatesSorted[idx - 1] : null;
  }

  let sampleStocks = 0;
  let totalObs = 0;

  for (const aCode of finalMappedCodes) {
    const bar = BARS[aCode];
    if (!bar || !bar.c) continue;
    const closes = bar.c;
    const n = closes.length;
    if (n !== DATES_LONG.length) continue;

    const pairs = aToFutFiltered[aCode];
    let stockUsed = false;

    for (let t = 1; t < n; t++) {
      const aDate = DATES_LONG[t];
      if (closes[t] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;

      // 找 T-1 期货日（< aDate 的最大期货交易日）
      const prevFutDate = findPrevFutDate(aDate);
      if (!prevFutDate) continue;

      // 找 T-2 期货日（用于算期货涨跌幅）
      const prevPrevFutDate = findPrevFutDateOf(prevFutDate);
      if (!prevPrevFutDate) continue;

      // 按 strength 分组计算因子
      const s1Factors = [];
      const s2Factors = [];

      for (const pair of pairs) {
        const futCloses = futCloseByDay[pair.futCode];
        if (!futCloses) continue;
        const cur = futCloses[prevFutDate];
        const prev = futCloses[prevPrevFutDate];
        if (cur == null || prev == null || prev === 0) continue;
        const ret = (cur / prev) - 1;
        if (pair.strength === 1) s1Factors.push(ret);
        else if (pair.strength === 2) s2Factors.push(ret);
      }

      const allFactors = [...s1Factors, ...s2Factors];
      if (allFactors.length === 0) continue;

      const allFactor = allFactors.reduce((a, b) => a + b, 0) / allFactors.length;
      const s1Factor = s1Factors.length > 0 ? s1Factors.reduce((a, b) => a + b, 0) / s1Factors.length : null;
      const s2Factor = s2Factors.length > 0 ? s2Factors.reduce((a, b) => a + b, 0) / s2Factors.length : null;

      stockUsed = true;

      // A股 T 日收益 = close[t] / close[t-1] - 1
      const aRet1 = (closes[t] / closes[t - 1]) - 1;

      for (const p of periods) {
        const endIdx = t + p - 1;
        if (endIdx >= n) continue;
        if (closes[endIdx] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;
        const fwdRet = (closes[endIdx] / closes[t - 1]) - 1;

        buckets.all[p].factors.push(allFactor);
        buckets.all[p].returns.push(fwdRet);

        if (s1Factor != null) {
          buckets.s1[p].factors.push(s1Factor);
          buckets.s1[p].returns.push(fwdRet);
        }
        if (s2Factor != null) {
          buckets.s2[p].factors.push(s2Factor);
          buckets.s2[p].returns.push(fwdRet);
        }
      }
    }
    if (stockUsed) sampleStocks++;
  }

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
    const r2 = rho * rho;
    const tVal = r2 >= 1 ? 0 : rho * Math.sqrt((n - 2) / (1 - r2));
    return { ic: rho, t: tVal };
  }

  function computeICStats(factors, returns, period) {
    const n = factors.length;
    if (n < 10) return { ic: NaN, t: NaN, halfSame: "N/A", windows: 0, n: 0, h1ic: NaN, h2ic: NaN };
    const { ic, t } = spearmanCorr(factors, returns);
    const windows = Math.floor(n / period);
    const mid = Math.floor(n / 2);
    const h1 = spearmanCorr(factors.slice(0, mid), returns.slice(0, mid));
    const h2 = spearmanCorr(factors.slice(mid), returns.slice(mid));
    const halfSame = (h1.ic > 0 && h2.ic > 0) || (h1.ic < 0 && h2.ic < 0) ? "✓" : "✗";
    return { ic, t, halfSame, windows, n, h1ic: h1.ic, h2ic: h2.ic };
  }

  // ─── 7. 输出 ───
  console.log("");
  console.log("========================================");
  console.log("=== 期货隔夜 → 次日A股 因子 IC 研究 ===");
  console.log("========================================");
  console.log(`样本：${DATES_LONG.length} 天 × ${sampleStocks} 只A股`);
  console.log(`可用期货品种: ${usableFutCodes.length} 个 (国内 ${Object.keys(nfData).length} + 海外 ${Object.keys(hfData).length})`);
  console.log(`映射覆盖：${finalMappedCodes.length} 只A股有期货对应`);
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
    if (f.length === 0) { console.log(`  ${label}: 无数据`); continue; }
    const sorted = [...f].sort((a, b) => a - b);
    const mean = f.reduce((a, b) => a + b, 0) / f.length;
    const std = Math.sqrt(f.reduce((a, b) => a + (b - mean) ** 2, 0) / f.length);
    const p10 = sorted[Math.floor(sorted.length * 0.1)];
    const p50 = sorted[Math.floor(sorted.length * 0.5)];
    const p90 = sorted[Math.floor(sorted.length * 0.9)];
    console.log(`  ${label}: mean=${(mean * 100).toFixed(3)}% std=${(std * 100).toFixed(3)}% p10=${(p10 * 100).toFixed(2)}% p50=${(p50 * 100).toFixed(2)}% p90=${(p90 * 100).toFixed(2)}%`);
  }

  // ─── 9. 按期货品种分组看 IC ───
  console.log("\n=== 分品种 IC（1日，全strength） ===");
  const byFut = {};
  for (const aCode of finalMappedCodes) {
    const bar = BARS[aCode];
    if (!bar || !bar.c) continue;
    const closes = bar.c;
    const n = closes.length;
    if (n !== DATES_LONG.length) continue;
    const pairs = aToFutFiltered[aCode];

    for (let t = 1; t < n; t++) {
      const aDate = DATES_LONG[t];
      if (closes[t] == null || closes[t - 1] == null || closes[t - 1] === 0) continue;
      const prevFutDate = findPrevFutDate(aDate);
      if (!prevFutDate) continue;
      const prevPrevFutDate = findPrevFutDateOf(prevFutDate);
      if (!prevPrevFutDate) continue;

      const aRet = (closes[t] / closes[t - 1]) - 1;

      for (const pair of pairs) {
        const futCloses = futCloseByDay[pair.futCode];
        if (!futCloses) continue;
        const cur = futCloses[prevFutDate];
        const prev = futCloses[prevPrevFutDate];
        if (cur == null || prev == null || prev === 0) continue;
        const futRet = (cur / prev) - 1;
        if (!byFut[pair.futCode]) byFut[pair.futCode] = { factors: [], returns: [] };
        byFut[pair.futCode].factors.push(futRet);
        byFut[pair.futCode].returns.push(aRet);
      }
    }
  }

  const futICRows = [];
  for (const [futCode, data] of Object.entries(byFut)) {
    const s = computeICStats(data.factors, data.returns, 1);
    if (!isNaN(s.ic)) {
      const name = getFutName(futCode, futMap);
      futICRows.push({ futCode, name, ic: s.ic, t: s.t, n: s.n, halfSame: s.halfSame });
    }
  }
  futICRows.sort((a, b) => Math.abs(b.t) - Math.abs(a.t));
  console.log(`  ${"品种".padEnd(12)} ${"代码".padEnd(10)} IC       t值     n      半段`);
  for (const r of futICRows.slice(0, 20)) {
    console.log(`  ${(r.name || "").padEnd(12)} ${r.futCode.padEnd(10)} ${r.ic.toFixed(4)}  ${r.t.toFixed(2).padStart(7)}  ${String(r.n).padStart(6)}  ${r.halfSame}`);
  }

  // ─── 10. 结论提示 ───
  console.log("\n=== 结论提示 ===");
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

  const all_1d = computeICStats(buckets.all[1].factors, buckets.all[1].returns, 1);
  if (!isNaN(all_1d.ic)) {
    console.log(`全样本 1日 IC=${all_1d.ic.toFixed(4)} t=${all_1d.t.toFixed(2)}`);
  }

  // 覆盖率检查
  const coverageRatio = finalMappedCodes.length / aCodes.length;
  console.log(`\n映射覆盖率: ${finalMappedCodes.length}/${aCodes.length} = ${(coverageRatio * 100).toFixed(1)}%`);
  if (coverageRatio < 0.1) {
    console.log("⚠️ 覆盖率低于10%，因子适用范围有限。");
  }

  console.log("\n完成。");
})();

// ─── 辅助函数 ───
function futMapEntriesForA(aCode, futMap) {
  const result = [];
  for (const [futCode, info] of Object.entries(futMap)) {
    for (const item of (info.items || [])) {
      if (item[0] === aCode) {
        result.push({ futCode, strength: item[2] });
      }
    }
  }
  return result;
}

function getFutName(code, futMap) {
  // FUT_DEFAULT 里有中文名，但这里简单从分组推断
  const info = futMap[code];
  if (!info) return code;
  // 用代码本身做简短名
  const sym = code.replace(/^[nh]f_/, "").replace(/\d+$/, "");
  const groupMap = {
    energy: "能源", metal: "有色", black: "黑色", chem: "化工",
    new: "新能源", agri: "农产品", idx: "股指"
  };
  return (groupMap[info.p] || info.p || "") + sym;
}
