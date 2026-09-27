#!/usr/bin/env node
/* tools/dev/_data_static_requires.js — 把对"已搬走数据文件"的**静态 require** 指到 data/
 * （`require("../data/daily_bars.js")` → `require("../data/daily_bars.js")`；P4 补齐 `_data_move_refs` 只覆盖 path.join 的缺口）
 * 用法：node tools/dev/_data_static_requires.js [--apply] */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;
const NAMES = new Set(["presets.js", "us_data.js", "futures_data.js", "fin_data.js", "h1_data.js", "character_data.js",
  "character_60.js", "character_120.js", "daily_bars.js", "daily_bars_long.js", "index_bars.js", "events_data.js",
  "sectors_data.js", "cyq_data.js", "cyq_trend.js", "cyq_hist.js", "cyq_bars_long.js", "flows_long.js",
  "history_recent.js", "backtest_data.js", "picks_data.js", "night_data.js"]);

const files = [];
const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
  if (e.isDirectory()) { if (!/^(node_modules|\.git|data|public|archive|dist|docs|deploy)$/.test(e.name)) walk(path.join(d, e.name)); return; }
  if (/\.js$/.test(e.name)) files.push(path.join(d, e.name));
});
walk(ROOT);

let n = 0;
files.forEach(p => {
  const rel = path.relative(ROOT, p).replace(/\\/g, "/");
  const before = fs.readFileSync(p, "utf8");
  const out = before.replace(/require\((["'])((?:\.\.\/)+|\.\/)([A-Za-z0-9_.-]+\.js)\1\)/g,
    (m, q, pre, name) => {
      if (!NAMES.has(name)) return m;
      if (fs.existsSync(path.join(ROOT, "data", name))) { n++; return "require(" + q + pre + "data/" + name + q + ")"; }
      return m;
    });
  if (out !== before) { console.log("  · " + rel); if (APPLY) fs.writeFileSync(p, out, "utf8"); }
});
console.log("=== 静态 require 指向 data/：" + n + " 处" + (APPLY ? "（已写回）" : "（试运行）"));
