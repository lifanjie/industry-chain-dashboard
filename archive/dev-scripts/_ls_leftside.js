/* 左侧交易（提前 1–2 天买在低位）候选规则实测 —— 以 002281 光迅科技为样本外check
 *
 * 目的：回答"我想做左侧、提前 1–2 天买在低位，选股逻辑该怎么改"。
 * 口径全部与 picks_core 一致：门槛同 pickDay（硬性剔除）、次日开盘入场、往返成本 0.30%、
 * 超额 = 减当日全池均值、独立性看**非重叠** t（每 h 天取一格）。
 * 本脚本只读，不改任何生产文件。
 */
const pc = require("../../src/core/picks_core.js");

const R2 = v => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);
const R1 = v => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
const isNum = v => v != null && isFinite(v);

function stats(a) {
  const x = a.filter(isNum);
  if (!x.length) return { n: 0, mean: null, sd: null };
  const m = x.reduce((p, q) => p + q, 0) / x.length;
  const sd = Math.sqrt(x.reduce((p, q) => p + (q - m) * (q - m), 0) / Math.max(1, x.length - 1));
  return { n: x.length, mean: m, sd: sd };
}
/* 非重叠 t：每 h 天取一格 */
function tIndep(daily, h) {
  const s = [];
  for (let i = 0; i < daily.length; i += h) if (isNum(daily[i])) s.push(daily[i]);
  const st = stats(s);
  if (!st.n || !(st.sd > 0)) return { n: st.n, t: null, mean: R2(st.mean) };
  return { n: st.n, t: R2(st.mean / (st.sd / Math.sqrt(st.n))), mean: R2(st.mean) };
}
/* 秩归一化：0..1，sign=-1 的因子翻过来（分高 = 更"左"） */
function rankNorm(vals, sign) {
  const idx = vals.map((v, i) => ({ v: v, i: i })).filter(o => isNum(o.v)).sort((a, b) => a.v - b.v);
  const out = new Array(vals.length).fill(null);
  let k = 0;
  while (k < idx.length) {
    let j = k;
    while (j + 1 < idx.length && idx[j + 1].v === idx[k].v) j++;
    const r = ((k + j) / 2 + 0.5) / idx.length;      // 0..1
    for (let t = k; t <= j; t++) out[idx[t].i] = (sign < 0 ? 1 - r : r);
    k = j + 1;
  }
  return out;
}

/* 左侧"低位 + 安静"资格：位置最低档 + 跌破 MA20 + 缩量 */
const ELIG = r => isNum(r.f_pos) && r.f_pos <= 25 && r.f_ma20 === 0 && isNum(r.fx_amt5_20) && r.fx_amt5_20 < 1.0;

const RULES = {
  'v2(现行)':        { elig: false, key: 'score',      sign: +1 },
  'L1 最低位置':      { elig: true,  key: 'f_pos',      sign: -1 },
  'L2 距MA20最深':    { elig: true,  key: 'fx_dev20',   sign: -1 },
  'L3 距MA60最深':    { elig: true,  key: 'fx_dev60',   sign: -1 },
  'L4 最缩量':        { elig: true,  key: 'fx_amt5_20', sign: -1 },
  'L5 合成4(缩量+距MA20+振幅+前5日)': { elig: true,  comp: [['fx_amt5_20', -1], ['fx_dev20', -1], ['fx_amp1', -1], ['fx_rev5', -1]] },
  'L6 合成2(缩量+距MA60)':           { elig: true,  comp: [['fx_amt5_20', -1], ['fx_dev60', -1]] },
  'L7 合成4 不加资格':                { elig: false, comp: [['fx_amt5_20', -1], ['fx_dev20', -1], ['fx_amp1', -1], ['fx_rev5', -1]] }
};

