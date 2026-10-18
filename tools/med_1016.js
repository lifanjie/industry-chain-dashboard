/* 10/16 建仓：美股医疗大涨 → A 股医药链实算 */
"use strict";
const S = require("../data/market_latest.json").stocks;
const B = require("../data/daily_bars_long.js").DAILY_BARS_LONG;
const LS = require("../data/leftside_watch.json");
const j = require("../data/market_latest.json");
console.log("=== 0. 数据时点 ===");
console.log("快照date:", j.date, "| ts:", j.ts);
const ld = {}; Object.keys(B).forEach(k => { const d = B[k].ld; ld[d] = (ld[d] || 0) + 1; });
console.log("日线末根:", JSON.stringify(ld));
console.log("左侧 asOf:", LS.asOf, "| counts:", JSON.stringify(LS.counts));

const all = Object.keys(S).filter(c => S[c].chg != null);
const mfAll = all.map(c => S[c].mainFlow || 0).sort((a, b) => a - b);
const rankOf = v => { let c = 0; for (const x of mfAll) if (x < v) c++; return c / mfAll.length * 100; };

console.log("\n=== 1. 10/15 A股大盘（已收盘）===");
let up = 0, dn = 0, fl = 0, sum = 0, mf = 0, zt = 0;
all.forEach(c => { const t = S[c].chg; if (t > 0) up++; else if (t < 0) dn++; else fl++; sum += t; mf += S[c].mainFlow || 0; if (t >= 9.8) zt++; });
console.log("上涨", up, "| 下跌", dn, "| 平", fl, "| 等权", (sum / all.length).toFixed(2) + "%");
console.log("主力合计:", (mf / 1e8).toFixed(2) + "亿 | 涨停", zt, "只");

console.log("\n=== 2. 医药相关 seg 全扫（10/15 收盘）===");
const g = {};
all.forEach(c => { const k = S[c].seg || "(空)"; (g[k] = g[k] || []).push(c); });
const segs = Object.keys(g).filter(k => /医|药|医疗|健康|生物|CXO|中药|疫苗|器械|医美|器械/.test(k)).sort();
console.log("医药相关 seg " + segs.length + " 个:");
segs.forEach(sg => {
  const v = g[sg];
  const sc = v.reduce((a, c) => a + (S[c].chg || 0), 0) / v.length;
  const m2 = v.reduce((a, c) => a + (S[c].mainFlow || 0), 0);
  const u = v.filter(c => (S[c].chg || 0) > 0).length;
  console.log("  " + sg.padEnd(20) + String(v.length).padStart(3) + "只| 等权" + sc.toFixed(2).padStart(7) +
    "% | 上涨" + String(u).padStart(3) + "/" + v.length + " | 主力" + (m2 / 1e8).toFixed(2).padStart(8) + "亿");
});

