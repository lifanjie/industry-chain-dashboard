// 铜峰电子 600237 持仓决策（10/15 收盘口径），成本 9.18
const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');
const code='600237';
const COST=9.18;

const s=S[code], b=B[code];
if(!s){console.log('快照无此票');process.exit(0);}
const n=b.c.length, c=b.c, j=n-1;
const ma=(k)=>c.slice(-k).reduce((a,x)=>a+x,0)/k;
const w61=c.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
const w244=c.slice(-244),hi244=Math.max(...w244),lo244=Math.min(...w244);
const sg=(d)=>{const p=c[j-d];return p?((c[j]/p-1)*100).toFixed(2)+'%':'-';};
let tr=0;for(let i=n-14;i<n;i++)tr+=Math.max(b.h[i]-b.l[i],Math.abs(b.h[i]-c[i-1]),Math.abs(b.l[i]-c[i-1]));
const atr=tr/14;
let amp=0;for(let i=n-60;i<n;i++)amp+=(b.h[i]-b.l[i])/c[i]*100;
let ab=0;for(let i=n-60;i<n;i++){const p=c[i-1];if(p>0)ab+=Math.abs((c[i]/p-1)*100);}
const L=9.4;
let lu=0,fr=0;
for(let i=Math.max(1,n-244);i<n;i++){const p=c[i-1];if(p<=0)continue;const ch=(c[i]/p-1)*100;
  if(ch>=L-0.6)lu++;else if((b.h[i]/p-1)*100>=L-0.6)fr++;}
let v5=0,v20=0;for(let i=n-5;i<n;i++)v5+=b.v[i];for(let i=n-20;i<n;i++)v20+=b.v[i];

console.log('=== 铜峰电子 '+code+' '+s.name+' ('+s.seg+') 10/15 收盘 ===');
console.log('收盘 '+s.price+' ('+s.chg+'%) | 前收 '+s.prevClose+' | 涨停价 '+(s.prevClose*1.10).toFixed(2));
console.log('今日 开'+b.o[j]+' 高'+b.h[j]+' 低'+b.l[j]+' | 收盘在当日振幅 '+Math.round((c[j]-b.l[j])/(b.h[j]-b.l[j])*100)+'%');
console.log('换手 '+s.turnover+'% | 成交 '+(s.amount/1e8).toFixed(2)+'亿 | 总市值 '+(s.mcap/1e8).toFixed(0)+'亿 | 流通 '+(s.fcap/1e8).toFixed(0)+'亿');

console.log('\n【资金】');
console.log('  主力 '+((s.mainFlow||0)/1e8).toFixed(2)+'亿 (净占比 '+s.mainPct+'%) | 超大单 '+((s.xlFlow||0)/1e8).toFixed(2)+'亿');
const allFlow=Object.keys(S).filter(x=>S[x].mainFlow!=null).map(x=>S[x].mainFlow).sort((a,b)=>a-b);
let cnt=0;for(const x of allFlow)if(x<(s.mainFlow||0))cnt++;
console.log('  全池 '+allFlow.length+' 只资金分位 '+(cnt/allFlow.length*100).toFixed(1)+'%');

console.log('\n【成本对照】你的成本 '+COST);
const pl=(s.price/COST-1)*100;
console.log('  浮动盈亏 '+(pl>=0?'+':'')+pl.toFixed(2)+'% ('+((s.price-COST).toFixed(2))+' 元/股)');
console.log('  距今日低点 '+b.l[j]+' = '+(((b.l[j]/COST-1)*100).toFixed(2))+'%');
console.log('  距1.5ATR止损 '+(c[j]-1.5*atr).toFixed(2)+' = '+(((c[j]-1.5*atr)/COST-1)*100).toFixed(2)+'%');
console.log('  距x0.92止损 '+(c[j]*0.92).toFixed(2)+' = '+(((c[j]*0.92)/COST-1)*100).toFixed(2)+'%');
console.log('  距涨停价 '+(s.prevClose*1.10).toFixed(2)+' = '+(((s.prevClose*1.10)/COST-1)*100).toFixed(2)+'%（涨停即赚）');
console.log('  距MA60 '+ma(60).toFixed(2)+' = '+(((ma(60)/COST-1)*100).toFixed(2))+'%（回本要涨多少）');

console.log('\n【均线】');
[['MA5',5],['MA10',10],['MA20',20],['MA60',60],['MA250',250]].forEach(([lb,k])=>{
  if(n<k)return;
  const v=ma(k);
  const d1=((s.price/v-1)*100).toFixed(2)+'%';
  const d2=((v/COST-1)*100).toFixed(2)+'%';
  console.log('  '+lb+' '+v.toFixed(2)+' | 现价距 '+d1+' | 该位距你成本 '+d2);
});

