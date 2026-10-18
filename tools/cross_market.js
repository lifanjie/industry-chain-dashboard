const B=require('../data/daily_bars_long.js').DAILY_BARS_LONG;
const S=require('../data/market_latest.json').stocks;
const LS=require('../data/leftside_watch.json');

const all=Object.keys(S).filter(c=>S[c].mainFlow!=null);
const mfAll=all.map(k=>S[k].mainFlow||0).sort((a,b)=>a-b);
const rank=(v)=>{let c=0;for(const x of mfAll)if(x<v)c++;return (c/mfAll.length*100).toFixed(1)+'%';};

console.log('=== 关键：外盘映射方向在A股的对应板块表现 ===\n');
const themes={
  '美股：科技弱(纳指-0.22%) → 回避':/AI芯片|半导体设备|PCB\/连接器|PCB\/网络|光模块|光缆|液冷|服务器|AI眼镜/,
  '美银Salesforce双级跳 → 办公SaaS':/AI应用\/办公|AI应用\/云软件|软件|CXO/,
  '纽铜+2%两周新高 → 铜/有色':/有色|贵金属|工业金属|铜|能源金属|小金属|稀土|锂/,
  'COMEX金+1.4% → 黄金股':/贵金属|黄金|工业金属/,
  '油价+0.3% → 石油石化':/油运|石油|化工|油服/,
  '道指强(价值/防御) → 银行红利':/股份行|城商行|国有大行|保险|电力运营|水电|高速|机场/,
  '影视/传媒(今日已启动)':/影视|动漫|数字阅读|出版|文化传媒|广告|短剧/,
  '逆变器(今日已启动)':/逆变器|储能|户储/,
};
Object.keys(themes).forEach(k=>{
  const re=themes[k];
  const codes=all.filter(c=>re.test(S[c].seg||''));
  if(!codes.length){console.log('  '+k+' → 无匹配');return;}
  const sc=codes.reduce((a,c)=>a+(S[c].chg||0),0)/codes.length;
  const mf=codes.reduce((a,c)=>a+(S[c].mainFlow||0),0);
  const up=codes.filter(c=>(S[c].chg||0)>0).length;
  console.log('  '+k);
  console.log('    '+codes.length+'只 | 等权'+(sc>=0?'+':'')+sc.toFixed(2)+'% | 上涨'+up+'/'+codes.length+' | 主力'+(mf/1e8).toFixed(2)+'亿');
});

console.log('');
console.log('=== 有色/铜/黄金 细分实算（外盘最直接的映射）===');
const rel=all.filter(c=>/有色|贵金属|工业金属|能源金属|小金属|稀土|锂|黄金|铜/.test(S[c].seg||''));
const f=(v,p)=>String(v==null?'-':v).padStart(p);
console.log('代码名称'.padEnd(15)+'今日'.padStart(8)+'主力亿'.padStart(9)+'占比'.padStart(8)+'换手'.padStart(7)+'距MA60'.padStart(8)+'区间位'.padStart(7)+'近5日'.padStart(7)+'近60日'.padStart(8)+'PE'.padStart(9)+'全池分位'.padStart(8));
rel.map(c=>({c,s:S[c]})).sort((a,b)=>b.s.chg-a.s.chg).forEach(({c,s})=>{
  const b=B[c];let ex={};
  if(b&&b.c&&b.c.length>70){const n=b.c.length,cc=b.c;
    const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
    const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
    const sg=(d)=>{const p=cc[n-1-d];return p?((cc[n-1]/p-1)*100).toFixed(1)+'%':'-';};
    ex={d60:((cc[n-1]/m60-1)*100).toFixed(1)+'%',pos:(((cc[n-1]-lo)/(hi-lo))*100).toFixed(1)+'%',r5:sg(5),r60:sg(60)};}
  console.log((c+' '+s.name).padEnd(15)+f(s.chg+'%',8)+f((s.mainFlow/1e8).toFixed(2),9)+f(s.mainPct+'%',8)
    +f(s.turnover+'%',7)+f(ex.d60,8)+f(ex.pos,7)+f(ex.r5,7)+f(ex.r60,8)+f(s.pe,9)+f(rank(s.mainFlow),8));
});

