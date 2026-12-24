const test = require("node:test");
const assert = require("node:assert/strict");
const feed = require("../src/fetch/academic_data.js");
const quotes = require("../src/server/academic_quote");
const futures = require("../src/fetch/futures_bars_fetch");

test("日线拒绝错码、复权口径错误、逆序与单位不符", async () => {
  const r = { date:"2026-12-22", open:1, close:1, high:2, low:1, volume:0 };
  const response = { code:"sh600519", adj:"qfq", period:"day", units:{volume:"手(100股)"}, rows:[r] };
  const get = patch => feed.daily("600519", { now:new Date(2026,11,23,10), request:async()=>({ data:{...response,...patch} }) });
  assert.deepEqual(await get({}),[r]);
  for (const patch of [{code:"sh600520"},{adj:"hfq"},{units:{volume:"股"}},{rows:[r,r]}]) await assert.rejects(get(patch));
});

test("只接受同源同价的分钟日期，转换成交量、市值和资金流并保留空缺", () => {
  const m = quotes.mapMarket({data:{rows:[{code:"sh600519",name:"甲",price:15,ticktime:"15:00:01",
    volume:150,amount:2250,total_market_cap:2,float_market_cap:1,main_net:0,main_pct:0,flow_source:"tencent"}]}});
  const latest = {code:"sh600519",time:"2026-12-23 15:00:00",price:15};
  const verify = (price,stale)=>quotes.verifiedDay(m.byCode["600519"],{...latest,price},{source:"akshare",meta:{stale}});
  assert.equal(verify(14,false),null);
  assert.equal(verify(15,true),null);
  m.tradeDate=verify(15,false);
  assert.equal(m.tradeDate,"2026-12-23");
  const [r]=quotes.buildDiff("600519",m).diff;
  assert.deepEqual([r.f5,r.f6,r.f20,r.f21,r.f62,r.f66,r.f184],[1.5,2250,2e8,1e8,0,null,0]);
});

test("龙虎榜拒绝降级行和截断，披露计划按市场和报告期过滤", async () => {
  const row = {code:"sh600519",date:"2026-12-22",lhb_amount:2,pct_change:0,reason:"原因"};
  const get = async()=>({data:{rows:[row],truncated:false,date_range:{start:"20261201",end:"20261223"},units:{lhb_amount:"元"}}});
  const lhb = fn=>feed.eventLhb("2026-12-01","2026-12-23",fn);
  assert.equal((await lhb(get))[0].BILLBOARD_DEAL_AMT,2);
  await assert.rejects(lhb(async()=>({data:{...(await get()).data,truncated:true}})));
  row.lhb_amount=null;
  await assert.rejects(lhb(get));
  const rows=await feed.disclosures(["600519"],new Date(2025,11,30),async(_,p)=>({data:{truncated:false,rows:[{...p,code:"sh600519",first_appointment:"2026-04-01"}]}}));
  assert.equal(rows[0].FIRST_APPOINT_DATE,"2026-04-01");
});

test("期货只读验收不触发旧源，保留零成交量", async () => {
  const r=await futures.run({dry:true,academicOnly:true,codes:[{c:"hf_CL",l:"CL"}],academic:async()=>({data:{rows:[{code:"hf_CL",date:"2026-12-22",close:80,volume:0}]}})});
  assert.equal(r.meta.src,"academic");
  assert.deepEqual(r.result.hf_CL.v,[0]);
});

test("跨年日历逐日验证，缺一天也不能推算上市满 21 天的日期", async () => {
  const rows=Array.from({length:365},(_,i)=>({date:new Date(Date.UTC(2027,0,1+i)).toISOString().slice(0,10),is_open:i===3}));
  const get=async()=>({data:{rows}});
  const next=await feed.nextOpenInYear(2027,get);
  assert.equal(next(new Date(2026,11,31)),"2027-01-04");
  rows.splice(2,1);
  await assert.rejects(feed.nextOpenInYear(2027,get));
});

