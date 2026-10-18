/* 东岳硅材 300821 持仓决策（10/14 收盘口径） */
"use strict";
const B = require("../data/daily_bars_long.js").DAILY_BARS_LONG;
const S = require("../data/market_latest.json").stocks;
const LS = require("../data/leftside_watch.json");

const code = "300821";
const s = S[code], b = B[code];
console.log("=== 数据口径 ===");
console.log("快照 date:", require("../data/market_latest.json").date, "| 左侧 asOf:", LS.asOf);

console.log("\n=== 1. 10/14 快照 ===");
console.log("名称:", s.name, "| seg:", s.seg, "| preset:", s.preset);
console.log("收盘:", s.price, "| 昨收:", s.prevClose, "| 今日:", s.chg + "%");
console.log("开/高/低:", s.open, "/", s.high, "/", s.low, "| 振幅:", s.range_pct + "%");
console.log("换手:", s.turnover + "%", "| 成交:", (s.amount / 1e8).toFixed(2) + "亿");
console.log("主力净额:", (s.mainFlow / 1e8).toFixed(2) + "亿", "| 主力净占比:", s.mainPct + "%");
console.log("超大单:", (s.xlFlow / 1e8).toFixed(2) + "亿");
console.log("PE(TTM):", s.pe, "| PB:", s.pb_ratio, "| 总市值:", (s.mcap / 1e8).toFixed(0) + "亿");

const all = Object.keys(S).filter(c => S[c].mainFlow != null);
const mfAll = all.map(c => S[c].mainFlow || 0).sort((a, b2) => a - b2);
const rankOf = v => { let c = 0; for (const x of mfAll) if (x < v) c++; return c / mfAll.length * 100; };
console.log("主力净额全池(" + all.length + "只)分位:", rankOf(s.mainFlow).toFixed(1) + "%");

console.log("\n=== 2. 近 12 日 K 线 ===");
const n = b.c.length, c = b.c, v = b.v, h = b.h, l = b.l, o = b.o;
const L = 19.4;
let line = "";
for (let i = n - 12; i < n; i++) {
  const p = c[i - 1]; const ch = (c[i] / p - 1) * 100;
  line += (ch >= L - 0.6 ? "★" : (ch <= -(L - 0.6) ? "▼" : " ")) + (ch >= 0 ? "+" : "") + ch.toFixed(1) + "% ";
}
console.log(line);
console.log("\n逐日明细（近8日）:");
for (let i = n - 8; i < n; i++) {
  const p = c[i - 1]; const ch = (c[i] / p - 1) * 100;
  const vr = (v[i] - v[i - 1]) / v[i - 1] * 100;
  const ampPos = h[i] > l[i] ? ((c[i] - l[i]) / (h[i] - l[i]) * 100).toFixed(0) : "-";
  const st = S[code];
  console.log("  " + (i === n - 1 ? ">>" : "  ") + " 前收" + p.toFixed(2) +
    " 收" + c[i].toFixed(2) + " 高" + h[i].toFixed(2) + " 低" + l[i].toFixed(2) +
    " | " + (ch >= 0 ? "+" : "") + ch.toFixed(2) + "%" +
    " | 量" + v[i] + "(" + (vr >= 0 ? "+" : "") + vr.toFixed(0) + "%)" +
    " | 收盘在振幅" + ampPos + "%" +
    (i === n - 1 ? " | 主力" + ((st.mainFlow || 0) / 1e8).toFixed(2) + "亿(" + st.mainPct + "%) 超大单" + ((st.xlFlow || 0) / 1e8).toFixed(2) + "亿" : ""));
}

console.log("\n=== 3. 均线与位置 ===");
const ma = k => c.slice(-k).reduce((a, x) => a + x, 0) / k;
const dist = k => ((c[n - 1] / ma(k) - 1) * 100).toFixed(2) + "%";
console.log("现价:", c[n - 1]);
console.log("MA5", ma(5).toFixed(2), "(" + dist(5) + ") | MA10", ma(10).toFixed(2), "(" + dist(10) + ")");
console.log("MA20", ma(20).toFixed(2), "(" + dist(20) + ") | MA60", ma(60).toFixed(2), "(" + dist(60) + ")");
console.log("MA250", ma(250).toFixed(2), "(" + dist(250) + ")");

const w61 = c.slice(-61), hi61 = Math.max(...w61), lo61 = Math.min(...w61);
console.log("61日高:", hi61.toFixed(2), "(距高" + ((c[n - 1] / hi61 - 1) * 100).toFixed(1) + "%) | 61日低:", lo61.toFixed(2), "(距低+" + ((c[n - 1] / lo61 - 1) * 100).toFixed(1) + "%)");
console.log("61日区间位:", (((c[n - 1] - lo61) / (hi61 - lo61)) * 100).toFixed(1) + "%");
const w244 = c.slice(-244), hi244 = Math.max(...w244), lo244 = Math.min(...w244);
console.log("244日高:", hi244.toFixed(2), "(距高" + ((c[n - 1] / hi244 - 1) * 100).toFixed(1) + "%) | 244日区间位:", (((c[n - 1] - lo244) / (hi244 - lo244)) * 100).toFixed(1) + "%");

console.log("\n=== 4. 区间涨幅 ===");
const sg = d => { const p = c[n - 1 - d]; return p ? ((c[n - 1] / p - 1) * 100).toFixed(1) + "%" : "-"; };
console.log("近3日", sg(3), "| 近5日", sg(5), "| 近10日", sg(10), "| 近20日", sg(20), "| 近60日", sg(60), "| 近244日", sg(243));

