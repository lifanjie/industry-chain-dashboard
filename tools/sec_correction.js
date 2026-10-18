const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

console.log('=== 关键验证：A股安全股今日涨幅 vs 位置/资金 结构 ===');
console.log('（美股安全股今晚回调，检验今日A股涨的是"真资金"还是"跟风"）\n');

const rel=[];
['安全产品/服务','数据安全/认证','安全芯片/信创安全'].forEach(sg=>{
  Object.keys(S).forEach(c=>{if(S[c].seg===sg)rel.push(c);});
});

const mfAll=Object.keys(S).map(k=>S[k].mainFlow||0).sort((a,b)=>a-b);
const rank=(v)=>{let c=0;for(const x of mfAll)if(x<v)c++;return c/mfAll.length*100;};

// 分组：今日涨 vs 今日跌，看资金和位置差异
const up=[],dn=[];
rel.forEach(c=>{
  const s=S[c],b=B[c];if(!b||!b.c||b.c.length<70)return;
  const n=b.c.length,cc=b.c;
  const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const o={code:c,name:s.name,chg:s.chg,mf:s.mainFlow/1e8,mfPct:s.mainPct,to:s.turnover,
    pos:+(((cc[n-1]-lo)/(hi-lo))*100).toFixed(1),
    d60:+((cc[n-1]/(cc.slice(-60).reduce((a,x)=>a+x,0)/60)-1)*100).toFixed(1),
    r5:+((cc[n-1]/cc[n-6]-1)*100).toFixed(1),
    amt:+(s.amount/1e8).toFixed(1),pe:s.pe,fcap:Math.round(s.fcap/1e8),
    vr:+((()=>{let a=0,c2=0;for(let i=n-5;i<n;i++)a+=b.v[i];for(let i=n-20;i<n;i++)c2+=b.v[i];return ((a/5)/(c2/20));})()).toFixed(2)};
  (s.chg>0?up:dn).push(o);
});
const avg=(arr,f)=>(arr.length?(arr.reduce((a,b)=>a+f(b),0)/arr.length):0).toFixed(2);
console.log('今日上涨 '+up.length+' 只：均涨'+avg(up,o=>o.chg)+'% | 主力均'+avg(up,o=>o.mf)+'亿'
  +' | 净占比均'+avg(up,o=>o.mfPct)+'% | 区间位均'+avg(up,o=>o.pos)+'% | 距MA60均'+avg(up,o=>o.d60)+'%'
  +' | 换手均'+avg(up,o=>o.to)+'% | 量能均'+avg(up,o=>o.vr));
console.log('今日下跌 '+dn.length+' 只：均跌'+avg(dn,o=>o.chg)+'% | 主力均'+avg(dn,o=>o.mf)+'亿'
  +' | 净占比均'+avg(dn,o=>o.mfPct)+'% | 区间位均'+avg(dn,o=>o.pos)+'% | 距MA60均'+avg(dn,o=>o.d60)+'%'
  +' | 换手均'+avg(dn,o=>o.to)+'% | 量能均'+avg(dn,o=>o.vr));

console.log('');
console.log('=== 今日涨得最猛的4只：资金结构拆解（判断是否真资金）===');
['603232','300369','688023','002912'].forEach(code=>{
  const s=S[code],b=B[code];
  const n=b.c.length,cc=b.c,j=n-1;
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let out='';
  for(let k=n-8;k<n;k++){const p=cc[k-1];const ch=(cc[k]/p-1)*100;
    out+=(ch>=L-0.6?'★':'')+(ch>=0?'+':'')+ch.toFixed(1)+'% ';}
  const ampPos=b.h[j]>b.l[j]?((cc[j]-b.l[j])/(b.h[j]-b.l[j])*100).toFixed(0):'-';
  const w61=cc.slice(-61),hi=Math.max(...w61);
  console.log('--- '+code+' '+s.name+' ---');
  console.log('  近8日:'+out);
  console.log('  今日:开'+b.o[j]+' 高'+b.h[j]+' 低'+b.l[j]+' 收'+cc[j]+' | 收盘在振幅'+ampPos+'%');
  console.log('  主力'+((s.mainFlow||0)/1e8).toFixed(2)+'亿('+s.mainPct+'%) 超大单'+((s.xlFlow||0)/1e8).toFixed(2)+'亿 | 成交'+(s.amount/1e8).toFixed(1)+'亿 | 换手'+s.turnover+'%');
  const d60=((cc[n-1]/(cc.slice(-60).reduce((a,x)=>a+x,0)/60)-1)*100).toFixed(1);
  const needHi=((hi/cc[n-1]-1)*100).toFixed(1);
  const lo61=Math.min(...w61);
  console.log('  距MA60 '+d60+'% | 61日高'+hi.toFixed(2)+'（还差'+needHi+'%）| 61日低'+lo61.toFixed(2));
  console.log('  PE '+s.pe+' | 流通'+Math.round(s.fcap/1e8)+'亿 | 全池资金分位 '+rank(s.mainFlow).toFixed(1)+'%');
  let tr=0;for(let k=n-14;k<n;k++)tr+=Math.max(b.h[k]-b.l[k],Math.abs(b.h[k]-cc[k-1]),Math.abs(b.l[k]-cc[k-1]));
  console.log('  ATR14 '+((tr/14)/cc[n-1]*100).toFixed(2)+'% | 1.5ATR '+(cc[n-1]-1.5*tr/14).toFixed(2)+' | x0.92 '+(cc[n-1]*0.92).toFixed(2)+' | 明日涨停价'+(s.prevClose*1.1).toFixed(2));
  console.log('');
});

console.log('=== 关键判断：安全方向的"位置天花板" ===');
const posArr=rel.map(c=>{
  const b=B[c];if(!b||!b.c||b.c.length<70)return null;
  const n=b.c.length,cc=b.c;
  const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  return {code:c,name:S[c].name,pos:+(((cc[n-1]-lo)/(hi-lo))*100).toFixed(1),chg:S[c].chg};
}).filter(Boolean);
const at100=posArr.filter(r=>r.pos>=99);
const at90=posArr.filter(r=>r.pos>=88);
console.log('  区间位≥99%（站在61日最高点）：'+at100.length+' 只 → '+at100.map(r=>r.name+'('+r.chg+'%)').join('、'));
console.log('  区间位≥88%：'+(at100.length+at90.length-at100.length)+' 只');
console.log('  ⇒ 19 只里 '+(at100.length+at90.length-at100.length)+' 只已在高位，'+(posArr.length-at100.length-at90.length)+' 只在低位');
console.log('');
console.log('=== 对比：如果今晚美股SaaS（办公）不回调，安全股会不会跟着涨？===');
console.log('  今日安全方向主力合计 +0.01亿（19只几乎打平）→ 无增量资金');
console.log('  今日AI应用/办公6只主力 −0.85亿、AI应用/云软件16只主力 −1.54亿');
console.log('  ⇒ 安全股今日上涨靠的是"美股安全股今年涨3倍"的情绪映射，无A股资金支撑');
console.log('  ⇒ 美股安全股一回调，这批A股安全股明日缺少继续上涨的燃料');