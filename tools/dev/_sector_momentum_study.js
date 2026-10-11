#!/usr/bin/env node
/* _sector_momentum_study.js — 板块动量因子 IC 研究（只读）
 * 
 * 因子：某只A股所属板块过去5日涨幅
 * 收益：1/3/5/10日前瞻收益
 * IC：Rank IC (Spearman)
 * 
 * 映射路径：presets.js (chain→stocks) → sectors_data.js chainMatch (chain→board name)
 *          → boards (name→code) → sector_klines/YYYYMMDD.json (code→OHLCV)
 * 
 * ⚠ 覆盖率预警：chainMatch 35条链中仅4条映射到行业板块（有K线数据），
 *    其余31条映射到概念板块（sector_klines 不含概念板块K线）。
 */

"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const DATA = path.join(__dirname, "..", "..", "data");

// ─── 1. Load presets.js via vm (no module.exports) ───
function loadPresets() {
  const src = fs.readFileSync(path.join(DATA, "presets.js"), "utf8");
  const sb = vm.createContext({});
  vm.runInContext(src + `
    this.__result = {};
    for (const k of Object.keys(PRESETS)) {
      this.__result[k] = PRESETS[k].stocks.map(s => ({ code: s.code, name: s.name, seg: s.seg }));
    }
  `, sb);
  return sb.__result;
}

// ─── 2. Load sectors_data.js ───
function loadSectorsData() {
  const m = require(path.join(DATA, "sectors_data.js"));
  return m.SECTORS;
}

// ─── 3. Load daily_bars_long.js ───
function loadDailyBars() {
  const src = fs.readFileSync(path.join(DATA, "daily_bars_long.js"), "utf8");
  const sb = vm.createContext({});
  vm.runInContext(src + `
    this.__dates = DATES_LONG;
    this.__bars = DAILY_BARS_LONG;
    this.__meta = BARS_META_LONG;
  `, sb);
  return { dates: sb.__dates, bars: sb.__bars, meta: sb.__meta };
}

// ─── 4. Load all sector klines ───
function loadSectorKlines() {
  const dir = path.join(DATA, "sector_klines");
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort();
  const result = {}; // date -> { ptCode -> close }
  let count = 0;
  for (const f of files) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      const dateStr = d.date; // YYYYMMDD
      const closes = {};
      for (const [code, bar] of Object.entries(d.sectors)) {
        closes[code] = bar.c;
      }
      result[dateStr] = closes;
      count++;
    } catch (e) {
      // skip bad files
    }
  }
  console.log(`Loaded ${count} sector kline files`);
  return result;
}

// ─── 5. Build mappings ───
function buildMappings(presets, sectors) {
  // board name → code (from industry boards only, since klines only have those)
  const nameToCode = {};
  for (const b of sectors.boards.industry) {
    nameToCode[b.name] = b.code;
  }
  // Also add concept boards for completeness (but they won't have kline data)
  for (const b of sectors.boards.concept) {
    if (!nameToCode[b.name]) nameToCode[b.name] = b.code;
  }

  const cm = sectors.chainMatch || {};

  // chain → sector pt code (only if it maps to an industry board with kline data)
  const chainToSectorCode = {};
  const industryNames = new Set(sectors.boards.industry.map(b => b.name));
  for (const [chain, info] of Object.entries(cm)) {
    if (chain === "__unmatched") continue;
    if (industryNames.has(info.board)) {
      chainToSectorCode[chain] = nameToCode[info.board];
    }
  }

  // code → sector pt code (via first matching chain that has industry mapping)
  const codeToSectorCode = {};
  const codeToChain = {};
  for (const [chain, stocks] of Object.entries(presets)) {
    const sectorCode = chainToSectorCode[chain];
    if (!sectorCode) continue;
    for (const st of stocks) {
      if (!codeToSectorCode[st.code]) {
        codeToSectorCode[st.code] = sectorCode;
        codeToChain[st.code] = chain;
      }
    }
  }

  return { chainToSectorCode, codeToSectorCode, codeToChain, nameToCode, industryNames };
}

