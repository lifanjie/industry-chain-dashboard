const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

// 核心候选：办公SaaS 三强 + 弹性候选
const pick=['688111','600588','603039','300378','300229','300624','688083','688031'];
console.log('=== 核心候选：K线结构与关键价位（10/12）===');
pick.forEach(code=>{
  const s=S[code],b=B[code];
  if(!s||!b||!b.c||!b.c.length){console.log(code,'数据缺失');return;}
  const n=b.c.length,c=b.c,j=n-1;
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let out='';
  for(let k=n-12;k<n;k++){const p=c[k-1];const ch=(c[k]/p-1)*100;
    out+=(ch>=L-0.6?'★':(ch<=-L+0.6?'▼':' '))+(ch>=0?'+':'')+ch.toFixed(1)+'% ';}
  const ma=(x)=>c.slice(-x).reduce((a,q)=>a+q,0)/x;
  const ampPos=b.h[j]>b.l[j]?((c[j]-b.l[j])/(b.h[j]-b.l[j])*100).toFixed(0):'-';
  const lu=s.prevClose*(1+L/100);
  const spc=((lu/s.price-1)*100).toFixed(1);
  let tr=0;for(let k=n-14;k<n;k++)tr+=Math.max(b.h[k]-b.l[k],Math.abs(b.h[k]-c[k-1]),Math.abs(b.l[k]-c[k-1]));
  const w61=c.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const pool=(LS.pool||[]).find(r=>r.code===code);
  const turn=(LS.turns||[]).find(r=>r.code===code);
  console.log('=== '+code+' '+s.name+' ('+s.seg+') 收'+s.price+' 今日'+s.chg+'% ===');
  console.log('  近12日:'+out);
  console.log('  今日:开'+b.o[j]+' 高'+b.h[j]+' 低'+b.l[j]+' 收'+c[j]+' | 收盘在振幅'+ampPos+'% | 换手'+s.turnover+'%');
  console.log('  主力'+((s.mainFlow||0)/1e8).toFixed(2)+'亿('+s.mainPct+'%) 超大单'+((s.xlFlow||0)/1e8).toFixed(2)+'亿 | 成交'+(s.amount/1e8).toFixed(2)+'亿 | 流通'+Math.round(s.fcap/1e8)+'亿 | PE',s.pe);
  console.log('  MA5 '+ma(5).toFixed(2)+' MA10 '+ma(10).toFixed(2)+' MA20 '+ma(20).toFixed(2)+' MA60 '+ma(60).toFixed(2)+' MA250 '+(n>=250?ma(250).toFixed(2):'-'));
  console.log('  61日高'+hi.toFixed(2)+' 低'+lo.toFixed(2)+' | 明日涨停价'+lu.toFixed(2)+'（空间'+spc+'%）| ATR14 '+((tr/14)/c[n-1]*100).toFixed(2)+'% | 1.5ATR '+(c[n-1]-1.5*tr/14).toFixed(2)+' | x0.92 '+(c[n-1]*0.92).toFixed(2));
  console.log('  观察池:'+(pool?'是 距MA60'+pool.dev60.toFixed(1)+'% pos'+pool.pos.toFixed(1)+'% 量比'+pool.volRatio.toFixed(2)+' grade'+(pool.grade||'-'):'否')
    +' | 转折:'+(turn?'是 grade'+turn.grade+' 止损'+turn.stopPrice:'否'));
  console.log('');
});

console.log('=== 子板块今日（办公SaaS 相关）===');
const groups={'AI应用/办公':['300378','300454','300792','603859','688111','002410'],
'AI应用/云软件':['300033','300058','300188','300229','300418','300624','300766','301171','600570','600588','601360','603039','688158','688316','688343','002230'],
'金融IT':['300300','600446','603383','688083']};
Object.keys(groups).forEach(g=>{
  const codes=groups[g];
  const sc=codes.reduce((a,k)=>a+(S[k].chg||0),0)/codes.length;
  const mf=codes.reduce((a,k)=>a+(S[k].mainFlow||0),0);
  const up=codes.filter(k=>(S[k].chg||0)>0).length;
  console.log('  '+g.padEnd(14)+codes.length+'只 | 等权'+sc.toFixed(2).padStart(7)+'% | 上涨'+up+'/'+codes.length+' | 主力'+(mf/1e8).toFixed(2)+'亿');
});
console.log('');
console.log('=== 对比：全市场今日 ===');
const all=Object.keys(S);
let up=0,dw=0,mf=0;
all.forEach(k=>{if((S[k].chg||0)>0)up++;else dw++;mf+=(S[k].mainFlow||0);});
console.log('  上涨'+up+' 下跌'+dw+' | 主力合计'+(mf/1e8).toFixed(2)+'亿');