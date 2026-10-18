/* 深挖：低位+预增+资金三源交集候选 */
"use strict";
const B = require("../data/daily_bars_long.js").DAILY_BARS_LONG;
const S = require("../data/market_latest.json").stocks;
const LS = require("../data/leftside_watch.json");

const all = Object.keys(S).filter(c => S[c].chg != null);
const mfAll = all.map(c => S[c].mainFlow || 0).sort((a, b) => a - b);
const rankOf = v => { let c = 0; for (const x of mfAll) if (x < v) c++; return c / mfAll.length * 100; };

const FOCUS = ["002812", "002463", "002436", "000792", "000973", "605117", "300037", "601808", "600938", "600176", "600111"];
console.log("=== A. 深挖候选（10/14 收盘）===");
console.log("代码名称".padEnd(14) + "收盘".padStart(8) + "今日".padStart(7) + "距MA60".padStart(8) +
  "区间位".padStart(7) + "近5日".padStart(7) + "近20日".padStart(8) + "近60日".padStart(8) +
  "主力亿".padStart(8) + "分位".padStart(7) + "超大单".padStart(8) + "换手".padStart(7) +
  "PE".padStart(8) + "涨停空间".padStart(8) + "MA60".padStart(8) + "61日低".padStart(8) + "ATR止损");
FOCUS.forEach(code => {
  const s = S[code], b = B[code];
  if (!s || !b || !b.c || b.c.length < 80) { console.log("  " + code + " 数据不足"); return; }
  const n = b.c.length, c = b.c, j = n - 1;
  const ma = k => c.slice(-k).reduce((a, x) => a + x, 0) / k;
  const w61 = c.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
  const pos = (c[j] - lo) / (hi - lo) * 100;
  const sg = d => { const p = c[n - 1 - d]; return p ? +((c[j] / p - 1) * 100).toFixed(1) : null; };
  let tr = 0; for (let i = n - 14; i < n; i++) tr += Math.max(b.h[i] - b.l[i], Math.abs(b.h[i] - c[i - 1]), Math.abs(b.l[i] - c[i - 1]));
  const atr = tr / 14;
  const L = /^(30|68)/.test(code) ? 19.4 : 9.4;
  const lu = +(s.prevClose * (1 + L / 100)).toFixed(2);
  const f = (v, p) => String(v == null ? "-" : v).padStart(p);
  console.log((code + " " + s.name).padEnd(14) + f(s.price, 8) + f(s.chg + "%", 7) +
    f(((c[j] / ma(60) - 1) * 100).toFixed(1) + "%", 8) + f(pos.toFixed(1) + "%", 7) +
    f(sg(5) + "%", 7) + f(sg(20) + "%", 8) + f(sg(60) + "%", 8) +
    f(((s.mainFlow || 0) / 1e8).toFixed(2), 8) + f(rankOf(s.mainFlow || 0).toFixed(1) + "%", 7) +
    f(((s.xlFlow || 0) / 1e8).toFixed(2), 8) + f(s.turnover + "%", 7) + f(s.pe, 8) +
    f(((lu / s.price - 1) * 100).toFixed(1) + "%", 8) + f(ma(60).toFixed(2), 8) + f(lo.toFixed(2), 8) +
    f((c[j] - 1.5 * atr).toFixed(2), 8));
});

console.log("\n=== B. K线结构（近10日，★涨停）===");
FOCUS.forEach(code => {
  const s = S[code], b = B[code]; if (!b || !s) return;
  const n = b.c.length, c = b.c;
  const L = /^(30|68)/.test(code) ? 19.4 : 9.4;
  let out = "";
  for (let i = n - 10; i < n; i++) { const p = c[i - 1]; const ch = (c[i] / p - 1) * 100; out += (ch >= L - 0.6 ? "★" : " ") + (ch >= 0 ? "+" : "") + ch.toFixed(1) + "% "; }
  const jj = n - 1;
  const ampPos = b.h[jj] > b.l[jj] ? ((c[jj] - b.l[jj]) / (b.h[jj] - b.l[jj]) * 100).toFixed(0) : "-";
  console.log(code + " " + s.name.padEnd(7) + out);
  console.log("   今日 开" + b.o[jj] + " 高" + b.h[jj] + " 低" + b.l[jj] + " 收" + c[jj] + " | 收盘在振幅" + ampPos + "% | 今收x0.92=" + (c[jj] * 0.92).toFixed(2));
});