// ─── 6. Compute factor & returns, then IC ───
function computeIC(dates, bars, sectorKlines, codeToSectorCode, lookback, horizons) {
  // Build date index: YYYY-MM-DD → YYYYMMDD
  const dateToKey = {};
  for (let i = 0; i < dates.length; i++) {
    dateToKey[dates[i]] = dates[i].replace(/-/g, "");
  }

  // For each horizon, collect (factor, return) pairs across all dates and stocks
  const results = {};
  for (const h of horizons) {
    results[h] = { factors: [], returns: [] };
  }

  const allCodes = Object.keys(bars);
  const nDates = dates.length;
  let totalPairs = 0;
  let nullFactor = 0;

  // Iterate over dates where we can compute factor (need T-lookback) and return (need T+horizon)
  const maxHorizon = Math.max(...horizons);
  for (let t = lookback; t < nDates - maxHorizon; t++) {
    const dateKey = dateToKey[dates[t]];
    const sectorCloses = sectorKlines[dateKey];
    if (!sectorCloses) continue;

    const dateKeyLag = dateToKey[dates[t - lookback]];
    const sectorClosesLag = sectorKlines[dateKeyLag];
    if (!sectorClosesLag) continue;

    for (const code of allCodes) {
      const sectorCode = codeToSectorCode[code];
      if (!sectorCode) { nullFactor++; continue; }

      const cNow = sectorCloses[sectorCode];
      const cLag = sectorClosesLag[sectorCode];
      if (cNow == null || cLag == null || cLag === 0) continue;

      const factor = (cNow / cLag - 1) * 100; // percentage

      const barData = bars[code];
      if (!barData || !barData.c) continue;
      const closes = barData.c;

      for (const h of horizons) {
        const tFuture = t + h;
        if (tFuture >= nDates) continue;
        const cT = closes[t];
        const cFuture = closes[tFuture];
        if (cT == null || cFuture == null || cT === 0) continue;

        const ret = (cFuture / cT - 1) * 100;
        results[h].factors.push(factor);
        results[h].returns.push(ret);
        totalPairs++;
      }
    }
  }

  return { results, totalPairs, nullFactor };
}

// ─── 7. Rank IC (Spearman) ───
function rankArray(arr) {
  const indexed = arr.map((v, i) => ({ v, i }));
  indexed.sort((a, b) => a.v - b.v);
  const ranks = new Float64Array(arr.length);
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
  if (n < 3) return NaN;
  const rx = rankArray(x);
  const ry = rankArray(y);
  
  let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0, sumY2 = 0;
  for (let i = 0; i < n; i++) {
    sumX += rx[i]; sumY += ry[i];
    sumXY += rx[i] * ry[i];
    sumX2 += rx[i] * rx[i]; sumY2 += ry[i] * ry[i];
  }
  const num = n * sumXY - sumX * sumY;
  const den = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
  return den === 0 ? 0 : num / den;
}

function tStat(ic, n) {
  if (n < 3 || Math.abs(ic) >= 1) return NaN;
  return ic * Math.sqrt((n - 2) / (1 - ic * ic));
}

// ─── 8. Split-half stability ───
function splitHalfIC(factors, returns) {
  const n = factors.length;
  const mid = Math.floor(n / 2);
  const ic1 = spearmanCorr(factors.slice(0, mid), returns.slice(0, mid));
  const ic2 = spearmanCorr(factors.slice(mid), returns.slice(mid));
  return { firstHalf: ic1, secondHalf: ic2, sameSign: (ic1 * ic2) > 0 };
}