console.log('\n【位置】');
console.log('  61日高 '+hi.toFixed(2)+' 低 '+lo.toFixed(2)+' | 区间位 '+(((c[j]-lo)/(hi-lo))*100).toFixed(1)+'% | 距61日高 '+(((c[j]/hi-1)*100).toFixed(2))+'%');
console.log('  244日高 '+hi244.toFixed(2)+' 低 '+lo244.toFixed(2)+' | 244位 '+(((c[j]-lo244)/(hi244-lo244))*100).toFixed(1)+'% | 距244日高 '+(((c[j]/hi244-1)*100).toFixed(2))+'%');

console.log('\n【涨幅】5日'+sg(5)+' 10日'+sg(10)+' 20日'+sg(20)+' 60日'+sg(60)+' 244日'+sg(Math.min(243,n-1)));
console.log('\n【波动】ATR14 '+atr.toFixed(2)+' ('+(atr/c[j]*100).toFixed(2)+'%) | 60日均振幅 '+(amp/60).toFixed(2)+'% | 日均绝对涨跌 '+(ab/60).toFixed(2)+'%');
console.log('【涨停史】244日 '+lu+'涨停 / '+fr+'炸板 = 封板率 '+Math.round(lu/(lu+fr)*100)+'%');
console.log('【量能】近5日均量/近20日均量 '+((v5/5)/(v20/20)).toFixed(2)+'倍 | 今日量/20日均 '+(b.v[j]/(v20/20)).toFixed(2)+'倍');

console.log('\n【近14日K线】');
for(let i=n-14;i<n;i++){
  const p=c[i-1];const ch=(c[i]/p-1)*100;
  const vr=(b.v[i]-b.v[i-1])/b.v[i-1]*100;
  const mark=(ch>=9.4?'★涨停':(ch<=-9.4?'▼跌停':'  '));
  console.log('  '+mark+' '+ch.toFixed(2).padStart(7)+'%  收'+String(c[i]).padStart(6)+
    ' 高'+String(b.h[i]).padStart(6)+' 低'+String(b.l[i]).padStart(6)+
    ' 量'+String(b.v[i]).padStart(7)+' 量变'+(vr>=0?'+':'')+vr.toFixed(0)+'%');
}

console.log('\n【看板】');
const pool=(LS.pool||[]).find(r=>r.code===code);
const turn=(LS.turns||[]).find(r=>r.code===code);
console.log('  '+(pool?'池内 距MA60'+pool.dev60.toFixed(1)+'% pos'+pool.pos.toFixed(1)+'% 量比'+pool.volRatio.toFixed(2)+' grade'+(pool.grade||'-'):'不在观察池')+' | '+(turn?'★转折 grade'+turn.grade+' 止损'+turn.stopPrice:'不在转折清单'));

console.log('\n【估值】PE(TTM) '+s.pe+' | PB '+(s.pb_ratio??'-')+' | 股息 '+(s.dividend_ratio_ttm||0)+'%');

// 同业对照（被动元件/元件链 13 只）
console.log('\n=== 被动元件/元件链 13 只今日对照 ===');
const rel=Object.keys(S).filter(c=>/MLCC|电容|电感|晶振|被动元件|元件|新材料/.test(S[c].seg||''));
console.log('代码 名称'.padEnd(15)+'今日'.padStart(7)+'主力亿'.padStart(9)+'换手'.padStart(7)+'成交亿'.padStart(8)+'距MA60'.padStart(8)+'区间位'.padStart(7)+'  seg');
rel.map(c=>({c,s:S[c]})).sort((a,b)=>b.s.chg-a.s.chg).forEach(({c,s:ss})=>{
  const bb=B[c];let ex='';
  if(bb&&bb.c&&bb.c.length>70){const nn=bb.c.length,cc=bb.c;
    const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
    const w=cc.slice(-61),h2=Math.max(...w),l2=Math.min(...w);
    ex=((cc[nn-1]/m60-1)*100).toFixed(1)+'% '+(((cc[nn-1]-l2)/(h2-l2))*100).toFixed(1)+'%';}
  console.log((c+' '+ss.name).padEnd(15)+String(ss.chg+'%').padStart(7)+
    ((ss.mainFlow||0)/1e8).toFixed(2).padStart(9)+String(ss.turnover+'%').padStart(7)+
    ((ss.amount||0)/1e8).toFixed(1).padStart(8)+ex.padStart(17)+'  '+ss.seg);
});
let up=0;rel.forEach(c=>{if((S[c].chg||0)>0)up++;});
console.log('合计：上涨 '+up+'/'+rel.length+' | 主力合计 '+(rel.reduce((a,c)=>a+(S[c].mainFlow||0),0)/1e8).toFixed(2)+'亿');

// 全市场
const all=Object.keys(S).filter(c=>S[c].chg!=null);
let up2=0;all.forEach(c=>{if((S[c].chg||0)>0)up2++;});
console.log('\n全市场 '+all.length+'只 | 上涨 '+up2+'/'+all.length+' | 主力 '+(all.reduce((a,c)=>a+(S[c].mainFlow||0),0)/1e8).toFixed(2)+'亿');
