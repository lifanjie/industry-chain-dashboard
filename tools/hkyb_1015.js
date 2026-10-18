/* 华凯易佰 300592 —— 10/15 盘中（13:13开盘后）实算 */
"use strict";
const S = require("../data/market_latest.json").stocks;
const B = require("../data/daily_bars_long.js").DAILY_BARS_LONG;
const LS = require("../data/leftside_watch.json");
const j = require("../data/market_latest.json");

console.log("=== 0. 数据时点 ===");
console.log("快照 date:", j.date, "| ts:", j.ts, "| 股票数:", Object.keys(S).length);
const c = "300592";
const s = S[c], b = B[c];
const n = b.c.length, cc = b.c, h = b.h, l = b.l, v = b.v;
const j2 = n - 1;
console.log("日线末根:", b.ld, "| 日线条数:", n);

const all = Object.keys(S).filter(x => S[x].chg != null);
const mfAll = all.map(x => S[x].mainFlow || 0).sort((a, b2) => a - b2);
const rankOf = x => { let c2 = 0; for (const v2 of mfAll) if (v2 < x) c2++; return c2 / mfAll.length * 100; };

console.log("\n=== 1. 华凯易佰 10/15 盘中实时 ===");
console.log("名称:", s.name, "| seg:", s.seg, "| preset:", s.preset);
console.log("最新价:", s.price, "| 昨收(10/14):", s.prevClose, "| 涨跌:", s.chg + "%");
console.log("今开:", s.open, "| 最高:", s.high, "| 最低:", s.low);
console.log("换手:", s.turnover + "%", "| 成交:", (s.amount / 1e8).toFixed(2) + "亿");
console.log("主力净额:", ((s.mainFlow || 0) / 1e8).toFixed(2) + "亿", "| 主力净占比:", s.mainPct + "%");
console.log("超大单:", ((s.xlFlow || 0) / 1e8).toFixed(2) + "亿");
console.log("PE(TTM):", s.pe, "| 总市值:", (s.mcap / 1e8).toFixed(0) + "亿", "| 流通:", (s.fcap / 1e8).toFixed(0) + "亿");
const ampPos = s.high > s.low ? ((s.price - s.low) / (s.high - s.low) * 100).toFixed(0) : "-";
console.log("→ 位于当日振幅 " + ampPos + "% 分位（100%=在最高）");
console.log("→ 涨停价约", (s.prevClose * 1.20).toFixed(2), "| 距涨停空间",
  (((s.prevClose * 1.20) / s.price - 1) * 100).toFixed(1) + "%");
console.log("主力净额全池(" + all.length + "只)分位:", rankOf(s.mainFlow || 0).toFixed(1) + "%");
const f5 = s.price / (s.prevClose * (1 + (s.chg || 0) / 100)) - 1;
console.log("→ 相对今开 " + s.open + " 的涨跌:", (f5 * 100).toFixed(2) + "%（判断是开盘冲高还是尾盘拉升）");

console.log("\n=== 2. 今日大盘 ===");
let up = 0, dn = 0, fl = 0, sum = 0, mf = 0, zt = 0, zt20 = 0;
all.forEach(x => { const t = S[x].chg; if (t > 0) up++; else if (t < 0) dn++; else fl++; sum += t; mf += S[x].mainFlow || 0; if (t >= 9.8) zt++; if (t >= 19.5) zt20++; });
console.log("上涨", up, "| 下跌", dn, "| 平", fl, "| 等权", (sum / all.length).toFixed(2) + "%");
console.log("主力合计:", (mf / 1e8).toFixed(2) + "亿 | 涨停", zt, "只(其中20CM " + zt20 + ")");

