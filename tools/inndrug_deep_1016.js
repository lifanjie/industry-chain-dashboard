// 创新药 16日候选深挖
const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

const pick=['002422','688235','600276','002294','688331','603127','603087','000504'];
const allFlow=Object.keys(S).filter(c=>S[c].mainFlow!=null).map(c=>S[c].mainFlow).sort((a,b)=>a-b);
const rank=(v)=>{let c=0;for(const x of allFlow)if(x<v)c++;return (c/allFlow.length*100).toFixed(1);};

pick.forEach(code=>{
  const s=S[code],b=B[code];
  if(!s){console.log(code,'无快照');return;}
  console.log('\n========== '+code+' '+s.name+' ('+s.seg+') ==========');
  const n=b.c.length,c=b.c,j=n-1;
  const ma=(k)=>c.slice(-k).reduce((a,x)=>a+x,0)/k;
  const w61=c.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const w244=c.slice(-244),hi244=Math.max(...w244),lo244=Math.min(...w244);
  const L=/^(30|68)/.test(code)?19.4:9.4;
  const lu=s.prevClose*(1+L/100);
  let tr=0;for(let i=n-14;i<n;i++)tr+=Math.max(b.h[i]-b.l[i],Math.abs(b.h[i]-c[i-1]),Math.abs(b.l[i]-c[i-1]));
  const atr=tr/14;
  let v5=0,v20=0;for(let i=n-5;i<n;i++)v5+=b.v[i];for(let i=n-20;i<n;i++)v20+=b.v[i];

  console.log('【今日】收'+s.price+' ('+s.chg+'%) | 开'+b.o[j]+' 高'+b.h[j]+' 低'+b.l[j]);
  console.log('  收盘在当日振幅 '+Math.round((c[j]-b.l[j])/(b.h[j]-b.l[j])*100)+'% | 换手'+s.turnover+'% | 成交'+(s.amount/1e8).toFixed(2)+'亿 | 量比'+(s.volumeRatio||'-'));
  console.log('【资金】主力'+((s.mainFlow||0)/1e8).toFixed(2)+'亿 ('+s.mainPct+'%) | 超大单'+((s.xlFlow||0)/1e8).toFixed(2)+'亿 | 全池分位 '+rank(s.mainFlow||0)+'%');
  console.log('【均线】MA5 '+ma(5).toFixed(2)+' | MA10 '+ma(10).toFixed(2)+' | MA20 '+ma(20).toFixed(2)+' | MA60 '+ma(60).toFixed(2)+(n>=250?(' | MA250 '+ma(250).toFixed(2)):''));
  const d=(k)=>((c[j]/ma(k)-1)*100).toFixed(1)+'%';
  console.log('  距: MA5 '+d(5)+' | MA20 '+d(20)+' | MA60 '+d(60)+(n>=250?(' | 年线 '+d(250)):''));
  console.log('【位置】61日高 '+hi.toFixed(2)+' 低 '+lo.toFixed(2)+' | 区间位 '+(((c[j]-lo)/(hi-lo))*100).toFixed(1)+'%');
  console.log('  244日高 '+hi244.toFixed(2)+' 低 '+lo244.toFixed(2)+' | 244位 '+(((c[j]-lo244)/(hi244-lo244))*100).toFixed(1)+'% | 距244日高 '+(((c[j]/hi244-1)*100).toFixed(1))+'%');
  const sg=(d2)=>{const p=c[j-d2];return p?((c[j]/p-1)*100).toFixed(1)+'%':'-';};
  console.log('【涨幅】5日'+sg(5)+' 10日'+sg(10)+' 20日'+sg(20)+' 60日'+sg(60)+' 244日'+sg(Math.min(243,n-1)));
  console.log('【涨停史】244日涨停 '+(()=>{let x=0,f=0;for(let i=Math.max(1,n-244);i<n;i++){const p=c[i-1];if(p<=0)continue;const ch=(c[i]/p-1)*100;if(ch>=L-0.6)x++;else if((b.h[i]/p-1)*100>=L-0.6)f++;}return x+'涨停/'+f+'炸板=封板率'+Math.round(x/(x+f)*100)+'%';})());
  console.log('【波动】ATR14 '+atr.toFixed(2)+' ('+(atr/c[j]*100).toFixed(2)+'%) | 量能5/20 '+((v5/5)/(v20/20)).toFixed(2)+'倍');
  console.log('【关键位】明日涨停价 '+lu.toFixed(2)+'（空间 '+(((lu/s.price-1)*100).toFixed(1))+'%）| 1.5ATR止损 '+(c[j]-1.5*atr).toFixed(2)+' | x0.92 '+(c[j]*0.92).toFixed(2));
  console.log('  今日低点 '+b.l[j]+'（今日防守）| 今日均价约'+((s.open+s.high+s.low+s.price)/4).toFixed(2));
  const pool=(LS.pool||[]).find(r=>r.code===code);
  const turn=(LS.turns||[]).find(r=>r.code===code);
  console.log('【看板】'+(pool?'池内 距MA60'+pool.dev60.toFixed(1)+'% pos'+pool.pos.toFixed(1)+'% 量比'+pool.volRatio.toFixed(2):'不在池')+' | '+(turn?'★转折 grade'+turn.grade+' 止损'+turn.stopPrice:'不在转折清单'));
  // 近10日K
  let out='';
  for(let i=n-10;i<n;i++){const p=c[i-1];const ch=(c[i]/p-1)*100;out+=(ch>=L-0.6?'★':(ch<=-L+0.6?'▼':' '))+(ch>=0?'+':'')+ch.toFixed(1)+'% ';}
  console.log('【近10日K】'+out);
  console.log('【估值】PE(TTM) '+s.pe+' | PB '+s.pb_ratio+' | 总市值 '+(s.mcap/1e8).toFixed(0)+'亿 | 流通 '+(s.fcap/1e8).toFixed(0)+'亿 | 股息 '+(s.dividend_ratio_ttm||0)+'%');
});

