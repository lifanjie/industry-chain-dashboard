/* 10/15 建仓：三源交叉（美股+期货+A股14日资金）× 三季报预增 */
"use strict";
const B = require("../data/daily_bars_long.js").DAILY_BARS_LONG;
const S = require("../data/market_latest.json").stocks;
const LS = require("../data/leftside_watch.json");
const FB = require("../data/futures_bars.js");
const FUT = FB.FUTURES_BARS || FB.bars || FB;

const j = require("../data/market_latest.json");
console.log("=== 数据口径 ===");
console.log("快照 date:", j.date, "| ts:", j.ts, "| 股票数:", Object.keys(S).length);
const ld = {}; Object.keys(B).forEach(k => { const d = B[k].ld; ld[d] = (ld[d] || 0) + 1; });
console.log("日线末根分布:", JSON.stringify(ld));
console.log("低位清单 asOf:", LS.asOf, "| counts:", JSON.stringify(LS.counts));

/* ---------- 1. 14日大盘与板块 ---------- */
console.log("\n=== 1. 10/14 大盘 ===");
const all = Object.keys(S).filter(c => S[c].chg != null);
let up = 0, down = 0, flat = 0, sum = 0, mf = 0;
all.forEach(c => { const s = S[c]; if (s.chg > 0) up++; else if (s.chg < 0) down++; else flat++; sum += s.chg; if (s.mainFlow != null) mf += s.mainFlow; });
console.log("全池 " + all.length + " | 上涨 " + up + " 下跌 " + down + " 平 " + flat +
  " | 等权 " + (sum / all.length).toFixed(2) + "% | 主力合计 " + (mf / 1e8).toFixed(2) + "亿");

/* 资金分位（全池横排）*/
const mfAll = all.map(c => S[c].mainFlow || 0).sort((a, b) => a - b);
const rankOf = v => { let c = 0; for (const x of mfAll) if (x < v) c++; return c / mfAll.length * 100; };

console.log("\n=== 2. seg 分组（10/14，等权 + 主力，按主力降序，只列>=3只）===");
const g = {};
all.forEach(c => { const k = S[c].seg || "(空)"; (g[k] = g[k] || []).push(c); });
const segs = Object.keys(g).map(k => {
  const v = g[k];
  return {
    k, n: v.length,
    sc: v.reduce((a, c) => a + (S[c].chg || 0), 0) / v.length,
    mf: v.reduce((a, c) => a + (S[c].mainFlow || 0), 0),
    up: v.filter(c => (S[c].chg || 0) > 0).length
  };
}).filter(x => x.n >= 3).sort((a, b) => b.mf - a.mf);
segs.slice(0, 18).forEach(x => {
  console.log("  " + x.k.padEnd(20) + String(x.n).padStart(3) + "只| 等权" + x.sc.toFixed(2).padStart(7) +
    "% | 上涨" + String(x.up).padStart(3) + "/" + x.n + " | 主力" + (x.mf / 1e8).toFixed(2).padStart(8) + "亿");
});
console.log("  ---- 净流出前8 ----");
segs.slice(-8).forEach(x => {
  console.log("  " + x.k.padEnd(20) + String(x.n).padStart(3) + "只| 等权" + x.sc.toFixed(2).padStart(7) +
    "% | 主力" + (x.mf / 1e8).toFixed(2).padStart(8) + "亿");
});

/* ---------- 3. 期货（外盘）---------- */
console.log("\n=== 3. 外盘期货（10/14 收盘，项目口径）===");
["hf_CL", "hf_GC", "hf_HG", "nf_SC0", "nf_CU0", "nf_AU0", "nf_AL0", "nf_LC0", "nf_SI0", "nf_SR0"].forEach(k => {
  const b = FUT[k]; if (!b || !b.c) { console.log("  " + k + " 无数据"); return; }
  const c = b.c, n = c.length;
  const r1 = (c[n - 1] / c[n - 2] - 1) * 100;
  const r5 = (c[n - 1] / c[Math.max(0, n - 6)] - 1) * 100;
  const r20 = (c[n - 1] / c[Math.max(0, n - 21)] - 1) * 100;
  console.log("  " + k.padEnd(9) + " 末值" + String(c[n - 1]).padStart(10) +
    " | 日" + r1.toFixed(2).padStart(7) + "% | 5日" + r5.toFixed(2).padStart(7) + "% | 20日" + r20.toFixed(2).padStart(7) + "%");
});