test("竞价终稿并发去重，重启后复用同日完整结果", async t => {
  const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"dsh-auction-unit-"));
  const a = require("../src/server/auction_marks");
  t.after(()=>{ a.reset(); fs.rmSync(root,{recursive:true,force:true}); });
  let n=0;
  const opts = {now:new Date(2026,11,23,10),codes:["600519"],_fetch:async codes=>{
    n++;
    await new Promise(done=>setImmediate(done));
    return codes.map(code=>({ok:true,code,summary:{},rows:[{time:"09:25",price:10,volume:1}]}));
  }};
  const answers=await Promise.all([a.refresh(root,opts),a.refresh(root,opts)]);
  assert.equal(answers.filter(r=>r.saved).length,1);
  a.reset();
  assert.equal((await a.refresh(root,opts)).saved,false);
  assert.equal(n,1);
});

test("国内期货保留夜盘交易日和零成交，单独兜底缺少昨结的代码", async () => {
  const f = require("../src/fetch/academic_futures.js");
  const {EventEmitter} = require("node:events");
  const rows = ["nf_RB0","nf_TL0"].map((code,i)=>({code,name:code,exchange:i?"cffex":"shfe",date:"2026-12-24",
    time:"21:30:00",prev_settle:i?null:2950,price:2970,open:2960,high:2990,low:2940,hold:450,volume:0}));
  const http = {get(url, headers, cb) {
    const r = Object.assign(new EventEmitter(),{statusCode:200});
    process.nextTick(()=>{cb(r);r.emit("data",Buffer.from(JSON.stringify({ok:true,meta:{authorization:"open-licensed"},data:{rows}})));r.emit("end");});
    return Object.assign(new EventEmitter(),{setTimeout(){}});
  }};
  const calls=[];
  const result = await f.fetchQuotes(rows.map(x=>x.code),{env:{ACADEMIC_FUTURES_PRIMARY:"1",ACADEMIC_DOMESTIC_FUTURES:"1"},
    http, fallback: async codes=>{calls.push(codes);return {ok:false};}});
  assert.deepEqual(calls,[["nf_TL0"]]);
  assert.deepEqual(result.missing,["nf_TL0"]);
  assert.deepEqual([result.items[0].chg,result.items[0].vol,result.items[0].date],[20,0,"2026-12-24"]);
});

test("同日已成功的晚补记录跨进程复用，缺步和失败不能复用", () => {
  const late = require("../src/server/chain_late.js");
  const run = {at:new Date(2026,11,23,21,15),label:"[盘后晚补] ",results:late.KEYS.map(key=>({key,status:"ok"}))};
  const day = late.completedLateDay(run);
  assert.equal(day,"2026-12-23");
  assert.equal(late.dueLate(new Date(2026,11,23,21,25),{closedDay:()=>false,lastDay:day}),null);
  assert.equal(late.completedLateDay({...run,results:run.results.slice(1)}),null);
  run.results[0].status="error";
  assert.equal(late.completedLateDay(run),null);
});

test("大宗交易不跨段漏日，按时间倒序，折溢率转回原始比率，拒绝截断结果",async()=>{
  const get = async (_,q) => ({data:{date_range:{start:q.start_date,end:q.end_date},truncated:false,
    units:{premium_discount:"%",amount:"元",trade_price:"元"},
    rows:[{date:q.start_date,code:"sz000560",trade_price:19,premium_discount:-5,amount:190000}]}});
  const args = ["2026-12-16","2026-12-23"];
  const rows = await feed.blockTrades(...args,get);
  assert.deepEqual(rows.map(r=>r.TRADE_DATE),["2026-12-23","2026-12-16"]);
  assert.equal(rows[0].PREMIUM_RATIO,-0.05);
  await assert.rejects(feed.blockTrades(...args,async()=>({data:{truncated:true}})));
});