console.log('');
console.log('=== 银行红利系实算（道指强的受益侧）===');
const bk=all.filter(c=>/股份行|城商行|国有大行/.test(S[c].seg||''));
bk.map(c=>({c,s:S[c]})).sort((a,b)=>b.s.chg-a.s.chg).forEach(({c,s})=>{
  const b=B[c];let ex='';
  if(b&&b.c&&b.c.length>70){const n=b.c.length,cc=b.c;
    const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
    const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
    ex=((cc[n-1]/m60-1)*100).toFixed(1)+'% '+(((cc[n-1]-lo)/(hi-lo))*100).toFixed(1)+'%';}
  console.log('  '+(c+' '+s.name).padEnd(15)+f(s.chg+'%',8)+f((s.mainFlow/1e8).toFixed(2),9)+f(s.mainPct+'%',8)
    +f(s.turnover+'%',7)+f(ex,18)+f(s.pe,9)+' | '+s.seg);
});

console.log('');
console.log('=== 硬约束筛选：资金进+未过热+有位置安全垫 ===');
console.log('（① 距MA60在-25%~+8% ② 61日区间位≤55% ③ 主力净额>0且净占比>0 ④ 成交≥3亿 ⑤ PE>0且<80）\n');
const cand=all.filter(c=>{
  const s=S[c],b=B[c];
  if(!b||!b.c||b.c.length<250)return false;
  if(/ST|退/.test(s.name))return false;
  const n=b.c.length,cc=b.c;
  const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
  const d60=(cc[n-1]/m60-1)*100;
  const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const pos=hi>lo?((cc[n-1]-lo)/(hi-lo))*100:100;
  return d60>-25&&d60<8&&pos<=55&&s.mainFlow>0&&s.mainPct>0&&s.amount>=3e8&&s.pe>0&&s.pe<80;
});
console.log('通过: '+cand.length+' 只 / 全池 '+all.length);
console.log('');
console.log('代码名称'.padEnd(15)+'今日'.padStart(8)+'主力亿'.padStart(9)+'占比'.padStart(8)+'全池分位'.padStart(8)+'距MA60'.padStart(8)+'区间位'.padStart(7)+'ATR'.padStart(6)+'涨停'.padStart(5)+'PE'.padStart(8)+'成交亿'.padStart(9)+'  seg');
cand.sort((a,b)=>S[b].mainFlow-S[a].mainFlow).forEach(code=>{
  const s=S[code],b=B[code],n=b.c.length,cc=b.c;
  let tr=0;for(let i=n-14;i<n;i++)tr+=Math.max(b.h[i]-b.l[i],Math.abs(b.h[i]-cc[i-1]),Math.abs(b.l[i]-cc[i-1]));
  const atr=(tr/14)/cc[n-1]*100;
  const L=/^(30|68)/.test(code)?19.4:9.4;
  let lu=0;for(let i=Math.max(1,n-244);i<n;i++){const p=cc[i-1];if(p>0&&(cc[i]/p-1)*100>=L)lu++;}
  const m60=cc.slice(-60).reduce((a,x)=>a+x,0)/60;
  const w61=cc.slice(-61),hi=Math.max(...w61),lo=Math.min(...w61);
  const d60=((cc[n-1]/m60-1)*100).toFixed(1),pos=(((cc[n-1]-lo)/(hi-lo))*100).toFixed(1);
  const pool=(LS.pool||[]).find(r=>r.code===code);
  const turn=(LS.turns||[]).find(r=>r.code===code);
  console.log((code+' '+s.name).padEnd(15)+f(s.chg+'%',8)+f((s.mainFlow/1e8).toFixed(2),9)+f(s.mainPct+'%',8)
    +f(rank(s.mainFlow),8)+f(d60+'%',8)+f(pos+'%',7)+f(atr.toFixed(1)+'%',6)+String(lu).padStart(5)
    +f(s.pe,8)+f((s.amount/1e8).toFixed(1),9)+'  '+(pool?'池'+(pool.grade||'-'):'-')+(turn?'|转折'+turn.grade:'')+' | '+s.seg);
});