(async function main() {
  const ctx = pc.buildCtx('D:/dsh');
  const HS = [1, 3, 5];
  const TOP = 10;
  console.log('面板构建中（长历史 400 根）…');
  const t0 = Date.now();
  const built = pc.panelDays(ctx, { horizons: HS });
  if (built.error) { console.log('ERROR', built.error); return; }
  console.log('面板 ' + built.days.length + ' 天 · ' + ((Date.now() - t0) / 1000).toFixed(1) + 's · 池 ' + ctx.stocks.length + ' 只\n');

  /* ── 每日全池 fo{h} 均值（次日开盘口径的超额基准）───────────────────────── */
  const poolMean = built.days.map(d => {
    const m = {};
    HS.forEach(h => m[h] = stats(d.rows.map(r => r['fo' + h])).mean);
    return m;
  });

  /* ── 每日资格集大小（= s1 那种"同分集合"的规模感）────────────────────── */
  const eligN = built.days.map(d => d.rows.filter(ELIG).length);
  const es = stats(eligN);
  console.log('【左侧资格集规模】pos≤25% 且 跌破MA20 且 量比<1.0 → 日均 ' + R1(es.mean) + ' 只（最小 ' +
    Math.min.apply(null, eligN) + ' / 最大 ' + Math.max.apply(null, eligN) + '）占池 ' +
    R1(es.mean / ctx.stocks.length * 100) + '%');
  console.log('  → 这就是"翻转符号"路线（s1）会撞上的同分集合：资格集内没有任何区分度时，top10 只能靠代码序。\n');

  /* ── 逐规则跑 ─────────────────────────────────────────────────────────── */
  const results = {};
  Object.keys(RULES).forEach(name => {
    const R = RULES[name];
    const dailyExc = HS.map(() => []), dailyAbs = HS.map(() => []);
    const picked = {};                                    // code -> 入选天数
    let eligAvg = 0, distinctAvg = 0, daysUsed = 0;
    built.days.forEach((d, di) => {
      const rows = d.rows;
      const cand = R.elig ? rows.filter(ELIG) : rows.slice();
      if (cand.length < TOP) return;
      daysUsed++; eligAvg += cand.length;
      let keyed;
      if (R.comp) {
        const sum = new Array(cand.length).fill(0), cnt = new Array(cand.length).fill(0);
        R.comp.forEach(([f, sg]) => {
          const nr = rankNorm(cand.map(r => r[f]), sg);
          nr.forEach((v, i) => { if (v != null) { sum[i] += v; cnt[i]++; } });
        });
        keyed = cand.map((r, i) => ({ r: r, k: cnt[i] ? sum[i] / cnt[i] : null }));
        const ds = new Set(keyed.map(o => o.k == null ? 'x' : o.k.toFixed(4)));
        distinctAvg += ds.size;
      } else {
        keyed = cand.map(r => ({ r: r, k: isNum(r[R.key]) ? r[R.key] * R.sign : null }));
        const ds = new Set(keyed.map(o => o.k == null ? 'x' : String(o.k)));
        distinctAvg += ds.size;
      }
      const valid = keyed.filter(o => o.k != null);
      if (valid.length < TOP) return;
      valid.sort((a, b) => (b.k - a.k) || (a.r.code < b.r.code ? -1 : a.r.code > b.r.code ? 1 : 0));
      const top = valid.slice(0, TOP);
      top.forEach(o => { picked[o.r.code] = (picked[o.r.code] || 0) + 1; });
      HS.forEach((h, hi) => {
        const fo = top.map(o => o.r['fo' + h]).filter(isNum);
        if (!fo.length) return;
        const pm = poolMean[di][h];
        const ex = fo.map(v => (pm == null ? null : v - pm)).filter(isNum);
        if (ex.length) dailyExc[hi].push(ex.reduce((a, b) => a + b, 0) / ex.length);
        dailyAbs[hi].push(fo.reduce((a, b) => a + b, 0) / fo.length);
      });
    });
    const byH = {};
    HS.forEach((h, hi) => {
      const st = stats(dailyExc[hi]), sa = stats(dailyAbs[hi]);
      const MID = Math.floor(dailyExc[hi].length / 2);
      const h1 = stats(dailyExc[hi].slice(0, MID)).mean;
      const h2 = stats(dailyExc[hi].slice(MID)).mean;
      const ti = tIndep(dailyExc[hi], h);
      byH[h] = {
        days: st.n, exc: R2(st.mean), netExc: R2(st.mean == null ? null : st.mean - 0.3),
        absOpen: R2(sa.mean), netOpen: R2(sa.mean == null ? null : sa.mean - 0.3),
        h1: R2(h1), h2: R2(h2), sameSign: (h1 != null && h2 != null) ? ((h1 > 0) === (h2 > 0)) : null,
        nIndep: ti.n, tIndep: ti.t
      };
    });
    const codes = Object.keys(picked).sort((a, b) => picked[b] - picked[a]);
    results[name] = { byH: byH, daysUsed: daysUsed, eligAvg: Math.round(eligAvg / Math.max(1, daysUsed)),
      distinctAvg: Math.round(distinctAvg / Math.max(1, daysUsed)), codes: codes,
      top10share: codes.slice(0, 10).map(c => c + '(' + picked[c] + '天)') };
  });

  /* ── 打印 ─────────────────────────────────────────────────────────────── */
  HS.forEach(h => {
    console.log('══ 前瞻 ' + h + ' 日（次日开盘入场 · 扣 0.30% 成本 · top' + TOP + '）══');
    console.log(['规则'.padEnd(30), '日均候选', '日均有值分数', '超额%', '净超额%', '前半', '后半', '同号', '非重叠t(n)'].join('\t'));
    Object.keys(results).forEach(n => {
      const r = results[n], x = r.byH[h];
      console.log([n.padEnd(30), String(r.eligAvg).padStart(6), String(r.distinctAvg).padStart(8),
        String(x.exc).padStart(7), String(x.netExc).padStart(7), String(x.h1).padStart(7),
        String(x.h2).padStart(7), (x.sameSign ? 'S' : 'x').padStart(4),
        (x.tIndep + '(' + x.nIndep + ')')].join('\t'));
    });
    console.log('');
  });

  console.log('══ 入选集中度（前 10 只覆盖了多少天）══');
  Object.keys(results).forEach(n => {
    console.log(n + ': 共 ' + results[n].codes.length + ' 只曾入选 | ' + results[n].top10share.join(' '));
  });

  /* ── 光迅科技样本check：左侧窗口里各规则会不会选它 ─────────────────────── */
  console.log('\n══ 002281 光迅科技 · 左侧窗口逐日（origIdx / close / v2分 / 是否过左侧资格）══');
  const b = ctx.bars['002281'];
  for (let i = 393; i <= 399; i++) {
    const csi = Object.assign({}, ctx, { segByDay: null }); pc.segFor(csi, i);
    const c2 = Object.assign({}, ctx, { segByDay: csi.segCache });
    const m = pc.scoreAt(c2, '002281', i, { live: false, variant: 'v2' });
    const row = { f_pos: m.posPct, f_ma20: m.aboveMa20 ? 1 : 0, fx_amt5_20: m.extra.amt5_20,
      fx_dev20: m.extra.dev20, fx_dev60: m.extra.dev60, fx_amp1: m.extra.amp1, fx_rev5: m.extra.rev5 };
    console.log('  ' + i + '  close=' + b.c[i].toFixed(2) + '  v2=' + R1(m.score) +
      '  pos=' + R1(m.posPct) + '%  dev20=' + R2(m.extra.dev20) + '  dev60=' + R2(m.extra.dev60) +
      '  amt5_20=' + R2(m.extra.amt5_20) + '  左侧资格=' + (ELIG(row) ? 'YES' : 'no'));
  }
  /* 该窗口里 s1 榜单是否含 002281（验证同分退化） */
  console.log('\n══ 同窗口 s1 / mr1 榜单是否含 002281（验证"翻符号"路线的同分退化）══');
  for (const i of [395, 396, 397]) {
    for (const v of ['s1', 'mr1']) {
      const r = pc.pickDay(ctx, i, { variant: v });
      const codes = r.map(x => x.code);
      const has = codes.indexOf('002281') >= 0;
      const scores = r.map(x => x.score.toFixed(1));
      console.log('  idx' + i + ' ' + v + ': 含002281=' + (has ? 'YES' : 'no ') +
        ' | 榜首分=' + scores[0] + ' 榜尾分=' + scores[scores.length - 1] +
        ' | ' + codes.slice(0, 5).join(',') + ' …');
    }
  }
})();
