#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */
/* =============================================================================
 * character.js — 股性指标计算（读 history/ 多日快照 → 生成 character_data.js 供看板使用）
 *
 * 与 character_fetch.js 的分工（重要）：
 *   character_fetch.js（K线版，主口径）：一次抓 130 日K线 → s(主口径) + s30/s60/s120 三窗口 + w 稳定性
 *   character.js（本文件，history 版）：基于本地 history/ 快照，样本只有几天 → 只写 hs/hd 字段，
 *                                      **不覆盖** K 线版的三窗口字段；若某只没有 K 线版数据，则 hs 兼作主口径 s
 *   → 两者互补：K 线版决定"弹性排序"，history 版反映"最近几天的最新变化"，可交叉验证
 *
 * 股性 = 个股的"活跃/波动"特性，指标构成：
 *   ① 日均波动σ：日涨跌幅标准差（越大越活跃）
 *   ② 平均振幅：(最高-最低)/昨收 的均值
 *   ③ 平均换手率
 *   ④ 大涨次数：|日涨跌| ≥ 7% 的天数
 *   ⑤ 涨停次数：日涨跌 ≥ 9.5% 的天数
 *   综合评分 = σ×3 + 振幅×1.5 + 换手×0.8 + 大涨×2 + 涨停×3
 *
 * 用法：
 *   node character.js              # 计算并写出 character_data.js（补 hs/hd）
 *   node character.js --days 20    # 只用最近20个交易日
 *
 * 被 server.js 调用：character.refresh(dir)（每日快照后自动重算，当天只算一次）
 * ==========================================================================*/
"use strict";
const TZ = require("../shared/tz.js");
const fs = require("fs");
const path = require("path");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */

/* 读取 history 目录，按交易日分组，每日取"股票数最多"的那份快照（兼容 YYYYMMDD.json 与旧的 YYYYMMDD_HHmm.json）
 * 过滤残缺快照：单日最完整的一份仍 < minCount（默认300）视为抓取失败日，不参与股性计算（避免污染） */
function loadDailySnapshots(histDir, maxDays, minCount) {
  if (!fs.existsSync(histDir)) return [];
  const MIN = minCount || 300;
  const files = fs.readdirSync(histDir).filter(f => f.endsWith(".json"));
  const byDate = {};
  files.forEach(f => {
    const d = f.slice(0, 8);
    if (!/^\d{8}$/.test(d)) return;
    (byDate[d] = byDate[d] || []).push(f);
  });
  let dates = Object.keys(byDate).sort();
  if (maxDays && dates.length > maxDays) dates = dates.slice(-maxDays);
  const out = [];
  dates.forEach(d => {
    let best = null, bestN = -1;
    byDate[d].forEach(f => {
      try {
        const snap = JSON.parse(fs.readFileSync(path.join(histDir, f), "utf8"));
        const n = (snap && snap.stocks) ? Object.keys(snap.stocks).length : 0;
        if (n > bestN) { bestN = n; best = snap; }
      } catch (e) { /* 跳过损坏文件 */ }
    });
    if (best && bestN >= MIN) out.push({ date: d, stocks: best.stocks });
  });
  return out;
}

