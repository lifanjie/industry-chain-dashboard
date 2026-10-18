/* 铜峰电子 600237 —— 盘中（10/15 午间休市）实算 */
"use strict";
const S = require("../data/market_latest.json").stocks;
const B = require("../data/daily_bars_long.js").DAILY_BARS_LONG;
const LS = require("../data/leftside_watch.json");
const j = require("../data/market_latest.json");

console.log("=== 0. 数据时点 ===");
console.log("快照 date:", j.date, "| ts:", j.ts);
const c = "600237";
const s = S[c], b = B[c];
const n = b.c.length, cc = b.c, h = b.h, l = b.l, o = b.o, v = b.v;
const j2 = n - 1; // 末根 = 10/14
console.log("日线末根:", b.ld, "| 日线条数:", n);

console.log("\n=== 1. 铜峰电子 10/15 盘中（实时快照）===");
console.log("名称:", s.name, "| seg:", s.seg, "| preset:", s.preset);
console.log("最新价:", s.price, "| 昨收(10/14收):", s.prevClose, "| 涨跌:", s.chg + "%");
console.log("今开:", s.open, "| 最高:", s.high, "| 最低:", s.low);
console.log("换手:", s.turnover + "%", "| 成交:", (s.amount / 1e8).toFixed(2) + "亿");
console.log("主力净额:", ((s.mainFlow || 0) / 1e8).toFixed(2) + "亿", "| 主力净占比:", s.mainPct + "%");
console.log("超大单:", ((s.xlFlow || 0) / 1e8).toFixed(2) + "亿");
console.log("PE(TTM):", s.pe, "| 总市值:", (s.mcap / 1e8).toFixed(0) + "亿", "| 流通:", (s.fcap / 1e8).toFixed(0) + "亿");
const amp = s.high > s.low ? ((s.price - s.low) / (s.high - s.low) * 100).toFixed(0) : "-";
console.log("→ 收盘/最新价位于当日振幅的 " + amp + "% 分位（100%=收在最高）");
console.log("→ 涨停价约", (s.prevClose * 1.10).toFixed(2), "| 距涨停空间",
  (((s.prevClose * 1.10) / s.price - 1) * 100).toFixed(1) + "%");

const all = Object.keys(S).filter(x => S[x].chg != null);
const mfAll = all.map(x => S[x].mainFlow || 0).sort((a, b2) => a - b2);
const rankOf = v2 => { let c2 = 0; for (const x of mfAll) if (x < v2) c2++; return c2 / mfAll.length * 100; };
console.log("主力净额全池(" + all.length + "只)分位:", rankOf(s.mainFlow || 0).toFixed(1) + "%");

console.log("\n=== 2. 今日全池（判断大盘环境）===");
let up = 0, dn = 0, fl = 0, sum = 0, mf = 0, zt = 0;
all.forEach(x => { const t = S[x].chg; if (t > 0) up++; else if (t < 0) dn++; else fl++; sum += t; mf += S[x].mainFlow || 0; if (t >= 9.8) zt++; });
console.log("上涨", up, "| 下跌", dn, "| 平", fl, "| 等权", (sum / all.length).toFixed(2) + "%");
console.log("主力合计:", (mf / 1e8).toFixed(2) + "亿", "| 涨停", zt, "只");

console.log("\n=== 3. 位置与均线（基于 10/14 收盘的日线）===");
const ma = k => cc.slice(-k).reduce((a, x) => a + x, 0) / k;
const d = k => ((cc[j2] / ma(k) - 1) * 100).toFixed(2) + "%";
console.log("10/14收盘:", cc[j2], "| MA5", ma(5).toFixed(2), "(" + d(5) + ") | MA10", ma(10).toFixed(2), "(" + d(10) + ")");
console.log("MA20", ma(20).toFixed(2), "(" + d(20) + ") | MA60", ma(60).toFixed(2), "(" + d(60) + ") | MA250", ma(250).toFixed(2), "(" + d(250) + ")");
const w61 = cc.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
console.log("61日高:", hi.toFixed(2), "| 61日低:", lo.toFixed(2), "| 61日区间位:", (((cc[j2] - lo) / (hi - lo)) * 100).toFixed(1) + "%");
const w244 = cc.slice(-244), h244 = Math.max(...w244), l244 = Math.min(...w244);
console.log("244日高:", h244.toFixed(2), "(距高" + ((cc[j2] / h244 - 1) * 100).toFixed(1) + "%) | 244日区间位:", (((cc[j2] - l244) / (h244 - l244)) * 100).toFixed(1) + "%");
const sg = k => { const p = cc[n - 1 - k]; return p ? ((cc[j2] / p - 1) * 100).toFixed(1) + "%" : "-"; };
console.log("近3日", sg(3), "| 近5日", sg(5), "| 近10日", sg(10), "| 近20日", sg(20), "| 近60日", sg(60));

