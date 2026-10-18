// 浙江世宝 002703 持仓决策复核（10/15 收盘口径），成本约 16.18（亏10个点）
const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');
const code='002703';
const COST=14.56/0.9;  // 以 10/15 收盘 14.56 为基准反推

const s=S[code], b=B[code];
if(!s||!b){console.log('缺数据');process.exit(0);}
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
const allFlow=Object.keys(S).filter(x=>S[x].mainFlow!=null).map(x=>S[x].mainFlow).sort((a,b)=>a-b);
let cnt=0;for(const x of allFlow)if(x<(s.mainFlow||0))cnt++;

console.log('=== 浙江世宝 '+code+' ('+s.seg+') 10/15 收盘 ===');
console.log('收盘 '+s.price+' ('+s.chg+'%) | 前收 '+s.prevClose+' | 明日涨停 '+(s.prevClose*1.10).toFixed(2));
console.log('今日 开'+b.o[j]+' 高'+b.h[j]+' 低'+b.l[j]+' | 收盘在当日振幅 '+Math.round((c[j]-b.l[j])/(b.h[j]-b.l[j])*100)+'%');
console.log('换手 '+s.turnover+'% | 成交 '+(s.amount/1e8).toFixed(2)+'亿 | 总市值 '+(s.mcap/1e8).toFixed(0)+'亿 | 流通 '+(s.fcap/1e8).toFixed(0)+'亿');

console.log('\n【成本对照】你的成本约 '+COST.toFixed(2)+'（按亏10个点反推）');
console.log('  浮动盈亏 '+(((s.price/COST-1)*100).toFixed(2))+'% ('+(s.price-COST).toFixed(2)+' 元/股)');
console.log('  回本需涨 '+(((COST/s.price-1)*100).toFixed(2))+'%');
console.log('  → 你大概率是在 8-9 月 16 元以上买的（8月曾冲 20.58、9月回落至 14 附近）');

console.log('\n【资金】');
console.log('  主力 '+((s.mainFlow||0)/1e8).toFixed(2)+'亿 (净占比 '+s.mainPct+'%) | 超大单 '+((s.xlFlow||0)/1e8).toFixed(2)+'亿');
console.log('  全池 '+allFlow.length+' 只资金分位 '+(cnt/allFlow.length*100).toFixed(1)+'%');

console.log('\n【均线】（关键：与成本对照）');
[['MA5',5],['MA10',10],['MA20',20],['MA60',60],['MA120',120],['MA250',250]].forEach(([lb,k])=>{
  if(n<k)return;
  const v=ma(k);
  const dc=((v/COST-1)*100).toFixed(2)+'%';
  console.log('  '+lb+' '+v.toFixed(2)+' | 现价距 '+(((s.price/v-1)*100).toFixed(2))+'% | 该位距你成本 '+dc+(dc>0?' ←站上即解套':''));
});

console.log('\n【位置】');
console.log('  61日高 '+hi.toFixed(2)+' 低 '+lo.toFixed(2)+' | 区间位 '+(((c[j]-lo)/(hi-lo))*100).toFixed(1)+'% | 距61日高 '+(((c[j]/hi-1)*100).toFixed(2))+'%');
console.log('  244日高 '+hi244.toFixed(2)+' 低 '+lo244.toFixed(2)+' | 244位 '+(((c[j]-lo244)/(hi244-lo244))*100).toFixed(1)+'% | 距244日高 '+(((c[j]/hi244-1)*100).toFixed(2))+'%');
console.log('  61日低 '+lo.toFixed(2)+' → 距你成本 '+(((lo/COST-1)*100).toFixed(2))+'%');
console.log('  244日高 '+hi244.toFixed(2)+' → 距你成本 '+(((hi244/COST-1)*100).toFixed(2))+'%（回到244高才解套）');

console.log('\n【涨幅】5日'+sg(5)+' 10日'+sg(10)+' 20日'+sg(20)+' 60日'+sg(60)+' 244日'+sg(Math.min(243,n-1)));
console.log('【波动】ATR14 '+atr.toFixed(2)+' ('+(atr/c[j]*100).toFixed(2)+'%) | 60日均振幅 '+(amp/60).toFixed(2)+'% | 日均绝对涨跌 '+(ab/60).toFixed(2)+'%');
console.log('【涨停史】244日 '+lu+'涨停/'+fr+'炸板='+(lu+fr>0?Math.round(lu/(lu+fr)*100):0)+'%');
console.log('【量能】5日均/20日均 '+((v5/5)/(v20/20)).toFixed(2)+'倍 | 今日量/20日均 '+(b.v[j]/(v20/20)).toFixed(2)+'倍');
console.log('【估值】PE(TTM) '+(s.pe==null?'-':s.pe)+' | PB '+(s.pb_ratio??'-')+' | 股息 '+(s.dividend_ratio_ttm||0)+'%');

