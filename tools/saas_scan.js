const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

// A股"办公/企业软件/SaaS"相关池
const segs=['AI应用/办公','AI应用/云软件','金融IT/行业软件','数据库/大数据','数据安全/认证','安全产品/服务'];
const rel=[];
segs.forEach(sg=>Object.keys(S).forEach(c=>{if(S[c].seg===sg)rel.push(c);}));
// 补：名称含办公/软件/办公OA 的其他 seg
Object.keys(S).forEach(c=>{
  const s=S[c];
  if(rel.includes(c))return;
  if(/办公|正版|云文档|协同|CRM|ERP|OA|财务软件|安防/.test(s.name||''))rel.push(c);
});
const uniq=[...new Set(rel)];

console.log('=== A股 办公/SaaS 候选池:',uniq.length,'只 ===');
uniq.forEach(c=>{const s=S[c];console.log('  '+c,s.name.padEnd(7),'| seg',String(s.seg).padEnd(16),'| 收'+String(s.price).padStart(8),'| 今日'+String(s.chg+'%').padStart(7));});

const rows=[];
uniq.forEach(code=>{
  const s=S[code],b=B[code];
  if(!s||!b||!b.c||b.c.length<250)return;
  const n=b.c.length,c=b.c;
  let tr=0;for(let i=n-14;i<n;i++)tr+=Math.max(b.h[i]-b.l[i],Math.abs(b.h[i]-c[i-1]),Math.abs(b.l[i]-c[i-1]));
  const atr=(tr/14)/c[n-1]*100;
  let ab=0;for(let i=n-60;i<n;i++){const p=c[i-1];if(p>0)ab+=Math.abs((c[i]/p-1)*100);}
  const abs60=ab/60;
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let lu=0,fr=0;
  for(let i=Math.max(1,n-244);i<n;i++){const p=c[i-1];if(p<=0)continue;const ch=(c[i]/p-1)*100;
    if(ch>=L-0.6)lu++;else if((b.h[i]/p-1)*100>=L-0.6)fr++;}
  const ma=(k)=>c.slice(-k).reduce((a,x)=>a+x,0)/k;
  const w61=c.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const sg=(d)=>{const p=c[n-1-d];return p?+((c[n-1]/p-1)*100).toFixed(1):null;};
  let v5=0,v20=0;for(let i=n-5;i<n;i++)v5+=b.v[i];for(let i=n-20;i<n;i++)v20+=b.v[i];
  const pool=(LS.pool||[]).find(r=>r.code===code);
  const turn=(LS.turns||[]).find(r=>r.code===code);
  rows.push({code,name:s.name,seg:s.seg,price:s.price,chg:s.chg,
    atr:+atr.toFixed(2),abs60:+abs60.toFixed(2),lu,fr,seal:(lu+fr)>0?Math.round(lu/(lu+fr)*100):0,
    d20:+((c[n-1]/ma(20)-1)*100).toFixed(1),d60:+((c[n-1]/ma(60)-1)*100).toFixed(1),
    pos:+(((c[n-1]-lo)/(hi-lo))*100).toFixed(1),r5:sg(5),r20:sg(20),r60:sg(60),
    mf:+(s.mainFlow/1e8).toFixed(2),mfPct:s.mainPct,to:s.turnover,
    vr:+((v5/5)/(v20/20)).toFixed(2),amt:+(s.amount/1e8).toFixed(1),
    fcap:s.fcap!=null?Math.round(s.fcap/1e8):null,pe:s.pe,
    ma5:+ma(5).toFixed(2),ma20:+ma(20).toFixed(2),ma60:+ma(60).toFixed(2),
    hi:+hi.toFixed(2),lo:+lo.toFixed(2),
    inPool:!!pool,grade:turn?turn.grade:(pool?pool.grade:null),stop:turn?turn.stopPrice:null,
    prevClose:s.prevClose,xl:+(s.xlFlow/1e8).toFixed(2)});
});

console.log('');
console.log('有效样本',rows.length,'只');
console.log('全池资金分位参照：');
const mfAll=Object.keys(S).map(k=>S[k].mainFlow||0).sort((a,b)=>a-b);
const rank=(v)=>{let c=0;for(const x of mfAll)if(x<v)c++;return (c/mfAll.length*100).toFixed(1)+'%';};

function pct(a,v){const s2=a.slice().sort((x,y)=>x-y);let c=0;for(const x of s2)if(x<v)c++;return c/s2.length*100;}
const A=rows.map(r=>r.abs60),LU=rows.map(r=>r.lu),FC=rows.map(r=>r.fcap||9999),MF=rows.map(r=>r.mfPct??-99);
rows.forEach(r=>{r.sc=(pct(A,r.abs60)*0.35)+(pct(LU,r.lu)*0.25)+((100-pct(FC,r.fcap||9999))*0.20)+(pct(MF,r.mfPct??-99)*0.20);});
rows.sort((a,b)=>b.sc-a.sc);

console.log('');
console.log('代码名称'.padEnd(15)+'弹性'.padStart(5)+'ATR'.padStart(7)+'涨停'.padStart(5)+'炸'.padStart(4)+'封板'.padStart(6)+'流通亿'.padStart(7)+'今日'.padStart(8)+'距MA20'.padStart(8)+'距MA60'.padStart(8)+'区间位'.padStart(7)+'近5日'.padStart(7)+'近60日'.padStart(8)+'主力亿'.padStart(8)+'占比'.padStart(8)+'全池分位'.padStart(9)+'换手'.padStart(7)+'量能'.padStart(6)+'PE');
rows.forEach(r=>{
  const f=(v,p)=>String(v==null?'-':v).padStart(p);
  console.log((r.code+' '+r.name).padEnd(15)+f(r.sc.toFixed(0),5)+f(r.atr+'%',7)+String(r.lu).padStart(5)+String(r.fr).padStart(4)
   +(r.seal+'%').padStart(6)+f(r.fcap,7)+f(r.chg+'%',8)+f(r.d20+'%',8)+f(r.d60+'%',8)+f(r.pos+'%',7)
   +f(r.r5+'%',7)+f(r.r60+'%',8)+f(r.mf,8)+f(r.mfPct+'%',8)+f(rank(r.mf*1e8),9)+f(r.to+'%',7)+f(r.vr,6)+f(r.pe,8)
   +(r.inPool?' 池内':'')+(r.grade?'/'+r.grade:'')+(r.stop?' 止损'+r.stop:''));
});

console.log('');
console.log('=== 明日空间与关键价位（按弹性分TOP8）===');
rows.slice(0,8).forEach(r=>{
  const lu=r.prevClose*1.10;
  const spc=((lu/r.price-1)*100).toFixed(1);
  console.log(r.code,r.name.padEnd(7),'现价'+r.price+' | 涨停价'+lu.toFixed(2)+'（空间'+spc+'%）'
   +' | MA20 '+r.ma20+' MA60 '+r.ma60+' | 61日高'+r.hi+' 低'+r.lo
   +' | 超大单'+r.xl+'亿 | 收盘MA5 '+r.ma5);
});