console.log("\n=== 3. 医药全池四维打分（弹性35 + 涨停史25 + 小市值20 + 资金20 + 硬约束）===");
const rel = all.filter(c => /医|药|医疗|健康|生物|CXO|中药|疫苗|器械|医美/.test(S[c].seg || ""));
console.log("候选池:", rel.length, "只");
const rows = [];
rel.forEach(code => {
  const s = S[code], b = B[code];
  if (!s || !b || !b.c || b.c.length < 250) return;
  const n = b.c.length, c = b.c;
  if (/ST|退|\*/.test(s.name || "")) return;
  let tr = 0; for (let i = n - 14; i < n; i++) tr += Math.max(b.h[i] - b.l[i], Math.abs(b.h[i] - c[i - 1]), Math.abs(b.l[i] - c[i - 1]));
  const atr = (tr / 14) / c[n - 1] * 100;
  let ab = 0; for (let i = n - 60; i < n; i++) { const p = c[i - 1]; if (p > 0) ab += Math.abs((c[i] / p - 1) * 100); }
  const abs60 = ab / 60;
  const L = /^(30|68)/.test(code) ? 19.4 : 9.4;
  let lu = 0, fr = 0;
  for (let i = Math.max(1, n - 244); i < n; i++) { const p = c[i - 1]; if (p <= 0) continue; const ch = (c[i] / p - 1) * 100; if (ch >= L - 0.6) lu++; else if ((b.h[i] / p - 1) * 100 >= L - 0.6) fr++; }
  const ma = k => c.slice(-k).reduce((a, x) => a + x, 0) / k;
  const w61 = c.slice(-61), hi = Math.max(...w61), lo = Math.min(...w61);
  const pos = hi > lo ? (c[n - 1] - lo) / (hi - lo) * 100 : null;
  const sg = d => { const p = c[n - 1 - d]; return p ? +((c[n - 1] / p - 1) * 100).toFixed(1) : null; };
  let v5 = 0, v20 = 0; for (let i = n - 5; i < n; i++) v5 += b.v[i]; for (let i = n - 20; i < n; i++) v20 += b.v[i];
  const turn = (LS.turns || []).find(r => r.code === code);
  const pool = (LS.pool || []).find(r => r.code === code);
  rows.push({
    code, name: s.name, seg: s.seg, price: s.price, chg: s.chg,
    atr: +atr.toFixed(2), abs60: +abs60.toFixed(2), lu, fr,
    seal: (lu + fr) > 0 ? Math.round(lu / (lu + fr) * 100) : 0,
    d20: +((c[n - 1] / ma(20) - 1) * 100).toFixed(1),
    d60: +((c[n - 1] / ma(60) - 1) * 100).toFixed(1),
    pos: pos != null ? +pos.toFixed(1) : null,
    r5: sg(5), r20: sg(20), r60: sg(60),
    mf: +((s.mainFlow || 0) / 1e8).toFixed(2), mfPct: s.mainPct,
    rank: +rankOf(s.mainFlow || 0).toFixed(1),
    to: s.turnover, vr: +((v5 / 5) / (v20 / 20)).toFixed(2),
    pe: s.pe, amt: +((s.amount || 0) / 1e8).toFixed(1),
    fcap: s.fcap != null ? Math.round(s.fcap / 1e8) : null,
    ma20: +ma(20).toFixed(2), ma60: +ma(60).toFixed(2),
    hi: +hi.toFixed(2), lo: +lo.toFixed(2),
    turnGrade: turn ? turn.grade : null, stop: turn ? turn.stopPrice : null,
    poolGrade: pool ? pool.grade : null
  });
});
function pct(a, v) { const s2 = a.slice().sort((x, y) => x - y); let c2 = 0; for (const x of s2) if (x < v) c2++; return c2 / s2.length * 100; }
const A = rows.map(r => r.abs60), LU = rows.map(r => r.lu), FC = rows.map(r => r.fcap || 9999), MF = rows.map(r => r.mfPct ?? -99);
rows.forEach(r => {
  r.sc = pct(A, r.abs60) * 0.35 + pct(LU, r.lu) * 0.25 + (100 - pct(FC, r.fcap || 9999)) * 0.20 + pct(MF, r.mfPct ?? -99) * 0.20;
});
rows.sort((a, b) => b.sc - a.sc);
const f = (v, p) => String(v == null ? "-" : v).padStart(p);
console.log("\n--- 弹性分 TOP15（纯弹性，未设位置约束）---");
console.log("代码名称".padEnd(15) + "弹性".padStart(6) + "今日".padStart(7) + "距MA20".padStart(8) + "距MA60".padStart(8) +
  "区间位".padStart(7) + "近60日".padStart(8) + "主力亿".padStart(8) + "分位".padStart(7) + "PE".padStart(9) +
  "涨停".padStart(5) + "封板".padStart(6) + "换手".padStart(7) + "流通亿".padStart(7));
rows.slice(0, 15).forEach(r => {
  console.log((r.code + " " + r.name).padEnd(15) + f(r.sc.toFixed(0), 6) + f(r.chg + "%", 7) +
    f(r.d20 + "%", 8) + f(r.d60 + "%", 8) + f(r.pos + "%", 7) + f(r.r60 + "%", 8) +
    f(r.mf.toFixed(2), 8) + f(r.rank + "%", 7) + f(r.pe, 9) + String(r.lu).padStart(5) +
    (r.seal + "%").padStart(6) + f(r.to + "%", 7) + f(r.fcap, 7) + (r.d60 > 12 || (r.pos != null && r.pos > 65) ? " [位置过火]" : ""));
});

