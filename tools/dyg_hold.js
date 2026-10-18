const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

const code='300821';
const s=S[code], b=B[code];
if(!s){console.log('快照无此票');process.exit(0);}
const n=b.c.length, c=b.c, j=n-1;

console.log('=== 东岳硅材 '+code+'（'+s.seg+'）10/12 收盘 ===');
console.log('  收盘 '+s.price+' | 今日 '+s.chg+'% | 昨收 '+s.prevClose+' | 开 '+s.open+' 高 '+s.high+' 低 '+s.low);
const ampPos=b.h[j]>b.l[j]?((c[j]-b.l[j])/(b.h[j]-b.l[j])*100).toFixed(0):'-';
console.log('  今日收盘在当日振幅 '+ampPos+'% | 振幅 '+(((b.h[j]-b.l[j])/c[j-1]*100).toFixed(2))+'%');
console.log('');
console.log('  【资金】主力 '+((s.mainFlow||0)/1e8).toFixed(2)+'亿('+s.mainPct+'%) | 超大单 '+((s.xlFlow||0)/1e8).toFixed(2)+'亿');
console.log('  【量能】成交 '+(s.amount/1e8).toFixed(2)+'亿 | 换手 '+s.turnover+'%');

const all=Object.keys(S).filter(x=>S[x].mainFlow!=null);
const mfAll=all.map(x=>S[x].mainFlow||0).sort((a,b)=>a-b);
let c1=0; for(const x of mfAll) if(x<(s.mainFlow||0)) c1++;
console.log('  主力净额全池分位 '+(c1/mfAll.length*100).toFixed(1)+'%（全池'+all.length+'只）');

console.log('');
const ma=(k)=>c.slice(-k).reduce((a,x)=>a+x,0)/k;
console.log('  【均线】MA5 '+ma(5).toFixed(2)+' MA10 '+ma(10).toFixed(2)+' MA20 '+ma(20).toFixed(2));
console.log('         MA60 '+ma(60).toFixed(2)+' MA120 '+(n>=120?ma(120).toFixed(2):'-')+' MA250 '+(n>=250?ma(250).toFixed(2):'-'));
const dist=(k)=>((c[j]/ma(k)-1)*100).toFixed(1);
console.log('  【距离】距MA5 '+dist(5)+'% | 距MA10 '+dist(10)
  +'% | 距MA20 '+dist(20)+'% | 距MA60 '+dist(60)+'%');
if(n>=250)console.log('         距年线 '+dist(250)+'%');

const w61=c.slice(-61), hi=Math.max(...w61), lo=Math.min(...w61);
const w244=c.slice(-244), hi244=Math.max(...w244), lo244=Math.min(...w244);
console.log('  【位置】61日高 '+hi.toFixed(2)+'（现价距高'+(((c[j]/hi-1)*100).toFixed(1))+'%）| 61日低 '+lo.toFixed(2)+'（现价距低+'+(((c[j]/lo-1)*100).toFixed(1))+'%）');
console.log('         61日区间位 '+(((c[j]-lo)/(hi-lo))*100).toFixed(1)+'% | 244日区间位 '+(((c[j]-lo244)/(hi244-lo244))*100).toFixed(1)+'%');

const sg=(d)=>{const p=c[j-d];return p?((c[j]/p-1)*100).toFixed(1)+'%':'-';};
console.log('  【涨幅】近5日 '+sg(5)+' 近10日 '+sg(10)+' 近20日 '+sg(20)+' 近60日 '+sg(60)+' 近120日 '+sg(120)+' 近244日 '+sg(243));
// 历史最高
const all244=c.slice(-244);
const allHi=Math.max(...all244), allHiIdx=c.lastIndexOf(allHi);
console.log('         244日最高 '+allHi.toFixed(2)+'（出现在距末根 '+(n-1-allHiIdx)+' 根前）| 现价距该高点 '+(((c[j]/allHi-1)*100).toFixed(1))+'%');

