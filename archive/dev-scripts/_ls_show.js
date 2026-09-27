/* 002281 光迅科技 · 左侧解剖（只读）
 * 输出三块：① 逐日打分与关键位；② s1/mr1 同分退化（翻符号路线为什么抓不到它）；
 *          ③ 各触发条件逐日 FIRE 与反事实入场价。
 * 日期一律取 ctx.ymdOf（来自 DATES_LONG，calendarExact=true），不用自然日回推。
 */
const pc = require("../../src/core/picks_core.js");
const ctx = pc.buildCtx('D:/dsh');
const b = ctx.bars['002281'];
const N = ctx.n;
const R1 = v => (v == null || !isFinite(v) ? '—' : (Math.round(v * 10) / 10).toFixed(1));
const R2 = v => (v == null || !isFinite(v) ? '—' : (Math.round(v * 100) / 100).toFixed(2));

const TRIG = {
  'T1 超跌+收阳':          r => r.pos <= 25 && r.ma20 === 0 && r.rev1 > 0,
  'T2 超跌+收在上半区':     r => r.pos <= 25 && r.ma20 === 0 && r.clv > 0.5,
  'T3 超跌+站上MA5':       r => r.pos <= 25 && r.ma20 === 0 && r.dev5 > 0,
  'T4 首日收复MA20(MA60下)': r => r.ma20 === 1 && r.dev60 < 0 && r.dev20 > 0 && r.dev20 < 3,
  'T5 低位放量首阳':        r => r.pos <= 35 && r.dev60 < 0 && r.rev1 > 2 && r.vol > 1.3,
  'T7 超跌+放量收阳':       r => r.pos <= 25 && r.ma20 === 0 && r.rev1 > 0 && r.vol > 1.3
};

/* ① 逐日解剖 */
console.log('=== ① 002281 逐日（口径：live 收盘价打分 v2）===');
console.log('idx  date        close    chg%   量比  位置%   距MA60  距MA20   v2分  v2贡献(pos/trend/vol/chain)');
for (let i = 393; i < N; i++) {
  const csi = Object.assign({}, ctx, { segByDay: null }); pc.segFor(csi, i);
  const c2 = Object.assign({}, ctx, { segByDay: csi.segCache });
  const m = pc.scoreAt(c2, '002281', i, { live: i === N - 1, variant: 'v2' });
  console.log([String(i).padStart(3), ctx.ymdOf(i), b.c[i].toFixed(2).padStart(8),
    ((b.c[i] / b.c[i - 1] - 1) * 100).toFixed(2).padStart(7), m.volRatio.toFixed(2).padStart(6),
    m.posPct.toFixed(1).padStart(6), R2(m.extra.dev60).padStart(8), R2(m.extra.dev20).padStart(7),
    m.score.toFixed(1).padStart(7), '  ' + m.contrib.pos.toFixed(1) + '/' + m.contrib.trend.toFixed(1) +
    '/' + m.contrib.vol.toFixed(1) + '/' + m.contrib.chain.toFixed(1)].join(' '));
}

/* ② s1 / mr1 同分退化 */
console.log('\n=== ② 同窗口 s1 / mr1 榜单（翻符号路线）===');
for (const i of [395, 396, 397]) {
  for (const v of ['s1', 'mr1']) {
    const r = pc.pickDay(ctx, i, { variant: v });
    const sc = r.map(x => x.score);
    const has = r.some(x => x.code === '002281');
    console.log('  ' + ctx.ymdOf(i) + ' ' + v.padEnd(4) + ' 上榜分 ' + sc[0].toFixed(1) + ' → ' + sc[sc.length - 1].toFixed(1) +
      '  全同分=' + (sc[0] === sc[sc.length - 1] ? 'YES' : 'no') +
      '  含002281=' + (has ? 'YES' : 'no ') + '  ' + r.slice(0, 5).map(x => x.code).join(','));
  }
}
console.log('  （002281 在 s1 口径下的当日分：' + [395, 396, 397].map(i => {
  const csi = Object.assign({}, ctx, { segByDay: null }); pc.segFor(csi, i);
  const c2 = Object.assign({}, ctx, { segByDay: csi.segCache });
  return ctx.ymdOf(i) + '=' + pc.scoreAt(c2, '002281', i, { live: false, variant: 's1' }).score.toFixed(1) +
    '/mr1=' + pc.scoreAt(c2, '002281', i, { live: false, variant: 'mr1' }).score.toFixed(1);
}).join('  ') + '）');

/* ③ 触发条件与反事实 */
console.log('\n=== ③ 各触发条件逐日是否 FIRE ===');
console.log('date        close   rev1%   量比  位置%  距MA60  ' + Object.keys(TRIG).map(k => k.split(' ')[0]).join(' '));
for (let i = 393; i < N; i++) {
  const csi = Object.assign({}, ctx, { segByDay: null }); pc.segFor(csi, i);
  const c2 = Object.assign({}, ctx, { segByDay: csi.segCache });
  const m = pc.scoreAt(c2, '002281', i, { live: false, variant: 'v2' });
  const r = { pos: m.posPct, ma20: m.aboveMa20 ? 1 : 0, rev1: m.extra.rev1, vol: m.volRatio,
    dev60: m.extra.dev60, dev20: m.extra.dev20, dev5: m.extra.dev5, clv: m.extra.clv };
  console.log([ctx.ymdOf(i), b.c[i].toFixed(2).padStart(8), r.rev1.toFixed(2).padStart(7),
    r.vol.toFixed(2).padStart(6), r.pos.toFixed(1).padStart(6), R2(r.dev60).padStart(7), ' ',
    Object.keys(TRIG).map(k => (TRIG[k](r) ? 'FIRE' : ' .  ')).join(' ')].join(' '));
}

console.log('\n=== ④ 反事实：各入场价 → 2026-09-17 收盘 191.22 ===');
[['2026-09-15 收盘（左侧最低）', b.c[397]],
 ['2026-09-16 开盘（转折日开盘）', b.o[398]],
 ['2026-09-17 开盘（确认日开盘）', b.o[399]],
 ['2026-09-17 收盘（今日）', b.c[399]]].forEach(([nm, p]) => {
  console.log('  ' + nm.padEnd(30) + p.toFixed(2).padStart(8) + '  →  ' + ((191.22 / p - 1) * 100).toFixed(2) + '%');
});
console.log('  → 转折日开盘 vs 确认日开盘 差 ' + ((188.00 / 169.00 - 1) * 100).toFixed(2) + ' 个百分点');