test("解禁日期升序，万股万元，零值有效，拒绝缺失和错单位",async()=>{
  const args = ["2026-12-23","2027-04-22"];
  const row = {code:"sz301383",date:args[1],actual_release_shares:25000,actual_release_market_value:602000,
    float_market_cap_ratio:0.02,share_type:"股权激励限售股份"};
  const get = (patch,unit="股") => async()=>({data:{date_range:{start:args[0],end:args[1]},truncated:false,
    units:{actual_release_shares:unit,actual_release_market_value:"元",float_market_cap_ratio:"%"},
    rows:[row,{...row,date:args[0],float_market_cap_ratio:0,...patch}]}});
  const rows = await feed.releases(...args,get({}));
  assert.equal(rows[0].FREE_RATIO,0);
  assert.deepEqual(rows[1],{SECURITY_CODE:"301383",FREE_DATE:args[1],CURRENT_FREE_SHARES:2.5,
    LIFT_MARKET_CAP:60.2,FREE_RATIO:0.0002,FREE_SHARES_TYPE:row.share_type});
  await assert.rejects(feed.releases(...args,get({actual_release_shares:null})));
  await assert.rejects(feed.releases(...args,get({},"万股")));
});

test("披露计划只回退未完整报告期，首期失败仍抛错",async()=>{
  let from;
  const get=async(_,p)=>{
    if (p.market==="京市A股" && p.report_date==="2026-03-31") throw new Error("502");
    return {data:{truncated:false,rows:[{...p,code:p.market==="京市A股"?"bj920001":"sh600519"}]}};
  };
  const args=[["600519","920001"],new Date(2026,5,30)];
  const rows=await feed.disclosures(...args,get,d=>{from=d;});
  assert.equal(from,"2026-03-31");
  assert.deepEqual(rows.map(r=>r.REPORT_DATE),["2025-12-31","2025-12-31"]);
  await assert.rejects(feed.disclosures(...args,async()=>{throw new Error("502");},()=>{}));
});

test("历史回填保留未复权价格、万元转换后的元值、零值及涨跌方向",async()=>{
  const q = {code:"sh600519",adj:"none",units:{price:"元",volume:"手(100股)",amount:"元"},
    rows:["2026-12-23","2026-12-22"].map((date,i)=>({date,open:10,high:11,low:9,close:10+i,volume:5,amount:5000}))};
  const args=["600519",260,"2026-12-23"];
  const get = patch=>async()=>({source:"akshare",data:{...q,...patch}});
  const rows=await feed.historyQuotes(...args,get({}));
  const flow=await feed.historyFlow("600519",args[2],async()=>({source:"akshare",data:{code:q.code,
    units:{main_net:"元",super_large_net:"元",main_net_ratio:"%"},
    rows:[{date:args[2],main_net:0,super_large_net:-200,main_net_ratio:0}]}}));
  const row=require("../src/server/history_backfill.js").buildRow("600519",{},rows,flow,args[2]);
  assert.deepEqual([row.prevClose,row.price,row.amount,row.mainFlow,row.xlFlow,row.mainPct],[11,10,5000,0,-200,0]);
  for (const patch of [{adj:"qfq"},{code:"sz000001"},{units:{}},{rows:q.rows.slice(1)}])
    await assert.rejects(feed.historyQuotes(...args,get(patch)));
});

test("验证板块日期和定时任务失败后的重新进入", async()=>{
  const adapter=require("../src/fetch/academic_feeds.js");
  assert.equal(adapter.prevTradeDayOf("2026-12-21",{prevOf:()=>null}),"2026-12-18");
  const guard=require("../src/server/job_guard.js");
  let calls=0;
  const run=guard.guardFinal(async()=>{ if (!calls++) throw new Error("failed"); return true; });
  await assert.rejects(run("."),/failed/);
  assert.equal(await run("."),true);
});

