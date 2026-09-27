#!/usr/bin/env node
/* =============================================================================
 * history_tidy.js — 整理 history/：每个交易日只保留"最完整的一份"快照
 *
 * 背景：早期快照逻辑为每5分钟存一份（YYYYMMDD_HHmm.json），产生了大量冗余文件与
 *       0KB/残缺文件（限流导致）。本工具会：
 *         ① 按日期分组，解析每个文件并取"股票数最多"的一份
 *         ② 若该日最完整的一份 ≥ minCount（默认500只）→ 另存为 YYYYMMDD.json
 *         ③ 删除该日其余文件（含 0KB 与残缺）
 *         ④ 该日无完整快照 → 全部删除（不参与股性计算）
 *
 * 用法：
 *   node history_tidy.js            # 预览（只统计，不改动）
 *   node history_tidy.js --apply    # 实际执行整理
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = path.resolve(__dirname, "..");
const histDir = path.join(DIR, "history");
const APPLY = process.argv.indexOf("--apply") >= 0;
const MIN = 500;

if (!fs.existsSync(histDir)) { console.log("history/ 不存在"); process.exit(0); }

const files = fs.readdirSync(histDir).filter(f => f.endsWith(".json"));
const byDate = {};
files.forEach(f => {
  const d = f.slice(0, 8);
  if (!/^\d{8}$/.test(d)) return;
  (byDate[d] = byDate[d] || []).push(f);
});

let keptDates = 0, removed = 0, savedBytes = 0;
const report = [];
Object.keys(byDate).sort().forEach(d => {
  const list = byDate[d];
  let best = null, bestN = -1, bestFile = null;
  list.forEach(f => {
    const fp = path.join(histDir, f);
    let snap = null, n = 0;
    try {
      snap = JSON.parse(fs.readFileSync(fp, "utf8"));
      n = (snap && snap.stocks) ? Object.keys(snap.stocks).length : 0;
    } catch (e) { snap = null; n = 0; }
    if (n > bestN) { bestN = n; best = snap; bestFile = f; }
  });

  if (bestN >= MIN) {
    const target = d + ".json";
    const keepFile = (fs.existsSync(path.join(histDir, target))) ? target : (bestFile === target ? target : target);
    const toRemove = list.filter(f => f !== target);
    report.push(d + ": 保留最完整 " + bestFile + "(" + bestN + "只) → " + target + "，删除 " + toRemove.length + " 个文件");
    if (APPLY) {
      fs.writeFileSync(path.join(histDir, target), JSON.stringify(best));
      toRemove.forEach(f => {
        try { savedBytes += fs.statSync(path.join(histDir, f)).size; fs.unlinkSync(path.join(histDir, f)); removed++; } catch (e) {}
      });
    } else { removed += toRemove.length; }
    keptDates++;
  } else {
    report.push(d + ": ⚠️ 最完整仅 " + bestN + " 只（<" + MIN + "）→ 删除该日全部 " + list.length + " 个文件");
    if (APPLY) {
      list.forEach(f => { try { savedBytes += fs.statSync(path.join(histDir, f)).size; fs.unlinkSync(path.join(histDir, f)); removed++; } catch (e) {} });
    } else { removed += list.length; }
  }
});

console.log(report.join("\n"));
console.log("\n可用交易日（≥" + MIN + "只）: " + keptDates + " 天 | " + (APPLY ? "已删除 " + removed + " 个冗余文件，释放 " + Math.round(savedBytes / 1024) + " KB" : "将删除 " + removed + " 个文件（预览模式）"));
console.log(APPLY ? "" : "\n执行实际整理：node history_tidy.js --apply");