/* ---------- 4. 三季报预增池 ---------- */
// 已披露 2026 三季报预告且预增/扭亏的重点公司（来源：东财/证券时报/央广网 10/14汇总）
const YZ = {
  "300821": ["东岳硅材", 19048, 19748, "有机硅涨价+工业硅成本降", 19000],
  "002812": ["恩捷股份", 1000, 2474, "隔膜扭亏 15.4-20.5亿", 20000],
  "688808": ["联讯仪器", 1866, 2072, "光通信测试仪器", 2100],
  "605189": ["富春染织", 1347, 1519, "全产业链降本", null],
  "688388": ["嘉元科技", 1196, 1318, "铜箔量价齐升", 5800],
  "300497": ["富祥股份", 658, 785, "电解液添加剂", null],
  "301536": ["星宸科技", 663, 697, "端边侧AI SoC", 16130],
  "002552": ["宝鼎科技", 536, 614, "覆铜板+金精矿", null],
  "301511": ["德福科技", 560, 620, "铜箔", null],
  "300199": ["翰宇药业", 503, 531, "多肽", null],
  "688378": ["奥来德", 450, 490, "OLED材料", null],
  "300209": ["行云科技", 431, 500, "AI服务器", null],
  "300592": ["华凯易佰", 456, 517, "跨境电商", null],
  "000973": ["佛塑科技", 367, 445, "重组+主业", null],
  "688498": ["源杰科技", 853, 901, "CW光芯片", 10600],
  "002789": ["东方锆业", 261, 365, "锆材料", null],
  "000722": ["湖南发展", 290, 352, "水电重组", 2900],
  "301158": ["金禄电子", 192, 218, "PCB", null],
  "002436": ["兴森科技", 204, 227, "CSP封装基板", null],
  "300964": ["本川智能", 190, 335, "PCB", null],
  "002463": ["沪电股份", 100, 109, "AI服务器PCB", 57000],
  "002815": ["崇达技术", 89, 118, "高端PCB", 6850],
  "000062": ["深圳华强", 60, 90, "存储分销", 6860],
  "000938": ["紫光股份", 72, 117, "AI基础设施", 30600],
  "600256": ["广汇能源", 166, 176, "煤油气", 28000],
  "000933": ["神火股份", 112, 112, "电解铝", 74000],
  "600111": ["北方稀土", 134, 139, "稀土", 36800],
  "600176": ["中国巨石", 100, 110, "玻纤", 53900],
  "000977": ["浪潮信息", 156, 176, "AI服务器", null],
  "002648": ["卫星化学", 131, 158, "乙烷裂解", null],
  "603826": ["坤彩科技", 200, 203, "钛白粉", null],
  "300953": ["震裕科技", 57, 69, "锂电结构件", null],
  "300037": ["新宙邦", 100, 100, "电解液", 10000],
  "605117": ["德业股份", 79, 84, "户储+工商储", 43200],
  "000792": ["盐湖股份", 96, 96, "钾肥+锂", 90500],
  "002493": ["荣盛石化", 777, 822, "炼化价差", null],
  "600121": ["郑州煤电", 100, 100, "煤炭", null],
  "601808": ["中海油服", 31, 31, "钻井工作量(2025口径)", null],
  "000601": ["韶能股份", 100, 100, "电力", null],
  "002812b": [], // 占位
};
delete YZ["002812b"];

console.log("\n=== 4. 三季报预增池在项目里的实算（10/14 收盘）===");
console.log("代码名称".padEnd(15) + "今日".padStart(8) + "距MA60".padStart(8) + "区间位".padStart(7) +
  "近5日".padStart(7) + "近60日".padStart(8) + "主力亿".padStart(8) + "净占比".padStart(8) +
  "资金分位".padStart(8) + "换手".padStart(7) + "PE".padStart(9) + "涨幅下限".padStart(9) + "  seg");
