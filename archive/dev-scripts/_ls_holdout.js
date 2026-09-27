/* 稳健性检验：把「距MA60 排序」这条唯一为正的改造，放到**训练段/留出段**上复核
 * 动机：§4 的 h1/h2 是一次 50/50 切分。本项目自己的教训是「卡在一次切分的噪声上」不算结论，
 *       必须看**先切分、后评估**的留出段。这里按 60/40 切，训练段只用来确认方向，留出段才是判据。
 * 同时给出：分段（早/中/晚各 1/3）、按大盘量能状态拆分。只读脚本。
 */
const pc = require("../../src/core/picks_core.js");
const R2 = v => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);
const isNum = v => v != null && isFinite(v);
function stats(a) { const x = a.filter(isNum); if (!x.length) return { n: 0, mean: null, sd: null };
  const m = x.reduce((p, q) => p + q, 0) / x.length;
  const sd = Math.sqrt(x.reduce((p, q) => p + (q - m) * (q - m), 0) / Math.max(1, x.length - 1));
  return { n: x.length, mean: m, sd: sd }; }
function tIndep(d, h) { const s = []; for (let i = 0; i < d.length; i += h) if (isNum(d[i])) s.push(d[i]);
  const st = stats(s); if (!st.n || !(st.sd > 0)) return { n: st.n, t: null };
  return { n: st.n, t: R2(st.mean / (st.sd / Math.sqrt(st.n))) }; }

/* 规则 */
const RANK = {
  'v2 记分卡': r => r.score,
  '距MA60最深': r => -r.fx_dev60
};
const TRIG = {
  '全部(无条件)': r => true,
  '低位放量首阳': r => r.f_pos <= 35 && r.fx_dev60 < 0 && r.fx_rev1 > 2 && r.f_vol > 1.3
};
const TOP = 10, HS = [1, 3, 5];

/* 逐日 top10 的超额序列（次日开盘口径，减当日全池均值） */
function series(built, rankFn, trigFn) {
  const poolMean = built.days.map(d => { const m = {}; HS.forEach(h => m[h] = stats(d.rows.map(r => r['fo' + h])).mean); return m; });
  const out = HS.map(() => []);
  const usedDays = [];
  built.days.forEach((d, di) => {
    const cand = d.rows.filter(trigFn);
    if (cand.length < TOP) { HS.forEach((h, hi) => out[hi].push(null)); usedDays.push(false); return; }
    usedDays.push(true);
    const top = cand.slice().sort((a, b) => (rankFn(b) - rankFn(a)) || (a.code < b.code ? -1 : 1)).slice(0, TOP);
    HS.forEach((h, hi) => {
      const fo = top.map(o => o['fo' + h]).filter(isNum);
      if (!fo.length) { out[hi].push(null); return; }
      const pm = poolMean[di][h];
      const ex = fo.map(v => v - pm).filter(isNum);
      out[hi].push(ex.length ? ex.reduce((a, b) => a + b, 0) / ex.length : null);
    });
  });
  return { exc: out, usedDays: usedDays };
}
function summarize(s, lo, hi, hIdx, h) {
  const sl = s.exc[hIdx].slice(lo, hi);
  const st = stats(sl);
  const ti = tIndep(sl, h);
  const nUse = s.usedDays.slice(lo, hi).filter(Boolean).length;
  return { days: hi - lo, used: nUse, exc: R2(st.mean), net: R2(st.mean == null ? null : st.mean - 0.3), t: ti.t, n: ti.n };
}
function halves(s, lo, hi, hIdx, h) {
  const mid = lo + Math.floor((hi - lo) / 2);
  const a = summarize(s, lo, mid, hIdx, h), b = summarize(s, mid, hi, hIdx, h);
  return { a: a, b: b, same: (a.exc != null && b.exc != null) ? ((a.exc > 0) === (b.exc > 0)) : null };
}

(async function main() {
  const ctx = pc.buildCtx('D:/dsh');
  const built = pc.panelDays(ctx, { horizons: HS });
  if (built.error) { console.log('ERROR', built.error); return; }
  const D = built.days.length;
  const cut = Math.floor(D * 0.6);
  console.log('面板 ' + D + ' 天 | 训练段 = 前 ' + cut + ' 天 (' + ctx.ymdOf(built.days[0].i) + ' ~ ' + ctx.ymdOf(built.days[cut - 1].i) + ')');
  console.log('          留出段 = 后 ' + (D - cut) + ' 天 (' + ctx.ymdOf(built.days[cut].i) + ' ~ ' + ctx.ymdOf(built.days[D - 1].i) + ')\n');

  for (const tn of Object.keys(TRIG)) {
    for (const rn of Object.keys(RANK)) {
      const s = series(built, RANK[rn], TRIG[tn]);
      console.log('### ' + tn + ' × ' + rn);
      console.log(['段'.padEnd(12), 'h', '超额%', '净超额%', '非重叠t(n)', '有候选天数'].join('\t'));
      HS.forEach((h, hi) => {
        const tr = summarize(s, 0, cut, hi, h);
        const ho = summarize(s, cut, D, hi, h);
        const hoH = halves(s, cut, D, hi, h);
        console.log(['训练段'.padEnd(12), h, String(tr.exc).padStart(7), String(tr.net).padStart(8), (tr.t + '(' + tr.n + ')').padStart(12), tr.used].join('\t'));
        console.log(['留出段'.padEnd(12), h, String(ho.exc).padStart(7), String(ho.net).padStart(8), (ho.t + '(' + ho.n + ')').padStart(12), ho.used].join('\t'));
        console.log(['  留出·前半'.padEnd(12), h, String(hoH.a.exc).padStart(7), String(hoH.a.net).padStart(8), ''.padStart(12), hoH.a.used].join('\t'));
        console.log(['  留出·后半'.padEnd(12), h, String(hoH.b.exc).padStart(7), String(hoH.b.net).padStart(8), ''.padStart(12), hoH.b.used].join('\t'));
      });
      console.log('');
    }
  }

  /* 分三段（早/中/晚）看稳定性 */
  console.log('### 三段稳定性（各 1/3，h=3 与 h=5，净超额%）');
  console.log(['组合'.padEnd(26), 'h', '第1段', '第2段', '第3段', '三段同号'].join('\t'));
  const third = Math.floor(D / 3);
  for (const tn of Object.keys(TRIG)) {
    for (const rn of Object.keys(RANK)) {
      const s = series(built, RANK[rn], TRIG[tn]);
      [1, 2].forEach(hi => {
        const segs = [summarize(s, 0, third, hi, HS[hi]), summarize(s, third, 2 * third, hi, HS[hi]), summarize(s, 2 * third, D, hi, HS[hi])];
        const vals = segs.map(x => x.net);
        const same = vals.every(v => v != null && v > 0) || vals.every(v => v != null && v < 0);
        console.log([(tn + ' × ' + rn).padEnd(26), HS[hi], String(vals[0]).padStart(7), String(vals[1]).padStart(7), String(vals[2]).padStart(7), (same ? '同号' : '反号')].join('\t'));
      });
    }
  }
})();