// 板块整体
console.log('\n\n=== 板块资金与位置汇总 ===');
const inn=Object.keys(S).filter(k=>S[k].seg==='创新药');
const cxo=Object.keys(S).filter(k=>S[k].seg==='CXO');
function stat(list,label){
  const up=list.filter(c=>(S[c].chg||0)>0).length;
  const mf=list.reduce((a,c)=>a+(S[c].mainFlow||0),0);
  const sc=list.reduce((a,c)=>a+(S[c].chg||0),0)/list.length;
  const inPool=list.filter(c=>(LS.pool||[]).some(p=>p.code===c)).length;
  const inTurn=list.filter(c=>(LS.turns||[]).some(p=>p.code===c)).length;
  console.log(label+' '+list.length+'只 | 等权'+sc.toFixed(2)+'% | 上涨'+up+'/'+list.length+
    ' | 主力'+(mf/1e8).toFixed(2)+'亿 | 在池'+inPool+' 在转折'+inTurn);
}
stat(inn,'创新药');
stat(cxo,'CXO ');
// 全市场对照
const all=Object.keys(S).filter(c=>S[c].chg!=null);
let up=0;all.forEach(c=>{if((S[c].chg||0)>0)up++;});
console.log('全市场 '+all.length+'只 | 上涨'+up+'/'+all.length+' | 主力'+(all.reduce((a,c)=>a+(S[c].mainFlow||0),0)/1e8).toFixed(2)+'亿');

// 医药全池今日涨幅TOP
console.log('\n=== 医药链今日涨幅 TOP8（含CXO/疫苗/中药）===');
const medAll=[...new Set([...inn,...cxo])];
medAll.map(c=>({c,s:S[c]})).sort((a,b)=>b.s.chg-a.s.chg).slice(0,8).forEach(({c,s})=>{
  console.log('  '+c,s.name.padEnd(7),String(s.chg+'%').padStart(7),'| 主力'+((s.mainFlow||0)/1e8).toFixed(2).padStart(7)+'亿('+String(s.mainPct+'%').padStart(7)+')','| seg',s.seg);
});
