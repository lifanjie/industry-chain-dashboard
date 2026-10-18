const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

const all=Object.keys(S).filter(c=>S[c].mainFlow!=null);
const mfAll=all.map(k=>S[k].mainFlow||0).sort((a,b)=>a-b);
const rank=(v)=>{let c=0;for(const x of mfAll)if(x<v)c++;return (c/mfAll.length*100);};
const f=(v,p)=>String(v==null?'-':v).padStart(p);

console.log('=== 思路转换：不看"外盘映射"，看"今日真正逆势吸金+位置未过热" ===\n');

// 维度1：今日上涨 且 主力净流入 且 主力分位>=80 且 位置未过热（距MA60<+5%, 区间位<70%）
const pool1=all.filter(c=>{
  const s=S[c],b=B[c];
  if(!b||!b.c||b.c.length<250)return false;
  if(/ST|退/.test(s.name))return false;
  const n=b.c.length,cc=b.c;
  const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
  const d60=(cc[n-1]/m60-1)*100;
  const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const pos=hi>lo?((cc[n-1]-lo)/(hi-lo))*100:100;
  return s.chg>0&&s.mainFlow>0&&rank(s.mainFlow)>=80&&d60<5&&pos<70;
});
console.log('【条件A】今日上涨+主力分位≥80+距MA60<+5%+区间位<70%  → '+pool1.length+'只');
pool1.sort((a,b)=>S[b].mainFlow-S[a].mainFlow).forEach(code=>{
  const s=S[code],b=B[code],n=b.c.length,cc=b.c;
  let tr=0;for(let i=n-14;i<n;i++)tr+=Math.max(b.h[i]-b.l[i],Math.abs(b.h[i]-cc[i-1]),Math.abs(b.l[i]-cc[i-1]));
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let lu=0;for(let i=Math.max(1,n-244);i<n;i++){const p=cc[i-1];if(p>0&&(cc[i]/p-1)*100>=L)lu++;}
  const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
  const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const d60=((cc[n-1]/m60-1)*100).toFixed(1),pos=(((cc[n-1]-lo)/(hi-lo))*100).toFixed(1);
  const p=(LS.pool||[]).find(r=>r.code===code);
  const t=(LS.turns||[]).find(r=>r.code===code);
  let amp='';
  const ampPos=b.h[n-1]>b.l[n-1]?((cc[n-1]-b.l[n-1])/(b.h[n-1]-b.l[n-1])*100).toFixed(0):'-';
  amp='收振幅'+ampPos+'%';
  console.log('  '+(code+' '+s.name).padEnd(15)+f(s.price,8)+f(s.chg+'%',7)+f((s.mainFlow/1e8).toFixed(2),8)+f(s.mainPct+'%',7)
    +f(rank(s.mainFlow).toFixed(0)+'%',6)+f(d60+'%',8)+f(pos+'%',7)+f((tr/14/cc[n-1]*100).toFixed(1)+'%',6)+String(lu).padStart(5)
    +f(s.pe,8)+f((s.amount/1e8).toFixed(1),7)+' '+amp.padEnd(10)+(p?'池'+(p.grade||'-'):'-')+(t?'|转折'+t.grade:'')+' | '+s.seg);
});

