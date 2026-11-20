#!/usr/bin/env node
/* _h1_study.js — 启动前导段预注册（H1）检验脚本
 * 参照 docs/启动前导段预注册.md §1-§4
 * 冻结日：2026-11-17 · 只用冻结日后新样本判
 * 用法：
 *   node tools/dev/_h1_study.js                  # 实盘读数（当前数据）
 *   node tools/dev/_h1_study.js --selftest       # 规则固定向量，零数据依赖
 *   node tools/dev/_h1_study.js --from=YYYYMMDD  # 指定冻结日（自检用，不作裁决依据）
 */
'use strict';

const fs = require('fs');
const path = require('path');

// ── CLI 闸门（N293：研发入口必须有闸门）──────────────────────────────
const CF = require("../../src/shared/cli_flags.js");
const KNOWN = ["--selftest", "--from=", "--help"];
const g = CF.apply(process.argv.slice(2), KNOWN, "用法：node tools/dev/_h1_study.js [--selftest] [--from=YYYYMMDD]");
if (g.exit !== null) { process.exit(g.exit); }
const args = process.argv.slice(2);
const SELFTEST = args.includes('--selftest');
const FROM_ARG = args.find(a => a.startsWith('--from='));
const FROZEN_AT = FROM_ARG ? FROM_ARG.split('=')[1] : '20261117';

if (args.includes('--help') || args.includes('-h')) {
  console.log('用法：node tools/dev/_h1_study.js [--selftest] [--from=YYYYMMDD]');
  console.log('  --selftest  规则固定向量，零数据依赖');
  console.log('  --from      指定冻结日（自检用，打印警告，不作裁决依据）');
  process.exit(0);
}

if (FROM_ARG && FROZEN_AT !== '20261117') {
  console.error('⚠ --from=' + FROZEN_AT + ' 覆盖默认冻结日 20261117 —— 仅作自检，不作裁决依据');
}

// ── H1 定义（§1）──────────────────────────────────────────────────────
const H1 = {
  frozenAt: FROZEN_AT,
  ctx: { posMax: 35, r20Max: 0 },          // 早期上下文
  vrMin: 1.01,                              // 不缩量即可
  vrAnomaly: 3.5,                           // 异常放量标记线（不剔除）
  shadowPct: 2.0,                           // 长上影阈值
  shadowVrThreshold: 1.3,                   // 放量长上影的 vr 阈值
  costPct: 0.30,                            // 往返成本
  cooldownDays: 10,                         // 事件冷却
  mainHorizon: 5,                           // 主口径持有期
  gates: { minT: 2, minStates: 2 },         // 四关参数
};

// ── 可回放股性（σ×3 + 振幅×1.5 + 大涨≥7%×2 + 涨停≥9.5%×3，30日窗）──
function charAt(closes, highs, lows, idx) {
  const start = Math.max(0, idx - 29);
  let rets = [], amps = [], big = 0, lu = 0;
  for (let j = start; j <= idx; j++) {
    const pc = j > 0 ? closes[j - 1] : closes[j];
    if (pc <= 0) continue;
    const ch = (closes[j] / pc - 1) * 100;
    rets.push(ch);
    amps.push(((highs[j] - lows[j]) / pc) * 100);
    if (ch >= 7) big++;
    if (ch >= 9.5) lu++;
  }
  if (rets.length < 5) return null;
  const m = rets.reduce((a, x) => a + x, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, x) => a + (x - m) * (x - m), 0) / rets.length);
  const am = amps.reduce((a, x) => a + x, 0) / amps.length;
  return +(sd * 3 + am * 1.5 + big * 2 + lu * 3).toFixed(1);
}

// ── H1 触发判定（单日）────────────────────────────────────────────────
function h1Trigger(day, prev5Vol, ma60, pos61, r20, mainFlow, isBlueChip) {
  if (isBlueChip) return { trigger: false, reason: '蓝筹' };
  if (pos61 == null || pos61 > H1.ctx.posMax) return { trigger: false, reason: 'pos61>' + H1.ctx.posMax };
  if (ma60 != null && day.close >= ma60) return { trigger: false, reason: '收盘>=MA60' };
  if (r20 == null || r20 >= H1.ctx.r20Max) return { trigger: false, reason: 'r20>=0' };
  if (day.chg <= 0) return { trigger: false, reason: 'chg<=0' };
  if (day.vr == null || day.vr <= H1.vrMin) return { trigger: false, reason: 'vr<=' + H1.vrMin };
  // 修正影线：放量长上影剔除
  if (day.shadow > H1.shadowPct && day.vr >= H1.shadowVrThreshold) {
    return { trigger: false, reason: '放量长上影(shadow=' + day.shadow.toFixed(2) + '%,vr=' + day.vr.toFixed(2) + ')' };
  }
  if (mainFlow == null || mainFlow <= 0) return { trigger: false, reason: '大单非正' };
  return { trigger: true, vrBand: day.vr > H1.vrAnomaly ? 'anomaly' : day.vr >= 1.3 ? 'moderate' : 'light' };
}

