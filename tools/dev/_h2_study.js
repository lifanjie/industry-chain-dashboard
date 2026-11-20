#!/usr/bin/env node
/* _h2_study.js — 底部缩量蓄势+放量突破预注册（H2）检验脚本
 * 参照 docs/底部蓄势突破预注册.md §1-§4
 * 冻结日：2026-11-17 · 只用冻结日后新样本判
 * 用法：
 *   node tools/dev/_h2_study.js                  # 实盘读数
 *   node tools/dev/_h2_study.js --selftest       # 规则固定向量
 *   node tools/dev/_h2_study.js --from=YYYYMMDD  # 指定冻结日（自检用）
 */
'use strict';

const fs = require('fs');
// ── CLI 闸门（N293：研发入口必须有闸门）──────────────────────────────
const CF = require("../../src/shared/cli_flags.js");
const KNOWN = ["--selftest", "--from=", "--help"];
const g = CF.apply(process.argv.slice(2), KNOWN, "用法：node tools/dev/_h2_study.js [--selftest] [--from=YYYYMMDD]");
if (g.exit !== null) { process.exit(g.exit); }
const args = process.argv.slice(2);
const SELFTEST = args.includes('--selftest');
const FROM_ARG = args.find(a => a.startsWith('--from='));
const FROZEN_AT = FROM_ARG ? FROM_ARG.split('=')[1] : '20261117';

/* --help 已由 cli_flags 闸门处理 */
if (FROM_ARG && FROZEN_AT !== '20261117') {
  console.error('⚠ --from=' + FROZEN_AT + ' 覆盖默认冻结日 —— 仅作自检，不作裁决依据');
}

// ── H2 参数（§1，分桶检验时用多组）──────────────────────────────────
const H2_DEFAULT = {
  frozenAt: FROZEN_AT,
  accumN: 5,           // 蓄势期天数
  accumVrMax: 0.8,     // 缩量阈值
  accumMinDays: 4,     // ≥N日中几天需缩量
  accumAmpMax: 8,      // 蓄势期振幅上限%
  accumChgMax: 7,      // 蓄势期单日涨跌上限%
  breakVrMin: 1.5,     // 突破日量比下限
  breakShadowMax: 2,   // 突破日上影上限%
  costPct: 0.30,
  cooldownDays: 10,
  mainHorizon: 5,
  gates: { minT: 2, minStates: 2 },
};

// ── 蓄势期判定 ────────────────────────────────────────────────────────
function checkAccumulation(allDays, cfg) {
  // allDays = [{close, open, high, low, volume}, ...] 含基准日的完整序列
  // 取最后 accumN 日做蓄势期判定，但用全部数据算 vr
  if (allDays.length < cfg.accumN + 1) return { ok: false, reason: '数据不足(需≥' + (cfg.accumN + 1) + '天)' };
  const slice = allDays.slice(-cfg.accumN);
  // 用完整序列算每根K线的vr，再取最后N根的计数
  const allVols = allDays.map(d => d.volume);
  let lowVrCount = 0;
  const startIdx = allDays.length - cfg.accumN;
  for (let i = startIdx; i < allDays.length; i++) {
    const prevStart = Math.max(0, i - 5);
    const prevVols = allVols.slice(prevStart, i);
    if (prevVols.length === 0) continue;
    const avgPrev = prevVols.reduce((a, x) => a + x, 0) / prevVols.length;
    const vr = avgPrev > 0 ? allVols[i] / avgPrev : null;
    if (vr != null && vr < cfg.accumVrMax) lowVrCount++;
  }
  // 振幅（蓄势期内）
  const highs = slice.map(d => d.high);
  const lows = slice.map(d => d.low);
  const hi = Math.max(...highs);
  const lo = Math.min(...lows);
  const baseClose = allDays[allDays.length - cfg.accumN - 1].close;
  const amp = baseClose > 0 ? ((hi - lo) / baseClose) * 100 : 999;
  // 单日最大涨跌（蓄势期内）
  let maxAbsChg = 0;
  for (let i = 1; i < slice.length; i++) {
    const pc = slice[i - 1].close;
    if (pc > 0) maxAbsChg = Math.max(maxAbsChg, Math.abs((slice[i].close / pc - 1) * 100));
  }
  const ok = lowVrCount >= cfg.accumMinDays && amp <= cfg.accumAmpMax && maxAbsChg < cfg.accumChgMax;
  return { ok, lowVrCount, amp: +amp.toFixed(1), maxAbsChg: +maxAbsChg.toFixed(1), reason: ok ? '' : `缩量天${lowVrCount}<${cfg.accumMinDays} 或 振幅${amp.toFixed(1)}>${cfg.accumAmpMax} 或 单日${maxAbsChg.toFixed(1)}>=${cfg.accumChgMax}` };
}