console.log('');
// 维度2：AI应用/传媒/逆变器（今日已启动的三条主线）里位置最好的
console.log('【条件B】今日已启动主线（资金流入为正）里，位置最好的（距MA60最负）');
const theme=/影视|动漫|数字阅读|出版|文化传媒|广告|短剧|逆变器|储能|户储|传媒/;
const t2=all.filter(c=>theme.test(S[c].seg||'')&&S[c].mainFlow>0&&B[c]&&B[c].c&&B[c].c.length>250);
t2.sort((a,b)=>{
  const da=((B[a].c[B[a].c.length-1]/(B[a].c.slice(-60).reduce((x,y)=>x+y,0)/60))-1)*100;
  const db=((B[b].c[B[b].c.length-1]/(B[b].c.slice(-60).reduce((x,y)=>x+y,0)/60))-1)*100;
  return da-db;
});
console.log('  '+t2.length+'只，按距MA60升序（最深在前）：');
console.log('  '+'代码名称'.padEnd(15)+'今日'.padStart(7)+'主力亿'.padStart(8)+'占比'.padStart(7)+'分位'.padStart(6)+'距MA60'.padStart(8)+'区间位'.padStart(7)+'ATR'.padStart(6)+'涨停'.padStart(5)+'PE'.padStart(8)+'成交亿'.padStart(8)+'  seg');
t2.forEach(code=>{
  const s=S[code],b=B[code],n=b.c.length,cc=b.c;
  let tr=0;for(let i=n-14;i<n;i++)tr+=Math.max(b.h[i]-b.l[i],Math.abs(b.h[i]-cc[i-1]),Math.abs(b.l[i]-cc[i-1]));
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let lu=0;for(let i=Math.max(1,n-244);i<n;i++){const p=cc[i-1];if(p>0&&(cc[i]/p-1)*100>=L)lu++;}
  const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
  const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const p=(LS.pool||[]).find(r=>r.code===code);
  const tr2=(LS.turns||[]).find(r=>r.code===code);
  console.log('  '+(code+' '+s.name).padEnd(15)+f(s.chg+'%',7)+f((s.mainFlow/1e8).toFixed(2),8)+f(s.mainPct+'%',7)
    +f(rank(s.mainFlow).toFixed(0)+'%',6)+f((((cc[n-1]/m60)-1)*100).toFixed(1)+'%',8)
    +f((((cc[n-1]-lo)/(hi-lo))*100).toFixed(1)+'%',7)+f((tr/14/cc[n-1]*100).toFixed(1)+'%',6)+String(lu).padStart(5)
    +f(s.pe,8)+f((s.amount/1e8).toFixed(1),8)+'  '+(p?'池'+(p.grade||'-'):'-')+(tr2?'|转折'+tr2.grade+'止损'+tr2.stopPrice:'')+' | '+s.seg);
});

console.log('');
console.log('=== 关键验证：宁德时代/招商银行/兴业银行 三只今日龙头深度 ===');
[['300750','宁德时代'],['600036','招商银行'],['601166','兴业银行'],['002938','鹏鼎控股']].forEach(([code,nm])=>{
  const s=S[code],b=B[code];if(!b)return;
  const n=b.c.length,c=b.c;
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let out='';
  for(let i=n-10;i<n;i++){const p=c[i-1];const ch=(c[i]/p-1)*100;out+=(ch>=L-0.6?'★':'')+(ch>=0?'+':'')+ch.toFixed(1)+'% ';}
  const ma=(k)=>c.slice(-k).reduce((a,x)=>a+x,0)/k;
  const ampPos=b.h[n-1]>b.l[n-1]?((c[n-1]-b.l[n-1])/(b.h[n-1]-b.l[n-1])*100).toFixed(0):'-';
  console.log('--- '+code+' '+nm+' 收'+s.price+' 今日'+s.chg+'% ---');
  console.log('  近10日:'+out);
  console.log('  今日收盘在振幅'+ampPos+'% | 主力'+((s.mainFlow||0)/1e8).toFixed(2)+'亿('+s.mainPct+'%) 超大单'+((s.xlFlow||0)/1e8).toFixed(2)+'亿 | 换手'+s.turnover+'%');
  console.log('  MA5 '+ma(5).toFixed(2)+' MA10 '+ma(10).toFixed(2)+' MA20 '+ma(20).toFixed(2)+' MA60 '+ma(60).toFixed(2)+' MA250 '+(n>=250?ma(250).toFixed(2):'-'));
  const d20v=((c[n-1]/ma(20)-1)*100).toFixed(1);
  const d60v=((c[n-1]/ma(60)-1)*100).toFixed(1);
  console.log('  距MA20 '+d20v+'% 距MA60 '+d60v+'%');
  const p=(LS.pool||[]).find(r=>r.code===code);
  const tr=(LS.turns||[]).find(r=>r.code===code);
  console.log('  61日高'+Math.max(...c.slice(-61)).toFixed(2)+' 低'+Math.min(...c.slice(-61)).toFixed(2)+' | PE '+s.pe+' | 观察池'+(p?'是 '+p.grade:'否')+(tr?' | 转折'+tr.grade+' 止损'+tr.stopPrice:''));
  console.log('  明日涨停价约'+(s.prevClose*1.1).toFixed(2)+' | 今收x0.92 '+(c[n-1]*0.92).toFixed(2));
  console.log('');
});