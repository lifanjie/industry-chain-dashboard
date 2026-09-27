#!/usr/bin/env node
/* =============================================================================
 * character_compare.js — 对比不同窗口（30/60/120 日）算出的股性，判断"样本天数够不够"
 *
 * 用法：
 *   node character_compare.js character_data.js character_60.js character_120.js
 *   node character_compare.js character_data.js character_60.js --top 40
 *
 * 输出：
 *   ① 各文件基础统计（只数/均值/≥40/≥30/平均换手）
 *   ② 两两 Spearman 秩相关 + Top30/Top50 重合度（越接近 1 说明窗口越不敏感 = 30天已够）
 *   ③ 分歧榜：30日排名明显好于长窗口（近期才变热）/ 明显差于长窗口（近期降温）
 *
 * 判读标准（经验）：
 *   秩相关 ≥0.9 且 Top30 重合 ≥70%  → 30 天足够，结论稳定
 *   秩相关 0.8~0.9 或重合 50~70%    → 30 天可作主口径，但买入前需看长窗口确认
 *   <0.8 或重合 <50%                → 30 天不够，弹性判断会被最近行情带偏
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const args = process.argv.slice(2);
const ti = args.indexOf("--top");
const TOP = ti >= 0 ? parseInt(args[ti + 1], 10) : 30;
const files = args.filter((a, i) => !a.startsWith("--") && !(ti >= 0 && i === ti + 1));
if (files.length < 2) {
  console.log("用法: node character_compare.js <文件1> <文件2> [文件3 ...] [--top 30]");
  console.log("例:   node character_compare.js character_data.js character_60.js character_120.js");
  process.exit(1);
}

/* 名称映射（presets） */
const names = {};
try {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(path.resolve(__dirname, "../.."), "presets.js"), "utf8") + `
    ; for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => { this.__n = this.__n || {}; this.__n[s.code] = s.name; });
  `, sandbox);
  Object.assign(names, sandbox.__n || {});
} catch (e) { /* 无 presets 也能跑 */ }

const load = f => {
  const p = path.isAbsolute(f) ? f : path.join(path.resolve(__dirname, "../.."), f);
  if (!fs.existsSync(p)) { console.log("文件不存在: " + f); process.exit(1); }
  const src = fs.readFileSync(p, "utf8");
  const m = src.match(/const CHARACTER\s*=\s*(\{[\s\S]*?\n\};)/);
  const obj = m ? eval("(" + m[1].replace(/;$/, "") + ")") : require(p);
  const head = (src.split("\n")[0] || "").replace(/^\/\*\s*/, "").slice(0, 150);
  return { file: f, head: head, data: obj };
};
const sets = files.map(load);
const nm = c => (names[c] || "") + "(" + c + ")";

/* 统计 */
const stats = s => {
  const vals = Object.keys(s.data).map(k => s.data[k].s);
  const sorted = vals.slice().sort((a, b) => b - a);
  const tos = Object.keys(s.data).map(k => s.data[k].to).filter(v => v != null).sort((a, b) => a - b);
  const days = Object.keys(s.data).map(k => s.data[k].days).sort((a, b) => a - b);
  return {
    n: vals.length,
    avg: (vals.reduce((a, b) => a + b, 0) / vals.length),
    ge40: sorted.filter(v => v >= 40).length,
    ge30: sorted.filter(v => v >= 30).length,
    median: sorted[Math.floor(sorted.length / 2)],
    toMed: tos.length ? tos[Math.floor(tos.length / 2)] : null,
    days: days.length ? days[Math.floor(days.length / 2)] : null
  };
};

/* 排名（1 = 股性最高） */
const rankOf = s => {
  const ks = Object.keys(s.data).sort((a, b) => s.data[b].s - s.data[a].s);
  const r = {};
  ks.forEach((c, i) => { r[c] = i + 1; });
  return ks;
};