const yzRows = [];
Object.keys(YZ).forEach(code => {
  const s = S[code], b = B[code];
  if (!s || !b || !b.c || b.c.length < 80) { console.log("  " + code + " " + YZ[code][0] + " 数据不足/不在池"); return; }
  const n = b.c.length, c = b.c, j2 = n - 1;
  const ma = k => c.slice(-k).reduce((a, x) => a + x, 0) / k;
  const w61 = c.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
  const pos = hi > lo ? (c[j2] - lo) / (hi - lo) * 100 : null;
  const sg = d => { const p = c[n - 1 - d]; return p ? +((c[j2] / p - 1) * 100).toFixed(1) : null; };
  const o = {
    code, name: YZ[code][0], seg: s.seg, price: s.price, chg: s.chg,
    d60: +((c[j2] / ma(60) - 1) * 100).toFixed(1),
    d20: +((c[j2] / ma(20) - 1) * 100).toFixed(1),
    pos: pos != null ? +pos.toFixed(1) : null,
    r5: sg(5), r60: sg(60),
    mf: (s.mainFlow || 0) / 1e8, mfPct: s.mainPct,
    rank: +rankOf(s.mainFlow || 0).toFixed(1),
    to: s.turnover, pe: s.pe,
    yzLo: YZ[code][1], yzAmt: YZ[code][4],
    ma20: +ma(20).toFixed(2), ma60: +ma(60).toFixed(2),
    hi: +hi.toFixed(2), lo: +lo.toFixed(2),
    fcap: s.fcap != null ? Math.round(s.fcap / 1e8) : null,
    amt: +(s.amount / 1e8).toFixed(1)
  };
  yzRows.push(o);
  const f = (v, p) => String(v == null ? "-" : v).padStart(p);
  console.log((o.code + " " + o.name).padEnd(15) + f(o.chg + "%", 8) + f(o.d60 + "%", 8) + f(o.pos + "%", 7) +
    f(o.r5 + "%", 7) + f(o.r60 + "%", 8) + f(o.mf.toFixed(2), 8) + f(o.mfPct + "%", 8) +
    f(o.rank + "%", 8) + f(o.to + "%", 7) + f(o.pe, 9) + f(o.yzLo + "%", 9) + "  " + o.seg);
});

/* ---------- 5. 候选池三源交叉筛选 ---------- */
console.log("\n=== 5. 候选池三源交叉（资金+位置+预增）===");
// 候选 = 预增池 + 昨日逆势方向龙头
const EXTRA = ["605117", "601808", "600938", "000601", "600121", "601985", "600900", "600011", "601857", "600028"];
const cand = [...new Set([...yzRows.map(r => r.code), ...EXTRA])];
const pool = [];
cand.forEach(code => {
  const s = S[code], b = B[code];
  if (!s || !b || !b.c || b.c.length < 80) return;
  const n = b.c.length, c = b.c, j2 = n - 1;
  const ma = k => c.slice(-k).reduce((a, x) => a + x, 0) / k;
  const w61 = c.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
  const pos = hi > lo ? (c[j2] - lo) / (hi - lo) * 100 : null;
  let tr = 0; for (let i = n - 14; i < n; i++) tr += Math.max(b.h[i] - b.l[i], Math.abs(b.h[i] - c[i - 1]), Math.abs(b.l[i] - c[i - 1]));
  const atr = (tr / 14) / c[j2] * 100;
  const L = /^(30|68)/.test(code) ? 19.4 : 9.4;
  let lu = 0, fr = 0;
  for (let i = Math.max(1, n - 244); i < n; i++) {
    const p = c[i - 1]; if (p <= 0) continue; const ch = (c[i] / p - 1) * 100;
    if (ch >= L - 0.6) lu++; else if ((b.h[i] / p - 1) * 100 >= L - 0.6) fr++;
  }
  let v5 = 0, v20 = 0; for (let i = n - 5; i < n; i++) v5 += b.v[i]; for (let i = n - 20; i < n; i++) v20 += b.v[i];
  const turn = (LS.turns || []).find(r => r.code === code);
  const inPool = (LS.pool || []).find(r => r.code === code);
  const sg = d => { const p = c[n - 1 - d]; return p ? +((c[j2] / p - 1) * 100).toFixed(1) : null; };
  const yzMeta = YZ[code];
  const o = {
    code, name: s.name, seg: s.seg, price: s.price, chg: s.chg,
    d20: +((c[j2] / ma(20) - 1) * 100).toFixed(1),
    d60: +((c[j2] / ma(60) - 1) * 100).toFixed(1),
    pos: pos != null ? +pos.toFixed(1) : null,
    r5: sg(5), r20: sg(20), r60: sg(60),
    mf: +((s.mainFlow || 0) / 1e8).toFixed(2), mfPct: s.mainPct,
    rank: +rankOf(s.mainFlow || 0).toFixed(1),
    to: s.turnover, vr: +((v5 / 5) / (v20 / 20)).toFixed(2),
    pe: s.pe, atr: +atr.toFixed(2), lu, fr,
    seal: (lu + fr) > 0 ? Math.round(lu / (lu + fr) * 100) : 0,
    ma5: +ma(5).toFixed(2), ma20: +ma(20).toFixed(2), ma60: +ma(60).toFixed(2),
    hi: +hi.toFixed(2), lo: +lo.toFixed(2),
    prevClose: s.prevClose, xl: +((s.xlFlow || 0) / 1e8).toFixed(2),
    amt: +((s.amount || 0) / 1e8).toFixed(1),
    fcap: s.fcap != null ? Math.round(s.fcap / 1e8) : null,
    yz: yzMeta ? yzMeta[1] : null, yzNote: yzMeta ? yzMeta[3] : "",
    turnGrade: turn ? turn.grade : null, stop: turn ? turn.stopPrice : null,
    poolGrade: inPool ? inPool.grade : null
  };
  // 明日涨停空间
  o.limitUp = +(s.prevClose * (1 + L / 100)).toFixed(2);
  o.roomLeft = +((o.limitUp / o.price - 1) * 100).toFixed(1);
  pool.push(o);
});
const f = (v, p) => String(v == null ? "-" : v).padStart(p);
console.log("代码名称".padEnd(15) + "今日".padStart(7) + "距MA20".padStart(8) + "距MA60".padStart(8) +
  "区间位".padStart(7) + "近5日".padStart(7) + "近60日".padStart(8) + "主力亿".padStart(8) +
  "净占比".padStart(8) + "分位".padStart(7) + "超大单".padStart(8) + "换手".padStart(7) + "量能".padStart(6) +
  "PE".padStart(9) + "涨停空间".padStart(8) + "预增".padStart(8) + "  seg");