console.log("\n=== C. PCB/覆铜板 板块内 5 日资金与位置（预增主线，29只）===");
const pcb = all.filter(c => /PCB|连接器|覆铜/.test(S[c].seg || ""));
console.log("样本 " + pcb.length + " 只");
const pcbRows = pcb.map(code => {
  const s = S[code], b = B[code];
  if (!b || !b.c || b.c.length < 80) return null;
  const n = b.c.length, c = b.c, j = n - 1;
  const ma = k => c.slice(-k).reduce((a, x) => a + x, 0) / k;
  const w61 = c.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
  return {
    code, name: s.name, chg: s.chg, price: s.price,
    d60: +((c[j] / ma(60) - 1) * 100).toFixed(1),
    pos: +(((c[j] - lo) / (hi - lo)) * 100).toFixed(1),
    mf: +((s.mainFlow || 0) / 1e8).toFixed(2), rank: +rankOf(s.mainFlow || 0).toFixed(1),
    xl: +((s.xlFlow || 0) / 1e8).toFixed(2),
    to: s.turnover, pe: s.pe, amt: +((s.amount || 0) / 1e8).toFixed(1)
  };
}).filter(Boolean);
pcbRows.sort((a, b) => b.rank - a.rank);
console.log("代码名称".padEnd(14) + "今日".padStart(7) + "距MA60".padStart(8) + "区间位".padStart(7) +
  "主力亿".padStart(8) + "分位".padStart(7) + "超大单".padStart(8) + "换手".padStart(7) + "成交亿".padStart(8) + "PE");
pcbRows.slice(0, 14).forEach(o => {
  const f = (v, p) => String(v == null ? "-" : v).padStart(p);
  console.log((o.code + " " + o.name).padEnd(14) + f(o.chg + "%", 7) + f(o.d60 + "%", 8) + f(o.pos + "%", 7) +
    f(o.mf.toFixed(2), 8) + f(o.rank + "%", 7) + f(o.xl.toFixed(2), 8) + f(o.to + "%", 7) + f(o.amt.toFixed(1), 8) + f(o.pe, 8));
});

console.log("\n=== D. 电力/公用事业 9 只（昨日唯一有共识的防御方向）===");
const pw = all.filter(c => /电力运营|油服|煤炭/.test(S[c].seg || ""));
pw.forEach(code => {
  const s = S[code], b = B[code];
  const d60 = b && b.c && b.c.length > 80 ? (() => {
    const n = b.c.length, c = b.c;
    const m60 = c.slice(-60).reduce((a, x) => a + x, 0) / 60;
    const w61 = c.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
    return { d60: +((c[n - 1] / m60 - 1) * 100).toFixed(1), pos: +(((c[n - 1] - lo) / (hi - lo)) * 100).toFixed(1) };
  })() : { d60: null, pos: null };
  const f = (v, p) => String(v == null ? "-" : v).padStart(p);
  console.log((code + " " + s.name).padEnd(14) + f(s.price, 8) + f(s.chg + "%", 7) + f(d60.d60 + "%", 8) + f(d60.pos + "%", 7) +
    f(((s.mainFlow || 0) / 1e8).toFixed(2), 8) + f(rankOf(s.mainFlow || 0).toFixed(1) + "%", 7) +
    f(s.turnover + "%", 7) + f(s.pe, 8) + "  " + s.seg);
});

console.log("\n=== E. 低位转折清单 16 只（10/14）===");
(LS.turns || []).forEach(r => {
  const s = S[r.code] || {};
  console.log("  " + r.code + " " + (r.name || "").padEnd(7) + " | chg" + String(r.chg + "%").padStart(7) +
    " | pos" + (+r.pos).toFixed(1).toString().padStart(6) + " | 距MA60" + (+r.dev60).toFixed(1).toString().padStart(6) + "%" +
    " | 量比" + (+r.volRatio).toFixed(2) + " | grade " + r.grade + " | 成交" + r.amountYi + "亿" +
    " | 主力" + (((s.mainFlow || 0) / 1e8).toFixed(2)) + "亿(" + (s.mainPct == null ? "-" : s.mainPct + "%") + ")" +
    " | 止损" + r.stopPrice + " | " + (s.seg || ""));
});

console.log("\n=== F. 全池资金 TOP20（10/14，看真资金在哪）===");
all.map(c => ({ c, s: S[c] })).sort((a, b) => (b.s.mainFlow || 0) - (a.s.mainFlow || 0)).slice(0, 20).forEach(({ c, s }) => {
  const b = B[c];
  let ex = "";
  if (b && b.c && b.c.length > 80) {
    const n = b.c.length, cc = b.c;
    const m60 = cc.slice(-60).reduce((a, x) => a + x, 0) / 60;
    const w61 = cc.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
    ex = " | 距MA60" + ((cc[n - 1] / m60 - 1) * 100).toFixed(1) + "% pos" + (((cc[n - 1] - lo) / (hi - lo)) * 100).toFixed(1) + "%";
  }
  console.log("  " + c + " " + s.name.padEnd(7) + String(s.chg + "%").padStart(7) +
    " | 主力" + ((s.mainFlow || 0) / 1e8).toFixed(2).padStart(6) + "亿(" + String(s.mainPct + "%").padStart(7) + ")" +
    " | 超大单" + ((s.xlFlow || 0) / 1e8).toFixed(2).padStart(6) + "亿" +
    " | 换手" + String(s.turnover + "%").padStart(6) + " | PE" + String(s.pe == null ? "-" : s.pe).padStart(8) + ex + " | " + s.seg);
});