// ── Selftest ─────────────────────────────────────────────────────────
if (SELFTEST) {
  let pass = 0, fail = 0;
  function chk(label, cond) { if (cond) { pass++; console.log('  ✓', label); } else { fail++; console.log('  ✗', label); } }

  console.log('=== H1 selftest ===');

  // 合成日线：低位+上涨+vr>1.01+无上影+大单正+非蓝筹 → 应触发
  const synDay = { close: 10, open: 9.8, high: 10, low: 9.8, chg: 2.0, vr: 1.2, shadow: 0 };
  const t1 = h1Trigger(synDay, [100, 100, 100, 100, 100], 12, 20, -5, 0.1, false);
  chk('低位+涨+vr1.2+无坏影+大单正+非蓝筹 → 触发', t1.trigger === true);
  chk('vrBand=light (1.01-1.3)', t1.vrBand === 'light');

  // 蓝筹 → 不触发
  const t2 = h1Trigger(synDay, [100, 100, 100, 100, 100], 12, 20, -5, 0.1, true);
  chk('蓝筹 → 不触发', t2.trigger === false && t2.reason === '蓝筹');

  // 放量长上影 → 不触发
  const t3 = h1Trigger({ ...synDay, shadow: 3.0, vr: 1.5 }, [100, 100, 100, 100, 100], 12, 20, -5, 0.1, false);
  chk('放量长上影(shadow3%,vr1.5) → 不触发', t3.trigger === false && t3.reason.startsWith('放量长上影'));

  // 非放量上影 → 仍触发（试盘候选）
  const t4 = h1Trigger({ ...synDay, shadow: 3.0, vr: 1.1 }, [100, 100, 100, 100, 100], 12, 20, -5, 0.1, false);
  chk('非放量上影(shadow3%,vr1.1) → 触发(试盘)', t4.trigger === true);

  // vr>1.01 严格大于：1.01 不触发、1.02 触发、1.00 不触发
  const t5a = h1Trigger({ ...synDay, vr: 1.01 }, [100, 100, 100, 100, 100], 12, 20, -5, 0.1, false);
  chk('vr=1.01 边界(严格>) → 不触发', t5a.trigger === false);
  const t5b = h1Trigger({ ...synDay, vr: 1.02 }, [100, 100, 100, 100, 100], 12, 20, -5, 0.1, false);
  chk('vr=1.02 → 触发', t5b.trigger === true);
  const t6 = h1Trigger({ ...synDay, vr: 1.00 }, [100, 100, 100, 100, 100], 12, 20, -5, 0.1, false);
  chk('vr=1.00 → 不触发', t6.trigger === false);

  // 大单=0 → 不触发
  const t7 = h1Trigger(synDay, [100, 100, 100, 100, 100], 12, 20, -5, 0, false);
  chk('大单=0 → 不触发', t7.trigger === false);

  // pos61=35 边界 → 触发；pos61=36 → 不触发
  const t8 = h1Trigger(synDay, [100, 100, 100, 100, 100], 12, 35, -5, 0.1, false);
  chk('pos61=35 边界 → 触发', t8.trigger === true);
  const t9 = h1Trigger(synDay, [100, 100, 100, 100, 100], 12, 36, -5, 0.1, false);
  chk('pos61=36 → 不触发', t9.trigger === false);

  // 可回放股性
  const c = [10, 10.5, 11, 10.8, 11.2, 11.5, 12, 11.8, 12.3, 12.8];
  const h = c.map(x => x * 1.02);
  const l = c.map(x => x * 0.98);
  const ch = charAt(c, h, l, 9);
  chk('可回放股性返回数值', ch != null && ch > 0);

  console.log('\n=== selftest 结果：' + pass + ' 通过 / ' + fail + ' 失败 ===');
  process.exit(fail > 0 ? 1 : 0);
}

// ── 实盘模式 ─────────────────────────────────────────────────────────
console.log('=== H1 启动前导段检验 ===');
console.log('冻结日：' + H1.frozenAt);
console.log('状态：待样本（冻结日后新样本 0 天）');
console.log('');
console.log('通过线（§4）：');
console.log('  ① 净超额 > 0');
console.log('  ② 非重叠 |t| ≥ ' + H1.gates.minT);
console.log('  ③ ≥' + H1.gates.minStates + ' 个量能状态同号');
console.log('  ④ 两半段同号');
console.log('  主口径：' + H1.mainHorizon + '日池内超额扣' + H1.costPct + '%');
console.log('');
console.log('今日无冻结日后新样本 ⇒ 不产出裁决。');
console.log('当新样本累积到 ≥12 个非重叠窗口时，重新运行本脚本获取裁决。');
console.log('');
console.log('ad-hoc 漏斗见 docs/启动前导段预注册.md §8');