pool.forEach(o => {
  console.log((o.code + " " + o.name).padEnd(15) + f(o.chg + "%", 7) + f(o.d20 + "%", 8) + f(o.d60 + "%", 8) +
    f(o.pos + "%", 7) + f(o.r5 + "%", 7) + f(o.r60 + "%", 8) + f(o.mf.toFixed(2), 8) +
    f(o.mfPct + "%", 8) + f(o.rank + "%", 7) + f(o.xl.toFixed(2), 8) + f(o.to + "%", 7) +
    f(o.vr, 6) + f(o.pe, 9) + f(o.roomLeft + "%", 8) + f(o.yz == null ? "-" : o.yz + "%", 8) + "  " + o.seg);
});

/* ---------- 6. 昨日涨停/强势股定位（退潮判据）---------- */
console.log("\n=== 6. 10/14 涨停与连板（退潮判据）===");
const zt = all.filter(c => (S[c].chg || 0) >= 9.8);
console.log("涨停 " + zt.length + " 只 / 炸板 " + all.filter(c => (S[c].chg || 0) > 3 && (S[c].chg || 0) < 9.8).length + " 只(涨幅3-9.8%)");
const ztSeg = {};
zt.forEach(c => { const k = S[c].seg || "(空)"; ztSeg[k] = (ztSeg[k] || 0) + 1; });
console.log("涨停 seg 分布:", JSON.stringify(ztSeg));
console.log("涨停名单（按资金）:");
zt.map(c => ({ c, s: S[c] })).sort((a, b) => (b.s.mainFlow || 0) - (a.s.mainFlow || 0)).slice(0, 14).forEach(({ c, s }) => {
  console.log("  " + c + " " + s.name.padEnd(7) + String(s.chg + "%").padStart(7) +
    " | 主力" + ((s.mainFlow || 0) / 1e8).toFixed(2).padStart(6) + "亿(" + String(s.mainPct + "%").padStart(7) + ")" +
    " | 换手" + String(s.turnover + "%").padStart(6) + " | seg " + s.seg);
});