console.log('\n【近14日K】');
for(let i=n-14;i<n;i++){
  const p=c[i-1];const ch=(c[i]/p-1)*100;
  const vr=(b.v[i]-b.v[i-1])/b.v[i-1]*100;
  const mark=(ch>=L-0.6?'★涨停':(ch<=-L+0.6?'▼跌停':(ch>=9.4?'☆大涨':(ch<=-9.4?'☆大跌':'  '))));
  console.log('  '+mark+' '+ch.toFixed(2).padStart(7)+'%  收'+String(c[i]).padStart(6)+
    ' 高'+String(b.h[i]).padStart(6)+' 低'+String(b.l[i]).padStart(6)+' 量变'+(vr>=0?'+':'')+vr.toFixed(0)+'%');
}

const pool=(LS.pool||[]).find(r=>r.code===code);
const turn=(LS.turns||[]).find(r=>r.code===code);
console.log('\n【看板】'+(pool?'池内 距MA60'+pool.dev60.toFixed(1)+'% pos'+pool.pos.toFixed(1)+'% 量比'+pool.volRatio.toFixed(2)+' grade'+(pool.grade||'-'):'不在观察池')+' | '+(turn?'★转折 grade'+turn.grade+' 止损'+turn.stopPrice:'不在转折清单'));

console.log('\n【关键位】');
console.log('  明日涨停 '+(s.prevClose*1.10).toFixed(2)+'（'+(((s.prevClose*1.10/s.price-1)*100).toFixed(1))+'%）');
console.log('  今日高 '+b.h[j]+' | 今日低 '+b.l[j]+'（'+(((b.l[j]/s.price-1)*100).toFixed(2))+'%）');
console.log('  MA60 '+ma(60).toFixed(2)+'（'+(((ma(60)/s.price-1)*100).toFixed(2))+'%）');
console.log('  1.5ATR止损 '+(c[j]-1.5*atr).toFixed(2)+' | x0.92 '+(c[j]*0.92).toFixed(2));
console.log('  ★ 上次给的止损 14.00：现价 '+s.price+' 已'+(s.price>14?'在其上方':'在其下方'));

// 同业：汽车零部件/转向系统
console.log('\n=== 汽车零部件相关 seg 今日 ===');
const g={};
Object.keys(S).forEach(c=>{const k=S[c].seg||'(空)';if(!g[k])g[k]=[];g[k].push(c);});
Object.keys(g).filter(k=>/汽|零部件|转向|底盘|车辆/.test(k)).sort().forEach(k=>{
  const cs=g[k];
  const sc=cs.reduce((a,c)=>a+(S[c].chg||0),0)/cs.length;
  const mf=cs.reduce((a,c)=>a+(S[c].mainFlow||0),0);
  const up=cs.filter(c=>(S[c].chg||0)>0).length;
  console.log('  '+k.padEnd(16)+String(cs.length).padStart(3)+'只| 等权'+sc.toFixed(2).padStart(7)+'% | 上涨'+String(up+'/'+cs.length).padStart(7)+' | 主力'+(mf/1e8).toFixed(2).padStart(8)+'亿');
});

// seg 里的同行个股
const rel=g['汽车零部件']||[];
if(rel.length){
  console.log('\n=== 汽车零部件 seg '+rel.length+' 只（今日）===');
  rel.map(c=>({c,s:S[c]})).sort((a,b)=>b.s.chg-a.s.chg).slice(0,14).forEach(({c,s})=>{
    const bb=B[c];let ex='';
    if(bb&&bb.c&&bb.c.length>70){const nn=bb.c.length,cc=bb.c;
      const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
      const w=cc.slice(-61),h2=Math.max(...w),l2=Math.min(...w);
      ex=((cc[nn-1]/m60-1)*100).toFixed(1)+'% '+(((cc[nn-1]-l2)/(h2-l2))*100).toFixed(1)+'%';}
    const mark=(c===code?'★':'');
    console.log('  '+mark+(c+' '+s.name).padEnd(16)+String(s.chg+'%').padStart(8)+
      ((s.mainFlow||0)/1e8).toFixed(2).padStart(8)+String(s.turnover+'%').padStart(7)+ex.padStart(17)+'  PE '+String(s.pe==null?'-':s.pe).padStart(7));
  });
}

const all=Object.keys(S).filter(x=>S[x].chg!=null);
let up2=0;all.forEach(x=>{if((S[x].chg||0)>0)up2++;});
console.log('\n全市场 '+all.length+'只 | 上涨 '+up2+'/'+all.length+' | 主力 '+(all.reduce((a,x)=>a+(S[x].mainFlow||0),0)/1e8).toFixed(2)+'亿');
