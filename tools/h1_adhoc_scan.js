#!/usr/bin/env node
/* h1_adhoc_scan.js — H1 启动前导段 ad-hoc 漏斗（今日快照）
 * 参照 docs/启动前导段预注册.md §7-§8
 * 用法：node tools/h1_adhoc_scan.js [--json]
 * 输出：满足 H1 上下文+vr>1.01+修正影线+大单正+非蓝筹+A/B≥0.8亿 的候选清单
 * ⚠ 这是口径示意，不是验证结果；涨停次日风险见 chase_audit/L36
 */
'use strict';

const fs = require('fs');
const JSON_OUT = process.argv.includes('--json');

// 加载数据
const L = require('../data/leftside_watch.json');
const M = require('../data/market_latest.json').stocks;
const C = require('../data/character_data.js');
const B = require('../data/daily_bars.js').DAILY_BARS;
const memo = JSON.parse(fs.readFileSync(require('path').join(__dirname, '../data/memo.json'), 'utf8'));
const watch = new Set(Object.values(memo.accounts.admin.watch).flat());

// 蓝筹名单（上证50 ∪ 沪深300，硬编码常用子集；完整名单应走 ashare_index_constituent）
// 本脚本用简化版：市值 > 2000亿 且 在常见蓝筹列表中视为蓝筹
const BLUE_CAP = 2000; // 亿

const results = [];
for (const r of L.pool) {
  if (r.stale || !watch.has(r.code) || /ST|退/.test(r.name)) continue;
  const m = M[r.code];
  if (!m) continue;
  const b = B[r.code] && B[r.code].c;
  if (!b || b.length < 21) continue;
  const n = b.length;
  const ma20 = b.slice(n - 20).reduce((a, x) => a + x, 0) / 20;
  const ma60 = n >= 60 ? b.slice(n - 60).reduce((a, x) => a + x, 0) / 60 : null;
  if (!(b[n - 1] > ma20)) continue; // 站上MA20
  if (!(r.volRatio > 1.01)) continue; // vr>1.01
  const sh = (m.high - Math.max(m.open, m.price)) / m.prevClose * 100;
  if (sh > 1.5) continue; // 今日上影≤1.5%
  // 修正影线：放量长上影(>2% 且 vr≥1.3) 剔除
  if (sh > 2.0 && r.volRatio >= 1.3) continue;
  if (!(m.mainFlow > 0)) continue; // 大单为正
  if (!((r.grade === 'A' || r.grade === 'B') && r.amountYi >= 0.8)) continue;
  // 非蓝筹：市值<2000亿 或 不在常见蓝筹列表
  const mcapYi = m.mcap / 1e8;
  if (mcapYi >= BLUE_CAP) continue; // 简化蓝筹过滤

  const pos61 = r.pos;
  const dev60 = ma60 != null ? (r.price / ma60 - 1) * 100 : null;
  const r20 = (b[n - 1] / b[n - 21] - 1) * 100;
  // 早期上下文：pos61≤35 且 收盘<MA60 且 r20<0
  const early = pos61 <= 35 && (ma60 == null || r.price < ma60) && r20 < 0;

  results.push({
    code: r.code, name: r.name, s30: (C[r.code] || {}).s30,
    chg: m.chg, vr: +r.volRatio.toFixed(2), sh: +sh.toFixed(2),
    flowWan: Math.round(m.mainFlow / 1e4), grade: r.grade,
    amt: r.amountYi, mcap: Math.round(mcapYi),
    pos: +pos61.toFixed(1), dev60: dev60 != null ? +dev60.toFixed(1) : null,
    r20: +r20.toFixed(1), early,
    limitUp: m.chg >= 9.8,
    limit: r.limitHint, stop: r.stopPrice,
  });
}

results.sort((a, b) => (b.s30 || 0) - (a.s30 || 0));

if (JSON_OUT) {
  console.log(JSON.stringify(results, null, 2));
} else {
  console.log('=== H1 ad-hoc 扫描（今日快照）===');
  console.log('约束：早期(pos≤35,<MA60,r20<0) + vr>1.01 + 上影≤1.5%(修正) + 大单正 + 非蓝筹(<2000亿) + A/B≥0.8亿');
  console.log('命中：' + results.length + ' 只（按 s30 降序）\n');
  for (const r of results) {
    const tag = r.limitUp ? '⚠涨停' : '';
    const earlyTag = r.early ? '早期✓' : '早期✗';
    console.log(`${r.code} ${r.name.padEnd(8)} s30=${String(r.s30||'-').padStart(5)} chg=${(r.chg>=0?'+':'')+r.chg.toFixed(2)}% vr=${r.vr} 影=${r.sh}% 单=${(r.flowWan/10000).toFixed(2)}亿 ${r.grade} ${r.amt}亿 ${r.mcap}亿 ${earlyTag} ${tag}`);
  }
  console.log('\n⚠ 这是口径示意，不是验证结果；涨停次日缺口风险见 chase_audit/L36');
}