// ─── Main ───
function main() {
  console.log("=== 板块动量因子 IC 研究 ===\n");

  console.log("[1/5] Loading presets.js ...");
  const presets = loadPresets();
  const totalChains = Object.keys(presets).length;
  const totalStocks = Object.values(presets).reduce((s, arr) => s + arr.length, 0);
  const uniqueCodes = new Set();
  for (const arr of Object.values(presets)) for (const s of arr) uniqueCodes.add(s.code);
  console.log(`  Chains: ${totalChains}, Total entries: ${totalStocks}, Unique codes: ${uniqueCodes.size}`);

  console.log("[2/5] Loading sectors_data.js ...");
  const sectors = loadSectorsData();
  const cm = sectors.chainMatch || {};
  console.log(`  chainMatch entries: ${Object.keys(cm).length}`);

  console.log("[3/5] Loading daily_bars_long.js ...");
  const { dates, bars, meta } = loadDailyBars();
  console.log(`  Dates: ${dates.length} (${dates[0]} ~ ${dates[dates.length-1]}), Codes: ${Object.keys(bars).length}`);

  console.log("[4/5] Loading sector klines ...");
  const sectorKlines = loadSectorKlines();

  console.log("[5/5] Building mappings & computing IC ...\n");
  const { chainToSectorCode, codeToSectorCode, codeToChain, industryNames } = buildMappings(presets, sectors);

  // Coverage report
  console.log("--- 映射覆盖率 ---");
  console.log(`chainMatch 总链数: ${Object.keys(cm).length - 1} (排除 __unmatched)`);
  console.log(`映射到行业板块的链: ${Object.keys(chainToSectorCode).length}`);
  for (const [chain, code] of Object.entries(chainToSectorCode)) {
    const name = sectors.boards.industry.find(b => b.code === code)?.name || "?";
    console.log(`  ${chain} → ${name} (${code})`);
  }
  const mappedStocks = Object.keys(codeToSectorCode).length;
  const coverage = (mappedStocks / uniqueCodes.size * 100).toFixed(1);
  console.log(`\n可映射股票: ${mappedStocks} / ${uniqueCodes.size} (${coverage}%)`);
  
  if (parseFloat(coverage) < 50) {
    console.log("\n⚠️  覆盖率 < 50%！大部分产业链映射到概念板块，而 sector_klines 仅含31个行业板块指数。");
    console.log("   以下链未映射到行业板块（无K线数据）：");
    for (const chain of Object.keys(cm)) {
      if (chain === "__unmatched") continue;
      if (!chainToSectorCode[chain]) {
        console.log(`   - ${chain} → ${cm[chain].board} (概念板块)`);
      }
    }
  }

  // Compute IC
  const LOOKBACK = 5;
  const HORIZONS = [1, 3, 5, 10];
  const { results, totalPairs, nullFactor } = computeIC(dates, bars, sectorKlines, codeToSectorCode, LOOKBACK, HORIZONS);

  console.log(`\n--- IC 计算参数 ---`);
  console.log(`因子回看期: ${LOOKBACK} 日`);
  console.log(`有效样本对数 (1日): ${results[1].factors.length}`);
  console.log(`因子缺失次数: ${nullFactor}`);

  console.log(`\n--- Rank IC 结果 ---`);
  console.log(`${"期限".padEnd(6)} ${"IC均值".padStart(8)} ${"t值".padStart(8)} ${"样本数".padStart(8)} ${"前半IC".padStart(8)} ${"后半IC".padStart(8)} ${"同号?".padStart(6)}`);
  console.log("-".repeat(62));

  for (const h of HORIZONS) {
    const { factors, returns } = results[h];
    const n = factors.length;
    if (n < 10) {
      console.log(`${h + "日".padEnd(5)} 样本不足 (${n})`);
      continue;
    }
    const ic = spearmanCorr(factors, returns);
    const t = tStat(ic, n);
    const split = splitHalfIC(factors, returns);
    console.log(
      `${(h+"日").padEnd(6)} ${ic.toFixed(4).padStart(8)} ${t.toFixed(2).padStart(8)} ${String(n).padStart(8)} ` +
      `${split.firstHalf.toFixed(4).padStart(8)} ${split.secondHalf.toFixed(4).padStart(8)} ` +
      `${split.sameSign ? "✓" : "✗"}`.padStart(6)
    );
  }

  // Additional: per-chain breakdown for mapped chains
  console.log(`\n--- 分链明细（仅已映射到行业板块的链）---`);
  for (const [chain, sectorCode] of Object.entries(chainToSectorCode)) {
    const boardName = sectors.boards.industry.find(b => b.code === sectorCode)?.name || "?";
    const chainStocks = (presets[chain] || []).map(s => s.code);
    const mappedInBars = chainStocks.filter(c => bars[c] && bars[c].c);
    
    // Collect factor-return pairs for this chain's stocks
    const f1 = [], r1 = [];
    const dateToKey = {};
    for (let i = 0; i < dates.length; i++) dateToKey[dates[i]] = dates[i].replace(/-/g, "");
    
    for (let t = LOOKBACK; t < dates.length - 1; t++) {
      const dk = dateToKey[dates[t]];
      const dkLag = dateToKey[dates[t - LOOKBACK]];
      const sc = sectorKlines[dk];
      const scLag = sectorKlines[dkLag];
      if (!sc || !scLag) continue;
      const cNow = sc[sectorCode], cLag = scLag[sectorCode];
      if (cNow == null || cLag == null || cLag === 0) continue;
      const factor = (cNow / cLag - 1) * 100;
      
      for (const code of mappedInBars) {
        const cl = bars[code].c;
        if (cl[t] == null || cl[t+1] == null || cl[t] === 0) continue;
        f1.push(factor);
        r1.push((cl[t+1] / cl[t] - 1) * 100);
      }
    }
    
    const ic = f1.length >= 10 ? spearmanCorr(f1, r1) : NaN;
    console.log(`  ${chain.padEnd(10)} → ${boardName.padEnd(10)} | 股票${mappedInBars.length}只 | 1日IC: ${isNaN(ic) ? "N/A" : ic.toFixed(4)} (n=${f1.length})`);
  }

  console.log("\n=== 研究完成 ===");
}

main();
