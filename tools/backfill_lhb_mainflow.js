#!/usr/bin/env node
/* backfill_lhb_mainflow.js — 从 history_recent.js 提取 mainFlow 注入 lhb 存档
 * 用法：node tools/backfill_lhb_mainflow.js [--dry]
 * 
 * history_recent 行格式：[name, price, chg, mainFlow, mainPct, amount, bf]
 * mainFlow 在 index=3
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");

const DRY = process.argv.includes("--dry");

function main() {
  const hr = require(path.join(DATA, "history_recent.js")).HISTORY_RECENT;
  const lhbDir = path.join(DATA, "lhb");
  
  // Build date→code→mainFlow map from history_recent
  const flowMap = {};  // { "20261106": { "600519": 12345678 } }
  hr.forEach(day => {
    const d8 = String(day.date || "").replace(/-/g, "");
    if (!d8 || !day.rows) return;
    const m = {};
    Object.entries(day.rows).forEach(([code, row]) => {
      if (Array.isArray(row) && row[3] != null) m[code] = row[3];
      else if (row && typeof row === "object" && row.mainFlow != null) m[code] = row.mainFlow;
    });
    if (Object.keys(m).length) flowMap[d8] = m;
  });
  console.log("history_recent 覆盖", Object.keys(flowMap).length, "天");

  // Process each lhb archive
  const lhbFiles = fs.readdirSync(lhbDir).filter(f => /^\d{8}\.json$/.test(f)).sort();
  let updated = 0, skipped = 0, noMatch = 0;
  
  lhbFiles.forEach(file => {
    const d8 = file.replace(".json", "");
    const flows = flowMap[d8];
    if (!flows) { noMatch++; return; }
    
    const filePath = path.join(lhbDir, file);
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    let changed = false;
    
    ["zt", "zb"].forEach(pool => {
      const rows = data[pool] && data[pool].rows;
      if (!rows) return;
      rows.forEach(r => {
        if (r.mainFlow == null && flows[r.code] != null) {
          r.mainFlow = flows[r.code];
          changed = true;
        }
      });
    });
    
    if (changed) {
      if (!DRY) {
        const tmp = filePath + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
        fs.renameSync(tmp, filePath);
      }
      updated++;
      console.log((DRY ? "[DRY] " : "") + "✓", file, "已注入 mainFlow");
    } else {
      skipped++;
    }
  });
  
  console.log("\n结果: 更新", updated, "/ 跳过", skipped, "/ 无匹配", noMatch, "/ 共", lhbFiles.length, "个存档");
}

main();