console.log("\n=== 5. 波动与止损 ===");
let tr = 0; for (let i = n - 14; i < n; i++) tr += Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
const atr = tr / 14;
let amp = 0; for (let i = n - 60; i < n; i++) amp += (h[i] - l[i]) / c[i] * 100;
console.log("ATR14:", atr.toFixed(2), "(" + (atr / c[n - 1] * 100).toFixed(2) + "%) | 60日均振幅:", (amp / 60).toFixed(2) + "%");
console.log("1.5ATR止损:", (c[n - 1] - 1.5 * atr).toFixed(2), "| 2ATR止损:", (c[n - 1] - 2 * atr).toFixed(2));
console.log("今收×0.92(看板机械值):", (c[n - 1] * 0.92).toFixed(2));
console.log("明日涨停价:", (s.prevClose * 1.20).toFixed(2), "| 剩余空间:", (((s.prevClose * 1.20) / c[n - 1] - 1) * 100).toFixed(1) + "%");

console.log("\n=== 6. 涨停史与量能 ===");
let lu = 0, fr = 0;const luIdx = [];
for (let i = Math.max(1, n - 244); i < n; i++) {
  const p = c[i - 1]; if (p <= 0) continue; const ch = (c[i] / p - 1) * 100;
  if (ch >= L - 0.6) { lu++; luIdx.push([i, ch, c[i]]); }
  else if ((h[i] / p - 1) * 100 >= L - 0.6) fr++;
}
console.log("近244交易日:涨停", lu, "次 / 炸板", fr, "次 = 封板率", (lu + fr) > 0 ? Math.round(lu / (lu + fr) * 100) + "%" : "-");
console.log("涨停日收盘价区间:", luIdx.length ? Math.min(...luIdx.map(x => x[2])).toFixed(2) + " ~ " + Math.max(...luIdx.map(x => x[2])).toFixed(2) : "-");
const avg = k => { let sum = 0; for (let i = n - k; i < n; i++) sum += v[i]; return sum / k; };
console.log("量能:今日/" + avg(20).toFixed(0) + "日均=", (v[n - 1] / avg(20)).toFixed(2) + "倍 | 5日均/20日均=", (avg(5) / avg(20)).toFixed(2) + " | 10日均/20日均=", (avg(10) / avg(20)).toFixed(2));

console.log("\n=== 7. 看板状态 ===");
const pool = (LS.pool || []).find(r => r.code === code);
const turn = (LS.turns || []).find(r => r.code === code);
console.log("观察池:", pool ? ("是 | 距MA60" + pool.dev60.toFixed(1) + "% pos" + pool.pos.toFixed(1) + "% 量比" + pool.volRatio.toFixed(2) + " grade" + (pool.grade || "-")) : "否");
console.log("转折清单:", turn ? ("是 | grade" + turn.grade + " 止损" + turn.stopPrice) : "否");
console.log("→ 距离 8/19 我首次推荐时（区间位19.3%、主力净占比25.5%、grade A）已变化");

console.log("\n=== 8. 同业横向对比（有机硅/硅基）===");
const peers = ["600596", "603260", "300821", "300019", "002106", "605358"];
console.log("代码名称".padEnd(14) + "今日".padStart(7) + "距MA60".padStart(8) + "区间位".padStart(7) +
  "近5日".padStart(7) + "近60日".padStart(8) + "主力亿".padStart(8) + "分位".padStart(7) + "PE".padStart(9) + "  seg");
peers.forEach(pc => {
  const ps = S[pc], pb = B[pc];
  if (!ps || !pb || !pb.c || pb.c.length < 80) { console.log("  " + pc + " 数据不足"); return; }
  const pn = pb.c.length, pc2 = pb.c;
  const pma = k => pc2.slice(-k).reduce((a, x) => a + x, 0) / k;
  const pw = pc2.slice(-61), phi = Math.max(...pw), plo = Math.min(...pw);
  const psg = d => { const p = pc2[pn - 1 - d]; return p ? ((pc2[pn - 1] / p - 1) * 100).toFixed(1) + "%" : "-"; };
  console.log((pc + " " + ps.name).padEnd(14) + (ps.chg + "%").padStart(7) +
    (((pc2[pn - 1] / pma(60) - 1) * 100).toFixed(1) + "%").padStart(8) +
    (((pc2[pn - 1] - plo) / (phi - plo) * 100).toFixed(1) + "%").padStart(7) +
    psg(5).padStart(7) + psg(60).padStart(8) +
    ((ps.mainFlow / 1e8).toFixed(2)).padStart(8) +
    (rankOf(ps.mainFlow).toFixed(1) + "%").padStart(7) +
    String(ps.pe).padStart(9) + "  " + ps.seg);
});

console.log("\n=== 9. 8/19 推荐理由复核 ===");
const checks = [
  ["三季报预告 5.47-5.67亿", "10/08 已披露，实际落在区间内", true],
  ["DMC 14,400 元/吨、同比+30%", "10/09 报 14400、60天+10.77%（已兑现）", true],
  ["反内卷减产 30%", "10 月推进约 40% 减排（超预期）", true],
  ["陶氏/瓦克关停", "陶氏关停英国巴里 14.5 万吨（已兑现）", true],
  ["目标 19.45-20.90 / 止损 15.78", "最高 18.49（未达 19.45，差 5.2%）", false],
  ["⚠Q3 环比 −41%~−49%（当时已标注）", "10/14 确认：预告中值倒推 Q3 仅 1.18-1.38 亿", false],
  ["⚠19倍增幅失真（当时已标注）", "公告自述与上年同期不具可比性", false]
];
checks.forEach(([a, bb, ok]) => console.log("  " + (ok ? "✓" : "✗") + " " + a + "\n      → " + bb));