// 创新药 16日建仓弹性筛选（10/15 收盘口径）
const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

const groups={};
Object.keys(S).forEach(c=>{const k=S[c].seg||'(空)';if(!groups[k])groups[k]=[];groups[k].push(c);});

// 医药相关 seg 汇总
const medKeys=Object.keys(groups).filter(k=>/药|医|生物|CXO|疫苗|中药|诊断|治疗|器械/.test(k));
console.log('=== 医药相关 seg 全扫（10/15）===');
console.log('seg'.padEnd(20)+'只数'.padStart(5)+'等权'.padStart(8)+'上涨'.padStart(8)+'涨停'.padStart(6)+'主力亿'.padStart(10));
medKeys.sort((a,b)=>groups[b].length-groups[a].length).forEach(k=>{
  const cs=groups[k];
  const sc=cs.reduce((a,c)=>a+(S[c].chg||0),0)/cs.length;
  const mf=cs.reduce((a,c)=>a+(S[c].mainFlow||0),0);
  const up=cs.filter(c=>(S[c].chg||0)>0).length;
  const lim=cs.filter(c=>(S[c].chg||0)>=9.8).length;
  console.log(k.padEnd(20)+String(cs.length).padStart(5)+sc.toFixed(2).padStart(7)+'%'+
    String(up+'/'+cs.length).padStart(8)+String(lim).padStart(6)+(mf/1e8).toFixed(2).padStart(10));
});

// 全池资金分位基准
const allFlow=Object.keys(S).filter(c=>S[c].mainFlow!=null).map(c=>S[c].mainFlow).sort((a,b)=>a-b);
const rank=(v)=>{let c=0;for(const x of allFlow)if(x<v)c++;return (c/allFlow.length*100).toFixed(1);};

// 候选池：创新药 + CXO + 疫苗 + 动物保健/诊断（与创新药产业链相关）
const cand=[];
['创新药','CXO','疫苗','中药','医疗器械','检测/诊断'].forEach(k=>{if(groups[k])cand.push(...groups[k]);});
const uniq=[...new Set(cand)];

const rows=[];
uniq.forEach(code=>{
  const s=S[code],b=B[code];
  const o={code,name:s.name,seg:s.seg,price:s.price,chg:s.chg,
    mf:+(s.mainFlow/1e8).toFixed(2),mfPct:s.mainPct,to:s.turnover,
    amt:+((s.amount||0)/1e8).toFixed(2),pe:s.pe,
    fcap:s.fcap!=null?Math.round(s.fcap/1e8):null,
    pctile:rank(s.mainFlow||0)};
  const bb=b;
  if(!bb||!bb.c||bb.c.length<250){o.note='无日线';rows.push(o);return;}
  const n=bb.c.length,c=bb.c;
  const ma=(k)=>c.slice(-k).reduce((a,x)=>a+x,0)/k;
  const w61=c.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const w244=c.slice(-244),hi244=Math.max(...w244),lo244=Math.min(...w244);
  const sg=(d)=>{const p=c[n-1-d];return p?+((c[n-1]/p-1)*100).toFixed(1):null;};
  let tr=0;for(let i=n-14;i<n;i++)tr+=Math.max(bb.h[i]-bb.l[i],Math.abs(bb.h[i]-c[i-1]),Math.abs(bb.l[i]-c[i-1]));
  const atr=(tr/14)/c[n-1]*100;
  let ab=0;for(let i=n-60;i<n;i++){const p=c[i-1];if(p>0)ab+=Math.abs((c[i]/p-1)*100);}
  const abs60=ab/60;
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let lu=0,fr=0;
  for(let i=Math.max(1,n-244);i<n;i++){const p=c[i-1];if(p<=0)continue;const ch=(c[i]/p-1)*100;
    if(ch>=L-0.6)lu++;else if((bb.h[i]/p-1)*100>=L-0.6)fr++;}
  let v5=0,v20=0;for(let i=n-5;i<n;i++)v5+=bb.v[i];for(let i=n-20;i<n;i++)v20+=bb.v[i];
  const pool=(LS.pool||[]).find(r=>r.code===code);
  const turn=(LS.turns||[]).find(r=>r.code===code);
  Object.assign(o,{
    atr:+atr.toFixed(2),abs60:+abs60.toFixed(2),
    lu,fr,seal:(lu+fr)>0?Math.round(lu/(lu+fr)*100):0,
    d20:+((c[n-1]/ma(20)-1)*100).toFixed(1),
    d60:+((c[n-1]/ma(60)-1)*100).toFixed(1),
    d250:n>=250?+((c[n-1]/ma(250)-1)*100).toFixed(1):null,
    pos:+(((c[n-1]-lo)/(hi-lo))*100).toFixed(1),
    pos244:+(((c[n-1]-lo244)/(hi244-lo244))*100).toFixed(1),
    r5:sg(5),r20:sg(20),r60:sg(60),
    ma20:+ma(20).toFixed(2),ma60:+ma(60).toFixed(2),
    hi:+hi.toFixed(2),lo:+lo.toFixed(2),
    vr:+((v5/5)/(v20/20)).toFixed(2),
    inPool:!!pool,grade:turn?turn.grade:(pool?pool.grade:null),
    stop:turn?turn.stopPrice:null,prevClose:s.prevClose});
  // 今日收盘在振幅位置
  const j=n-1;
  o.ampPos=(bb.h[j]>bb.l[j])?Math.round((c[j]-bb.l[j])/(bb.h[j]-bb.l[j])*100):null;
  rows.push(o);
});

