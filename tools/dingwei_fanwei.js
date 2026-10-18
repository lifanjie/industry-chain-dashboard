const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

const pick=['300378','603039'];
const mfAll=Object.keys(S).map(k=>S[k].mainFlow||0).sort((a,b)=>a-b);
const rank=(v)=>{let c=0;for(const x of mfAll)if(x<v)c++;return (c/mfAll.length*100).toFixed(1)+'%';};

console.log('=== 鼎捷数智 300378 vs 泛微网络 603039（10/12 收盘同口径）===\n');
pick.forEach(code=>{
  const s=S[code],b=B[code];
  const n=b.c.length,c=b.c,j=n-1;
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let out='';
  for(let k=n-14;k<n;k++){const p=c[k-1];const ch=(c[k]/p-1)*100;
    out+=(ch>=L-0.6?'★':(ch<=-L+0.6?'▼':' '))+(ch>=0?'+':'')+ch.toFixed(1)+'% ';}
  const ma=(x)=>c.slice(-x).reduce((a,q)=>a+q,0)/x;
  const w61=c.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const w244=c.slice(-244),hi244=Math.max(...w244),lo244=Math.min(...w244);
  const sg=(d)=>{const p=c[n-1-d];return p?((c[n-1]/p-1)*100).toFixed(1)+'%':'-';};
  let tr=0;for(let k=n-14;k<n;k++)tr+=Math.max(b.h[k]-b.l[k],Math.abs(b.h[k]-c[k-1]),Math.abs(b.l[k]-c[k-1]));
  const ampPos=b.h[j]>b.l[j]?((c[j]-b.l[j])/(b.h[j]-b.l[j])*100).toFixed(0):'-';
  let v5=0,v20=0;for(let i=n-5;i<n;i++)v5+=b.v[i];for(let i=n-20;i<n;i++)v20+=b.v[i];
  const L2=/^(30|68)/.test(code)?19.4:9.4;
  let lu=0,fr=0;
  for(let k=Math.max(1,n-244);k<n;k++){const p=c[k-1];if(p<=0)continue;const ch=(c[k]/p-1)*100;
    if(ch>=L2-0.6)lu++;else if((b.h[k]/p-1)*100>=L2-0.6)fr++;}
  const pool=(LS.pool||[]).find(r=>r.code===code);
  const turn=(LS.turns||[]).find(r=>r.code===code);
  const lu10=s.prevClose*(1+L2/100);

  console.log('═══════ '+code+' '+s.name+'（'+s.seg+'）═══════');
  console.log('  收盘 '+s.price+' | 今日 '+s.chg+'% | 昨收 '+s.prevClose);
  console.log('  近14日:'+out);
  console.log('  今日K: 开'+b.o[j]+' 高'+b.h[j]+' 低'+b.l[j]+' 收'+c[j]+' | 振幅'+s.range_pct+'% | 收盘在当日振幅 '+ampPos+'%');
  console.log('  【资金】主力 '+((s.mainFlow||0)/1e8).toFixed(2)+'亿('+s.mainPct+'%) | 超大单 '+((s.xlFlow||0)/1e8).toFixed(2)+'亿'
    +' | 主力全池分位 '+rank(s.mainFlow||0)+'%');
  console.log('  【量能】成交 '+(s.amount/1e8).toFixed(2)+'亿 | 换手 '+s.turnover+'% | 近5日均/20日均 '+((v5/5)/(v20/20)).toFixed(2)+'倍');
  const pos61=((c[n-1]-lo)/(hi-lo))*100;
  const pos244=((c[n-1]-lo244)/(hi244-lo244))*100;
  const d20=((c[n-1]/ma(20)-1)*100).toFixed(1);
  const d60=((c[n-1]/ma(60)-1)*100).toFixed(1);
  console.log('  【位置】距MA20 '+d20+'% | 距MA60 '+d60+'%'
    +' | 61日区间位 '+pos61.toFixed(1)+'% | 244日区间位 '+pos244.toFixed(1)+'%');
  console.log('         MA5 '+ma(5).toFixed(2)+' MA10 '+ma(10).toFixed(2)+' MA20 '+ma(20).toFixed(2)+' MA60 '+ma(60).toFixed(2)+' MA250 '+(n>=250?ma(250).toFixed(2):'-'));
  console.log('         61日高 '+hi.toFixed(2)+'（还差'+(((hi/c[n-1]-1)*100).toFixed(1))+'%）| 61日低 '+lo.toFixed(2)+'（已涨'+(((c[n-1]/lo-1)*100).toFixed(1))+'%）');
  console.log('  【涨幅】近5日 '+sg(5)+' 近10日 '+sg(10)+' 近20日 '+sg(20)+' 近60日 '+sg(60)+' 近244日 '+sg(243));
  console.log('  【波动】ATR14 '+((tr/14)/c[n-1]*100).toFixed(2)+'% | 244日涨停 '+lu+'次 炸板 '+fr+'次 封板率 '+(lu+fr>0?Math.round(lu/(lu+fr)*100):0)+'%');
  console.log('  【估值】PE(TTM) '+(s.pe==null?'-':s.pe)+' | 流通 '+Math.round(s.fcap/1e8)+'亿 | 总市值 '+Math.round(s.mcap/1e8)+'亿');
  console.log('  【关键位】明日涨停价 '+lu10.toFixed(2)+'（空间 '+(((lu10/s.price-1)*100).toFixed(1))+'%）'
    +' | 1.5ATR '+(c[n-1]-1.5*tr/14).toFixed(2)+' | 今收x0.92 '+(c[n-1]*0.92).toFixed(2));
  console.log('  【看板】观察池 '+(pool?'是 距MA60'+pool.dev60.toFixed(1)+'% pos'+pool.pos.toFixed(1)+'% 量比'+pool.volRatio.toFixed(2)+' grade'+(pool.grade||'-'):'否')
    +' | 转折清单 '+(turn?'是 grade'+turn.grade:'否'));
  console.log('');
});