let amp=0; for(let i=n-60;i<n;i++) amp+=(b.h[i]-b.l[i])/c[i]*100;
let tr=0; for(let i=n-14;i<n;i++) tr+=Math.max(b.h[i]-b.l[i],Math.abs(b.h[i]-c[i-1]),Math.abs(b.l[i]-c[i-1]));
console.log('  【波动】60日均振幅 '+(amp/60).toFixed(2)+'% | ATR14 '+((tr/14)/c[j]*100).toFixed(2)+'%');
console.log('         1.5ATR止损 '+(c[j]-1.5*tr/14).toFixed(2)+' | 2ATR '+(c[j]-2*tr/14).toFixed(2)+' | 今收x0.92 '+(c[j]*0.92).toFixed(2));

console.log('');
console.log('  【近30日K线】');
const L=/^(30|68)/.test(code)?19.4:9.4;
for(let i=n-30;i<n;i+=1){
  const p=c[i-1]; const ch=(c[i]/p-1)*100;
  const mark=(ch>=L-0.6?'★涨停':(ch<=-L+0.6?'▼跌停':''));
  if(ch>=L-0.6||ch<=-L-0.6||i>=n-8||i%5===0)
    console.log('    第'+String(i).padStart(3)+'根 '+mark+' chg '+(ch>=0?'+':'')+ch.toFixed(2).padStart(6)+'% 收 '+String(c[i]).padStart(7)+' 量 '+b.v[i]);
}

console.log('');
console.log('  【涨停历史】近244交易日涨停统计：');
let lu=0,fr=0,hits=[];
for(let i=Math.max(1,n-244);i<n;i++){
  const p=c[i-1]; if(p<=0)continue;
  const ch=(c[i]/p-1)*100;
  if(ch>=L-0.6){lu++;hits.push([i,ch,c[i]]);} else if((b.h[i]/p-1)*100>=L-0.6) fr++;
}
console.log('    涨停 '+lu+'次 | 炸板 '+fr+'次 | 封板率 '+(lu+fr>0?Math.round(lu/(lu+fr)*100):0)+'%');
console.log('    涨停日（距末根根数 / 价格）:');
hits.forEach(h=>console.log('      '+String(n-1-h[0]).padStart(4)+'根前  收 '+h[2].toFixed(2)+'  ('+h[1].toFixed(1)+'%)'));

console.log('');
const p=(LS.pool||[]).find(r=>r.code===code);
const t=(LS.turns||[]).find(r=>r.code===code);
console.log('  【看板】观察池 '+(p?('是 距MA60'+p.dev60.toFixed(1)+'% pos'+p.pos.toFixed(1)+'% 量比'+p.volRatio.toFixed(2)+' grade'+(p.grade||'-')):'否')
  +' | 转折清单 '+(t?('是 grade'+t.grade+' 止损'+t.stopPrice):'否'));
console.log('  【估值】PE(TTM) '+s.pe+' | PB? | 总市值 '+(s.mcap/1e8).toFixed(0)+'亿 | 流通 '+(s.fcap/1e8).toFixed(0)+'亿');

// 同行业对比
console.log('');
console.log('  【同行业对比：硅材料/有机硅】');
Object.keys(S).forEach(x=>{
  const o=S[x];
  if(/硅|有机硅|化工新材料|半导体材料/.test(o.seg||'')&&x!==code){
    const bb=B[x]; let ex='';
    if(bb&&bb.c&&bb.c.length>70){const m=bb.c.slice(-60).reduce((a,q)=>a+q,0)/60;
      const w=bb.c.slice(-61),h2=Math.max(...w),l2=Math.min(...w);
      ex=' 距MA60'+(((bb.c[bb.c.length-1]/m)-1)*100).toFixed(1)+'% 区间位'+((((bb.c[bb.c.length-1]-l2)/(h2-l2))*100).toFixed(1))+'%';}
    console.log('    '+x+' '+o.name.padEnd(7)+String(o.chg+'%').padStart(8)+' | 主力'+((o.mainFlow||0)/1e8).toFixed(2).padStart(7)+'亿('+String(o.mainPct+'%').padStart(7)+') | 换手'+String(o.turnover+'%').padStart(7)+' | PE'+String(o.pe).padStart(8)+ex);
  }
});