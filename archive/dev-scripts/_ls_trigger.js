/* 「提前 1–2 天」的**触发条件**候选实测
 * 上一轮测的是"排序"（在超跌集合里怎么挑）；这一轮测"触发"（什么时候算转折开始）。
 * 口径同 picks_core：硬门槛同 pickDay、次日开盘入场、扣 0.30%、超额减当日全池均值、非重叠 t。
 * 只读脚本，不改生产文件。
 */
const pc = require("../../src/core/picks_core.js");
const R2 = v => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);
const isNum = v => v != null && isFinite(v);
function stats(a) { const x = a.filter(isNum); if (!x.length) return { n: 0, mean: null, sd: null };
  const m = x.reduce((p, q) => p + q, 0) / x.length;
  const sd = Math.sqrt(x.reduce((p, q) => p + (q - m) * (q - m), 0) / Math.max(1, x.length - 1));
  return { n: x.length, mean: m, sd: sd }; }
function tIndep(daily, h) { const s = []; for (let i = 0; i < daily.length; i += h) if (isNum(daily[i])) s.push(daily[i]);
  const st = stats(s); if (!st.n || !(st.sd > 0)) return { n: st.n, t: null };
  return { n: st.n, t: R2(st.mean / (st.sd / Math.sqrt(st.n))) }; }

/* 触发条件（都在"低位"前提下，问"转折开始了吗"） */
const TRIGGERS = {
  'T0 v2(现行,对照)':      r => false,
  'T1 超跌+当日收阳':       r => r.f_pos <= 25 && r.f_ma20 === 0 && r.fx_rev1 > 0,
  'T2 超跌+收在上半区':      r => r.f_pos <= 25 && r.f_ma20 === 0 && r.fx_clv > 0.5,
  'T3 超跌+站上MA5(未上MA20)': r => r.f_pos <= 25 && r.f_ma20 === 0 && r.fx_dev5 > 0,
  'T4 首日收复MA20(仍在MA60下)': r => r.f_ma20 === 1 && r.fx_dev60 < 0 && r.fx_dev20 > 0 && r.fx_dev20 < 3,
  'T5 低位放量首阳(额<MA60)':  r => r.f_pos <= 35 && r.fx_dev60 < 0 && r.fx_rev1 > 2 && r.f_vol > 1.3,
  'T6 超跌+缩量+收阳':       r => r.f_pos <= 25 && r.f_ma20 === 0 && r.fx_amt5_20 < 1.0 && r.fx_rev1 > 0,
  'T7 超跌+振幅放大收阳':     r => r.f_pos <= 25 && r.f_ma20 === 0 && r.fx_rev1 > 0 && r.f_vol > 1.3
};
/* 排序口径：统一用"当日分数"（v2）和"距MA60最深"两种，看触发与排序是否都重要 */
const RANKS = { v2: r => r.score, dev60: r => -r.fx_dev60 };

(async function main() {
  const ctx = pc.buildCtx('D:/dsh');
  const HS = [1, 3, 5], TOP = 10;
  const built = pc.panelDays(ctx, { horizons: HS });
  if (built.error) { console.log('ERROR', built.error); return; }
  console.log('面板 ' + built.days.length + ' 天 · 池 ' + ctx.stocks.length + ' 只\n');
  const poolMean = built.days.map(d => { const m = {}; HS.forEach(h => m[h] = stats(d.rows.map(r => r['fo' + h])).mean); return m; });

  const out = {};
  Object.keys(TRIGGERS).forEach(tn => {
    Object.keys(RANKS).forEach(rn => {
      const name = tn + ' × ' + rn;
      const dailyExc = HS.map(() => []); let hits = 0, daysUsed = 0, eligAvg = 0;
      built.days.forEach((d, di) => {
        let cand = tn === 'T0 v2(现行,对照)' ? d.rows.slice() : d.rows.filter(TRIGGERS[tn]);
        if (cand.length < TOP) { return; }
        daysUsed++; eligAvg += cand.length;
        const sorted = cand.slice().sort((a, b) => (RANKS[rn](b) - RANKS[rn](a)) || (a.code < b.code ? -1 : 1));
        const top = sorted.slice(0, TOP);
        hits += top.length;
        HS.forEach((h, hi) => {
          const fo = top.map(o => o['fo' + h]).filter(isNum); if (!fo.length) return;
          const pm = poolMean[di][h];
          const ex = fo.map(v => v - pm).filter(isNum);
          if (ex.length) dailyExc[hi].push(ex.reduce((a, b) => a + b, 0) / ex.length);
        });
      });
      const byH = {};
      HS.forEach((h, hi) => {
        const st = stats(dailyExc[hi]);
        const MID = Math.floor(dailyExc[hi].length / 2);
        const h1 = stats(dailyExc[hi].slice(0, MID)).mean, h2 = stats(dailyExc[hi].slice(MID)).mean;
        const ti = tIndep(dailyExc[hi], h);
        byH[h] = { exc: R2(st.mean), net: R2(st.mean == null ? null : st.mean - 0.3), h1: R2(h1), h2: R2(h2),
          same: (h1 != null && h2 != null) ? ((h1 > 0) === (h2 > 0)) : null, t: ti.t, n: ti.n };
      });
      out[name] = { byH: byH, days: daysUsed, eligAvg: daysUsed ? Math.round(eligAvg / daysUsed) : 0 };
    });
  });

  [3, 1, 5].forEach(h => {
    console.log('══ 触发 × 排序 · 前瞻 ' + h + ' 日 · 次日开盘 · 扣0.30% · top10 ══');
    console.log(['组合'.padEnd(34), '有效天', '日均命中池', '超额%', '净超额%', '前半', '后半', '同号', '非重叠t(n)'].join('\t'));
    Object.keys(out).forEach(n => {
      const r = out[n], x = r.byH[h];
      if (x.exc == null) { console.log([n.padEnd(34), String(r.days).padStart(5), String(r.eligAvg).padStart(9), ' 无样本'].join('\t')); return; }
      console.log([n.padEnd(34), String(r.days).padStart(5), String(r.eligAvg).padStart(9),
        String(x.exc).padStart(7), String(x.net).padStart(7), String(x.h1).padStart(7), String(x.h2).padStart(7),
        (x.same ? 'S' : 'x').padStart(4), (x.t + '(' + x.n + ')')].join('\t'));
    });
    console.log('');
  });
})();
