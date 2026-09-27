const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* 临时研究：筹码累积窗口 range 的取舍（用实测选口径，而不是拍脑袋）
 *
 * 背景：腾讯前复权日K最多只给 641 根（2024-01-25 起，实测 900/1100/1300 请求都返回 641）。
 * 输出天数 = 641 − range + 1；可判的非重叠窗口数 ≈ (输出天数 − 60 预热) ÷ 前瞻天数。
 *   range=480 → 162 天 → 20 日口径只有 5 个窗口（G3 要求 ≥12 → 不可判）
 *   range=250 → 392 天 → 16 个窗口（可判）
 *   range=0   → 641 天 → 29 个窗口（可判，但截断边界最远、口径与面板不一致）
 *
 * 代价是窗口变短后数字会变。这里量的是：**对截面排序的影响有多大**（因子只需要排序）。
 * 用法：node _cyq_window_study.js [--limit N]
 */
"use strict";
const https = require("https");
const vm = require("vm");
const fs = require("fs");
const path = require("path");
const Cyq = require("../../src/core/cyq_core.js");
const DIR = path.resolve(__dirname, "../..");
const args = process.argv.slice(2);
const LIMIT = (() => { const i = args.indexOf("--limit"); return i >= 0 ? parseInt(args[i + 1], 10) : 0; })();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));

function loadCodes() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
    ; this.__list = [];
    for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name }));
  `, sb);
  const seen = {}, out = [];
  (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; out.push(x); } });
  return out;
}
function get(url) {
  return new Promise((res, rej) => {
    const r = https.get(url, { headers: { "User-Agent": UA, Referer: "https://gu.qq.com/" }, timeout: 20000 }, x => {
      let d = ""; x.setEncoding("utf8");
      x.on("data", c => d += c);
      x.on("end", () => res(d));
    });
    r.on("error", rej); r.on("timeout", () => r.destroy(new Error("timeout")));
  });
}
async function txBars(code) {
  const sym = (code.startsWith("6") ? "sh" : "sz") + code;
  const j = JSON.parse(await get("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=" + sym + ",day,,,1300,qfq"));
  const node = j.data[sym], rows = node.qfqday || node.day;
  return rows.map(x => {
    const f = Array.isArray(x) ? x : String(x).split(",");
    return { d: String(f[0]).slice(0, 10), o: +f[1], c: +f[2], h: +f[3], l: +f[4], tr: +f[7] };
  }).filter(b => b.d && isFinite(b.c));
}
function spearman(a, b) {
  const pairs = a.map((v, i) => [v, b[i]]).filter(p => p[0] != null && p[1] != null && isFinite(p[0]) && isFinite(p[1]));
  const n = pairs.length;
  if (n < 30) return { n, rho: null };
  const rank = arr => {
    const idx = arr.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
    const r = new Array(arr.length);
    for (let i = 0; i < idx.length;) {
      let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      i = j + 1;
    }
    return r;
  };
  const ra = rank(pairs.map(p => p[0])), rb = rank(pairs.map(p => p[1]));
  const mean = arr => arr.reduce((s, v) => s + v, 0) / arr.length;
  const ma = mean(ra), mb = mean(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = ra[i] - ma, y = rb[i] - mb; num += x * y; da += x * x; db += y * y; }
  return { n, rho: num / Math.sqrt(da * db) };
}

(async () => {
  const all = loadCodes();
  const list = LIMIT ? all.slice(0, LIMIT) : all;
  console.log("标的 " + list.length + " 只 | 逐只抓 1300 根（实测源端上限 641）");
  const RANGES = [480, 300, 250, 120, 0];
  const res = {}; RANGES.forEach(r => res[r] = { w: [], k: [], ac: [] });
  let idx = 0, ok = 0, barsN = [];
  const CONC = 6;
  async function worker() {
    while (idx < list.length) {
      const t = list[idx++];
      let bars = null;
      for (let k = 0; k < 2 && !bars; k++) { try { bars = await txBars(t.code); } catch (e) { await sleep(300); } }
      await sleep(70 + Math.floor(Math.random() * 60));
      if (!bars || bars.length < 100) continue;
      barsN.push(bars.length);
      ok++;
      RANGES.forEach(R => {
        const s = Cyq.calcSeries(bars, { range: R, tail: 1 })[0];
        res[R].w.push(s ? s.w : null);
        res[R].k.push(s ? s.k90 : null);
        res[R].ac.push(s ? s.ac : null);
      });
      if (idx % 200 === 0) console.log("  进度 " + idx + "/" + list.length);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  barsN.sort((a, b) => a - b);
  console.log("\n成功 " + ok + " 只 | 抓到K线根数：中位 " + barsN[barsN.length >> 1] + "，最少 " + barsN[0] + "，最多 " + barsN[barsN.length - 1]);
  console.log("\n各窗口的**输出天数**与 20 日口径可判窗口数（面板预热 60 天）：");
  RANGES.forEach(R => {
    const days = 641 - R + 1;
    const win20 = Math.floor((days - 60) / 20), win5 = Math.floor((days - 60) / 5), win3 = Math.floor((days - 60) / 3);
    console.log("  range=" + String(R).padEnd(4) + " 输出 " + String(days).padStart(3) + " 天 | 20日 " + String(win20).padStart(2) + " 窗口" +
      (win20 >= 12 ? " ✓" : " ✗(G3 需≥12)") + " | 5日 " + win5 + " | 3日 " + win3);
  });
  console.log("\n截面 Spearman（今日，含中位/平均绝对差）：");
  const base = 480;
  RANGES.filter(R => R !== base).forEach(R => {
    const sw = spearman(res[base].w, res[R].w), sk = spearman(res[base].k, res[R].k);
    const dif = res[base].w.map((v, i) => (v == null || res[R].w[i] == null) ? null : Math.abs(v - res[R].w[i])).filter(v => v != null);
    dif.sort((a, b) => a - b);
    console.log("  range=480 vs " + String(R).padEnd(4) +
      " 获利比例 ρ=" + (sw.rho == null ? "—" : sw.rho.toFixed(4)) + " (n=" + sw.n + ")" +
      " 集中度 ρ=" + (sk.rho == null ? "—" : sk.rho.toFixed(4)) +
      " | 获利比例绝对差中位 " + (dif.length ? (dif[dif.length >> 1] * 100).toFixed(2) + "pp" : "—"));
  });
})();