console.log("\n=== 3. 技术面（10/14 收盘的 640 日日线）===");
const ma = k => cc.slice(-k).reduce((a, x) => a + x, 0) / k;
const dd = k => ((cc[j2] / ma(k) - 1) * 100).toFixed(2) + "%";
console.log("10/14收盘:", cc[j2]);
console.log("MA5", ma(5).toFixed(2), "(" + dd(5) + ") | MA10", ma(10).toFixed(2), "(" + dd(10) + ")");
console.log("MA20", ma(20).toFixed(2), "(" + dd(20) + ") | MA60", ma(60).toFixed(2), "(" + dd(60) + ")");
console.log("MA250", ma(250).toFixed(2), "(" + dd(250) + ")");
const w61 = cc.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
console.log("61日高:", hi.toFixed(2), "| 61日低:", lo.toFixed(2), "| 61日区间位:", (((cc[j2] - lo) / (hi - lo)) * 100).toFixed(1) + "%");
const w244 = cc.slice(-244), h244 = Math.max(...w244), l244 = Math.min(...w244);
console.log("244日高:", h244.toFixed(2), "(距高" + ((cc[j2] / h244 - 1) * 100).toFixed(1) + "%) | 244日低:", l244.toFixed(2));
console.log("244日区间位:", (((cc[j2] - l244) / (h244 - l244)) * 100).toFixed(1) + "%");
const sg = k => { const p = cc[n - 1 - k]; return p ? ((cc[j2] / p - 1) * 100).toFixed(1) + "%" : "-"; };
console.log("近3日", sg(3), "| 近5日", sg(5), "| 近10日", sg(10), "| 近20日", sg(20), "| 近60日", sg(60));

const L = 19.4; let lu = 0, fr = 0; const luIdx = [];
for (let i = Math.max(1, n - 244); i < n; i++) {
  const p = cc[i - 1]; if (p <= 0) continue; const ch = (cc[i] / p - 1) * 100;
  if (ch >= L - 0.6) { lu++; luIdx.push([i, ch, cc[i]]); } else if ((h[i] / p - 1) * 100 >= L - 0.6) fr++;
}
console.log("\n近244交易日: 涨停", lu, "次 / 炸板", fr, "次 = 封板率", (lu + fr) > 0 ? Math.round(lu / (lu + fr) * 100) + "%" : "-");
luIdx.forEach(x => console.log("  涨停: 距末根", String(n - 1 - x[0]).padStart(3), "根前 | 收", x[2].toFixed(2), x[1].toFixed(1) + "%"));
let tr = 0; for (let i = n - 14; i < n; i++) tr += Math.max(h[i] - l[i], Math.abs(h[i] - cc[i - 1]), Math.abs(l[i] - cc[i - 1]));
const atr = tr / 14;
let ampSum = 0; for (let i = n - 60; i < n; i++) ampSum += (h[i] - l[i]) / cc[i] * 100;
console.log("\nATR14:", atr.toFixed(2), "(" + (atr / cc[j2] * 100).toFixed(2) + "%) | 60日均振幅:", (ampSum / 60).toFixed(2) + "%");
console.log("1.5ATR止损:", (cc[j2] - 1.5 * atr).toFixed(2), "| 10/14收×0.92:", (cc[j2] * 0.92).toFixed(2));
const avg = k => { let sum2 = 0; for (let i = n - k; i < n; i++) sum2 += v[i]; return sum2 / k; };
console.log("量能: 10/14量/20日均=", (v[j2] / avg(20)).toFixed(2), "| 5日均/20日均=", (avg(5) / avg(20)).toFixed(2), "| 10日均/20日均=", (avg(10) / avg(20)).toFixed(2));

console.log("\n=== 4. 近 12 日 K 线（★=20CM涨停）===");
let line = "";
for (let i = n - 12; i < n; i++) { const p = cc[i - 1]; const ch = (cc[i] / p - 1) * 100; line += (ch >= 19.4 ? "★" : (ch <= -19.4 ? "▼" : " ")) + (ch >= 0 ? "+" : "") + ch.toFixed(1) + "% "; }
console.log(line);
console.log("今日盘中: 开" + s.open + " 高" + s.high + " 低" + s.low + " 现" + s.price + " (" + s.chg + "%)");