test("机构调研对象按公告日窗口转换并保留接待对象，拒绝坏行", async () => {
  const rows = [
    { code:"sz000088", name:"盐田港", reception_object:"财信证券、天辰元信", institution_count:2,
      reception_place:"海港大厦18楼会议室", research_date:"2026-12-23", announcement_date:"2026-12-24" },
    { code:"sz000813", name:"德展健康", reception_object:"中泰证券", institution_count:1,
      reception_place:"北京", research_date:"2026-12-16", announcement_date:"2026-12-17" },
    { code:"sh600012", name:"皖通高速", reception_object:null, institution_count:0,
      reception_place:null, research_date:"2026-12-15", announcement_date:"2026-12-16" },
  ];
  let asked = null;
  const get = async (capability, params) => {
    asked = { capability, params };
    return { data:{ rows } };
  };
  const got = await feed.institutionalSurveys("2026-12-01", "2026-12-23", get);
  assert.deepEqual(asked, { capability:"institutionalResearchObjects", params:{ date:"20261201", limit:5000 } });
  assert.deepEqual(got.map(r => r.NOTICE_DATE), ["2026-12-17","2026-12-16"]);
  assert.equal(got[0].RECEIVE_OBJECT, "中泰证券");
  assert.equal(got[1].RECEIVE_OBJECT, "");
  assert.equal(got[0].SECURITY_CODE, "000813");
  const bad = patch => async () => ({ data:{ rows:[{ ...rows[0], ...patch }] } });
  for (const patch of [{ code:"000088" },{ announcement_date:"20261224" },{ institution_count:null }])
    await assert.rejects(feed.institutionalSurveys("2026-12-01", "2026-12-23", bad(patch)), /机构调研对象/);
  await assert.rejects(feed.institutionalSurveys("2026-12-23", "2026-12-01", get), /窗口无效/);
});

test("美股报价适配器映射新浪源、只对缺失代码回退旧源", async () => {
  const A = require("../src/server/academic_us.js");
  const defs = { usDef:[{ c:"usAAPL" }, { c:"usNVDA" }] };
  const rows = [
    { code:"usAAPL", price:341.5, change_pct:-0.01, change:-0.04, prev_close:341.54, market_cap:49627, time:"2026-12-23 23:17:17" },
  ];
  let got = await A.mapRows(rows, defs.usDef);
  assert.deepEqual([got.usAAPL.price,got.usAAPL.pct,got.usAAPL.source,got.usAAPL.mcap,got.usAAPL.suspect],[341.5,-0.01,"sina",49627,false]);
  got = A.mapRows([{ ...rows[0], change_pct:1.0 }], defs.usDef);
  assert.equal(got.usAAPL.suspect, true);
  let fallbackCalls = [];
  const fallback = { fetchQuotes: async (items) => { fallbackCalls.push(items.map(x => x.c)); return { quotes:{ usNVDA:{ code:"usNVDA", price:135, pct:1, source:"tencent" } }, errors:[] }; } };
  const request = async (cap, params) => {
    assert.equal(cap, "usSpot"); assert.equal(params.codes, "usAAPL,usNVDA");
    return { ok:true, source:"sina_us", meta:{ authorization:"open-licensed", stale:false }, data:{ rows } };
  };
  const r = await A.fetchQuotes(defs, fallback, { env:{ ACADEMIC_US_SPOT_PRIMARY:"1" }, request });
  assert.deepEqual(fallbackCalls, [["usNVDA"]]);
  assert.deepEqual([r.quotes.usAAPL.source, r.quotes.usNVDA.source], ["sina", "tencent"]);
  fallbackCalls = [];
  const badRequest = async () => { throw new Error("502"); };
  const r2 = await A.fetchQuotes(defs, fallback, { env:{ ACADEMIC_US_SPOT_PRIMARY:"1" }, request:badRequest });
  assert.deepEqual(fallbackCalls, [["usAAPL","usNVDA"]]);
  assert.equal(r2.quotes.usNVDA.price, 135);
  const r3 = await A.fetchQuotes(defs, fallback, { env:{}, request });
  assert.deepEqual(fallbackCalls.at(-1), ["usAAPL","usNVDA"]);
  assert.ok(r3);
});

