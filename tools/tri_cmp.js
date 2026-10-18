const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;

console.log('=== 关键：大金重工周五跌停缺口是否已补完 ===');
const b=B['002487'],n=b.c.length,c=b.c;
for(let i=n-6;i<n;i++){
  const p=c[i-1],ch=(c[i]/p-1)*100;
  console.log('  第'+i+'根 前收'+p.toFixed(2)+' 收'+c[i].toFixed(2)+' chg'+ch.toFixed(2)+'% 量'+b.v[i]+' 量变'+(((b.v[i]-b.v[i-1])/b.v[i-1])*100).toFixed(0)+'%');
}
console.log('  周五跌停收 '+c[n-2]+' → 今收 '+c[n-1]+' → 跌停前 '+c[n-3]);
console.log('  缺口已全补？ '+(c[n-1]>c[n-3]?'是':'否'));

console.log('');
console.log('=== 三只：资金连续性代理（量能倍数）===');
['002487','000993','002366'].forEach(code=>{
  const bb=B[code],s=S[code],nn=bb.c.length;
  const ma=(k)=>{let sum=0;for(let i=nn-k;i<nn;i++)sum+=bb.v[i];return sum/k;};
  console.log(code,s.name.padEnd(6)
   +' | 3日/20日 '+(ma(3)/ma(20)).toFixed(2)
   +' | 5日/20日 '+(ma(5)/ma(20)).toFixed(2)
   +' | 10日/20日 '+(ma(10)/ma(20)).toFixed(2)
   +' | 今日量/20日均 '+(bb.v[nn-1]/ma(20)).toFixed(2));
});

console.log('');
console.log('=== 明日空间测算 ===');
[['002487','大金重工'],['000993','闽东电力'],['002366','融发核电']].forEach(([code,nm])=>{
  const s=S[code],bb=B[code],nn=bb.c.length;
  const lu=s.prevClose*1.10;
  const ma20=bb.c.slice(-20).reduce((a,x)=>a+x,0)/20;
  const ma60=bb.c.slice(-60).reduce((a,x)=>a+x,0)/60;
  const hi61=Math.max(...bb.c.slice(-61));
  const spc=((lu/s.price-1)*100).toFixed(1);
  const d20=((s.price/ma20-1)*100).toFixed(1);
  const d60=((s.price/ma60-1)*100).toFixed(1);
  const need=((hi61/s.price-1)*100).toFixed(1);
  console.log(nm.padEnd(6)+'现价'+s.price+' | 明日涨停价'+lu.toFixed(2)+'（空间'+spc+'%）'
   +' | 距MA20 '+d20+'% | 距MA60 '+d60+'%'
   +' | 61日高'+hi61.toFixed(2)+'（还差'+need+'%）');
});

console.log('');
console.log('=== 板块今日资金（项目口径）===');
['风电','核电','电网/特高压设备','电力运营'].forEach(sg=>{
  const codes=Object.keys(S).filter(k=>S[k].seg===sg);
  const mf=codes.reduce((a,k)=>a+(S[k].mainFlow||0),0);
  const up=codes.filter(k=>(S[k].chg||0)>0).length;
  console.log('  '+String(sg).padEnd(12)+codes.length+'只 上涨'+up+'/'+codes.length+' 主力合计'+(mf/1e8).toFixed(2)+'亿');
});

console.log('');
console.log('=== 三只在全池 1075 只中的资金强度分位对比 ===');
const all=Object.keys(S);
const mfAll=all.map(k=>S[k].mainFlow||0).sort((a,b)=>a-b);
const rank=(v)=>{let c=0;for(const x of mfAll)if(x<v)c++;return (c/mfAll.length*100).toFixed(1)+'%';};
['002487','000993','002366'].forEach(code=>{
  const s=S[code];
  console.log(code,s.name.padEnd(6)+'主力'+(s.mainFlow/1e8).toFixed(2)+'亿 → 全池分位 '+rank(s.mainFlow)
    +' | 净占比'+(s.mainPct==null?'-':s.mainPct+'%')+' → 分位 '+rank(s.mainPct==null?-1e9:s.mainPct));
});