#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * character_windows.js — 滚动窗口分析：市场波动率是"稳定"还是"漂移"的？
 *   用来回答："股性用 30 天样本够不够"
 *
 * 做法：取最近 140 个交易日日K，切成 4 个 30 日区段（近30日 / 30-60日 / 60-90日 / 90-120日），
 *       对全库 792 只分别统计中位数 σ、振幅、换手、区间累计涨跌，并给出"近30日 σ / 前30日 σ"分布。
 *
 * 用法：
 *   node character_windows.js              # 全库
 *   node character_windows.js --limit 100  # 抽样（快）
 *   node character_windows.js --conc 6
 *
 * 判读：
 *   各区段 σ 中位数接近（比值 0.9~1.1）→ 波动率稳定，30 天样本足够
 *   近30日明显低于更早区段（<0.8）    → 市场在"降温"，30天窗口会低估老活跃股、高估新活跃股
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const https = require("https");
const vm = require("vm");
const path = require("path");

const DIR = path.resolve(__dirname, "../..");
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const LIMIT = gi("--limit", 0);
const CONC = gi("--conc", 4);
const SEG = 30, NSEG = 4, NEED = SEG * NSEG + 5;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
  ; this.__list = [];
  for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name, preset: k }));
`, sandbox);
const seen = {}, all = [];
(sandbox.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; all.push(x); } });
const targets = LIMIT ? all.slice(0, LIMIT) : all;
console.log("[windows] 标的 " + targets.length + " 只，每只取最近 " + NEED + " 个交易日，切 " + NSEG + " 个 " + SEG + " 日区段");

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA, Referer: "https://gu.qq.com/" }, timeout: 15000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error("HTTP " + r.statusCode)); }
      let d = ""; r.setEncoding("utf8");
      r.on("data", c => d += c);
      r.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };
/* 北证（920xxx/8xxxxx/4xxxxx）用 bj 前缀；原先一律 sz ⇒ 北证静默抓不到 */
const mktOf = c => String(c).startsWith("6") ? "sh" : /^([48]\d{5}|920)/.test(String(c)) ? "bj" : "sz";

/* 抓一只 → 每日指标数组（chg/amp/to） */
async function one(code) {
  const sym = mktOf(code) + code;
  for (let a = 0; a < 2; a++) {
    try {
      const j = await fetchJson("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" + sym + ",day,,," + NEED + ",qfq");
      const node = j && j.data && j.data[sym];
      const kl = node && (node.qfqday || node.day);
      if (!Array.isArray(kl) || kl.length < SEG + 1) return null;
      const rows = kl.map(x => Array.isArray(x) ? x : String(x).split(","))
        .map(f => ({ close: num(f[2]), high: num(f[3]), low: num(f[4]), to: num(f[7]) }))
        .filter(x => x.close != null);
      const days = [];
      for (let i = 1; i < rows.length; i++) {
        const p = rows[i - 1], c = rows[i];
        days.push({
          chg: (c.close - p.close) / p.close * 100,
          amp: (c.high != null && c.low != null) ? (c.high - c.low) / p.close * 100 : null,
          to: c.to
        });
      }
      return days;
    } catch (e) { await sleep(300); }
  }
  return null;
}

const segStat = Array.from({ length: NSEG }, () => ({ sg: [], to: [], cum: [], n: 0 }));
const ratios = [];   // 近30日 σ / 30-60日 σ
const examples = [];
let idx = 0, ok = 0, fail = 0;
const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };

async function worker() {
  while (idx < targets.length) {
    const t = targets[idx++];
    const days = await one(t.code);
    await sleep(80 + Math.floor(Math.random() * 60));
    if (!days || days.length < SEG * 2) { fail++; continue; }
    ok++;
    const sig = [];
    for (let k = 0; k < NSEG; k++) {
      const end = days.length - k * SEG, start = Math.max(0, end - SEG);
      const seg = days.slice(start, end);
      if (seg.length < SEG * 0.8) { sig.push(null); continue; }
      const n = seg.length;
      const avg = seg.reduce((a, x) => a + x.chg, 0) / n;
      const sd = Math.sqrt(seg.reduce((a, x) => a + Math.pow(x.chg - avg, 2), 0) / n);
      const tos = seg.map(x => x.to).filter(v => v != null);
      segStat[k].sg.push(sd);
      segStat[k].to.push(tos.length ? tos.reduce((a, b) => a + b, 0) / tos.length : 0);
      segStat[k].cum.push(seg.reduce((a, x) => a + x.chg, 0));
      segStat[k].n++;
      sig.push(sd);
    }
    if (sig[0] != null && sig[1] != null && sig[1] > 0.3) ratios.push({ code: t.code, name: t.name, r: sig[0] / sig[1], s0: sig[0], s1: sig[1] });
  }
}

(async () => {
  await Promise.all(Array.from({ length: CONC }, worker));
  console.log("\n[windows] 成功 " + ok + " / 失败 " + fail);

  console.log("\n===== 各区段全库中位数（区段0 = 最近30个交易日） =====");
  console.log("区段".padEnd(22) + "σ中位".padEnd(9) + "换手中位".padEnd(11) + "区间累计涨跌中位".padEnd(16) + "样本数");
  const LAB = ["最近 30 日", "30~60 日前", "60~90 日前", "90~120 日前"];
  segStat.forEach((s, k) => {
    console.log(LAB[k].padEnd(20) + med(s.sg).toFixed(2).padEnd(9) + (med(s.to).toFixed(2) + "%").padEnd(11) +
      (med(s.cum).toFixed(1) + "%").padEnd(16) + s.n);
  });
  const base = med(segStat[0].sg);
  console.log("\n近30日 σ 中位 / 各更早区段 σ 中位：");
  for (let k = 1; k < NSEG; k++) console.log("  vs " + LAB[k] + ": " + (base / med(segStat[k].sg)).toFixed(2) + " 倍");

  const rs = ratios.map(x => x.r).sort((a, b) => a - b);
  const q = p => rs[Math.floor(rs.length * p)];
  console.log("\n===== 个股「近30日 σ ÷ 前30日 σ」分布（n=" + rs.length + "） =====");
  console.log("  分位 P10 " + q(0.10).toFixed(2) + " | P25 " + q(0.25).toFixed(2) + " | 中位 " + q(0.50).toFixed(2) + " | P75 " + q(0.75).toFixed(2) + " | P90 " + q(0.90).toFixed(2));
  const band = r => r < 0.6 ? "① 大幅降温(<0.6)" : r < 0.8 ? "② 降温(0.6~0.8)" : r <= 1.25 ? "③ 基本持平(0.8~1.25)" : r <= 1.6 ? "④ 升温(1.25~1.6)" : "⑤ 大幅升温(>1.6)";
  const cnt = {};
  ratios.forEach(x => { const b = band(x.r); cnt[b] = (cnt[b] || 0) + 1; });
  Object.keys(cnt).sort().forEach(b => console.log("  " + b.padEnd(20) + cnt[b] + " 只  (" + (cnt[b] / rs.length * 100).toFixed(1) + "%)"));

  console.log("\n===== 典型样本 =====");
  const hi = ratios.slice().sort((a, b) => b.r - a.r).slice(0, 5);
  const lo = ratios.slice().sort((a, b) => a.r - b.r).slice(0, 5);
  console.log("  升温最猛：");
  hi.forEach(x => console.log("    " + (x.name + "(" + x.code + ")").padEnd(20) + "前30日σ " + x.s1.toFixed(2) + " → 近30日σ " + x.s0.toFixed(2) + "（×" + x.r.toFixed(2) + "）"));
  console.log("  降温最猛：");
  lo.forEach(x => console.log("    " + (x.name + "(" + x.code + ")").padEnd(20) + "前30日σ " + x.s1.toFixed(2) + " → 近30日σ " + x.s0.toFixed(2) + "（×" + x.r.toFixed(2) + "）"));
  console.log("");
})();