console.log("\n=== 5. 跨境电商 / 商贸零售 同类横排 ===");
const rel = all.filter(x => /跨境|电商|商贸|零售|家居|宠物|玩具|品牌/.test(S[x].seg || "") || /易佰|跨境|环球|傲基|吉宏|华凯|安克|致欧/.test(S[x].name || ""));
console.log("样本", rel.length, "只:");
const rows = rel.map(x => {
  const ps = S[x], pb = B[x];
  let ex = { d60: null, pos: null, lu: 0 };
  if (pb && pb.c && pb.c.length > 80) {
    const pn = pb.c.length, pc2 = pb.c, pj = pn - 1;
    const pma = k => pc2.slice(-k).reduce((a, x2) => a + x2, 0) / k;
    const pw = pc2.slice(-61), phi = Math.max(...pw), plo = Math.min(...pw);
    ex.d60 = +((pc2[pj] / pma(60) - 1) * 100).toFixed(1);
    ex.pos = +(((pc2[pj] - plo) / (phi - plo)) * 100).toFixed(1);
    for (let i = Math.max(1, pn - 244); i < pn; i++) { const p = pc2[i - 1]; if (p > 0 && (pc2[i] / p - 1) * 100 >= 19.4) ex.lu++; }
  }
  let v5 = 0, v20 = 0;
  if (pb && pb.v) { for (let i = pb.c.length - 5; i < pb.c.length; i++) v5 += pb.v[i]; for (let i = pb.c.length - 20; i < pb.c.length; i++) v20 += pb.v[i]; }
  return { code: x, name: ps.name, chg: ps.chg, price: ps.price, mf: +((ps.mainFlow || 0) / 1e8).toFixed(2), rank: +rankOf(ps.mainFlow || 0).toFixed(1), to: ps.turnover, pe: ps.pe, amt: +((ps.amount || 0) / 1e8).toFixed(1), d60: ex.d60, pos: ex.pos, lu: ex.lu, vr: +((v5 / 5) / (v20 / 20)).toFixed(2), seg: ps.seg };
});
rows.sort((a, b2) => b2.chg - a.chg);
console.log("代码名称".padEnd(14) + "今日".padStart(7) + "现价".padStart(8) + "主力亿".padStart(8) + "分位".padStart(7) +
  "换手".padStart(7) + "距MA60".padStart(8) + "区间位".padStart(7) + "年涨停".padStart(7) + "PE".padStart(9) + "  seg");
rows.forEach(o => {
  const f = (x, p) => String(x == null ? "-" : x).padStart(p);
  console.log((o.code + " " + o.name).padEnd(14) + f(o.chg + "%", 7) + f(o.price, 8) + f(o.mf.toFixed(2), 8) +
    f(o.rank + "%", 7) + f(o.to + "%", 7) + f(o.d60 == null ? "-" : o.d60 + "%", 8) +
    f(o.pos == null ? "-" : o.pos + "%", 7) + String(o.lu).padStart(7) + f(o.pe, 9) + "  " + o.seg);
});
let up2 = 0, mf2 = 0; rel.forEach(x => { if (S[x].chg > 0) up2++; mf2 += S[x].mainFlow || 0; });
console.log("合计: 上涨 " + up2 + "/" + rel.length + " | 主力合计 " + (mf2 / 1e8).toFixed(2) + "亿");

console.log("\n=== 6. 看板状态 ===");
const pool = (LS.pool || []).find(r => r.code === c);
const turn = (LS.turns || []).find(r => r.code === c);
console.log("观察池:", pool ? ("是 | 距MA60" + pool.dev60.toFixed(1) + "% pos" + pool.pos.toFixed(1) + "% 量比" + pool.volRatio.toFixed(2) + " grade" + (pool.grade || "-")) : "否");
console.log("转折清单:", turn ? ("是 | grade" + turn.grade + " 止损" + turn.stopPrice) : "否");

console.log("\n=== 7. 今日涨幅 TOP10（全池，看主线在哪）===");
all.map(x => ({ x, s: S[x] })).sort((a, b2) => b2.s.chg - a.s.chg).slice(0, 10).forEach(({ x, s: ps }) => {
  console.log("  " + x + " " + ps.name.padEnd(8) + String(ps.chg + "%").padStart(7) +
    " | 主力" + ((ps.mainFlow || 0) / 1e8).toFixed(2).padStart(6) + "亿(" + String(ps.mainPct + "%").padStart(7) + ")" +
    " | 换手" + String(ps.turnover + "%").padStart(6) + " | " + ps.seg);
});