// 硬约束筛选
const cand = rows.filter(r =>
  r.d60 > -22 && r.d60 < 12 && r.pos != null && r.pos <= 65 &&
  r.mf > 0 && r.mfPct > 0 && r.amt >= 1 && r.seal >= 60
);
cand.sort((a, b) => b.sc - a.sc);
console.log("\n--- 通过硬约束 " + cand.length + " 只（位置未过热+资金真进场+流动性+封板率≥60%）---");
console.log("代码名称".padEnd(15) + "弹性".padStart(6) + "今日".padStart(7) + "距MA60".padStart(8) + "区间位".padStart(7) +
  "近5日".padStart(7) + "近60日".padStart(8) + "主力亿".padStart(8) + "分位".padStart(7) + "PE".padStart(9) +
  "涨停".padStart(5) + "量能".padStart(6) + "流通亿".padStart(7) + "MA20".padStart(8) + "  seg");
cand.slice(0, 14).forEach(r => {
  console.log((r.code + " " + r.name).padEnd(15) + f(r.sc.toFixed(0), 6) + f(r.chg + "%", 7) +
    f(r.d60 + "%", 8) + f(r.pos + "%", 7) + f(r.r5 + "%", 7) + f(r.r60 + "%", 8) +
    f(r.mf.toFixed(2), 8) + f(r.rank + "%", 7) + f(r.pe, 9) + String(r.lu).padStart(5) +
    f(r.vr, 6) + f(r.fcap, 7) + f(r.ma20, 8) + "  " + r.seg);
});

console.log("\n=== 4. 关键：美股涨的是「防御」，A 股哪类医药才是防御？===");
console.log("外部口径（10/15 A股收盘）：");
console.log("  医疗美容概念 02251323.PT 1105.94 |今日 -1.91% | 5日 -4.44% | YTD -9.68% | 主力 -10.39亿");
console.log("  医疗器械 01801153.PT 5511.83 | 今日 -1.14% | 5日 -2.62% | YTD -12.55% | 主力 -2.79亿");
console.log("  医疗器械 H30217.CS 8467.92 | 今日 -0.89% | 5日 -1.80% | YTD -13.75%");
console.log("⇒ A 股医药板块今天本身在跌（跟随大盘），与美股反向");

console.log("\n=== 5. 左侧转折清单5 只（10/15，看是否含医药）===");
(LS.turns || []).forEach(r => {
  const s = S[r.code] || {};
  const isMed = /医|药|医疗|健康|生物|CXO/.test((s.seg || "") + (r.name || ""));
  console.log((isMed ? "★" : " ") + " " + r.code + " " + (r.name || "").padEnd(7) +
    " | chg" + String(r.chg + "%").padStart(7) + " | pos" + (+r.pos).toFixed(1).toString().padStart(6) +
    " | 距MA60" + (+r.dev60).toFixed(1).toString().padStart(6) + "% | 量比" + (+r.volRatio).toFixed(2) +
    " | grade " + (r.grade || "-") + " | 成交" + r.amountYi + "亿" +
    " | 主力" + (((s.mainFlow || 0) / 1e8).toFixed(2)) + "亿 | 止损" + r.stopPrice + " | " + (s.seg || ""));
});

console.log("\n=== 6. 全池资金 TOP15（10/15 收盘，看真资金在哪）===");
all.map(c => ({ c, s: S[c] })).sort((a, b) => (b.s.mainFlow || 0) - (a.s.mainFlow || 0)).slice(0, 15).forEach(({ c, s }) => {
  console.log("  " + c + " " + s.name.padEnd(8) + String(s.chg + "%").padStart(7) +
    " | 主力" + ((s.mainFlow || 0) / 1e8).toFixed(2).padStart(6) + "亿(" + String(s.mainPct + "%").padStart(7) + ")" +
    " | 换手" + String(s.turnover + "%").padStart(6) + " | PE" + String(s.pe == null ? "-" : s.pe).padStart(8) + " | " + s.seg);
});