/* 计算股性：返回 { code: {s, sigma, amp, to, big, lu, cum, days} } */
function compute(histDir, maxDays, minDays) {
  const snaps = loadDailySnapshots(histDir || path.join(DATA, "history"), maxDays);
  const series = {};
  snaps.forEach(sn => {
    Object.keys(sn.stocks).forEach(c => {
      const m = sn.stocks[c];
      if (!m || m.chg == null) return;
      const amp = (m.high != null && m.low != null && m.prevClose) ? (m.high - m.low) / m.prevClose * 100 : null;
      if (!series[c]) series[c] = { name: m.name, preset: m.preset, seg: m.seg, days: [] };
      series[c].days.push({ chg: m.chg, to: m.turnover, amp });
    });
  });
  const need = minDays || 3;   // 至少 3 个交易日样本（样本越少可信度越低，days 字段会标注）
  const out = {};
  Object.keys(series).forEach(c => {
    const ds = series[c].days;
    if (ds.length < need) return;
    const n = ds.length;
    const avg = ds.reduce((a, x) => a + x.chg, 0) / n;
    const sigma = Math.sqrt(ds.reduce((a, x) => a + Math.pow(x.chg - avg, 2), 0) / n);
    const tos = ds.filter(x => x.to != null);
    const avgTo = tos.length ? tos.reduce((a, x) => a + x.to, 0) / tos.length : 0;
    const amps = ds.filter(x => x.amp != null);
    const avgAmp = amps.length ? amps.reduce((a, x) => a + x.amp, 0) / amps.length : 0;
    const big = ds.filter(x => Math.abs(x.chg) >= 7).length;
    const lu = ds.filter(x => x.chg >= 9.5).length;
    const cum = ds.reduce((a, x) => a + x.chg, 0);
    const s = sigma * 3 + avgAmp * 1.5 + avgTo * 0.8 + big * 2 + lu * 3;
    out[c] = {
      s: Math.round(s * 10) / 10,
      sigma: Math.round(sigma * 100) / 100,
      amp: Math.round(avgAmp * 100) / 100,
      to: Math.round(avgTo * 100) / 100,
      big: big, lu: lu, cum: Math.round(cum * 10) / 10,
      days: n,
      name: series[c].name, preset: series[c].preset
    };
  });
  return { data: out, days: snaps.length, dates: snaps.map(x => x.date) };
}

/* 读取已有 character_data.js 的对象（不用 require，避免长驻进程命中缓存） */
function readExisting(outPath) {
  try {
    const txt = fs.readFileSync(outPath, "utf8");
    const m = txt.match(/const CHARACTER\s*=\s*(\{[\s\S]*?\n\};)/);
    if (!m) return {};
    return eval("(" + m[1].replace(/;\s*$/, "") + ")") || {};
  } catch (e) { return {}; }
}

/* 字段序列化（保留三窗口等全部字段） */
const FIELD_ORDER = ["s", "s30", "s60", "s120", "sigma", "amp", "to", "big", "lu", "cum", "days", "w", "hs", "hd"];
function rowLine(code, d) {
  const keys = FIELD_ORDER.filter(k => d[k] !== undefined);
  Object.keys(d).forEach(k => { if (keys.indexOf(k) < 0) keys.push(k); });
  const body = keys.map(k => {
    const v = d[k];
    if (v === null) return k + ":null";
    return k + ":" + (typeof v === "string" ? JSON.stringify(v) : v);
  }).join(",");
  return `  "${code}":{${body}}`;
}

/* 写出 character_data.js（供看板 <script> 直接引入）
 * 保护：无有效样本时（本次算出 0 只）不覆盖已有文件——避免服务器初次启动用空 history 把好数据覆盖掉
 * 合并：K 线版（character_fetch.js）产出的三窗口字段 s/s30/s60/s120 等一律保留，
 *       历史快照版只写入 hs（评分）+ hd（样本天数）；若某只没有 K 线版数据，则 hs 兼作主口径 s */
