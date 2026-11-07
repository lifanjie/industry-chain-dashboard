#!/usr/bin/env node
/* backfill_ftshare_seal.js — 批量回填 FTShare limit-list 封单缓存（246天）
 * 用法：node tools/backfill_ftshare_seal.js [--dry] [--pace MS]
 *   --dry   只打印计划，不请求
 *   --pace  请求间隔(ms)，默认 300
 */
"use strict";
const SM = require("../src/fetch/seal_minute.js");
const TD = require("../src/shared/trading_days.js");
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");

const DRY = process.argv.includes("--dry");
const PACE = parseInt((process.argv.find(a => a.startsWith("--pace=")) || "=300").split("=")[1], 10);

async function main() {
  const dates = TD.dates() || [];
  const cacheDir = path.join(DATA, "lhb", "seal_cache");
  const cached = new Set(
    (fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : [])
      .filter(f => f.endsWith("_limit.json"))
      .map(f => f.replace("_limit.json", ""))
  );
  const missing = dates.filter(d => !cached.has(d.replace(/-/g, "")));
  console.log("交易日历:", dates.length, "天 | 已缓存:", cached.size, "天 | 缺失:", missing.length, "天");
  if (!missing.length) { console.log("✓ 全部已缓存"); return; }
  console.log("范围:", missing[0], "~", missing[missing.length - 1]);
  if (DRY) { console.log("(dry-run，未请求)"); return; }

  let ok = 0, fail = 0, empty = 0;
  const start = Date.now();
  for (let i = 0; i < missing.length; i++) {
    const d = missing[i];
    const r = await SM.fetchLimitSeal(d);
    if (r.ok) {
      if (r.rows.length) ok++; else empty++;
    } else {
      fail++;
      if (r.error && !r.error.includes("未设置")) console.log("FAIL", d, r.error);
    }
    if ((i + 1) % 50 === 0) {
      const elapsed = ((Date.now() - start) / 1000).toFixed(0);
      console.log("  进度:", i + 1, "/", missing.length, "(" + elapsed + "s) ok=" + ok, "empty=" + empty, "fail=" + fail);
    }
    if (PACE > 0 && i < missing.length - 1) await new Promise(res => setTimeout(res, PACE));
  }
  const total = ((Date.now() - start) / 1000).toFixed(1);
  console.log("\n✓ 完成:", ok, "成功 /", empty, "空 /", fail, "失败 / 共", missing.length, "天 (" + total + "s)");
}

main().catch(e => { console.error("FATAL:", e); process.exit(1); });