/* Spearman：只对两边都有的代码计算 */
function spearman(a, b) {
  const common = Object.keys(a.data).filter(c => b.data[c]);
  const ra = rankOf(a), rb = rankOf(b);
  const ma = {}, mb = {};
  ra.forEach((c, i) => ma[c] = i + 1);
  rb.forEach((c, i) => mb[c] = i + 1);
  const n = common.length;
  const xs = common.map(c => ma[c]), ys = common.map(c => mb[c]);
  const mx = xs.reduce((p, q) => p + q, 0) / n, my = ys.reduce((p, q) => p + q, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); dx += Math.pow(xs[i] - mx, 2); dy += Math.pow(ys[i] - my, 2); }
  return { rho: num / Math.sqrt(dx * dy), n: n };
}
const overlap = (a, b, k) => {
  const ta = rankOf(a).slice(0, k), tb = new Set(rankOf(b).slice(0, k));
  const both = ta.filter(c => tb.has(c));
  return { k: k, hit: both.length, pct: Math.round(both.length / k * 100), list: both };
};

/* ---------- 输出 ---------- */
console.log("\n==================== ① 各窗口统计 ====================");
sets.forEach(s => {
  const st = stats(s);
  console.log("\n" + s.file + "  （样本天数中位 " + st.days + "）");
  console.log("  " + s.head.slice(0, 120));
  console.log("  只数 " + st.n + " | 均值 " + st.avg.toFixed(1) + " | 中位 " + st.median +
    " | ≥40 " + st.ge40 + " | ≥30 " + st.ge30 + " | 换手中位 " + (st.toMed == null ? "—" : st.toMed.toFixed(2) + "%"));
});

console.log("\n==================== ② 窗口敏感度（越接近 1 越不敏感 = 短窗口已够） ====================");
for (let i = 0; i < sets.length; i++) {
  for (let j = i + 1; j < sets.length; j++) {
    const sp = spearman(sets[i], sets[j]);
    const o30 = overlap(sets[i], sets[j], 30), o50 = overlap(sets[i], sets[j], 50);
    console.log("\n" + sets[i].file + "  vs  " + sets[j].file);
    console.log("  Spearman 秩相关 " + sp.rho.toFixed(3) + "（共同标的 " + sp.n + "）" +
      (sp.rho >= 0.9 ? "  → 高度一致，短窗口够用" : sp.rho >= 0.8 ? "  → 基本一致，边界标的需复核" : "  → 明显不一致，短窗口不足"));
    console.log("  Top30 重合 " + o30.hit + "/30（" + o30.pct + "%）  |  Top50 重合 " + o50.hit + "/50（" + o50.pct + "%）");
  }
}

/* 分歧榜（以第一个文件为基准短窗口） */
if (sets.length >= 2) {
  const base = sets[0], other = sets[1];
  const rb = rankOf(base), ro = rankOf(other);
  const mb = {}, mo = {};
  rb.forEach((c, i) => mb[c] = i + 1);
  ro.forEach((c, i) => mo[c] = i + 1);
  const rows = Object.keys(base.data).filter(c => mo[c]).map(c => ({ c: c, db: mb[c], do_: mo[c], d: mb[c] - mo[c], s: base.data[c].s, so: other.data[c].s }));
  const hotter = rows.filter(x => x.d <= -TOP).sort((a, b) => a.d - b.d);
  const colder = rows.filter(x => x.d >= TOP).sort((a, b) => b.d - a.d);
  console.log("\n==================== ③ 分歧榜（基准 " + base.file + " vs " + other.file + "） ====================");
  console.log("\n■ 近期才变热（短窗口排名高出 " + TOP + " 名以上，共 " + hotter.length + " 只，列前 15）—— 可能是新题材启动，也可能是一波行情尾声");
  hotter.slice(0, 15).forEach(x => console.log("  " + nm(x.c).padEnd(20) + " 排名 " + x.do_ + " → " + x.db +
    "  股性 " + x.so + " → " + x.s + "（Δ" + (x.s - x.so).toFixed(1) + "）"));
  console.log("\n■ 近期明显降温（短窗口排名低了 " + TOP + " 名以上，共 " + colder.length + " 只，列前 15）—— 前期活跃已熄火");
  colder.slice(0, 15).forEach(x => console.log("  " + nm(x.c).padEnd(20) + " 排名 " + x.do_ + " → " + x.db +
    "  股性 " + x.so + " → " + x.s + "（Δ" + (x.s - x.so).toFixed(1) + "）"));
  console.log("\n提示：分歧榜上的票不要只看一个窗口就下手 —— 短窗口高 + 长窗口低 = 刚启动但未验证；短窗口低 + 长窗口高 = 弹性在衰减。");
}
console.log("");