function writeData(histDir, outDir, maxDays) {
  const r = compute(histDir, maxDays);
  const outPath = path.join(outDir || DIR, "character_data.js");
  if (!r.days || Object.keys(r.data).length === 0) {
    // 无有效样本：若已有非空文件则保留，不覆盖
    let keep = false;
    try {
      const cur = fs.readFileSync(outPath, "utf8");
      const m = cur.match(/"\d{6}":\s*\{/g);
      keep = !!(m && m.length > 0);
    } catch (e) { keep = false; }
    if (keep) return { path: outPath, count: 0, days: 0, dates: r.dates, skippedWrite: true, reason: "无有效样本，已保留原股性文件" };
  }
  const prev = readExisting(outPath);
  const codes = Object.keys(prev);
  Object.keys(r.data).forEach(c => { if (codes.indexOf(c) < 0) codes.push(c); });
  codes.sort();
  let klineKept = 0, histOnly = 0;
  const lines = codes.map(c => {
    const p = prev[c] || {};
    const h = r.data[c] || null;
    let row;
    if (h && p.s != null) {                     // 已有 K 线主口径 → 只补历史版字段
      row = Object.assign({}, p, { hs: h.s, hd: h.days });
      klineKept++;
    } else if (h) {                             // 没有主口径 → 历史版兼作主口径（看板立即可用）
      row = Object.assign({}, h, { s: h.s, hs: h.s, hd: h.days, days: h.days });
      histOnly++;
    } else {
      row = p;                                  // 本日快照没有该票 → 保留原有
    }
    return rowLine(c, row);
  });
  const header = "/* character_data.js — 股性指标（character.js 于 " + TZ.isoLocal() +
    " 补充历史快照版：基于 " + r.days + " 个交易日快照：" + (r.dates[0] || "-") + "~" + (r.dates[r.dates.length - 1] || "-") + "）\n" +
    " * 字段：s=主口径股性 s30/s60/s120=三窗口股性 w=三窗口中排名进前120的个数（K 线版，character_fetch.js 生成）\n" +
    " *       sigma/amp/to/big/lu/cum/days=主口径明细  hs=历史快照版评分 hd=历史快照版样本天数（样本少，仅作盘中预览交叉验证） */\n";
  const body = "const CHARACTER = {\n" + lines.join(",\n") + "\n};\n" +
    "if (typeof window !== \"undefined\") window.CHARACTER = CHARACTER;\n" +
    "if (typeof module !== \"undefined\" && module.exports) module.exports = CHARACTER;\n";
  fs.writeFileSync(outPath, header + body);
  return { path: outPath, count: lines.length, days: r.days, dates: r.dates, skippedWrite: false, klineKept: klineKept, histOnly: histOnly };
}

/* 供 server.js 调用：自动更新股性
 * - 盘中：每天算一次（预览版，用当期数据）
 * - 收盘后（≥15:05）：强制重算覆盖为"收盘最终版"（确保采用完整收盘数据）
 * - 服务启动时可调用补算（当天已过收盘但未算收盘版时）
 */
let computedDay = null;       // 当天已算过（任意版本）
let computedCloseDay = null;  // 当天已算过收盘版
function refresh(histDir, outDir, opts) {
  const o = opts || {};
  const now = new Date();
  const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  const minutes = now.getHours() * 60 + now.getMinutes();
  const afterClose = minutes >= 15 * 60 + 5;   // 收盘后（15:05 起）

  if (!o.force) {
    if (afterClose) {
      if (computedCloseDay === day) return { skipped: true, reason: "当天收盘版已更新" };
    } else {
      if (computedDay === day) return { skipped: true, reason: "当天已更新(盘中预览版)" };
    }
  }

  try {
    const r = writeData(histDir || path.join(DATA, "history"), outDir || DIR);
    computedDay = day;
    if (afterClose || o.force) computedCloseDay = day;
    return { skipped: false, count: r.count, days: r.days, close: afterClose || !!o.force, dates: r.dates };
  } catch (e) {
    return { skipped: false, error: e.message };
  }
}

module.exports = { compute, writeData, refresh, loadDailySnapshots };

/* CLI */
if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取/写盘之前**。 */
  const KNOWN = ["--days", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/character.js [--days N]"); if (_g.exit !== null) process.exit(_g.exit);
  const args = process.argv.slice(2);
  const di = args.indexOf("--days");
  const maxDays = di >= 0 ? parseInt(args[di + 1], 10) : null;
  const r = writeData(path.join(DATA, "history"), DIR, maxDays);
  console.log("[character] 已生成 character_data.js：" + r.count + " 只，基于 " + r.days + " 个交易日（" + r.dates[0] + "~" + r.dates[r.dates.length - 1] + "）");
}
