#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */
/* =============================================================================
 * history_compare.js — 多日快照对比 CLI（"今日 vs 上一交易日"）
 *
 * 数据源：history/*.json（每日快照存档）。所有对比都经过 history_core.js 的覆盖守卫：
 *   - 覆盖不足 / 非交易日（partial）的存档默认跳过，自动挑最近一对完整截面
 *   - price<=0 或缺失的无效行不参与任何统计（停牌股不会被算成 -100%）
 *   - "新进/掉榜"只在两日**都有有效数据**的标的中判定
 *
 * 用法：
 *   node history_compare.js                    # 最近一对可比交易日
 *   node history_compare.js --top 30           # 每榜显示 30 条
 *   node history_compare.js --date 20260915    # 指定"今日"（自动取其前一日）
 *   node history_compare.js --list             # 只看各日覆盖情况
 *   node history_compare.js --json             # 机读输出（供 AI/脚本消费）
 *   node history_compare.js --export 20        # 生成 history_recent.js（前端按需加载）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const H = require("../core/history_core.js");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const HIST = path.join(DATA, "history");
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const HAS = n => args.indexOf(n) >= 0;
const TOP = gi("--top", 20);
const DATE = (() => { const i = args.indexOf("--date"); return i >= 0 ? args[i + 1] : null; })();
const EXPORT = (() => { const i = args.indexOf("--export"); return i >= 0 ? gi("--export", 20) : 0; })();
const AS_JSON = HAS("--json");

function loadIndex() {
  if (!fs.existsSync(HIST)) throw new Error("history/ 目录不存在：" + HIST);
  const files = fs.readdirSync(HIST).filter(f => /^\d{8}\.json$/.test(f)).sort();
  const snaps = files.map(f => {
    const o = JSON.parse(fs.readFileSync(path.join(HIST, f), "utf8"));
    if (!o.date) o.date = f.replace(/\.json$/, "");
    return o;
  });
  return H.buildIndex(snaps);
}
const yi = v => v == null ? "—" : (v / 1e8).toFixed(2) + "亿";
const pad = (s, n) => { s = String(s == null ? "—" : s); let w = 0; for (const ch of s) w += ch.charCodeAt(0) > 255 ? 2 : 1; return s + " ".repeat(Math.max(0, n - w)); };

function run() {
  const index = loadIndex();
  if (!index.length) { console.log("history/ 下没有可用存档"); return; }

  console.log("存档覆盖（有效行 / 股票池）：");
  index.forEach(d => {
    console.log("  " + d.date + "  " + pad(d.count + "/" + d.pool, 12) + (d.partial ? "partial" : "完整  ") +
      "  无效行 " + d.invalid + (d.backfilled ? "  含回填" : ""));
  });
  if (HAS("--list")) return;

  let iToday, iPrev;
  if (DATE) {
    const t = DATE.replace(/-/g, "");
    iToday = index.findIndex(d => d.date === t);
    if (iToday < 0) throw new Error("未找到存档 " + DATE);
    iPrev = iToday - 1;
  } else {
    const pair = H.pickPair(index);
    if (!pair) { console.log("\n不足两个完整截面，无法对比（可加 --allow-partial 或先用 history_backfill.js 回填）"); return; }
    iToday = pair.today; iPrev = pair.prev;
    if (pair.degraded) console.log("\n⚠ " + pair.degraded);
  }
  const view = H.compare(index, iToday, iPrev, { top: TOP, guard: false });
  if (!view.ok) { console.log("\n" + view.reason); return; }

  if (AS_JSON) {
    console.log(JSON.stringify(view, null, 1));   // 机读输出（--export 仍会继续执行）
  } else {
    console.log("\n===== " + view.prev.date + " → " + view.today.date + " =====");
    console.log("可比标的 " + view.comparable + " 只" + (view.warn ? " ｜ ⚠ " + view.warn : ""));
    const show = (title, arr, fmt) => {
      console.log("\n" + title + "（" + arr.length + "）：");
      if (!arr.length) return void console.log("  （无）");
      arr.slice(0, TOP).forEach(x => console.log("  " + pad(x.name, 12) + pad(x.code, 9) + fmt(x)));
    };
    show("资金由流出转净流入 Top", view.turnIn, x => "昨 " + yi(x.prev) + " → 今 " + yi(x.now) + "（+" + yi(x.delta) + "）");
    show("资金由流入转净流出 Top", view.turnOut, x => "昨 " + yi(x.prev) + " → 今 " + yi(x.now) + "（" + yi(x.delta) + "）");
    show("涨幅改善 Top", view.chgJump, x => "昨 " + (x.prev == null ? "—" : x.prev.toFixed(2) + "%") + " → 今 " + (x.now == null ? "—" : x.now.toFixed(2) + "%") + "（" + (x.delta > 0 ? "+" : "") + x.delta.toFixed(2) + "pp）");
    console.log("\n新进有效数据 " + view.entered.length + " 只（原先无有效行）；变为无效/缺失 " + view.left.length + " 只");
    if (view.entered.length) console.log("  " + view.entered.slice(0, 10).map(x => x.name).join("、"));
    if (view.left.length) console.log("  " + view.left.slice(0, 10).map(x => x.name).join("、"));
  }

  if (EXPORT) {
    const r = require("./history_export.js").write(index, EXPORT, DIR);
    if (r.saved) console.log("\n→ " + r.path + "（" + r.days + " 日，约 " + Math.round(r.bytes / 1024) + " KB）");
    else console.log("\n→ 未生成：" + r.reason);
  }
}

module.exports = { loadIndex };

if (require.main === module) {
  /* ★ N248：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**跑对比之前**。 */
  const KNOWN = ["--allow-partial", "--date", "--export", "--json", "--list", "--top", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/history_compare.js [--list] [--date=YYYYMMDD] [--top N] [--export F] [--json] [--allow-partial]"); if (_g.exit !== null) process.exit(_g.exit);
  try { run(); } catch (e) { console.error("[compare] 异常:", e.message); process.exit(1); }
}