// 弹性分：波动35 + 涨停史25 + 小市值20 + 资金20
function pct(a,v){const s=a.slice().sort((x,y)=>x-y);let c=0;for(const x of s)if(x<v)c++;return s.length?c/s.length*100:0;}
const A=rows.filter(r=>r.abs60!=null).map(r=>r.abs60);
const LU=rows.filter(r=>r.lu!=null).map(r=>r.lu);
const FC=rows.map(r=>r.fcap||99999);
const MF=rows.map(r=>r.mfPct??-99);
rows.forEach(r=>{
  if(r.abs60==null)return;
  r.sAtr=pct(A,r.abs60)*0.35;
  r.sLu=pct(LU,r.lu)*0.25;
  r.sFc=(100-pct(FC,r.fcap||99999))*0.20;
  r.sMf=pct(MF,r.mfPct??-99)*0.20;
  r.sc=r.sAtr+r.sLu+r.sFc+r.sMf;
});

console.log('\n=== 医药候选 '+rows.length+' 只：弹性分 TOP20 ===');
console.log('代码 名称'.padEnd(16)+'弹性'.padStart(5)+'ATR'.padStart(6)+'涨停'.padStart(5)+'炸'.padStart(4)+'封板'.padStart(6)+
  '流通亿'.padStart(7)+'今日'.padStart(7)+'距MA60'.padStart(8)+'区间位'.padStart(7)+'244位'.padStart(7)+
  '近5日'.padStart(7)+'近60日'.padStart(8)+'主力亿'.padStart(7)+'分位'.padStart(7)+'PE'.padStart(8)+'  seg');
rows.filter(r=>r.sc!=null).sort((a,b)=>b.sc-a.sc).slice(0,20).forEach(r=>{
  const f=(v,p)=>String(v==null?'-':v).padStart(p);
  console.log((r.code+' '+r.name).padEnd(16)+f(r.sc.toFixed(0),5)+f(r.atr+'%',6)+String(r.lu).padStart(5)+String(r.fr).padStart(4)+
    (r.seal+'%').padStart(6)+f(r.fcap,7)+f(r.chg+'%',7)+f(r.d60+'%',8)+f(r.pos+'%',7)+f(r.pos244+'%',7)+
    f(r.r5+'%',7)+f(r.r60+'%',8)+f(r.mf,7)+f(r.pctile,7)+f(r.pe,8)+'  '+r.seg);
});