console.log('=== 关键对比：今日资金结构差异（决定谁更可信）===');
const rows=pick.map(code=>{
  const s=S[code];
  return {code,name:s.name,chg:s.chg,mf:s.mainFlow/1e8,xl:s.xlFlow/1e8,mfPct:s.mainPct,to:s.turnover,
    amt:s.amount/1e8,rank:rank(s.mainFlow||0)};
});
rows.forEach(r=>{
  const ratio=r.mf!==0?((r.xl/r.mf)*100).toFixed(0)+'%':'—';
  console.log('  '+r.name.padEnd(6)+'今日'+String(r.chg+'%').padStart(7)
    +' | 主力'+r.mf.toFixed(2)+'亿('+r.mfPct+'%) | 超大单'+r.xl.toFixed(2)+'亿'
    +' | 超大单/主力 '+ratio.padStart(7)
    +' | 换手'+String(r.to+'%').padStart(7)+' | 成交'+r.amt.toFixed(2)+'亿 | 全池分位'+r.rank);
});
console.log('');
console.log('  判读：超大单/主力 >100% = 大额买单无对冲卖单（净买入结构）');
console.log('        超大单/主力 >>100% 但主力总额小 = 有大额卖单对冲（派发嫌疑）');
console.log('');

console.log('=== 两只在 AI应用/办公+云软件 seg 内的位置对比 ===');
const seg=Object.keys(S).filter(k=>/AI应用\/办公|AI应用\/云软件/.test(S[k].seg||''));
seg.map(c=>({c,s:S[c]})).sort((a,b)=>b.s.chg-a.s.chg).forEach(({c,s})=>{
  const b=B[c];let ex='';
  if(b&&b.c&&b.c.length>70){const n=b.c.length,cc=b.c;
    const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
    const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
    ex=' 距MA60'+(((cc[n-1]/m60)-1)*100).toFixed(1)+'% 区间位'+((((cc[n-1]-lo)/(hi-lo))*100).toFixed(1))+'%';
  }
  const mark=(c===pick[0]||c===pick[1])?'★':'';
  console.log('  '+mark+' '+c+' '+s.name.padEnd(7)+String(s.chg+'%').padStart(8)+' | 主力'+((s.mainFlow||0)/1e8).toFixed(2).padStart(7)+'亿('+String(s.mainPct+'%').padStart(7)+') | 换手'+String(s.turnover+'%').padStart(7)+ex);
});
let smf=0,sup=0;
seg.forEach(k=>{smf+=(S[k].mainFlow||0);if((S[k].chg||0)>0)sup++;});
console.log('  ── seg 合计 '+seg.length+'只 | 主力'+(smf/1e8).toFixed(2)+'亿 | 上涨'+sup+'/'+seg.length);