// ── 突破日判定 ────────────────────────────────────────────────────────
function checkBreakout(day, prevHigh, prev5AvgVol, mainFlow, isBlueChip, cfg) {
  if (isBlueChip) return { trigger: false, reason: '蓝筹' };
  const chg = day.prevClose > 0 ? ((day.close / day.prevClose) - 1) * 100 : 0;
  if (chg <= 0) return { trigger: false, reason: 'chg<=0' };
  const vr = prev5AvgVol > 0 ? day.volume / prev5AvgVol : null;
  if (vr == null || vr < cfg.breakVrMin) return { trigger: false, reason: `vr=${vr==null?'null':vr.toFixed(2)}<${cfg.breakVrMin}` };
  const shadow = day.prevClose > 0 ? ((day.high - Math.max(day.open, day.close)) / day.prevClose) * 100 : 0;
  if (shadow > cfg.breakShadowMax) return { trigger: false, reason: `上影${shadow.toFixed(2)}>${cfg.breakShadowMax}` };
  if (day.close <= prevHigh) return { trigger: false, reason: '未创新高' };
  if (mainFlow == null || mainFlow <= 0) return { trigger: false, reason: '大单非正' };
  return { trigger: true, vr: +vr.toFixed(2), shadow: +shadow.toFixed(2), chg: +chg.toFixed(1) };
}

// ── Selftest ─────────────────────────────────────────────────────────
if (SELFTEST) {
  let pass = 0, fail = 0;
  function chk(label, cond) { if (cond) { pass++; console.log('  ✓', label); } else { fail++; console.log('  ✗', label); } }
  console.log('=== H2 selftest ===');

  // 合成蓄势期：5日缩量横盘（含前置基准日使vr可算）
  const accDays = [
    { close: 16.2, open: 16.3, high: 16.5, low: 16.0, volume: 80000 }, // 基准日（高量）
    { close: 16.0, open: 16.1, high: 16.3, low: 15.8, volume: 50000 }, // vr=50/80=0.63
    { close: 16.1, open: 16.0, high: 16.2, low: 15.9, volume: 40000 }, // vr=40/65=0.62
    { close: 16.0, open: 16.1, high: 16.1, low: 15.8, volume: 35000 }, // vr=35/50=0.70
    { close: 15.9, open: 16.0, high: 16.0, low: 15.7, volume: 30000 }, // vr=30/42=0.71
    { close: 16.0, open: 15.9, high: 16.1, low: 15.8, volume: 25000 }, // vr=25/35=0.71
  ];
  const acc = checkAccumulation(accDays, H2_DEFAULT);
  chk('标准蓄势期 → ok', acc.ok === true);
  chk('缩量天数 ≥4', acc.lowVrCount >= 4);

  // 蓄势期有一日大涨 → 不ok（改最后一日收盘暴涨>7%）
  const accBad = accDays.map(d => ({...d})); accBad[5] = { ...accBad[5], close: 17.5, high: 17.5 };
  const acc2 = checkAccumulation(accBad, H2_DEFAULT);
  chk('蓄势期含大涨 → 不ok', acc2.ok === false);

  // 突破日：放量阳线创新高无上影
  const brkDay = { close: 18.3, open: 17.0, high: 18.3, low: 17.0, prevClose: 16.0, volume: 120000 };
  const brk = checkBreakout(brkDay, 16.3, 40000, 0.1, false, H2_DEFAULT);
  chk('标准突破 → 触发', brk.trigger === true);
  chk('vr≥1.5', brk.vr >= 1.5);

  // 突破日缩量 → 不触发
  const brkLow = { ...brkDay, volume: 30000 };
  const brk2 = checkBreakout(brkLow, 16.3, 40000, 0.1, false, H2_DEFAULT);
  chk('突破日缩量 → 不触发', brk2.trigger === false);

  // 突破日长上影 → 不触发
  const brkSh = { ...brkDay, high: 19.5 };
  const brk3 = checkBreakout(brkSh, 16.3, 40000, 0.1, false, H2_DEFAULT);
  chk('突破日长上影 → 不触发', brk3.trigger === false);

  // 未创新高 → 不触发
  const brk4 = checkBreakout(brkDay, 19.0, 40000, 0.1, false, H2_DEFAULT);
  chk('未创新高 → 不触发', brk4.trigger === false);

  // 蓝筹 → 不触发
  const brk5 = checkBreakout(brkDay, 16.3, 40000, 0.1, true, H2_DEFAULT);
  chk('蓝筹 → 不触发', brk5.trigger === false);

  // 大单非正 → 不触发
  const brk6 = checkBreakout(brkDay, 16.3, 40000, -0.1, false, H2_DEFAULT);
  chk('大单负 → 不触发', brk6.trigger === false);

  console.log('\n=== selftest 结果：' + pass + ' 通过 / ' + fail + ' 失败 ===');
  process.exit(fail > 0 ? 1 : 0);
}

// ── 实盘模式 ─────────────────────────────────────────────────────────
console.log('=== H2 底部蓄势突破检验 ===');
console.log('冻结日：' + H2_DEFAULT.frozenAt);
console.log('状态：待样本（冻结日后新样本 0 天）');
console.log('');
console.log('参数（默认组）：');
console.log('  蓄势期 N=' + H2_DEFAULT.accumN + ' 缩量vr<' + H2_DEFAULT.accumVrMax + ' ≥' + H2_DEFAULT.accumMinDays + '天 振幅≤' + H2_DEFAULT.accumAmpMax + '% 单日<' + H2_DEFAULT.accumChgMax + '%');
console.log('  突破日 vr≥' + H2_DEFAULT.breakVrMin + ' 上影≤' + H2_DEFAULT.breakShadowMax + '% 创新高 大单正 非蓝筹');
console.log('');
console.log('通过线（§4）：四关合取 + 分桶报告（N/vr阈值/天数/突破vr 多组合）');
console.log('今日无冻结日后新样本 ⇒ 不产出裁决。');