// 硬约束筛选（用户要"大涨"⇒放宽位置上限但仍要资金+弹性）
console.log('\n=== 硬约束筛选：资金分位≥80 + 主力净占比>0 + 成交≥1亿 + 距MA60 −22%~+15% ===');
const pass=rows.filter(r=>r.sc!=null&&r.pctile>=80&&r.mfPct>0&&r.amt>=1&&r.d60>-22&&r.d60<15&&r.pos<=70);
pass.sort((a,b)=>b.sc-a.sc);
console.log('通过 '+pass.length+' 只');
console.log('代码 名称'.padEnd(16)+'弹性'.padStart(5)+'今日'.padStart(7)+'距MA60'.padStart(8)+'区间位'.padStart(7)+
  '主力亿'.padStart(7)+'分位'.padStart(7)+'换手'.padStart(7)+'量能'.padStart(6)+'PE'.padStart(8)+'涨停'.padStart(5)+'封板'.padStart(6)+'  看板');
pass.forEach(r=>{
  const f=(v,p)=>String(v==null?'-':v).padStart(p);
  console.log((r.code+' '+r.name).padEnd(16)+f(r.sc.toFixed(0),5)+f(r.chg+'%',7)+f(r.d60+'%',8)+f(r.pos+'%',7)+
    f(r.mf,7)+f(r.pctile,7)+f(r.to+'%',7)+f(r.vr,6)+f(r.pe,8)+String(r.lu).padStart(5)+(r.seal+'%').padStart(6)+
    '  '+(r.inPool?'池内'+(r.grade?'/'+r.grade:''):'-')+(r.stop?' 止损'+r.stop:''));
});

// 创新药 25 只全明细（因为这是用户问的）
console.log('\n=== 创新药 seg 25 只全明细（按今日涨幅）===');
groups['创新药'].map(c=>({c,s:S[c]})).sort((a,b)=>b.s.chg-a.s.chg).forEach(({c,s})=>{
  const r=rows.find(x=>x.code===c)||{};
  const f=(v,p)=>String(v==null?'-':v).padStart(p);
  console.log((c+' '+s.name).padEnd(16)+f(s.chg+'%',7)+f(((r.mf!=null?r.mf:0)),8)+f(r.pctile,7)+
    f(s.mainPct+'%',8)+f(s.turnover+'%',7)+f(r.atr+'%',6)+f(r.d60+'%',8)+f(r.pos+'%',7)+f(r.pos244+'%',7)+
    f(r.lu,5)+f(s.pe,9)+f(((r.ampPos!=null?r.ampPos+'(振幅)':'-')),10));
});

// CXO 15 只
console.log('\n=== CXO seg 15 只（今日主力净流入是医药唯一"跌中买"方向）===');
(groups['CXO']||[]).map(c=>({c,s:S[c]})).sort((a,b)=>b.s.mainFlow-a.s.mainFlow).forEach(({c,s})=>{
  const r=rows.find(x=>x.code===c)||{};
  const f=(v,p)=>String(v==null?'-':v).padStart(p);
  console.log((c+' '+s.name).padEnd(16)+f(s.chg+'%',7)+f((s.mainFlow/1e8).toFixed(2),8)+f(r.pctile,7)+
    f(s.mainPct+'%',8)+f(r.d60+'%',8)+f(r.pos+'%',7)+f(r.pos244+'%',7)+f(r.atr+'%',6)+f(r.lu,5)+
    f(s.turnover+'%',7)+f(((s.amount||0)/1e8).toFixed(1),7)+f(s.pe,9));
});

// 左侧清单里的医药
console.log('\n=== 左侧清单 5 只（是否含医药？）===');
(LS.turns||[]).forEach(r=>{
  const s=S[r.code]||{};
  const isMed=/药|医|生物|CXO|疫苗/.test(s.seg||'');
  console.log((isMed?'★医药 ':'     ')+r.code,(r.name||'').padEnd(6),'| seg',String(s.seg||'').padEnd(12),
    '| 收盘',s.price,'| chg',r.chg+'%','| pos',(+r.pos).toFixed(1),'| 距MA60',(+r.dev60).toFixed(1)+'%',
    '| 量比',(+r.volRatio).toFixed(2),'| grade',r.grade,'| 止损',r.stopPrice);
});