console.log("\n=== 4. 涨停史 / 波动 / 量能 ===");
const L = 10; let lu = 0, fr = 0; const luIdx = [];
for (let i = Math.max(1, n - 244); i < n; i++) {
  const p = cc[i - 1]; if (p <= 0) continue; const ch = (cc[i] / p - 1) * 100;
  if (ch >= L - 0.6) { lu++; luIdx.push([i, ch, cc[i]]); } else if ((h[i] / p - 1) * 100 >= L - 0.6) fr++;
}
console.log("近244交易日: 涨停", lu, "次 / 炸板", fr, "次 = 封板率", (lu + fr) > 0 ? Math.round(lu / (lu + fr) * 100) + "%" : "-");
luIdx.forEach(x => console.log("涨停日: 距末根", String(n - 1 - x[0]).padStart(3), "根前 | 收", x[2].toFixed(2), "涨幅", x[1].toFixed(1) + "%"));
let tr = 0; for (let i = n - 14; i < n; i++) tr += Math.max(h[i] - l[i], Math.abs(h[i] - cc[i - 1]), Math.abs(l[i] - cc[i - 1]));
const atr = tr / 14;
let ampSum = 0; for (let i = n - 60; i < n; i++) ampSum += (h[i] - l[i]) / cc[i] * 100;
console.log("ATR14:", atr.toFixed(2), "(" + (atr / cc[j2] * 100).toFixed(2) + "%) | 60日均振幅:", (ampSum / 60).toFixed(2) + "%");
console.log("1.5ATR止损:", (cc[j2] - 1.5 * atr).toFixed(2), "| 10/14收×0.92:", (cc[j2] * 0.92).toFixed(2));
const avg = k => { let sum2 = 0; for (let i = n - k; i < n; i++) sum2 += v[i]; return sum2 / k; };
console.log("量能: 10/14量/20日均=", (v[j2] / avg(20)).toFixed(2), "倍 | 5日均/20日均=", (avg(5) / avg(20)).toFixed(2));

console.log("\n=== 5. 近 10 日K线（★涨停）===");
let line = "";
for (let i = n - 10; i < n; i++) { const p = cc[i - 1]; const ch = (cc[i] / p - 1) * 100; line += (ch >= 9.4 ? "★" : (ch <= -9.4 ? "▼" : " ")) + (ch >= 0 ? "+" : "") + ch.toFixed(1) + "% "; }
console.log(line);
console.log("\n今日盘中: 开" + s.open + " 高" + s.high + " 低" + s.low + " 现" + s.price + " (" + s.chg + "%)");

console.log("\n=== 6. 关键判据：它在MLCC 行情里是什么角色？===");
console.log("主营: 薄膜电容器及其薄膜材料（申万: 电子-元件-被动元件）");
console.log("收入构成(2026中报): 电容器 46.45% | 电子级薄膜材料 42.42% | 连接器 4.60% | 再生树脂 2.71%");
console.log("→ 主营是**薄膜电容 + 电子级薄膜**，MLCC(片式多层陶瓷电容) 只是被动元件大类，铜峰并不生产 MLCC");
console.log("MLCC 涨价的三环集团/风华高科/国巨/华新科 —— 与铜峰电子**不同产品、不同公司**");

console.log("\n=== 7. 同业/同概念横排（被动元件 + 薄膜/PCB 上游）===");
const peers = ["600237", "300408", "000636", "002138", "603678", "000636", "600563", "002916", "688183", "300285", "000988", "002138"];
const seen = new Set();
console.log("代码名称".padEnd(14) + "今日".padStart(7) + "主力亿".padStart(9) + "分位".padStart(7) +
  "换手".padStart(7) + "PE".padStart(9) + "距MA60".padStart(8) + "区间位".padStart(7) + "量能".padStart(6) + "  seg");
peers.forEach(pc => {
  if (seen.has(pc)) return; seen.add(pc);
  const ps = S[pc], pb = B[pc];
  if (!ps || !pb || !pb.c || pb.c.length < 80) { console.log("  " + pc + " 数据不足"); return; }
  const pn = pb.c.length, pc2 = pb.c, pj = pn - 1;
  const pma = k => pc2.slice(-k).reduce((a, x) => a + x, 0) / k;
  const pw = pc2.slice(-61), phi = Math.max(...pw), plo = Math.min(...pw);
  let vv = 0, v5 = 0; for (let i = pn - 20; i < pn; i++) vv += pb.v[i]; for (let i = pn - 5; i < pn; i++) v5 += pb.v[i];
  const f = (x, p) => String(x == null ? "-" : x).padStart(p);
  console.log((pc + " " + ps.name).padEnd(14) + f(ps.chg + "%", 7) +
    f(((ps.mainFlow || 0) / 1e8).toFixed(2), 9) + f(rankOf(ps.mainFlow || 0).toFixed(1) + "%", 7) +
    f(ps.turnover + "%", 7) + f(ps.pe, 9) +
    f(((pc2[pj] / pma(60) - 1) * 100).toFixed(1) + "%", 8) +
    f((((pc2[pj] - plo) / (phi - plo)) * 100).toFixed(1) + "%", 7) +
    f(((v5 / 5) / (vv / 20)).toFixed(2), 6) + "  " + ps.seg);
});

console.log("\n=== 8. 涨停同组（seg=10–14 次）今天表现 ===");
const grp = Object.keys(S).filter(x => S[x].seg === "10–14 次");
console.log("同组", grp.length, "只:");
grp.map(x => ({ x, s: S[x] })).sort((a, b2) => (b2.s.chg || 0) - (a.s.chg || 0)).slice(0, 12).forEach(({ x, s: ps2 }) => {
  console.log("  " + x + " " + ps2.name.padEnd(7) + String(ps2.chg + "%").padStart(7) +
    " | 主力" + ((ps2.mainFlow || 0) / 1e8).toFixed(2).padStart(6) + "亿(" + String(ps2.mainPct + "%").padStart(7) + ")" +
    " | 换手" + String(ps2.turnover + "%").padStart(6));
});

console.log("\n=== 9. 看板状态 ===");
const pool = (LS.pool || []).find(r => r.code === c);
const turn = (LS.turns || []).find(r => r.code === c);
console.log("观察池:", pool ? ("是 | 距MA60" + pool.dev60.toFixed(1) + "% pos" + pool.pos.toFixed(1) + "% 量比" + pool.volRatio.toFixed(2)) : "否");
console.log("转折清单:", turn ? ("是 | grade" + turn.grade + " 止损" + turn.stopPrice) : "否");