test("ulist 请求按代码批量补齐 f62/f184/f66，失败保留原快照", async () => {
  const AQFlow = require("../src/server/academic_quote_flow.js");
  const diff = [{ f12:"600519", f62:null, f184:null, f66:null, flowSrc:null }];
  const byCode = { "600519":{ symbol:"sh600519" } };
  const env = { ACADEMIC_QUOTE_ENRICH:"1", ACADEMIC_API_BASE:"http://127.0.0.1:8787" };
  let asked = "";
  const n = await AQFlow.enrichDiff(diff, byCode, { env, getJson: async (url) => {
    asked = url;
    return { ok:true, source:"eastmoney_fundflow", meta:{ authorization:"open-licensed", stale:false },
      data:{ rows:[{ code:"sh600519", main_net:263015744, main_pct:5.64, super_large_net:-2191728 }] } };
  } });
  assert.equal(n, 1);
  assert.equal(asked, "http://127.0.0.1:8787/api/v1/realtime/fundFlowBatch?codes=sh600519");
  assert.deepEqual([diff[0].f62,diff[0].f184,diff[0].f66,diff[0].flowSrc], [263015744,5.64,-2191728,"eastmoney"]);
  const failed = [{ f12:"600519", f62:null, f184:null, f66:null, flowSrc:null }];
  const zero = await AQFlow.enrichDiff(failed, byCode, { env, getJson: async () => { throw new Error("502"); }, log: () => {} });
  assert.equal(zero, 0);
  assert.equal(failed[0].f62, null);
});

test("academic 资讯只有 summary 时仍把摘要带为正文", async () => {
  const feeds=require("../src/fetch/academic_feeds.js");
  const feed=require("../src/fetch/academic_data.js");
  const old=feed.request, oldFlag=process.env.ACADEMIC_NEWS_PRIMARY;
  process.env.ACADEMIC_NEWS_PRIMARY="1";
  feed.request=async()=>({source:"akshare_news_ths",data:{rows:[{time:"2026-12-24T19:00:00+08:00",title:"标题",summary:"摘要正文",url:"https://example.test/n"}]}});
  try {
    const got=await feeds.news(()=>({ts:1}));
    assert.equal(got.items.length,1);
    assert.equal(got.items[0].content,"摘要正文");
  } finally { feed.request=old; if (oldFlag===undefined) delete process.env.ACADEMIC_NEWS_PRIMARY; else process.env.ACADEMIC_NEWS_PRIMARY=oldFlag; }
});

test("academic request 保留生产子路径并只允许回环或 HTTPS", async () => {
  const feed=require("../src/fetch/academic_data.js");
  const oldFetch=global.fetch; let seen="", key="";
  global.fetch=async(u,o)=>{seen=String(u);key=o.headers["X-API-Key"];return {ok:true,json:async()=>({ok:true,capability:"kline",meta:{authorization:"open-licensed",stale:false},data:{rows:[{date:"2026-12-24"}]}})}};
  try {
    const env={ACADEMIC_API_BASE:"https://lifanjie.cn/academic-api/",ACADEMIC_API_KEY:"test-key"};
    await feed.request("kline",{code:"sh600519"},env);
    assert.equal(seen,"https://lifanjie.cn/academic-api/api/v1/realtime/kline?code=sh600519");
    assert.equal(key,"test-key");
    await assert.rejects(()=>feed.request("kline",{}, {ACADEMIC_API_BASE:"http://example.test/academic-api",ACADEMIC_API_KEY:"x"}),/本机地址或 HTTPS/);
  } finally { global.fetch=oldFetch; }
});
