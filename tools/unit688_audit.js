#!/usr/bin/env node
/* =============================================================================
 * unit688_audit.js — 「科创板成交量单位」偏差的**只读审计**（2026-11-15）
 *
 * 背景（docs/roadmap.md §七百五十）：`daily_bars_long.v` 对 **688/689** 存的是**股**，其余存**手**。
 *   两处消费方因此算错：
 *     ① `picks_engine` 回放的成交额 `v*100*price/1e8`（688 被放大 100 倍 ⇒ "成交额≥2 亿"门槛形同虚设）；
 *     ② `picks_env` / `picks_stats` 的**池内成交量求和**（688 在总和里占 100 倍权重）。
 *
 * 本工具只**量**，不改任何数据/动作：给全部科创板代码算「回放估算 vs 快照实际」的倍数分布，
 * 并报池内成交量总和里科创板占的份额。判据（若将来做归一化修复）：
 *   · 修复后 **中位倍数应从 ~100 落到 0.9–1.1**；
 *   · 非 688 的日线数组**逐字节不变**（那是另一条判据，本工具不管）。
 *
 * 用法：node tools/unit688_audit.js [--json] [--help]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(process.argv.slice(2), ["--json", "--help", "-h"], "用法：node tools/unit688_audit.js [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const PR = require(path.join(ROOT, "src", "fetch", "prev_data_read.js"));
const isStar = c => /^(68[89])/.test(String(c));
const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const q = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const r2 = v => v == null ? null : Math.round(v * 100) / 100;

const bars = PR.readConst(path.join(DATA, "daily_bars_long.js"), "DAILY_BARS_LONG");
const snap = JSON.parse(fs.readFileSync(path.join(DATA, "market_latest.json"), "utf8")).stocks || {};
const codes = Object.keys(bars);

const ratios = [], rows = [];
let volStar = 0, volAll = 0;
codes.forEach(c => {
  const b = bars[c]; const v = b && Array.isArray(b.v) ? b.v[b.v.length - 1] : null;
  if (v > 0) { volAll += v; if (isStar(c)) volStar += v; }
  const s = snap[c];
  if (!isStar(c) || !s || !s.amount || !s.price || !(v > 0)) return;
  /* ⚠ 这里**故意不做任何"股→手"换算**（全仓只有 `src/shared/vol_unit.js` 允许做那件事）：
   *   只比「v」与「由成交额/价反推的股数」的比值 —— 单位一致时它 ≈1，按手存的票它 ≈0.01，
   *   两者差 100 倍就说明 688 与其余板**不是同一个单位**。 */
  const shares = s.amount / s.price;
  if (!(shares > 0)) return;
  const k = v / shares;
  ratios.push(k / 0.01);                 /* 折算成"相对'手'基准的倍数"：≈1 正常、≈100 就是 688 这种 */
  if (rows.length < 5) rows.push({ code: c, v: v, shares: Math.round(shares), x: r2(k) });
});

const starN = codes.filter(isStar).length;
const out = {
  codes: codes.length, starCodes: starN,
  priced: ratios.length,
  ratioMedian: r2(med(ratios)), ratioP10: r2(q(ratios, 0.1)), ratioP90: r2(q(ratios, 0.9)),
  within_0_9_1_1: ratios.filter(k => k >= 0.9 && k <= 1.1).length,
  volShareStar: volAll ? r2(volStar / volAll * 100) : null,
  samples: rows
};
if (process.argv.indexOf("--json") >= 0) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }
console.log("=== 科创板成交量单位偏差（只读审计） ===");
console.log("长历史代码 " + out.codes + " 只 · 其中科创板 **" + out.starCodes + "** 只（" + r2(out.starCodes / out.codes * 100) + "%）");
console.log("有快照成交额可比 " + out.priced + " 只 ⇒ 相对'手'基准的倍数：中位 **" + out.ratioMedian + "×**（P10 " + out.ratioP10 + " / P90 " + out.ratioP90 + "；正常应≈1）");
console.log("落在 0.9–1.1 的只数：**" + out.within_0_9_1_1 + " / " + out.priced + "**（修好后应≈全部）");
console.log("池内成交量总和里科创板占：**" + out.volShareStar + "%**（正常应只是一个零头：195 只是全池的 8.7%）");
if (out.samples.length) console.log("样本（v / 成交额反推股数，正常应 ≈0.01 手、688 实测 ≈1）：" + out.samples.map(x => x.code + " v=" + x.v + " 股数≈" + x.shares + " ⇒ " + x.x).join(" · "));
console.log("\n判据（预注册，未执行）：归一化后中位倍数落 0.9–1.1、非 688 数组逐字节不变、回放指标改前改后各留一份。本工具只报告。");
